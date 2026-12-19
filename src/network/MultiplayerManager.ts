import type Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import type {
  AssistLevel,
  ChampionId,
  GameMode,
  NetPacket,
  RoomCreateOptions,
  RoomListing,
} from '../types/game';

export type NetRole = 'offline' | 'host' | 'guest' | 'spectator';

export type NetHealthKind = 'healthy' | 'lagging' | 'reconnecting' | 'peer_reconnecting';

export interface NetHealthSnapshot {
  kind: NetHealthKind;
  attempt: number;
  deadlineAtMs: number | null;
  title: string;
  detail: string;
}

export interface PresenceStats {
  online: number;
  inMatch: number;
}

export interface WorldInvitePayload {
  code: string;
  roomName: string;
  gameMode: GameMode;
  players: number;
  maxPlayers: number;
  hasPassword: boolean;
}

export interface WorldChatMessage {
  id: string;
  kind: 'chat' | 'invite';
  sender: string;
  text: string;
  ts: number;
  invite?: WorldInvitePayload;
}

export interface MultiplayerEvents {
  onStatusChange: (status: string, connected: boolean) => void;
  onPacket: (packet: NetPacket) => void;
  onPeerClosed: (who: 'host' | 'guest', reason?: string, roomClosed?: boolean) => void;
  onSeatLeft?: (seatIndex: number, name: string, activePlayers: number) => void;
  onHealthChange?: (health: NetHealthSnapshot) => void;
  onLobbyUpdated?: () => void;
  onLobbyRoomsPush?: (rooms: RoomListing[], backendOnline: boolean) => void;
  onPresencePush?: (stats: PresenceStats) => void;
  onWorldChatHistory?: (messages: WorldChatMessage[]) => void;
  onWorldChatMessage?: (message: WorldChatMessage, isSelf: boolean) => void;
  onWorldNotice?: (error: string) => void;
}

const LOCAL_ROOMS_KEY = 'bida3d_local_rooms_v1';
const LOCAL_TTL_MS = 18_000;
const CLIENT_ID_KEY = 'bida3d_tab_client_id_v1';
const ACTIVE_SESSION_KEY = 'bida3d_active_session_v1';
const PEER_RECONNECT_GRACE_MS = 26_000;

export interface SavedRoomSession {
  code: string;
  role: 'host' | 'guest' | 'spectator';
  password?: string;
  savedAt: number;
}

const RAW_BACKEND_ORIGIN =
  (import.meta.env.VITE_BACKEND_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '') || '';

function buildApiUrl(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return RAW_BACKEND_ORIGIN ? `${RAW_BACKEND_ORIGIN}${clean}` : `.${clean}`;
}

function buildWsUrl(pathWithQuery: string): string {
  const clean = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  if (RAW_BACKEND_ORIGIN) {
    const u = new URL(RAW_BACKEND_ORIGIN, window.location.href);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}${clean}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${clean}`;
}

function getOrCreateClientId(): string {
  try {
    const existing = sessionStorage.getItem(CLIENT_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)
        : `c${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
    sessionStorage.setItem(CLIENT_ID_KEY, generated);
    return generated;
  } catch {
    return `c${Math.random().toString(36).slice(2, 12)}`;
  }
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
    return out;
  }
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sortRoomList(rooms: RoomListing[]): RoomListing[] {
  return [...rooms].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
}

function readLocalRooms(): Record<string, RoomListing & { _pwd?: string }> {
  try {
    const raw = localStorage.getItem(LOCAL_ROOMS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, RoomListing & { _pwd?: string }>;
    const now = Date.now();
    const fresh: Record<string, RoomListing & { _pwd?: string }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && now - (v.updatedAt || 0) < LOCAL_TTL_MS) {
        fresh[k] = v;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

function writeLocalRoom(code: string, room: (RoomListing & { _pwd?: string }) | null) {
  try {
    const map = readLocalRooms();
    if (room === null) {
      delete map[code];
    } else {
      map[code] = room;
    }
    localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota / privacy mode
  }
}

function pruneLocalRoomsExcept(keepCode: string | null) {
  try {
    const map = readLocalRooms();
    let changed = false;
    for (const k of Object.keys(map)) {
      if (k !== keepCode) {
        delete map[k];
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore
  }
}

export class MultiplayerManager {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private ws: WebSocket | null = null;
  private wsConnectedToPeer = false;
  private bc: BroadcastChannel | null = null;
  private lobbyBus: BroadcastChannel | null = null;

  // Real-time /ws/lobby watcher + persistent low-overhead presence state
  private lobbyWs: WebSocket | null = null;
  private lobbyWatchDesired = false;
  private presenceStreamDesired = true;
  private presenceUid = '';
  private presenceInMatch = false;
  private latestPresence: PresenceStats | null = null;
  private lobbySnapshotReady = false;
  private lobbyRoomsMap = new Map<string, RoomListing>();
  private lobbyPingTimer: number | null = null;
  private lobbyReconnectTimer: number | null = null;
  private lobbyRetryCount = 0;
  private worldChatCache: WorldChatMessage[] = [];
  private pendingLobbyFrames: string[] = [];
  private lastWorldChatSentAt = 0;
  private lastWorldInviteSentAt = 0;

  // NTP-style server clock offset & RTT estimator
  private serverClockOffsetMs = 0;
  private pingMs = 0;
  private pendingPingSentAt = 0;
  private pendingLobbyPingSentAt = 0;
  private idleEdgePingTimer: number | null = null;
  private netOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  private health: NetHealthSnapshot = {
    kind: 'healthy',
    attempt: 0,
    deadlineAtMs: null,
    title: '',
    detail: '',
  };
  private clockSamples: Array<{ rtt: number; offset: number }> = [];
  private keepaliveTickCount = 0;
  private lastTimePingAt = 0;
  private timeSyncTimers: number[] = [];

  private readonly clientId = getOrCreateClientId();
  private role: NetRole = 'offline';
  private roomCode = '';
  private currentRoom: RoomListing | null = null;
  private hostPassword = '';
  private useBroadcastFallback = false;
  private fallbackHeartbeatTimer: number | null = null;
  private wsPingTimer: number | null = null;
  private wsReconnectTimer: number | null = null;
  private peerGraceTimer: number | null = null;
  private lastPongAt = 0;
  private reconnectAttempts = 0;
  private manualDisconnect = false;
  private pendingReliablePackets: NetPacket[] = [];
  private events: MultiplayerEvents;

  constructor(events: MultiplayerEvents) {
    this.events = events;
    if (typeof BroadcastChannel !== 'undefined') {
      this.lobbyBus = new BroadcastChannel('bida3d-lobby-bus');
      this.lobbyBus.onmessage = (ev) => {
        const data = ev.data as { type?: string; message?: WorldChatMessage } | null;
        if (data?.type === 'world_chat_local' && data.message) {
          this.appendWorldChatCache(data.message);
          this.events.onWorldChatMessage?.(data.message, false);
          return;
        }
        this.events.onLobbyUpdated?.();
      };
    }
    window.addEventListener('online', this.onBrowserOnline);
    window.addEventListener('offline', this.onBrowserOffline);
    document.addEventListener('visibilitychange', this.onDocVisible);
    this.startEdgePingSampler();
  }

  private setHealth(next: NetHealthSnapshot) {
    if (
      this.health.kind === next.kind &&
      this.health.attempt === next.attempt &&
      this.health.deadlineAtMs === next.deadlineAtMs &&
      this.health.title === next.title &&
      this.health.detail === next.detail
    ) {
      return;
    }
    this.health = next;
    this.events.onHealthChange?.(next);
  }

  getHealth(): NetHealthSnapshot {
    return this.health;
  }

  private recordRttSample(rttRaw: number) {
    const rtt = Math.max(1, Math.min(5000, rttRaw));
    this.netOffline = false;
    this.pingMs = this.pingMs <= 0 ? rtt : this.pingMs * 0.62 + rtt * 0.38;
  }

  private startEdgePingSampler() {
    if (typeof window === 'undefined') return;
    const probe = async () => {
      if (document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.netOffline = true;
        return;
      }
      if (
        (this.ws &&
          (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) ||
        (this.lobbyWs &&
          (this.lobbyWs.readyState === WebSocket.OPEN ||
            this.lobbyWs.readyState === WebSocket.CONNECTING))
      ) {
        return;
      }
      const t0 = performance.now();
      try {
        const res = await fetch('./manifest.webmanifest', {
          method: 'HEAD',
          cache: 'no-store',
        });
        if (res.ok) {
          this.recordRttSample(performance.now() - t0);
        }
      } catch {
        // ignore transient offline fetch error
      }
    };
    this.idleEdgePingTimer = window.setInterval(() => {
      void probe();
    }, 15_000);
  }

  private onBrowserOffline = () => {
    this.netOffline = true;
    this.pendingPingSentAt = 0;
    if (!this.manualDisconnect && this.role !== 'offline' && this.roomCode) {
      this.wsConnectedToPeer = false;
      this.setHealth({
        kind: 'reconnecting',
        attempt: Math.max(1, this.reconnectAttempts),
        deadlineAtMs: null,
        title: 'MẤT KẾT NỐI MẠNG',
        detail: 'Thiết bị đang ngoại tuyến — Đang chờ Wi-Fi / 4G để kết nối lại...',
      });
      this.events.onStatusChange('Mất kết nối Internet — Đang chờ mạng...', false);
      if (this.ws) {
        try {
          this.ws.close(4001, 'browser_offline');
        } catch {
          // ignore
        }
      }
    }
  };

  private onBrowserOnline = () => {
    this.netOffline = false;
    if (!this.manualDisconnect && this.role !== 'offline' && this.roomCode) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.reconnectAttempts = 0;
        this.scheduleWsReconnect(120);
      }
    }
    if ((this.presenceStreamDesired || this.lobbyWatchDesired) && (!this.lobbyWs || this.lobbyWs.readyState !== WebSocket.OPEN)) {
      this.connectLobbyStream();
    }
  };

  private onDocVisible = () => {
    if (document.hidden) return;
    if ((this.presenceStreamDesired || this.lobbyWatchDesired) && (!this.lobbyWs || this.lobbyWs.readyState !== WebSocket.OPEN)) {
      this.connectLobbyStream();
    }
    if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempts = 0;
      this.scheduleWsReconnect(80);
    } else {
      try {
        if (Date.now() - this.lastTimePingAt >= 12_000) {
          this.sendTimePing();
        } else {
          this.ws.send('{"__sys":"ping"}');
        }
      } catch {
        this.scheduleWsReconnect(80);
      }
    }
  };

  getRole(): NetRole {
    return this.role;
  }

  getRoomCode(): string {
    return this.roomCode;
  }

  getCurrentRoom(): RoomListing | null {
    return this.currentRoom;
  }

  getClientId(): string {
    return this.clientId;
  }

  private saveActiveSession(code: string, role: 'host' | 'guest' | 'spectator', password?: string) {
    try {
      const payload: SavedRoomSession = {
        code,
        role,
        password: password || undefined,
        savedAt: Date.now(),
      };
      sessionStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(payload));
    } catch {
      // ignore privacy mode
    }
  }

  clearSavedSession() {
    try {
      sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch {
      // ignore
    }
  }

  getSavedSession(): SavedRoomSession | null {
    try {
      const raw = sessionStorage.getItem(ACTIVE_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SavedRoomSession;
      if (
        !parsed?.code ||
        (parsed.role !== 'host' && parsed.role !== 'guest' && parsed.role !== 'spectator')
      ) {
        return null;
      }
      // Expire stale saved sessions older than 2 hours
      if (Date.now() - (parsed.savedAt || 0) > 2 * 3600_000) {
        this.clearSavedSession();
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async resumeSavedSession(): Promise<{
    ok: boolean;
    role?: 'host' | 'guest' | 'spectator';
    room?: RoomListing;
  }> {
    const saved = this.getSavedSession();
    if (!saved) return { ok: false };
    const info = await this.fetchRoomInfo(saved.code);
    if (!info) {
      this.clearSavedSession();
      return { ok: false };
    }
    if (saved.role === 'guest' || saved.role === 'spectator') {
      const res = await this.joinRoom(
        saved.code,
        saved.password || '',
        saved.role === 'spectator'
      );
      if (!res.ok) {
        this.clearSavedSession();
        return { ok: false };
      }
      return { ok: true, role: res.spectate ? 'spectator' : 'guest', room: res.room };
    }
    // Returning host after accidental F5 within 45s grace window
    this.disconnect({ notifyServer: false, keepSavedSession: true });
    this.setLobbyWatchActive(false);
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.role = 'host';
    this.roomCode = saved.code;
    this.hostPassword = saved.password || '';
    this.currentRoom = info;
    const wsRes = await this.connectWebSocket(saved.code, 'host');
    if (!wsRes.ok || wsRes.rejectedReason) {
      this.disconnect({ notifyServer: false });
      return { ok: false };
    }
    this.setupBroadcastChannel(saved.code);
    this.saveActiveSession(saved.code, 'host', this.hostPassword);
    return { ok: true, role: 'host', room: this.currentRoom || info };
  }

  getServerNow(): number {
    return Date.now() + this.serverClockOffsetMs;
  }

  getPingMs(): number {
    if (this.netOffline) return -1;
    if (this.role !== 'offline' && !this.manualDisconnect) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return this.useBroadcastFallback ? 1 : -1;
      }
      if (this.pendingPingSentAt > 0) {
        const inflight = performance.now() - this.pendingPingSentAt;
        if (inflight > this.pingMs && inflight >= 180) {
          return Math.round(inflight);
        }
      }
    }
    return Math.round(this.pingMs);
  }

  isConnected(): boolean {
    return (
      (this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.wsConnectedToPeer) ||
      (this.conn !== null && this.conn.open) ||
      this.useBroadcastFallback
    );
  }

  isLobbyStreamLive(): boolean {
    return (
      this.lobbyWs !== null &&
      this.lobbyWs.readyState === WebSocket.OPEN &&
      this.lobbySnapshotReady
    );
  }

  private emitPresence(onlineRaw: unknown, inMatchRaw: unknown) {
    if (typeof onlineRaw !== 'number' || !Number.isFinite(onlineRaw)) return;
    const online = Math.max(1, Math.trunc(onlineRaw));
    const inMatch =
      typeof inMatchRaw === 'number' && Number.isFinite(inMatchRaw)
        ? Math.max(0, Math.min(online, Math.trunc(inMatchRaw)))
        : 0;
    if (
      this.latestPresence &&
      this.latestPresence.online === online &&
      this.latestPresence.inMatch === inMatch
    ) {
      return;
    }
    this.latestPresence = { online, inMatch };
    this.events.onPresencePush?.(this.latestPresence);
  }

  getLatestPresence(): PresenceStats | null {
    return this.latestPresence;
  }

  getWorldChatHistory(): WorldChatMessage[] {
    return this.worldChatCache;
  }

  private appendWorldChatCache(msg: WorldChatMessage) {
    if (!msg || !msg.id) return;
    if (this.worldChatCache.some((m) => m.id === msg.id)) return;
    this.worldChatCache.push(msg);
    if (this.worldChatCache.length > 28) {
      this.worldChatCache.splice(0, this.worldChatCache.length - 28);
    }
  }

  sendWorldChat(senderRaw: string, textRaw: string): { ok: boolean; error?: string } {
    if (this.presenceInMatch) {
      return { ok: false, error: 'Đang trong bàn đấu.' };
    }
    const text = textRaw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 140);
    if (!text) {
      return { ok: false, error: 'Vui lòng nhập nội dung tin nhắn.' };
    }
    const now = Date.now();
    if (now - this.lastWorldChatSentAt < 1500) {
      return { ok: false, error: 'Chờ 1–2 giây trước khi gửi tin tiếp theo.' };
    }
    this.lastWorldChatSentAt = now;
    const sender = senderRaw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 22) || 'Cơ thủ';
    const frame = JSON.stringify({ __sys: 'world_chat_send', sender, text });

    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(frame);
        return { ok: true };
      } catch {
        // fall through
      }
    }
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.CONNECTING) {
      if (this.pendingLobbyFrames.length < 4) this.pendingLobbyFrames.push(frame);
      return { ok: true };
    }

    // Offline / static BroadcastChannel fallback
    const localEntry: WorldChatMessage = {
      id: `local_wc_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'chat',
      sender,
      text,
      ts: now,
    };
    this.appendWorldChatCache(localEntry);
    this.events.onWorldChatMessage?.(localEntry, true);
    this.lobbyBus?.postMessage({ type: 'world_chat_local', message: localEntry });
    this.connectLobbyStream();
    return { ok: true };
  }

  sendWorldInvite(opts: {
    code: string;
    roomName: string;
    hostName: string;
    gameMode: GameMode;
    players: number;
    maxPlayers: number;
    hasPassword: boolean;
  }): { ok: boolean; waitSec?: number; error?: string } {
    if (this.presenceInMatch) {
      return { ok: false, error: 'Đang trong bàn đấu.' };
    }
    const code = opts.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!code) return { ok: false, error: 'Mã bàn không hợp lệ.' };
    const now = Date.now();
    const remainMs = 12_000 - (now - this.lastWorldInviteSentAt);
    if (remainMs > 0) {
      const waitSec = Math.max(1, Math.ceil(remainMs / 1000));
      return { ok: false, waitSec, error: `Chờ ${waitSec}s trước khi mời lại kênh thế giới.` };
    }
    this.lastWorldInviteSentAt = now;
    const frame = JSON.stringify({
      __sys: 'world_invite_send',
      code,
      roomName: opts.roomName.slice(0, 42),
      hostName: opts.hostName.slice(0, 22),
      gameMode: opts.gameMode,
      players: opts.players,
      maxPlayers: opts.maxPlayers,
      hasPassword: opts.hasPassword,
    });

    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(frame);
        return { ok: true };
      } catch {
        // fall through
      }
    }
    if (!this.lobbyWs || this.lobbyWs.readyState > WebSocket.OPEN) {
      this.connectLobbyStream();
    }
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.CONNECTING) {
      if (this.pendingLobbyFrames.length < 4) this.pendingLobbyFrames.push(frame);
      return { ok: true };
    }

    const localEntry: WorldChatMessage = {
      id: `local_wi_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'invite',
      sender: opts.hostName.slice(0, 22) || 'Chủ bàn',
      text: `mời vào bàn ${opts.roomName.slice(0, 42)}`,
      ts: now,
      invite: {
        code,
        roomName: opts.roomName.slice(0, 42),
        gameMode: opts.gameMode,
        players: opts.players,
        maxPlayers: opts.maxPlayers,
        hasPassword: opts.hasPassword,
      },
    };
    this.appendWorldChatCache(localEntry);
    this.events.onWorldChatMessage?.(localEntry, true);
    this.lobbyBus?.postMessage({ type: 'world_chat_local', message: localEntry });
    return { ok: true };
  }

  setPresenceIdentity(patch: { userId?: string; inMatch?: boolean }) {
    const nextUid = patch.userId !== undefined ? patch.userId.trim().slice(0, 48) : this.presenceUid;
    const nextInMatch =
      typeof patch.inMatch === 'boolean' ? patch.inMatch : this.presenceInMatch;
    const changed = nextUid !== this.presenceUid || nextInMatch !== this.presenceInMatch;
    this.presenceUid = nextUid;
    this.presenceInMatch = nextInMatch;
    this.presenceStreamDesired = true;

    if (!this.lobbyWs || this.lobbyWs.readyState > WebSocket.OPEN) {
      this.connectLobbyStream();
      return;
    }
    if (changed && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(
          JSON.stringify({
            __sys: 'presence_state',
            uid: this.presenceUid,
            inMatch: this.presenceInMatch,
          })
        );
      } catch {
        // reconnect will sync via query string
      }
    }
  }

  /**
   * Enables or disables live public room-list UI notifications while keeping the lightweight
   * `/ws/lobby` hibernatable presence socket alive (0 HTTP polling / 0 reconnect churn).
   */
  setLobbyWatchActive(active: boolean) {
    this.lobbyWatchDesired = active;
    if (!this.lobbyWs || this.lobbyWs.readyState > WebSocket.OPEN) {
      this.connectLobbyStream();
      return;
    }
    if (active && this.lobbySnapshotReady) {
      this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
    }
  }

  private closeLobbyStream() {
    if (this.lobbyPingTimer !== null) {
      window.clearInterval(this.lobbyPingTimer);
      this.lobbyPingTimer = null;
    }
    if (this.lobbyReconnectTimer !== null) {
      window.clearTimeout(this.lobbyReconnectTimer);
      this.lobbyReconnectTimer = null;
    }
    this.lobbySnapshotReady = false;
    if (this.lobbyWs) {
      try {
        this.lobbyWs.onclose = null;
        this.lobbyWs.onerror = null;
        this.lobbyWs.close();
      } catch {
        // ignore
      }
      this.lobbyWs = null;
    }
  }

  private connectLobbyStream() {
    if ((!this.presenceStreamDesired && !this.lobbyWatchDesired) || typeof WebSocket === 'undefined') {
      return;
    }
    if (
      this.lobbyWs &&
      (this.lobbyWs.readyState === WebSocket.CONNECTING || this.lobbyWs.readyState === WebSocket.OPEN)
    ) {
      return;
    }
    const keepWatch = this.lobbyWatchDesired;
    this.closeLobbyStream();
    this.lobbyWatchDesired = keepWatch;

    try {
      const qs = new URLSearchParams({
        cid: this.clientId,
        inMatch: this.presenceInMatch ? '1' : '0',
      });
      if (this.presenceUid) qs.set('uid', this.presenceUid);
      const ws = new WebSocket(buildWsUrl(`/ws/lobby?${qs.toString()}`));
      this.lobbyWs = ws;

      ws.onopen = () => {
        if (this.lobbyWs !== ws) return;
        this.netOffline = false;
        this.lobbyRetryCount = 0;
        const sendLobbyPing = () => {
          if (this.lobbyWs === ws && ws.readyState === WebSocket.OPEN) {
            try {
              this.pendingLobbyPingSentAt = performance.now();
              ws.send('{"__sys":"ping"}');
            } catch {
              // ignore
            }
          }
        };
        sendLobbyPing();
        // 45s keepalive answered at Cloudflare C++ Edge via setWebSocketAutoResponse (0 DO requests!)
        this.lobbyPingTimer = window.setInterval(sendLobbyPing, 45_000);
        // Sync latest state in case user logged in or entered a match while socket was connecting
        try {
          ws.send(
            JSON.stringify({
              __sys: 'presence_state',
              uid: this.presenceUid,
              inMatch: this.presenceInMatch,
            })
          );
          if (this.pendingLobbyFrames.length > 0) {
            const queued = this.pendingLobbyFrames.splice(0, this.pendingLobbyFrames.length);
            for (const f of queued) ws.send(f);
          }
        } catch {
          // ignore
        }
      };

      ws.onmessage = (ev) => {
        if (this.lobbyWs !== ws) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            __sys?: string;
            rooms?: RoomListing[];
            room?: RoomListing;
            code?: string;
            online?: number;
            inMatch?: number;
            worldChat?: WorldChatMessage[];
            messages?: WorldChatMessage[];
            message?: WorldChatMessage;
            self?: boolean;
            error?: string;
            serverTime?: number;
          };
          if (msg.__sys === 'pong') {
            if (this.pendingLobbyPingSentAt > 0) {
              this.recordRttSample(performance.now() - this.pendingLobbyPingSentAt);
              this.pendingLobbyPingSentAt = 0;
            }
            return;
          }
          if (typeof msg.serverTime === 'number' && this.clockSamples.length === 0) {
            this.serverClockOffsetMs = msg.serverTime - Date.now();
          }
          if (typeof msg.online === 'number') {
            this.emitPresence(msg.online, msg.inMatch);
          }
          if (msg.__sys === 'presence') {
            return;
          }
          if (msg.__sys === 'world_chat' && msg.message) {
            this.appendWorldChatCache(msg.message);
            if (!this.presenceInMatch) {
              this.events.onWorldChatMessage?.(msg.message, Boolean(msg.self));
            }
            return;
          }
          if (msg.__sys === 'world_chat_history' && Array.isArray(msg.messages)) {
            this.worldChatCache = msg.messages.slice(-28);
            if (!this.presenceInMatch) {
              this.events.onWorldChatHistory?.(this.worldChatCache);
            }
            return;
          }
          if (msg.__sys === 'world_notice' && typeof msg.error === 'string') {
            if (!this.presenceInMatch) {
              this.events.onWorldNotice?.(msg.error);
            }
            return;
          }

          if (msg.__sys === 'lobby_snapshot' && Array.isArray(msg.rooms)) {
            if (Array.isArray(msg.worldChat)) {
              this.worldChatCache = msg.worldChat.slice(-28);
              if (!this.presenceInMatch) {
                this.events.onWorldChatHistory?.(this.worldChatCache);
              }
            }
            this.lobbyRoomsMap.clear();
            for (const r of msg.rooms) {
              if (r && r.code) this.lobbyRoomsMap.set(r.code, r);
            }
            this.lobbySnapshotReady = true;
            pruneLocalRoomsExcept(this.role === 'host' && this.roomCode ? this.roomCode : null);
            if (this.lobbyWatchDesired) {
              this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
            }
            return;
          }

          if (msg.__sys === 'lobby_upsert' && msg.room?.code) {
            if (msg.room.isPublic) {
              this.lobbyRoomsMap.set(msg.room.code, msg.room);
            } else {
              this.lobbyRoomsMap.delete(msg.room.code);
            }
            this.lobbySnapshotReady = true;
            if (this.lobbyWatchDesired) {
              this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
            }
            return;
          }

          if (msg.__sys === 'lobby_remove' && msg.code) {
            this.lobbyRoomsMap.delete(msg.code);
            if (this.lobbyWatchDesired) {
              this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
            }
          }
        } catch {
          // ignore malformed frame
        }
      };

      const scheduleRetry = () => {
        if (this.lobbyWs !== ws) return;
        this.lobbyWs = null;
        this.lobbySnapshotReady = false;
        if (this.lobbyPingTimer !== null) {
          window.clearInterval(this.lobbyPingTimer);
          this.lobbyPingTimer = null;
        }
        if ((this.presenceStreamDesired || this.lobbyWatchDesired) && this.lobbyReconnectTimer === null) {
          const delay = Math.min(10_000, 2500 + this.lobbyRetryCount * 1500);
          this.lobbyRetryCount += 1;
          this.lobbyReconnectTimer = window.setTimeout(() => {
            this.lobbyReconnectTimer = null;
            this.connectLobbyStream();
          }, delay);
        }
      };

      ws.onerror = scheduleRetry;
      ws.onclose = scheduleRetry;
    } catch {
      // fallback to HTTP listPublicRooms
    }
  }

  private recordClockSample(t0: number, serverTs: number) {
    const now = Date.now();
    const rtt = Math.max(1, now - t0);
    if (rtt > 4000) return; // discard extreme tab-freeze outlier
    const offset = serverTs - (t0 + rtt * 0.5);
    this.clockSamples.push({ rtt, offset });
    if (this.clockSamples.length > 6) {
      this.clockSamples.shift();
    }
    // Best NTP sample is the one with minimum RTT (minimum Asymmetric Queue Delay)
    let best = this.clockSamples[0];
    for (const s of this.clockSamples) {
      if (s.rtt < best.rtt) best = s;
    }
    this.serverClockOffsetMs = best.offset;
    this.pingMs = this.pingMs === 0 ? rtt : this.pingMs * 0.7 + rtt * 0.3;
  }

  private sendTimePing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const now = Date.now();
      this.lastTimePingAt = now;
      this.ws.send(JSON.stringify({ __sys: 'time_ping', t0: now }));
    } catch {
      // ignore
    }
  }

  private triggerInitialTimeSyncBurst() {
    for (const id of this.timeSyncTimers) window.clearTimeout(id);
    this.timeSyncTimers = [];
    this.sendTimePing();
    for (const delay of [260, 650, 1400]) {
      this.timeSyncTimers.push(
        window.setTimeout(() => {
          this.sendTimePing();
        }, delay)
      );
    }
  }

  /**
   * Lists live public tables from `/ws/lobby` cache when connected, or `/api/rooms` HTTP API.
   */
  async listPublicRooms(modeFilter = 'all'): Promise<{ rooms: RoomListing[]; backendOnline: boolean }> {
    if (this.isLobbyStreamLive()) {
      const all = [...this.lobbyRoomsMap.values()].filter(
        (r) => !modeFilter || modeFilter === 'all' || r.gameMode === modeFilter
      );
      return { rooms: sortRoomList(all), backendOnline: true };
    }

    try {
      const qs = modeFilter && modeFilter !== 'all' ? `?mode=${encodeURIComponent(modeFilter)}` : '';
      const res = await fetch(buildApiUrl(`/api/rooms${qs}`), { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {
          rooms?: RoomListing[];
          online?: number;
          inMatch?: number;
          serverTime?: number;
        };
        if (typeof data.serverTime === 'number' && this.clockSamples.length === 0) {
          this.serverClockOffsetMs = data.serverTime - Date.now();
        }
        if (typeof data.online === 'number') {
          this.emitPresence(data.online, data.inMatch);
        }
        const serverRooms = sortRoomList(data.rooms || []);
        if (!modeFilter || modeFilter === 'all') {
          this.lobbyRoomsMap.clear();
          for (const r of serverRooms) this.lobbyRoomsMap.set(r.code, r);
        }
        pruneLocalRoomsExcept(this.role === 'host' && this.roomCode ? this.roomCode : null);
        return { rooms: serverRooms, backendOnline: true };
      }
    } catch {
      // backend not mounted (static host) -> fall back to local rooms
    }

    const merged = new Map<string, RoomListing>();
    const localMap = readLocalRooms();
    for (const r of Object.values(localMap)) {
      if (!r.isPublic) continue;
      if (modeFilter && modeFilter !== 'all' && r.gameMode !== modeFilter) continue;
      const { _pwd: _, ...pub } = r;
      merged.set(r.code, pub);
    }

    return { rooms: sortRoomList([...merged.values()]), backendOnline: false };
  }

  async fetchRoomInfo(codeRaw: string): Promise<RoomListing | null> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return null;
    try {
      const res = await fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(code)}`), {
        cache: 'no-store',
      });
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        if (!res.ok) return null;
        const data = (await res.json()) as { room?: RoomListing };
        return data.room ?? null;
      }
    } catch {
      // static host fallback below
    }
    const local = readLocalRooms()[code];
    if (local) {
      const { _pwd: _, ...pub } = local;
      return pub;
    }
    return null;
  }

  async verifyRoomPassword(
    codeRaw: string,
    password: string,
    spectate = false
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing; spectate?: boolean }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    try {
      const res = await fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(code)}/verify`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, clientId: this.clientId, spectate }),
      });
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        return (await res.json()) as {
          ok: boolean;
          error?: string;
          room?: RoomListing;
          spectate?: boolean;
        };
      }
    } catch {
      // fallback to local check when offline/static host
    }
    const local = readLocalRooms()[code];
    if (local) {
      if (local._pwd && local._pwd !== password.trim()) {
        return { ok: false, error: 'Mật khẩu phòng không chính xác.' };
      }
      const { _pwd: _, ...pub } = local;
      const autoSpec = spectate || pub.status === 'playing' || pub.players >= pub.maxPlayers;
      return { ok: true, room: pub, spectate: autoSpec };
    }
    return { ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' };
  }

  async createRoom(opts: RoomCreateOptions): Promise<RoomListing> {
    this.disconnect();
    this.setLobbyWatchActive(false);
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.role = 'host';
    this.roomCode = makeRoomCode();
    this.hostPassword = (opts.password || '').trim();

    const now = Date.now();
    const listing: RoomListing = {
      code: this.roomCode,
      name: opts.roomName.trim() || `Bàn #${this.roomCode}`,
      hostName: opts.hostName.trim() || 'Chủ bàn',
      hostChampion: opts.hostChampion,
      gameMode: opts.gameMode,
      assistLevel: opts.assistLevel,
      targetScore: opts.targetScore,
      isPublic: opts.isPublic,
      hasPassword: Boolean(this.hostPassword),
      status: 'waiting',
      players: 1,
      maxPlayers: opts.maxPlayers,
      createdAt: now,
      updatedAt: now,
    };
    this.currentRoom = listing;

    this.events.onStatusChange(`Đang mở bàn ${this.roomCode}...`, false);

    // 1. Register room on dedicated GameRoom Durable Object
    let registeredOnBackend = false;
    try {
      const res = await fetch(buildApiUrl('/api/rooms'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': this.clientId },
        body: JSON.stringify({
          code: this.roomCode,
          name: listing.name,
          maxPlayers: listing.maxPlayers,
          hostName: listing.hostName,
          hostChampion: listing.hostChampion,
          clientId: this.clientId,
          gameMode: listing.gameMode,
          assistLevel: listing.assistLevel,
          targetScore: listing.targetScore,
          isPublic: listing.isPublic,
          password: this.hostPassword,
          status: 'waiting',
        }),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = (await res.json()) as { room?: RoomListing };
        if (data.room) this.currentRoom = data.room;
        registeredOnBackend = true;
      }
    } catch {
      // static host fallback
    }

    // 2. Only publish to localStorage fallback when running without backend
    if (!registeredOnBackend && opts.maxPlayers > 2) {
      this.disconnect({notifyServer:false});
      throw new Error('Cần kết nối máy chủ để mở bàn trên 2 người.');
    }
    if (!registeredOnBackend) {
      writeLocalRoom(this.roomCode, { ...this.currentRoom, _pwd: this.hostPassword || undefined });
      this.lobbyBus?.postMessage({ type: 'refresh' });
    }

    // 3. Connect primary WebSocket relay + BroadcastChannel (PeerJS only if WS unavailable)
    const wsRes = await this.connectWebSocket(this.roomCode, 'host');
    this.setupBroadcastChannel(this.roomCode);
    if (!wsRes.ok) {
      void this.startPeerHost(this.roomCode);
    }
    this.saveActiveSession(this.roomCode, 'host', this.hostPassword);

    // 4. Fallback heartbeat timer ONLY acts if WebSocket is closed or using localStorage fallback
    // (Zero 4-second HTTP polling spam when WebSocket is open!)
    this.fallbackHeartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.useBroadcastFallback) {
        return;
      }
      void this.sendHostHttpHeartbeat();
    }, 6000);

    this.events.onStatusChange(
      listing.isPublic
        ? `Bàn đã mở công khai · Chờ đối thủ vào bàn`
        : `Bàn riêng tư ${this.roomCode} · Chia sẻ mã để mời`,
      false
    );
    return this.currentRoom;
  }

  async updateRoomMeta(patch: {
    name?: string;
    hostName?: string;
    hostChampion?: ChampionId;
    guestName?: string;
    guestChampion?: ChampionId;
    gameMode?: GameMode;
    assistLevel?: AssistLevel;
    targetScore?: number;
    status?: 'waiting' | 'playing';
    players?: number;
  }) {
    if (this.role !== 'host' || !this.currentRoom) return;
    this.currentRoom = {
      ...this.currentRoom,
      ...patch,
      updatedAt: Date.now(),
    };
    if (this.useBroadcastFallback) {
      writeLocalRoom(this.roomCode, { ...this.currentRoom, _pwd: this.hostPassword || undefined });
      this.lobbyBus?.postMessage({ type: 'refresh' });
    }

    // Fast path: push room metadata directly over the open WebSocket (0 HTTP overhead)
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(
          JSON.stringify({
            __sys: 'room_meta',
            name: this.currentRoom.name,
            hostName: this.currentRoom.hostName,
            hostChampion: this.currentRoom.hostChampion,
            guestName: this.currentRoom.guestName ?? '',
            guestChampion: this.currentRoom.guestChampion ?? '',
            gameMode: this.currentRoom.gameMode,
            assistLevel: this.currentRoom.assistLevel,
            targetScore: this.currentRoom.targetScore,
            status: this.currentRoom.status,
            players: this.currentRoom.players,
          })
        );
        return;
      } catch {
        // fall through to HTTP heartbeat fallback
      }
    }

    await this.sendHostHttpHeartbeat();
  }

  private async sendHostHttpHeartbeat() {
    if (this.manualDisconnect || this.role !== 'host' || !this.roomCode || !this.currentRoom) return;
    this.currentRoom.updatedAt = Date.now();
    if (this.useBroadcastFallback) {
      writeLocalRoom(this.roomCode, { ...this.currentRoom, _pwd: this.hostPassword || undefined });
    }
    try {
      const res = await fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(this.roomCode)}/heartbeat`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': this.clientId },
        body: JSON.stringify({
          clientId: this.clientId,
          name: this.currentRoom.name,
          hostName: this.currentRoom.hostName,
          hostChampion: this.currentRoom.hostChampion,
          guestName: this.currentRoom.guestName ?? '',
          guestChampion: this.currentRoom.guestChampion ?? '',
          gameMode: this.currentRoom.gameMode,
          assistLevel: this.currentRoom.assistLevel,
          targetScore: this.currentRoom.targetScore,
          status: this.currentRoom.status,
          players: this.currentRoom.players,
        }),
      });
      if (res.status === 404 && !this.manualDisconnect && this.role === 'host') {
        await fetch(buildApiUrl('/api/rooms'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client-Id': this.clientId },
          body: JSON.stringify({
            code: this.roomCode,
            name: this.currentRoom.name,
            hostName: this.currentRoom.hostName,
            hostChampion: this.currentRoom.hostChampion,
            clientId: this.clientId,
            gameMode: this.currentRoom.gameMode,
            assistLevel: this.currentRoom.assistLevel,
            targetScore: this.currentRoom.targetScore,
            isPublic: this.currentRoom.isPublic,
            password: this.hostPassword,
            status: this.currentRoom.status,
          }),
        });
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.reconnectAttempts = 0;
          void this.connectWebSocket(this.roomCode, 'host');
        }
      }
    } catch {
      // ignore transient error
    }
  }

  async joinRoom(
    codeRaw: string,
    password = '',
    spectate = false
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing; spectate?: boolean }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return { ok: false, error: 'Mã bàn không hợp lệ.' };

    const check = await this.verifyRoomPassword(code, password, spectate);
    if (!check.ok) {
      return { ok: false, error: check.error || 'Không thể vào bàn này.' };
    }

    const asSpectator = Boolean(check.spectate || spectate);
    const targetRole: 'guest' | 'spectator' = asSpectator ? 'spectator' : 'guest';

    this.disconnect();
    this.setLobbyWatchActive(false);
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.role = targetRole;
    this.roomCode = code;
    this.currentRoom = check.room || null;
    this.events.onStatusChange(
      asSpectator ? `Đang vào xem bàn ${code}...` : `Đang kết nối vào bàn ${code}...`,
      false
    );

    this.setupBroadcastChannel(code);
    const wsRes = await this.connectWebSocket(code, targetRole);

    if (wsRes.rejectedReason) {
      this.disconnect();
      return { ok: false, error: wsRes.rejectedReason };
    }

    if (wsRes.ok) {
      this.saveActiveSession(code, targetRole, password);
      return { ok: true, room: this.currentRoom || undefined, spectate: asSpectator };
    }

    if (asSpectator) {
      this.disconnect();
      return { ok: false, error: 'Chế độ khán giả yêu cầu kết nối máy chủ trực tuyến.' };
    }

    // Fallback to PeerJS P2P ONLY if no backend WebSocket is mounted (pure static deployment)
    const peerOk = await this.connectPeerGuest(code);
    if (!peerOk) {
      this.disconnect();
      return { ok: false, error: 'Không thể kết nối vào bàn này.' };
    }
    this.saveActiveSession(code, 'guest', password);
    return { ok: true, room: this.currentRoom || undefined, spectate: false };
  }

  private clearWsTimers() {
    for (const id of this.timeSyncTimers) {
      window.clearTimeout(id);
    }
    this.timeSyncTimers = [];
    if (this.wsPingTimer !== null) {
      window.clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
    if (this.wsReconnectTimer !== null) {
      window.clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.peerGraceTimer !== null) {
      window.clearTimeout(this.peerGraceTimer);
      this.peerGraceTimer = null;
    }
  }

  private startWsKeepalive() {
    if (this.wsPingTimer !== null) {
      window.clearInterval(this.wsPingTimer);
    }
    this.lastPongAt = Date.now();
    this.pendingPingSentAt = 0;
    this.keepaliveTickCount = 0;
    this.wsPingTimer = window.setInterval(() => {
      if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.onBrowserOffline();
        return;
      }
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        if (this.wsReconnectTimer === null) this.scheduleWsReconnect(250);
        return;
      }
      const nowMs = Date.now();
      const perfNow = performance.now();
      if (this.pendingPingSentAt > 0 && perfNow - this.pendingPingSentAt >= 3200) {
        const stalledMs = Math.round(perfNow - this.pendingPingSentAt);
        if (this.health.kind !== 'reconnecting') {
          this.setHealth({
            kind: 'lagging',
            attempt: 1,
            deadlineAtMs: null,
            title: 'MẠNG PHẢN HỒI CHẬM — ĐANG KẾT NỐI LẠI...',
            detail: `Độ trễ vượt ${stalledMs} ms · Đang đồng bộ lại với máy chủ...`,
          });
          this.events.onStatusChange('Mạng phản hồi chậm — Đang đồng bộ kết nối...', false);
        }
      }
      if (nowMs - this.lastPongAt > 9_500) {
        this.pendingPingSentAt = 0;
        try {
          this.ws.close(4000, 'keepalive_timeout');
        } catch {
          // ignore
        }
        return;
      }
      this.keepaliveTickCount += 1;
      try {
        // Zero-cost edge auto-response ping every 2.5s for instant RTT & lag detection;
        // wake DO for NTP clock drift refresh only once every 60s (24 * 2.5s) once calibrated.
        const clockSyncMod = this.clockSamples.length >= 3 ? 24 : 4;
        if (!document.hidden && this.keepaliveTickCount % clockSyncMod === 0) {
          this.sendTimePing();
        } else {
          if (this.pendingPingSentAt === 0) {
            this.pendingPingSentAt = perfNow;
          }
          this.ws.send('{"__sys":"ping"}');
        }
      } catch {
        this.scheduleWsReconnect(250);
      }
    }, 2500);
  }

  private scheduleWsReconnect(delayMs?: number) {
    if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
    if (this.wsReconnectTimer !== null) return;
    if (this.reconnectAttempts >= 18) {
      const who: 'host' | 'guest' = this.role === 'host' ? 'guest' : 'host';
      this.events.onStatusChange('Mất kết nối mạng quá lâu — Đã thoát bàn đấu.', false);
      this.events.onPeerClosed(who, 'Mất kết nối mạng quá lâu — Đã thoát bàn đấu.', true);
      return;
    }
    const wait = delayMs ?? Math.min(3500, 450 * Math.pow(1.35, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.setHealth({
      kind: 'reconnecting',
      attempt: this.reconnectAttempts,
      deadlineAtMs: null,
      title: 'ĐANG KẾT NỐI LẠI MẠNG...',
      detail: `Mất kết nối tới bàn ${this.roomCode} · Đang thử lại (lần ${this.reconnectAttempts})...`,
    });
    const code = this.roomCode;
    const role = this.role;

    this.wsReconnectTimer = window.setTimeout(async () => {
      this.wsReconnectTimer = null;
      if (this.manualDisconnect || this.role === 'offline' || this.roomCode !== code) return;
      const res = await this.connectWebSocket(code, role);
      if (res.rejectedReason) {
        this.events.onPeerClosed('host', res.rejectedReason, true);
        return;
      }
      if (!res.ok && !this.manualDisconnect && this.roomCode === code) {
        this.scheduleWsReconnect();
      }
    }, wait);
  }

  private connectWebSocket(
    code: string,
    role: 'host' | 'guest' | 'spectator'
  ): Promise<{ ok: boolean; rejectedReason?: string }> {
    return new Promise((resolve) => {
      if (typeof WebSocket === 'undefined') {
        resolve({ ok: false });
        return;
      }
      const wsUrl = buildWsUrl(
        `/ws?room=${encodeURIComponent(code)}&role=${role}&cid=${encodeURIComponent(this.clientId)}`
      );
      let settled = false;
      const done = (val: { ok: boolean; rejectedReason?: string }) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };

      try {
        if (this.ws) {
          try {
            this.ws.onclose = null;
            this.ws.onerror = null;
            this.ws.close();
          } catch {
            // ignore
          }
          this.ws = null;
        }

        const ws = new WebSocket(wsUrl);
        this.ws = ws;
        let openReceived = false;
        const timer = window.setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
          done({ ok: false });
        }, 7000);

        ws.onopen = () => {
          openReceived = true;
          window.clearTimeout(timer);
          this.netOffline = false;
          this.reconnectAttempts = 0;
          this.lastPongAt = Date.now();
          this.pendingPingSentAt = performance.now();
          try {
            ws.send('{"__sys":"ping"}');
          } catch {
            // ignore
          }
          this.startWsKeepalive();
          this.triggerInitialTimeSyncBurst();
          this.flushPendingReliablePackets();
          if (this.health.kind === 'reconnecting' || this.health.kind === 'lagging') {
            this.setHealth({
              kind: 'healthy',
              attempt: 0,
              deadlineAtMs: null,
              title: '',
              detail: '',
            });
          }
          window.setTimeout(() => {
            if (!settled) done({ ok: this.ws === ws && ws.readyState === WebSocket.OPEN });
          }, 45);
        };

        ws.onmessage = (ev) => {
          this.lastPongAt = Date.now();
          this.netOffline = false;
          if (this.health.kind === 'lagging') {
            this.setHealth({
              kind: 'healthy',
              attempt: 0,
              deadlineAtMs: null,
              title: '',
              detail: '',
            });
            if (this.wsConnectedToPeer) {
              this.events.onStatusChange(`Đã kết nối bàn ${code}`, true);
            }
          }
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg?.__sys === 'pong') {
              if (this.pendingPingSentAt > 0) {
                this.recordRttSample(performance.now() - this.pendingPingSentAt);
                this.pendingPingSentAt = 0;
              }
              return;
            }
            if (msg?.__sys === 'time_pong') {
              this.pendingPingSentAt = 0;
              if (typeof msg.t0 === 'number' && typeof msg.ts === 'number') {
                this.recordClockSample(msg.t0, msg.ts);
              }
              return;
            }
            if (msg?.type === 'table_state') {
              this.currentRoom = msg.room;
              this.wsConnectedToPeer =
                msg.seats.length > 1 ||
                Boolean(msg.spectator) ||
                (Array.isArray(msg.spectators) && msg.spectators.length > 0);
            }
            if (msg?.__sys === 'room_rejected') {
              const reason = String(msg.reason || 'Bàn này đã đủ người chơi.');
              this.manualDisconnect = true;
              this.clearSavedSession();
              done({ ok: false, rejectedReason: reason });
              this.events.onStatusChange(reason, false);
              return;
            }
            if (msg?.__sys === 'peer_connected') {
              if (typeof msg.serverTime === 'number' && this.clockSamples.length === 0) {
                this.serverClockOffsetMs = msg.serverTime - Date.now();
              }
              done({ ok: true });
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              this.wsConnectedToPeer = true;
              this.useBroadcastFallback = false;
              if (this.currentRoom && this.role !== 'spectator') {
                this.currentRoom.players = Math.max(2, this.currentRoom.players);
              }
              this.setHealth({
                kind: 'healthy',
                attempt: 0,
                deadlineAtMs: null,
                title: '',
                detail: '',
              });
              this.events.onStatusChange(`Đã kết nối bàn ${code}`, true);
              return;
            }
            if (msg?.__sys === 'seat_left') {
              const seatIdx = typeof msg.seat === 'number' ? msg.seat : -1;
              const departedName = typeof msg.name === 'string' ? msg.name : 'Đối thủ';
              const activePlayers = typeof msg.activePlayers === 'number' ? msg.activePlayers : 2;
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              if (this.health.kind === 'peer_reconnecting') {
                this.setHealth({
                  kind: 'healthy',
                  attempt: 0,
                  deadlineAtMs: null,
                  title: '',
                  detail: '',
                });
              }
              this.events.onSeatLeft?.(seatIdx, departedName, activePlayers);
              return;
            }
            if (msg?.__sys === 'peer_reconnecting') {
              this.wsConnectedToPeer = false;
              const graceMs =
                typeof msg.graceMs === 'number' && msg.graceMs > 1000
                  ? msg.graceMs
                  : PEER_RECONNECT_GRACE_MS;
              const whoRole = msg.role === 'host' ? 'Chủ phòng' : 'Đối thủ';
              this.setHealth({
                kind: 'peer_reconnecting',
                attempt: 1,
                deadlineAtMs: Date.now() + graceMs,
                title: `${whoRole.toUpperCase()} MẤT KẾT NỐI — ĐANG CHỜ KẾT NỐI LẠI...`,
                detail: `Tạm dừng đồng hồ lượt đánh · Bàn sẽ tự động đóng nếu không phản hồi.`,
              });
              this.events.onStatusChange(`${whoRole} mất kết nối · Đang chờ kết nối lại...`, false);
              if (this.peerGraceTimer !== null) window.clearTimeout(this.peerGraceTimer);
              this.peerGraceTimer = window.setTimeout(() => {
                this.peerGraceTimer = null;
                if (!this.wsConnectedToPeer && !this.manualDisconnect) {
                  const whoLeft: 'host' | 'guest' = this.role === 'host' ? 'guest' : 'host';
                  this.setHealth({
                    kind: 'healthy',
                    attempt: 0,
                    deadlineAtMs: null,
                    title: '',
                    detail: '',
                  });
                  const reason =
                    whoLeft === 'host'
                      ? 'Chủ phòng mất kết nối quá thời gian chờ.'
                      : 'Đối thủ mất kết nối và đã rời phòng.';
                  this.events.onStatusChange(reason, false);
                  this.events.onPeerClosed(whoLeft, reason, true);
                }
              }, graceMs + 1200);
              return;
            }
            if (msg?.__sys === 'peer_closed') {
              const whoClosed: 'host' | 'guest' = msg.role === 'guest' ? 'guest' : 'host';
              const reason = typeof msg.reason === 'string' ? msg.reason : undefined;
              const roomClosed = Boolean(msg.roomClosed || whoClosed === 'host');
              if (!settled) {
                this.manualDisconnect = true;
                done({ ok: false, rejectedReason: reason || 'Bàn không tồn tại hoặc đã đóng.' });
              }
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              this.wsConnectedToPeer = false;
              this.setHealth({
                kind: 'healthy',
                attempt: 0,
                deadlineAtMs: null,
                title: '',
                detail: '',
              });
              if (roomClosed) {
                this.manualDisconnect = true;
                this.clearSavedSession();
                this.clearWsTimers();
                if (this.fallbackHeartbeatTimer !== null) {
                  window.clearInterval(this.fallbackHeartbeatTimer);
                  this.fallbackHeartbeatTimer = null;
                }
                try {
                  ws.onclose = null;
                  ws.onerror = null;
                  ws.close();
                } catch {
                  // ignore
                }
                this.ws = null;
                this.role = 'offline';
                this.roomCode = '';
                this.currentRoom = null;
                this.hostPassword = '';
              } else if (this.currentRoom) {
                this.currentRoom.players = 1;
                this.currentRoom.status = 'waiting';
                if (whoClosed === 'guest') {
                  this.currentRoom.guestName = undefined;
                  this.currentRoom.guestChampion = undefined;
                }
              }
              this.events.onStatusChange(
                reason || (whoClosed === 'host' ? 'Chủ phòng đã rời bàn.' : 'Đối thủ đã rời phòng.'),
                false
              );
              this.events.onPeerClosed(whoClosed, reason, roomClosed);
              return;
            }
            if (msg && typeof msg.type === 'string') {
              this.events.onPacket(msg as NetPacket);
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          window.clearTimeout(timer);
          if (!openReceived) done({ ok: false });
        };

        ws.onclose = () => {
          window.clearTimeout(timer);
          if (this.ws === ws) {
            this.ws = null;
            this.wsConnectedToPeer = false;
            this.pendingPingSentAt = 0;
            if (!settled) done({ ok: false });
            if (!this.manualDisconnect && this.role !== 'offline' && this.roomCode) {
              this.events.onStatusChange('Đang tự động kết nối lại...', false);
              this.scheduleWsReconnect();
            }
          }
        };
      } catch {
        done({ ok: false });
      }
    });
  }

  private async startPeerHost(code: string) {
    try {
      const { default: PeerCtor } = await import('peerjs');
      if (this.manualDisconnect || this.role !== 'host' || this.roomCode !== code) return;
      const peerId = `runeterra-bida-${code}`;
      this.peer = new PeerCtor(peerId, { debug: 0 });
      this.peer.on('connection', (conn) => {
        if (this.wsConnectedToPeer) {
          conn.close();
          return;
        }
        this.conn = conn;
        this.bindPeerConnection(conn);
      });
      this.peer.on('error', () => {
        // WS or BroadcastChannel handles connection silently
      });
    } catch {
      // ignore
    }
  }

  private async connectPeerGuest(code: string): Promise<boolean> {
    let PeerCtor: typeof Peer;
    try {
      ({ default: PeerCtor } = await import('peerjs'));
    } catch {
      return false;
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const hostPeerId = `runeterra-bida-${code}`;
        this.peer = new PeerCtor({ debug: 0 });
        const timeout = window.setTimeout(() => {
          this.useBroadcastFallback = true;
          this.events.onStatusChange(`Đã kết nối bàn ${code} (nội bộ)`, true);
          done(true);
        }, 3500);

        this.peer.on('open', () => {
          if (!this.peer) return;
          const conn = this.peer.connect(hostPeerId, { reliable: true });
          this.conn = conn;
          conn.on('open', () => {
            window.clearTimeout(timeout);
            this.bindPeerConnection(conn);
            done(true);
          });
          conn.on('error', () => {
            window.clearTimeout(timeout);
            this.useBroadcastFallback = true;
            done(true);
          });
        });

        this.peer.on('error', () => {
          window.clearTimeout(timeout);
          this.useBroadcastFallback = true;
          done(true);
        });
      } catch {
        done(false);
      }
    });
  }

  private setupBroadcastChannel(code: string) {
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`bida-room-${code}`);
    this.bc.onmessage = (ev) => {
      if (this.wsConnectedToPeer || (this.conn && this.conn.open)) return;
      const msg = ev.data as { senderRole: NetRole; packet: NetPacket };
      if (!msg || msg.senderRole === this.role) return;
      if (!this.useBroadcastFallback) {
        this.useBroadcastFallback = true;
        this.events.onStatusChange(`Đã kết nối bàn ${code}`, true);
      }
      this.events.onPacket(msg.packet);
    };
  }

  private bindPeerConnection(conn: DataConnection) {
    this.useBroadcastFallback = false;
    this.events.onStatusChange(`Đã kết nối bàn ${this.roomCode}`, true);

    conn.on('data', (data) => {
      this.events.onPacket(data as NetPacket);
    });
    conn.on('close', () => {
      const who: 'host' | 'guest' = this.role === 'host' ? 'guest' : 'host';
      this.events.onStatusChange(who === 'host' ? 'Chủ bàn đã đóng phòng' : 'Đối thủ đã rời bàn', false);
      this.events.onPeerClosed(who);
    });
    conn.on('error', () => {
      this.events.onStatusChange('Mất kết nối P2P', false);
    });
  }

  private isReliableTurnPacket(packet: NetPacket): boolean {
    switch (packet.type) {
      case 'take_shot':
      case 'sync_after_shot':
      case 'place_cue_ball':
      case 'start_match':
      case 'rematch':
      case 'return_table':
      case 'request_resync':
      case 'shot_clock_extend':
      case 'guest_join':
      case 'guest_pick':
        return true;
      default:
        return false;
    }
  }

  private flushPendingReliablePackets() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.pendingReliablePackets.length === 0) {
      return;
    }
    const queue = this.pendingReliablePackets.splice(0, this.pendingReliablePackets.length);
    for (const pkt of queue) {
      try {
        this.ws.send(JSON.stringify(pkt));
      } catch {
        this.pendingReliablePackets.unshift(pkt);
        break;
      }
    }
  }

  send(packet: NetPacket) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.flushPendingReliablePackets();
      try {
        this.ws.send(JSON.stringify(packet));
        return;
      } catch {
        // fall through to queue / fallback
      }
    }
    if (this.conn && this.conn.open) {
      try {
        this.conn.send(packet);
        return;
      } catch {
        // fall through
      }
    }
    if (
      !this.manualDisconnect &&
      this.role !== 'offline' &&
      !this.useBroadcastFallback &&
      this.isReliableTurnPacket(packet)
    ) {
      if (
        packet.type === 'sync_after_shot' ||
        packet.type === 'request_resync' ||
        packet.type === 'guest_pick'
      ) {
        this.pendingReliablePackets = this.pendingReliablePackets.filter((p) => p.type !== packet.type);
      }
      this.pendingReliablePackets.push(packet);
      if (this.pendingReliablePackets.length > 10) {
        this.pendingReliablePackets.shift();
      }
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
        this.scheduleWsReconnect(80);
      }
    }
    if (this.bc) {
      try {
        this.bc.postMessage({ senderRole: this.role, packet });
      } catch {
        // ignore
      }
    }
  }

  disconnect(opts?: { notifyServer?: boolean; keepSavedSession?: boolean }) {
    const notifyServer = opts?.notifyServer !== false;
    if (!opts?.keepSavedSession && notifyServer) {
      this.clearSavedSession();
    }
    this.manualDisconnect = true;
    this.pendingReliablePackets = [];
    this.pendingPingSentAt = 0;
    this.clearWsTimers();
    this.setHealth({
      kind: 'healthy',
      attempt: 0,
      deadlineAtMs: null,
      title: '',
      detail: '',
    });
    if (this.fallbackHeartbeatTimer !== null) {
      window.clearInterval(this.fallbackHeartbeatTimer);
      this.fallbackHeartbeatTimer = null;
    }

    if (notifyServer && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ __sys: 'leave', clientId: this.clientId }));
      } catch {
        // ignore
      }
    }

    if (notifyServer && this.role === 'host' && this.roomCode) {
      const closingCode = this.roomCode;
      writeLocalRoom(closingCode, null);
      this.lobbyBus?.postMessage({ type: 'refresh' });
      fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(closingCode)}`), {
        method: 'DELETE',
        headers: { 'X-Client-Id': this.clientId },
        keepalive: true,
      }).catch(() => {});
    } else if (notifyServer && (this.role === 'guest' || this.role === 'spectator') && this.roomCode) {
      const leavingCode = this.roomCode;
      fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(leavingCode)}/leave`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': this.clientId },
        body: JSON.stringify({ clientId: this.clientId }),
        keepalive: true,
      }).catch(() => {});
    }

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.wsConnectedToPeer = false;

    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }
    this.useBroadcastFallback = false;
    this.role = 'offline';
    this.roomCode = '';
    this.currentRoom = null;
    this.hostPassword = '';
  }
}
