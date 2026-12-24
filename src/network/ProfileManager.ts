import {
  CHAMPIONS,
  CLOTHS,
  CUES,
  DEFAULT_CLOTH_ID,
  isStrictAdminUser,
  normalizeClothId,
  normalizeCueId,
  type ChampionId,
  type ClothId,
  type CueId,
  type GameMode,
  type MatchMode,
  type RoomListing,
} from '../types/game';
import type { HallAdminDetail, HallAdminPolicy, HallId } from '../types/hall';
import {
  FREE_CHAMPIONS,
  FREE_CLOTHS,
  FREE_CUES,
  buildDefaultShopCatalog,
  getCueRankRequirement,
  getRankTier,
  normalizeShopCatalog,
  type CasualSettleEntry,
  type LeaderboardEntry,
  type MatchRewardSummary,
  type RankSettleEntry,
  type ShopCatalogConfig,
  type ShopItemPricing,
} from '../types/rank';

export interface ModeStats {
  pool: { matches: number; wins: number; highRun: number };
  carom: { matches: number; wins: number; highRun: number };
}

export interface RecentMatchItem {
  mode: GameMode;
  isRanked: boolean;
  won: boolean;
  oppUid: string;
  oppName: string;
  oppChampion: ChampionId;
  highRun: number;
  rpDelta: number;
  coinsDelta: number;
  ts: number;
}

export type FriendRelation =
  | 'self'
  | 'none'
  | 'outgoing_pending'
  | 'incoming_pending'
  | 'friends'
  | 'blocked'
  | 'blocked_by';

export interface PublicLiveStatus {
  state: 'offline' | 'lobby' | 'in_room' | 'in_match';
  privateRoom?: boolean;
  room?: {
    code: string;
    name: string;
    gameMode: GameMode;
    players: number;
    maxPlayers: number;
    status: 'waiting' | 'playing';
  };
}

export interface PublicPlayerProfile {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  selectedChampion: ChampionId;
  selectedCue: CueId;
  selectedCloth?: ClothId;
  isAdmin: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  rankPoints: number;
  peakRankPoints: number;
  rankWins: number;
  rankLosses: number;
  matchesPlayed: number;
  wins: number;
  highRun: number;
  modeStats: ModeStats;
  collection: {
    champions: number;
    totalChampions: number;
    cues: number;
    totalCues: number;
    cloths?: number;
    totalCloths?: number;
  };
  recentMatches: RecentMatchItem[];
  relation: FriendRelation;
  live: PublicLiveStatus;
  lastSeenAt: number;
  createdAt: number;
}

export interface FriendCardItem {
  id: string;
  username: string;
  displayName: string;
  selectedChampion: ChampionId;
  selectedCue?: CueId;
  rankPoints: number;
  isAdmin: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  relation: FriendRelation;
  live: PublicLiveStatus;
  lastSeenAt?: number;
  updatedAt?: number;
}

export interface RecentOpponentItem extends FriendCardItem {
  lastMode: GameMode;
  lastWon: boolean;
  lastTs: number;
}

export interface FriendsOverviewData {
  friends: FriendCardItem[];
  incoming: FriendCardItem[];
  outgoing: FriendCardItem[];
  recentOpponents: RecentOpponentItem[];
}

export interface MailItemDTO {
  id: string;
  senderName: string;
  title: string;
  body: string;
  rewardCoins: number;
  rewardType: string;
  rewardItemId: string;
  hasReward: boolean;
  isBroadcast: boolean;
  createdAt: number;
  expiresAt: number;
  readAt: number;
  claimedAt: number;
}

export interface AdminSentMailDTO {
  id: string;
  targetUserId: string;
  targetDisplayName: string;
  targetUsername: string;
  isBroadcast: boolean;
  senderName: string;
  title: string;
  body: string;
  coins: number;
  rewardType: string;
  rewardItemId: string;
  createdAt: number;
  expiresAt: number;
  readCount: number;
  claimedCount: number;
}

export interface GiftcodeItemDTO {
  code: string;
  coins: number;
  rewardType: string;
  rewardItemId: string;
  maxUses: number;
  usedCount: number;
  isActive: boolean;
  note: string;
  createdAt: number;
  expiresAt: number;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  displayName: string;
  bio?: string;
  avatarUrl: string;
  selectedChampion: ChampionId;
  selectedCue: CueId;
  selectedCloth: ClothId;
  authProvider: 'guest' | 'local' | 'google';
  matchesPlayed: number;
  wins: number;
  highRun: number;
  coins: number;
  rankPoints: number;
  peakRankPoints?: number;
  rankWins: number;
  rankLosses: number;
  modeStats?: ModeStats;
  recentMatches?: RecentMatchItem[];
  itemExpiries?: Record<string,number>;
  unlockedChampions: ChampionId[];
  unlockedCues: CueId[];
  unlockedCloths: ClothId[];
  discordRewardClaimed?: boolean;
  referralRewardClaimed?: boolean;
  referralCount?: number;
  role?: 'admin' | 'coadmin' | 'player';
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  coAdminPerms?: Record<string, boolean>;
  isVerified?: boolean;
  isBanned?: boolean;
  banReason?: string;
  lastSeenAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PresenceActivity {
  kind: 'menu' | 'practice' | 'ai' | 'room_wait' | 'room_play' | 'ranked' | 'spectate' | 'hall_walk' | 'hall_play';
  detail?: string;
  lastAction?: string;
  roomCode?: string;
  hallId?: string;
  tableIndex?: number;
  gameMode?: string;
  since?: number;
}

export interface AdminActivityLogEntry {
  uid: string;
  displayName: string;
  username: string;
  kind: string;
  detail: string;
  lastAction: string;
  roomCode: string;
  hallId: string;
  tableIndex?: number;
  gameMode: string;
  at: number;
}

export interface AdminUserRecord extends UserProfile {
  role: 'admin' | 'coadmin' | 'player';
  isAdmin: boolean;
  isCoAdmin: boolean;
  coAdminPerms: Record<string, boolean>;
  isVerified: boolean;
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
  activity?: PresenceActivity | null;
  lastActivity?: PresenceActivity | null;
}

export interface BannedNetworkRecord {
  netTag: string;
  kind: 'net' | 'subnet' | string;
  hint: string;
  reason: string;
  createdAt: number;
}

export interface DiscordWebhookStatus {
  configured: boolean;
  enabled: boolean;
  hint: string;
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
  callerRole?: 'admin' | 'coadmin' | 'player';
  callerPerms?: Record<string, boolean>;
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
  activityLogs?: AdminActivityLogEntry[];
  shopCatalog?: ShopCatalogConfig;
  hallPolicy?: HallAdminPolicy;
  discordWebhook?: DiscordWebhookStatus;
  serverTime: number;
}

interface SessionResponse {
  ok?: boolean;
  authenticated?: boolean;
  alreadyClaimed?: boolean;
  coinsAdded?: number;
  error?: string;
  user?: UserProfile | null;
  sessionToken?: string;
  wsTicket?: string;
  googleClientId?: string;
  shopCatalog?: unknown;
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
const PENDING_REF_KEY = 'bida3d_pending_ref_v1';
const SHOP_CATALOG_CACHE_KEY = 'bida3d_shop_catalog_v1';
const NICK_KEY = 'bida3d_nick';
const CHAMP_KEY = 'bida3d_champ';
const CUE_KEY = 'bida3d_cue';
const CLOTH_KEY = 'bida3d_cloth';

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

function validChampion(raw: unknown, fallback: ChampionId = 'redflame'): ChampionId {
  const mapped = String(raw ?? '').trim().toLowerCase();
  const s = (mapped === 'banhkha' ? 'streetman' : mapped) as ChampionId;
  return s in CHAMPIONS ? s : fallback;
}

function sanitizeUnlockedList(raw: unknown, selected: ChampionId): ChampionId[] {
  const out = new Set<ChampionId>(FREE_CHAMPIONS);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const mapped = String(item ?? '').trim().toLowerCase();
      const id = (mapped === 'banhkha' ? 'streetman' : mapped) as ChampionId;
      if (id in CHAMPIONS) out.add(id);
    }
  }
  if (selected in CHAMPIONS) out.add(selected);
  return Array.from(out);
}

function validCue(raw: unknown, fallback: CueId = 'classic'): CueId {
  const s = String(raw ?? '').trim().toLowerCase() as CueId;
  return s in CUES ? s : fallback;
}

function sanitizeUnlockedCueList(raw: unknown, selected: CueId, rankPoints = 0): CueId[] {
  const out = new Set<CueId>(FREE_CUES);
  const rp = Math.max(0, Math.floor(Number(rankPoints) || 0));
  for (const key of Object.keys(CUES) as CueId[]) {
    const req = getCueRankRequirement(key);
    if (req && rp >= req.minRankPoints) out.add(key);
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item ?? '').trim().toLowerCase() as CueId;
      if (id in CUES) out.add(id);
    }
  }
  if (selected in CUES) out.add(selected);
  return Array.from(out);
}

function validCloth(raw: unknown, fallback: ClothId = DEFAULT_CLOTH_ID): ClothId {
  const s = String(raw ?? '').trim().toLowerCase() as ClothId;
  return s in CLOTHS ? s : fallback;
}

function sanitizeUnlockedClothList(raw: unknown, selected: ClothId): ClothId[] {
  const out = new Set<ClothId>(FREE_CLOTHS);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item ?? '').trim().toLowerCase() as ClothId;
      if (id in CLOTHS) out.add(id);
    }
  }
  if (selected in CLOTHS) out.add(selected);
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
        const selCue = validCue(parsed.selectedCue || readStorage(CUE_KEY), 'classic');
        const selCloth = validCloth(parsed.selectedCloth || readStorage(CLOTH_KEY), DEFAULT_CLOTH_ID);
        return {
          authenticated: true,
          user: {
            id: parsed.id,
            username: String(parsed.username || ''),
            email: String(parsed.email || ''),
            displayName: String(parsed.displayName || readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
            bio: String(parsed.bio || '').slice(0, 60),
            avatarUrl: String(parsed.avatarUrl || ''),
            selectedChampion: selChamp,
            selectedCue: selCue,
            selectedCloth: selCloth,
            authProvider: provider,
            matchesPlayed: Number(parsed.matchesPlayed) || 0,
            wins: Number(parsed.wins) || 0,
            highRun: Number(parsed.highRun) || 0,
            coins: Number.isFinite(Number(parsed.coins)) ? Math.max(0, Math.floor(Number(parsed.coins))) : 100,
            rankPoints: Math.max(0, Math.floor(Number(parsed.rankPoints) || 0)),
            peakRankPoints: Math.max(
              Math.max(0, Math.floor(Number(parsed.rankPoints) || 0)),
              Math.max(0, Math.floor(Number(parsed.peakRankPoints) || 0))
            ),
            rankWins: Math.max(0, Math.floor(Number(parsed.rankWins) || 0)),
            rankLosses: Math.max(0, Math.floor(Number(parsed.rankLosses) || 0)),
            modeStats: parsed.modeStats,
            recentMatches: Array.isArray(parsed.recentMatches) ? parsed.recentMatches.slice(0, 10) : [],
            itemExpiries: parsed.itemExpiries ?? {},
            unlockedChampions: sanitizeUnlockedList(parsed.unlockedChampions, selChamp),
            unlockedCues: sanitizeUnlockedCueList(
              parsed.unlockedCues,
              selCue,
              Math.max(0, Math.floor(Number(parsed.rankPoints) || 0))
            ),
            unlockedCloths: sanitizeUnlockedClothList(parsed.unlockedCloths, selCloth),
            discordRewardClaimed: Boolean(parsed.discordRewardClaimed),
            referralRewardClaimed: Boolean(parsed.referralRewardClaimed),
            referralCount: Math.max(0, Math.floor(Number(parsed.referralCount) || 0)),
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
      selectedChampion: validChampion(readStorage(CHAMP_KEY), 'redflame'),
      selectedCue: validCue(readStorage(CUE_KEY), 'classic'),
      selectedCloth: DEFAULT_CLOTH_ID,
      authProvider: 'guest',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      coins: 100,
      rankPoints: 0,
      rankWins: 0,
      rankLosses: 0,
      unlockedChampions: [...FREE_CHAMPIONS],
      unlockedCues: [...FREE_CUES],
      unlockedCloths: [...FREE_CLOTHS],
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
  private cachedWsTicket = '';
  private cachedWsTicketAt = 0;
  private inflightWsTicket: Promise<string> | null = null;
  private shopCatalog: ShopCatalogConfig = buildDefaultShopCatalog();
  private leaderboardMemCache: {
    expiresAt: number;
    data: {
      ok: boolean;
      entries: LeaderboardEntry[];
      me: LeaderboardEntry | null;
      rankEntries: LeaderboardEntry[];
      rankMe: LeaderboardEntry | null;
      winsEntries: LeaderboardEntry[];
      winsMe: LeaderboardEntry | null;
      highRunEntries: LeaderboardEntry[];
      highRunMe: LeaderboardEntry | null;
    };
  } | null = null;
  private inflightLeaderboard: Promise<{
    ok: boolean;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry | null;
    rankEntries: LeaderboardEntry[];
    rankMe: LeaderboardEntry | null;
    winsEntries: LeaderboardEntry[];
    winsMe: LeaderboardEntry | null;
    highRunEntries: LeaderboardEntry[];
    highRunMe: LeaderboardEntry | null;
    error?: string;
  }> | null = null;
  private publicProfileCache = new Map<string, { data: PublicPlayerProfile; expiresAt: number }>();
  private inflightPublicProfiles = new Map<
    string,
    Promise<{ ok: boolean; profile?: PublicPlayerProfile; error?: string }>
  >();
  private friendsOverviewCache: { data: FriendsOverviewData; expiresAt: number } | null = null;
  private inflightFriendsOverview: Promise<{ ok: boolean; data?: FriendsOverviewData; error?: string }> | null = null;
  private mailboxCache: { unreadCount: number; items: MailItemDTO[]; expiresAt: number } | null = null;
  private inflightMailbox: Promise<{ ok: boolean; unreadCount?: number; items?: MailItemDTO[]; error?: string }> | null = null;
  private playerSearchCache = new Map<string, { results: FriendCardItem[]; expiresAt: number }>();

  constructor() {
    const init = buildInitialCachedProfile();
    this.user = init.user;
    this.scheduleExpiry();
    this.authenticated = init.authenticated;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawRef = (params.get('ref') || '').trim().toLowerCase();
      if (/^[a-z0-9._-]{3,24}$/.test(rawRef)) {
        sessionStorage.setItem(PENDING_REF_KEY, rawRef);
      }
    } catch {
      // ignore storage/url errors
    }
    try {
      const rawShop = readStorage(SHOP_CATALOG_CACHE_KEY);
      if (rawShop) {
        this.shopCatalog = normalizeShopCatalog(JSON.parse(rawShop));
      }
    } catch {
      // ignore invalid shop cache
    }
  }

  getShopCatalog(): ShopCatalogConfig {
    return this.shopCatalog;
  }

  getChampionPricing(id: ChampionId): ShopItemPricing {
    const p = this.shopCatalog.champions[id] ?? { basePrice: 0, discountPct: 0, finalPrice: 0 };
    return this.hasFreeShop() ? { ...p, finalPrice: 0 } : p;
  }

  getCuePricing(id: CueId): ShopItemPricing {
    const p = this.shopCatalog.cues[id] ?? { basePrice: 0, discountPct: 0, finalPrice: 0 };
    return this.hasFreeShop() ? { ...p, finalPrice: 0 } : p;
  }

  getClothPricing(id: ClothId): ShopItemPricing {
    const p = this.shopCatalog.cloths?.[id] ?? { basePrice: 0, discountPct: 0, finalPrice: 0 };
    return this.hasFreeShop() ? { ...p, finalPrice: 0 } : p;
  }

  applyShopCatalog(raw: unknown, emitChange = true) {
    if (!raw || typeof raw !== 'object') return;
    this.shopCatalog = normalizeShopCatalog(raw);
    writeStorage(SHOP_CATALOG_CACHE_KEY, JSON.stringify(this.shopCatalog));
    if (emitChange) this.emit();
  }

  private expiryTimer?: ReturnType<typeof setTimeout>;
  private scheduleExpiry() {
    clearTimeout(this.expiryTimer);
    const u=this.user;
    const now=Date.now();
    let next=Infinity;
    let changed=false;
    for(const [key,end] of Object.entries(u.itemExpiries ?? {})){
      if(end>now){next=Math.min(next,end); continue;}
      const [kind,id]=key.split(':');
      if(kind==='cue'){
        u.unlockedCues=u.unlockedCues.filter(v=>v!==id);
        if(u.selectedCue===id)u.selectedCue='classic';
      }else if(kind==='champion'){
        u.unlockedChampions=u.unlockedChampions.filter(v=>v!==id);
        if(u.selectedChampion===id)u.selectedChampion='redflame';
      }else if(kind==='cloth'){
        u.unlockedCloths=u.unlockedCloths.filter(v=>v!==id);
        if(u.selectedCloth===id)u.selectedCloth='navy';
      }
      delete u.itemExpiries![key];
      changed=true;
    }
    if(changed){
      writeStorage(CHAMP_KEY,u.selectedChampion);
      writeStorage(CUE_KEY,u.selectedCue);
      writeStorage(CLOTH_KEY,u.selectedCloth);
      writeStorage(PROFILE_CACHE_KEY,JSON.stringify(u));
    }
    if(Number.isFinite(next))this.expiryTimer=setTimeout(()=>{
      this.scheduleExpiry();
      this.emit();
    },Math.min(2147483647,next-now+1));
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
      (this.user.role === 'admin' || (this.user.isAdmin === true && isStrictAdminUser(this.user.username)))
    );
  }

  isCoAdmin(): boolean {
    return (
      this.sessionChecked &&
      this.isAuthenticated() &&
      !this.isAdmin() &&
      (this.user.role === 'coadmin' || this.user.isCoAdmin === true)
    );
  }

  hasCoAdminPerm(perm: string): boolean {
    if (this.isAdmin()) return true;
    if (!this.isCoAdmin()) return false;
    return this.user.coAdminPerms?.[perm] === true;
  }

  canOpenAdminPanel(): boolean {
    if (this.isAdmin()) return true;
    if (!this.isCoAdmin()) return false;
    return (
      this.hasCoAdminPerm('view_overview') ||
      this.hasCoAdminPerm('view_users') ||
      this.hasCoAdminPerm('view_rooms_halls') ||
      this.hasCoAdminPerm('grant_verified') ||
      this.hasCoAdminPerm('view_audit_logs')
    );
  }

  hasFreeShop(): boolean {
    return this.hasCoAdminPerm('free_shop');
  }

  isVerified(): boolean {
    return this.user.isVerified === true;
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
    this.cachedWsTicket = '';
    this.cachedWsTicketAt = 0;
    this.inflightWsTicket = null;
    this.mailboxCache = null;
    this.inflightMailbox = null;
    writeStorage(SESSION_TOKEN_KEY, '');
    writeStorage(PROFILE_CACHE_KEY, '');
    const now = Date.now();
    this.user = {
      id: '',
      username: '',
      email: '',
      displayName: (readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
      avatarUrl: '',
      selectedChampion: validChampion(readStorage(CHAMP_KEY), 'redflame'),
      selectedCue: validCue(readStorage(CUE_KEY), 'classic'),
      selectedCloth: DEFAULT_CLOTH_ID,
      authProvider: 'guest',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      coins: 100,
      rankPoints: 0,
      rankWins: 0,
      rankLosses: 0,
      unlockedChampions: [...FREE_CHAMPIONS],
      unlockedCues: [...FREE_CUES],
      unlockedCloths: [...FREE_CLOTHS],
      createdAt: now,
      updatedAt: now,
    };
  }

  private applyServerResponse(data: SessionResponse) {
    if (data.shopCatalog && typeof data.shopCatalog === 'object') {
      this.applyShopCatalog(data.shopCatalog, false);
    }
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
    if (typeof data.wsTicket === 'string' && data.wsTicket) {
      this.cachedWsTicket = data.wsTicket;
      this.cachedWsTicketAt = Date.now();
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
      const selCue = validCue(u.selectedCue, this.user.selectedCue || 'classic');
      const selCloth = validCloth(u.selectedCloth, this.user.selectedCloth || DEFAULT_CLOTH_ID);
      this.user = {
        id: u.id,
        username: String(u.username || ''),
        email: String(u.email || ''),
        displayName: String(u.displayName || 'Cơ thủ').slice(0, 22),
        bio: String(u.bio || '').slice(0, 60),
        avatarUrl: String(u.avatarUrl || ''),
        selectedChampion: selChamp,
        selectedCue: selCue,
        selectedCloth: selCloth,
        authProvider: provider,
        matchesPlayed: Number(u.matchesPlayed) || 0,
        wins: Number(u.wins) || 0,
        highRun: Number(u.highRun) || 0,
        coins: Number.isFinite(Number(u.coins)) ? Math.max(0, Math.floor(Number(u.coins))) : 100,
        rankPoints: Math.max(0, Math.floor(Number(u.rankPoints) || 0)),
        peakRankPoints: Math.max(
          Math.max(0, Math.floor(Number(u.rankPoints) || 0)),
          Math.max(0, Math.floor(Number(u.peakRankPoints) || 0))
        ),
        rankWins: Math.max(0, Math.floor(Number(u.rankWins) || 0)),
        rankLosses: Math.max(0, Math.floor(Number(u.rankLosses) || 0)),
        modeStats: u.modeStats,
        recentMatches: Array.isArray(u.recentMatches) ? u.recentMatches.slice(0, 10) : [],
        itemExpiries: u.itemExpiries ?? {},
        unlockedChampions: sanitizeUnlockedList(u.unlockedChampions, selChamp),
        unlockedCues: sanitizeUnlockedCueList(
          u.unlockedCues,
          selCue,
          Math.max(0, Math.floor(Number(u.rankPoints) || 0))
        ),
        unlockedCloths: sanitizeUnlockedClothList(u.unlockedCloths, selCloth),
        discordRewardClaimed: Boolean(u.discordRewardClaimed),
        referralRewardClaimed: Boolean(u.referralRewardClaimed),
        referralCount: Math.max(0, Math.floor(Number(u.referralCount) || 0)),
        role: u.role === 'admin' || (u.isAdmin === true && isStrictAdminUser(u.username))
          ? 'admin'
          : u.role === 'coadmin' || u.isCoAdmin === true
          ? 'coadmin'
          : 'player',
        isAdmin: u.role === 'admin' || (u.isAdmin === true && isStrictAdminUser(u.username)),
        isCoAdmin: u.role === 'coadmin' || (u.isCoAdmin === true && !u.isAdmin),
        coAdminPerms: u.coAdminPerms && typeof u.coAdminPerms === 'object' ? { ...u.coAdminPerms } : {},
        isVerified: Boolean(u.isVerified),
        isBanned: Boolean(u.isBanned),
        banReason: String(u.banReason || ''),
        lastSeenAt: Number(u.lastSeenAt) || Number(u.updatedAt) || Date.now(),
        createdAt: Number(u.createdAt) || Date.now(),
        updatedAt: Number(u.updatedAt) || Date.now(),
      };
      this.scheduleExpiry();
      this.authenticated = provider === 'local' || provider === 'google';
      this.serverOnline = true;
      writeStorage(NICK_KEY, this.user.displayName);
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
      writeStorage(CUE_KEY, this.user.selectedCue);
      writeStorage(CLOTH_KEY, this.user.selectedCloth);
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
    if (!this.isAuthenticated()) {
      this.cachedWsTicket = '';
      this.cachedWsTicketAt = 0;
      return '';
    }
    if (this.cachedWsTicket && Date.now() - this.cachedWsTicketAt < 75_000) {
      return this.cachedWsTicket;
    }
    if (this.inflightWsTicket) {
      return this.inflightWsTicket;
    }
    const job = (async () => {
      try {
        const res = await fetch(buildApiUrl('/api/auth/ws-ticket'), {
          method: 'GET',
          headers: this.getAuthHeaders(),
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok) return '';
        const data = (await res.json().catch(() => ({}))) as { authenticated?: boolean; wsTicket?: string };
        if (data.authenticated && typeof data.wsTicket === 'string' && data.wsTicket) {
          this.cachedWsTicket = data.wsTicket;
          this.cachedWsTicketAt = Date.now();
          return data.wsTicket;
        }
        return '';
      } catch {
        return '';
      }
    })();
    this.inflightWsTicket = job;
    return job.finally(() => {
      if (this.inflightWsTicket === job) {
        this.inflightWsTicket = null;
      }
    });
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
      let pendingRef = '';
      try {
        pendingRef = (sessionStorage.getItem(PENDING_REF_KEY) || '').trim().toLowerCase();
      } catch {
        pendingRef = '';
      }

      const res = await fetch(buildApiUrl('/api/auth/register'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          username: params.username.trim().toLowerCase(),
          displayName: params.displayName.trim(),
          password: params.password,
          selectedChampion: params.selectedChampion || this.user.selectedChampion || 'redflame',
          challengeToken: chData.challengeToken,
          challengeNonce,
          ...(pendingRef ? { referredBy: pendingRef } : {}),
          ...(params.turnstileToken ? { turnstileToken: params.turnstileToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể tạo tài khoản.' };
      }
      try {
        sessionStorage.removeItem(PENDING_REF_KEY);
      } catch {
        // ignore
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
    bio?: string;
    selectedChampion?: ChampionId;
    selectedCue?: CueId;
    selectedCloth?: ClothId;
  }): Promise<{ ok: boolean; user: UserProfile; synced: boolean }> {
    const prev = this.user;
    if (patch.displayName !== undefined) {
      const cleanName = patch.displayName.replace(/[\r\n\t<>&"]/g, '').trim() || 'Cơ thủ';
      this.user = { ...this.user, displayName: cleanName.slice(0, 22), updatedAt: Date.now() };
      writeStorage(NICK_KEY, this.user.displayName);
    }
    if (patch.bio !== undefined) {
      const cleanBio = patch.bio
        .replace(/[\r\n\t<>]/g, ' ')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\b(?:www\.|discord\.gg\/)\S+/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim()
        .slice(0, 60);
      this.user = { ...this.user, bio: cleanBio, updatedAt: Date.now() };
    }
    if (patch.selectedChampion !== undefined) {
      const cleanChamp = validChampion(patch.selectedChampion, this.user.selectedChampion);
      this.user = { ...this.user, selectedChampion: cleanChamp, updatedAt: Date.now() };
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
    }
    if (patch.selectedCue !== undefined) {
      const cleanCue = normalizeCueId(patch.selectedCue);
      this.user = { ...this.user, selectedCue: cleanCue, updatedAt: Date.now() };
      writeStorage(CUE_KEY, this.user.selectedCue);
    }
    if (patch.selectedCloth !== undefined) {
      const cleanCloth = normalizeClothId(patch.selectedCloth);
      this.user = { ...this.user, selectedCloth: cleanCloth, updatedAt: Date.now() };
      writeStorage(CLOTH_KEY, this.user.selectedCloth);
    }
    const changed =
      prev.displayName !== this.user.displayName ||
      (prev.bio ?? '') !== (this.user.bio ?? '') ||
      prev.selectedChampion !== this.user.selectedChampion ||
      prev.selectedCue !== this.user.selectedCue ||
      prev.selectedCloth !== this.user.selectedCloth;
    if (!changed) {
      return { ok: true, user: this.user, synced: true };
    }
    if (this.user.id) {
      this.publicProfileCache.delete(this.user.id);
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
          bio: this.user.bio ?? '',
          selectedChampion: this.user.selectedChampion,
          selectedCue: this.user.selectedCue,
          selectedCloth: this.user.selectedCloth,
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

  hasUnlockedCue(id: CueId): boolean {
    if (FREE_CUES.includes(id)) return true;
    const rankReq = getCueRankRequirement(id);
    if (rankReq && this.user.rankPoints >= rankReq.minRankPoints) return true;
    return this.user.unlockedCues.includes(id);
  }

  hasUnlockedCloth(id: ClothId): boolean {
    if (FREE_CLOTHS.includes(id)) return true;
    return this.user.unlockedCloths.includes(id);
  }

  async unlockCloth(
    clothId: ClothId,
    equip = true
  ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để mở khóa nỉ bàn.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/shop/unlock'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ clothId, equip }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể mở khóa nỉ bàn.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ cửa hàng.' };
    }
  }

  async unlockCue(
    cueId: CueId,
    equip = true
  ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để mở khóa cơ bida.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/shop/unlock'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ cueId, equip }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể mở khóa cơ bida.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ cửa hàng.' };
    }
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

  hasClaimedDiscordReward(): boolean {
    return Boolean(this.user.discordRewardClaimed);
  }

  hasClaimedReferralReward(): boolean {
    return Boolean(this.user.referralRewardClaimed);
  }

  getReferralUrl(): string {
    const origin =
      typeof window !== 'undefined' && /^https?:/.test(window.location.origin)
        ? window.location.origin
        : 'https://gitro.gitrohub.workers.dev';
    if (this.user.username) {
      return `${origin}/?ref=${encodeURIComponent(this.user.username)}`;
    }
    return origin;
  }

  async claimDiscordReward(): Promise<{
    ok: boolean;
    alreadyClaimed?: boolean;
    coinsAdded?: number;
    error?: string;
    user?: UserProfile;
  }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập tài khoản để nhận thưởng Discord.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/profile/discord-reward'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể xác nhận thưởng Discord.' };
      }
      this.applyServerResponse(data);
      return {
        ok: true,
        alreadyClaimed: Boolean(data.alreadyClaimed),
        coinsAdded: Number(data.coinsAdded) || 0,
        user: this.user,
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ để nhận thưởng.' };
    }
  }

  async fetchMailbox(force = false): Promise<{
    ok: boolean;
    unreadCount?: number;
    items?: MailItemDTO[];
    error?: string;
  }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để xem hộp thư.' };
    }
    const now = Date.now();
    if (!force && this.mailboxCache && this.mailboxCache.expiresAt > now) {
      return {
        ok: true,
        unreadCount: this.mailboxCache.unreadCount,
        items: this.mailboxCache.items,
      };
    }
    if (this.inflightMailbox) {
      return this.inflightMailbox;
    }
    const job = (async () => {
      try {
        const res = await fetch(buildApiUrl('/api/mail'), {
          method: 'GET',
          headers: this.authHeaders(),
          credentials: 'include',
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          unreadCount?: number;
          items?: MailItemDTO[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'Không tải được hộp thư.' };
        }
        const unreadCount = Number(data.unreadCount) || 0;
        const items = Array.isArray(data.items) ? data.items : [];
        this.mailboxCache = { unreadCount, items, expiresAt: Date.now() + 30_000 };
        return { ok: true, unreadCount, items };
      } catch {
        return { ok: false, error: 'Không kết nối được máy chủ hộp thư.' };
      }
    })();
    this.inflightMailbox = job;
    try {
      return await job;
    } finally {
      if (this.inflightMailbox === job) {
        this.inflightMailbox = null;
      }
    }
  }

  async mailAction(
    action: 'read' | 'claim' | 'claim_all' | 'delete' | 'clear_read',
    mailId?: string
  ): Promise<{
    ok: boolean;
    coinsAdded?: number;
    unlockedItems?: string[];
    error?: string;
  }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Chưa đăng nhập.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/mail/action'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ action, mailId }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse & {
        unlockedItems?: string[];
      };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Không thể xử lý thư.' };
      }
      this.mailboxCache = null;
      if (data.user) this.applyServerResponse(data);
      return {
        ok: true,
        coinsAdded: Number(data.coinsAdded) || 0,
        unlockedItems: Array.isArray(data.unlockedItems) ? data.unlockedItems : [],
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ.' };
    }
  }

  async redeemGiftcode(code: string): Promise<{
    ok: boolean;
    code?: string;
    coinsAdded?: number;
    itemUnlocked?: string;
    error?: string;
  }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập tài khoản để nhập Giftcode.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/giftcode/redeem'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ code }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse & {
        code?: string;
        itemUnlocked?: string;
      };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Mã Giftcode không hợp lệ.' };
      }
      if (data.user) this.applyServerResponse(data);
      return {
        ok: true,
        code: data.code || code.trim().toUpperCase(),
        coinsAdded: Number(data.coinsAdded) || 0,
        itemUnlocked: data.itemUnlocked || '',
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ.' };
    }
  }

  async adminSendMail(payload: {
    target: string;
    title: string;
    body: string;
    coins: number;
    rewardItems?: string[];
    rewardDays?: number;
    rewardType?: string;
    rewardItemId?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/mail/send'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      return res.ok && data.ok ? { ok: true } : { ok: false, error: data.error || 'Gửi thư thất bại.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminFetchSentMails(): Promise<{ ok: boolean; items?: AdminSentMailDTO[]; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/mail/list'), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        items?: AdminSentMailDTO[];
        error?: string;
      };
      return res.ok && data.ok
        ? { ok: true, items: Array.isArray(data.items) ? data.items : [] }
        : { ok: false, error: data.error || 'Không tải được danh sách thư đã gửi.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminRevokeMail(mailId: string): Promise<{ ok: boolean; claimedCount?: number; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/mail/revoke'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ mailId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        claimedCount?: number;
        error?: string;
      };
      return res.ok && data.ok
        ? { ok: true, claimedCount: Number(data.claimedCount) || 0 }
        : { ok: false, error: data.error || 'Thu hồi thư thất bại.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminFetchGiftcodes(): Promise<{ ok: boolean; items?: GiftcodeItemDTO[]; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/giftcodes'), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        items?: GiftcodeItemDTO[];
        error?: string;
      };
      return res.ok && data.ok
        ? { ok: true, items: Array.isArray(data.items) ? data.items : [] }
        : { ok: false, error: data.error || 'Không tải được danh sách Giftcode.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminCreateGiftcode(payload: {
    code: string;
    coins: number;
    rewardItems?: string[];
    rewardDays?: number;
    rewardType?: string;
    rewardItemId?: string;
    maxUses?: number;
    expiresInDays?: number;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/giftcodes/create'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      return res.ok && data.ok ? { ok: true } : { ok: false, error: data.error || 'Tạo Giftcode thất bại.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminToggleGiftcode(code: string, isActive: boolean): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/giftcodes/toggle'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ code, isActive }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      return res.ok && data.ok ? { ok: true } : { ok: false, error: data.error || 'Cập nhật thất bại.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  async adminDeleteGiftcode(code: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/giftcodes/delete'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ code }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      return res.ok && data.ok ? { ok: true } : { ok: false, error: data.error || 'Xóa thất bại.' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ.' };
    }
  }

  invalidateSocialAndLeaderboardCaches(specificUid?: string) {
    this.friendsOverviewCache = null;
    this.playerSearchCache.clear();
    if (specificUid) {
      this.publicProfileCache.delete(specificUid);
    } else {
      this.publicProfileCache.clear();
    }
  }

  async fetchPublicProfile(
    idOrHandle: string,
    force = false
  ): Promise<{ ok: boolean; profile?: PublicPlayerProfile; error?: string }> {
    const key = idOrHandle.trim();
    if (!key) return { ok: false, error: 'Định danh người chơi trống.' };
    const now = Date.now();
    if (!force) {
      const hit = this.publicProfileCache.get(key);
      if (hit && hit.expiresAt > now) {
        return { ok: true, profile: hit.data };
      }
      const pending = this.inflightPublicProfiles.get(key);
      if (pending) return pending;
    }
    const job = (async () => {
      try {
        const res = await fetch(buildApiUrl(`/api/users/${encodeURIComponent(key)}`), {
          method: 'GET',
          headers: this.authHeaders(),
          credentials: 'include',
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          profile?: PublicPlayerProfile;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.profile) {
          return { ok: false, error: data.error || 'Không tìm thấy hồ sơ cơ thủ này.' };
        }
        if (this.publicProfileCache.size >= 40) {
          const firstKey = this.publicProfileCache.keys().next().value;
          if (firstKey) this.publicProfileCache.delete(firstKey);
        }
        const exp = Date.now() + 25_000;
        this.publicProfileCache.set(key, { data: data.profile, expiresAt: exp });
        this.publicProfileCache.set(data.profile.id, { data: data.profile, expiresAt: exp });
        return { ok: true, profile: data.profile };
      } catch {
        return { ok: false, error: 'Không kết nối được máy chủ hồ sơ.' };
      }
    })();
    this.inflightPublicProfiles.set(key, job);
    return job.finally(() => {
      if (this.inflightPublicProfiles.get(key) === job) {
        this.inflightPublicProfiles.delete(key);
      }
    });
  }

  async fetchFriendsOverview(
    force = false
  ): Promise<{ ok: boolean; data?: FriendsOverviewData; error?: string }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để dùng tính năng Bạn bè.' };
    }
    const now = Date.now();
    if (!force && this.friendsOverviewCache && this.friendsOverviewCache.expiresAt > now) {
      return { ok: true, data: this.friendsOverviewCache.data };
    }
    if (!force && this.inflightFriendsOverview) {
      return this.inflightFriendsOverview;
    }
    const job = (async () => {
      try {
        const res = await fetch(buildApiUrl('/api/friends'), {
          method: 'GET',
          headers: this.authHeaders(),
          credentials: 'include',
        });
        const json = (await res.json().catch(() => ({}))) as Partial<FriendsOverviewData> & {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          return { ok: false, error: json.error || 'Không tải được danh sách bạn bè.' };
        }
        const payload: FriendsOverviewData = {
          friends: Array.isArray(json.friends) ? json.friends : [],
          incoming: Array.isArray(json.incoming) ? json.incoming : [],
          outgoing: Array.isArray(json.outgoing) ? json.outgoing : [],
          recentOpponents: Array.isArray(json.recentOpponents) ? json.recentOpponents : [],
        };
        this.friendsOverviewCache = { data: payload, expiresAt: Date.now() + 20_000 };
        return { ok: true, data: payload };
      } catch {
        return { ok: false, error: 'Không kết nối được máy chủ bạn bè.' };
      }
    })();
    this.inflightFriendsOverview = job;
    return job.finally(() => {
      if (this.inflightFriendsOverview === job) {
        this.inflightFriendsOverview = null;
      }
    });
  }

  async searchPlayers(
    query: string,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; results: FriendCardItem[]; error?: string }> {
    const clean = (query.startsWith('@') ? query.slice(1) : query).trim().toLowerCase();
    if (clean.length < 2) return { ok: true, results: [] };
    const hit = this.playerSearchCache.get(clean);
    if (hit && hit.expiresAt > Date.now()) {
      return { ok: true, results: hit.results };
    }
    try {
      const res = await fetch(buildApiUrl(`/api/friends/search?q=${encodeURIComponent(clean)}`), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        results?: FriendCardItem[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, results: [], error: json.error || 'Không thể tìm kiếm.' };
      }
      const list = Array.isArray(json.results) ? json.results : [];
      if (this.playerSearchCache.size >= 24) this.playerSearchCache.clear();
      this.playerSearchCache.set(clean, { results: list, expiresAt: Date.now() + 20_000 });
      return { ok: true, results: list };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: true, results: [] };
      }
      return { ok: false, results: [], error: 'Mất kết nối máy chủ.' };
    }
  }

  async friendAction(
    targetUid: string,
    action: 'request' | 'accept' | 'remove' | 'block' | 'unblock'
  ): Promise<{ ok: boolean; relation?: FriendRelation; pendingCount?: number; error?: string }> {
    if (!this.isAuthenticated()) {
      return { ok: false, error: 'Vui lòng đăng nhập để kết bạn.' };
    }
    try {
      const res = await fetch(buildApiUrl('/api/friends/action'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ targetUid, action }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        relation?: FriendRelation;
        pendingCount?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể thực hiện thao tác.' };
      }
      this.invalidateSocialAndLeaderboardCaches(targetUid);
      return {
        ok: true,
        relation: json.relation,
        pendingCount: typeof json.pendingCount === 'number' ? json.pendingCount : undefined,
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ.' };
    }
  }

  async fetchLeaderboard(force = false): Promise<{
    ok: boolean;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry | null;
    rankEntries: LeaderboardEntry[];
    rankMe: LeaderboardEntry | null;
    winsEntries: LeaderboardEntry[];
    winsMe: LeaderboardEntry | null;
    highRunEntries: LeaderboardEntry[];
    highRunMe: LeaderboardEntry | null;
    error?: string;
  }> {
    const now = Date.now();
    if (!force && this.leaderboardMemCache && this.leaderboardMemCache.expiresAt > now) {
      return this.leaderboardMemCache.data;
    }
    if (!force && this.inflightLeaderboard) {
      return this.inflightLeaderboard;
    }
    const job = (async () => {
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
          highRunEntries?: LeaderboardEntry[];
          highRunMe?: LeaderboardEntry | null;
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
            highRunEntries: [],
            highRunMe: null,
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
        const highRunEntries = Array.isArray(data.highRunEntries) ? data.highRunEntries : [];
        const highRunMe = data.highRunMe ?? null;
        const okPayload = {
          ok: true,
          entries: rankEntries,
          me: rankMe,
          rankEntries,
          rankMe,
          winsEntries,
          winsMe,
          highRunEntries,
          highRunMe,
        };
        this.leaderboardMemCache = { data: okPayload, expiresAt: Date.now() + 25_000 };
        return okPayload;
      } catch {
        return {
          ok: false,
          entries: [],
          me: null,
          rankEntries: [],
          rankMe: null,
          winsEntries: [],
          winsMe: null,
          highRunEntries: [],
          highRunMe: null,
          error: 'Mất kết nối máy chủ.',
        };
      }
    })();
    this.inflightLeaderboard = job;
    return job.finally(() => {
      if (this.inflightLeaderboard === job) {
        this.inflightLeaderboard = null;
      }
    });
  }

  applyRankedSettlement(entry: RankSettleEntry): MatchRewardSummary {
    const oldRp = Math.max(0, Math.floor(Number(entry.oldRankPoints) || this.user.rankPoints || 0));
    const newRp = Math.max(0, Math.floor(Number(entry.newRankPoints) || 0));
    const oldTier = getRankTier(oldRp);
    const newTier = getRankTier(newRp);
    if (this.user.id === entry.userId || !this.user.id) {
      this.leaderboardMemCache = null;
      this.invalidateSocialAndLeaderboardCaches();
      this.user = {
        ...this.user,
        coins: Math.max(0, Math.floor(Number(entry.coins) || this.user.coins)),
        rankPoints: newRp,
        peakRankPoints: Math.max(this.user.peakRankPoints ?? 0, oldRp, newRp),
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
      this.leaderboardMemCache = null;
      this.invalidateSocialAndLeaderboardCaches();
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
      pairCapped: Boolean(entry.pairCapped),
    };
  }

  async recordMatchResult(params: {
    matchKey: string;
    matchMode: MatchMode;
    gameMode: GameMode;
    won: boolean;
    highRun: number;
    isRanked?: boolean;
    oppName?: string;
    oppChampion?: ChampionId;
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
          ...(params.oppName ? { oppName: params.oppName } : {}),
          ...(params.oppChampion ? { oppChampion: params.oppChampion } : {}),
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
      const catalog = json.shopCatalog ? normalizeShopCatalog(json.shopCatalog) : this.shopCatalog;
      if (json.shopCatalog) {
        this.applyShopCatalog(catalog, false);
      }
      return {
        ok: true,
        data: {
          summary: json.summary,
          users: json.users,
          rooms: Array.isArray(json.rooms) ? json.rooms : [],
          bannedNetworks: Array.isArray(json.bannedNetworks) ? json.bannedNetworks : [],
          auditLogs: Array.isArray(json.auditLogs) ? json.auditLogs : [],
          shopCatalog: catalog,
          hallPolicy: json.hallPolicy,
          discordWebhook:
            json.discordWebhook && typeof json.discordWebhook === 'object'
              ? {
                  configured: Boolean(json.discordWebhook.configured),
                  enabled: Boolean(json.discordWebhook.enabled),
                  hint: String(json.discordWebhook.hint || ''),
                }
              : undefined,
          serverTime: Number(json.serverTime) || Date.now(),
        },
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminSetDiscordWebhookEnabled(
    enabled: boolean
  ): Promise<{ ok: boolean; discordWebhook?: DiscordWebhookStatus; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/discord'), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ enabled }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        discordWebhook?: DiscordWebhookStatus;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.discordWebhook) {
        return { ok: false, error: json.error || 'Không thể cập nhật trạng thái Discord Webhook.' };
      }
      return {
        ok: true,
        discordWebhook: {
          configured: Boolean(json.discordWebhook.configured),
          enabled: Boolean(json.discordWebhook.enabled),
          hint: String(json.discordWebhook.hint || ''),
        },
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminUpdateShopCatalog(
    shopCatalog: ShopCatalogConfig
  ): Promise<{ ok: boolean; shopCatalog?: ShopCatalogConfig; error?: string }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/shop'), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ shopCatalog }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        shopCatalog?: unknown;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.shopCatalog) {
        return { ok: false, error: json.error || 'Không thể lưu bảng giá cửa hàng.' };
      }
      const next = normalizeShopCatalog(json.shopCatalog);
      this.applyShopCatalog(next, true);
      return { ok: true, shopCatalog: next };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminGetHalls(): Promise<{
    ok: boolean;
    policy?: HallAdminPolicy;
    halls?: HallAdminDetail[];
    error?: string;
  }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/halls'), {
        method: 'GET',
        headers: this.authHeaders(),
        credentials: 'include',
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        policy?: HallAdminPolicy;
        halls?: HallAdminDetail[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể tải trạng thái sảnh lớn.' };
      }
      return {
        ok: true,
        policy: json.policy,
        halls: Array.isArray(json.halls) ? json.halls : [],
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminUpdateHallPolicy(policy: HallAdminPolicy): Promise<{
    ok: boolean;
    policy?: HallAdminPolicy;
    halls?: HallAdminDetail[];
    error?: string;
  }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/halls'), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ policy }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        policy?: HallAdminPolicy;
        halls?: HallAdminDetail[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể lưu cấu hình sảnh lớn.' };
      }
      return {
        ok: true,
        policy: json.policy,
        halls: Array.isArray(json.halls) ? json.halls : [],
      };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminHallAction(payload: {
    action: 'broadcast_notice' | 'reset_table' | 'kick_visitor';
    hallId: HallId | 'all';
    tableIndex?: number;
    cid?: string;
    text?: string;
    reason?: string;
  }): Promise<{
    ok: boolean;
    delivered?: number;
    halls?: HallAdminDetail[];
    policy?: HallAdminPolicy;
    error?: string;
  }> {
    try {
      const res = await fetch(buildApiUrl('/api/admin/halls/action'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        delivered?: number;
        halls?: HallAdminDetail[];
        policy?: HallAdminPolicy;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể thực thi thao tác trên sảnh.' };
      }
      return {
        ok: true,
        delivered: Number(json.delivered) || 0,
        policy: json.policy,
        halls: Array.isArray(json.halls) ? json.halls : [],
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

  async adminSetUserVerified(
    userId: string,
    verified: boolean
  ): Promise<{ ok: boolean; user?: UserProfile; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/users/${encodeURIComponent(userId)}/verify`), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({ verified }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; user?: UserProfile; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể cập nhật tích xác minh.' };
      }
      return { ok: true, user: json.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ quản trị.' };
    }
  }

  async adminSetUserRole(
    userId: string,
    payload: { role: 'coadmin' | 'player'; perms?: Record<string, boolean>; kick?: boolean }
  ): Promise<{ ok: boolean; user?: UserProfile; error?: string }> {
    try {
      const res = await fetch(buildApiUrl(`/api/admin/users/${encodeURIComponent(userId)}/role`), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; user?: UserProfile; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Không thể cập nhật quyền đồng quản trị.' };
      }
      return { ok: true, user: json.user };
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
