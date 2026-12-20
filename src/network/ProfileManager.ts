import {
  CHAMPIONS,
  isStrictAdminUser,
  type ChampionId,
  type GameMode,
  type MatchMode,
  type RoomListing,
} from '../types/game';
import {
  FREE_CHAMPIONS,
  getRankTier,
  type CasualSettleEntry,
  type LeaderboardEntry,
  type MatchRewardSummary,
  type RankSettleEntry,
} from '../types/rank';

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  selectedChampion: ChampionId;
  authProvider: 'guest' | 'local' | 'google';
  matchesPlayed: number;
  wins: number;
  highRun: number;
  coins: number;
  rankPoints: number;
  rankWins: number;
  rankLosses: number;
  unlockedChampions: ChampionId[];
  isAdmin?: boolean;
  isBanned?: boolean;
  banReason?: string;
  lastSeenAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface AdminUserRecord extends UserProfile {
  isAdmin: boolean;
  isBanned: boolean;
  banReason: string;
  networkTag?: string;
  subnetTag?: string;
  ipHint?: string;
  sameNetUsers?: number;
  lastSeenAt: number;
  online: boolean;
  inMatch: boolean;
  tabs: number;
  connectedAt: number | null;
}

export interface BannedNetworkRecord {
  netTag: string;
  kind: 'net' | 'subnet' | string;
  hint: string;
  reason: string;
  createdAt: number;
}

export interface AdminOverviewData {
  summary: {
    totalUsers: number;
    onlineUsers: number;
    onlineRegisteredUsers: number;
    inMatchUsers: number;
    anonymousOnline: number;
    bannedUsers: number;
    bannedNetworksCount?: number;
    activeRooms: number;
  };
  users: AdminUserRecord[];
  rooms: RoomListing[];
  bannedNetworks?: BannedNetworkRecord[];
  auditLogs?: Array<{
    id?: number;
    actor: string;
    action: string;
    targetId: string;
    detail: string;
    createdAt: number;
  }>;
  serverTime: number;
}

interface SessionResponse {
  ok?: boolean;
  authenticated?: boolean;
  error?: string;
  user?: UserProfile | null;
  sessionToken?: string;
  googleClientId?: string;
}

interface GoogleIdentityWindow extends Window {
  google?: {
    accounts?: {
      id?: {
        initialize: (cfg: {
          client_id: string;
          callback: (resp: { credential?: string }) => void;
          auto_select?: boolean;
          cancel_on_tap_outside?: boolean;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: {
            type?: 'standard' | 'icon';
            theme?: 'outline' | 'filled_blue' | 'filled_black';
            size?: 'large' | 'medium' | 'small';
            text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
            shape?: 'rectangular' | 'pill' | 'circle' | 'square';
            logo_alignment?: 'left' | 'center';
            width?: number;
          }
        ) => void;
        prompt?: () => void;
        disableAutoSelect?: () => void;
      };
    };
  };
}

const SESSION_TOKEN_KEY = 'bida3d_session_token_v1';
const PROFILE_CACHE_KEY = 'bida3d_profile_cache_v1';
const NICK_KEY = 'bida3d_nick';
const CHAMP_KEY = 'bida3d_champ';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256AsciiBytes(str: string): Uint8Array {
  const bytes = new TextEncoder().encode(str);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i], false);
  return out;
}

function solveRegPowChallenge(prefix: string, difficulty: number): string {
  const bits = Math.max(8, Math.min(20, Math.trunc(difficulty)));
  const fullBytes = Math.floor(bits / 8);
  const remBits = bits % 8;
  const mask = remBits > 0 ? (0xff << (8 - remBits)) & 0xff : 0;
  for (let n = 0; n < 500_000; n++) {
    const candidate = n.toString(36);
    const digest = sha256AsciiBytes(`${prefix}:${candidate}`);
    let ok = true;
    for (let i = 0; i < fullBytes; i++) {
      if (digest[i] !== 0) {
        ok = false;
        break;
      }
    }
    if (ok && remBits > 0 && (digest[fullBytes] & mask) !== 0) {
      ok = false;
    }
    if (ok) return candidate;
  }
  return '0';
}

function getApiBase(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MP_HTTP_URL;
  return envUrl ? envUrl.replace(/\/$/, '') : '';
}

function buildApiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, val: string) {
  try {
    if (!val) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch {
    // ignore storage quota / privacy mode
  }
}

function validChampion(raw: unknown, fallback: ChampionId = 'braum'): ChampionId {
  const s = String(raw ?? '').trim().toLowerCase() as ChampionId;
  return s in CHAMPIONS ? s : fallback;
}

function sanitizeUnlockedList(raw: unknown, selected: ChampionId): ChampionId[] {
  const out = new Set<ChampionId>(FREE_CHAMPIONS);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item ?? '').trim().toLowerCase() as ChampionId;
      if (id in CHAMPIONS) out.add(id);
    }
  }
  if (selected in CHAMPIONS) out.add(selected);
  return Array.from(out);
}

function buildInitialCachedProfile(): { user: UserProfile; authenticated: boolean } {
  try {
    const cachedRaw = readStorage(PROFILE_CACHE_KEY);
    const hasToken = Boolean(readStorage(SESSION_TOKEN_KEY));
    if (cachedRaw && hasToken) {
      const parsed = JSON.parse(cachedRaw) as Partial<UserProfile>;
      const provider =
        parsed?.authProvider === 'google'
          ? 'google'
          : parsed?.authProvider === 'local'
          ? 'local'
          : 'guest';
      if (parsed && typeof parsed.id === 'string' && provider !== 'guest') {
        const selChamp = validChampion(parsed.selectedChampion || readStorage(CHAMP_KEY));
        return {
          authenticated: true,
          user: {
            id: parsed.id,
            username: String(parsed.username || ''),
            email: String(parsed.email || ''),
            displayName: String(parsed.displayName || readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
            avatarUrl: String(parsed.avatarUrl || ''),
            selectedChampion: selChamp,
            authProvider: provider,
            matchesPlayed: Number(parsed.matchesPlayed) || 0,
            wins: Number(parsed.wins) || 0,
            highRun: Number(parsed.highRun) || 0,
            coins: Number.isFinite(Number(parsed.coins)) ? Math.max(0, Math.floor(Number(parsed.coins))) : 100,
            rankPoints: Math.max(0, Math.floor(Number(parsed.rankPoints) || 0)),
            rankWins: Math.max(0, Math.floor(Number(parsed.rankWins) || 0)),
            rankLosses: Math.max(0, Math.floor(Number(parsed.rankLosses) || 0)),
            unlockedChampions: sanitizeUnlockedList(parsed.unlockedChampions, selChamp),
            isAdmin: false,
            isBanned: Boolean(parsed.isBanned),
            banReason: String(parsed.banReason || ''),
            lastSeenAt: Number(parsed.lastSeenAt) || Number(parsed.updatedAt) || Date.now(),
            createdAt: Number(parsed.createdAt) || Date.now(),
            updatedAt: Number(parsed.updatedAt) || Date.now(),
          },
        };
      }
    }
  } catch {
    // ignore malformed cache
  }

  const now = Date.now();
  return {
    authenticated: false,
    user: {
      id: '',
      username: '',
      email: '',
      displayName: (readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
      avatarUrl: '',
      selectedChampion: validChampion(readStorage(CHAMP_KEY), 'braum'),
      authProvider: 'guest',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      coins: 100,
      rankPoints: 0,
      rankWins: 0,
      rankLosses: 0,
      unlockedChampions: [...FREE_CHAMPIONS],
      createdAt: now,
      updatedAt: now,
    },
  };
}

export class ProfileManager {
  private user: UserProfile;
  private authenticated: boolean;
  private sessionToken = readStorage(SESSION_TOKEN_KEY);
  private googleClientId =
    ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_CLIENT_ID || '').trim();
  private serverOnline = false;
  private sessionChecked = false;
  private listeners = new Set<(profile: UserProfile, authenticated: boolean) => void>();
  private gsiLoadPromise: Promise<boolean> | null = null;
  private gsiInitializedFor = '';
  private lastRecordedMatchKey = '';

  constructor() {
    const init = buildInitialCachedProfile();
    this.user = init.user;
    this.authenticated = init.authenticated;
  }

  getProfile(): UserProfile {
    return this.user;
  }

  isAuthenticated(): boolean {
    return this.authenticated && (this.user.authProvider === 'local' || this.user.authProvider === 'google');
  }

  isAdmin(): boolean {
    return (
      this.sessionChecked &&
      this.isAuthenticated() &&
      this.user.isAdmin === true &&
      isStrictAdminUser(this.user.username)
    );
  }

  handleRemoteRevoke() {
    this.clearLocalAuthState();
    this.emit();
  }

  isSessionChecked(): boolean {
    return this.sessionChecked;
  }

  getGoogleClientId(): string {
    return this.googleClientId;
  }

  isServerBacked(): boolean {
    return this.serverOnline && this.isAuthenticated() && Boolean(this.user.id);
  }

  isRestrictedInAppWebView(): boolean {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger/i.test(ua);
  }

  subscribe(fn: (profile: UserProfile, authenticated: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    const authed = this.isAuthenticated();
    for (const fn of this.listeners) {
      try {
        fn(this.user, authed);
      } catch {
        // ignore listener failure
      }
    }
  }

  private clearLocalAuthState() {
    this.authenticated = false;
    this.sessionToken = '';
    writeStorage(SESSION_TOKEN_KEY, '');
    writeStorage(PROFILE_CACHE_KEY, '');
    const now = Date.now();
    this.user = {
      id: '',
      username: '',
      email: '',
      displayName: (readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
      avatarUrl: '',
      selectedChampion: validChampion(readStorage(CHAMP_KEY), 'braum'),
      authProvider: 'guest',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      coins: 100,
      rankPoints: 0,
      rankWins: 0,
      rankLosses: 0,
      unlockedChampions: [...FREE_CHAMPIONS],
      createdAt: now,
      updatedAt: now,
    };
  }

  private applyServerResponse(data: SessionResponse) {
    if (typeof data.googleClientId === 'string') {
      const trimmed = data.googleClientId.trim();
      if (trimmed) this.googleClientId = trimmed;
    }

    if (data.authenticated === false || data.user === null) {
      this.serverOnline = true;
      this.clearLocalAuthState();
      this.emit();
      return;
    }

    if (typeof data.sessionToken === 'string' && data.sessionToken) {
      this.sessionToken = data.sessionToken;
      writeStorage(SESSION_TOKEN_KEY, data.sessionToken);
    }

    if (data.user && typeof data.user.id === 'string') {
      const u = data.user;
      const provider =
        u.authProvider === 'google'
          ? 'google'
          : u.authProvider === 'local'
          ? 'local'
          : 'guest';
      const selChamp = validChampion(u.selectedChampion, this.user.selectedChampion);
      this.user = {
        id: u.id,
        username: String(u.username || ''),
        email: String(u.email || ''),
        displayName: String(u.displayName || 'Cơ thủ').slice(0, 22),
        avatarUrl: String(u.avatarUrl || ''),
        selectedChampion: selChamp,
        authProvider: provider,
        matchesPlayed: Number(u.matchesPlayed) || 0,
        wins: Number(u.wins) || 0,
        highRun: Number(u.highRun) || 0,
        coins: Number.isFinite(Number(u.coins)) ? Math.max(0, Math.floor(Number(u.coins))) : 100,
        rankPoints: Math.max(0, Math.floor(Number(u.rankPoints) || 0)),
        rankWins: Math.max(0, Math.floor(Number(u.rankWins) || 0)),
        rankLosses: Math.max(0, Math.floor(Number(u.rankLosses) || 0)),
        unlockedChampions: sanitizeUnlockedList(u.unlockedChampions, selChamp),
        isAdmin: u.isAdmin === true && isStrictAdminUser(u.username),
        isBanned: Boolean(u.isBanned),
        banReason: String(u.banReason || ''),
        lastSeenAt: Number(u.lastSeenAt) || Number(u.updatedAt) || Date.now(),
        createdAt: Number(u.createdAt) || Date.now(),
        updatedAt: Number(u.updatedAt) || Date.now(),
      };
      this.authenticated = provider === 'local' || provider === 'google';
      this.serverOnline = true;
      writeStorage(NICK_KEY, this.user.displayName);
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
      if (this.authenticated) {
        writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
      } else {
        writeStorage(PROFILE_CACHE_KEY, '');
      }
      this.emit();
    }
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.sessionToken) {
      headers['Authorization'] = `Bearer ${this.sessionToken}`;
    }
    return headers;
  }

  getAuthHeaders(): Record<string, string> {
    if (!this.sessionToken) return {};
    return { Authorization: `Bearer ${this.sessionToken}` };
  }

  async fetchWsTicket(): Promise<string> {
    if (!this.isAuthenticated()) return '';
    try {
      const res = await fetch(buildApiUrl('/api/auth/ws-ticket'), {
        method: 'GET',
        headers: this.getAuthHeaders(),
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return '';
      const data = (await res.json().catch(() => ({}))) as { authenticated?: boolean; wsTicket?: string };
      return data.authenticated && typeof data.wsTicket === 'string' ? data.wsTicket : '';
    } catch {
      return '';
    }
  }

  async initSession(): Promise<UserProfile> {
    try {
      const res = await fetch(buildApiUrl('/api/auth/session'), {
        method: 'GET',
        headers: this.sessionToken ? { Authorization: `Bearer ${this.sessionToken}` } : undefined,
        credentials: 'include',
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.sessionChecked = true;
        this.applyServerResponse(data);
        return this.user;
      }
      if (res.status === 401 || res.status === 403) {
        this.clearLocalAuthState();
      }
    } catch {
      this.serverOnline = false;
    }
    this.sessionChecked = true;
    this.emit();
    return this.user;
  }

  async registerAccount(params: {
    username: string;
    displayName: string;
    password: string;
    selectedChampion?: ChampionId;
    turnstileToken?: string;
  }): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    try {
      const chRes = await fetch(buildApiUrl('/api/auth/challenge'), {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      const chData = (await chRes.json().catch(() => ({}))) as {
        ok?: boolean;
        challengeToken?: string;
        prefix?: string;
        difficulty?: number;
        error?: string;
      };
      if (!chRes.ok || !chData.ok || !chData.challengeToken || !chData.prefix) {
        return { ok: false, error: chData.error || 'Không thể tạo phiên xác thực đăng ký.' };
      }
      const challengeNonce = solveRegPowChallenge(chData.prefix, chData.difficulty || 12);

      const res = await fetch(buildApiUrl('/api/auth/register'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          username: params.username.trim().toLowerCase(),
          displayName: params.displayName.trim(),
          password: params.password,
          selectedChampion: params.selectedChampion || this.user.selectedChampion || 'braum',
          challengeToken: chData.challengeToken,
          challengeNonce,
          ...(params.turnstileToken ? { turnstileToken: params.turnstileToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể tạo tài khoản.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ tài khoản.' };
    }
  }

  async loginAccount(params: {
    loginId: string;
    password: string;
  }): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    try {
      const res = await fetch(buildApiUrl('/api/auth/login'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          loginId: params.loginId.trim().toLowerCase(),
          password: params.password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Tài khoản hoặc mật khẩu không chính xác.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ tài khoản.' };
    }
  }

  async saveProfile(patch: {
    displayName?: string;
    selectedChampion?: ChampionId;
  }): Promise<{ ok: boolean; user: UserProfile; synced: boolean }> {
    if (patch.displayName !== undefined) {
      const cleanName = patch.displayName.replace(/[\r\n\t<>&"]/g, '').trim() || 'Cơ thủ';
      this.user = { ...this.user, displayName: cleanName.slice(0, 22), updatedAt: Date.now() };
      writeStorage(NICK_KEY, this.user.displayName);
    }
    if (patch.selectedChampion !== undefined) {
      const cleanChamp = validChampion(patch.selectedChampion, this.user.selectedChampion);
      this.user = { ...this.user, selectedChampion: cleanChamp, updatedAt: Date.now() };
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
    }
    if (this.isAuthenticated()) {
      writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
    }
    this.emit();

    if (!this.isAuthenticated()) {
      return { ok: true, user: this.user, synced: false };
    }

    try {
      const res = await fetch(buildApiUrl('/api/profile'), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          displayName: this.user.displayName,
          selectedChampion: this.user.selectedChampion,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.applyServerResponse(data);
        return { ok: true, user: this.user, synced: true };
      }
    } catch {
      this.serverOnline = false;
    }
    return { ok: true, user: this.user, synced: false };
  }

  getSessionToken(): string {
    return this.sessionToken;
  }

  hasUnlockedChampion(id: ChampionId): boolean {
    if (FREE_CHAMPIONS.includes(id)) return true;
    return this.user.unlockedChampions.includes(id);
  }

  async unlockChampion(
    championId: ChampionId,
    equip = true
  ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để mở khóa nhân vật.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/shop/unlock'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ championId, equip }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể mở khóa nhân vật.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ cửa hàng.' };
    }
  }

  async fetchLeaderboard(): Promise<{
    ok: boolean;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry | null;
    rankEntries: LeaderboardEntry[];
    rankMe: LeaderboardEntry | null;
    winsEntries: LeaderboardEntry[];
    winsMe: LeaderboardEntry | null;
    error?: string;
  }> {
    try {
      const res = await fetch(buildApiUrl('/api/leaderboard'), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        entries?: LeaderboardEntry[];
        me?: LeaderboardEntry | null;
        rankEntries?: LeaderboardEntry[];
        rankMe?: LeaderboardEntry | null;
        winsEntries?: LeaderboardEntry[];
        winsMe?: LeaderboardEntry | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          entries: [],
          me: null,
          rankEntries: [],
          rankMe: null,
          winsEntries: [],
          winsMe: null,
          error: data.error || 'Không tải được bảng xếp hạng.',
        };
      }
      const rankEntries = Array.isArray(data.rankEntries)
        ? data.rankEntries
        : Array.isArray(data.entries)
        ? data.entries
        : [];
      const rankMe = data.rankMe !== undefined ? data.rankMe : data.me ?? null;
      const winsEntries = Array.isArray(data.winsEntries) ? data.winsEntries : [];
      const winsMe = data.winsMe ?? null;
      return {
        ok: true,
        entries: rankEntries,
        me: rankMe,
        rankEntries,
        rankMe,
        winsEntries,
        winsMe,
      };
    } catch {
      return {
        ok: false,
        entries: [],
        me: null,
        rankEntries: [],
        rankMe: null,
        winsEntries: [],
        winsMe: null,
        error: 'Mất kết nối máy chủ.',
      };
    }
  }

  applyRankedSettlement(entry: RankSettleEntry): MatchRewardSummary {
    const oldRp = Math.max(0, Math.floor(Number(entry.oldRankPoints) || this.user.rankPoints || 0));
    const newRp = Math.max(0, Math.floor(Number(entry.newRankPoints) || 0));
    const oldTier = getRankTier(oldRp);
    const newTier = getRankTier(newRp);
    if (this.user.id === entry.userId || !this.user.id) {
      this.user = {
        ...this.user,
        coins: Math.max(0, Math.floor(Number(entry.coins) || this.user.coins)),
        rankPoints: newRp,
        rankWins: this.user.rankWins + (entry.won ? 1 : 0),
        rankLosses: this.user.rankLosses + (entry.won ? 0 : 1),
        matchesPlayed: this.user.matchesPlayed + 1,
        wins: this.user.wins + (entry.won ? 1 : 0),
        updatedAt: Date.now(),
      };
      if (this.isAuthenticated()) {
        writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
      }
      this.emit();
    }
    return {
      isRanked: true,
      won: entry.won,
      coinsDelta: entry.coinsDelta,
      rankDelta: entry.rankDelta,
      oldRankPoints: oldRp,
      newRankPoints: newRp,
      oldTier,
      newTier,
      promoted: newRp > oldRp && newTier.id !== oldTier.id,
      demoted: newRp < oldRp && newTier.id !== oldTier.id,
    };
  }

  applyCasualSettlement(entry: CasualSettleEntry): MatchRewardSummary {
    const rp = Math.max(0, Math.floor(Number(this.user.rankPoints) || 0));
    const tier = getRankTier(rp);
    const counted = !entry.pairCapped;
    if (this.user.id === entry.userId || !this.user.id) {
      this.user = {
        ...this.user,
        coins: Math.max(0, Math.floor(Number(entry.coins) || this.user.coins)),
        matchesPlayed: this.user.matchesPlayed + (counted ? 1 : 0),
        wins: this.user.wins + (counted && entry.won ? 1 : 0),
        updatedAt: Date.now(),
      };
      if (this.isAuthenticated()) {
        writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
      }
      this.emit();
    }
    return {
      isRanked: false,
      won: entry.won,
      coinsDelta: Math.max(0, Math.floor(Number(entry.coinsDelta) || 0)),
      rankDelta: 0,
      oldRankPoints: rp,
      newRankPoints: rp,
      oldTier: tier,
      newTier: tier,
      promoted: false,
      demoted: false,
    };
  }

  async recordMatchResult(params: {
    matchKey: string;
    matchMode: MatchMode;
    gameMode: GameMode;
    won: boolean;
    highRun: number;
    isRanked?: boolean;
  }): Promise<MatchRewardSummary | null> {
    if (!this.isAuthenticated()) return null;
    if (params.isRanked) return null;
    if (params.matchMode !== 'ai') return null;
    if (params.matchKey && params.matchKey === this.lastRecordedMatchKey) return null;
    this.lastRecordedMatchKey = params.matchKey;

    const clampedRun = Math.max(0, Math.min(150, Math.floor(params.highRun || 0)));

    this.user = {
      ...this.user,
      matchesPlayed: this.user.matchesPlayed + 1,
      wins: this.user.wins + (params.won ? 1 : 0),
      highRun: Math.max(this.user.highRun, clampedRun),
      updatedAt: Date.now(),
    };
    writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
    this.emit();

    try {
      const res = await fetch(buildApiUrl('/api/profile/match-result'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          matchKey: params.matchKey,
          matchMode: params.matchMode,
          gameMode: params.gameMode,
          won: params.won,
          highRun: clampedRun,
          isRanked: false,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse & {
          rewards?: { coinsDelta?: number; oldRankPoints?: number; newRankPoints?: number };
        };
        this.applyServerResponse(data);
        if (data.rewards) {
          const rp = this.user.rankPoints;
          const tier = getRankTier(rp);
          return {
            isRanked: false,
            won: params.won,
            coinsDelta: Number(data.rewards.coinsDelta) || 0,
            rankDelta: 0,
            oldRankPoints: rp,
            newRankPoints: rp,
            oldTier: tier,
            newTier: tier,
            promoted: false,
            demoted: false,
          };
        }
      }
    } catch {
      // Keep optimistic cached stats
    }
    return null;
  }

  async signInWithGoogleCredential(
    credential: string
  ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    try {
      const res = await fetch(buildApiUrl('/api/auth/google'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          credential,
          displayName: this.user.displayName,
          selectedChampion: this.user.selectedChampion,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể xác thực tài khoản Google.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ xác thực.' };
    }
  }

  async logout(): Promise<{ ok: boolean; user: UserProfile }> {
    const win = window as GoogleIdentityWindow;
    try {
      win.google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // ignore
    }

    try {
      await fetch(buildApiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
      });
    } catch {
      // ignore network error
    }

    this.clearLocalAuthState();
    this.emit();
    return { ok: true, user: this.user };
  }

  async fetchAdminOverview(): Promise<{ ok: boolean; data?: AdminOverviewData; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/overview'), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as Partial<AdminOverviewData> & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.summary || !Array.isArray(json.users)) {
        return { ok: false, error: json.error || 'Không thể tải danh sách quản trị.' };
      }
      return {
        ok: true,
        data: {
          summary: json.summary,
          users: json.users,
          rooms: Array.isArray(json.rooms) ? json.rooms : [],
          bannedNetworks: Array.isArray(json.bannedNetworks) ? json.bannedNetworks : [],
          auditLogs: Array.isArray(json.auditLogs) ? json.auditLogs : [],
          serverTime: Number(json.serverTime) || Date.now(),
        },
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminUpdateUser(
    userId: string,
    patch: {
      displayName?: string;
      selectedChampion?: ChampionId;
      matchesPlayed?: number;
      wins?: number;
      highRun?: number;
      coins?: number;
      rankPoints?: number;
      rankWins?: number;
      rankLosses?: number;
      resetRank?: boolean;
      isBanned?: boolean;
      banReason?: string;
      newPassword?: string;
    }
  ): Promise<{ ok: boolean; user?: UserProfile; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/users/${encodeURIComponent(userId)}`), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể cập nhật tài khoản.' };
      }
      return { ok: true, user: json.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminKickUser(userId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/users/${encodeURIComponent(userId)}/kick`), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể đăng xuất người chơi.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminDeleteUser(userId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/users/${encodeURIComponent(userId)}`), {
        method: 'DELETE',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể xóa tài khoản.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminForceCloseRoom(code: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/rooms/${encodeURIComponent(code)}`), {
        method: 'DELETE',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể đóng bàn này.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminSweepStaleRooms(): Promise<{
    ok: boolean;
    checked?: number;
    removed?: number;
    remaining?: number;
    error?: string;
  }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/rooms/sweep'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        checked?: number;
        removed?: number;
        remaining?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể quét phòng treo.' };
      }
      return {
        ok: true,
        checked: Number(json.checked) || 0,
        removed: Number(json.removed) || 0,
        remaining: Number(json.remaining) || 0,
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminBanIp(params: {
    userId?: string;
    netTag?: string;
    hint?: string;
    scope?: 'net' | 'subnet';
    reason?: string;
    banUsers?: boolean;
  }): Promise<{ ok: boolean; netTag?: string; bannedAccounts?: number; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/ips/ban'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(params),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        netTag?: string;
        bannedAccounts?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể chặn mạng IP này.' };
      }
      return {
        ok: true,
        netTag: json.netTag,
        bannedAccounts: Number(json.bannedAccounts) || 0,
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminUnbanIp(netTag: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/ips/${encodeURIComponent(netTag)}`), {
        method: 'DELETE',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể gỡ chặn mạng IP.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminPurgeSuspects(params: {
    mode: 'zero_clones' | 'prefix' | 'network';
    action: 'delete' | 'ban' | 'reset_rank';
    prefix?: string;
    netTag?: string;
    reason?: string;
  }): Promise<{ ok: boolean; affectedCount?: number; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/purge-suspects'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(params),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        affectedCount?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể dọn dẹp tài khoản.' };
      }
      return { ok: true, affectedCount: Number(json.affectedCount) || 0 };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  private loadGoogleScript(): Promise<boolean> {
    const win = window as GoogleIdentityWindow;
    if (win.google?.accounts?.id) return Promise.resolve(true);
    if (this.gsiLoadPromise) return this.gsiLoadPromise;

    this.gsiLoadPromise = new Promise<boolean>((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-bida-gsi="1"]'
      );
      if (existing) {
        existing.addEventListener('load', () => resolve(Boolean(win.google?.accounts?.id)), {
          once: true,
        });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.bidaGsi = '1';
      script.onload = () => resolve(Boolean(win.google?.accounts?.id));
      script.onerror = () => {
        this.gsiLoadPromise = null;
        resolve(false);
      };
      document.head.appendChild(script);
    });
    return this.gsiLoadPromise;
  }

  async mountGoogleButton(
    container: HTMLElement,
    onResult: (res: { ok: boolean; error?: string }) => void,
    widthPx = 320
  ): Promise<boolean> {
    const clientId = this.googleClientId;
    if (!clientId || this.isRestrictedInAppWebView()) return false;

    const loaded = await this.loadGoogleScript();
    if (!loaded || !container.isConnected) {
      return false;
    }

    const win = window as GoogleIdentityWindow;
    const gsi = win.google?.accounts?.id;
    if (!gsi) return false;

    if (this.gsiInitializedFor !== clientId) {
      gsi.initialize({
        client_id: clientId,
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: (resp) => {
          if (!resp?.credential) {
            onResult({ ok: false, error: 'Đăng nhập Google đã bị hủy.' });
            return;
          }
          void this.signInWithGoogleCredential(resp.credential).then(onResult);
        },
      });
      this.gsiInitializedFor = clientId;
    }

    container.innerHTML = '';
    gsi.renderButton(container, {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'center',
      width: widthPx,
    });
    return true;
  }
}
