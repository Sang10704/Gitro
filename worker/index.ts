import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ASSETS: Fetcher;
  LOBBY_HUB: DurableObjectNamespace<LobbyHub>;
}

interface RoomRow {
  code: string;
  name: string;
  host_name: string;
  host_champion: string;
  guest_name: string;
  guest_champion: string;
  host_client_id: string;
  guest_client_id: string;
  host_disconnected_at: number | null;
  guest_disconnected_at: number | null;
  game_mode: string;
  assist_level: string;
  target_score: number;
  is_public: number;
  password: string;
  status: string;
  players: number;
  created_at: number;
  updated_at: number;
}

interface WsMeta {
  roomCode: string;
  role: 'host' | 'guest';
  clientId: string;
}

const ROOM_IDLE_TTL_MS = 30_000;
const HOST_WAITING_GRACE_MS = 8_000;
const HOST_PLAYING_GRACE_MS = 18_000;
const GUEST_WAITING_GRACE_MS = 5_000;
const GUEST_PLAYING_GRACE_MS = 18_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 2_000;
const SQL_TOUCH_INTERVAL_MS = 10_000;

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws') {
      try {
        const stub = env.LOBBY_HUB.get(env.LOBBY_HUB.idFromName('global-lobby'));
        return await stub.fetch(request);
      } catch (err) {
        const msg = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
        return new Response(JSON.stringify({ ok: false, error: msg }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class LobbyHub extends DurableObject<Env> {
  private lastRoomTouch = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"__sys":"ping"}', '{"__sys":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
          code TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          host_name TEXT NOT NULL,
          host_champion TEXT NOT NULL,
          guest_name TEXT NOT NULL DEFAULT '',
          guest_champion TEXT NOT NULL DEFAULT '',
          host_client_id TEXT NOT NULL DEFAULT '',
          guest_client_id TEXT NOT NULL DEFAULT '',
          host_disconnected_at INTEGER DEFAULT NULL,
          guest_disconnected_at INTEGER DEFAULT NULL,
          game_mode TEXT NOT NULL DEFAULT 'pool8',
          assist_level TEXT NOT NULL DEFAULT 'short',
          target_score INTEGER NOT NULL DEFAULT 12,
          is_public INTEGER NOT NULL DEFAULT 1,
          password TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'waiting',
          players INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      const cols = this.ctx.storage.sql.exec<{ name: string }>('PRAGMA table_info(rooms)').toArray();
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('host_client_id')) {
        this.ctx.storage.sql.exec("ALTER TABLE rooms ADD COLUMN host_client_id TEXT NOT NULL DEFAULT ''");
      }
      if (!colNames.has('guest_client_id')) {
        this.ctx.storage.sql.exec("ALTER TABLE rooms ADD COLUMN guest_client_id TEXT NOT NULL DEFAULT ''");
      }
      if (!colNames.has('host_disconnected_at')) {
        this.ctx.storage.sql.exec('ALTER TABLE rooms ADD COLUMN host_disconnected_at INTEGER DEFAULT NULL');
      }
      if (!colNames.has('guest_disconnected_at')) {
        this.ctx.storage.sql.exec('ALTER TABLE rooms ADD COLUMN guest_disconnected_at INTEGER DEFAULT NULL');
      }
    });
  }

  private getRoomPeerFlags(code: string) {
    const sockets = this.getRoomSockets(code);
    let hasHost = false;
    let hasGuest = false;
    let guestClientId = '';
    for (const p of sockets) {
      if (p.meta.role === 'host') hasHost = true;
      if (p.meta.role === 'guest') {
        hasGuest = true;
        guestClientId = p.meta.clientId || '';
      }
    }
    return {
      sockets,
      hasHost,
      hasGuest,
      liveCount: (hasHost ? 1 : 0) + (hasGuest ? 1 : 0),
      guestClientId,
    };
  }

  private toPublic(r: RoomRow) {
    const { liveCount } = this.getRoomPeerFlags(r.code);
    const effectivePlayers =
      liveCount > 0 ? Math.max(liveCount, r.guest_disconnected_at ? 2 : 1) : r.players;
    return {
      code: r.code,
      name: r.name,
      hostName: r.host_name,
      hostChampion: r.host_champion,
      guestName: r.guest_name || undefined,
      guestChampion: r.guest_champion || undefined,
      gameMode: r.game_mode,
      assistLevel: r.assist_level,
      targetScore: r.target_score,
      isPublic: r.is_public === 1,
      hasPassword: r.password.length > 0,
      status: r.status === 'playing' ? 'playing' : 'waiting',
      players: Math.max(1, Math.min(2, effectivePlayers)),
      maxPlayers: 2,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private json(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  private getRoomSockets(roomCode: string): Array<{ ws: WebSocket; meta: WsMeta }> {
    const out: Array<{ ws: WebSocket; meta: WsMeta }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment() as WsMeta | null;
      if (meta && meta.roomCode === roomCode) {
        out.push({ ws, meta });
      }
    }
    return out;
  }

  private touchRoomActivity(roomCode: string, force = false) {
    const now = Date.now();
    const prev = this.lastRoomTouch.get(roomCode) || 0;
    if (force || now - prev >= SQL_TOUCH_INTERVAL_MS) {
      this.lastRoomTouch.set(roomCode, now);
      this.ctx.storage.sql.exec('UPDATE rooms SET updated_at = ? WHERE code = ?', now, roomCode);
    }
  }

  private async scheduleCleanupAlarm() {
    const rows = this.ctx.storage.sql
      .exec<{ c: number }>('SELECT COUNT(*) as c FROM rooms')
      .one();
    if (rows.c > 0) {
      const existing = await this.ctx.storage.getAlarm();
      if (!existing || existing < Date.now() + 1000) {
        await this.ctx.storage.setAlarm(Date.now() + 4_000);
      }
    }
  }

  private closeRoomAndNotify(code: string, roleWhoClosed: 'host' | 'guest' = 'host') {
    const msg = JSON.stringify({ __sys: 'peer_closed', role: roleWhoClosed });
    for (const p of this.getRoomSockets(code)) {
      try {
        p.ws.send(msg);
        p.ws.close(1000, 'room_closed');
      } catch {
        // ignore
      }
    }
    this.lastRoomTouch.delete(code);
    this.ctx.storage.sql.exec('DELETE FROM rooms WHERE code = ?', code);
  }

  private pruneStaleRooms() {
    const now = Date.now();
    const rows = this.ctx.storage.sql.exec<RoomRow>('SELECT * FROM rooms').toArray();
    for (const row of rows) {
      const { sockets, hasHost, hasGuest, liveCount } = this.getRoomPeerFlags(row.code);

      if (!hasHost) {
        const droppedAt = row.host_disconnected_at ?? row.updated_at;
        if (row.host_disconnected_at === null) {
          this.ctx.storage.sql.exec(
            'UPDATE rooms SET host_disconnected_at = ? WHERE code = ?',
            droppedAt,
            row.code
          );
        }
        const hostGrace = row.status === 'playing' ? HOST_PLAYING_GRACE_MS : HOST_WAITING_GRACE_MS;
        if (now - droppedAt > hostGrace) {
          this.closeRoomAndNotify(row.code, 'host');
          continue;
        }
      } else if (row.host_disconnected_at !== null) {
        this.ctx.storage.sql.exec('UPDATE rooms SET host_disconnected_at = NULL WHERE code = ?', row.code);
      }

      if (!hasGuest && row.guest_disconnected_at !== null) {
        const guestGrace = row.status === 'playing' ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
        if (now - row.guest_disconnected_at > guestGrace) {
          this.ctx.storage.sql.exec(
            "UPDATE rooms SET players = 1, guest_name = '', guest_champion = '', guest_client_id = '', guest_disconnected_at = NULL, status = 'waiting', updated_at = ? WHERE code = ?",
            now,
            row.code
          );
          const msg = JSON.stringify({ __sys: 'peer_closed', role: 'guest' });
          for (const p of sockets) {
            if (p.meta.role === 'host') {
              try {
                p.ws.send(msg);
              } catch {
                // ignore
              }
            }
          }
        }
      }

      if (liveCount === 0 && now - row.updated_at > ROOM_IDLE_TTL_MS) {
        this.lastRoomTouch.delete(row.code);
        this.ctx.storage.sql.exec('DELETE FROM rooms WHERE code = ?', row.code);
      }
    }
  }

  private getRoomRow(code: string): RoomRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoomRow>('SELECT * FROM rooms WHERE code = ?', code)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  async alarm() {
    this.pruneStaleRooms();
    await this.scheduleCleanupAlarm();
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      this.pruneStaleRooms();

      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          },
        });
      }

      // Hibernatable WebSocket Room Relay
      if (url.pathname === '/ws') {
        if (request.headers.get('Upgrade') !== 'websocket') {
          return new Response('Expected WebSocket', { status: 426 });
        }
        const code = sanitizeCode(url.searchParams.get('room'));
        const role: 'host' | 'guest' = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
        const clientId = sanitizeStr(url.searchParams.get('cid'), 48, '');
        if (!code) return new Response('Missing room', { status: 400 });

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);

        const roomRow = this.getRoomRow(code);
        if (!roomRow) {
          this.ctx.acceptWebSocket(server);
          try {
            server.send(JSON.stringify({ __sys: 'peer_closed', role: 'host', reason: 'Bàn không tồn tại hoặc đã đóng.' }));
            server.close(1000, 'room_missing');
          } catch {
            // ignore
          }
          return new Response(null, { status: 101, webSocket: client });
        }

        const existingPeers = this.getRoomSockets(code);
        for (const existing of existingPeers) {
          if (existing.meta.role === role) {
            if (existing.meta.clientId && clientId && existing.meta.clientId !== clientId) {
              this.ctx.acceptWebSocket(server);
              try {
                server.send(JSON.stringify({ __sys: 'room_rejected', reason: 'Bàn này đã đủ 2 người chơi.' }));
                server.close(1008, 'room_full');
              } catch {
                // ignore
              }
              return new Response(null, { status: 101, webSocket: client });
            }
            try {
              existing.ws.close(1000, 'replaced');
            } catch {
              // ignore
            }
          }
        }

        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ roomCode: code, role, clientId } satisfies WsMeta);

        const flags = this.getRoomPeerFlags(code);
        const now = Date.now();
        if (role === 'host') {
          this.ctx.storage.sql.exec(
            'UPDATE rooms SET players = ?, host_disconnected_at = NULL, host_client_id = ?, updated_at = ? WHERE code = ?',
            Math.max(1, flags.liveCount),
            clientId || roomRow.host_client_id,
            now,
            code
          );
        } else {
          this.ctx.storage.sql.exec(
            'UPDATE rooms SET players = ?, guest_disconnected_at = NULL, guest_client_id = ?, updated_at = ? WHERE code = ?',
            Math.max(1, flags.liveCount),
            clientId || roomRow.guest_client_id,
            now,
            code
          );
        }

        if (flags.hasHost && flags.hasGuest) {
          const notice = JSON.stringify({ __sys: 'peer_connected', roomCode: code });
          for (const p of flags.sockets) {
            try {
              p.ws.send(notice);
            } catch {
              // ignore
            }
          }
        }

        await this.scheduleCleanupAlarm();
        return new Response(null, { status: 101, webSocket: client });
      }

      if (url.pathname === '/api/health') {
        const cnt = this.ctx.storage.sql.exec<{ c: number }>('SELECT COUNT(*) as c FROM rooms').one();
        return this.json({ ok: true, rooms: cnt.c, v: 4 });
      }

      if (url.pathname === '/api/rooms' && request.method === 'GET') {
        const modeFilter = url.searchParams.get('mode') || '';
        const now = Date.now();
        const rows = this.ctx.storage.sql
          .exec<RoomRow>(
            "SELECT * FROM rooms WHERE is_public = 1 ORDER BY CASE WHEN status = 'waiting' THEN 0 ELSE 1 END, created_at DESC"
          )
          .toArray();
        const filtered = rows
          .filter(
            (r) =>
              r.host_disconnected_at === null ||
              now - r.host_disconnected_at < LOBBY_HIDE_DISCONNECTED_HOST_MS
          )
          .filter((r) => !modeFilter || modeFilter === 'all' || r.game_mode === modeFilter);
        return this.json({ rooms: filtered.map((r) => this.toPublic(r)), serverTime: now });
      }

      if (url.pathname === '/api/rooms' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const code = sanitizeCode(body.code) || randomRoomCode();
        const now = Date.now();
        const existing = this.getRoomRow(code);
        const { hasHost, liveCount } = this.getRoomPeerFlags(code);
        const gameMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(body.gameMode))
          ? String(body.gameMode)
          : 'pool8';
        const assistLevel = ['full', 'short', 'realistic'].includes(String(body.assistLevel))
          ? String(body.assistLevel)
          : 'short';
        const targetScore = Math.max(5, Math.min(50, Number(body.targetScore) || 12));
        const isPublic = body.isPublic !== false ? 1 : 0;
        const password = sanitizeStr(body.password, 24, '');
        const status = body.status === 'playing' ? 'playing' : 'waiting';
        const hostCid = sanitizeStr(body.clientId, 48, existing?.host_client_id ?? '');

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO rooms
            (code, name, host_name, host_champion, guest_name, guest_champion, host_client_id, guest_client_id, host_disconnected_at, guest_disconnected_at, game_mode, assist_level, target_score, is_public, password, status, players, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          code,
          sanitizeStr(body.name, 42, `Bàn #${code}`),
          sanitizeStr(body.hostName, 24, 'Chủ bàn'),
          sanitizeStr(body.hostChampion, 16, 'ekko'),
          existing?.guest_name ?? '',
          existing?.guest_champion ?? '',
          hostCid,
          existing?.guest_client_id ?? '',
          hasHost ? null : now,
          existing?.guest_disconnected_at ?? null,
          gameMode,
          assistLevel,
          targetScore,
          isPublic,
          password,
          status,
          Math.max(1, liveCount || existing?.players || 1),
          existing?.created_at ?? now,
          now
        );

        await this.scheduleCleanupAlarm();
        const saved = this.getRoomRow(code)!;
        return this.json({ room: this.toPublic(saved) });
      }

      const m = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
      if (m) {
        const code = sanitizeCode(m[1]);
        const action = m[2] || '';

        if (!action && request.method === 'GET') {
          const r = this.getRoomRow(code);
          if (
            !r ||
            (r.host_disconnected_at !== null &&
              Date.now() - r.host_disconnected_at > LOBBY_HIDE_DISCONNECTED_HOST_MS)
          ) {
            return this.json({ error: 'Not found' }, 404);
          }
          return this.json({ room: this.toPublic(r) });
        }

        if ((!action && request.method === 'DELETE') || (action === 'close' && request.method === 'POST')) {
          this.closeRoomAndNotify(code, 'host');
          return this.json({ ok: true });
        }

        if (action === 'leave' && request.method === 'POST') {
          const closedMsg = JSON.stringify({ __sys: 'peer_closed', role: 'guest' });
          for (const p of this.getRoomSockets(code)) {
            if (p.meta.role === 'host') {
              try {
                p.ws.send(closedMsg);
              } catch {
                // ignore
              }
            } else if (p.meta.role === 'guest') {
              try {
                p.ws.close(1000, 'guest_left');
              } catch {
                // ignore
              }
            }
          }
          this.ctx.storage.sql.exec(
            "UPDATE rooms SET players = 1, guest_name = '', guest_champion = '', guest_client_id = '', guest_disconnected_at = NULL, status = 'waiting', updated_at = ? WHERE code = ?",
            Date.now(),
            code
          );
          return this.json({ ok: true });
        }

        if (action === 'verify' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const r = this.getRoomRow(code);
          if (!r) return this.json({ ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' }, 404);

          const cid = sanitizeStr(body.clientId, 48, '');
          const { hasHost, hasGuest, guestClientId } = this.getRoomPeerFlags(code);
          if (
            !hasHost &&
            r.host_disconnected_at !== null &&
            Date.now() - r.host_disconnected_at > LOBBY_HIDE_DISCONNECTED_HOST_MS
          ) {
            return this.json({ ok: false, error: 'Chủ bàn đã rời phòng.' }, 404);
          }

          const isSameGuestReturning = Boolean(
            cid && (guestClientId === cid || r.guest_client_id === cid)
          );
          const guestSlotTaken =
            (hasGuest || (r.guest_disconnected_at !== null && r.status === 'playing') || r.players >= 2) &&
            !isSameGuestReturning;

          if (!body.rejoin && guestSlotTaken) {
            return this.json({ ok: false, error: 'Bàn này đã đủ 2 người chơi.' }, 409);
          }
          if (r.password && String(body.password ?? '').trim() !== r.password) {
            return this.json({ ok: false, error: 'Mật khẩu phòng không chính xác.' }, 403);
          }
          return this.json({
            ok: true,
            rejoin: isSameGuestReturning && r.status === 'playing',
            room: this.toPublic(r),
          });
        }

        if (action === 'heartbeat' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const r = this.getRoomRow(code);
          if (!r) return this.json({ ok: false }, 404);

          const nextName = body.name ? sanitizeStr(body.name, 42, r.name) : r.name;
          const nextHost = body.hostName ? sanitizeStr(body.hostName, 24, r.host_name) : r.host_name;
          const nextHostChamp = body.hostChampion
            ? sanitizeStr(body.hostChampion, 16, r.host_champion)
            : r.host_champion;
          const nextGuest =
            body.guestName !== undefined ? sanitizeStr(body.guestName, 24, '') : r.guest_name;
          const nextGuestChamp =
            body.guestChampion !== undefined
              ? sanitizeStr(body.guestChampion, 16, '')
              : r.guest_champion;
          const nextMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(body.gameMode))
            ? String(body.gameMode)
            : r.game_mode;
          const nextAssist = ['full', 'short', 'realistic'].includes(String(body.assistLevel))
            ? String(body.assistLevel)
            : r.assist_level;
          const nextTarget = body.targetScore
            ? Math.max(5, Math.min(50, Number(body.targetScore) || r.target_score))
            : r.target_score;
          const nextStatus =
            body.status === 'waiting' || body.status === 'playing' ? String(body.status) : r.status;

          const { hasHost, hasGuest, liveCount } = this.getRoomPeerFlags(code);
          const nextPlayers = hasGuest
            ? Math.max(2, liveCount)
            : r.guest_disconnected_at !== null && nextStatus === 'playing'
            ? 2
            : 1;

          this.ctx.storage.sql.exec(
            `UPDATE rooms
             SET name = ?, host_name = ?, host_champion = ?, guest_name = ?, guest_champion = ?,
                 game_mode = ?, assist_level = ?, target_score = ?, status = ?, players = ?,
                 host_disconnected_at = ?, updated_at = ?
             WHERE code = ?`,
            nextName,
            nextHost,
            nextHostChamp,
            nextGuest,
            nextGuestChamp,
            nextMode,
            nextAssist,
            nextTarget,
            nextStatus,
            nextPlayers,
            hasHost ? null : r.host_disconnected_at,
            Date.now(),
            code
          );

          await this.scheduleCleanupAlarm();
          const updated = this.getRoomRow(code)!;
          return this.json({ ok: true, room: this.toPublic(updated) });
        }
      }

      return this.json({ error: 'Not found' }, 404);
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
      return this.json({ ok: false, doError: msg }, 500);
    }
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const meta = ws.deserializeAttachment() as WsMeta | null;
    if (!meta) return;
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    this.touchRoomActivity(meta.roomCode);

    if (text === '{"__sys":"ping"}') {
      try {
        ws.send('{"__sys":"pong"}');
      } catch {
        // ignore
      }
      return;
    }

    for (const peer of this.getRoomSockets(meta.roomCode)) {
      if (peer.ws !== ws) {
        try {
          peer.ws.send(text);
        } catch {
          // ignore
        }
      }
    }
  }

  private async handleWsLeave(ws: WebSocket) {
    const meta = ws.deserializeAttachment() as WsMeta | null;
    if (!meta) return;
    const remaining = this.getRoomSockets(meta.roomCode).filter((p) => p.ws !== ws);
    const hasHost = remaining.some((p) => p.meta.role === 'host');
    const hasGuest = remaining.some((p) => p.meta.role === 'guest');
    const noticeMsg = JSON.stringify({ __sys: 'peer_reconnecting', role: meta.role });
    for (const peer of remaining) {
      try {
        peer.ws.send(noticeMsg);
      } catch {
        // ignore
      }
    }
    const now = Date.now();
    this.touchRoomActivity(meta.roomCode, true);
    if (meta.role === 'host' && !hasHost) {
      this.ctx.storage.sql.exec(
        'UPDATE rooms SET host_disconnected_at = ?, updated_at = ? WHERE code = ?',
        now,
        now,
        meta.roomCode
      );
    } else if (meta.role === 'guest' && !hasGuest) {
      this.ctx.storage.sql.exec(
        "UPDATE rooms SET guest_disconnected_at = ?, players = CASE WHEN status = 'playing' THEN players ELSE 1 END, updated_at = ? WHERE code = ?",
        now,
        now,
        meta.roomCode
      );
    }
    await this.scheduleCleanupAlarm();
  }

  webSocketClose(ws: WebSocket) {
    return this.handleWsLeave(ws);
  }

  webSocketError(ws: WebSocket) {
    return this.handleWsLeave(ws);
  }
}
