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
import type { HallSummary } from '../types/hall';
import type {
  PartyVoiceSignalIn,
  PartyVoiceSignalOut,
  RoomVoiceSignalIn,
  RoomVoiceSignalOut,
} from './VoiceManager';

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
  isDuo?: boolean;
}

export interface WorldChatMessage {
  seq?: number;
  id: string;
  kind: 'chat' | 'invite' | 'megaphone';
  sender: string;
  senderUid?: string;
  text: string;
  ts: number;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  rankPoints?: number;
  invite?: WorldInvitePayload;
}

export interface FriendEventPayload {
  kind: 'request' | 'accepted' | 'removed';
  fromUid: string;
  fromName: string;
  pendingCount: number;
}

export interface FriendDirectInvitePayload {
  kind: 'room' | 'duo';
  code: string;
  roomName: string;
  gameMode: GameMode;
  fromUid: string;
  fromName: string;
  fromChampion: ChampionId;
  inviteGrant?: boolean;
}

export interface RankQueueStatePayload {
  queued: boolean;
  mode: '1v1' | '2v2' | null;
  queueCount: number;
  needed?: number;
}

export interface RankPartyMemberPayload {
  cue?: string;
  showCue?: boolean;
  idleSinceMs?: number;
  uid: string;
  displayName: string;
  champion: ChampionId;
  rankPoints: number;
  isLeader: boolean;
  isAdmin?: boolean;
}

export interface RankPartyStatePayload {
  code: string;
  members: RankPartyMemberPayload[];
}

export interface RankMatchFoundPayload {
  code: string;
  mode: '1v1' | '2v2';
  teamSize: 1 | 2;
  seat: number;
  role: 'host' | 'guest';
  players: Array<{
    name: string;
    champion: ChampionId;
    rankPoints: number;
    teamIndex?: 0 | 1;
    isAdmin?: boolean;
  }>;
}

export interface MultiplayerEvents {
  onStatusChange: (status: string, connected: boolean) => void;
  onPacket: (packet: NetPacket) => void;
  onPeerClosed: (who: 'host' | 'guest', reason?: string, roomClosed?: boolean) => void;
  onSeatLeft?: (seatIndex: number, name: string, activePlayers: number, reason?: string) => void;
  onHostTransferred?: (newHostSeat: number, newHostName: string, youAreHost: boolean, oldHostName?: string) => void;
  onMatchForfeitWin?: (payload: {
    winnerSeat: number;
    winnerTeam?: number;
    departedSeat: number;
    departedName: string;
    reason: string;
  }) => void;
  onHealthChange?: (health: NetHealthSnapshot) => void;
  onLobbyUpdated?: () => void;
  onLobbyRoomsPush?: (rooms: RoomListing[], backendOnline: boolean) => void;
  onHallsPush?: (halls: HallSummary[]) => void;
  onPresencePush?: (stats: PresenceStats) => void;
  onWorldChatHistory?: (messages: WorldChatMessage[], hasMore: boolean) => void;
  onWorldChatMessage?: (message: WorldChatMessage, isSelf: boolean) => void;
  onWorldMegaphone?: (message: WorldChatMessage, isSelf: boolean) => void;
  onWorldNotice?: (error: string) => void;
  onAccountRevoked?: (reason: string) => void;
  onShopCatalogUpdate?: (catalog: unknown) => void;
  onPendingFriendCount?: (count: number) => void;
  onFriendEvent?: (ev: FriendEventPayload) => void;
  onFriendInvite?: (inv: FriendDirectInvitePayload) => void;
  onFriendInviteAck?: (res: { ok: boolean; error?: string; targetUid?: string }) => void;
  onRankQueueState?: (state: RankQueueStatePayload) => void;
  onRankMatchFound?: (payload: RankMatchFoundPayload) => void;
  onRankPartyState?: (party: RankPartyStatePayload | null) => void;
  onRankPartyEmote?: (slot: number, emote: string, idleSinceMs?: number) => void;
  onRankPartyVoice?: (signal: PartyVoiceSignalIn) => void;
  onRoomVoice?: (signal: RoomVoiceSignalIn) => void;
  onRankNotice?: (error: string) => void;
}

const LOCAL_ROOMS_KEY = 'bida3d_local_rooms_v1';
const LOCAL_TTL_MS = 18_000;
const CLIENT_ID_KEY = 'bida3d_tab_client_id_v1';
const ACTIVE_SESSION_KEY = 'bida3d_active_session_v1';
const MEGAPHONE_AT_KEY_PREFIX = 'bida3d_megaphone_at_v1_';
const WORLD_MEGAPHONE_COOLDOWN_MS = 5 * 60_000;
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
  private presenceStreamDesired = false;
  private presenceUid = '';
  private presenceInMatch = false;
  private presenceActivity: Record<string, unknown> | null = null;
  private latestPresence: PresenceStats | null = null;
  private lobbySnapshotReady = false;
  private lobbySnapshotWaiters: Array<() => void> = [];
  private lobbyRoomsMap = new Map<string, RoomListing>();
  private lobbyHalls: HallSummary[] = [];
  private lobbyPingTimer: number | null = null;
  private lobbyPongTimer: number | null = null;
  private lastLobbyPongAt = 0;
  private lobbyReconnectTimer: number | null = null;
  private lobbyRetryCount = 0;
  private worldChatCache: WorldChatMessage[] = [];
  private worldChatHasMore = false;
  private pendingLobbyFrames: string[] = [];
  private lastWorldChatSentAt = 0;
  private lastWorldInviteSentAt = 0;
  private lastWorldMegaphoneSentAt = 0;

  // Optional native WebRTC DataChannel accelerator for 1v1 high-frequency streams
  // (avatar_state & live_balls -> 0 Cloudflare DO requests; automatic instant WS fallback)
  private rtcPc: RTCPeerConnection | null = null;
  private rtcDc: RTCDataChannel | null = null;
  private rtcGen = 0;
  private rtcOfferTimer: number | null = null;
  private rtcDisconnectTimer: number | null = null;
  private rtcPendingIce: RTCIceCandidateInit[] = [];
  private roomSeatCount = 1;
  private roomSpectatorCount = 0;
  private hallWatchersCount = 0;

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
  private wsTicketProvider: (() => Promise<string>) | null = null;
  private authHeaderProvider: (() => Record<string, string>) | null = null;
  private lobbyConnectingPromise: Promise<void> | null = null;
  private lobbyConnectGen = 0;
  private wsConnectGen = 0;

  setWsTicketProvider(fn: (() => Promise<string>) | null) {
    this.wsTicketProvider = fn;
  }

  setAuthHeaderProvider(fn: (() => Record<string, string>) | null) {
    this.authHeaderProvider = fn;
  }

  private async safeGetWsTicket(): Promise<string> {
    if (!this.wsTicketProvider) return '';
    try {
      return (await this.wsTicketProvider()) || '';
    } catch {
      return '';
    }
  }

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
        if (data?.type === 'world_megaphone_local' && data.message) {
          this.appendWorldChatCache(data.message);
          this.events.onWorldChatMessage?.(data.message, false);
          if (!this.presenceInMatch) {
            this.events.onWorldMegaphone?.(data.message, false);
          }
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
      if (!this.presenceStreamDesired && !this.lobbyWatchDesired && this.role === 'offline') {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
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
          cache: 'no-cache',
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
    }, 120_000);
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
    if (this.presenceStreamDesired || this.lobbyWatchDesired) {
      if (!this.lobbyWs || this.lobbyWs.readyState !== WebSocket.OPEN) {
        this.connectLobbyStream();
      } else if (Date.now() - this.lastLobbyPongAt > 15_000) {
        this.sendLobbyPing(this.lobbyWs);
      }
    }
    if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempts = 0;
      this.scheduleWsReconnect(80);
    } else {
      try {
        if (Date.now() - this.lastTimePingAt >= 60_000) {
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

  kickSeat(seatIndex: number): boolean {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ __sys: 'kick_seat', seat: Math.trunc(seatIndex) }));
      return true;
    } catch {
      return false;
    }
  }

  reportSeatAfkWarning(seatIndex: number, warnings: number): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(
        JSON.stringify({
          __sys: 'seat_afk_warn',
          seat: Math.trunc(seatIndex),
          warnings: Math.max(0, Math.trunc(warnings)),
        })
      );
    } catch {
      // ignore
    }
  }

  reportSeatAfkKick(seatIndex: number): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ __sys: 'afk_kick', seat: Math.trunc(seatIndex) }));
    } catch {
      // ignore
    }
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

  getHalls(): HallSummary[] {
    return this.lobbyHalls;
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

  hasMoreWorldChatHistory(): boolean {
    return this.worldChatHasMore;
  }

  private appendWorldChatCache(msg: WorldChatMessage) {
    if (!msg || !msg.id) return;
    if (this.worldChatCache.some((m) => m.id === msg.id)) return;
    this.worldChatCache.push(msg);
    if (this.worldChatCache.length > 400) {
      this.worldChatCache.splice(0, this.worldChatCache.length - 400);
    }
  }

  async fetchOlderWorldChat(): Promise<{ ok: boolean; messages: WorldChatMessage[]; hasMore: boolean }> {
    let minSeq: number | null = null;
    for (const m of this.worldChatCache) {
      if (typeof m.seq === 'number' && Number.isFinite(m.seq) && (minSeq === null || m.seq < minSeq)) {
        minSeq = m.seq;
      }
    }
    const qs = new URLSearchParams({ limit: '40' });
    if (minSeq !== null && minSeq > 0) qs.set('before', String(minSeq));
    try {
      const res = await fetch(buildApiUrl(`/api/world-chat?${qs.toString()}`), {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        return { ok: false, messages: this.worldChatCache, hasMore: this.worldChatHasMore };
      }
      const data = (await res.json()) as {
        ok?: boolean;
        messages?: WorldChatMessage[];
        hasMore?: boolean;
      };
      const older = Array.isArray(data?.messages) ? data.messages : [];
      if (older.length > 0) {
        const existingIds = new Set(this.worldChatCache.map((m) => m.id));
        const freshOlder = older.filter((m) => m?.id && !existingIds.has(m.id));
        this.worldChatCache = [...freshOlder, ...this.worldChatCache];
        if (this.worldChatCache.length > 400) {
          this.worldChatCache = this.worldChatCache.slice(0, 400);
        }
      }
      this.worldChatHasMore = Boolean(data?.hasMore);
      return { ok: true, messages: this.worldChatCache, hasMore: this.worldChatHasMore };
    } catch {
      return { ok: false, messages: this.worldChatCache, hasMore: this.worldChatHasMore };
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

  private megaphoneStorageKey(): string {
    return `${MEGAPHONE_AT_KEY_PREFIX}${this.presenceUid || 'guest'}`;
  }

  private getLastMegaphoneSentAt(): number {
    let at = this.lastWorldMegaphoneSentAt;
    try {
      const saved = Number(localStorage.getItem(this.megaphoneStorageKey()) || '0');
      if (Number.isFinite(saved) && saved > at) {
        at = saved;
      }
    } catch {
      // ignore storage errors
    }
    return at;
  }

  private setLastMegaphoneSentAt(ts: number) {
    this.lastWorldMegaphoneSentAt = ts;
    try {
      localStorage.setItem(this.megaphoneStorageKey(), String(ts));
    } catch {
      // ignore storage errors
    }
  }

  getMegaphoneCooldownMs(): number {
    const lastAt = this.getLastMegaphoneSentAt();
    if (!lastAt) return 0;
    return Math.max(0, WORLD_MEGAPHONE_COOLDOWN_MS - (Date.now() - lastAt));
  }

  private formatMegaphoneWait(remainMs: number): string {
    const totalSec = Math.max(1, Math.ceil(remainMs / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return min > 0 ? `${min} phút ${String(sec).padStart(2, '0')} giây` : `${sec} giây`;
  }

  sendWorldMegaphone(
    senderRaw: string,
    textRaw: string,
    fallbackRankPoints = 0
  ): { ok: boolean; waitMs?: number; error?: string } {
    if (this.presenceInMatch) {
      return { ok: false, error: 'Đang trong bàn đấu.' };
    }
    const text = textRaw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 110);
    if (!text) {
      return { ok: false, error: 'Vui lòng nhập nội dung Loa lớn.' };
    }
    const now = Date.now();
    const remainMs = this.getMegaphoneCooldownMs();
    if (remainMs > 0) {
      return {
        ok: false,
        waitMs: remainMs,
        error: `Loa lớn đang hồi: chờ ${this.formatMegaphoneWait(remainMs)} (mỗi 5 phút dùng 1 lần).`,
      };
    }
    this.setLastMegaphoneSentAt(now);
    const sender = senderRaw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 22) || 'Cơ thủ';
    const rankPoints = Math.max(0, Math.min(20_000, Math.trunc(Number(fallbackRankPoints) || 0)));
    const frame = JSON.stringify({
      __sys: 'world_megaphone_send',
      sender,
      text,
      rankPoints,
    });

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

    const localEntry: WorldChatMessage = {
      id: `local_wm_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'megaphone',
      sender,
      text,
      ts: now,
      rankPoints,
    };
    this.appendWorldChatCache(localEntry);
    this.events.onWorldChatMessage?.(localEntry, true);
    this.events.onWorldMegaphone?.(localEntry, true);
    this.lobbyBus?.postMessage({ type: 'world_megaphone_local', message: localEntry });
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
    isDuo?: boolean;
  }): { ok: boolean; waitSec?: number; error?: string } {
    if (this.presenceInMatch) {
      return { ok: false, error: 'Đang trong bàn đấu.' };
    }
    const code = opts.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!code) return { ok: false, error: 'Mã không hợp lệ.' };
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
      ...(opts.isDuo ? { isDuo: true } : {}),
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
      text: opts.isDuo ? 'mời tổ đội Rank 2v2' : `mời vào bàn ${opts.roomName.slice(0, 42)}`,
      ts: now,
      invite: {
        code,
        roomName: opts.roomName.slice(0, 42),
        gameMode: opts.gameMode,
        players: opts.players,
        maxPlayers: opts.maxPlayers,
        hasPassword: opts.hasPassword,
        ...(opts.isDuo ? { isDuo: true } : {}),
      },
    };
    this.appendWorldChatCache(localEntry);
    this.events.onWorldChatMessage?.(localEntry, true);
    this.lobbyBus?.postMessage({ type: 'world_chat_local', message: localEntry });
    return { ok: true };
  }

  sendFriendInvite(params: { targetUid: string; kind: 'room' | 'duo'; code: string }): { ok: boolean; error?: string } {
    const targetUid = params.targetUid.trim().slice(0, 48);
    const code = params.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!targetUid || !code) return { ok: false, error: 'Thiếu mã phòng hoặc người nhận.' };
    if (!this.lobbyWs || this.lobbyWs.readyState !== WebSocket.OPEN) {
      this.connectLobbyStream();
      return { ok: false, error: 'Đang kết nối lại máy chủ sảnh, hãy thử lại.' };
    }
    try {
      this.lobbyWs.send(
        JSON.stringify({
          __sys: 'friend_invite_send',
          targetUid,
          kind: params.kind,
          code,
        })
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'Không thể gửi lời mời lúc này.' };
    }
  }

  private activitySignature(act: Record<string, unknown> | null | undefined): string {
    if (!act || typeof act !== 'object') return '';
    return [
      String(act.kind ?? ''),
      String(act.detail ?? ''),
      String(act.lastAction ?? ''),
      String(act.roomCode ?? ''),
      String(act.hallId ?? ''),
      act.tableIndex === undefined || act.tableIndex === null ? '' : String(act.tableIndex),
      String(act.gameMode ?? ''),
    ].join('|');
  }

  setPresenceIdentity(patch: {
    userId?: string;
    inMatch?: boolean;
    enabled?: boolean;
    activity?: Record<string, unknown> | null;
  }) {
    const nextUid = patch.userId !== undefined ? patch.userId.trim().slice(0, 48) : this.presenceUid;
    const nextInMatch =
      typeof patch.inMatch === 'boolean' ? patch.inMatch : this.presenceInMatch;
    const nextActivity =
      patch.activity !== undefined ? patch.activity : this.presenceActivity;
    const uidChanged = nextUid !== this.presenceUid;
    const actChanged =
      this.activitySignature(nextActivity) !== this.activitySignature(this.presenceActivity);
    const changed = uidChanged || nextInMatch !== this.presenceInMatch || actChanged;
    this.presenceUid = nextUid;
    this.presenceInMatch = nextInMatch;
    this.presenceActivity = nextActivity;

    if (typeof patch.enabled === 'boolean') {
      this.presenceStreamDesired = patch.enabled;
    }

    if (!this.presenceStreamDesired && !this.lobbyWatchDesired) {
      this.closeLobbyStream();
      return;
    }

    if (uidChanged) {
      // Re-handshake /ws/lobby whenever authenticated user identity changes so server validates wsTicket/cookie
      const keepWatch = this.lobbyWatchDesired;
      this.closeLobbyStream();
      this.lobbyWatchDesired = keepWatch;
      this.connectLobbyStream();
      return;
    }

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
            ...(this.presenceActivity ? { activity: this.presenceActivity } : {}),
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
  joinRankQueue(mode: '1v1' | '2v2', uid: string) {
    this.presenceStreamDesired = true;
    this.presenceUid = uid;
    const frame = JSON.stringify({
      __sys: 'rank_queue_join',
      mode,
      uid,
      cid: this.clientId,
    });
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(frame);
        return;
      } catch {
        // fall through to queue + reconnect
      }
    }
    this.pendingLobbyFrames = this.pendingLobbyFrames.filter((f) => !f.includes('"rank_queue_'));
    this.pendingLobbyFrames.push(frame);
    this.connectLobbyStream();
  }

  leaveRankQueue() {
    this.pendingLobbyFrames = this.pendingLobbyFrames.filter((f) => !f.includes('"rank_queue_'));
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send('{"__sys":"rank_queue_leave"}');
      } catch {
        // ignore
      }
    }
  }

  private sendLobbyControlFrame(frame: string, replacePrefix?: string) {
    this.presenceStreamDesired = true;
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(frame);
        return;
      } catch {
        // fall through
      }
    }
    if (replacePrefix) {
      this.pendingLobbyFrames = this.pendingLobbyFrames.filter((f) => !f.includes(replacePrefix));
    }
    if (this.pendingLobbyFrames.length < 6) this.pendingLobbyFrames.push(frame);
    this.connectLobbyStream();
  }

  createRankParty(uid: string) {
    this.presenceUid = uid;
    this.sendLobbyControlFrame(
      JSON.stringify({ __sys: 'rank_party_create', uid, cid: this.clientId }),
      '"rank_party_'
    );
  }

  joinRankParty(code: string, uid: string) {
    this.presenceUid = uid;
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!clean) return;
    this.sendLobbyControlFrame(
      JSON.stringify({ __sys: 'rank_party_join', code: clean, uid, cid: this.clientId }),
      '"rank_party_'
    );
  }

  leaveRankParty() {
    this.pendingLobbyFrames = this.pendingLobbyFrames.filter((f) => !f.includes('"rank_party_'));
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send('{"__sys":"rank_party_leave"}');
      } catch {
        // ignore
      }
    }
  }

  kickRankPartyMember(targetUid: string) {
    if (!targetUid) return;
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(JSON.stringify({ __sys: 'rank_party_kick', targetUid }));
      } catch {
        // ignore
      }
    }
  }

  sendPartyCue(visible:boolean) {
    if(this.lobbyWs?.readyState===WebSocket.OPEN)
      this.lobbyWs.send(JSON.stringify({__sys:'rank_party_cue',visible}));
  }

  sendRankPartyEmote(emote: string) {
    if (!emote) return;
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(JSON.stringify({ __sys: 'rank_party_emote', emote }));
      } catch {
        // ignore
      }
    }
  }

  sendRankPartyVoice(packet: PartyVoiceSignalOut) {
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      try {
        this.lobbyWs.send(JSON.stringify({ __sys: 'rank_party_voice', ...packet }));
      } catch {
        // ignore
      }
    }
  }

  sendRoomVoice(packet: RoomVoiceSignalOut) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(packet));
      } catch {
        // ignore
      }
    }
  }

  setLobbyWatchActive(active: boolean) {
    this.lobbyWatchDesired = active;
    if (!active && !this.presenceStreamDesired) {
      this.closeLobbyStream();
      return;
    }
    if (!this.lobbyWs || this.lobbyWs.readyState > WebSocket.OPEN) {
      this.connectLobbyStream();
      return;
    }
    if (active && this.lobbySnapshotReady) {
      this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
    }
  }

  private resolveLobbySnapshotWaiters() {
    if (this.lobbySnapshotWaiters.length === 0) return;
    const waiters = this.lobbySnapshotWaiters.splice(0, this.lobbySnapshotWaiters.length);
    for (const fn of waiters) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  private waitForLobbySnapshot(timeoutMs: number): Promise<void> {
    if (this.isLobbyStreamLive()) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      this.lobbySnapshotWaiters.push(finish);
    });
  }

  private clearLobbyPongTimer() {
    if (this.lobbyPongTimer !== null) {
      window.clearTimeout(this.lobbyPongTimer);
      this.lobbyPongTimer = null;
    }
  }

  private sendLobbyPing(ws: WebSocket) {
    if (this.lobbyWs !== ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      this.pendingLobbyPingSentAt = performance.now();
      ws.send('{"__sys":"ping"}');
      this.clearLobbyPongTimer();
      this.lobbyPongTimer = window.setTimeout(() => {
        this.lobbyPongTimer = null;
        if (this.lobbyWs !== ws || ws.readyState !== WebSocket.OPEN) return;
        try {
          ws.close(4000, 'lobby_ping_timeout');
        } catch {
          // ignore
        }
      }, 8_500);
    } catch {
      // ignore
    }
  }

  private closeLobbyStream() {
    this.lobbyConnectGen += 1;
    if (this.lobbyPingTimer !== null) {
      window.clearInterval(this.lobbyPingTimer);
      this.lobbyPingTimer = null;
    }
    this.clearLobbyPongTimer();
    this.lastLobbyPongAt = 0;
    if (this.lobbyReconnectTimer !== null) {
      window.clearTimeout(this.lobbyReconnectTimer);
      this.lobbyReconnectTimer = null;
    }
    this.lobbySnapshotReady = false;
    this.resolveLobbySnapshotWaiters();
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
    if (this.lobbyConnectingPromise) return;
    const p = this.openLobbyStream().finally(() => {
      if (this.lobbyConnectingPromise === p) {
        this.lobbyConnectingPromise = null;
      }
    });
    this.lobbyConnectingPromise = p;
  }

  private async openLobbyStream(): Promise<void> {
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
    const gen = this.lobbyConnectGen;

    let wsTicket = '';
    if (this.presenceUid) {
      wsTicket = await this.safeGetWsTicket();
      if (gen !== this.lobbyConnectGen || (!this.presenceStreamDesired && !this.lobbyWatchDesired)) {
        return;
      }
    }

    try {
      const initUid = this.presenceUid;
      const initInMatch = this.presenceInMatch;
      const qs = new URLSearchParams({
        cid: this.clientId,
        inMatch: initInMatch ? '1' : '0',
      });
      if (initUid) qs.set('uid', initUid);
      if (wsTicket) qs.set('wsTicket', wsTicket);
      const ws = new WebSocket(buildWsUrl(`/ws/lobby?${qs.toString()}`));
      this.lobbyWs = ws;

      ws.onopen = () => {
        if (this.lobbyWs !== ws) return;
        this.netOffline = false;
        this.lobbyRetryCount = 0;
        this.lastLobbyPongAt = Date.now();
        this.sendLobbyPing(ws);
        // 25s edge keepalive answered at Cloudflare C++ Edge via setWebSocketAutoResponse (0 DO requests)
        this.lobbyPingTimer = window.setInterval(() => {
          this.sendLobbyPing(ws);
        }, 25_000);
        // Only send presence_state if identity changed while connecting (avoids waking DO unnecessarily)
        try {
          if (this.presenceUid !== initUid || this.presenceInMatch !== initInMatch) {
            ws.send(
              JSON.stringify({
                __sys: 'presence_state',
                uid: this.presenceUid,
                inMatch: this.presenceInMatch,
                ...(this.presenceActivity ? { activity: this.presenceActivity } : {}),
              })
            );
          }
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
        this.lastLobbyPongAt = Date.now();
        this.clearLobbyPongTimer();
        try {
          const msg = JSON.parse(String(ev.data)) as {
            __sys?: string;
            rooms?: RoomListing[];
            room?: RoomListing;
            code?: string;
            online?: number;
            inMatch?: number;
            worldChat?: WorldChatMessage[];
            hasMoreWorldChat?: boolean;
            messages?: WorldChatMessage[];
            message?: WorldChatMessage;
            self?: boolean;
            error?: string;
            megaphone?: boolean;
            megaphoneRetryAt?: number;
            reason?: string;
            shopCatalog?: unknown;
            pendingFriendCount?: number;
            serverTime?: number;
          };
          if (msg.__sys === 'account_revoked') {
            this.presenceStreamDesired = false;
            this.lobbyWatchDesired = false;
            this.closeLobbyStream();
            this.events.onAccountRevoked?.(
              typeof msg.reason === 'string' && msg.reason
                ? msg.reason
                : 'Phiên tài khoản đã bị quản trị viên thu hồi.'
            );
            return;
          }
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
          if (msg.__sys === 'shop_catalog' && msg.shopCatalog) {
            this.events.onShopCatalogUpdate?.(msg.shopCatalog);
            return;
          }
          if (msg.__sys === 'friend_event') {
            const ev = msg as unknown as FriendEventPayload;
            this.events.onFriendEvent?.({
              kind: ev.kind === 'accepted' ? 'accepted' : ev.kind === 'removed' ? 'removed' : 'request',
              fromUid: String(ev.fromUid || ''),
              fromName: String(ev.fromName || 'Cơ thủ'),
              pendingCount: Math.max(0, Number(ev.pendingCount) || 0),
            });
            return;
          }
          if (msg.__sys === 'friend_invite') {
            const inv = msg as unknown as FriendDirectInvitePayload;
            if (inv.code && inv.fromUid) {
              this.events.onFriendInvite?.(inv);
            }
            return;
          }
          if (msg.__sys === 'friend_invite_ack') {
            const ack = msg as unknown as { ok?: boolean; error?: string; targetUid?: string };
            this.events.onFriendInviteAck?.({
              ok: Boolean(ack.ok),
              error: typeof ack.error === 'string' ? ack.error : undefined,
              targetUid: typeof ack.targetUid === 'string' ? ack.targetUid : undefined,
            });
            return;
          }
          if (msg.__sys === 'world_chat' && msg.message) {
            this.appendWorldChatCache(msg.message);
            if (!this.presenceInMatch) {
              this.events.onWorldChatMessage?.(msg.message, Boolean(msg.self));
              if (msg.megaphone || msg.message.kind === 'megaphone') {
                this.events.onWorldMegaphone?.(msg.message, Boolean(msg.self));
              }
            }
            return;
          }
          if (msg.__sys === 'world_chat_history' && Array.isArray(msg.messages)) {
            this.worldChatCache = msg.messages.slice(-60);
            this.worldChatHasMore = Boolean(msg.hasMoreWorldChat);
            if (!this.presenceInMatch) {
              this.events.onWorldChatHistory?.(this.worldChatCache, this.worldChatHasMore);
            }
            return;
          }
          if (msg.__sys === 'world_notice' && typeof msg.error === 'string') {
            if (typeof msg.megaphoneRetryAt === 'number' && Number.isFinite(msg.megaphoneRetryAt)) {
              this.setLastMegaphoneSentAt(msg.megaphoneRetryAt - WORLD_MEGAPHONE_COOLDOWN_MS);
            }
            if (!this.presenceInMatch) {
              this.events.onWorldNotice?.(msg.error);
            }
            return;
          }
          if (msg.__sys === 'rank_queue_state') {
            const m = msg as unknown as {
              queued?: boolean;
              mode?: '1v1' | '2v2' | null;
              queueCount?: number;
              needed?: number;
            };
            this.events.onRankQueueState?.({
              queued: Boolean(m.queued),
              mode: m.mode === '2v2' ? '2v2' : m.mode === '1v1' ? '1v1' : null,
              queueCount: Number(m.queueCount) || 0,
              needed: typeof m.needed === 'number' ? m.needed : undefined,
            });
            return;
          }
          if (msg.__sys === 'rank_notice' && typeof msg.error === 'string') {
            this.events.onRankNotice?.(msg.error);
            return;
          }
          if (msg.__sys === 'rank_match_found') {
            this.events.onRankMatchFound?.(msg as unknown as RankMatchFoundPayload);
            return;
          }
          if (msg.__sys === 'rank_party_state') {
            const m = msg as unknown as { party?: RankPartyStatePayload | null };
            this.events.onRankPartyState?.(m.party ?? null);
            return;
          }
          if (msg.__sys === 'rank_party_emote') {
            const m = msg as unknown as { slot?: number; emote?: string; idleSinceMs?: number };
            if (typeof m.slot === 'number' && typeof m.emote === 'string') {
              this.events.onRankPartyEmote?.(m.slot, m.emote, m.idleSinceMs);
            }
            return;
          }
          if (msg.__sys === 'rank_party_voice') {
            const m = msg as unknown as PartyVoiceSignalIn;
            if (typeof m.fromSlot === 'number' && typeof m.kind === 'string') {
              this.events.onRankPartyVoice?.(m);
            }
            return;
          }

          if (msg.__sys === 'halls_snapshot' && Array.isArray((msg as { halls?: HallSummary[] }).halls)) {
            this.lobbyHalls = (msg as { halls: HallSummary[] }).halls;
            this.events.onHallsPush?.(this.lobbyHalls);
            return;
          }

          if (msg.__sys === 'lobby_snapshot' && Array.isArray(msg.rooms)) {
            if (Array.isArray((msg as { halls?: HallSummary[] }).halls)) {
              this.lobbyHalls = (msg as { halls: HallSummary[] }).halls;
              this.events.onHallsPush?.(this.lobbyHalls);
            }
            if (typeof msg.pendingFriendCount === 'number') {
              this.events.onPendingFriendCount?.(Math.max(0, Math.trunc(msg.pendingFriendCount)));
            }
            if (Array.isArray(msg.worldChat)) {
              this.worldChatCache = msg.worldChat.slice(-60);
              this.worldChatHasMore = Boolean(msg.hasMoreWorldChat);
              if (!this.presenceInMatch) {
                this.events.onWorldChatHistory?.(this.worldChatCache, this.worldChatHasMore);
              }
            }
            this.lobbyRoomsMap.clear();
            for (const r of msg.rooms) {
              if (r && r.code) this.lobbyRoomsMap.set(r.code, r);
            }
            this.lobbySnapshotReady = true;
            this.resolveLobbySnapshotWaiters();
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
        this.clearLobbyPongTimer();
        this.resolveLobbySnapshotWaiters();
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
    this.timeSyncTimers.push(
      window.setTimeout(() => {
        this.sendTimePing();
      }, 500)
    );
  }

  private inflightRoomLists = new Map<string, Promise<{ rooms: RoomListing[]; backendOnline: boolean }>>();

  /**
   * Lists live public tables from `/ws/lobby` cache when connected, or `/api/rooms` HTTP API.
   */
  async listPublicRooms(modeFilter = 'all'): Promise<{ rooms: RoomListing[]; backendOnline: boolean }> {
    const key = modeFilter && modeFilter !== 'all' ? modeFilter : 'all';
    const existing = this.inflightRoomLists.get(key);
    if (existing) return existing;
    const job = this.listPublicRoomsInternal(modeFilter);
    this.inflightRoomLists.set(key, job);
    try {
      return await job;
    } finally {
      if (this.inflightRoomLists.get(key) === job) {
        this.inflightRoomLists.delete(key);
      }
    }
  }

  private async listPublicRoomsInternal(modeFilter = 'all'): Promise<{ rooms: RoomListing[]; backendOnline: boolean }> {
    if (
      !this.isLobbyStreamLive() &&
      this.lobbyWs &&
      (this.lobbyWs.readyState === WebSocket.CONNECTING || this.lobbyWs.readyState === WebSocket.OPEN)
    ) {
      await this.waitForLobbySnapshot(1200);
    }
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
          halls?: HallSummary[];
          online?: number;
          inMatch?: number;
          serverTime?: number;
        };
        if (Array.isArray(data.halls)) {
          this.lobbyHalls = data.halls;
          this.events.onHallsPush?.(this.lobbyHalls);
        }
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

  private pruneDeadLobbyRoom(code: string) {
    if (!code) return;
    if (this.lobbyRoomsMap.delete(code) && this.lobbyWatchDesired) {
      this.events.onLobbyRoomsPush?.(sortRoomList([...this.lobbyRoomsMap.values()]), true);
    }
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
        if (res.status === 404) {
          this.pruneDeadLobbyRoom(code);
          return null;
        }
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
    spectate = false,
    claimInviteGrant = false
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing; spectate?: boolean }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (claimInviteGrant) {
        headers['X-Invite-Claim'] = '1';
        Object.assign(headers, this.authHeaderProvider?.() ?? {});
      }
      const res = await fetch(buildApiUrl(`/api/rooms/${encodeURIComponent(code)}/verify`), {
        method: 'POST',
        headers,
        credentials: claimInviteGrant ? 'include' : 'same-origin',
        body: JSON.stringify({ password, clientId: this.clientId, spectate }),
      });
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        if (res.status === 404) {
          this.pruneDeadLobbyRoom(code);
        }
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
    this.roomCode = (opts.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || makeRoomCode();
    this.hostPassword = (opts.password || '').trim();

    const now = Date.now();
    const listing: RoomListing = {
      code: this.roomCode,
      name: opts.roomName.trim() || `Bàn #${this.roomCode}`,
      hostName: opts.hostName.trim() || 'Chủ bàn',
      hostChampion: opts.hostChampion,
      gameMode: opts.gameMode,
      mapId: opts.mapId || 'club',
      clothId: opts.hostCloth || opts.clothId || 'navy',
      assistLevel: opts.assistLevel,
      targetScore: opts.targetScore,
      chalkEnabled: opts.chalkEnabled !== false,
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
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': this.clientId,
          ...(this.authHeaderProvider?.() ?? {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          code: this.roomCode,
          name: listing.name,
          maxPlayers: listing.maxPlayers,
          hostName: listing.hostName,
          hostChampion: listing.hostChampion,
          hostCue: opts.hostCue || 'classic',
          hostCloth: listing.clothId || 'navy',
          hostRankPoints: opts.hostRankPoints,
          clientId: this.clientId,
          gameMode: listing.gameMode,
          mapId: listing.mapId || 'club',
          clothId: listing.clothId || 'navy',
          assistLevel: listing.assistLevel,
          targetScore: listing.targetScore,
          chalkEnabled: listing.chalkEnabled !== false,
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
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': this.clientId,
            ...(this.authHeaderProvider?.() ?? {}),
          },
          credentials: 'include',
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
    spectate = false,
    claimInviteGrant = false
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing; spectate?: boolean }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return { ok: false, error: 'Mã bàn không hợp lệ.' };

    const check = await this.verifyRoomPassword(code, password, spectate, claimInviteGrant);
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

  async connectMatchedRankRoom(
    payload: RankMatchFoundPayload
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing }> {
    const code = payload.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return { ok: false, error: 'Mã trận Rank không hợp lệ.' };

    this.disconnect();
    this.setLobbyWatchActive(false);
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.role = payload.role;
    this.roomCode = code;

    const now = Date.now();
    this.currentRoom = {
      code,
      name: payload.teamSize === 2 ? `Rank 2v2 #${code}` : `Rank 1v1 #${code}`,
      hostName: payload.players[0]?.name || 'Cơ thủ',
      hostChampion: payload.players[0]?.champion || 'redflame',
      gameMode: 'pool8',
      assistLevel: 'short',
      targetScore: 12,
      isPublic: false,
      hasPassword: false,
      status: 'waiting',
      players: payload.players.length,
      maxPlayers: payload.teamSize === 2 ? 4 : 2,
      isRanked: true,
      teamSize: payload.teamSize,
      createdAt: now,
      updatedAt: now,
    };

    this.events.onStatusChange(`Đang vào trận Rank ${code}...`, false);
    this.setupBroadcastChannel(code);
    const wsRes = await this.connectWebSocket(code, payload.role);
    if (wsRes.rejectedReason || !wsRes.ok) {
      this.disconnect();
      return { ok: false, error: wsRes.rejectedReason || 'Không kết nối được bàn Rank.' };
    }
    this.saveActiveSession(code, payload.role, '');
    return { ok: true, room: this.currentRoom };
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
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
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
      const isWaiting = !this.currentRoom || this.currentRoom.status === 'waiting';
      const pongTimeoutMs = isWaiting ? 22_000 : 9_500;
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
      if (nowMs - this.lastPongAt > pongTimeoutMs) {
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
        // Zero-cost edge auto-response ping: 2.5s in active matches, 10s in waiting rooms.
        // Waiting host sends 1 time_ping every ~85s (even when browsing another browser tab) so
        // live desktop/mobile tabs stay open past the 3-minute dead-host guard, while suspended devices still reap cleanly.
        const isWaitingHost = this.role === 'host' && isWaiting;
        const clockSyncMod =
          this.clockSamples.length < 2 ? 4 : isWaitingHost ? 34 : 120;
        const needsWaitingHostLiveness =
          isWaitingHost && nowMs - this.lastTimePingAt >= 85_000;
        if (
          (!document.hidden && this.keepaliveTickCount % clockSyncMod === 0) ||
          needsWaitingHostLiveness
        ) {
          this.sendTimePing();
        } else if (!isWaiting || this.keepaliveTickCount % 4 === 0) {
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

  private async connectWebSocket(
    code: string,
    role: 'host' | 'guest' | 'spectator'
  ): Promise<{ ok: boolean; rejectedReason?: string }> {
    if (typeof WebSocket === 'undefined') {
      return { ok: false };
    }
    const gen = ++this.wsConnectGen;
    const wsTicket = await this.safeGetWsTicket();
    if (
      gen !== this.wsConnectGen ||
      this.manualDisconnect ||
      this.role === 'offline' ||
      this.roomCode !== code
    ) {
      return { ok: false };
    }
    return new Promise((resolve) => {
      const qs = new URLSearchParams({
        room: code,
        role,
        cid: this.clientId,
      });
      if (wsTicket) qs.set('wsTicket', wsTicket);
      const wsUrl = buildWsUrl(`/ws?${qs.toString()}`);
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
            if (msg?.__sys === 'rtc_signal') {
              void this.handleRtcSignal(msg);
              return;
            }
            if (msg?.__sys === 'hall_watchers') {
              this.hallWatchersCount = Math.max(0, Math.trunc(Number(msg.count) || 0));
              return;
            }
            if (msg?.type === 'table_state') {
              this.currentRoom = msg.room;
              this.roomSeatCount = Array.isArray(msg.seats) ? msg.seats.length : 1;
              this.roomSpectatorCount = Array.isArray(msg.spectators) ? msg.spectators.length : 0;
              this.wsConnectedToPeer =
                this.roomSeatCount > 1 ||
                Boolean(msg.spectator) ||
                this.roomSpectatorCount > 0;
              if (this.roomSeatCount > 2) {
                this.closeRtcFastPath();
              } else {
                this.maybeScheduleRtcFastPath();
              }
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
              this.maybeScheduleRtcFastPath();
              return;
            }
            if (msg?.__sys === 'kicked') {
              const reason =
                typeof msg.reason === 'string' && msg.reason
                  ? msg.reason
                  : 'Bạn đã bị mời khỏi phòng.';
              this.manualDisconnect = true;
              this.clearSavedSession();
              if (!settled) {
                done({ ok: false, rejectedReason: reason });
              }
              this.disconnect({ notifyServer: false });
              this.events.onPeerClosed('guest', reason, true);
              return;
            }
            if (msg?.__sys === 'host_transferred') {
              const newHostSeat = typeof msg.newHostSeat === 'number' ? msg.newHostSeat : 0;
              const newHostName = typeof msg.newHostName === 'string' ? msg.newHostName : 'Chủ phòng mới';
              const oldHostName = typeof msg.oldHostName === 'string' ? msg.oldHostName : undefined;
              const youAreHost = Boolean(msg.youAreHost);
              if (youAreHost) {
                this.role = 'host';
                if (this.roomCode) {
                  this.saveActiveSession(this.roomCode, 'host', this.hostPassword);
                }
              }
              if (this.currentRoom) {
                this.currentRoom = { ...this.currentRoom, hostName: newHostName };
              }
              this.events.onHostTransferred?.(newHostSeat, newHostName, youAreHost, oldHostName);
              return;
            }
            if (msg?.__sys === 'match_forfeit_win') {
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              this.setHealth({
                kind: 'healthy',
                attempt: 0,
                deadlineAtMs: null,
                title: '',
                detail: '',
              });
              this.events.onMatchForfeitWin?.({
                winnerSeat: typeof msg.winnerSeat === 'number' ? msg.winnerSeat : 0,
                winnerTeam: typeof msg.winnerTeam === 'number' ? msg.winnerTeam : undefined,
                departedSeat: typeof msg.departedSeat === 'number' ? msg.departedSeat : -1,
                departedName: typeof msg.departedName === 'string' ? msg.departedName : 'Đối thủ',
                reason:
                  typeof msg.reason === 'string' && msg.reason
                    ? msg.reason
                    : 'Đối thủ đã rời bàn — Bạn thắng!',
              });
              return;
            }
            if (msg?.__sys === 'seat_left') {
              const seatIdx = typeof msg.seat === 'number' ? msg.seat : -1;
              const departedName = typeof msg.name === 'string' ? msg.name : 'Đối thủ';
              const activePlayers = typeof msg.activePlayers === 'number' ? msg.activePlayers : 2;
              const reason = typeof msg.reason === 'string' ? msg.reason : undefined;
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
              this.events.onSeatLeft?.(seatIdx, departedName, activePlayers, reason);
              return;
            }
            if (msg?.__sys === 'peer_reconnecting') {
              const isNonHostInMultiSeat =
                this.roomSeatCount > 2 && msg.role !== 'host' && this.currentRoom?.status === 'playing';
              if (isNonHostInMultiSeat) {
                this.events.onStatusChange('Một cơ thủ mất kết nối · Đang chờ kết nối lại...', true);
                return;
              }
              this.wsConnectedToPeer = false;
              this.closeRtcFastPath();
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
              }, graceMs + 4_500);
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
                this.closeRtcFastPath();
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
            if (
              msg &&
              typeof msg.type === 'string' &&
              (msg.type === 'voice_hello' ||
                msg.type === 'voice_bye' ||
                msg.type === 'voice_offer' ||
                msg.type === 'voice_answer' ||
                msg.type === 'voice_ice')
            ) {
              this.events.onRoomVoice?.(msg as unknown as RoomVoiceSignalIn);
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
            this.closeRtcFastPath();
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
      case 'lobby_cue':
      case 'seat_wardrobe':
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

  private canUseRtcFastPath(): boolean {
    return (
      !this.manualDisconnect &&
      (this.role === 'host' || this.role === 'guest') &&
      this.ws !== null &&
      this.ws.readyState === WebSocket.OPEN &&
      this.wsConnectedToPeer &&
      this.roomSeatCount === 2 &&
      this.roomSpectatorCount === 0
    );
  }

  /**
   * True when an authenticated 1v1 WebRTC DataChannel is open with 0 spectators,
   * offloading high-frequency avatar_state & live_balls off Cloudflare DOs (0 reqs).
   */
  isP2pFastPathActive(): boolean {
    return (
      this.canUseRtcFastPath() &&
      this.rtcDc !== null &&
      this.rtcDc.readyState === 'open'
    );
  }

  /** True when live_balls is sent directly over P2P (not mirrored through GameRoom WS for Hall <5m watchers). */
  isLiveBallsOverP2p(): boolean {
    return this.isP2pFastPathActive() && !(this.role === 'host' && this.hallWatchersCount > 0);
  }

  private closeRtcFastPath() {
    if (this.rtcOfferTimer !== null) {
      window.clearTimeout(this.rtcOfferTimer);
      this.rtcOfferTimer = null;
    }
    if (this.rtcDisconnectTimer !== null) {
      window.clearTimeout(this.rtcDisconnectTimer);
      this.rtcDisconnectTimer = null;
    }
    this.rtcPendingIce = [];
    if (this.rtcDc) {
      try {
        this.rtcDc.onopen = null;
        this.rtcDc.onclose = null;
        this.rtcDc.onerror = null;
        this.rtcDc.onmessage = null;
        this.rtcDc.close();
      } catch {
        // ignore
      }
      this.rtcDc = null;
    }
    if (this.rtcPc) {
      try {
        this.rtcPc.onicecandidate = null;
        this.rtcPc.ondatachannel = null;
        this.rtcPc.oniceconnectionstatechange = null;
        this.rtcPc.onconnectionstatechange = null;
        this.rtcPc.close();
      } catch {
        // ignore
      }
      this.rtcPc = null;
    }
  }

  private sendRtcSignal(payload: {
    sigType: 'offer' | 'answer' | 'ice' | 'reset';
    gen: number;
    sdp?: string;
    candidate?: RTCIceCandidateInit;
  }) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ __sys: 'rtc_signal', ...payload }));
    } catch {
      // ignore; GameRoom WS continues serving realtime packets seamlessly
    }
  }

  private maybeScheduleRtcFastPath() {
    if (this.role !== 'host') return;
    if (typeof RTCPeerConnection === 'undefined') return;
    if (!this.canUseRtcFastPath()) return;
    if (this.rtcPc || this.rtcOfferTimer !== null) return;
    this.rtcOfferTimer = window.setTimeout(() => {
      this.rtcOfferTimer = null;
      if (this.role !== 'host' || !this.canUseRtcFastPath() || this.rtcPc) return;
      void this.startRtcOffer();
    }, 350);
  }

  private createRtcPeerConnection(gen: number): RTCPeerConnection {
    const pc = new RTCPeerConnection({
      iceServers: [
        {
          urls: [
            'stun:stun.l.google.com:19302',
            'stun:stun1.l.google.com:19302',
            'stun:stun.cloudflare.com:3478',
          ],
        },
      ],
    });
    pc.onicecandidate = (ev) => {
      if (this.rtcPc !== pc || this.rtcGen !== gen) return;
      if (ev.candidate) {
        this.sendRtcSignal({
          sigType: 'ice',
          gen,
          candidate: ev.candidate.toJSON(),
        });
      }
    };
    const handleState = () => {
      if (this.rtcPc !== pc || this.rtcGen !== gen) return;
      const ice = pc.iceConnectionState;
      const conn = pc.connectionState;
      if (ice === 'failed' || ice === 'closed' || conn === 'failed' || conn === 'closed') {
        this.closeRtcFastPath();
        return;
      }
      if (ice === 'disconnected' || conn === 'disconnected') {
        if (this.rtcDisconnectTimer === null) {
          this.rtcDisconnectTimer = window.setTimeout(() => {
            this.rtcDisconnectTimer = null;
            if (
              this.rtcPc === pc &&
              (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected')
            ) {
              this.closeRtcFastPath();
            }
          }, 4000);
        }
      } else if (this.rtcDisconnectTimer !== null) {
        window.clearTimeout(this.rtcDisconnectTimer);
        this.rtcDisconnectTimer = null;
      }
    };
    pc.oniceconnectionstatechange = handleState;
    pc.onconnectionstatechange = handleState;
    return pc;
  }

  private bindRtcChannel(dc: RTCDataChannel, gen: number) {
    if (this.rtcGen !== gen) {
      try {
        dc.close();
      } catch {
        // ignore
      }
      return;
    }
    this.rtcDc = dc;
    dc.onmessage = (ev) => {
      if (this.rtcDc !== dc || typeof ev.data !== 'string' || ev.data.length > 65_536) return;
      try {
        const pkt = JSON.parse(ev.data) as NetPacket;
        // Strict allowlist: ONLY ephemeral high-frequency telemetry may arrive over P2P.
        // Authoritative turn/rule packets always stay verified through GameRoom WS.
        if (pkt?.type === 'avatar_state' && pkt.state) {
          pkt.senderSeat = this.role === 'host' ? 1 : 0;
          this.events.onPacket(pkt);
        } else if (pkt?.type === 'live_balls' && this.role === 'guest') {
          this.events.onPacket(pkt);
        }
      } catch {
        // ignore malformed frame
      }
    };
    dc.onclose = () => {
      if (this.rtcDc === dc) {
        this.rtcDc = null;
      }
    };
    dc.onerror = () => {
      if (this.rtcDc === dc) {
        this.closeRtcFastPath();
      }
    };
  }

  private async startRtcOffer() {
    if (this.role !== 'host' || !this.canUseRtcFastPath() || typeof RTCPeerConnection === 'undefined') {
      return;
    }
    this.closeRtcFastPath();
    const gen = ++this.rtcGen;
    try {
      const pc = this.createRtcPeerConnection(gen);
      this.rtcPc = pc;
      const dc = pc.createDataChannel('bida-rt', { ordered: true });
      this.bindRtcChannel(dc, gen);
      const offer = await pc.createOffer();
      if (this.rtcPc !== pc || this.rtcGen !== gen) return;
      await pc.setLocalDescription(offer);
      if (pc.localDescription?.sdp) {
        this.sendRtcSignal({
          sigType: 'offer',
          gen,
          sdp: pc.localDescription.sdp,
        });
      }
    } catch {
      this.closeRtcFastPath();
    }
  }

  private async handleRtcSignal(msg: {
    sigType?: string;
    gen?: number;
    sdp?: string;
    candidate?: RTCIceCandidateInit;
  }) {
    if (typeof RTCPeerConnection === 'undefined') return;
    if (this.role !== 'host' && this.role !== 'guest') return;
    const sigType = msg.sigType;
    const gen = typeof msg.gen === 'number' ? msg.gen : 0;

    if (sigType === 'reset') {
      this.closeRtcFastPath();
      return;
    }

    if (sigType === 'offer' && this.role === 'guest' && typeof msg.sdp === 'string') {
      if (this.roomSeatCount > 2) return;
      this.closeRtcFastPath();
      this.rtcGen = gen;
      try {
        const pc = this.createRtcPeerConnection(gen);
        this.rtcPc = pc;
        pc.ondatachannel = (ev) => {
          this.bindRtcChannel(ev.channel, gen);
        };
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        if (this.rtcPc !== pc || this.rtcGen !== gen) return;
        const queued = this.rtcPendingIce.splice(0, this.rtcPendingIce.length);
        for (const c of queued) {
          await pc.addIceCandidate(c).catch(() => {});
        }
        const answer = await pc.createAnswer();
        if (this.rtcPc !== pc || this.rtcGen !== gen) return;
        await pc.setLocalDescription(answer);
        if (pc.localDescription?.sdp) {
          this.sendRtcSignal({
            sigType: 'answer',
            gen,
            sdp: pc.localDescription.sdp,
          });
        }
      } catch {
        this.closeRtcFastPath();
      }
      return;
    }

    if (sigType === 'answer' && this.role === 'host' && typeof msg.sdp === 'string') {
      const pc = this.rtcPc;
      if (!pc || this.rtcGen !== gen || pc.signalingState !== 'have-local-offer') return;
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        if (this.rtcPc !== pc || this.rtcGen !== gen) return;
        const queued = this.rtcPendingIce.splice(0, this.rtcPendingIce.length);
        for (const c of queued) {
          await pc.addIceCandidate(c).catch(() => {});
        }
      } catch {
        this.closeRtcFastPath();
      }
      return;
    }

    if (sigType === 'ice' && msg.candidate && typeof msg.candidate === 'object') {
      if (gen !== this.rtcGen) return;
      const pc = this.rtcPc;
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(msg.candidate).catch(() => {});
      } else if (this.rtcPendingIce.length < 32) {
        this.rtcPendingIce.push(msg.candidate);
      }
    }
  }

  send(packet: NetPacket) {
    // Fast-path: offload 1v1 high-frequency telemetry (avatar_state / live_balls) over direct WebRTC P2P
    // -> 0 Cloudflare Durable Object requests while keeping GameRoom WS as instant automatic fallback!
    // When visitors in the parent Hall stand <5m from this table (hallWatchersCount > 0), keep avatar_state
    // on P2P (0 DO req) and route only live_balls through WS so Hall visitors see balls roll live.
    const allowP2pForPacket =
      packet.type === 'avatar_state' ||
      (packet.type === 'live_balls' && !(this.role === 'host' && this.hallWatchersCount > 0));
    if (
      allowP2pForPacket &&
      this.isP2pFastPathActive() &&
      this.rtcDc &&
      this.rtcDc.bufferedAmount < 65_536
    ) {
      try {
        const outbound =
          packet.type === 'avatar_state'
            ? { ...packet, senderSeat: this.role === 'host' ? 0 : 1 }
            : packet;
        this.rtcDc.send(JSON.stringify(outbound));
        return;
      } catch {
        this.closeRtcFastPath();
      }
    }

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
    this.closeRtcFastPath();
    this.roomSeatCount = 1;
    this.roomSpectatorCount = 0;
    this.hallWatchersCount = 0;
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
