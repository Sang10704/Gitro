import Peer, { type DataConnection } from 'peerjs';
import type {
  AssistLevel,
  ChampionId,
  GameMode,
  NetPacket,
  RoomCreateOptions,
  RoomListing,
} from '../types/game';

export type NetRole = 'offline' | 'host' | 'guest';

export interface MultiplayerEvents {
  onStatusChange: (status: string, connected: boolean) => void;
  onPacket: (packet: NetPacket) => void;
  onPeerClosed: (who: 'host' | 'guest', reason?: string) => void;
  onLobbyUpdated?: () => void;
}

const LOCAL_ROOMS_KEY = 'bida3d_local_rooms_v1';
const LOCAL_TTL_MS = 18_000;
const CLIENT_ID_KEY = 'bida3d_tab_client_id_v1';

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
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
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

  private readonly clientId = getOrCreateClientId();
  private role: NetRole = 'offline';
  private roomCode = '';
  private currentRoom: RoomListing | null = null;
  private hostPassword = '';
  private useBroadcastFallback = false;
  private heartbeatTimer: number | null = null;
  private wsPingTimer: number | null = null;
  private wsReconnectTimer: number | null = null;
  private peerGraceTimer: number | null = null;
  private lastPongAt = 0;
  private reconnectAttempts = 0;
  private manualDisconnect = false;
  private events: MultiplayerEvents;

  constructor(events: MultiplayerEvents) {
    this.events = events;
    if (typeof BroadcastChannel !== 'undefined') {
      this.lobbyBus = new BroadcastChannel('bida3d-lobby-bus');
      this.lobbyBus.onmessage = () => {
        this.events.onLobbyUpdated?.();
      };
    }
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('online', this.onBrowserOnline);
    document.addEventListener('visibilitychange', this.onDocVisible);
  }

  private onBrowserOnline = () => {
    if (!this.manualDisconnect && this.role !== 'offline' && this.roomCode) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.reconnectAttempts = 0;
        this.scheduleWsReconnect(150);
      }
    }
  };

  private onDocVisible = () => {
    if (document.hidden || this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempts = 0;
      this.scheduleWsReconnect(120);
    } else {
      try {
        this.ws.send('{"__sys":"ping"}');
      } catch {
        this.scheduleWsReconnect(120);
      }
    }
  };

  private onPageHide = (e: PageTransitionEvent) => {
    if (e.persisted || !this.roomCode) return;
    // Never kill an active 'playing' room prematurely on quick mobile app switch;
    // server grace timer will reap dead hosts/guests cleanly.
    if (this.currentRoom?.status === 'playing') return;

    if (this.role === 'host') {
      writeLocalRoom(this.roomCode, null);
      try {
        navigator.sendBeacon?.(`./api/rooms/${encodeURIComponent(this.roomCode)}/close`, '');
      } catch {
        // ignore
      }
    } else if (this.role === 'guest') {
      try {
        navigator.sendBeacon?.(`./api/rooms/${encodeURIComponent(this.roomCode)}/leave`, '');
      } catch {
        // ignore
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

  isConnected(): boolean {
    return (
      (this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.wsConnectedToPeer) ||
      (this.conn !== null && this.conn.open) ||
      this.useBroadcastFallback
    );
  }

  /**
   * Lists live public tables from the backend Lobby API (`/api/rooms`).
   * Uses backend as the single source of truth whenever online so closed/expired
   * tables NEVER linger as ghost rooms from localStorage.
   */
  async listPublicRooms(modeFilter = 'all'): Promise<{ rooms: RoomListing[]; backendOnline: boolean }> {
    try {
      const qs = modeFilter && modeFilter !== 'all' ? `?mode=${encodeURIComponent(modeFilter)}` : '';
      const res = await fetch(`./api/rooms${qs}`, { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as { rooms?: RoomListing[] };
        const serverRooms = (data.rooms || []).sort((a, b) => {
          if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
          return b.createdAt - a.createdAt;
        });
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

    const list = [...merged.values()].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });

    return { rooms: list, backendOnline: false };
  }

  async fetchRoomInfo(codeRaw: string): Promise<RoomListing | null> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return null;
    try {
      const res = await fetch(`./api/rooms/${encodeURIComponent(code)}`, { cache: 'no-store' });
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
    password: string
  ): Promise<{ ok: boolean; error?: string; room?: RoomListing }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    try {
      const res = await fetch(`./api/rooms/${encodeURIComponent(code)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, clientId: this.clientId }),
      });
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        return (await res.json()) as { ok: boolean; error?: string; room?: RoomListing };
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
      return { ok: true, room: pub };
    }
    return { ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' };
  }

  async createRoom(opts: RoomCreateOptions): Promise<RoomListing> {
    this.disconnect();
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
      maxPlayers: 2,
      createdAt: now,
      updatedAt: now,
    };
    this.currentRoom = listing;

    this.events.onStatusChange(`Đang mở bàn ${this.roomCode}...`, false);

    // 1. Register room on live Lobby API
    let registeredOnBackend = false;
    try {
      const res = await fetch('./api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: this.roomCode,
          name: listing.name,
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
    if (!registeredOnBackend) {
      writeLocalRoom(this.roomCode, { ...this.currentRoom, _pwd: this.hostPassword || undefined });
      this.lobbyBus?.postMessage({ type: 'refresh' });
    }

    // 3. Connect primary WebSocket relay + BroadcastChannel (PeerJS only if WS unavailable)
    const wsRes = await this.connectWebSocket(this.roomCode, 'host');
    this.setupBroadcastChannel(this.roomCode);
    if (!wsRes.ok) {
      this.startPeerHost(this.roomCode);
    }

    // 4. Heartbeat every 4s to keep room alive in public lobby (both waiting and playing)
    this.heartbeatTimer = window.setInterval(() => {
      void this.sendHostHeartbeat();
    }, 4000);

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
    await this.sendHostHeartbeat();
  }

  private async sendHostHeartbeat() {
    if (this.manualDisconnect || this.role !== 'host' || !this.roomCode || !this.currentRoom) return;
    this.currentRoom.updatedAt = Date.now();
    if (this.useBroadcastFallback) {
      writeLocalRoom(this.roomCode, { ...this.currentRoom, _pwd: this.hostPassword || undefined });
    }
    try {
      const res = await fetch(`./api/rooms/${encodeURIComponent(this.roomCode)}/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
        // Server restarted or pruned briefly -> re-register this live host room cleanly
        await fetch('./api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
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
      // ignore transient heartbeat error
    }
  }

  async joinRoom(codeRaw: string, password = ''): Promise<{ ok: boolean; error?: string; room?: RoomListing }> {
    const code = codeRaw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return { ok: false, error: 'Mã bàn không hợp lệ.' };

    const check = await this.verifyRoomPassword(code, password);
    if (!check.ok) {
      return { ok: false, error: check.error || 'Không thể vào bàn này.' };
    }

    this.disconnect();
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.role = 'guest';
    this.roomCode = code;
    this.currentRoom = check.room || null;
    this.events.onStatusChange(`Đang kết nối vào bàn ${code}...`, false);

    this.setupBroadcastChannel(code);
    const wsRes = await this.connectWebSocket(code, 'guest');

    if (wsRes.rejectedReason) {
      this.disconnect();
      return { ok: false, error: wsRes.rejectedReason };
    }

    if (wsRes.ok) {
      return { ok: true, room: this.currentRoom || undefined };
    }

    // Fallback to PeerJS P2P ONLY if no backend WebSocket is mounted (pure static deployment)
    const peerOk = await this.connectPeerGuest(code);
    if (!peerOk) {
      this.disconnect();
      return { ok: false, error: 'Không thể kết nối vào bàn này.' };
    }
    return { ok: true, room: this.currentRoom || undefined };
  }

  private clearWsTimers() {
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
    this.wsPingTimer = window.setInterval(() => {
      if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        if (this.wsReconnectTimer === null) this.scheduleWsReconnect(400);
        return;
      }
      if (Date.now() - this.lastPongAt > 14_000) {
        try {
          this.ws.close(4000, 'keepalive_timeout');
        } catch {
          // ignore
        }
        return;
      }
      try {
        this.ws.send('{"__sys":"ping"}');
      } catch {
        this.scheduleWsReconnect(400);
      }
    }, 4000);
  }

  private scheduleWsReconnect(delayMs?: number) {
    if (this.manualDisconnect || this.role === 'offline' || !this.roomCode) return;
    if (this.wsReconnectTimer !== null) return;
    if (this.reconnectAttempts >= 18) {
      this.events.onStatusChange('Mất kết nối quá lâu — Vui lòng thử lại', false);
      return;
    }
    const wait =
      delayMs ?? Math.min(4500, 750 * Math.pow(1.45, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    const code = this.roomCode;
    const role = this.role;

    this.wsReconnectTimer = window.setTimeout(async () => {
      this.wsReconnectTimer = null;
      if (this.manualDisconnect || this.role === 'offline' || this.roomCode !== code) return;
      const res = await this.connectWebSocket(code, role);
      if (res.rejectedReason) {
        this.events.onPeerClosed('host', res.rejectedReason);
        return;
      }
      if (!res.ok && !this.manualDisconnect && this.roomCode === code) {
        this.scheduleWsReconnect();
      }
    }, wait);
  }

  private connectWebSocket(
    code: string,
    role: 'host' | 'guest'
  ): Promise<{ ok: boolean; rejectedReason?: string }> {
    return new Promise((resolve) => {
      if (typeof WebSocket === 'undefined') {
        resolve({ ok: false });
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?room=${encodeURIComponent(code)}&role=${role}&cid=${encodeURIComponent(this.clientId)}`;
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
          this.reconnectAttempts = 0;
          this.lastPongAt = Date.now();
          this.startWsKeepalive();
          // Resolve slightly after next microtask/frame? No, onmessage handles rejectedReason even after onopen,
          // and initial verification already checked password/occupancy. Wait 45ms so immediate server close/reject is caught during join!
          window.setTimeout(() => {
            if (!settled) done({ ok: this.ws === ws && ws.readyState === WebSocket.OPEN });
          }, 45);
        };

        ws.onmessage = (ev) => {
          this.lastPongAt = Date.now();
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg?.__sys === 'pong') return;
            if (msg?.__sys === 'room_rejected') {
              const reason = String(msg.reason || 'Bàn này đã đủ 2 người chơi.');
              this.manualDisconnect = true;
              done({ ok: false, rejectedReason: reason });
              this.events.onStatusChange(reason, false);
              return;
            }
            if (msg?.__sys === 'peer_connected') {
              done({ ok: true });
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              this.wsConnectedToPeer = true;
              this.useBroadcastFallback = false;
              if (this.currentRoom) this.currentRoom.players = 2;
              this.events.onStatusChange(`Đã kết nối bàn ${code}`, true);
              return;
            }
            if (msg?.__sys === 'peer_reconnecting') {
              this.wsConnectedToPeer = false;
              this.events.onStatusChange('Đối thủ tạm mất mạng · Đang chờ kết nối lại...', false);
              if (this.peerGraceTimer !== null) window.clearTimeout(this.peerGraceTimer);
              this.peerGraceTimer = window.setTimeout(() => {
                this.peerGraceTimer = null;
                if (!this.wsConnectedToPeer && !this.manualDisconnect) {
                  const whoLeft: 'host' | 'guest' = this.role === 'host' ? 'guest' : 'host';
                  if (this.currentRoom) {
                    this.currentRoom.players = 1;
                    this.currentRoom.status = 'waiting';
                  }
                  if (whoLeft === 'host' && this.role === 'guest') {
                    this.manualDisconnect = true;
                  }
                  this.events.onStatusChange(
                    whoLeft === 'host' ? 'Chủ bàn đã đóng phòng' : 'Đối thủ đã rời bàn',
                    false
                  );
                  this.events.onPeerClosed(whoLeft);
                }
              }, 19_000);
              return;
            }
            if (msg?.__sys === 'peer_closed') {
              const whoClosed: 'host' | 'guest' = msg.role === 'guest' ? 'guest' : 'host';
              const reason = typeof msg.reason === 'string' ? msg.reason : undefined;
              if (!settled && whoClosed === 'host') {
                this.manualDisconnect = true;
                done({ ok: false, rejectedReason: reason || 'Bàn không tồn tại hoặc đã đóng.' });
              }
              if (this.peerGraceTimer !== null) {
                window.clearTimeout(this.peerGraceTimer);
                this.peerGraceTimer = null;
              }
              this.wsConnectedToPeer = false;
              if (this.currentRoom) {
                this.currentRoom.players = 1;
                this.currentRoom.status = 'waiting';
                if (whoClosed === 'guest') {
                  this.currentRoom.guestName = undefined;
                  this.currentRoom.guestChampion = undefined;
                }
              }
              if (whoClosed === 'host' && this.role === 'guest') {
                this.manualDisconnect = true;
                this.clearWsTimers();
                try {
                  ws.close();
                } catch {
                  // ignore
                }
                this.ws = null;
              }
              this.events.onStatusChange(
                reason || (whoClosed === 'host' ? 'Chủ bàn đã đóng phòng' : 'Đối thủ đã rời bàn'),
                false
              );
              this.events.onPeerClosed(whoClosed, reason);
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

  private startPeerHost(code: string) {
    try {
      const peerId = `runeterra-bida-${code}`;
      this.peer = new Peer(peerId, { debug: 0 });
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

  private connectPeerGuest(code: string): Promise<boolean> {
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
        this.peer = new Peer({ debug: 0 });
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

  send(packet: NetPacket) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.wsConnectedToPeer) {
      try {
        this.ws.send(JSON.stringify(packet));
        return;
      } catch {
        // fall through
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
    if (this.bc) {
      try {
        this.bc.postMessage({ senderRole: this.role, packet });
      } catch {
        // ignore
      }
    }
  }

  disconnect(opts?: { notifyServer?: boolean }) {
    const notifyServer = opts?.notifyServer !== false;
    this.manualDisconnect = true;
    this.clearWsTimers();
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (notifyServer && this.role === 'host' && this.roomCode) {
      const closingCode = this.roomCode;
      writeLocalRoom(closingCode, null);
      this.lobbyBus?.postMessage({ type: 'refresh' });
      fetch(`./api/rooms/${encodeURIComponent(closingCode)}`, { method: 'DELETE' }).catch(() => {});
    } else if (notifyServer && this.role === 'guest' && this.roomCode) {
      const leavingCode = this.roomCode;
      fetch(`./api/rooms/${encodeURIComponent(leavingCode)}/leave`, { method: 'POST' }).catch(() => {});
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
