import * as table from '../server/table.mjs';
import { DurableObject } from 'cloudflare:workers';
import { ProfileAuthStore } from './profileAuth';

export interface Env {
  ASSETS: Fetcher;
  LOBBY_HUB: DurableObjectNamespace<LobbyHub>;
  GAME_ROOM: DurableObjectNamespace<GameRoom>;
  GOOGLE_CLIENT_ID?: string;
  AUTH_SECRET?: string;
}

export interface PublicRoomListing {
  code: string;
  name: string;
  hostName: string;
  hostChampion: string;
  guestName?: string;
  guestChampion?: string;
  gameMode: string;
  assistLevel: string;
  targetScore: number;
  isPublic: boolean;
  hasPassword: boolean;
  status: 'waiting' | 'playing';
  players: number;
  maxPlayers: number;
  createdAt: number;
  updatedAt: number;
}

interface RoomStateRecord {
  maxPlayers: number;
  admissions?: Record<string,number>;
  verifyFailures?: Record<string, { count: number; resetAt: number }>;
  liveMatch?: unknown;
  seats?: Array<{id:string;name:string;champion:string;ready:boolean}>;
  code: string;
  name: string;
  hostName: string;
  hostChampion: string;
  guestName: string;
  guestChampion: string;
  hostClientId: string;
  guestClientId: string;
  hostDisconnectedAt: number | null;
  guestDisconnectedAt: number | null;
  gameMode: string;
  assistLevel: string;
  targetScore: number;
  isPublic: boolean;
  password: string;
  status: 'waiting' | 'playing';
  players: number;
  createdAt: number;
  updatedAt: number;
}

interface WsMeta {
  roomCode: string;
  role: 'host' | 'guest';
  clientId: string;
}

const ROOM_IDLE_TTL_MS = 60_000;
const HOST_WAITING_GRACE_MS = 45_000;
const HOST_PLAYING_GRACE_MS = 45_000;
const GUEST_WAITING_GRACE_MS = 15_000;
const GUEST_PLAYING_GRACE_MS = 45_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 12_000;
const LOBBY_ZOMBIE_TTL_MS = 15 * 60_000;
const SQL_FLUSH_INTERVAL_MS = 20_000;
const MAX_WS_PAYLOAD_BYTES = 65_536;
const WS_RATE_LIMIT_PER_SEC = 90;
const VERIFY_MAX_FAILURES = 5;
const VERIFY_LOCKOUT_MS = 30_000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id, Authorization',
};

function resolveDoLocationHint(request: Request): DurableObjectLocationHint {
  const continent = (request as Request & { cf?: { continent?: string } }).cf?.continent || '';
  switch (continent) {
    case 'AS':
      return 'apac';
    case 'OC':
      return 'oc';
    case 'EU':
      return 'weur';
    case 'NA':
      return 'wnam';
    case 'SA':
      return 'sam';
    case 'AF':
      return 'afr';
    default:
      return 'apac';
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function sanitizeStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = String(val ?? '').replace(/[\r\n\t<>]/g, '').trim();
  return (s || fallback).slice(0, maxLen);
}

function sanitizeCode(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

function validMode(raw: unknown, fallback = 'pool8'): string {
  const s = String(raw ?? '');
  return ['pool8', 'pool9', 'carom3c', 'libre'].includes(s) ? s : fallback;
}

function validAssist(raw: unknown, fallback = 'short'): string {
  const s = String(raw ?? '');
  return ['full', 'short', 'realistic'].includes(s) ? s : fallback;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (
      request.method === 'OPTIONS' &&
      pathname.startsWith('/api/') &&
      !pathname.startsWith('/api/auth/') &&
      !pathname.startsWith('/api/profile')
    ) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // 1. Live Lobby WebSocket stream, Auth/Profile SQLite Store & Public Room Directory -> single global LobbyHub
      if (
        pathname === '/ws/lobby' ||
        pathname === '/api/health' ||
        pathname.startsWith('/api/auth/') ||
        pathname === '/api/profile' ||
        pathname.startsWith('/api/profile/') ||
        (pathname === '/api/rooms' && request.method === 'GET')
      ) {
        const lobbyStub = env.LOBBY_HUB.get(env.LOBBY_HUB.idFromName('global-lobby'));
        return await lobbyStub.fetch(request);
      }

      // 2. Room creation -> allocate code at edge and route straight to dedicated GameRoom DO (geo-pinned to creator's region)
      if (pathname === '/api/rooms' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const code = sanitizeCode(body.code) || randomRoomCode();
        const locationHint = resolveDoLocationHint(request);
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), { locationHint });
        const reqClientId = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        return await roomStub.fetch(
          new Request(`https://room.internal/api/rooms/${code}/upsert`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(reqClientId ? { 'X-Client-Id': reqClientId } : {}),
            },
            body: JSON.stringify({ ...body, code }),
          })
        );
      }

      // 3. Per-room REST actions -> route straight to dedicated GameRoom DO
      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
      if (roomMatch) {
        const code = sanitizeCode(roomMatch[1]);
        if (!code) return jsonResponse({ error: 'Invalid room code' }, 400);
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), {
          locationHint: resolveDoLocationHint(request),
        });
        return await roomStub.fetch(request);
      }

      // 4. Per-room high-frequency WebSocket relay -> route straight to dedicated GameRoom DO
      if (pathname === '/ws') {
        const code = sanitizeCode(url.searchParams.get('room'));
        if (!code) return new Response('Missing room', { status: 400 });
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), {
          locationHint: resolveDoLocationHint(request),
        });
        return await roomStub.fetch(request);
      }
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return jsonResponse({ ok: false, error: msg }, 500);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * Global Public Room Directory + Instant Lobby Push Stream (`/ws/lobby`).
 * Does NOT relay any in-match 25-30Hz traffic; reads are O(1) from hydrated RAM cache.
 */
export class LobbyHub extends DurableObject<Env> {
  private roomsCache = new Map<string, PublicRoomListing>();
  private profileStore!: ProfileAuthStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"__sys":"ping"}', '{"__sys":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      this.profileStore = new ProfileAuthStore(this.ctx.storage.sql);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS lobby_listings (
          code TEXT PRIMARY KEY,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      const rows = this.ctx.storage.sql
        .exec<{ code: string; payload: string; updated_at: number }>('SELECT code, payload, updated_at FROM lobby_listings')
        .toArray();
      const now = Date.now();
      for (const r of rows) {
        if (now - r.updated_at > LOBBY_ZOMBIE_TTL_MS) {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', r.code);
          continue;
        }
        try {
          const parsed = JSON.parse(r.payload) as PublicRoomListing;
          if (parsed && parsed.code) {
            this.roomsCache.set(parsed.code, parsed);
          }
        } catch {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', r.code);
        }
      }
    });
  }

  private getSortedPublicRooms(modeFilter = ''): PublicRoomListing[] {
    const list: PublicRoomListing[] = [];
    for (const r of this.roomsCache.values()) {
      if (!r.isPublic) continue;
      if (modeFilter && modeFilter !== 'all' && r.gameMode !== modeFilter) continue;
      list.push(r);
    }
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
    return list;
  }

  private broadcastLobbyEvent(payload: unknown) {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets('lobby')) {
      try {
        ws.send(text);
      } catch {
        // ignore closed watcher
      }
    }
  }

  private async ensureZombieSweepAlarm() {
    if (this.roomsCache.size === 0) return;
    const existing = await this.ctx.storage.getAlarm();
    if (!existing || existing < Date.now() + 1_000) {
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
    }
  }

  async alarm() {
    const now = Date.now();
    for (const [code, room] of this.roomsCache.entries()) {
      if (now - room.updatedAt > LOBBY_ZOMBIE_TTL_MS) {
        this.roomsCache.delete(code);
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
        this.broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: now });
      }
    }
    await this.ensureZombieSweepAlarm();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (this.profileStore.isAuthOrProfileRoute(url.pathname)) {
      return await this.profileStore.handleRequest(request, {
        authSecret: this.env.AUTH_SECRET,
        googleClientId: this.env.GOOGLE_CLIENT_ID,
      });
    }

    if (url.pathname === '/internal/upsert' && request.method === 'POST') {
      const room = (await request.json()) as PublicRoomListing;
      const now = Date.now();
      room.updatedAt = now;
      if (!room.isPublic) {
        if (this.roomsCache.delete(room.code)) {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', room.code);
          this.broadcastLobbyEvent({ __sys: 'lobby_remove', code: room.code, serverTime: now });
        }
        return jsonResponse({ ok: true });
      }
      this.roomsCache.set(room.code, room);
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO lobby_listings (code, payload, updated_at) VALUES (?, ?, ?)',
        room.code,
        JSON.stringify(room),
        now
      );
      this.broadcastLobbyEvent({ __sys: 'lobby_upsert', room, serverTime: now });
      await this.ensureZombieSweepAlarm();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/remove' && request.method === 'POST') {
      const { code } = (await request.json().catch(() => ({ code: '' }))) as { code: string };
      if (code && this.roomsCache.delete(code)) {
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
        this.broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: Date.now() });
      } else if (code) {
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/ws/lobby') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['lobby']);
      try {
        server.send(
          JSON.stringify({
            __sys: 'lobby_snapshot',
            rooms: this.getSortedPublicRooms(),
            serverTime: Date.now(),
          })
        );
      } catch {
        // ignore
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        arch: 'sharded-do-v5',
        rooms: this.roomsCache.size,
        lobbyWatchers: this.ctx.getWebSockets('lobby').length,
      });
    }

    if (url.pathname === '/api/rooms' && request.method === 'GET') {
      const modeFilter = url.searchParams.get('mode') || '';
      return jsonResponse({
        rooms: this.getSortedPublicRooms(modeFilter),
        serverTime: Date.now(),
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (text === '{"__sys":"ping"}') {
      try {
        ws.send('{"__sys":"pong"}');
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Dedicated Per-Match Durable Object (`1 room = 1 isolated DO instance`).
 * Relays 25-30Hz gameplay packets in O(1) without JSON parsing on the hot path.
 */
export class GameRoom extends DurableObject<Env> {
  private room: RoomStateRecord | null = null;
  private lastSqlFlushAt = 0;
  private lobbyListed = false;
  private wsRateWindows = new Map<WebSocket, { count: number; windowStart: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"__sys":"ping"}', '{"__sys":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<RoomStateRecord>('room_state');
      if (saved && saved.code) {
        this.room = saved;
      }
      const listed = await this.ctx.storage.get<boolean>('lobby_listed');
      this.lobbyListed = Boolean(listed);
    });
  }

  private endpoints(exclude?: WebSocket) {
    return this.ctx.getWebSockets().filter(ws => ws !== exclude && ws.readyState === 1).map(ws => ({
      id: (ws.deserializeAttachment() as WsMeta | null)?.clientId,
      send: (packet: unknown) => { try { ws.send(JSON.stringify(packet)); } catch {} }
    }));
  }

  private getPeerFlags() {
    const hostSockets = this.ctx.getWebSockets('host');
    const guestSockets = this.ctx.getWebSockets('guest');
    const hasHost = hostSockets.length > 0;
    const hasGuest = guestSockets.length > 0;
    let guestClientId = '';
    if (hasGuest) {
      const meta = guestSockets[0].deserializeAttachment() as WsMeta | null;
      guestClientId = meta?.clientId || '';
    }
    return {
      hostSockets,
      guestSockets,
      hasHost,
      hasGuest,
      liveCount: hostSockets.length + guestSockets.length,
      guestClientId,
    };
  }

  private toPublic(r: RoomStateRecord): PublicRoomListing {
    const { liveCount } = this.getPeerFlags();
    const effectivePlayers =
      liveCount > 0 ? Math.max(liveCount, r.guestDisconnectedAt ? 2 : 1) : r.players;
    return {
      code: r.code,
      name: r.name,
      hostName: r.hostName,
      hostChampion: r.hostChampion,
      guestName: r.guestName || undefined,
      guestChampion: r.guestChampion || undefined,
      gameMode: r.gameMode,
      assistLevel: r.assistLevel,
      targetScore: r.targetScore,
      isPublic: r.isPublic,
      hasPassword: r.password.length > 0,
      status: r.status === 'playing' ? 'playing' : 'waiting',
      players: r.seats?.length ?? effectivePlayers,
      maxPlayers: r.maxPlayers ?? 2,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private async persistRoom(force = false) {
    if (!this.room) return;
    const now = Date.now();
    this.room.updatedAt = now;
    if (force || now - this.lastSqlFlushAt >= SQL_FLUSH_INTERVAL_MS) {
      this.lastSqlFlushAt = now;
      await this.ctx.storage.put('room_state', this.room);
    }
  }

  private async syncLobbyDirectory() {
    if (!this.room) return;
    const stub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
    const now = Date.now();
    const hostGoneTooLong =
      this.room.hostDisconnectedAt !== null &&
      now - this.room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS;

    if (this.room.isPublic && !hostGoneTooLong) {
      this.lobbyListed = true;
      await this.ctx.storage.put('lobby_listed', true);
      await stub
        .fetch('https://lobby.internal/internal/upsert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.toPublic(this.room)),
        })
        .catch(() => {});
    } else if (this.lobbyListed) {
      this.lobbyListed = false;
      await this.ctx.storage.put('lobby_listed', false);
      await stub
        .fetch('https://lobby.internal/internal/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: this.room.code }),
        })
        .catch(() => {});
    }
  }

  private async removeFromLobbyDirectory(code: string) {
    if (!code) return;
    this.lobbyListed = false;
    const stub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
    await stub
      .fetch('https://lobby.internal/internal/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      .catch(() => {});
  }

  private async scheduleNextAlarm() {
    if (!this.room) return;
    const { hasHost, hasGuest, liveCount } = this.getPeerFlags();
    let delayMs = 30_000;
    if (!hasHost || (!hasGuest && this.room.guestDisconnectedAt !== null) || liveCount === 0) {
      delayMs = 5_000;
    }
    await this.ctx.storage.setAlarm(Date.now() + delayMs);
  }

  private async closeRoomAndDestroy(roleWhoClosed: 'host' | 'guest' = 'host', reason?: string) {
    const code = this.room?.code || '';
    const msg = JSON.stringify({ __sys: 'peer_closed', role: roleWhoClosed, reason });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
        ws.close(1000, 'room_closed');
      } catch {
        // ignore
      }
    }
    this.room = null;
    await this.ctx.storage.deleteAll();
    if (code) {
      await this.removeFromLobbyDirectory(code);
    }
  }

  private async evaluateRoomHealth(): Promise<boolean> {
    if (!this.room) return false;
    const now = Date.now();
    const { hostSockets, hasHost, hasGuest, liveCount } = this.getPeerFlags();

    if (!hasHost) {
      if (this.room.hostDisconnectedAt === null) {
        this.room.hostDisconnectedAt = now;
        await this.persistRoom(true);
      }
      const hostGrace =
        this.room.status === 'playing' ? HOST_PLAYING_GRACE_MS : HOST_WAITING_GRACE_MS;
      if (now - this.room.hostDisconnectedAt > hostGrace) {
        await this.closeRoomAndDestroy('host');
        return false;
      }
      if (now - this.room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS && this.lobbyListed) {
        await this.syncLobbyDirectory();
      }
    } else if (this.room.hostDisconnectedAt !== null) {
      this.room.hostDisconnectedAt = null;
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
    }

    if (!hasGuest && this.room.guestDisconnectedAt !== null) {
      const guestGrace =
        this.room.status === 'playing' ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
      if (now - this.room.guestDisconnectedAt > guestGrace) {
        this.room.players = 1;
        this.room.guestName = '';
        this.room.guestChampion = '';
        this.room.guestClientId = '';
        this.room.guestDisconnectedAt = null;
        this.room.status = 'waiting';
        await this.persistRoom(true);
        await this.syncLobbyDirectory();

        const msg = JSON.stringify({ __sys: 'peer_closed', role: 'guest' });
        for (const ws of hostSockets) {
          try {
            ws.send(msg);
          } catch {
            // ignore
          }
        }
      }
    }

    if (liveCount === 0 && now - this.room.updatedAt > ROOM_IDLE_TTL_MS) {
      await this.closeRoomAndDestroy('host');
      return false;
    }

    return true;
  }

  async alarm() {
    const alive = await this.evaluateRoomHealth();
    if (alive && this.room) {
      await this.scheduleNextAlarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    await this.evaluateRoomHealth();

    // 1. Create / Re-register Room (`POST /api/rooms/:code/upsert`)
    const upsertMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/upsert$/);
    if (upsertMatch && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = sanitizeCode(body.code || upsertMatch[1]);
      const now = Date.now();
      const prev = this.room;
      const incomingCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
      if (prev && prev.hostClientId && incomingCid !== prev.hostClientId) {
        return jsonResponse({ error: 'Mã bàn đã thuộc về chủ phòng khác.' }, 403);
      }
      const { hasHost, liveCount } = this.getPeerFlags();

      this.room = {
        code,
        name: sanitizeStr(body.name, 42, prev?.name || `Bàn #${code}`),
        hostName: sanitizeStr(body.hostName, 24, prev?.hostName || 'Chủ bàn'),
        hostChampion: sanitizeStr(body.hostChampion, 16, prev?.hostChampion || 'ekko'),
        maxPlayers: table.capacity(body.gameMode, body.maxPlayers),
        seats: prev?.seats,
        liveMatch: prev?.liveMatch,
        verifyFailures: prev?.verifyFailures,
        admissions: prev?.admissions,
        guestName: prev?.guestName ?? '',
        guestChampion: prev?.guestChampion ?? '',
        hostClientId: incomingCid || prev?.hostClientId || '',
        guestClientId: prev?.guestClientId ?? '',
        hostDisconnectedAt: hasHost ? null : now,
        guestDisconnectedAt: prev?.guestDisconnectedAt ?? null,
        gameMode: validMode(body.gameMode, prev?.gameMode || 'pool8'),
        assistLevel: validAssist(body.assistLevel, prev?.assistLevel || 'short'),
        targetScore: Math.max(5, Math.min(50, Number(body.targetScore) || prev?.targetScore || 12)),
        isPublic: body.isPublic !== false,
        password: sanitizeStr(body.password, 24, prev?.password ?? ''),
        status: body.status === 'playing' ? 'playing' : 'waiting',
        players: Math.max(1, liveCount || prev?.players || 1),
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
      };

      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      await this.scheduleNextAlarm();
      return jsonResponse({ room: this.toPublic(this.room) });
    }

    // 2. Hibernatable Per-Room WebSocket Relay (`/ws?room=CODE&role=host|guest&cid=...`)
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const code = sanitizeCode(url.searchParams.get('room'));
      const role: 'host' | 'guest' = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
      const clientId = sanitizeStr(url.searchParams.get('cid'), 48, '');

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      if (!this.room || this.room.code !== code) {
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'peer_closed',
              role: 'host',
              reason: 'Bàn không tồn tại hoặc đã đóng.',
            })
          );
          server.close(1000, 'room_missing');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      table.initialize(this.room);
      const returning = this.room.seats?.some(s => s.id === clientId);
      const allowed = role === 'host' ? clientId === this.room.hostClientId :
        table.canJoin(this.room,clientId) && (!this.room.password || returning ||
          (this.room.admissions?.[clientId] ?? 0) > Date.now());
      if (!allowed) {
        this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify({__sys:'room_rejected',reason:'Không thể vào bàn.'}));
        server.close(1008,'room_full');
        return new Response(null, { status:101, webSocket:client });
      }
      for (const existing of this.ctx.getWebSockets(role)) {
        if ((existing.deserializeAttachment() as WsMeta)?.clientId === clientId) existing.close(1000,'replaced');
      }
      table.arrive(this.room, clientId);
      this.ctx.acceptWebSocket(server, [role]);
      server.serializeAttachment({ roomCode: code, role, clientId } satisfies WsMeta);

      const flags = this.getPeerFlags();
      if (role === 'host') {
        this.room.hostDisconnectedAt = null;
        if (clientId) this.room.hostClientId = clientId;
      } else {
        this.room.guestDisconnectedAt = null;
        if (clientId) this.room.guestClientId = clientId;
      }
      this.room.players = this.room.seats!.length;
      table.publish(this.room, this.toPublic(this.room), this.endpoints());
      if (returning && this.room.status === 'playing') {
        table.resyncSeat(this.room, clientId, (pkt: unknown) => {
          try {
            server.send(JSON.stringify(pkt));
          } catch {
            // ignore
          }
        });
      }
      await this.persistRoom(true);
      await this.syncLobbyDirectory();

      if (flags.hasHost && flags.hasGuest) {
        const notice = JSON.stringify({
          __sys: 'peer_connected',
          roomCode: code,
          serverTime: Date.now(),
        });
        for (const ws of [...flags.hostSockets, ...flags.guestSockets]) {
          try {
            ws.send(notice);
          } catch {
            // ignore
          }
        }
      } else if (role === 'guest' && !flags.hasHost) {
        try {
          server.send(JSON.stringify({ __sys: 'peer_reconnecting', role: 'host' }));
        } catch {
          // ignore
        }
      }

      await this.scheduleNextAlarm();
      return new Response(null, { status: 101, webSocket: client });
    }

    // 3. Per-room REST endpoints (`/api/rooms/:code[/action]`)
    const m = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
    if (m) {
      const action = m[2] || '';

      if (!action && request.method === 'GET') {
        if (!this.room) return jsonResponse({ error: 'Not found' }, 404);
        return jsonResponse({ room: this.toPublic(this.room) });
      }

      if ((!action && request.method === 'DELETE') || (action === 'close' && request.method === 'POST')) {
        if (!this.room) return jsonResponse({ ok: true });
        const body =
          request.method === 'POST'
            ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
            : {};
        const reqCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        if (this.room.hostClientId && reqCid !== this.room.hostClientId) {
          return jsonResponse({ ok: false, error: 'Chỉ chủ bàn mới có quyền đóng phòng.' }, 403);
        }
        await this.closeRoomAndDestroy('host');
        return jsonResponse({ ok: true });
      }

      if (action === 'leave' && request.method === 'POST') {
        // Each WebSocket releases only its own seat.
        return jsonResponse({ ok: true });
      }

      if (action === 'verify' && request.method === 'POST') {
        if (!this.room) {
          return jsonResponse({ ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' }, 404);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const cid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        const throttleKey =
          cid || sanitizeStr(request.headers.get('CF-Connecting-IP'), 48, 'anon');
        const now = Date.now();
        const failRec = this.room.verifyFailures?.[throttleKey];
        if (failRec && failRec.resetAt > now && failRec.count >= VERIFY_MAX_FAILURES) {
          return jsonResponse(
            { ok: false, error: 'Nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 30 giây.' },
            429
          );
        }
        const isSameGuestReturning = this.room.seats?.some(s => s.id === cid);
        if (!table.canJoin(this.room, cid)) {
          return jsonResponse({ ok: false, error: 'Bàn đã đầy hoặc đang chơi.' }, 409);
        }
        if (this.room.password && String(body.password ?? '').trim() !== this.room.password) {
          const prevCount = failRec && failRec.resetAt > now ? failRec.count : 0;
          this.room.verifyFailures = {
            ...this.room.verifyFailures,
            [throttleKey]: { count: prevCount + 1, resetAt: now + VERIFY_LOCKOUT_MS },
          };
          await this.persistRoom(true);
          return jsonResponse({ ok: false, error: 'Mật khẩu phòng không chính xác.' }, 403);
        }
        if (this.room.verifyFailures?.[throttleKey]) {
          delete this.room.verifyFailures[throttleKey];
        }
        this.room.admissions = {...this.room.admissions, [cid]: now + 30000};
        await this.persistRoom(true);
        return jsonResponse({
          ok: true,
          rejoin: isSameGuestReturning && this.room.status === 'playing',
          room: this.toPublic(this.room),
        });
      }

      if (action === 'heartbeat' && request.method === 'POST') {
        if (!this.room) return jsonResponse({ ok: false }, 404);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const reqCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        if (this.room.hostClientId && reqCid !== this.room.hostClientId) {
          return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
        }
        await this.applyRoomMetaPatch(body);
        return jsonResponse({ ok: true, room: this.toPublic(this.room) });
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  private async applyRoomMetaPatch(body: Record<string, unknown>) {
    if (!this.room) return;
    if (body.name) this.room.name = sanitizeStr(body.name, 42, this.room.name);
    if (body.hostName) this.room.hostName = sanitizeStr(body.hostName, 24, this.room.hostName);
    if (body.hostChampion) {
      this.room.hostChampion = sanitizeStr(body.hostChampion, 16, this.room.hostChampion);
    }
    if (body.guestName !== undefined) {
      this.room.guestName = sanitizeStr(body.guestName, 24, '');
    }
    if (body.guestChampion !== undefined) {
      this.room.guestChampion = sanitizeStr(body.guestChampion, 16, '');
    }
    if (body.gameMode) {
      this.room.gameMode = validMode(body.gameMode, this.room.gameMode);
    }
    if (body.assistLevel) {
      this.room.assistLevel = validAssist(body.assistLevel, this.room.assistLevel);
    }
    if (body.targetScore) {
      this.room.targetScore = Math.max(
        5,
        Math.min(50, Number(body.targetScore) || this.room.targetScore)
      );
    }
    if (body.status === 'waiting' || body.status === 'playing') {
      this.room.status = body.status;
    }

    const { hasHost, hasGuest, liveCount } = this.getPeerFlags();
    if (hasHost) this.room.hostDisconnectedAt = null;
    this.room.players = hasGuest
      ? Math.max(2, liveCount)
      : this.room.guestDisconnectedAt !== null && this.room.status === 'playing'
      ? 2
      : 1;

    await this.persistRoom(true);
    await this.syncLobbyDirectory();
    await this.scheduleNextAlarm();
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const byteLen = typeof message === 'string' ? message.length : message.byteLength;
    if (byteLen > MAX_WS_PAYLOAD_BYTES) {
      try {
        ws.close(1009, 'payload_too_large');
      } catch {
        // ignore
      }
      return;
    }

    const now = Date.now();
    let rate = this.wsRateWindows.get(ws);
    if (!rate || now - rate.windowStart >= 1000) {
      rate = { count: 1, windowStart: now };
      this.wsRateWindows.set(ws, rate);
    } else {
      rate.count += 1;
      if (rate.count > WS_RATE_LIMIT_PER_SEC * 2) {
        try {
          ws.close(1008, 'rate_limit_exceeded');
        } catch {
          // ignore
        }
        return;
      }
      if (rate.count > WS_RATE_LIMIT_PER_SEC) {
        return;
      }
    }

    const meta = ws.deserializeAttachment() as WsMeta | null;
    if (!meta) return;

    if (this.room) {
      void this.persistRoom(false);
    }

    if (typeof message !== 'string' || !this.room) return;
    if (!message.startsWith('{"__sys":')) {
      const peers = this.endpoints();
      if (table.route(this.room, meta.clientId, message, peers)) {
        table.publish(this.room, this.toPublic(this.room), peers);
        void this.persistRoom(true);
        void this.syncLobbyDirectory();
      }
      return;
    }

    try {
      const sys = JSON.parse(message) as Record<string, unknown>;
      if (sys.__sys === 'ping') {
        ws.send('{"__sys":"pong"}');
        return;
      }
      if (sys.__sys === 'time_ping') {
        ws.send(JSON.stringify({ __sys: 'time_pong', t0: sys.t0, ts: Date.now() }));
        return;
      }
      if (sys.__sys === 'room_meta' && meta.role === 'host') {
        void this.applyRoomMetaPatch(sys);
        return;
      }
    } catch {
      // ignore malformed control frame
    }
  }

  private async handleWsLeave(ws: WebSocket) {
    this.wsRateWindows.delete(ws);
    const meta = ws.deserializeAttachment() as WsMeta | null;
    if (!meta || !this.room) return;

    const oppositeRole = meta.role === 'host' ? 'guest' : 'host';
    const sameRoleRemaining = this.ctx.getWebSockets(meta.role).filter((s) => s !== ws);
    if (sameRoleRemaining.some(peer => (peer.deserializeAttachment() as WsMeta)?.clientId === meta.clientId)) return;
    if (meta.role === 'guest' && this.room.status === 'waiting') {
      table.depart(this.room, meta.clientId);
      table.publish(this.room, this.toPublic(this.room), this.endpoints(ws));
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      return;
    }

    const noticeMsg = JSON.stringify({ __sys: 'peer_reconnecting', role: meta.role });
    for (const peer of this.ctx.getWebSockets(oppositeRole)) {
      try {
        peer.send(noticeMsg);
      } catch {
        // ignore
      }
    }

    const now = Date.now();
    if (meta.role === 'host') {
      this.room.hostDisconnectedAt = now;
    } else {
      this.room.guestDisconnectedAt = now;
      if (this.room.status !== 'playing') {
        this.room.players = 1;
      }
    }

    await this.persistRoom(true);
    if (meta.role === 'guest' && this.room.status !== 'playing') {
      await this.syncLobbyDirectory();
    }
    await this.scheduleNextAlarm();
  }

  webSocketClose(ws: WebSocket) {
    return this.handleWsLeave(ws);
  }

  webSocketError(ws: WebSocket) {
    return this.handleWsLeave(ws);
  }
}
