import { encodeReward, permanent, inventory, grantItems } from '../server/rewards.mjs';
import { getDiscordWebhookStatus } from '../server/discordInvite.mjs';
import {
  createDefaultHallPolicy,
  normalizeHallPolicy,
} from '../server/hallProtocol.mjs';

export interface WorkerHallPerPolicyConfig {
  mode: 'auto' | 'open' | 'closed';
  maxPlayers: number;
  notice: string;
}

export interface WorkerHallAdminPolicy {
  autoScaleEnabled: boolean;
  unlockThresholdPct: number;
  maxPlayersPerHall: number;
  halls: Record<string, WorkerHallPerPolicyConfig>;
  updatedAt: number;
}
import {
  AI_DAILY_REWARD_CAP,
  AI_DAILY_STATS_CAP,
  AI_MAX_HIGHRUN_CLAIM,
  AI_MIN_MATCH_INTERVAL_MS,
  CHAMPION_PRICES,
  CLOTH_PRICES,
  COIN_REWARDS,
  CUE_PRICES,
  FREE_CHAMPIONS,
  FREE_CLOTHS,
  FREE_CUES,
  INITIAL_COINS,
  RANK_FEEDER_DAILY_CAP,
  RANK_FEEDER_MAX_AGE_MS,
  RANK_FEEDER_MAX_MATCHES,
  CASUAL_PAIR_MAX_REWARDS,
  RANK_PAIR_MAX_FULL_REWARDS,
  RANK_PAIR_WINDOW_MS,
  RANK_SAME_IP_MAX_REWARDS,
  MAX_FRIENDS_PER_USER,
  MAX_PENDING_FRIEND_REQUESTS,
  COADMIN_PERM_KEYS,
  COADMIN_SEED_USERNAMES,
  DEFAULT_COADMIN_PERMS,
  SOLE_ADMIN_USERNAME as SHARED_SOLE_ADMIN_USERNAME,
  appendModeStatOutcome,
  buildDefaultShopCatalog,
  calcRankDelta,
  canonicalFriendPair,
  getCueRankRequirement,
  hasCoAdminPerm,
  isAllowedHttpOrigin,
  isCoAdminAccount,
  isLoopbackIp,
  isReservedAdminDisplayName as sharedIsReservedAdminDisplayName,
  isStrictAdminAccount,
  isValidEmail,
  maskClientIpHint,
  normalizeClientIpKey,
  normalizeClientSubnetKey,
  normalizeCoAdminPerms,
  normalizeDisplayNameKey,
  normalizeModeStats,
  normalizeRole,
  normalizePairKey,
  normalizeRecentMatches,
  normalizeShopCatalog,
  prependRecentMatch,
  sanitizeBio,
  sanitizeCloth,
  sanitizeCoins,
  sanitizeCue,
  sanitizeDisplayName as sharedSanitizeDisplayName,
  sanitizeRankPoints,
} from '../server/rankRules.mjs';
import { buildSecurityHeaders } from '../server/securityHeaders.mjs';

export type ValidChampionId = 'redflame' | 'streetman' | 'stallion' | 'mandan' | 'nguuma' | 'mactuoc';
export type ValidClothId =
  | 'navy'
  | 'emerald'
  | 'slate'
  | 'burgundy'
  | 'camel'
  | 'charcoal'
  | 'royalpurple'
  | 'gitro_navy'
  | 'gitro_wine'
  | 'gitro_obsidian';
export type ValidCueId =
  | 'classic'
  | 'carbon'
  | 'pvc'
  | 'bamboo'
  | 'mop'
  | 'tube'
  | 'ruler'
  | 'katana'
  | 'phonglon'
  | 'pointer'
  | 'angler'
  | 'dongson'
  | 'recon'
  | 'flux'
  | 'silverbolt'
  | 'goldpearl'
  | 'platcrystal'
  | 'diamondice'
  | 'mastercrimson';

export interface ModeStatsDTO {
  pool: { matches: number; wins: number; highRun: number };
  carom: { matches: number; wins: number; highRun: number };
}

export interface RecentMatchDTO {
  mode: 'pool8' | 'pool9' | 'carom3c' | 'libre';
  isRanked: boolean;
  won: boolean;
  oppUid: string;
  oppName: string;
  oppChampion: ValidChampionId;
  highRun: number;
  rpDelta: number;
  coinsDelta: number;
  ts: number;
}

export type FriendRelationDTO =
  | 'self'
  | 'none'
  | 'outgoing_pending'
  | 'incoming_pending'
  | 'friends'
  | 'blocked'
  | 'blocked_by';

export interface PublicLiveStatusDTO {
  state: 'offline' | 'lobby' | 'in_room' | 'in_match';
  privateRoom?: boolean;
  room?: {
    code: string;
    name: string;
    gameMode: string;
    players: number;
    maxPlayers: number;
    status: 'waiting' | 'playing';
  };
}

export interface UserProfileDTO {
  id: string;
  username: string;
  email: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  selectedChampion: ValidChampionId;
  selectedCue: ValidCueId;
  selectedCloth: ValidClothId;
  authProvider: 'guest' | 'local' | 'google';
  matchesPlayed: number;
  wins: number;
  highRun: number;
  coins: number;
  rankPoints: number;
  peakRankPoints: number;
  rankWins: number;
  rankLosses: number;
  modeStats: ModeStatsDTO;
  recentMatches: RecentMatchDTO[];
  itemExpiries: Record<string,number>;
  unlockedChampions: ValidChampionId[];
  unlockedCues: ValidCueId[];
  unlockedCloths: ValidClothId[];
  discordRewardClaimed?: boolean;
  referralRewardClaimed?: boolean;
  referralCount?: number;
  role: 'admin' | 'coadmin' | 'player';
  isAdmin: boolean;
  isCoAdmin: boolean;
  coAdminPerms: Record<string, boolean>;
  isVerified: boolean;
  isBanned: boolean;
  banReason: string;
  lastSeenAt: number;
  lastActivity?: UserPresenceActivity | null;
  createdAt: number;
  updatedAt: number;
}

export interface UserPresenceActivity {
  kind: 'menu' | 'practice' | 'ai' | 'room_wait' | 'room_play' | 'ranked' | 'spectate' | 'hall_walk' | 'hall_play';
  detail?: string;
  lastAction?: string;
  roomCode?: string;
  hallId?: string;
  tableIndex?: number;
  gameMode?: string;
  since?: number;
}

export interface ActivityLogEntry {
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

export interface OnlineUserPresence {
  inMatch: boolean;
  tabs: number;
  connectedAt: number | null;
  activity?: UserPresenceActivity | null;
}

export interface OnlinePresenceSnapshot {
  byUid: Map<string, OnlineUserPresence>;
  anonymousOnline: number;
  totalOnline: number;
  totalInMatch: number;
}

interface UserRow extends Record<string, SqlStorageValue> {
  id: string;
  username: string | null;
  password_hash: string;
  google_sub: string | null;
  email: string;
  display_name: string;
  avatar_url: string;
  selected_champion: string;
  auth_provider: string;
  matches_played: number;
  wins: number;
  high_run: number;
  coins: number | null;
  rank_points: number | null;
  rank_wins: number | null;
  rank_losses: number | null;
  item_expiries: string;
  unlocked_champions: string | null;
  selected_cue: string | null;
  unlocked_cues: string | null;
  selected_cloth: string | null;
  unlocked_cloths: string | null;
  ai_reward_day: string | null;
  ai_reward_count: number | null;
  ai_last_match_at: number | null;
  recent_match_keys: string | null;
  is_banned: number | null;
  ban_reason: string | null;
  token_version: number | null;
  last_seen_at: number | null;
  last_net_tag: string | null;
  last_subnet_tag: string | null;
  last_ip_hint: string | null;
  last_ranked_at: number | null;
  discord_reward_claimed_at: number | null;
  referral_reward_claimed_at: number | null;
  referred_by: string | null;
  referral_count: number | null;
  bio: string | null;
  peak_rank_points: number | null;
  mode_stats: string | null;
  recent_matches: string | null;
  role: string | null;
  coadmin_perms: string | null;
  is_verified: number | null;
  display_name_norm: string | null;
  last_activity: string | null;
  created_at: number;
  updated_at: number;
}

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface GoogleTokenPayload {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp?: number;
  iat?: number;
}

const SESSION_COOKIE_NAME = 'bida3d_session';
const SESSION_TTL_SEC = 30 * 24 * 3600; // 30 days
const WS_TICKET_TTL_SEC = 120;
const PBKDF2_ITERATIONS = 100_000;
const VALID_CHAMPIONS: ReadonlySet<string> = new Set(['redflame', 'streetman', 'stallion', 'mandan', 'nguuma', 'mactuoc']);
const VALID_CUES: ReadonlySet<string> = new Set([
  'classic', 'carbon', 'pvc', 'bamboo', 'mop', 'tube', 'ruler', 'katana', 'phonglon', 'pointer', 'angler', 'dongson', 'recon', 'flux',
  'silverbolt', 'goldpearl', 'platcrystal', 'diamondice', 'mastercrimson',
]);
const VALID_CLOTHS: ReadonlySet<string> = new Set([
  'navy', 'emerald', 'slate', 'burgundy', 'camel', 'charcoal',
  'royalpurple', 'gitro_navy', 'gitro_wine', 'gitro_obsidian',
]);
const USERNAME_REGEX = /^[a-z0-9._-]{3,24}$/;
export const SOLE_ADMIN_USERNAME = SHARED_SOLE_ADMIN_USERNAME;

export function isReservedAdminDisplayName(raw: unknown): boolean {
  return sharedIsReservedAdminDisplayName(raw);
}

function isStrictAdminRow(row: Pick<UserRow, 'username' | 'auth_provider' | 'role'> | null | undefined): boolean {
  return isStrictAdminAccount(row);
}

function isCoAdminRow(row: Pick<UserRow, 'username' | 'auth_provider' | 'role'> | null | undefined): boolean {
  return isCoAdminAccount(row);
}

function hasPermRow(
  row: Pick<UserRow, 'username' | 'auth_provider' | 'role' | 'coadmin_perms'> | null | undefined,
  perm: string
): boolean {
  return hasCoAdminPerm(row, perm);
}

function rowRole(row: Pick<UserRow, 'username' | 'auth_provider' | 'role'> | null | undefined): 'admin' | 'coadmin' | 'player' {
  if (isStrictAdminRow(row)) return 'admin';
  if (isCoAdminRow(row)) return 'coadmin';
  return 'player';
}
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const AUTH_MAX_ATTEMPTS = 8;
const AUTH_WINDOW_MS = 60_000;
const AUTH_IP_MAX_ATTEMPTS = 25;
const AUTH_IP_WINDOW_MS = 5 * 60_000;
const REGISTER_MAX_PER_IP = 3;
const REGISTER_MAX_PER_IP_24H = 5;
const REGISTER_MAX_PER_SUBNET_1H = 8;
const REGISTER_ATTEMPTS_PER_IP = 20;
const REGISTER_WINDOW_MS = 15 * 60_000;

let cachedGoogleJwks: { keys: GoogleJwk[]; expiresAt: number } | null = null;

const VALID_LAST_ACTIVITY_KINDS = new Set([
  'menu', 'practice', 'ai', 'room_wait', 'room_play', 'ranked', 'spectate', 'hall_walk', 'hall_play',
]);

function parseLastActivityJson(raw: string | null | undefined): UserPresenceActivity | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const kind = String(obj.kind || '').trim();
    if (!VALID_LAST_ACTIVITY_KINDS.has(kind)) return null;
    const out: UserPresenceActivity = {
      kind: kind as UserPresenceActivity['kind'],
      since: Number.isFinite(Number(obj.since)) ? Math.floor(Number(obj.since)) : 0,
    };
    if (typeof obj.detail === 'string' && obj.detail) out.detail = obj.detail.slice(0, 64);
    if (typeof obj.lastAction === 'string' && obj.lastAction) out.lastAction = obj.lastAction.slice(0, 64);
    if (typeof obj.roomCode === 'string' && obj.roomCode) out.roomCode = obj.roomCode.slice(0, 10).toUpperCase();
    if (typeof obj.hallId === 'string' && obj.hallId) out.hallId = obj.hallId.slice(0, 20).toLowerCase();
    if (typeof obj.gameMode === 'string' && obj.gameMode) out.gameMode = obj.gameMode.slice(0, 16).toLowerCase();
    if (obj.tableIndex !== undefined && obj.tableIndex !== null && Number.isInteger(Number(obj.tableIndex))) {
      out.tableIndex = Math.max(0, Math.min(9, Math.trunc(Number(obj.tableIndex))));
    }
    return out;
  } catch {
    return null;
  }
}

function sanitizeDisplayName(raw: unknown, fallback = 'Cơ thủ'): string {
  return sharedSanitizeDisplayName(raw, fallback);
}

function normalizeUsername(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function sanitizeChampion(raw: unknown, fallback: ValidChampionId = 'redflame'): ValidChampionId {
  const mapped = String(raw ?? '').trim().toLowerCase();
  const s = mapped === 'banhkha' ? 'streetman' : mapped;
  return VALID_CHAMPIONS.has(s) ? (s as ValidChampionId) : fallback;
}

function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Uint8Array {
  const norm = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPasswordPBKDF2(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPasswordPBKDF2(password: string, stored: string): Promise<boolean> {
  if (!stored || !stored.startsWith('pbkdf2$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) return false;
  const salt = hexToBytes(parts[2]);
  const expectedHex = parts[3];

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(bits));
  return timingSafeEqualStr(actualHex, expectedHex);
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return base64UrlEncode(new Uint8Array(sig));
}

export async function issueSessionToken(
  userId: string,
  secret: string,
  tokenVersion = 1
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const tv = Math.max(1, Math.trunc(Number(tokenVersion) || 1));
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ uid: userId, exp, tv })));
  const sig = await hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

export async function issueWsTicket(
  userId: string,
  secret: string,
  tokenVersion = 1
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + WS_TICKET_TTL_SEC;
  const tv = Math.max(1, Math.trunc(Number(tokenVersion) || 1));
  const payload = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ uid: userId, exp, tv, purpose: 'ws' }))
  );
  const sig = await hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  opts?: { allowWsTicket?: boolean }
): Promise<{ uid: string; exp: number; tv: number } | null> {
  if (!token || !secret) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const expectedSig = await hmacSign(secret, payloadB64);
  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const json = new TextDecoder().decode(base64UrlDecode(payloadB64));
    const parsed = JSON.parse(json) as { uid?: unknown; exp?: unknown; tv?: unknown; purpose?: unknown };
    if (typeof parsed.uid !== 'string' || !parsed.uid) return null;
    if (parsed.purpose === 'ws' && !opts?.allowWsTicket) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    const tv = typeof parsed.tv === 'number' && Number.isFinite(parsed.tv) ? Math.trunc(parsed.tv) : 1;
    return { uid: parsed.uid, exp: parsed.exp, tv };
  } catch {
    return null;
  }
}

export function extractRequestSessionToken(request: Request): string {
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieHeader = request.headers.get('Cookie') || '';
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return '';
}

function buildSessionSetCookie(token: string, isSecure: boolean): string {
  const maxAge = token ? SESSION_TTL_SEC : 0;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleJwks && cachedGoogleJwks.expiresAt > now) {
    return cachedGoogleJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Không tải được khóa xác thực Google (${res.status}).`);
  }
  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedGoogleJwks = {
    keys,
    expiresAt: now + 55 * 60_000,
  };
  return keys;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string
): Promise<{
  sub: string;
  email: string;
  name: string;
  picture: string;
}> {
  if (!expectedClientId) {
    throw new Error('Máy chủ chưa cấu hình GOOGLE_CLIENT_ID.');
  }
  const segments = idToken.trim().split('.');
  if (segments.length !== 3) {
    throw new Error('Token Google không đúng định dạng JWT.');
  }
  const [headerB64, payloadB64, sigB64] = segments;

  let header: { alg?: string; kid?: string };
  let payload: GoogleTokenPayload;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
  } catch {
    throw new Error('Không thể giải mã nội dung token Google.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Thuật toán ký token Google không hợp lệ.');
  }

  const validIss =
    payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
  if (!validIss) {
    throw new Error('Nguồn phát hành token không hợp lệ.');
  }

  const audMatch = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedClientId)
    : payload.aud === expectedClientId;
  if (!audMatch) {
    throw new Error('Client ID của token không khớp với máy chủ.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < nowSec - 30) {
    throw new Error('Phiên đăng nhập Google đã hết hạn. Hãy thử lại.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    throw new Error('Thiếu định danh tài khoản Google.');
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Không tìm thấy khóa công khai Google tương ứng.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlDecode(sigB64);
  const validSig = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature,
    signedInput
  );
  if (!validSig) {
    throw new Error('Chữ ký xác thực Google không hợp lệ.');
  }

  return {
    sub: payload.sub.trim(),
    email: String(payload.email ?? '').trim().toLowerCase().slice(0, 120),
    name: sanitizeDisplayName(payload.name, 'Cơ thủ'),
    picture: String(payload.picture ?? '').trim().slice(0, 400),
  };
}

function rowToDTO(row: UserRow): UserProfileDTO {
  const provider =
    row.auth_provider === 'google'
      ? 'google'
      : row.auth_provider === 'local'
      ? 'local'
      : 'guest';
  const {selectedChampion,selectedCue,selectedCloth,unlockedChampions:unlocked,unlockedCues,unlockedCloths,itemExpiries}=inventory(row);
  const rp = sanitizeRankPoints(row.rank_points);
  const peakRp = Math.max(rp, sanitizeRankPoints(row.peak_rank_points));
  const modeStats = normalizeModeStats(row.mode_stats) as ModeStatsDTO;
  const recentMatches = normalizeRecentMatches(row.recent_matches) as RecentMatchDTO[];
  return {
    id: row.id,
    username: row.username || '',
    email: row.email || '',
    displayName: row.display_name || 'Cơ thủ',
    bio: sanitizeBio(row.bio || ''),
    avatarUrl: row.avatar_url || '',
    selectedChampion,
    selectedCue,
    selectedCloth,
    authProvider: provider,
    matchesPlayed: Number(row.matches_played) || 0,
    wins: Number(row.wins) || 0,
    highRun: Number(row.high_run) || 0,
    coins: row.coins === null || row.coins === undefined ? INITIAL_COINS : sanitizeCoins(row.coins),
    rankPoints: rp,
    peakRankPoints: peakRp,
    rankWins: Math.max(0, Number(row.rank_wins) || 0),
    rankLosses: Math.max(0, Number(row.rank_losses) || 0),
    modeStats,
    recentMatches,
    itemExpiries,
    unlockedChampions: unlocked,
    unlockedCues,
    unlockedCloths,
    discordRewardClaimed: Number(row.discord_reward_claimed_at) > 0,
    referralRewardClaimed: Number(row.referral_reward_claimed_at) > 0,
    referralCount: Math.max(0, Math.floor(Number(row.referral_count) || 0)),
    role: rowRole(row),
    isAdmin: isStrictAdminRow(row),
    isCoAdmin: isCoAdminRow(row),
    coAdminPerms: isStrictAdminRow(row)
      ? COADMIN_PERM_KEYS.reduce<Record<string, boolean>>((acc, k) => { acc[k] = true; return acc; }, {})
      : isCoAdminRow(row)
      ? (normalizeCoAdminPerms(row.coadmin_perms) as Record<string, boolean>)
      : {},
    isVerified: Number(row.is_verified) === 1,
    isBanned: Number(row.is_banned) === 1,
    banReason: String(row.ban_reason || ''),
    lastSeenAt: Number(row.last_seen_at) || Number(row.updated_at) || Number(row.created_at) || 0,
    lastActivity: parseLastActivityJson(row.last_activity),
    createdAt: Number(row.created_at) || Date.now(),
    updatedAt: Number(row.updated_at) || Date.now(),
  };
}

export interface CachedLeaderboardBucket {
  entries: Array<Record<string, unknown>>;
}

export interface WorkerShopItemPricing {
  basePrice: number;
  discountPct: number;
  finalPrice: number;
}

export interface WorkerShopCatalog {
  champions: Record<ValidChampionId, WorkerShopItemPricing>;
  cues: Record<ValidCueId, WorkerShopItemPricing>;
  cloths: Record<ValidClothId, WorkerShopItemPricing>;
  updatedAt: number;
}

export class ProfileAuthStore {
  private cachedAutoSecret = '';
  private activeAllowedOrigins = '';
  private cachedShopCatalog: WorkerShopCatalog | null = null;
  private cachedDiscordEnabled: boolean | null = null;
  private cachedHallPolicy: WorkerHallAdminPolicy | null = null;
  private loginFailures = new Map<string, { count: number; resetAt: number }>();
  private leaderboardCache: {
    rankEntries: Array<Record<string, unknown>>;
    winsEntries: Array<Record<string, unknown>>;
    highRunEntries: Array<Record<string, unknown>>;
    expiresAt: number;
  } | null = null;

  constructor(private sql: SqlStorage) {
    this.initSchema();
  }

  getShopCatalog(): WorkerShopCatalog {
    if (this.cachedShopCatalog) return this.cachedShopCatalog;
    try {
      const rows = this.sql
        .exec<{ v: string }>('SELECT v FROM auth_meta WHERE k = ? LIMIT 1', 'shop_catalog')
        .toArray();
      if (rows.length > 0 && rows[0].v) {
        this.cachedShopCatalog = normalizeShopCatalog(JSON.parse(rows[0].v)) as unknown as WorkerShopCatalog;
        return this.cachedShopCatalog;
      }
    } catch {
      // ignore malformed stored catalog
    }
    this.cachedShopCatalog = buildDefaultShopCatalog() as unknown as WorkerShopCatalog;
    return this.cachedShopCatalog;
  }

  private saveShopCatalog(raw: unknown): WorkerShopCatalog {
    const normalized = normalizeShopCatalog(raw) as unknown as WorkerShopCatalog;
    normalized.updatedAt = Date.now();
    this.cachedShopCatalog = normalized;
    this.sql.exec(
      'INSERT OR REPLACE INTO auth_meta (k, v) VALUES (?, ?)',
      'shop_catalog',
      JSON.stringify(normalized)
    );
    return normalized;
  }

  isDiscordWebhookEnabled(): boolean {
    if (this.cachedDiscordEnabled !== null) return this.cachedDiscordEnabled;
    try {
      const rows = this.sql
        .exec<{ v: string }>('SELECT v FROM auth_meta WHERE k = ? LIMIT 1', 'discord_webhook_enabled')
        .toArray();
      if (rows.length > 0) {
        this.cachedDiscordEnabled = rows[0].v !== '0';
        return this.cachedDiscordEnabled;
      }
    } catch {
      // default enabled
    }
    this.cachedDiscordEnabled = true;
    return true;
  }

  setDiscordWebhookEnabled(enabled: boolean): boolean {
    const next = Boolean(enabled);
    this.cachedDiscordEnabled = next;
    this.sql.exec(
      'INSERT OR REPLACE INTO auth_meta (k, v) VALUES (?, ?)',
      'discord_webhook_enabled',
      next ? '1' : '0'
    );
    return next;
  }

  getHallAdminPolicy(): WorkerHallAdminPolicy {
    if (this.cachedHallPolicy) return this.cachedHallPolicy;
    try {
      const rows = this.sql
        .exec<{ v: string }>('SELECT v FROM auth_meta WHERE k = ? LIMIT 1', 'hall_admin_policy')
        .toArray();
      if (rows.length > 0 && rows[0].v) {
        this.cachedHallPolicy = normalizeHallPolicy(JSON.parse(rows[0].v)) as unknown as WorkerHallAdminPolicy;
        return this.cachedHallPolicy;
      }
    } catch {
      // default policy
    }
    this.cachedHallPolicy = createDefaultHallPolicy() as unknown as WorkerHallAdminPolicy;
    return this.cachedHallPolicy;
  }

  saveHallAdminPolicy(raw: unknown): WorkerHallAdminPolicy {
    const normalized = normalizeHallPolicy(raw) as unknown as WorkerHallAdminPolicy;
    normalized.updatedAt = Date.now();
    this.cachedHallPolicy = normalized;
    this.sql.exec(
      'INSERT OR REPLACE INTO auth_meta (k, v) VALUES (?, ?)',
      'hall_admin_policy',
      JSON.stringify(normalized)
    );
    return normalized;
  }

  private initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS auth_meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT,
        password_hash TEXT NOT NULL DEFAULT '',
        google_sub TEXT UNIQUE,
        email TEXT NOT NULL DEFAULT '',
        display_name TEXT NOT NULL,
        avatar_url TEXT NOT NULL DEFAULT '',
        selected_champion TEXT NOT NULL DEFAULT 'redflame',
        auth_provider TEXT NOT NULL DEFAULT 'guest',
        matches_played INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        high_run INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);

    // Backwards-compatible column migration for existing LobbyHub SQLite instances
    const cols = new Set(
      this.sql
        .exec<{ name: string }>('PRAGMA table_info(users)')
        .toArray()
        .map((c) => c.name)
    );
    if (!cols.has('username')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN username TEXT');
    }
    if (!cols.has('password_hash')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('recent_match_keys')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN recent_match_keys TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('is_banned')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('ban_reason')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('token_version')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
    }
    if (!cols.has('last_seen_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('coins')) {
      this.sql.exec(`ALTER TABLE users ADD COLUMN coins INTEGER NOT NULL DEFAULT ${INITIAL_COINS}`);
    }
    if (!cols.has('rank_points')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN rank_points INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('rank_wins')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN rank_wins INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('rank_losses')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN rank_losses INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('item_expiries')) this.sql.exec("ALTER TABLE users ADD COLUMN item_expiries TEXT NOT NULL DEFAULT '{}'");
    if (!cols.has('unlocked_champions')) {
      this.sql.exec(
        `ALTER TABLE users ADD COLUMN unlocked_champions TEXT NOT NULL DEFAULT '["redflame"]'`
      );
    }
    if (!cols.has('selected_cue')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN selected_cue TEXT NOT NULL DEFAULT 'classic'");
    }
    if (!cols.has('unlocked_cues')) {
      this.sql.exec(
        `ALTER TABLE users ADD COLUMN unlocked_cues TEXT NOT NULL DEFAULT '${JSON.stringify(FREE_CUES)}'`
      );
    }
    if (!cols.has('selected_cloth')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN selected_cloth TEXT NOT NULL DEFAULT 'navy'");
    }
    if (!cols.has('unlocked_cloths')) {
      this.sql.exec(
        `ALTER TABLE users ADD COLUMN unlocked_cloths TEXT NOT NULL DEFAULT '${JSON.stringify(FREE_CLOTHS)}'`
      );
    }
    if (!cols.has('ai_reward_day')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN ai_reward_day TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('ai_reward_count')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN ai_reward_count INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('ai_last_match_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN ai_last_match_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('last_net_tag')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN last_net_tag TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('last_subnet_tag')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN last_subnet_tag TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('last_ip_hint')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN last_ip_hint TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('last_ranked_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN last_ranked_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('discord_reward_claimed_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN discord_reward_claimed_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('referral_reward_claimed_at')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN referral_reward_claimed_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('referred_by')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN referred_by TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('referral_count')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN referral_count INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('bio')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('peak_rank_points')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN peak_rank_points INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('mode_stats')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN mode_stats TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('recent_matches')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN recent_matches TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('role')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'player'");
    }
    if (!cols.has('coadmin_perms')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN coadmin_perms TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('is_verified')) {
      this.sql.exec('ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('display_name_norm')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN display_name_norm TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('last_activity')) {
      this.sql.exec("ALTER TABLE users ADD COLUMN last_activity TEXT NOT NULL DEFAULT ''");
    }
    // Backfill normalized display names for existing non-guest rows
    const missingNormRows = this.sql
      .exec<{ id: string; display_name: string }>(
        "SELECT id, display_name FROM users WHERE display_name_norm = '' OR display_name_norm IS NULL"
      )
      .toArray();
    for (const r of missingNormRows) {
      this.sql.exec(
        'UPDATE users SET display_name_norm = ? WHERE id = ?',
        normalizeDisplayNameKey(r.display_name || 'Cơ thủ'),
        r.id
      );
    }
    // One-time idempotent role seed pinned to existing user IDs (never auto-promotes future signups)
    const seeded = this.sql
      .exec<{ v: string }>("SELECT v FROM auth_meta WHERE k = 'coadmin_seed_v1' LIMIT 1")
      .toArray()[0];
    if (!seeded) {
      this.sql.exec(
        "UPDATE users SET role = 'admin' WHERE auth_provider != 'guest' AND LOWER(username) = ?",
        SOLE_ADMIN_USERNAME
      );
      const defPermsJson = JSON.stringify(DEFAULT_COADMIN_PERMS);
      for (const uname of COADMIN_SEED_USERNAMES) {
        this.sql.exec(
          "UPDATE users SET role = 'coadmin', coadmin_perms = ? WHERE auth_provider != 'guest' AND LOWER(username) = ? AND role != 'admin'",
          defPermsJson,
          uname
        );
      }
      this.sql.exec("INSERT OR REPLACE INTO auth_meta (k, v) VALUES ('coadmin_seed_v1', '1')");
    }
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS friendships (
        user_a TEXT NOT NULL,
        user_b TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_a, user_b)
      )
    `);
    this.sql.exec('CREATE INDEX IF NOT EXISTS idx_friendships_a ON friendships(user_a)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships(user_b)');
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rank_settlements (
        match_key TEXT PRIMARY KEY,
        settled_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        k TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rank_pair_wins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pair_key TEXT NOT NULL,
        settled_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_rank_pair_wins ON rank_pair_wins(pair_key, settled_at)'
    );
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rank_ip_wins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ip_hash TEXT NOT NULL,
        settled_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_rank_ip_wins ON rank_ip_wins(ip_hash, settled_at)'
    );
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rank_feeder_wins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        winner_id TEXT NOT NULL,
        settled_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_rank_feeder_wins ON rank_feeder_wins(winner_id, settled_at)'
    );
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS banned_networks (
        net_tag TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        hint TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS used_reg_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS mails (
        id TEXT PRIMARY KEY,
        target_user_id TEXT NOT NULL,
        sender_name TEXT NOT NULL DEFAULT 'Hệ thống Gitro',
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        reward_coins INTEGER NOT NULL DEFAULT 0,
        reward_type TEXT NOT NULL DEFAULT '',
        reward_item_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS mail_states (
        mail_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        read_at INTEGER NOT NULL DEFAULT 0,
        claimed_at INTEGER NOT NULL DEFAULT 0,
        deleted_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (mail_id, user_id)
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS giftcodes (
        code TEXT PRIMARY KEY,
        reward_coins INTEGER NOT NULL DEFAULT 0,
        reward_type TEXT NOT NULL DEFAULT '',
        reward_item_id TEXT NOT NULL DEFAULT '',
        max_uses INTEGER NOT NULL DEFAULT 0,
        used_count INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS giftcode_redemptions (
        code TEXT NOT NULL,
        user_id TEXT NOT NULL,
        redeemed_at INTEGER NOT NULL,
        PRIMARY KEY (code, user_id)
      )
    `);
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_mails_target_created ON mails(target_user_id, created_at DESC)'
    );
    this.sql.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL'
    );
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_users_rank ON users(rank_points DESC, rank_wins DESC)'
    );
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_users_wins ON users(wins DESC, matches_played DESC)'
    );
    this.markStrictRankPolicy();
  }

  private markStrictRankPolicy() {
    const done = this.sql
      .exec<{ v: string }>("SELECT v FROM auth_meta WHERE k = 'strict_rank_only_v2' LIMIT 1")
      .toArray();
    if (done.length > 0 && done[0].v) return;
    this.sql.exec(
      "INSERT OR REPLACE INTO auth_meta (k, v) VALUES ('strict_rank_only_v2', ?)",
      String(Date.now())
    );
    this.invalidateLeaderboardCache();
  }

  invalidateLeaderboardCache() {
    this.leaderboardCache = null;
  }

  getUserBrief(userId: string): { displayName: string; username: string } | null {
    if (!userId) return null;
    try {
      const row = this.sql
        .exec<{ display_name: string; username: string | null }>(
          'SELECT display_name, username FROM users WHERE id = ? LIMIT 1',
          userId
        )
        .toArray()[0];
      if (!row) return null;
      return {
        displayName: String(row.display_name || 'Cơ thủ'),
        username: String(row.username || ''),
      };
    } catch {
      return null;
    }
  }

  persistLastActivity(userId: string, activity: UserPresenceActivity | null): void {
    if (!userId) return;
    try {
      const now = Date.now();
      const raw = activity ? JSON.stringify(activity).slice(0, 320) : '';
      this.sql.exec(
        'UPDATE users SET last_activity = ?, last_seen_at = ? WHERE id = ?',
        raw,
        now,
        userId
      );
    } catch {
      // ignore storage errors on disconnect cleanup
    }
  }

  getUserSummaryForQueue(userId: string): {
    id: string;
    displayName: string;
    selectedChampion: ValidChampionId;
    selectedCue: ValidCueId;
    rankPoints: number;
    coins: number;
    role: 'admin' | 'coadmin' | 'player';
    isAdmin: boolean;
    isCoAdmin: boolean;
    isVerified: boolean;
  } | null {
    const row = this.getUserById(userId);
    if (!row || row.auth_provider === 'guest' || Number(row.is_banned) === 1) return null;
    const dto = rowToDTO(row);
    return {
      id: dto.id,
      displayName: dto.displayName,
      selectedChampion: dto.selectedChampion,
      selectedCue: dto.selectedCue,
      rankPoints: dto.rankPoints,
      coins: dto.coins,
      role: dto.role,
      isAdmin: dto.isAdmin,
      isCoAdmin: dto.isCoAdmin,
      isVerified: dto.isVerified,
    };
  }

  settleRankedMatch(params: {
    matchKey: string;
    gameMode?: string;
    earlyAborted?: boolean;
    outcomes: Array<{
      userId: string;
      seat: number;
      won: boolean;
      forfeit?: boolean;
      highRun?: number;
      ipHash?: string;
    }>;
  }): {
    ok: boolean;
    alreadySettled?: boolean;
    earlyAborted?: boolean;
    pairCapped?: boolean;
    results: Array<{
      userId: string;
      seat: number;
      won: boolean;
      forfeit: boolean;
      coinsDelta: number;
      rankDelta: number;
      oldRankPoints: number;
      newRankPoints: number;
      coins: number;
      earlyAborted?: boolean;
      pairCapped?: boolean;
    }>;
  } {
    const cleanKey = String(params.matchKey || '')
      .replace(/[^A-Za-z0-9_:-]/g, '')
      .slice(0, 64);
    if (!cleanKey) return { ok: false, results: [] };

    const seenIds = new Set<string>();
    const validOutcomes: Array<{
      row: UserRow;
      seat: number;
      won: boolean;
      forfeit: boolean;
      highRun: number;
      ipHash: string;
    }> = [];
    for (const o of params.outcomes || []) {
      const uid = String(o.userId || '').trim();
      if (!uid || seenIds.has(uid)) continue;
      const row = this.getUserById(uid);
      if (!row || row.auth_provider === 'guest') continue;
      seenIds.add(uid);
      validOutcomes.push({
        row,
        seat: Number(o.seat) || 0,
        won: Boolean(o.won),
        forfeit: Boolean(o.forfeit),
        highRun: Math.max(0, Math.min(150, Math.floor(Number(o.highRun) || 0))),
        ipHash: String(o.ipHash || '').trim().slice(0, 64),
      });
    }
    const winners = validOutcomes.filter((o) => o.won);
    const losers = validOutcomes.filter((o) => !o.won);
    if (validOutcomes.length < 2 || winners.length === 0 || losers.length === 0) {
      return { ok: false, results: [] };
    }

    const existing = this.sql
      .exec<{ match_key: string }>('SELECT match_key FROM rank_settlements WHERE match_key = ?', cleanKey)
      .toArray();
    if (existing.length > 0) {
      return { ok: true, alreadySettled: true, results: [] };
    }

    const now = Date.now();
    this.sql.exec('INSERT INTO rank_settlements (match_key, settled_at) VALUES (?, ?)', cleanKey, now);
    this.sql.exec(
      'DELETE FROM rank_settlements WHERE match_key NOT IN (SELECT match_key FROM rank_settlements ORDER BY settled_at DESC LIMIT 300)'
    );

    const earlyAborted = Boolean(params.earlyAborted);
    let pairCapped = false;
    const feederWindowMs = 24 * 60 * 60_000;
    const isDisposableFeeder = (u: UserRow) => {
      const rp = sanitizeRankPoints(u.rank_points);
      const mp = Number(u.matches_played) || 0;
      const rw = Number(u.rank_wins) || 0;
      const ageMs = Math.max(0, now - (Number(u.created_at) || now));
      return rp === 0 && rw === 0 && mp < RANK_FEEDER_MAX_MATCHES && ageMs < RANK_FEEDER_MAX_AGE_MS;
    };
    const loserIsFeeder = losers.some((l) => isDisposableFeeder(l.row));

    if (!earlyAborted) {
      this.sql.exec('DELETE FROM rank_pair_wins WHERE settled_at < ?', now - RANK_PAIR_WINDOW_MS);
      this.sql.exec('DELETE FROM rank_ip_wins WHERE settled_at < ?', now - RANK_PAIR_WINDOW_MS);
      this.sql.exec('DELETE FROM rank_feeder_wins WHERE settled_at < ?', now - feederWindowMs);
      for (const w of winners) {
        if (now - (Number(w.row.last_ranked_at) || 0) < 20_000) {
          pairCapped = true;
          break;
        }
        if (loserIsFeeder) {
          const feederCntRow = this.sql
            .exec<{ cnt: number }>(
              'SELECT COUNT(*) AS cnt FROM rank_feeder_wins WHERE winner_id = ? AND settled_at >= ?',
              w.row.id,
              now - feederWindowMs
            )
            .toArray()[0];
          if ((Number(feederCntRow?.cnt) || 0) >= RANK_FEEDER_DAILY_CAP) {
            pairCapped = true;
            break;
          }
        }
        for (const l of losers) {
          const pk = normalizePairKey(w.row.id, l.row.id);
          const cntRow = this.sql
            .exec<{ cnt: number }>(
              'SELECT COUNT(*) AS cnt FROM rank_pair_wins WHERE pair_key = ? AND settled_at >= ?',
              pk,
              now - RANK_PAIR_WINDOW_MS
            )
            .toArray()[0];
          if ((Number(cntRow?.cnt) || 0) >= RANK_PAIR_MAX_FULL_REWARDS) {
            pairCapped = true;
            break;
          }
          const wNet = w.ipHash || String(w.row.last_net_tag || '');
          const lNet = l.ipHash || String(l.row.last_net_tag || '');
          if (wNet && lNet && wNet === lNet) {
            const ipRow = this.sql
              .exec<{ cnt: number }>(
                'SELECT COUNT(*) AS cnt FROM rank_ip_wins WHERE ip_hash = ? AND settled_at >= ?',
                wNet,
                now - RANK_PAIR_WINDOW_MS
              )
              .toArray()[0];
            if ((Number(ipRow?.cnt) || 0) >= RANK_SAME_IP_MAX_REWARDS) {
              pairCapped = true;
              break;
            }
          }
        }
        if (pairCapped) break;
      }
      if (!pairCapped) {
        for (const w of winners) {
          if (loserIsFeeder) {
            this.sql.exec(
              'INSERT INTO rank_feeder_wins (winner_id, settled_at) VALUES (?, ?)',
              w.row.id,
              now
            );
          }
          for (const l of losers) {
            this.sql.exec(
              'INSERT INTO rank_pair_wins (pair_key, settled_at) VALUES (?, ?)',
              normalizePairKey(w.row.id, l.row.id),
              now
            );
            const wNet = w.ipHash || String(w.row.last_net_tag || '');
            const lNet = l.ipHash || String(l.row.last_net_tag || '');
            if (wNet && lNet && wNet === lNet) {
              this.sql.exec(
                'INSERT INTO rank_ip_wins (ip_hash, settled_at) VALUES (?, ?)',
                wNet,
                now
              );
            }
          }
        }
      }
    }

    const results: Array<{
      userId: string;
      seat: number;
      won: boolean;
      forfeit: boolean;
      coinsDelta: number;
      rankDelta: number;
      oldRankPoints: number;
      newRankPoints: number;
      coins: number;
      earlyAborted?: boolean;
      pairCapped?: boolean;
    }> = [];

    for (const o of validOutcomes) {
      const row = o.row;
      const oldRp = sanitizeRankPoints(row.rank_points);
      const oldCoins = row.coins === null || row.coins === undefined ? INITIAL_COINS : sanitizeCoins(row.coins);
      const won = o.won;
      const forfeit = o.forfeit;

      let rankDelta = 0;
      let coinsDelta = 0;
      let countMatch = true;
      let countWin = won;
      let countRankWin = false;
      let countRankLoss = false;

      if (earlyAborted) {
        if (!won && forfeit) {
          rankDelta = calcRankDelta(oldRp, false);
          coinsDelta = 0;
          countRankLoss = true;
        } else {
          // Anti win-trade: non-leaver is protected against fake 0-shot quit boosts
          rankDelta = 0;
          coinsDelta = 0;
          countMatch = false;
          countWin = false;
        }
      } else if (pairCapped) {
        rankDelta = 0;
        coinsDelta = 0;
        countMatch = false;
        countWin = false;
      } else {
        rankDelta = calcRankDelta(oldRp, won);
        coinsDelta = forfeit
          ? COIN_REWARDS.rank.forfeit
          : won
          ? COIN_REWARDS.rank.win
          : COIN_REWARDS.rank.loss;
        countRankWin = won;
        countRankLoss = !won;
      }

      const newRp = sanitizeRankPoints(oldRp + rankDelta);
      const nextPeakRp = Math.max(sanitizeRankPoints(row.peak_rank_points), oldRp, newRp);
      const newCoins = sanitizeCoins(oldCoins + coinsDelta);
      const nextMatches = (Number(row.matches_played) || 0) + (countMatch ? 1 : 0);
      const nextWins = (Number(row.wins) || 0) + (countMatch && countWin ? 1 : 0);
      const nextRankWins = (Number(row.rank_wins) || 0) + (countRankWin ? 1 : 0);
      const nextRankLosses = (Number(row.rank_losses) || 0) + (countRankLoss ? 1 : 0);
      const nextHighRun = countMatch ? Math.max(Number(row.high_run) || 0, o.highRun) : Number(row.high_run) || 0;

      if (countMatch || rankDelta !== 0 || countRankLoss) {
        const modeKey = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(params.gameMode))
          ? String(params.gameMode)
          : 'pool8';
        const nextModeStatsJson = countMatch
          ? JSON.stringify(appendModeStatOutcome(row.mode_stats, modeKey, countWin, o.highRun))
          : String(row.mode_stats || '');
        const oppOutcome = validOutcomes.find((other) => other.row.id !== row.id && other.won !== o.won) ||
          validOutcomes.find((other) => other.row.id !== row.id);
        const nextRecentJson = countMatch
          ? JSON.stringify(
              prependRecentMatch(row.recent_matches, {
                mode: modeKey,
                isRanked: true,
                won,
                oppUid: oppOutcome ? oppOutcome.row.id : '',
                oppName: oppOutcome ? oppOutcome.row.display_name : 'Đối thủ',
                oppChampion: oppOutcome ? sanitizeChampion(oppOutcome.row.selected_champion) : 'redflame',
                highRun: o.highRun,
                rpDelta: rankDelta,
                coinsDelta,
                ts: now,
              })
            )
          : String(row.recent_matches || '');
        const nextUnlockedCuesJson = JSON.stringify(
          permanent(row,'cue',newRp)
        );
        this.sql.exec(
          `UPDATE users
              SET coins = ?, rank_points = ?, peak_rank_points = ?, rank_wins = ?, rank_losses = ?,
                  matches_played = ?, wins = ?, high_run = ?, mode_stats = ?, recent_matches = ?,
                  unlocked_cues = ?, last_ranked_at = ?, updated_at = ?
            WHERE id = ?`,
          newCoins,
          newRp,
          nextPeakRp,
          nextRankWins,
          nextRankLosses,
          nextMatches,
          nextWins,
          nextHighRun,
          nextModeStatsJson,
          nextRecentJson,
          nextUnlockedCuesJson,
          now,
          now,
          row.id
        );
      }

      results.push({
        userId: row.id,
        seat: o.seat,
        won,
        forfeit,
        coinsDelta,
        rankDelta,
        oldRankPoints: oldRp,
        newRankPoints: newRp,
        coins: newCoins,
        ...(earlyAborted ? { earlyAborted: true } : {}),
        ...(pairCapped ? { pairCapped: true } : {}),
      });
    }

    this.invalidateLeaderboardCache();
    return { ok: true, earlyAborted, pairCapped, results };
  }

  settleCasualMatch(params: {
    matchKey: string;
    gameMode?: string;
    durationMs?: number;
    shotCount?: number;
    outcomes: Array<{
      userId: string;
      seat: number;
      won: boolean;
      forfeit?: boolean;
      highRun?: number;
    }>;
  }): {
    ok: boolean;
    alreadySettled?: boolean;
    pairCapped?: boolean;
    results: Array<{
      userId: string;
      seat: number;
      won: boolean;
      coinsDelta: number;
      coins: number;
      pairCapped?: boolean;
    }>;
  } {
    const rawKey = String(params.matchKey || '')
      .replace(/[^A-Za-z0-9_:-]/g, '')
      .slice(0, 56);
    if (!rawKey) return { ok: false, results: [] };
    const validShots = Math.max(0, Math.floor(Number(params.shotCount) || 0));
    if (typeof params.durationMs === 'number' && params.durationMs < 8_000 && validShots < 3) {
      return { ok: false, results: [] };
    }
    const cleanKey = `casual:${rawKey}`.slice(0, 64);

    const existing = this.sql
      .exec<{ match_key: string }>('SELECT match_key FROM rank_settlements WHERE match_key = ?', cleanKey)
      .toArray();
    if (existing.length > 0) {
      return { ok: true, alreadySettled: true, results: [] };
    }

    const seenIds = new Set<string>();
    const validOutcomes: Array<{ row: UserRow; seat: number; won: boolean; forfeit: boolean; highRun: number }> = [];
    for (const o of params.outcomes || []) {
      const uid = String(o.userId || '').trim();
      if (!uid || seenIds.has(uid)) continue;
      seenIds.add(uid);
      const row = this.getUserById(uid);
      if (!row || row.auth_provider === 'guest' || Number(row.is_banned) === 1) continue;
      validOutcomes.push({
        row,
        seat: Number(o.seat) || 0,
        won: Boolean(o.won),
        forfeit: Boolean(o.forfeit),
        highRun: Math.max(0, Math.min(150, Math.floor(Number(o.highRun) || 0))),
      });
    }
    if (validOutcomes.length === 0) return { ok: false, results: [] };

    const now = Date.now();
    this.sql.exec('INSERT INTO rank_settlements (match_key, settled_at) VALUES (?, ?)', cleanKey, now);

    // Anti-win-trade damping for casual matches: max CASUAL_PAIR_MAX_REWARDS (10) counted matches per pair in 4h
    const winners = validOutcomes.filter((o) => o.won);
    const losers = validOutcomes.filter((o) => !o.won);
    let pairCapped = false;
    if (winners.length > 0 && losers.length > 0) {
      for (const w of winners) {
        for (const l of losers) {
          const pk = `casual:${normalizePairKey(w.row.id, l.row.id)}`;
          const cntRow = this.sql
            .exec<{ cnt: number }>(
              'SELECT COUNT(*) AS cnt FROM rank_pair_wins WHERE pair_key = ? AND settled_at >= ?',
              pk,
              now - RANK_PAIR_WINDOW_MS
            )
            .toArray()[0];
          if ((Number(cntRow?.cnt) || 0) >= CASUAL_PAIR_MAX_REWARDS) {
            pairCapped = true;
            break;
          }
        }
        if (pairCapped) break;
      }
      if (!pairCapped) {
        for (const w of winners) {
          for (const l of losers) {
            this.sql.exec(
              'INSERT INTO rank_pair_wins (pair_key, settled_at) VALUES (?, ?)',
              `casual:${normalizePairKey(w.row.id, l.row.id)}`,
              now
            );
          }
        }
      }
    }

    const results: Array<{
      userId: string;
      seat: number;
      won: boolean;
      coinsDelta: number;
      coins: number;
      pairCapped?: boolean;
    }> = [];

    for (const o of validOutcomes) {
      const row = o.row;
      const oldCoins = row.coins === null || row.coins === undefined ? INITIAL_COINS : sanitizeCoins(row.coins);
      const coinsDelta = pairCapped
        ? 0
        : o.forfeit
        ? COIN_REWARDS.online.forfeit
        : o.won
        ? COIN_REWARDS.online.win
        : COIN_REWARDS.online.loss;
      const newCoins = sanitizeCoins(oldCoins + coinsDelta);

      if (!pairCapped) {
        const nextMatches = (Number(row.matches_played) || 0) + 1;
        const nextWins = (Number(row.wins) || 0) + (o.won ? 1 : 0);
        const nextHighRun = Math.max(Number(row.high_run) || 0, o.highRun);
        const modeKey = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(params.gameMode))
          ? String(params.gameMode)
          : 'pool8';
        const nextModeStatsJson = JSON.stringify(
          appendModeStatOutcome(row.mode_stats, modeKey, o.won, o.highRun)
        );
        const oppOutcome =
          validOutcomes.find((other) => other.row.id !== row.id && other.won !== o.won) ||
          validOutcomes.find((other) => other.row.id !== row.id);
        const nextRecentJson = JSON.stringify(
          prependRecentMatch(row.recent_matches, {
            mode: modeKey,
            isRanked: false,
            won: o.won,
            oppUid: oppOutcome ? oppOutcome.row.id : '',
            oppName: oppOutcome ? oppOutcome.row.display_name : 'Đối thủ',
            oppChampion: oppOutcome ? sanitizeChampion(oppOutcome.row.selected_champion) : 'redflame',
            highRun: o.highRun,
            rpDelta: 0,
            coinsDelta,
            ts: now,
          })
        );

        // STRICT INVARIANT: casual online NEVER modifies rank_points, rank_wins, or rank_losses.
        this.sql.exec(
          `UPDATE users
              SET coins = ?, matches_played = ?, wins = ?, high_run = ?, mode_stats = ?, recent_matches = ?, updated_at = ?
            WHERE id = ?`,
          newCoins,
          nextMatches,
          nextWins,
          nextHighRun,
          nextModeStatsJson,
          nextRecentJson,
          now,
          row.id
        );
      }

      results.push({
        userId: row.id,
        seat: o.seat,
        won: o.won,
        coinsDelta,
        coins: newCoins,
        ...(pairCapped ? { pairCapped: true } : {}),
      });
    }

    if (!pairCapped) {
      this.invalidateLeaderboardCache();
    }
    return { ok: true, pairCapped, results };
  }

  private getSigningSecret(envSecret?: string): string {
    const trimmed = (envSecret || '').trim();
    if (trimmed.length >= 16) return trimmed;
    if (this.cachedAutoSecret) return this.cachedAutoSecret;

    const existing = this.sql
      .exec<{ v: string }>("SELECT v FROM auth_meta WHERE k = 'hmac_secret' LIMIT 1")
      .toArray();
    if (existing.length > 0 && existing[0].v) {
      this.cachedAutoSecret = existing[0].v;
      return this.cachedAutoSecret;
    }

    const generated = randomHex(32);
    this.sql.exec("INSERT OR REPLACE INTO auth_meta (k, v) VALUES ('hmac_secret', ?)", generated);
    this.cachedAutoSecret = generated;
    return generated;
  }

  private getUserById(id: string): UserRow | null {
    if (!id) return null;
    const rows = this.sql
      .exec<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', id)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getUserByUsername(username: string): UserRow | null {
    if (!username) return null;
    const rows = this.sql
      .exec<UserRow>('SELECT * FROM users WHERE username = ? LIMIT 1', username)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getUserByLoginId(loginId: string): UserRow | null {
    if (!loginId) return null;
    const norm = loginId.trim().toLowerCase();
    const byUser = this.getUserByUsername(norm);
    if (byUser) return byUser;
    const byEmail = this.sql
      .exec<UserRow>(
        "SELECT * FROM users WHERE LOWER(email) = ? AND password_hash != '' LIMIT 1",
        norm
      )
      .toArray();
    return byEmail.length > 0 ? byEmail[0] : null;
  }

  private getUserByGoogleSub(sub: string): UserRow | null {
    if (!sub) return null;
    const rows = this.sql
      .exec<UserRow>('SELECT * FROM users WHERE google_sub = ? LIMIT 1', sub)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  isUserBanned(userId: string): boolean {
    if (!userId) return false;
    const row = this.getUserById(userId);
    return Boolean(row && Number(row.is_banned) === 1);
  }

  async resolveAuthenticatedUser(
    request: Request,
    secret: string,
    opts?: { allowBanned?: boolean; allowWsTicket?: boolean }
  ): Promise<UserRow | null> {
    let rawToken = extractRequestSessionToken(request);
    if (!rawToken && opts?.allowWsTicket) {
      const url = new URL(request.url);
      rawToken = String(url.searchParams.get('wsTicket') || '').trim();
    }
    if (!rawToken) return null;
    const verified = await verifySessionToken(rawToken, secret, {
      allowWsTicket: Boolean(opts?.allowWsTicket),
    });
    if (!verified) return null;
    const user = this.getUserById(verified.uid);
    if (!user) return null;
    const currentTv = Math.max(1, Number(user.token_version) || 1);
    if (verified.tv !== currentTv) return null;
    if (!opts?.allowBanned && Number(user.is_banned) === 1) return null;
    return user;
  }

  async resolveWsAuthUser(request: Request, authSecret?: string): Promise<UserProfileDTO | null> {
    const secret = this.getSigningSecret(authSecret);
    const user = await this.resolveAuthenticatedUser(request, secret, {
      allowBanned: false,
      allowWsTicket: true,
    });
    if (!user || user.auth_provider === 'guest') return null;
    return rowToDTO(user);
  }

  private isUsernameAllowedReservedAdminName(username: unknown): boolean {
    return normalizeUsername(username) === SOLE_ADMIN_USERNAME;
  }

  private checkRateLimit(key: string, maxAttempts = AUTH_MAX_ATTEMPTS): boolean {
    const now = Date.now();
    const mem = this.loginFailures.get(key);
    if (mem && mem.resetAt > now && mem.count >= maxAttempts) return false;

    const rows = this.sql
      .exec<{ count: number; reset_at: number }>(
        'SELECT count, reset_at FROM auth_rate_limits WHERE k = ? LIMIT 1',
        key
      )
      .toArray();
    if (rows.length > 0 && rows[0].reset_at > now) {
      this.loginFailures.set(key, { count: rows[0].count, resetAt: rows[0].reset_at });
      return rows[0].count < maxAttempts;
    }
    return true;
  }

  private recordFailure(key: string, windowMs = AUTH_WINDOW_MS) {
    const now = Date.now();
    const rows = this.sql
      .exec<{ count: number; reset_at: number }>(
        'SELECT count, reset_at FROM auth_rate_limits WHERE k = ? LIMIT 1',
        key
      )
      .toArray();
    let count = 1;
    let resetAt = now + windowMs;
    if (rows.length > 0 && rows[0].reset_at > now) {
      count = rows[0].count + 1;
      resetAt = rows[0].reset_at;
    }
    this.loginFailures.set(key, { count, resetAt });
    this.sql.exec(
      'INSERT OR REPLACE INTO auth_rate_limits (k, count, reset_at) VALUES (?, ?, ?)',
      key,
      count,
      resetAt
    );
    if (this.loginFailures.size > 512) {
      this.sql.exec('DELETE FROM auth_rate_limits WHERE reset_at < ?', now);
      this.loginFailures.clear();
    }
  }

  private clearFailure(key: string) {
    this.loginFailures.delete(key);
    this.sql.exec('DELETE FROM auth_rate_limits WHERE k = ?', key);
  }

  async deriveNetworkInfo(
    rawIp: string,
    envSecret?: string
  ): Promise<{ netTag: string; subnetTag: string; ipHint: string; isLoopback: boolean }> {
    const loopback = isLoopbackIp(rawIp);
    if (loopback) {
      return { netTag: 'loopback', subnetTag: 'loopback', ipHint: 'local', isLoopback: true };
    }
    const secret = this.getSigningSecret(envSecret);
    const ipKey = normalizeClientIpKey(rawIp);
    const subKey = normalizeClientSubnetKey(rawIp);
    const netSig = await hmacSign(secret, `net:${ipKey}`);
    const subSig = await hmacSign(secret, `sub:${subKey}`);
    return {
      netTag: `n_${netSig.slice(0, 14)}`,
      subnetTag: `s_${subSig.slice(0, 14)}`,
      ipHint: maskClientIpHint(rawIp),
      isLoopback: false,
    };
  }

  isNetworkBannedTags(netTag: string, subnetTag: string): { banned: boolean; reason: string } {
    const tags = [netTag, subnetTag].filter((t) => Boolean(t && t !== 'loopback'));
    if (tags.length === 0) return { banned: false, reason: '' };
    for (const t of tags) {
      const rows = this.sql
        .exec<{ reason: string }>('SELECT reason FROM banned_networks WHERE net_tag = ? LIMIT 1', t)
        .toArray();
      if (rows.length > 0) {
        return { banned: true, reason: String(rows[0].reason || '') };
      }
    }
    return { banned: false, reason: '' };
  }

  async inspectNetwork(
    rawIp: string,
    envSecret?: string
  ): Promise<{ netTag: string; subnetTag: string; ipHint: string; isLoopback: boolean; banned: boolean; banReason: string }> {
    const info = await this.deriveNetworkInfo(rawIp, envSecret);
    const ban = info.isLoopback ? { banned: false, reason: '' } : this.isNetworkBannedTags(info.netTag, info.subnetTag);
    return {
      ...info,
      banned: ban.banned,
      banReason: ban.reason,
    };
  }

  async touchUserNetwork(userId: string, rawIp: string, envSecret?: string): Promise<void> {
    if (!userId) return;
    const info = await this.deriveNetworkInfo(rawIp, envSecret);
    const now = Date.now();
    this.sql.exec(
      'UPDATE users SET last_net_tag = ?, last_subnet_tag = ?, last_ip_hint = ?, last_seen_at = ? WHERE id = ?',
      info.netTag,
      info.subnetTag,
      info.ipHint,
      now,
      userId
    );
  }

  private async issueRegChallenge(
    netTag: string,
    secret: string,
    difficulty = 12
  ): Promise<{ challengeToken: string; prefix: string; difficulty: number }> {
    const nonce = randomHex(10);
    const exp = Math.floor(Date.now() / 1000) + 180;
    const prefix = `bida_${nonce}`;
    const payload = base64UrlEncode(
      new TextEncoder().encode(JSON.stringify({ nonce, netTag, exp, difficulty, prefix }))
    );
    const sig = await hmacSign(secret, `regpow:${payload}`);
    return {
      challengeToken: `${payload}.${sig}`,
      prefix,
      difficulty,
    };
  }

  private async verifyRegChallenge(
    challengeToken: string,
    challengeNonce: string,
    expectedNetTag: string,
    secret: string
  ): Promise<boolean> {
    if (!challengeToken || !challengeNonce) return false;
    const dot = challengeToken.indexOf('.');
    if (dot <= 0 || dot >= challengeToken.length - 1) return false;
    const payloadB64 = challengeToken.slice(0, dot);
    const sigB64 = challengeToken.slice(dot + 1);
    const expectedSig = await hmacSign(secret, `regpow:${payloadB64}`);
    if (!timingSafeEqualStr(sigB64, expectedSig)) return false;

    let parsed: { nonce?: unknown; netTag?: unknown; exp?: unknown; difficulty?: unknown; prefix?: unknown };
    try {
      parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
    } catch {
      return false;
    }
    if (
      typeof parsed.nonce !== 'string' ||
      typeof parsed.prefix !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.difficulty !== 'number'
    ) {
      return false;
    }
    if (parsed.exp * 1000 <= Date.now()) return false;
    if (parsed.netTag !== expectedNetTag) return false;
    const nonceStr = String(challengeNonce).trim().slice(0, 32);
    if (!nonceStr) return false;

    // Verify leading zero bits of SHA-256(`${prefix}:${challengeNonce}`)
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${parsed.prefix}:${nonceStr}`))
    );
    const diff = Math.max(8, Math.min(20, Math.trunc(parsed.difficulty)));
    const fullBytes = Math.floor(diff / 8);
    const remBits = diff % 8;
    for (let i = 0; i < fullBytes; i++) {
      if (digest[i] !== 0) return false;
    }
    if (remBits > 0) {
      const mask = (0xff << (8 - remBits)) & 0xff;
      if ((digest[fullBytes] & mask) !== 0) return false;
    }

    // Single-use nonce enforcement
    const now = Date.now();
    this.sql.exec('DELETE FROM used_reg_nonces WHERE expires_at < ?', now);
    const used = this.sql
      .exec<{ nonce: string }>('SELECT nonce FROM used_reg_nonces WHERE nonce = ? LIMIT 1', parsed.nonce)
      .toArray();
    if (used.length > 0) return false;
    this.sql.exec(
      'INSERT INTO used_reg_nonces (nonce, expires_at) VALUES (?, ?)',
      parsed.nonce,
      parsed.exp * 1000
    );
    return true;
  }

  private async verifyTurnstileIfConfigured(
    turnstileSecret: string,
    token: string,
    rawIp: string
  ): Promise<boolean> {
    if (!turnstileSecret) return true;
    if (!token) return false;
    try {
      const form = new URLSearchParams();
      form.set('secret', turnstileSecret);
      form.set('response', token);
      if (rawIp && !isLoopbackIp(rawIp)) form.set('remoteip', rawIp);
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) return false;
      const out = (await res.json()) as { success?: boolean };
      return Boolean(out.success);
    } catch {
      return false;
    }
  }

  private recordAuditLog(actor: string, action: string, targetId: string, detail: string) {
    const now = Date.now();
    this.sql.exec(
      'INSERT INTO admin_audit_logs (actor, action, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      String(actor || 'admin').slice(0, 48),
      String(action || '').slice(0, 48),
      String(targetId || '').slice(0, 64),
      String(detail || '').slice(0, 240),
      now
    );
    this.sql.exec(
      'DELETE FROM admin_audit_logs WHERE id NOT IN (SELECT id FROM admin_audit_logs ORDER BY created_at DESC LIMIT 200)'
    );
  }

  private grantReward(user:UserRow, amount:number, type:string, id:string) {
    const now=Date.now();
    const current=this.getUserById(user.id) ?? user;
    const coinsAdded=Math.min(5000000,Math.max(0,Math.floor(amount || 0)));
    const coins=sanitizeCoins((current.coins ?? INITIAL_COINS)+coinsAdded);
    const {patch,granted}=grantItems(current,type,id,now);
    this.sql.exec(`UPDATE users SET coins=?, unlocked_champions=?, unlocked_cues=?, unlocked_cloths=?,
        item_expiries=?, last_seen_at=?, updated_at=? WHERE id=?`,
        coins,JSON.stringify(patch.unlockedChampions),JSON.stringify(patch.unlockedCues),
        JSON.stringify(patch.unlockedCloths),JSON.stringify(patch.itemExpiries),now,now,current.id);
    return {nextUser:this.getUserById(current.id)!,coinsAdded,granted};
  }

  private authJsonResponse(
    request: Request,
    payload: Record<string, unknown>,
    status = 200,
    setSessionToken?: string,
    extraAllowedOrigins = ''
  ): Response {
    const reqUrl = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const effectiveExtra = extraAllowedOrigins || this.activeAllowedOrigins;
    const allowedOrigin = origin && isAllowedHttpOrigin(origin, reqUrl.origin, effectiveExtra);
    const forwardedProto = (request.headers.get('x-forwarded-proto') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isHttps = reqUrl.protocol === 'https:' || forwardedProto === 'https';
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildSecurityHeaders({ host: reqUrl.host, isHttps }),
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      Vary: 'Origin',
    });
    if (allowedOrigin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Credentials', 'true');
    }
    if (setSessionToken !== undefined) {
      headers.set('Set-Cookie', buildSessionSetCookie(setSessionToken, isHttps));
    }
    return new Response(status === 204 ? null : JSON.stringify(payload), { status, headers });
  }

  getFriendRelation(viewerUid: string, targetUid: string): FriendRelationDTO {
    if (!targetUid) return 'none';
    if (viewerUid && viewerUid === targetUid) return 'self';
    const pair = canonicalFriendPair(viewerUid, targetUid);
    if (!pair) return 'none';
    const rows = this.sql
      .exec<{ status: string }>(
        'SELECT status FROM friendships WHERE user_a = ? AND user_b = ? LIMIT 1',
        pair.userA,
        pair.userB
      )
      .toArray();
    if (rows.length === 0) return 'none';
    const st = rows[0].status;
    if (st === 'accepted') return 'friends';
    if (st === 'pending_a_to_b') return pair.callerIsA ? 'outgoing_pending' : 'incoming_pending';
    if (st === 'pending_b_to_a') return pair.callerIsA ? 'incoming_pending' : 'outgoing_pending';
    if (st === 'blocked_by_a') return pair.callerIsA ? 'blocked' : 'blocked_by';
    if (st === 'blocked_by_b') return pair.callerIsA ? 'blocked_by' : 'blocked';
    return 'none';
  }

  areUsersBlocked(uid1: string, uid2: string): boolean {
    const rel = this.getFriendRelation(uid1, uid2);
    return rel === 'blocked' || rel === 'blocked_by';
  }

  getIncomingFriendCount(uid: string): number {
    if (!uid) return 0;
    const row = this.sql
      .exec<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM friendships
          WHERE (user_a = ? AND status = 'pending_b_to_a')
             OR (user_b = ? AND status = 'pending_a_to_b')`,
        uid,
        uid
      )
      .toArray()[0];
    return Math.max(0, Number(row?.cnt) || 0);
  }

  isAuthOrProfileRoute(pathname: string): boolean {
    return (
      pathname === '/api/auth/session' ||
      pathname === '/api/auth/challenge' ||
      pathname === '/api/auth/ws-ticket' ||
      pathname === '/api/auth/register' ||
      pathname === '/api/auth/login' ||
      pathname === '/api/auth/google' ||
      pathname === '/api/auth/logout' ||
      pathname === '/api/profile' ||
      pathname === '/api/profile/match-result' ||
      pathname === '/api/profile/discord-reward' ||
      pathname.startsWith('/api/users/') ||
      pathname === '/api/friends' ||
      pathname === '/api/friends/search' ||
      pathname === '/api/friends/action' ||
      pathname === '/api/mail' ||
      pathname === '/api/mail/action' ||
      pathname === '/api/giftcode/redeem' ||
      pathname === '/api/leaderboard' ||
      pathname === '/api/shop/catalog' ||
      pathname === '/api/shop/unlock' ||
      pathname === '/api/admin/overview' ||
      pathname === '/api/admin/shop' ||
      pathname === '/api/admin/discord' ||
      pathname === '/api/admin/halls' ||
      pathname === '/api/admin/halls/action' ||
      pathname.startsWith('/api/admin/mail/') ||
      pathname === '/api/admin/giftcodes' ||
      pathname.startsWith('/api/admin/giftcodes/') ||
      pathname === '/api/admin/purge-suspects' ||
      pathname === '/api/admin/ips/ban' ||
      pathname.startsWith('/api/admin/ips/') ||
      pathname === '/api/admin/rooms/sweep' ||
      pathname.startsWith('/api/admin/rooms/') ||
      pathname.startsWith('/api/admin/users/')
    );
  }

  async handleRequest(
    request: Request,
    opts: {
      authSecret?: string;
      googleClientId?: string;
      turnstileSiteKey?: string;
      turnstileSecretKey?: string;
      allowedOrigins?: string;
      registerRateLimit?: number;
      getOnlineSnapshot?: () => OnlinePresenceSnapshot;
      getActivityLogs?: () => ActivityLogEntry[];
      getActiveRooms?: () => unknown[];
      resolveUserLiveStatus?: (uid: string) => PublicLiveStatusDTO;
      onFriendEvent?: (ev: {
        kind: 'request' | 'accepted' | 'removed';
        fromUid: string;
        fromName: string;
        targetUid: string;
        targetPendingCount: number;
      }) => void;
      disconnectUserSockets?: (userId: string, reason: string) => void;
      disconnectNetworkSockets?: (netTag: string, reason: string) => void;
      forceCloseRoom?: (code: string, reason?: string) => Promise<{ ok: boolean; code: string }>;
      sweepStaleRooms?: () => Promise<{ checked: number; removed: number; remaining: number }>;
      onShopCatalogUpdated?: (catalog: unknown) => void;
      getHallAdminDetails?: () => Promise<unknown[]>;
      onHallPolicyUpdated?: (policy: WorkerHallAdminPolicy) => Promise<void> | void;
      onHallAdminAction?: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
      discordWebhookUrl?: string;
    }
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const secret = this.getSigningSecret(opts.authSecret);
    const googleClientId = (opts.googleClientId || '').trim();
    const turnstileSiteKey = (opts.turnstileSiteKey || '').trim();
    const turnstileSecretKey = (opts.turnstileSecretKey || '').trim();
    const extraAllowed = (opts.allowedOrigins || '').trim();
    this.activeAllowedOrigins = extraAllowed;
    const originHeader = request.headers.get('Origin') || '';
    const clientIp = request.headers.get('CF-Connecting-IP') || 'local';

    if (originHeader && !isAllowedHttpOrigin(originHeader, url.origin, extraAllowed)) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 403 });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Nguồn truy cập không được phép (Origin rejected).' },
          403,
          undefined,
          extraAllowed
        );
      }
    }
    if (!originHeader && request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
      const authHdr = request.headers.get('Authorization') || '';
      const refHeader = request.headers.get('Referer') || '';
      if (!authHdr.startsWith('Bearer ') && refHeader) {
        let refOrigin = '';
        try {
          refOrigin = new URL(refHeader).origin;
        } catch {
          refOrigin = 'invalid://origin';
        }
        if (!isAllowedHttpOrigin(refOrigin, url.origin, extraAllowed)) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Nguồn truy cập không hợp lệ (Referer rejected).' },
            403,
            undefined,
            extraAllowed
          );
        }
      }
    }

    if (request.method === 'OPTIONS') {
      return this.authJsonResponse(request, { ok: true }, 204, undefined, extraAllowed);
    }

    // 0. Admin Console APIs (strictly restricted to sole admin username: sang_107)
    if (
      pathname === '/api/admin/overview' ||
      pathname === '/api/admin/shop' ||
      pathname === '/api/admin/discord' ||
      pathname === '/api/admin/halls' ||
      pathname === '/api/admin/halls/action' ||
      pathname === '/api/admin/purge-suspects' ||
      pathname === '/api/admin/ips/ban' ||
      pathname.startsWith('/api/admin/ips/') ||
      pathname === '/api/admin/rooms/sweep' ||
      pathname.startsWith('/api/admin/rooms/') ||
      pathname.startsWith('/api/admin/users/')
    ) {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!caller || caller.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Chưa đăng nhập.' }, 401);
      }
      const callerIsAdmin = isStrictAdminRow(caller);
      const callerIsCoAdmin = isCoAdminRow(caller);
      const callerPerms: Record<string, boolean> = callerIsAdmin
        ? COADMIN_PERM_KEYS.reduce<Record<string, boolean>>((acc, k) => { acc[k] = true; return acc; }, {})
        : callerIsCoAdmin
        ? (normalizeCoAdminPerms(caller.coadmin_perms) as Record<string, boolean>)
        : {};
      if (!callerIsAdmin && !callerIsCoAdmin) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Chỉ quản trị viên hoặc đồng quản trị mới có quyền truy cập.' },
          403
        );
      }

      const isVerifyRoute = /^\/api\/admin\/users\/[A-Za-z0-9_-]+\/verify$/.test(pathname);
      const isRoleRoute = /^\/api\/admin\/users\/[A-Za-z0-9_-]+\/role$/.test(pathname);
      const isReadOverview = pathname === '/api/admin/overview' && request.method === 'GET';
      const isReadHalls = pathname === '/api/admin/halls' && request.method === 'GET';
      const isCloseRoom =
        (pathname === '/api/admin/rooms/sweep' && request.method === 'POST') ||
        (/^\/api\/admin\/rooms\/[A-Za-z0-9]+$/.test(pathname) && request.method === 'DELETE');

      if (!callerIsAdmin) {
        const allowCoAdmin =
          (isReadOverview && (callerPerms.view_overview || callerPerms.view_users || callerPerms.view_rooms_halls || callerPerms.view_audit_logs)) ||
          (isReadHalls && callerPerms.view_rooms_halls) ||
          (isVerifyRoute && request.method === 'POST' && callerPerms.grant_verified) ||
          (isCloseRoom && callerPerms.close_zombie_rooms);
        if (!allowCoAdmin || isRoleRoute) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Bạn không có quyền thực hiện thao tác quản trị này.' },
            403
          );
        }
      }

      if (pathname === '/api/admin/overview' && request.method === 'GET') {
        const snapshot = opts.getOnlineSnapshot?.() ?? {
          byUid: new Map<string, OnlineUserPresence>(),
          anonymousOnline: 0,
          totalOnline: 0,
          totalInMatch: 0,
        };
        const rows = this.sql
          .exec<UserRow>(
            `SELECT * FROM users WHERE auth_provider != 'guest' ORDER BY updated_at DESC, created_at DESC`
          )
          .toArray();
        const netCounts = new Map<string, number>();
        for (const row of rows) {
          const nt = String(row.last_net_tag || '');
          if (nt && nt !== 'loopback') {
            netCounts.set(nt, (netCounts.get(nt) || 0) + 1);
          }
        }
        let bannedUsers = 0;
        let onlineRegisteredUsers = 0;
        let inMatchRegisteredUsers = 0;

        const users = rows.map((row) => {
          const dto = rowToDTO(row);
          if (dto.isBanned) bannedUsers += 1;
          const live = snapshot.byUid.get(row.id);
          const online = Boolean(live);
          const inMatch = Boolean(live?.inMatch);
          if (online) onlineRegisteredUsers += 1;
          if (inMatch) inMatchRegisteredUsers += 1;
          const netTag = String(row.last_net_tag || '');
          const showPii = callerIsAdmin;
          return {
            ...dto,
            email: showPii ? dto.email : '',
            online,
            inMatch,
            tabs: live?.tabs ?? 0,
            connectedAt: live?.connectedAt ?? null,
            activity: live?.activity ?? null,
            lastActivity: dto.lastActivity ?? null,
            networkTag: showPii ? netTag : '',
            subnetTag: showPii ? String(row.last_subnet_tag || '') : '',
            ipHint: showPii ? String(row.last_ip_hint || '') : '',
            sameNetUsers: showPii && netTag && netTag !== 'loopback' ? netCounts.get(netTag) || 1 : 0,
          };
        });

        users.sort((a, b) => {
          const rank = (u: { online: boolean; inMatch: boolean; isAdmin: boolean }) =>
            u.inMatch ? 3 : u.online ? 2 : u.isAdmin ? 1 : 0;
          const rd = rank(b) - rank(a);
          if (rd !== 0) return rd;
          return (b.lastSeenAt || b.updatedAt) - (a.lastSeenAt || a.updatedAt);
        });

        const rooms = opts.getActiveRooms?.() ?? [];
        const bannedNetworks = this.sql
          .exec<{ net_tag: string; kind: string; hint: string; reason: string; created_at: number }>(
            'SELECT net_tag, kind, hint, reason, created_at FROM banned_networks ORDER BY created_at DESC LIMIT 100'
          )
          .toArray()
          .map((n) => ({
            netTag: n.net_tag,
            kind: n.kind,
            hint: n.hint,
            reason: n.reason,
            createdAt: n.created_at,
          }));
        const auditLogs = this.sql
          .exec<{ actor: string; action: string; target_id: string; detail: string; created_at: number }>(
            'SELECT actor, action, target_id, detail, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 30'
          )
          .toArray()
          .map((l) => ({
            actor: l.actor,
            action: l.action,
            targetId: l.target_id,
            detail: l.detail,
            createdAt: l.created_at,
          }));
        return this.authJsonResponse(request, {
          ok: true,
          summary: {
            totalUsers: users.length,
            onlineUsers: Math.max(snapshot.totalOnline, onlineRegisteredUsers),
            onlineRegisteredUsers,
            inMatchUsers: Math.max(snapshot.totalInMatch, inMatchRegisteredUsers),
            anonymousOnline: snapshot.anonymousOnline,
            bannedUsers,
            bannedNetworksCount: bannedNetworks.length,
            activeRooms: rooms.length,
          },
          callerRole: rowRole(caller),
          callerPerms,
          users: callerIsAdmin || callerPerms.view_users || callerPerms.grant_verified ? users : [],
          rooms: callerIsAdmin || callerPerms.view_rooms_halls ? rooms : [],
          bannedNetworks: callerIsAdmin ? bannedNetworks : [],
          auditLogs: callerIsAdmin || callerPerms.view_audit_logs ? auditLogs : [],
          activityLogs: callerIsAdmin || callerPerms.view_overview || callerPerms.view_users ? (opts.getActivityLogs?.() ?? []) : [],
          shopCatalog: callerIsAdmin ? this.getShopCatalog() : undefined,
          hallPolicy: callerIsAdmin || callerPerms.view_rooms_halls ? this.getHallAdminPolicy() : undefined,
          discordWebhook: callerIsAdmin
            ? getDiscordWebhookStatus(opts.discordWebhookUrl, this.isDiscordWebhookEnabled())
            : undefined,
          serverTime: Date.now(),
        });
      }

      if (pathname === '/api/admin/discord' && request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextEnabled = this.setDiscordWebhookEnabled(Boolean(body.enabled));
        this.recordAuditLog(
          caller.username || caller.id,
          'toggle_discord',
          'discord_webhook',
          nextEnabled ? 'Enabled Discord room invite webhook' : 'Disabled Discord room invite webhook'
        );
        return this.authJsonResponse(request, {
          ok: true,
          discordWebhook: getDiscordWebhookStatus(opts.discordWebhookUrl, nextEnabled),
        });
      }

      if (pathname === '/api/admin/shop' && request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextCatalog = this.saveShopCatalog(body.shopCatalog ?? body);
        this.recordAuditLog(
          caller.username || caller.id,
          'update_shop',
          'shop_catalog',
          'Updated item base prices and discount rates'
        );
        opts.onShopCatalogUpdated?.(nextCatalog);
        return this.authJsonResponse(request, {
          ok: true,
          shopCatalog: nextCatalog,
        });
      }

      if (pathname === '/api/admin/halls' && request.method === 'GET') {
        const halls = (await opts.getHallAdminDetails?.()) ?? [];
        return this.authJsonResponse(request, {
          ok: true,
          policy: this.getHallAdminPolicy(),
          halls,
          serverTime: Date.now(),
        });
      }

      if (pathname === '/api/admin/halls' && request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextPolicy = this.saveHallAdminPolicy(body.policy ?? body);
        this.recordAuditLog(
          caller.username || caller.id,
          'update_halls_policy',
          'halls',
          `auto=${nextPolicy.autoScaleEnabled ? 'on' : 'off'}, threshold=${nextPolicy.unlockThresholdPct}%, max=${nextPolicy.maxPlayersPerHall}`
        );
        await opts.onHallPolicyUpdated?.(nextPolicy);
        const halls = (await opts.getHallAdminDetails?.()) ?? [];
        return this.authJsonResponse(request, {
          ok: true,
          policy: nextPolicy,
          halls,
          serverTime: Date.now(),
        });
      }

      if (pathname === '/api/admin/halls/action' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const action = String(body.action || '').trim();
        const hallId = String(body.hallId || '').trim();
        const result = (await opts.onHallAdminAction?.(body)) ?? { ok: false, error: 'Hành động không hợp lệ.' };
        if (result.ok) {
          this.recordAuditLog(
            caller.username || caller.id,
            `hall_${action || 'action'}`,
            hallId || 'all',
            String(result.detail || action).slice(0, 180)
          );
        }
        const halls = (await opts.getHallAdminDetails?.()) ?? [];
        return this.authJsonResponse(
          request,
          {
            ok: Boolean(result.ok),
            ...result,
            policy: this.getHallAdminPolicy(),
            halls,
          },
          result.ok ? 200 : 400
        );
      }

      if (pathname === '/api/admin/ips/ban' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const targetUid = String(body.userId || '').trim();
        const scope = body.scope === 'subnet' ? 'subnet' : 'net';
        let netTag = String(body.netTag || '').trim().slice(0, 32);
        let hint = String(body.hint || '').trim().slice(0, 32);
        if (!netTag && targetUid) {
          const tRow = this.getUserById(targetUid);
          if (tRow) {
            netTag = scope === 'subnet' ? String(tRow.last_subnet_tag || '') : String(tRow.last_net_tag || '');
            hint = String(tRow.last_ip_hint || '');
          }
        }
        if (!netTag || netTag === 'loopback') {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Không có địa chỉ mạng IP hợp lệ để chặn.' },
            400
          );
        }
        const reason = String(body.reason ?? 'Chặn IP do buff bẩn / spam tài khoản')
          .replace(/[\r\n\t<>]/g, '')
          .trim()
          .slice(0, 120);
        const now = Date.now();
        this.sql.exec(
          'INSERT OR REPLACE INTO banned_networks (net_tag, kind, hint, reason, created_at) VALUES (?, ?, ?, ?, ?)',
          netTag,
          scope,
          hint || 'net',
          reason,
          now
        );
        const banUsers = body.banUsers !== false;
        let bannedAccounts = 0;
        if (banUsers) {
          const matching = this.sql
            .exec<UserRow>(
              "SELECT * FROM users WHERE auth_provider != 'guest' AND (last_net_tag = ? OR last_subnet_tag = ?)",
              netTag,
              netTag
            )
            .toArray();
          for (const u of matching) {
            if (isStrictAdminRow(u)) continue;
            const nextTv = Math.max(1, Number(u.token_version) || 1) + 1;
            this.sql.exec(
              'UPDATE users SET is_banned = 1, ban_reason = ?, token_version = ?, updated_at = ? WHERE id = ?',
              reason,
              nextTv,
              now,
              u.id
            );
            opts.disconnectUserSockets?.(u.id, `Mạng IP bị chặn: ${reason}`);
            bannedAccounts += 1;
          }
          if (bannedAccounts > 0) this.invalidateLeaderboardCache();
        }
        opts.disconnectNetworkSockets?.(netTag, `Mạng IP bị quản trị viên chặn: ${reason}`);
        this.recordAuditLog(caller.username || caller.id, 'ban_ip', netTag, `scope=${scope}, accountsBanned=${bannedAccounts}`);
        return this.authJsonResponse(request, { ok: true, netTag, bannedAccounts });
      }

      const ipUnbanMatch = pathname.match(/^\/api\/admin\/ips\/([A-Za-z0-9_-]+)$/);
      if (ipUnbanMatch && request.method === 'DELETE') {
        const netTag = ipUnbanMatch[1];
        this.sql.exec('DELETE FROM banned_networks WHERE net_tag = ?', netTag);
        this.recordAuditLog(caller.username || caller.id, 'unban_ip', netTag, 'Unbanned network tag');
        return this.authJsonResponse(request, { ok: true, netTag });
      }

      if (pathname === '/api/admin/purge-suspects' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const mode =
          body.mode === 'prefix' ? 'prefix' : body.mode === 'network' ? 'network' : 'zero_clones';
        const action =
          body.action === 'ban' ? 'ban' : body.action === 'reset_rank' ? 'reset_rank' : 'delete';
        const prefix = String(body.prefix || '').trim().toLowerCase().slice(0, 24);
        const netTag = String(body.netTag || '').trim().slice(0, 32);
        const reason = String(body.reason ?? 'Xử lý hàng loạt tài khoản buff bẩn / bot')
          .replace(/[\r\n\t<>]/g, '')
          .trim()
          .slice(0, 120);
        if (mode === 'prefix' && prefix.length < 2) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Tiền tố lọc cần tối thiểu 2 ký tự (ví dụ: rb0 hoặc rk0).' },
            400
          );
        }
        if (mode === 'network' && (!netTag || netTag === 'loopback')) {
          return this.authJsonResponse(request, { ok: false, error: 'Thiếu mã mạng IP hợp lệ.' }, 400);
        }

        const all = this.sql
          .exec<UserRow>("SELECT * FROM users WHERE auth_provider != 'guest'")
          .toArray();
        const targets = all.filter((u) => {
          if (isStrictAdminRow(u)) return false;
          if (mode === 'prefix') {
            const un = String(u.username || '').toLowerCase();
            const dn = String(u.display_name || '').toLowerCase();
            return un.startsWith(prefix) || dn.startsWith(prefix);
          }
          if (mode === 'network') {
            return u.last_net_tag === netTag || u.last_subnet_tag === netTag;
          }
          return (
            Number(u.matches_played || 0) <= 1 &&
            Number(u.wins || 0) === 0 &&
            Number(u.rank_wins || 0) === 0 &&
            sanitizeRankPoints(u.rank_points) === 0
          );
        });

        const now = Date.now();
        for (const u of targets) {
          if (action === 'delete') {
            opts.disconnectUserSockets?.(u.id, 'Tài khoản bot/clone đã bị quản trị viên dọn dẹp.');
            this.sql.exec('DELETE FROM users WHERE id = ?', u.id);
          } else if (action === 'ban') {
            const nextTv = Math.max(1, Number(u.token_version) || 1) + 1;
            this.sql.exec(
              'UPDATE users SET is_banned = 1, ban_reason = ?, token_version = ?, updated_at = ? WHERE id = ?',
              reason,
              nextTv,
              now,
              u.id
            );
            opts.disconnectUserSockets?.(u.id, `Tài khoản bị khóa: ${reason}`);
          } else {
            this.sql.exec(
              'UPDATE users SET rank_points = 0, rank_wins = 0, rank_losses = 0, updated_at = ? WHERE id = ?',
              now,
              u.id
            );
          }
        }
        if (targets.length > 0) this.invalidateLeaderboardCache();
        this.recordAuditLog(
          caller.username || caller.id,
          `purge_${mode}_${action}`,
          mode === 'prefix' ? prefix : mode === 'network' ? netTag : 'zero_clones',
          `affected=${targets.length}`
        );
        return this.authJsonResponse(request, { ok: true, affectedCount: targets.length });
      }

      if (pathname === '/api/admin/rooms/sweep' && request.method === 'POST') {
        const result = (await opts.sweepStaleRooms?.()) ?? { checked: 0, removed: 0, remaining: 0 };
        this.recordAuditLog(caller.username || caller.id, 'sweep_rooms', 'all', `checked=${result.checked}, removed=${result.removed}`);
        return this.authJsonResponse(request, { ok: true, ...result });
      }

      const roomAdminMatch = pathname.match(/^\/api\/admin\/rooms\/([A-Za-z0-9]+)$/);
      if (roomAdminMatch && request.method === 'DELETE') {
        const code = roomAdminMatch[1].toUpperCase().slice(0, 10);
        const result = (await opts.forceCloseRoom?.(code, 'Quản trị viên đã đóng bàn này.')) ?? {
          ok: true,
          code,
        };
        this.recordAuditLog(caller.username || caller.id, 'close_room', code, 'Force-closed public room');
        return this.authJsonResponse(request, { ok: result.ok, code: result.code });
      }

      const userMatch = pathname.match(/^\/api\/admin\/users\/([A-Za-z0-9_-]+)(?:\/(kick|verify|role))?$/);
      if (!userMatch) {
        return this.authJsonResponse(request, { ok: false, error: 'Đường dẫn quản trị không hợp lệ.' }, 404);
      }
      const targetId = userMatch[1];
      const subAction = userMatch[2] || '';
      const target = this.getUserById(targetId);
      if (!target || target.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Không tìm thấy tài khoản.' }, 404);
      }
      const targetIsAdmin = isStrictAdminRow(target);

      if (subAction === 'verify' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextVerified = body.verified ? 1 : 0;
        const now = Date.now();
        this.sql.exec(
          'UPDATE users SET is_verified = ?, updated_at = ? WHERE id = ?',
          nextVerified,
          now,
          target.id
        );
        this.invalidateLeaderboardCache();
        this.recordAuditLog(
          caller.username || caller.id,
          nextVerified ? 'grant_verified' : 'revoke_verified',
          target.id,
          target.username || target.display_name
        );
        const updated: UserRow = { ...target, is_verified: nextVerified, updated_at: now };
        return this.authJsonResponse(request, { ok: true, user: rowToDTO(updated) });
      }

      if (subAction === 'role' && request.method === 'POST') {
        if (!callerIsAdmin) {
          return this.authJsonResponse(request, { ok: false, error: 'Chỉ quản trị viên mới có quyền quản lý đồng quản trị.' }, 403);
        }
        if (targetIsAdmin) {
          return this.authJsonResponse(request, { ok: false, error: 'Không thể thay đổi vai trò của quản trị viên.' }, 400);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextRole = body.role === 'coadmin' ? 'coadmin' : 'player';
        const nextPermsObj = nextRole === 'coadmin' ? normalizeCoAdminPerms(body.perms ?? target.coadmin_perms) : {};
        const nextPermsJson = nextRole === 'coadmin' ? JSON.stringify(nextPermsObj) : '';
        const shouldKick = Boolean(body.kick);
        const nextTv = Math.max(1, Number(target.token_version) || 1) + (shouldKick ? 1 : 0);
        const now = Date.now();
        this.sql.exec(
          'UPDATE users SET role = ?, coadmin_perms = ?, token_version = ?, updated_at = ? WHERE id = ?',
          nextRole,
          nextPermsJson,
          nextTv,
          now,
          target.id
        );
        this.invalidateLeaderboardCache();
        if (shouldKick) {
          opts.disconnectUserSockets?.(
            target.id,
            nextRole === 'player'
              ? 'Quyền đồng quản trị của bạn đã bị thu hồi.'
              : 'Quyền truy cập của bạn đã được cập nhật. Vui lòng đăng nhập lại.'
          );
        }
        this.recordAuditLog(
          caller.username || caller.id,
          nextRole === 'coadmin' ? 'set_coadmin' : shouldKick ? 'kick_coadmin' : 'revoke_coadmin',
          target.id,
          `${target.username || target.display_name} -> ${nextRole}`
        );
        const updated: UserRow = {
          ...target,
          role: nextRole,
          coadmin_perms: nextPermsJson,
          token_version: nextTv,
          updated_at: now,
        };
        return this.authJsonResponse(request, { ok: true, user: rowToDTO(updated) });
      }

      if (subAction === 'kick' && request.method === 'POST') {
        if (targetIsAdmin) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Không thể thu hồi phiên của quản trị viên duy nhất.' },
            400
          );
        }
        const nextTv = Math.max(1, Number(target.token_version) || 1) + 1;
        const now = Date.now();
        this.sql.exec(
          'UPDATE users SET token_version = ?, updated_at = ? WHERE id = ?',
          nextTv,
          now,
          target.id
        );
        opts.disconnectUserSockets?.(target.id, 'Quản trị viên đã đăng xuất phiên hoạt động của bạn.');
        this.recordAuditLog(caller.username || caller.id, 'kick_user', target.id, target.username || target.display_name);
        return this.authJsonResponse(request, { ok: true, id: target.id });
      }

      if (!subAction && request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const nextName =
          body.displayName !== undefined
            ? sanitizeDisplayName(body.displayName, target.display_name)
            : target.display_name;
        if (!targetIsAdmin && isReservedAdminDisplayName(nextName)) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.' },
            409
          );
        }
        const nextNameNorm = normalizeDisplayNameKey(nextName);
        if (
          this.sql
            .exec<{ id: string }>(
              "SELECT id FROM users WHERE auth_provider != 'guest' AND display_name_norm = ? AND id != ? LIMIT 1",
              nextNameNorm,
              target.id
            )
            .toArray()[0]
        ) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.' },
            409
          );
        }
        const nextChamp =
          body.selectedChampion !== undefined
            ? sanitizeChampion(body.selectedChampion, sanitizeChampion(target.selected_champion))
            : sanitizeChampion(target.selected_champion);
        const nextMatches =
          body.matchesPlayed !== undefined
            ? Math.max(0, Math.min(999_999, Math.trunc(Number(body.matchesPlayed) || 0)))
            : Number(target.matches_played) || 0;
        const rawWins =
          body.wins !== undefined
            ? Math.max(0, Math.min(999_999, Math.trunc(Number(body.wins) || 0)))
            : Number(target.wins) || 0;
        const nextWins = Math.min(nextMatches, rawWins);
        const nextHighRun =
          body.highRun !== undefined
            ? Math.max(0, Math.min(999, Math.trunc(Number(body.highRun) || 0)))
            : Number(target.high_run) || 0;
        const resetRank = body.resetRank === true;
        const nextCoins =
          body.coins !== undefined
            ? sanitizeCoins(body.coins)
            : target.coins === null || target.coins === undefined
            ? INITIAL_COINS
            : sanitizeCoins(target.coins);
        const nextRankPoints = resetRank
          ? 0
          : body.rankPoints !== undefined
          ? sanitizeRankPoints(body.rankPoints)
          : sanitizeRankPoints(target.rank_points);
        const nextRankWins = resetRank
          ? 0
          : body.rankWins !== undefined
          ? Math.max(0, Math.min(999_999, Math.trunc(Number(body.rankWins) || 0)))
          : Math.max(0, Number(target.rank_wins) || 0);
        const nextRankLosses = resetRank
          ? 0
          : body.rankLosses !== undefined
          ? Math.max(0, Math.min(999_999, Math.trunc(Number(body.rankLosses) || 0)))
          : Math.max(0, Number(target.rank_losses) || 0);

        let nextBanned = Number(target.is_banned) === 1 ? 1 : 0;
        let nextBanReason = String(target.ban_reason || '');
        if (typeof body.isBanned === 'boolean') {
          if (body.isBanned && targetIsAdmin) {
            return this.authJsonResponse(
              request,
              { ok: false, error: 'Không thể khóa tài khoản quản trị viên duy nhất.' },
              400
            );
          }
          nextBanned = body.isBanned ? 1 : 0;
          nextBanReason = body.isBanned
            ? String(body.banReason ?? '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 120)
            : '';
        } else if (body.banReason !== undefined && nextBanned === 1) {
          nextBanReason = String(body.banReason ?? '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 120);
        }

        let nextPasswordHash = target.password_hash || '';
        let passwordChanged = false;
        if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
          if (body.newPassword.length < 6 || body.newPassword.length > 64) {
            return this.authJsonResponse(
              request,
              { ok: false, error: 'Mật khẩu mới cần từ 6 đến 64 ký tự.' },
              400
            );
          }
          nextPasswordHash = await hashPasswordPBKDF2(body.newPassword);
          passwordChanged = true;
        }

        const wasBanned = Number(target.is_banned) === 1;
        const shouldBumpToken = (!wasBanned && nextBanned === 1) || (passwordChanged && !targetIsAdmin);
        const nextTv = Math.max(1, Number(target.token_version) || 1) + (shouldBumpToken ? 1 : 0);
        const nextUnlockedCuesJson = JSON.stringify(
          permanent(target,'cue',nextRankPoints)
        );
        const now = Date.now();

        this.sql.exec(
          `UPDATE users
              SET display_name = ?, display_name_norm = ?, selected_champion = ?, matches_played = ?, wins = ?, high_run = ?,
                  coins = ?, rank_points = ?, rank_wins = ?, rank_losses = ?, unlocked_cues = ?,
                  is_banned = ?, ban_reason = ?, password_hash = ?, token_version = ?, updated_at = ?
            WHERE id = ?`,
          nextName,
          nextNameNorm,
          nextChamp,
          nextMatches,
          nextWins,
          nextHighRun,
          nextCoins,
          nextRankPoints,
          nextRankWins,
          nextRankLosses,
          nextUnlockedCuesJson,
          nextBanned,
          nextBanReason,
          nextPasswordHash,
          nextTv,
          now,
          target.id
        );
        this.invalidateLeaderboardCache();

        if (!wasBanned && nextBanned === 1) {
          const msg = nextBanReason
            ? `Tài khoản của bạn đã bị khóa: ${nextBanReason}`
            : 'Tài khoản của bạn đã bị quản trị viên khóa.';
          opts.disconnectUserSockets?.(target.id, msg);
        } else if (passwordChanged && !targetIsAdmin) {
          opts.disconnectUserSockets?.(
            target.id,
            'Quản trị viên đã đặt lại mật khẩu. Vui lòng đăng nhập lại.'
          );
        }
        this.recordAuditLog(
          caller.username || caller.id,
          resetRank ? 'reset_rank' : nextBanned && !wasBanned ? 'ban_user' : !nextBanned && wasBanned ? 'unban_user' : 'edit_user',
          target.id,
          `rp=${nextRankPoints}, coins=${nextCoins}, banned=${nextBanned}`
        );

        const updated: UserRow = {
          ...target,
          display_name: nextName,
          selected_champion: nextChamp,
          matches_played: nextMatches,
          wins: nextWins,
          high_run: nextHighRun,
          coins: nextCoins,
          rank_points: nextRankPoints,
          rank_wins: nextRankWins,
          rank_losses: nextRankLosses,
          is_banned: nextBanned,
          ban_reason: nextBanReason,
          password_hash: nextPasswordHash,
          token_version: nextTv,
          updated_at: now,
        };
        return this.authJsonResponse(request, { ok: true, user: rowToDTO(updated) });
      }

      if (!subAction && request.method === 'DELETE') {
        if (targetIsAdmin) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Không thể xóa tài khoản quản trị viên duy nhất.' },
            400
          );
        }
        opts.disconnectUserSockets?.(target.id, 'Tài khoản của bạn đã bị quản trị viên xóa.');
        this.sql.exec('DELETE FROM users WHERE id = ?', target.id);
        this.invalidateLeaderboardCache();
        this.recordAuditLog(caller.username || caller.id, 'delete_user', target.id, target.username || target.display_name);
        return this.authJsonResponse(request, { ok: true, deletedId: target.id });
      }

      return this.authJsonResponse(request, { ok: false, error: 'Method not allowed' }, 405);
    }

    // 1. GET /api/auth/session (or GET /api/profile)
    if (
      (pathname === '/api/auth/session' || pathname === '/api/profile') &&
      request.method === 'GET'
    ) {
      const existing = await this.resolveAuthenticatedUser(request, secret, { allowBanned: true });
      if (!existing || existing.auth_provider === 'guest') {
        return this.authJsonResponse(request, {
          ok: true,
          authenticated: false,
          user: null,
          googleClientId,
          shopCatalog: this.getShopCatalog(),
        });
      }
      if (Number(existing.is_banned) === 1) {
        const reason = String(existing.ban_reason || '').trim();
        return this.authJsonResponse(
          request,
          {
            ok: true,
            authenticated: false,
            banned: true,
            error: reason
              ? `Tài khoản đã bị khóa: ${reason}`
              : 'Tài khoản đã bị quản trị viên khóa.',
            user: null,
            googleClientId,
          },
          200,
          ''
        );
      }
      const now = Date.now();
      const prevSeen = Number(existing.last_seen_at) || 0;
      if (now - prevSeen >= 15 * 60_000) {
        this.sql.exec('UPDATE users SET last_seen_at = ? WHERE id = ?', now, existing.id);
        existing.last_seen_at = now;
      }
      const tv = Math.max(1, Number(existing.token_version) || 1);
      const [token, wsTicket] = await Promise.all([
        issueSessionToken(existing.id, secret, tv),
        issueWsTicket(existing.id, secret, tv),
      ]);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(existing),
          wsTicket,
          googleClientId,
          shopCatalog: this.getShopCatalog(),
        },
        200,
        token
      );
    }

    // 1b. GET/POST /api/auth/ws-ticket — short-lived WebSocket authentication ticket
    if (pathname === '/api/auth/ws-ticket' && (request.method === 'GET' || request.method === 'POST')) {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(
          request,
          { ok: true, authenticated: false, wsTicket: '' },
          200,
          undefined,
          extraAllowed
        );
      }
      const ticket = await issueWsTicket(user.id, secret, Number(user.token_version) || 1);
      return this.authJsonResponse(
        request,
        { ok: true, authenticated: true, wsTicket: ticket },
        200,
        undefined,
        extraAllowed
      );
    }

    // 1c. GET /api/auth/challenge — HMAC Proof-of-Work challenge (+ optional Turnstile site key) for account registration
    if (pathname === '/api/auth/challenge' && request.method === 'GET') {
      const net = await this.inspectNetwork(clientIp, secret);
      if (net.banned) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: net.banReason
              ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
              : 'Mạng IP của bạn đã bị quản trị viên chặn.',
          },
          403
        );
      }
      const ch = await this.issueRegChallenge(net.netTag, secret, 12);
      return this.authJsonResponse(request, {
        ok: true,
        ...ch,
        turnstileSiteKey,
      });
    }

    // 2. POST /api/auth/register — create username + PBKDF2-hashed password account
    if (pathname === '/api/auth/register' && request.method === 'POST') {
      const net = await this.inspectNetwork(clientIp, secret);
      if (net.banned) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: net.banReason
              ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
              : 'Mạng IP của bạn đã bị quản trị viên chặn.',
          },
          403,
          undefined,
          extraAllowed
        );
      }

      const regKey = `reg:${net.netTag}`;
      const regDailyKey = `reg24h:${net.netTag}`;
      const regSubnetKey = `regsub:${net.subnetTag}`;
      const regAttemptKey = `reg_att:${net.netTag}`;
      const regLimit = Math.max(
        1,
        Math.trunc(Number(opts.registerRateLimit) || (net.isLoopback ? 8 : REGISTER_MAX_PER_IP))
      );
      if (
        !this.checkRateLimit(regKey, regLimit) ||
        (!net.isLoopback && !this.checkRateLimit(regDailyKey, REGISTER_MAX_PER_IP_24H)) ||
        (!net.isLoopback && !this.checkRateLimit(regSubnetKey, REGISTER_MAX_PER_SUBNET_1H)) ||
        !this.checkRateLimit(regAttemptKey, REGISTER_ATTEMPTS_PER_IP)
      ) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: 'Bạn đã tạo quá nhiều tài khoản từ mạng IP này. Vui lòng thử lại sau.',
          },
          429,
          undefined,
          extraAllowed
        );
      }
      this.recordFailure(regAttemptKey, REGISTER_WINDOW_MS);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const challengeToken = String(body.challengeToken ?? '').trim();
      const challengeNonce = String(body.challengeNonce ?? '').trim();
      const okPow = await this.verifyRegChallenge(challengeToken, challengeNonce, net.netTag, secret);
      if (!okPow) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Phiên xác thực chống bot không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.' },
          400,
          undefined,
          extraAllowed
        );
      }
      const turnstileToken = String(body.turnstileToken ?? '').trim();
      const okTurnstile = await this.verifyTurnstileIfConfigured(turnstileSecretKey, turnstileToken, clientIp);
      if (!okTurnstile) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Xác thực Turnstile thất bại. Vui lòng thử lại.' },
          403,
          undefined,
          extraAllowed
        );
      }

      const username = normalizeUsername(body.username);
      const password = String(body.password ?? '');
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 120);

      if (!USERNAME_REGEX.test(username)) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: 'Tên tài khoản cần từ 3–24 ký tự (chữ thường a-z, số 0-9, dấu chấm hoặc gạch dưới).',
          },
          400
        );
      }
      if (!isValidEmail(email)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Địa chỉ email không hợp lệ.' },
          400
        );
      }
      if (password.length < 6 || password.length > 64) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Mật khẩu cần từ 6 đến 64 ký tự.' },
          400
        );
      }
      const displayName = sanitizeDisplayName(body.displayName || username, username);
      if (
        (isReservedAdminDisplayName(displayName) || isReservedAdminDisplayName(username)) &&
        !this.isUsernameAllowedReservedAdminName(username)
      ) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên tài khoản hoặc tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.' },
          409
        );
      }
      if (this.getUserByUsername(username)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên tài khoản này đã có người đăng ký.' },
          409
        );
      }
      const displayNameNorm = normalizeDisplayNameKey(displayName);
      if (
        this.sql
          .exec<{ id: string }>(
            "SELECT id FROM users WHERE auth_provider != 'guest' AND display_name_norm = ? LIMIT 1",
            displayNameNorm
          )
          .toArray()[0]
      ) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.' },
          409
        );
      }

      const passwordHash = await hashPasswordPBKDF2(password);
      const selectedChampion = sanitizeChampion(body.selectedChampion, 'redflame');
      const now = Date.now();
      this.recordFailure(regKey, REGISTER_WINDOW_MS);
      if (!net.isLoopback) {
        this.recordFailure(regDailyKey, 24 * 3600_000);
        this.recordFailure(regSubnetKey, 3600_000);
      }

      const currentSessionUser = await this.resolveAuthenticatedUser(request, secret);
      let finalUser: UserRow;

      if (currentSessionUser && currentSessionUser.auth_provider === 'guest') {
        this.sql.exec(
          `UPDATE users
             SET username = ?, password_hash = ?, email = ?, display_name = ?, display_name_norm = ?,
                 selected_champion = ?, auth_provider = 'local',
                 last_net_tag = ?, last_subnet_tag = ?, last_ip_hint = ?, last_seen_at = ?, updated_at = ?
           WHERE id = ?`,
          username,
          passwordHash,
          email,
          displayName,
          displayNameNorm,
          selectedChampion,
          net.netTag,
          net.subnetTag,
          net.ipHint,
          now,
          now,
          currentSessionUser.id
        );
        finalUser = {
          ...currentSessionUser,
          username,
          password_hash: passwordHash,
          email,
          display_name: displayName,
          selected_champion: selectedChampion,
          auth_provider: 'local',
          last_net_tag: net.netTag,
          last_subnet_tag: net.subnetTag,
          last_ip_hint: net.ipHint,
          is_banned: 0,
          ban_reason: '',
          token_version: Math.max(1, Number(currentSessionUser.token_version) || 1),
          last_seen_at: now,
          updated_at: now,
        };
      } else {
        const rawChamp = sanitizeChampion(body.selectedChampion, 'redflame');
        const selectedChampion = FREE_CHAMPIONS.includes(rawChamp) ? rawChamp : 'redflame';
        const now = Date.now();
        const unlockedJson = JSON.stringify(FREE_CHAMPIONS);

        const id = `u_${randomHex(12)}`;
        this.sql.exec(
          `INSERT INTO users (
            id, username, password_hash, google_sub, email, display_name, display_name_norm, avatar_url,
            selected_champion, auth_provider, matches_played, wins, high_run,
            coins, rank_points, rank_wins, rank_losses, unlocked_champions, ai_reward_day, ai_reward_count,
            last_net_tag, last_subnet_tag, last_ip_hint,
            is_banned, ban_reason, token_version, last_seen_at, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, '', ?, 'local', 0, 0, 0, ?, 0, 0, 0, ?, '', 0, ?, ?, ?, 0, '', 1, ?, ?, ?)`,
          id,
          username,
          passwordHash,
          email,
          displayName,
          displayNameNorm,
          selectedChampion,
          INITIAL_COINS,
          unlockedJson,
          net.netTag,
          net.subnetTag,
          net.ipHint,
          now,
          now,
          now
        );
        let referredById = '';
        const refUsername = normalizeUsername(body.referredBy);
        if (refUsername && refUsername !== username) {
          const refRow = this.sql
            .exec('SELECT * FROM users WHERE LOWER(username) = ? LIMIT 1', refUsername)
            .toArray()[0] as UserRow | undefined;
          const sameNet =
            !net.isLoopback &&
            refRow &&
            ((refRow.last_net_tag && refRow.last_net_tag === net.netTag) ||
              (refRow.last_subnet_tag && refRow.last_subnet_tag === net.subnetTag));
          if (
            refRow &&
            refRow.id !== id &&
            Number(refRow.is_banned) !== 1 &&
            Number(refRow.referral_reward_claimed_at) === 0 &&
            !sameNet
          ) {
            referredById = refRow.id;
            const nextRefCoins = sanitizeCoins((Number(refRow.coins) || 0) + 500);
            this.sql.exec(
              'UPDATE users SET coins = ?, referral_reward_claimed_at = ?, referral_count = COALESCE(referral_count, 0) + 1, updated_at = ? WHERE id = ? AND COALESCE(referral_reward_claimed_at, 0) = 0',
              nextRefCoins,
              now,
              now,
              refRow.id
            );
            this.sql.exec('UPDATE users SET referred_by = ? WHERE id = ?', refRow.id, id);
          }
        }
        finalUser = {
          id,
          username,
          password_hash: passwordHash,
          google_sub: null,
          email,
          display_name: displayName,
          display_name_norm: displayNameNorm,
          role: 'player',
          coadmin_perms: '',
          is_verified: 0,
          avatar_url: '',
          selected_champion: selectedChampion,
          auth_provider: 'local',
          matches_played: 0,
          wins: 0,
          high_run: 0,
          coins: INITIAL_COINS,
          rank_points: 0,
          rank_wins: 0,
          rank_losses: 0,
          item_expiries: '{}',
          unlocked_champions: unlockedJson,
          selected_cue: 'classic',
          unlocked_cues: JSON.stringify(FREE_CUES),
          selected_cloth: 'navy',
          unlocked_cloths: JSON.stringify(FREE_CLOTHS),
          ai_reward_day: '',
          ai_reward_count: 0,
          ai_last_match_at: 0,
          recent_match_keys: '',
          last_net_tag: net.netTag,
          last_subnet_tag: net.subnetTag,
          last_ip_hint: net.ipHint,
          last_ranked_at: 0,
          is_banned: 0,
          ban_reason: '',
          token_version: 1,
          discord_reward_claimed_at: 0,
          referral_reward_claimed_at: 0,
          referred_by: referredById,
          referral_count: 0,
          bio: '',
          peak_rank_points: 0,
          mode_stats: null,
          recent_matches: null,
          last_seen_at: now,
          last_activity: '',
          created_at: now,
          updated_at: now,
        };
      }

      const tv = Math.max(1, Number(finalUser.token_version) || 1);
      const [token, wsTicket] = await Promise.all([
        issueSessionToken(finalUser.id, secret, tv),
        issueWsTicket(finalUser.id, secret, tv),
      ]);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(finalUser),
          sessionToken: token,
          wsTicket,
          googleClientId,
        },
        200,
        token
      );
    }

    // 3. POST /api/auth/login — verify username/email + PBKDF2 password
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const net = await this.inspectNetwork(clientIp, secret);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const loginId = String(body.loginId ?? body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const throttleKey = `login:${net.netTag}:${loginId}`;
      const ipSprayKey = `loginip:${net.netTag}`;

      if (!this.checkRateLimit(throttleKey) || !this.checkRateLimit(ipSprayKey, 16)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.' },
          429,
          undefined,
          extraAllowed
        );
      }

      if (!loginId || !password) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Vui lòng nhập tên tài khoản và mật khẩu.' },
          400,
          undefined,
          extraAllowed
        );
      }

      const user = this.getUserByLoginId(loginId);
      if (!user || !user.password_hash) {
        this.recordFailure(throttleKey);
        this.recordFailure(ipSprayKey, 5 * 60_000);
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tài khoản hoặc mật khẩu không chính xác.' },
          401,
          undefined,
          extraAllowed
        );
      }

      const okPass = await verifyPasswordPBKDF2(password, user.password_hash);
      if (!okPass) {
        this.recordFailure(throttleKey);
        this.recordFailure(ipSprayKey, 5 * 60_000);
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tài khoản hoặc mật khẩu không chính xác.' },
          401,
          undefined,
          extraAllowed
        );
      }

      if (net.banned && !isStrictAdminRow(user)) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            banned: true,
            error: net.banReason
              ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
              : 'Mạng IP của bạn đã bị quản trị viên chặn.',
          },
          403,
          undefined,
          extraAllowed
        );
      }

      if (Number(user.is_banned) === 1) {
        const reason = String(user.ban_reason || '').trim();
        return this.authJsonResponse(
          request,
          {
            ok: false,
            banned: true,
            error: reason
              ? `Tài khoản đã bị khóa: ${reason}`
              : 'Tài khoản đã bị quản trị viên khóa.',
          },
          403,
          undefined,
          extraAllowed
        );
      }

      this.clearFailure(throttleKey);
      this.clearFailure(ipSprayKey);
      const now = Date.now();
      this.sql.exec(
        'UPDATE users SET last_net_tag = ?, last_subnet_tag = ?, last_ip_hint = ?, last_seen_at = ? WHERE id = ?',
        net.netTag,
        net.subnetTag,
        net.ipHint,
        now,
        user.id
      );
      user.last_seen_at = now;
      user.last_net_tag = net.netTag;
      user.last_subnet_tag = net.subnetTag;
      user.last_ip_hint = net.ipHint;
      const tv = Math.max(1, Number(user.token_version) || 1);
      const [token, wsTicket] = await Promise.all([
        issueSessionToken(user.id, secret, tv),
        issueWsTicket(user.id, secret, tv),
      ]);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(user),
          sessionToken: token,
          wsTicket,
          googleClientId,
        },
        200,
        token
      );
    }

    // 4. PUT /api/profile — save basic profile (displayName, selectedChampion)
    if (pathname === '/api/profile' && (request.method === 'PUT' || request.method === 'POST')) {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Vui lòng đăng nhập để lưu hồ sơ.' },
          401
        );
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const nextName =
        body.displayName !== undefined
          ? sanitizeDisplayName(body.displayName, user.display_name)
          : user.display_name;
      if (isReservedAdminDisplayName(nextName) && !isStrictAdminRow(user)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.' },
          409
        );
      }
      const nextNameNorm = normalizeDisplayNameKey(nextName);
      if (
        body.displayName !== undefined &&
        nextNameNorm !== normalizeDisplayNameKey(user.display_name || '') &&
        this.sql
          .exec<{ id: string }>(
            "SELECT id FROM users WHERE auth_provider != 'guest' AND display_name_norm = ? AND id != ? LIMIT 1",
            nextNameNorm,
            user.id
          )
          .toArray()[0]
      ) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.' },
          409
        );
      }
      const gear=inventory(user);
      const unlocked=gear.unlockedChampions;
      const requestedChamp =
        body.selectedChampion !== undefined
          ? sanitizeChampion(body.selectedChampion, gear.selectedChampion)
          : gear.selectedChampion;
      if (!unlocked.includes(requestedChamp)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Nhân vật này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.' },
          403
        );
      }
      const nextChamp = requestedChamp;
      const curCue=gear.selectedCue;
      const unlockedCues=gear.unlockedCues;
      const requestedCue =
        body.selectedCue !== undefined ? sanitizeCue(body.selectedCue, curCue) : curCue;
      if (!unlockedCues.includes(requestedCue)) {
        const rankReq = getCueRankRequirement(requestedCue);
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: rankReq
              ? `Cây cơ này là phần thưởng đạt bậc Rank ${rankReq.tierName} (${rankReq.minRankPoints} RP).`
              : 'Cây cơ này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.',
          },
          403
        );
      }
      const nextCue = requestedCue;
      const curCloth=gear.selectedCloth;
      const unlockedCloths=gear.unlockedCloths;
      const requestedCloth =
        body.selectedCloth !== undefined ? sanitizeCloth(body.selectedCloth, curCloth) : curCloth;
      if (!unlockedCloths.includes(requestedCloth)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Mẫu nỉ bàn này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.' },
          403
        );
      }
      const nextCloth = requestedCloth;
      const nextBio = body.bio !== undefined ? sanitizeBio(body.bio) : sanitizeBio(user.bio || '');
      const now = Date.now();

      this.sql.exec(
        'UPDATE users SET display_name = ?, display_name_norm = ?, bio = ?, selected_champion = ?, selected_cue = ?, selected_cloth = ?, last_seen_at = ?, updated_at = ? WHERE id = ?',
        nextName,
        nextNameNorm,
        nextBio,
        nextChamp,
        nextCue,
        nextCloth,
        now,
        now,
        user.id
      );
      this.invalidateLeaderboardCache();

      const updated: UserRow = {
        ...user,
        display_name: nextName,
        bio: nextBio,
        selected_champion: nextChamp,
        selected_cue: nextCue,
        selected_cloth: nextCloth,
        last_seen_at: now,
        updated_at: now,
      };
      const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(updated),
        },
        200,
        token
      );
    }

    // 4a-1. GET /api/users/:idOrHandle — Zero-PII public player card with live presence & friend relation
    if (pathname.startsWith('/api/users/') && request.method === 'GET') {
      const rawRef = decodeURIComponent(pathname.slice('/api/users/'.length)).trim();
      if (!rawRef || rawRef.length > 64) {
        return this.authJsonResponse(request, { ok: false, error: 'Định danh người chơi không hợp lệ.' }, 400);
      }
      const targetRow = rawRef.startsWith('@')
        ? this.getUserByUsername(rawRef.slice(1).toLowerCase())
        : this.getUserById(rawRef) || this.getUserByUsername(rawRef.toLowerCase());
      if (!targetRow || targetRow.auth_provider === 'guest' || Number(targetRow.is_banned) === 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Không tìm thấy hồ sơ cơ thủ này.' }, 404);
      }
      const viewer = await this.resolveAuthenticatedUser(request, secret);
      const viewerUid = viewer && viewer.auth_provider !== 'guest' ? viewer.id : '';
      const dto = rowToDTO(targetRow);
      const relation = viewerUid ? this.getFriendRelation(viewerUid, dto.id) : 'none';
      const isBlockedEither = relation === 'blocked' || relation === 'blocked_by';
      const live: PublicLiveStatusDTO = isBlockedEither
        ? { state: 'offline' }
        : opts.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' };

      return this.authJsonResponse(request, {
        ok: true,
        profile: {
          id: dto.id,
          username: dto.username,
          displayName: dto.displayName,
          bio: dto.bio,
          selectedChampion: dto.selectedChampion,
          selectedCue: dto.selectedCue,
          selectedCloth: dto.selectedCloth,
          isAdmin: dto.isAdmin,
          isCoAdmin: dto.isCoAdmin,
          isVerified: dto.isVerified,
          rankPoints: dto.rankPoints,
          peakRankPoints: dto.peakRankPoints,
          rankWins: dto.rankWins,
          rankLosses: dto.rankLosses,
          matchesPlayed: dto.matchesPlayed,
          wins: dto.wins,
          highRun: dto.highRun,
          modeStats: dto.modeStats,
          collection: {
            champions: dto.unlockedChampions.length,
            totalChampions: Object.keys(CHAMPION_PRICES).length,
            cues: dto.unlockedCues.length,
            totalCues: Object.keys(CUE_PRICES).length,
            cloths: dto.unlockedCloths.length,
            totalCloths: Object.keys(CLOTH_PRICES).length,
          },
          recentMatches: dto.recentMatches.slice(0, 8),
          relation,
          live,
          lastSeenAt: dto.lastSeenAt,
          createdAt: dto.createdAt,
        },
      });
    }

    // 4a-2. GET /api/friends — Single batched overview (friends + incoming/outgoing requests + recent opponents)
    if (pathname === '/api/friends' && request.method === 'GET') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!caller || caller.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Vui lòng đăng nhập để xem bạn bè.' }, 401);
      }
      const myUid = caller.id;
      const relRows = this.sql
        .exec<{ user_a: string; user_b: string; status: string; updated_at: number }>(
          'SELECT user_a, user_b, status, updated_at FROM friendships WHERE user_a = ? OR user_b = ? ORDER BY updated_at DESC LIMIT 260',
          myUid,
          myUid
        )
        .toArray();

      const toFriendCard = (otherRow: UserRow, relation: FriendRelationDTO, updatedAt: number) => {
        const dto = rowToDTO(otherRow);
        const live: PublicLiveStatusDTO =
          relation === 'friends'
            ? opts.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' }
            : { state: 'offline' };
        return {
          id: dto.id,
          username: dto.username,
          displayName: dto.displayName,
          selectedChampion: dto.selectedChampion,
          selectedCue: dto.selectedCue,
          rankPoints: dto.rankPoints,
          isAdmin: dto.isAdmin,
          isCoAdmin: dto.isCoAdmin,
          isVerified: dto.isVerified,
          relation,
          live,
          lastSeenAt: dto.lastSeenAt,
          updatedAt,
        };
      };

      const friends: Array<ReturnType<typeof toFriendCard>> = [];
      const incoming: Array<ReturnType<typeof toFriendCard>> = [];
      const outgoing: Array<ReturnType<typeof toFriendCard>> = [];
      const blockedSet = new Set<string>();

      for (const r of relRows) {
        const isA = r.user_a === myUid;
        const otherUid = isA ? r.user_b : r.user_a;
        if (r.status === 'blocked_by_a' || r.status === 'blocked_by_b') {
          blockedSet.add(otherUid);
          continue;
        }
        const otherRow = this.getUserById(otherUid);
        if (!otherRow || otherRow.auth_provider === 'guest' || Number(otherRow.is_banned) === 1) continue;
        if (r.status === 'accepted') {
          friends.push(toFriendCard(otherRow, 'friends', r.updated_at));
        } else if ((r.status === 'pending_a_to_b' && !isA) || (r.status === 'pending_b_to_a' && isA)) {
          incoming.push(toFriendCard(otherRow, 'incoming_pending', r.updated_at));
        } else if ((r.status === 'pending_a_to_b' && isA) || (r.status === 'pending_b_to_a' && !isA)) {
          outgoing.push(toFriendCard(otherRow, 'outgoing_pending', r.updated_at));
        }
      }

      const liveOrder = (st: PublicLiveStatusDTO['state']) =>
        st === 'lobby' ? 3 : st === 'in_room' ? 2 : st === 'in_match' ? 1 : 0;
      friends.sort((a, b) => {
        const ld = liveOrder(b.live.state) - liveOrder(a.live.state);
        if (ld !== 0) return ld;
        return (b.lastSeenAt || b.updatedAt) - (a.lastSeenAt || a.updatedAt);
      });

      const myRecent = normalizeRecentMatches(caller.recent_matches) as RecentMatchDTO[];
      const seenOpp = new Set<string>();
      const recentOpponents: Array<{
        id: string;
        username: string;
        displayName: string;
        selectedChampion: ValidChampionId;
        rankPoints: number;
        isAdmin: boolean;
        relation: FriendRelationDTO;
        live: PublicLiveStatusDTO;
        lastMode: string;
        lastWon: boolean;
        lastTs: number;
      }> = [];
      for (const m of myRecent) {
        if (!m.oppUid || m.oppUid === myUid || seenOpp.has(m.oppUid) || blockedSet.has(m.oppUid)) continue;
        seenOpp.add(m.oppUid);
        const oppRow = this.getUserById(m.oppUid);
        if (!oppRow || oppRow.auth_provider === 'guest' || Number(oppRow.is_banned) === 1) continue;
        const oppDto = rowToDTO(oppRow);
        const rel = this.getFriendRelation(myUid, oppDto.id);
        recentOpponents.push({
          id: oppDto.id,
          username: oppDto.username,
          displayName: oppDto.displayName,
          selectedChampion: oppDto.selectedChampion,
          rankPoints: oppDto.rankPoints,
          isAdmin: oppDto.isAdmin,
          relation: rel,
          live: opts.resolveUserLiveStatus?.(oppDto.id) ?? { state: 'offline' },
          lastMode: m.mode,
          lastWon: m.won,
          lastTs: m.ts,
        });
      }

      return this.authJsonResponse(request, {
        ok: true,
        friends,
        incoming,
        outgoing,
        recentOpponents,
      });
    }

    // 4a-3. GET /api/friends/search?q=... — Lightweight indexed player lookup (max 10 results)
    if (pathname === '/api/friends/search' && request.method === 'GET') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!caller || caller.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Vui lòng đăng nhập để tìm bạn.' }, 401);
      }
      const rawQ = String(url.searchParams.get('q') || '').trim();
      const cleanQ = (rawQ.startsWith('@') ? rawQ.slice(1) : rawQ).trim().toLowerCase().slice(0, 32);
      if (cleanQ.length < 2) {
        return this.authJsonResponse(request, { ok: true, results: [] });
      }
      const rows = this.sql
        .exec<UserRow>(
          `SELECT * FROM users
            WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0 AND id != ?
              AND (INSTR(LOWER(COALESCE(username, '')), ?) > 0 OR INSTR(LOWER(display_name), ?) > 0)
            ORDER BY CASE WHEN LOWER(COALESCE(username, '')) = ? THEN 0
                          WHEN INSTR(LOWER(COALESCE(username, '')), ?) = 1 THEN 1
                          ELSE 2 END,
                     rank_points DESC
            LIMIT 10`,
          caller.id,
          cleanQ,
          cleanQ,
          cleanQ,
          cleanQ
        )
        .toArray();
      const results = rows
        .map((r) => {
          const dto = rowToDTO(r);
          const rel = this.getFriendRelation(caller.id, dto.id);
          if (rel === 'blocked_by') return null;
          return {
            id: dto.id,
            username: dto.username,
            displayName: dto.displayName,
            selectedChampion: dto.selectedChampion,
            rankPoints: dto.rankPoints,
            isAdmin: dto.isAdmin,
            isCoAdmin: dto.isCoAdmin,
            isVerified: dto.isVerified,
            relation: rel,
            live: rel === 'friends' ? opts.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' } : { state: 'offline' },
          };
        })
        .filter(Boolean);
      return this.authJsonResponse(request, { ok: true, results });
    }

    // 4a-4. POST /api/friends/action — Mutate friendship state & push 0-poll WS friend_event
    if (pathname === '/api/friends/action' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!caller || caller.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Vui lòng đăng nhập để thao tác bạn bè.' }, 401);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const targetUid = String(body.targetUid || '').trim();
      const act = String(body.action || '').trim();
      const pair = canonicalFriendPair(caller.id, targetUid);
      if (!pair) {
        return this.authJsonResponse(request, { ok: false, error: 'Tài khoản đích không hợp lệ.' }, 400);
      }
      const targetRow = this.getUserById(targetUid);
      if (!targetRow || targetRow.auth_provider === 'guest' || Number(targetRow.is_banned) === 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Không tìm thấy người chơi này.' }, 404);
      }

      const rateKey = `friend_act:${caller.id}`;
      if (!this.checkRateLimit(rateKey, 25)) {
        return this.authJsonResponse(request, { ok: false, error: 'Thao tác quá nhanh, vui lòng chờ ít giây.' }, 429);
      }
      this.recordFailure(rateKey, 30_000);

      const curRel = this.getFriendRelation(caller.id, targetUid);
      const now = Date.now();
      let nextRel: FriendRelationDTO = curRel;

      if (act === 'request') {
        if (curRel === 'blocked_by') {
          return this.authJsonResponse(request, { ok: false, error: 'Không thể gửi lời mời kết bạn tới người này.' }, 403);
        }
        if (curRel === 'friends') {
          return this.authJsonResponse(request, { ok: true, relation: 'friends' });
        }
        const myFriendCnt =
          Number(
            this.sql
              .exec<{ cnt: number }>(
                "SELECT COUNT(*) AS cnt FROM friendships WHERE (user_a = ? OR user_b = ?) AND status = 'accepted'",
                caller.id,
                caller.id
              )
              .toArray()[0]?.cnt
          ) || 0;
        if (myFriendCnt >= MAX_FRIENDS_PER_USER) {
          return this.authJsonResponse(
            request,
            { ok: false, error: `Danh sách bạn bè đã đầy (${MAX_FRIENDS_PER_USER} người).` },
            400
          );
        }
        if (curRel === 'incoming_pending') {
          this.sql.exec(
            "UPDATE friendships SET status = 'accepted', updated_at = ? WHERE user_a = ? AND user_b = ?",
            now,
            pair.userA,
            pair.userB
          );
          nextRel = 'friends';
          opts.onFriendEvent?.({
            kind: 'accepted',
            fromUid: caller.id,
            fromName: caller.display_name,
            targetUid,
            targetPendingCount: this.getIncomingFriendCount(targetUid),
          });
        } else if (curRel !== 'outgoing_pending') {
          const outCnt =
            Number(
              this.sql
                .exec<{ cnt: number }>(
                  `SELECT COUNT(*) AS cnt FROM friendships
                    WHERE (user_a = ? AND status = 'pending_a_to_b')
                       OR (user_b = ? AND status = 'pending_b_to_a')`,
                  caller.id,
                  caller.id
                )
                .toArray()[0]?.cnt
            ) || 0;
          if (outCnt >= MAX_PENDING_FRIEND_REQUESTS) {
            return this.authJsonResponse(
              request,
              { ok: false, error: `Bạn đang gửi tối đa ${MAX_PENDING_FRIEND_REQUESTS} lời mời chờ phản hồi.` },
              400
            );
          }
          const st = pair.callerIsA ? 'pending_a_to_b' : 'pending_b_to_a';
          this.sql.exec(
            'INSERT OR REPLACE INTO friendships (user_a, user_b, status, updated_at, created_at) VALUES (?, ?, ?, ?, ?)',
            pair.userA,
            pair.userB,
            st,
            now,
            now
          );
          nextRel = 'outgoing_pending';
          opts.onFriendEvent?.({
            kind: 'request',
            fromUid: caller.id,
            fromName: caller.display_name,
            targetUid,
            targetPendingCount: this.getIncomingFriendCount(targetUid),
          });
        }
      } else if (act === 'accept') {
        if (curRel !== 'incoming_pending') {
          return this.authJsonResponse(request, { ok: false, error: 'Lời mời kết bạn không còn tồn tại.' }, 400);
        }
        this.sql.exec(
          "UPDATE friendships SET status = 'accepted', updated_at = ? WHERE user_a = ? AND user_b = ?",
          now,
          pair.userA,
          pair.userB
        );
        nextRel = 'friends';
        opts.onFriendEvent?.({
          kind: 'accepted',
          fromUid: caller.id,
          fromName: caller.display_name,
          targetUid,
          targetPendingCount: this.getIncomingFriendCount(targetUid),
        });
      } else if (act === 'remove') {
        if (curRel !== 'blocked_by') {
          this.sql.exec('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', pair.userA, pair.userB);
          nextRel = 'none';
          opts.onFriendEvent?.({
            kind: 'removed',
            fromUid: caller.id,
            fromName: caller.display_name,
            targetUid,
            targetPendingCount: this.getIncomingFriendCount(targetUid),
          });
        }
      } else if (act === 'block') {
        const st = pair.callerIsA ? 'blocked_by_a' : 'blocked_by_b';
        this.sql.exec(
          'INSERT OR REPLACE INTO friendships (user_a, user_b, status, updated_at, created_at) VALUES (?, ?, ?, ?, ?)',
          pair.userA,
          pair.userB,
          st,
          now,
          now
        );
        nextRel = 'blocked';
      } else if (act === 'unblock') {
        if (curRel === 'blocked') {
          this.sql.exec('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', pair.userA, pair.userB);
          nextRel = 'none';
        }
      } else {
        return this.authJsonResponse(request, { ok: false, error: 'Hành động không hợp lệ.' }, 400);
      }

      return this.authJsonResponse(request, {
        ok: true,
        relation: nextRel,
        pendingCount: this.getIncomingFriendCount(caller.id),
      });
    }

    // 4b. GET /api/leaderboard — cached Top 50 for both Ranked RP & Overall Wins (zero username/email PII)
    if (pathname === '/api/leaderboard' && request.method === 'GET') {
      const now = Date.now();
      const modeParam = url.searchParams.get('mode');
      const requestedTab = modeParam === 'wins' ? 'wins' : modeParam === 'highrun' ? 'highrun' : 'rank';
      const toPublicLbEntry = (dto: UserProfileDTO, rank: number) => ({
        rank,
        id: dto.id,
        displayName: dto.displayName,
        selectedChampion: dto.selectedChampion,
        rankPoints: dto.rankPoints,
        rankWins: dto.rankWins,
        rankLosses: dto.rankLosses,
        matchesPlayed: dto.matchesPlayed,
        wins: dto.wins,
        highRun: dto.highRun,
        isAdmin: dto.isAdmin,
        isCoAdmin: dto.isCoAdmin,
        isVerified: dto.isVerified,
      });

      if (!this.leaderboardCache || this.leaderboardCache.expiresAt <= now) {
        const rankRows = this.sql
          .exec<UserRow>(
            `SELECT * FROM users
              WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
              ORDER BY COALESCE(rank_points, 0) DESC,
                       COALESCE(rank_wins, 0) DESC,
                       CASE WHEN (COALESCE(rank_wins, 0) + COALESCE(rank_losses, 0)) > 0
                            THEN CAST(COALESCE(rank_wins, 0) AS REAL) / (COALESCE(rank_wins, 0) + COALESCE(rank_losses, 0))
                            ELSE 0 END DESC,
                       wins DESC,
                       updated_at DESC
              LIMIT 50`
          )
          .toArray();
        const winsRows = this.sql
          .exec<UserRow>(
            `SELECT * FROM users
              WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
              ORDER BY wins DESC,
                       CASE WHEN matches_played > 0
                            THEN CAST(wins AS REAL) / matches_played
                            ELSE 0 END DESC,
                       matches_played DESC,
                       high_run DESC,
                       updated_at DESC
              LIMIT 50`
          )
          .toArray();
        const highRunRows = this.sql
          .exec<UserRow>(
            `SELECT * FROM users
              WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
              ORDER BY COALESCE(high_run, 0) DESC,
                       wins DESC,
                       matches_played DESC,
                       updated_at DESC
              LIMIT 50`
          )
          .toArray();
        this.leaderboardCache = {
          rankEntries: rankRows.map((r, idx) => toPublicLbEntry(rowToDTO(r), idx + 1)),
          winsEntries: winsRows.map((r, idx) => toPublicLbEntry(rowToDTO(r), idx + 1)),
          highRunEntries: highRunRows.map((r, idx) => toPublicLbEntry(rowToDTO(r), idx + 1)),
          expiresAt: now + 35_000,
        };
      }

      const meUser = await this.resolveAuthenticatedUser(request, secret);
      let rankMe: Record<string, unknown> | null = null;
      let winsMe: Record<string, unknown> | null = null;
      let highRunMe: Record<string, unknown> | null = null;
      if (meUser && meUser.auth_provider !== 'guest') {
        const meDto = rowToDTO(meUser);
        const cachedRankMe = this.leaderboardCache.rankEntries.find((e) => e.id === meUser.id);
        if (cachedRankMe) {
          rankMe = cachedRankMe;
        } else {
          const higherRank = this.sql
            .exec<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM users
                WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
                  AND (COALESCE(rank_points, 0) > ?
                       OR (COALESCE(rank_points, 0) = ? AND COALESCE(rank_wins, 0) > ?)
                       OR (COALESCE(rank_points, 0) = ? AND COALESCE(rank_wins, 0) = ? AND wins > ?))`,
              meDto.rankPoints,
              meDto.rankPoints,
              meDto.rankWins,
              meDto.rankPoints,
              meDto.rankWins,
              meDto.wins
            )
            .toArray()[0];
          rankMe = toPublicLbEntry(meDto, (Number(higherRank?.cnt) || 0) + 1);
        }

        const cachedWinsMe = this.leaderboardCache.winsEntries.find((e) => e.id === meUser.id);
        if (cachedWinsMe) {
          winsMe = cachedWinsMe;
        } else {
          const higherWins = this.sql
            .exec<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM users
                WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
                  AND (wins > ?
                       OR (wins = ? AND matches_played > ?)
                       OR (wins = ? AND matches_played = ? AND high_run > ?))`,
              meDto.wins,
              meDto.wins,
              meDto.matchesPlayed,
              meDto.wins,
              meDto.matchesPlayed,
              meDto.highRun
            )
            .toArray()[0];
          winsMe = toPublicLbEntry(meDto, (Number(higherWins?.cnt) || 0) + 1);
        }

        const cachedHighRunMe = this.leaderboardCache.highRunEntries.find((e) => e.id === meUser.id);
        if (cachedHighRunMe) {
          highRunMe = cachedHighRunMe;
        } else {
          const higherRun = this.sql
            .exec<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM users
                WHERE auth_provider != 'guest' AND COALESCE(is_banned, 0) = 0
                  AND (COALESCE(high_run, 0) > ?
                       OR (COALESCE(high_run, 0) = ? AND wins > ?)
                       OR (COALESCE(high_run, 0) = ? AND wins = ? AND matches_played > ?))`,
              meDto.highRun,
              meDto.highRun,
              meDto.wins,
              meDto.highRun,
              meDto.wins,
              meDto.matchesPlayed
            )
            .toArray()[0];
          highRunMe = toPublicLbEntry(meDto, (Number(higherRun?.cnt) || 0) + 1);
        }
      }

      const activeEntries =
        requestedTab === 'wins'
          ? this.leaderboardCache.winsEntries
          : requestedTab === 'highrun'
          ? this.leaderboardCache.highRunEntries
          : this.leaderboardCache.rankEntries;
      const activeMe =
        requestedTab === 'wins' ? winsMe : requestedTab === 'highrun' ? highRunMe : rankMe;

      return this.authJsonResponse(request, {
        ok: true,
        mode: requestedTab,
        entries: activeEntries,
        me: activeMe,
        rankEntries: this.leaderboardCache.rankEntries,
        rankMe,
        winsEntries: this.leaderboardCache.winsEntries,
        winsMe,
        highRunEntries: this.leaderboardCache.highRunEntries,
        highRunMe,
        cachedAt: now,
      });
    }

    // 4b. GET /api/shop/catalog — public read of live item prices & discounts
    if (pathname === '/api/shop/catalog' && request.method === 'GET') {
      return this.authJsonResponse(request, {
        ok: true,
        shopCatalog: this.getShopCatalog(),
      });
    }

    // 4c. POST /api/shop/unlock — spend coins to permanently unlock a champion or cue
    if (pathname === '/api/shop/unlock' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Vui lòng đăng nhập để mở khóa vật phẩm.' }, 401);
      }

      const catalog = this.getShopCatalog();
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rawClothId = String(body.clothId ?? '').trim().toLowerCase();
      if (rawClothId) {
        if (!(rawClothId in CLOTH_PRICES)) {
          return this.authJsonResponse(request, { ok: false, error: 'Mẫu nỉ bàn không hợp lệ.' }, 400);
        }
        const clothId = rawClothId as ValidClothId;
        const rawPrice = catalog.cloths[clothId]?.finalPrice ?? CLOTH_PRICES[clothId as keyof typeof CLOTH_PRICES];
        const price = hasPermRow(user, 'free_shop') ? 0 : rawPrice;
        const unlockedCloths = permanent(user,'cloth');
        if (unlockedCloths.includes(clothId)) {
          return this.authJsonResponse(request, { ok: false, error: 'Bạn đã sở hữu mẫu nỉ bàn này rồi.' }, 400);
        }
        const currentCoins =
          user.coins === null || user.coins === undefined ? INITIAL_COINS : sanitizeCoins(user.coins);
        if (currentCoins < price) {
          return this.authJsonResponse(
            request,
            { ok: false, error: `Cần ${price} Xu để mở khóa nỉ bàn (bạn hiện có ${currentCoins} Xu).` },
            400
          );
        }

        const nextCoins = sanitizeCoins(currentCoins - price);
        const nextUnlockedCloths = [...unlockedCloths, clothId];
        const nextUnlockedClothsJson = JSON.stringify(nextUnlockedCloths);
        const equipNow = body.equip !== false;
        const nextCloth = equipNow ? clothId : sanitizeCloth(user.selected_cloth, 'navy');
        const now = Date.now();

        this.sql.exec(
          'UPDATE users SET coins = ?, unlocked_cloths = ?, selected_cloth = ?, last_seen_at = ?, updated_at = ? WHERE id = ?',
          nextCoins,
          nextUnlockedClothsJson,
          nextCloth,
          now,
          now,
          user.id
        );

        const updated: UserRow = {
          ...user,
          coins: nextCoins,
          unlocked_cloths: nextUnlockedClothsJson,
          selected_cloth: nextCloth,
          last_seen_at: now,
          updated_at: now,
        };
        const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
        return this.authJsonResponse(
          request,
          {
            ok: true,
            authenticated: true,
            user: rowToDTO(updated),
          },
          200,
          token
        );
      }

      const rawCueId = String(body.cueId ?? '').trim().toLowerCase();
      if (rawCueId) {
        if (!(rawCueId in CUE_PRICES)) {
          return this.authJsonResponse(request, { ok: false, error: 'Cây cơ không hợp lệ.' }, 400);
        }
        const cueId = rawCueId as ValidCueId;
        const rankReq = getCueRankRequirement(cueId);
        if (rankReq) {
          return this.authJsonResponse(
            request,
            {
              ok: false,
              error: `Cây cơ này là phần thưởng đạt bậc Rank ${rankReq.tierName} (${rankReq.minRankPoints} RP), không mở khóa bằng Xu.`,
            },
            400
          );
        }
        const rawPrice = catalog.cues[cueId]?.finalPrice ?? CUE_PRICES[cueId as keyof typeof CUE_PRICES];
        const price = hasPermRow(user, 'free_shop') ? 0 : rawPrice;
        const unlockedCues = permanent(user,'cue');
        if (unlockedCues.includes(cueId)) {
          return this.authJsonResponse(request, { ok: false, error: 'Bạn đã sở hữu cây cơ này rồi.' }, 400);
        }
        const currentCoins =
          user.coins === null || user.coins === undefined ? INITIAL_COINS : sanitizeCoins(user.coins);
        if (currentCoins < price) {
          return this.authJsonResponse(
            request,
            { ok: false, error: `Cần ${price} Xu để mở khóa cơ (bạn hiện có ${currentCoins} Xu).` },
            400
          );
        }

        const nextCoins = sanitizeCoins(currentCoins - price);
        const nextUnlockedCues = [...unlockedCues, cueId];
        const nextUnlockedCuesJson = JSON.stringify(nextUnlockedCues);
        const equipNow = body.equip !== false;
        const nextCue = equipNow ? cueId : sanitizeCue(user.selected_cue, 'classic');
        const now = Date.now();

        this.sql.exec(
          'UPDATE users SET coins = ?, unlocked_cues = ?, selected_cue = ?, last_seen_at = ?, updated_at = ? WHERE id = ?',
          nextCoins,
          nextUnlockedCuesJson,
          nextCue,
          now,
          now,
          user.id
        );

        const updated: UserRow = {
          ...user,
          coins: nextCoins,
          unlocked_cues: nextUnlockedCuesJson,
          selected_cue: nextCue,
          last_seen_at: now,
          updated_at: now,
        };
        const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
        return this.authJsonResponse(
          request,
          {
            ok: true,
            authenticated: true,
            user: rowToDTO(updated),
          },
          200,
          token
        );
      }

      const rawId = String(body.championId ?? '').trim().toLowerCase();
      if (!(rawId in CHAMPION_PRICES)) {
        return this.authJsonResponse(request, { ok: false, error: 'Nhân vật không hợp lệ.' }, 400);
      }
      const champId = rawId as ValidChampionId;
      const rawPrice = catalog.champions[champId]?.finalPrice ?? CHAMPION_PRICES[champId as keyof typeof CHAMPION_PRICES];
      const price = hasPermRow(user, 'free_shop') ? 0 : rawPrice;
      const unlocked = permanent(user,'champion');
      if (unlocked.includes(champId)) {
        return this.authJsonResponse(request, { ok: false, error: 'Bạn đã sở hữu nhân vật này rồi.' }, 400);
      }
      const currentCoins =
        user.coins === null || user.coins === undefined ? INITIAL_COINS : sanitizeCoins(user.coins);
      if (currentCoins < price) {
        return this.authJsonResponse(
          request,
          { ok: false, error: `Cần ${price} Xu để mở khóa (bạn hiện có ${currentCoins} Xu).` },
          400
        );
      }

      const nextCoins = sanitizeCoins(currentCoins - price);
      const nextUnlocked = [...unlocked, champId];
      const nextUnlockedJson = JSON.stringify(nextUnlocked);
      const equipNow = body.equip !== false;
      const nextChamp = equipNow ? champId : sanitizeChampion(user.selected_champion);
      const now = Date.now();

      this.sql.exec(
        'UPDATE users SET coins = ?, unlocked_champions = ?, selected_champion = ?, last_seen_at = ?, updated_at = ? WHERE id = ?',
        nextCoins,
        nextUnlockedJson,
        nextChamp,
        now,
        now,
        user.id
      );
      this.invalidateLeaderboardCache();

      const updated: UserRow = {
        ...user,
        coins: nextCoins,
        unlocked_champions: nextUnlockedJson,
        selected_champion: nextChamp,
        last_seen_at: now,
        updated_at: now,
      };
      const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(updated),
        },
        200,
        token
      );
    }

    // 4d. POST /api/profile/discord-reward — one-time +500 Xu reward persisted per account ID in SQLite
    if (pathname === '/api/profile/discord-reward' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Vui lòng đăng nhập tài khoản để nhận thưởng Discord.' },
          401
        );
      }
      if (Number(user.is_banned) === 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Tài khoản đã bị khóa.' }, 403);
      }

      if (Number(user.discord_reward_claimed_at) > 0) {
        return this.authJsonResponse(
          request,
          {
            ok: true,
            alreadyClaimed: true,
            coinsAdded: 0,
            authenticated: true,
            user: rowToDTO(user),
          },
          200
        );
      }

      const rewardCoins = 500;
      const now = Date.now();
      const curCoins =
        user.coins === null || user.coins === undefined ? INITIAL_COINS : sanitizeCoins(user.coins);
      const nextCoins = sanitizeCoins(curCoins + rewardCoins);

      const resExec = this.sql.exec(
        'UPDATE users SET coins = ?, discord_reward_claimed_at = ?, last_seen_at = ?, updated_at = ? WHERE id = ? AND COALESCE(discord_reward_claimed_at, 0) = 0',
        nextCoins,
        now,
        now,
        now,
        user.id
      );

      if (resExec.rowsWritten === 0) {
        const latest = this.getUserById(user.id) ?? user;
        return this.authJsonResponse(
          request,
          {
            ok: true,
            alreadyClaimed: true,
            coinsAdded: 0,
            authenticated: true,
            user: rowToDTO(latest),
          },
          200
        );
      }

      const updated: UserRow = {
        ...user,
        coins: nextCoins,
        discord_reward_claimed_at: now,
        last_seen_at: now,
        updated_at: now,
      };
      const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          alreadyClaimed: false,
          coinsAdded: rewardCoins,
          authenticated: true,
          user: rowToDTO(updated),
        },
        200,
        token
      );
    }

    // 4d. GET /api/mail & POST /api/mail/action — Personal & System Mailbox
    if (pathname === '/api/mail' && request.method === 'GET') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Chưa đăng nhập.' }, 401);
      }
      const now = Date.now();
      const rows = this.sql
        .exec(
          `SELECT m.id, m.target_user_id, m.sender_name, m.title, m.body,
                  m.reward_coins, m.reward_type, m.reward_item_id, m.created_at, m.expires_at,
                  COALESCE(s.read_at, 0) AS read_at,
                  COALESCE(s.claimed_at, 0) AS claimed_at,
                  COALESCE(s.deleted_at, 0) AS deleted_at
             FROM mails m
        LEFT JOIN mail_states s ON s.mail_id = m.id AND s.user_id = ?
            WHERE (m.target_user_id = ? OR m.target_user_id = '*')
              AND COALESCE(s.deleted_at, 0) = 0
              AND (m.expires_at = 0 OR m.expires_at > ?)
         ORDER BY m.created_at DESC
            LIMIT 60`,
          user.id,
          user.id,
          now
        )
        .toArray() as Array<Record<string, unknown>>;
      const items = rows.map((r) => {
        const rewardCoins = Math.max(0, Math.floor(Number(r.reward_coins) || 0));
        const rewardType = String(r.reward_type || '');
        const rewardItemId = String(r.reward_item_id || '');
        const hasReward = rewardCoins > 0 || (Boolean(rewardType) && Boolean(rewardItemId));
        return {
          id: String(r.id),
          senderName: String(r.sender_name || 'Hệ thống Gitro'),
          title: String(r.title || ''),
          body: String(r.body || ''),
          rewardCoins,
          rewardType,
          rewardItemId,
          hasReward,
          isBroadcast: String(r.target_user_id) === '*',
          createdAt: Number(r.created_at) || 0,
          expiresAt: Number(r.expires_at) || 0,
          readAt: Number(r.read_at) || 0,
          claimedAt: Number(r.claimed_at) || 0,
        };
      });
      const unreadCount = items.filter((it) => it.readAt === 0 || (it.hasReward && it.claimedAt === 0)).length;
      return this.authJsonResponse(request, { ok: true, unreadCount, items }, 200);
    }

    if (pathname === '/api/mail/action' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Chưa đăng nhập.' }, 401);
      }
      if (Number(user.is_banned) === 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Tài khoản đã bị khóa.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const action = String(body.action || '').trim();
      const mailId = String(body.mailId || '').trim().slice(0, 80);
      const now = Date.now();

      let updatedUser = user;
      let totalCoinsAdded = 0;
      const unlockedItems: string[] = [];

      if (action === 'read' && mailId) {
        this.sql.exec(
          `INSERT INTO mail_states (mail_id, user_id, read_at, claimed_at, deleted_at)
           VALUES (?, ?, ?, 0, 0)
           ON CONFLICT(mail_id, user_id) DO UPDATE SET read_at = CASE WHEN read_at = 0 THEN excluded.read_at ELSE read_at END`,
          mailId,
          user.id,
          now
        );
      } else if (action === 'claim' && mailId) {
        const mRow = this.sql
          .exec(
            `SELECT m.id, m.reward_coins, m.reward_type, m.reward_item_id,
                    COALESCE(s.claimed_at, 0) AS claimed_at
               FROM mails m
          LEFT JOIN mail_states s ON s.mail_id = m.id AND s.user_id = ?
              WHERE m.id = ?
                AND (m.target_user_id = ? OR m.target_user_id = '*')
                AND COALESCE(s.deleted_at, 0) = 0
                AND (m.expires_at = 0 OR m.expires_at > ?)
              LIMIT 1`,
            user.id,
            mailId,
            user.id,
            now
          )
          .toArray()[0] as Record<string, unknown> | undefined;
        if (!mRow) {
          return this.authJsonResponse(request, { ok: false, error: 'Thư không tồn tại hoặc đã hết hạn.' }, 404);
        }
        if (Number(mRow.claimed_at) === 0) {
          const claimRes = this.sql.exec(
            `INSERT INTO mail_states (mail_id, user_id, read_at, claimed_at, deleted_at)
             VALUES (?, ?, ?, ?, 0)
             ON CONFLICT(mail_id, user_id) DO UPDATE
               SET read_at = CASE WHEN read_at = 0 THEN excluded.read_at ELSE read_at END,
                   claimed_at = excluded.claimed_at
             WHERE mail_states.claimed_at = 0`,
            mailId,
            user.id,
            now,
            now
          );
          if (claimRes.rowsWritten > 0) {
            const g = this.grantReward(
              updatedUser,
              Number(mRow.reward_coins) || 0,
              String(mRow.reward_type || ''),
              String(mRow.reward_item_id || '')
            );
            updatedUser = g.nextUser;
            totalCoinsAdded += g.coinsAdded;
            unlockedItems.push(...g.granted);
          }
        }
      } else if (action === 'claim_all') {
        const claimables = this.sql
          .exec(
            `SELECT m.id, m.reward_coins, m.reward_type, m.reward_item_id
               FROM mails m
          LEFT JOIN mail_states s ON s.mail_id = m.id AND s.user_id = ?
              WHERE (m.target_user_id = ? OR m.target_user_id = '*')
                AND COALESCE(s.deleted_at, 0) = 0
                AND COALESCE(s.claimed_at, 0) = 0
                AND (m.expires_at = 0 OR m.expires_at > ?)
                AND (m.reward_coins > 0 OR (m.reward_type != '' AND m.reward_item_id != ''))
              LIMIT 60`,
            user.id,
            user.id,
            now
          )
          .toArray() as Array<Record<string, unknown>>;
        for (const mRow of claimables) {
          const mid = String(mRow.id);
          const claimRes = this.sql.exec(
            `INSERT INTO mail_states (mail_id, user_id, read_at, claimed_at, deleted_at)
             VALUES (?, ?, ?, ?, 0)
             ON CONFLICT(mail_id, user_id) DO UPDATE
               SET read_at = CASE WHEN read_at = 0 THEN excluded.read_at ELSE read_at END,
                   claimed_at = excluded.claimed_at
             WHERE mail_states.claimed_at = 0`,
            mid,
            user.id,
            now,
            now
          );
          if (claimRes.rowsWritten > 0) {
            const g = this.grantReward(
              updatedUser,
              Number(mRow.reward_coins) || 0,
              String(mRow.reward_type || ''),
              String(mRow.reward_item_id || '')
            );
            updatedUser = g.nextUser;
            totalCoinsAdded += g.coinsAdded;
            unlockedItems.push(...g.granted);
          }
        }
      } else if (action === 'delete' && mailId) {
        const mRow = this.sql
          .exec(
            `SELECT m.reward_coins, m.reward_type, m.reward_item_id, COALESCE(s.claimed_at, 0) AS claimed_at
               FROM mails m
          LEFT JOIN mail_states s ON s.mail_id = m.id AND s.user_id = ?
              WHERE m.id = ? LIMIT 1`,
            user.id,
            mailId
          )
          .toArray()[0] as Record<string, unknown> | undefined;
        const hasUnclaimed =
          mRow &&
          Number(mRow.claimed_at) === 0 &&
          (Number(mRow.reward_coins) > 0 || (String(mRow.reward_type || '') !== '' && String(mRow.reward_item_id || '') !== ''));
        if (hasUnclaimed) {
          return this.authJsonResponse(request, { ok: false, error: 'Hãy nhận quà trước khi xóa thư này.' }, 400);
        }
        this.sql.exec(
          `INSERT INTO mail_states (mail_id, user_id, read_at, claimed_at, deleted_at)
           VALUES (?, ?, ?, 0, ?)
           ON CONFLICT(mail_id, user_id) DO UPDATE SET deleted_at = excluded.deleted_at, read_at = CASE WHEN read_at = 0 THEN excluded.read_at ELSE read_at END`,
          mailId,
          user.id,
          now,
          now
        );
      } else if (action === 'clear_read') {
        const deletables = this.sql
          .exec(
            `SELECT m.id
               FROM mails m
          LEFT JOIN mail_states s ON s.mail_id = m.id AND s.user_id = ?
              WHERE (m.target_user_id = ? OR m.target_user_id = '*')
                AND COALESCE(s.deleted_at, 0) = 0
                AND COALESCE(s.read_at, 0) > 0
                AND (
                  COALESCE(s.claimed_at, 0) > 0
                  OR (m.reward_coins <= 0 AND (m.reward_type = '' OR m.reward_item_id = ''))
                )`,
            user.id,
            user.id
          )
          .toArray() as Array<Record<string, unknown>>;
        for (const row of deletables) {
          this.sql.exec(
            `UPDATE mail_states SET deleted_at = ? WHERE mail_id = ? AND user_id = ?`,
            now,
            String(row.id),
            user.id
          );
        }
      } else {
        return this.authJsonResponse(request, { ok: false, error: 'Thao tác thư không hợp lệ.' }, 400);
      }

      const token = await issueSessionToken(updatedUser.id, secret, Number(updatedUser.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          coinsAdded: totalCoinsAdded,
          unlockedItems,
          authenticated: true,
          user: rowToDTO(updatedUser),
        },
        200,
        token
      );
    }

    // 4e. POST /api/giftcode/redeem — Redeem Giftcode atomically
    if (pathname === '/api/giftcode/redeem' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Vui lòng đăng nhập tài khoản để nhập Giftcode.' },
          401
        );
      }
      if (Number(user.is_banned) === 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Tài khoản đã bị khóa.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = String(body.code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 24);
      if (code.length < 3) {
        return this.authJsonResponse(request, { ok: false, error: 'Mã Giftcode không hợp lệ.' }, 400);
      }
      const now = Date.now();
      const gc = this.sql
        .exec('SELECT * FROM giftcodes WHERE code = ? LIMIT 1', code)
        .toArray()[0] as Record<string, unknown> | undefined;
      if (!gc || Number(gc.is_active) !== 1) {
        return this.authJsonResponse(request, { ok: false, error: 'Mã Giftcode không tồn tại hoặc đã tạm đóng.' }, 404);
      }
      const expiresAt = Number(gc.expires_at) || 0;
      if (expiresAt > 0 && expiresAt <= now) {
        return this.authJsonResponse(request, { ok: false, error: 'Mã Giftcode đã hết hạn sử dụng.' }, 400);
      }
      const maxUses = Number(gc.max_uses) || 0;
      const usedCount = Number(gc.used_count) || 0;
      if (maxUses > 0 && usedCount >= maxUses) {
        return this.authJsonResponse(request, { ok: false, error: 'Mã Giftcode đã hết lượt sử dụng.' }, 400);
      }
      const ins = this.sql.exec(
        'INSERT OR IGNORE INTO giftcode_redemptions (code, user_id, redeemed_at) VALUES (?, ?, ?)',
        code,
        user.id,
        now
      );
      if (ins.rowsWritten === 0) {
        return this.authJsonResponse(request, { ok: false, error: 'Bạn đã sử dụng mã Giftcode này rồi.' }, 409);
      }
      this.sql.exec('UPDATE giftcodes SET used_count = used_count + 1 WHERE code = ?', code);

      const rewardCoins = Math.max(0, Math.min(5_000_000, Math.floor(Number(gc.reward_coins) || 0)));
      const rewardType = String(gc.reward_type || '');
      const rewardItemId = String(gc.reward_item_id || '');
      const {nextUser:updated,granted}=this.grantReward(user,rewardCoins,rewardType,rewardItemId);
      const itemUnlocked=granted.join(',');
      const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          code,
          coinsAdded: rewardCoins,
          itemUnlocked,
          authenticated: true,
          user: rowToDTO(updated),
        },
        200,
        token
      );
    }

    // 4f. Admin Mail & Giftcode management endpoints
    if (pathname === '/api/admin/mail/send' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rawTarget = String(body.target || '*').trim();
      const title = String(body.title || '').trim().slice(0, 80);
      const msgBody = String(body.body || '').trim().slice(0, 600);
      const rewardCoins = Math.max(0, Math.min(5_000_000, Math.floor(Number(body.coins) || 0)));
      const attachment=encodeReward(body ?? {});
      if(!attachment) return this.authJsonResponse(request,{ok:false,error:'Quà tặng không hợp lệ.'},400);
      const {rewardType,rewardItemId}=attachment;
      if (!title || !msgBody) {
        return this.authJsonResponse(request, { ok: false, error: 'Vui lòng nhập tiêu đề và nội dung thư.' }, 400);
      }
      let targetUserId = '*';
      if (rawTarget && rawTarget !== '*') {
        const cleanHandle = rawTarget.replace(/^@/, '').toLowerCase();
        const found = this.sql
          .exec('SELECT id FROM users WHERE id = ? OR LOWER(username) = ? LIMIT 1', rawTarget, cleanHandle)
          .toArray()[0] as { id?: string } | undefined;
        if (!found?.id) {
          return this.authJsonResponse(request, { ok: false, error: `Không tìm thấy người chơi "${rawTarget}".` }, 404);
        }
        targetUserId = String(found.id);
      }
      const now = Date.now();
      const mailId = `m_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const expiresAt = now + 30 * 86400_000;
      this.sql.exec(
        `INSERT INTO mails (id, target_user_id, sender_name, title, body, reward_coins, reward_type, reward_item_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        mailId,
        targetUserId,
        'Hệ thống Gitro',
        title,
        msgBody,
        rewardCoins,
        rewardType,
        rewardItemId,
        now,
        expiresAt
      );
      return this.authJsonResponse(request, { ok: true, mailId, targetUserId }, 200);
    }

    if (pathname === '/api/admin/mail/list' && request.method === 'GET') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const rows = this.sql
        .exec(
          `SELECT m.*, u.display_name AS target_display_name, u.username AS target_username,
                  (SELECT COUNT(*) FROM mail_states s WHERE s.mail_id = m.id AND s.read_at > 0) AS read_count,
                  (SELECT COUNT(*) FROM mail_states s WHERE s.mail_id = m.id AND s.claimed_at > 0) AS claimed_count
           FROM mails m
           LEFT JOIN users u ON u.id = m.target_user_id
           ORDER BY m.created_at DESC
           LIMIT 80`
        )
        .toArray() as Array<Record<string, unknown>>;
      const items = rows.map((r) => ({
        id: String(r.id),
        targetUserId: String(r.target_user_id || '*'),
        targetDisplayName: String(r.target_display_name || ''),
        targetUsername: String(r.target_username || ''),
        isBroadcast: String(r.target_user_id || '') === '*',
        senderName: String(r.sender_name || 'Hệ thống Gitro'),
        title: String(r.title || ''),
        body: String(r.body || ''),
        coins: Number(r.reward_coins) || 0,
        rewardType: String(r.reward_type || ''),
        rewardItemId: String(r.reward_item_id || ''),
        createdAt: Number(r.created_at) || 0,
        expiresAt: Number(r.expires_at) || 0,
        readCount: Number(r.read_count) || 0,
        claimedCount: Number(r.claimed_count) || 0,
      }));
      return this.authJsonResponse(request, { ok: true, items }, 200);
    }

    if (pathname === '/api/admin/mail/revoke' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!caller || !isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const mailId = String(body.mailId || '').trim();
      if (!mailId) {
        return this.authJsonResponse(request, { ok: false, error: 'Thiếu mã thư cần thu hồi.' }, 400);
      }
      const found = this.sql
        .exec('SELECT id, title, target_user_id FROM mails WHERE id = ? LIMIT 1', mailId)
        .toArray()[0] as { id?: string; title?: string; target_user_id?: string } | undefined;
      if (!found?.id) {
        return this.authJsonResponse(request, { ok: false, error: 'Thư không tồn tại hoặc đã bị thu hồi.' }, 404);
      }
      const claimedRow = this.sql
        .exec('SELECT COUNT(*) AS cnt FROM mail_states WHERE mail_id = ? AND claimed_at > 0', mailId)
        .toArray()[0] as { cnt?: number } | undefined;
      const claimedCount = Number(claimedRow?.cnt) || 0;
      this.sql.exec('DELETE FROM mail_states WHERE mail_id = ?', mailId);
      this.sql.exec('DELETE FROM mails WHERE id = ?', mailId);
      this.recordAuditLog(
        String(caller.username || caller.display_name || 'admin'),
        'mail_revoke',
        mailId,
        `${String(found.title || '')} (target=${String(found.target_user_id || '*')}, claimed=${claimedCount})`
      );
      return this.authJsonResponse(request, { ok: true, mailId, claimedCount }, 200);
    }

    if (pathname === '/api/admin/giftcodes' && request.method === 'GET') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const rows = this.sql
        .exec('SELECT * FROM giftcodes ORDER BY created_at DESC LIMIT 80')
        .toArray() as Array<Record<string, unknown>>;
      const items = rows.map((r) => ({
        code: String(r.code),
        coins: Number(r.reward_coins) || 0,
        rewardType: String(r.reward_type || ''),
        rewardItemId: String(r.reward_item_id || ''),
        maxUses: Number(r.max_uses) || 0,
        usedCount: Number(r.used_count) || 0,
        isActive: Number(r.is_active) === 1,
        note: String(r.note || ''),
        createdAt: Number(r.created_at) || 0,
        expiresAt: Number(r.expires_at) || 0,
      }));
      return this.authJsonResponse(request, { ok: true, items }, 200);
    }

    if (pathname === '/api/admin/giftcodes/create' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = String(body.code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 24);
      const coins = Math.max(0, Math.min(5_000_000, Math.floor(Number(body.coins) || 0)));
      const attachment=encodeReward(body ?? {});
      if(!attachment) return this.authJsonResponse(request,{ok:false,error:'Quà tặng không hợp lệ.'},400);
      const {rewardType,rewardItemId}=attachment;
      const maxUses = Math.max(0, Math.min(1_000_000, Math.floor(Number(body.maxUses) || 0)));
      const expiresInDays = Math.max(0, Math.min(365, Math.floor(Number(body.expiresInDays) || 0)));
      const note = String(body.note || '').trim().slice(0, 120);
      if (code.length < 3) {
        return this.authJsonResponse(request, { ok: false, error: 'Mã Giftcode phải có từ 3–24 ký tự (A-Z, 0-9, -, _).' }, 400);
      }
      if (coins <= 0 && (!rewardType || !rewardItemId)) {
        return this.authJsonResponse(request, { ok: false, error: 'Giftcode phải có ít nhất phần thưởng Xu hoặc vật phẩm.' }, 400);
      }
      const exists = this.sql.exec('SELECT code FROM giftcodes WHERE code = ? LIMIT 1', code).toArray()[0];
      if (exists) {
        return this.authJsonResponse(request, { ok: false, error: `Mã ${code} đã tồn tại.` }, 409);
      }
      const now = Date.now();
      const expiresAt = expiresInDays > 0 ? now + expiresInDays * 86400_000 : 0;
      this.sql.exec(
        `INSERT INTO giftcodes (code, reward_coins, reward_type, reward_item_id, max_uses, used_count, is_active, note, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`,
        code,
        coins,
        rewardType,
        rewardItemId,
        maxUses,
        note,
        now,
        expiresAt
      );
      return this.authJsonResponse(request, { ok: true, code }, 200);
    }

    if (pathname === '/api/admin/giftcodes/toggle' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = String(body.code || '').trim().toUpperCase();
      const isActive = body.isActive ? 1 : 0;
      this.sql.exec('UPDATE giftcodes SET is_active = ? WHERE code = ?', isActive, code);
      return this.authJsonResponse(request, { ok: true, code, isActive: isActive === 1 }, 200);
    }

    if (pathname === '/api/admin/giftcodes/delete' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret);
      if (!isStrictAdminRow(caller)) {
        return this.authJsonResponse(request, { ok: false, error: 'Không có quyền quản trị.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = String(body.code || '').trim().toUpperCase();
      this.sql.exec('DELETE FROM giftcodes WHERE code = ?', code);
      this.sql.exec('DELETE FROM giftcode_redemptions WHERE code = ?', code);
      return this.authJsonResponse(request, { ok: true, code }, 200);
    }

    // 5. POST /api/profile/match-result — record non-ranked match stats & award Xu coins
    if (pathname === '/api/profile/match-result' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Chưa đăng nhập.' }, 401);
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const matchMode = String(body.matchMode ?? '');
      const isRanked = body.isRanked === true;
      const matchKey = String(body.matchKey ?? '')
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 64);
      const won = body.won === true;
      const rawRun = Math.max(0, Math.min(AI_MAX_HIGHRUN_CLAIM, Math.floor(Number(body.highRun) || 0)));

      if (isRanked || matchMode === 'online') {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: 'Kết quả Đấu Rank và Đấu Online chỉ được máy chủ bàn đấu xác nhận trực tiếp.',
          },
          403
        );
      }

      const prevKeys = String(user.recent_match_keys || '')
        .split(',')
        .filter(Boolean);
      if (matchMode !== 'ai' || (matchKey && prevKeys.includes(matchKey))) {
        const token = await issueSessionToken(user.id, secret, Number(user.token_version) || 1);
        return this.authJsonResponse(
          request,
          {
            ok: true,
            skipped: true,
            authenticated: true,
            user: rowToDTO(user),
          },
          200,
          token
        );
      }

      const now = Date.now();
      const lastAiAt = Math.max(0, Number(user.ai_last_match_at) || 0);
      if (lastAiAt > 0 && now - lastAiAt < AI_MIN_MATCH_INTERVAL_MS) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Gửi kết quả trận AI quá nhanh. Vui lòng đợi giây lát.' },
          429
        );
      }

      const todayKey = new Date(now).toISOString().slice(0, 10);
      let aiRewardDay = String(user.ai_reward_day || '');
      let aiRewardCount = Math.max(0, Number(user.ai_reward_count) || 0);
      if (aiRewardDay !== todayKey) {
        aiRewardDay = todayKey;
        aiRewardCount = 0;
      }

      const withinStatsCap = aiRewardCount < AI_DAILY_STATS_CAP;
      const coinsDelta =
        aiRewardCount < AI_DAILY_REWARD_CAP
          ? won
            ? COIN_REWARDS.ai.win
            : COIN_REWARDS.ai.loss
          : 0;
      aiRewardCount += 1;

      const nextKeys = matchKey ? [...prevKeys.slice(-11), matchKey].join(',') : prevKeys.join(',');
      const nextMatches = (Number(user.matches_played) || 0) + (withinStatsCap ? 1 : 0);
      const nextWins = (Number(user.wins) || 0) + (withinStatsCap && won ? 1 : 0);
      const nextHighRun = withinStatsCap ? Math.max(Number(user.high_run) || 0, rawRun) : Number(user.high_run) || 0;
      const aiGameMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(body.gameMode))
        ? String(body.gameMode)
        : 'pool8';
      const nextModeStatsJson = withinStatsCap
        ? JSON.stringify(appendModeStatOutcome(user.mode_stats, aiGameMode, won, rawRun))
        : String(user.mode_stats || '');
      const nextRecentMatchesJson = withinStatsCap
        ? JSON.stringify(
            prependRecentMatch(user.recent_matches, {
              mode: aiGameMode,
              isRanked: false,
              won,
              oppUid: '',
              oppName: sanitizeDisplayName(body.oppName, 'AI'),
              oppChampion: sanitizeChampion(body.oppChampion, 'streetman'),
              highRun: rawRun,
              rpDelta: 0,
              coinsDelta,
              ts: now,
            })
          )
        : String(user.recent_matches || '[]');

      const oldCoins =
        user.coins === null || user.coins === undefined ? INITIAL_COINS : sanitizeCoins(user.coins);
      const nextCoins = sanitizeCoins(oldCoins + coinsDelta);

      this.sql.exec(
        `UPDATE users
            SET matches_played = ?, wins = ?, high_run = ?, mode_stats = ?, recent_matches = ?, coins = ?,
                ai_reward_day = ?, ai_reward_count = ?, ai_last_match_at = ?, recent_match_keys = ?,
                last_seen_at = ?, updated_at = ?
          WHERE id = ?`,
        nextMatches,
        nextWins,
        nextHighRun,
        nextModeStatsJson,
        nextRecentMatchesJson,
        nextCoins,
        aiRewardDay,
        aiRewardCount,
        now,
        nextKeys,
        now,
        now,
        user.id
      );
      if (withinStatsCap) {
        this.invalidateLeaderboardCache();
      }

      const updated: UserRow = {
        ...user,
        matches_played: nextMatches,
        wins: nextWins,
        high_run: nextHighRun,
        mode_stats: nextModeStatsJson,
        recent_matches: nextRecentMatchesJson,
        coins: nextCoins,
        ai_reward_day: aiRewardDay,
        ai_reward_count: aiRewardCount,
        ai_last_match_at: now,
        recent_match_keys: nextKeys,
        last_seen_at: now,
        updated_at: now,
      };
      const rp = sanitizeRankPoints(updated.rank_points);
      const token = await issueSessionToken(updated.id, secret, Number(updated.token_version) || 1);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          rewards: {
            isRanked: false,
            won,
            coinsDelta,
            rankDelta: 0,
            oldRankPoints: rp,
            newRankPoints: rp,
          },
          user: rowToDTO(updated),
        },
        200,
        token
      );
    }

    // 6. POST /api/auth/google — verify Google ID token & load/create account
    if (pathname === '/api/auth/google' && request.method === 'POST') {
      const net = await this.inspectNetwork(clientIp, secret);
      if (net.banned) {
        return this.authJsonResponse(
          request,
          {
            ok: false,
            error: net.banReason
              ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
              : 'Mạng IP của bạn đã bị quản trị viên chặn.',
          },
          403
        );
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const credential = String(body.credential ?? '').trim();
      if (!credential) {
        return this.authJsonResponse(request, { ok: false, error: 'Thiếu mã xác thực Google.' }, 400);
      }

      let verifiedGoogle: { sub: string; email: string; name: string; picture: string };
      try {
        verifiedGoogle = await verifyGoogleIdToken(credential, googleClientId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Xác thực Google thất bại.';
        return this.authJsonResponse(request, { ok: false, error: msg }, 401);
      }

      const currentSessionUser = await this.resolveAuthenticatedUser(request, secret);
      const existingGoogleUser = this.getUserByGoogleSub(verifiedGoogle.sub);
      const now = Date.now();
      let finalUser: UserRow;

      if (existingGoogleUser) {
        if (Number(existingGoogleUser.is_banned) === 1) {
          const reason = String(existingGoogleUser.ban_reason || '').trim();
          return this.authJsonResponse(
            request,
            {
              ok: false,
              banned: true,
              error: reason
                ? `Tài khoản đã bị khóa: ${reason}`
                : 'Tài khoản đã bị quản trị viên khóa.',
            },
            403
          );
        }
        const nextAvatar = verifiedGoogle.picture || existingGoogleUser.avatar_url || '';
        const nextEmail = verifiedGoogle.email || existingGoogleUser.email || '';
        this.sql.exec(
          `UPDATE users SET email = ?, avatar_url = ?, auth_provider = 'google', last_net_tag = ?, last_subnet_tag = ?, last_ip_hint = ?, last_seen_at = ?, updated_at = ? WHERE id = ?`,
          nextEmail,
          nextAvatar,
          net.netTag,
          net.subnetTag,
          net.ipHint,
          now,
          now,
          existingGoogleUser.id
        );
        finalUser = {
          ...existingGoogleUser,
          email: nextEmail,
          avatar_url: nextAvatar,
          auth_provider: 'google',
          last_seen_at: now,
          updated_at: now,
        };
      } else if (currentSessionUser && currentSessionUser.auth_provider === 'guest') {
        const rawCustomName =
          currentSessionUser.display_name && currentSessionUser.display_name !== 'Cơ thủ'
            ? currentSessionUser.display_name
            : verifiedGoogle.name;
        const keepCustomName = isReservedAdminDisplayName(rawCustomName) ? 'Cơ thủ' : rawCustomName;
        this.sql.exec(
          `UPDATE users
             SET google_sub = ?, email = ?, display_name = ?, avatar_url = ?,
                 auth_provider = 'google', last_net_tag = ?, last_subnet_tag = ?, last_ip_hint = ?, last_seen_at = ?, updated_at = ?
           WHERE id = ?`,
          verifiedGoogle.sub,
          verifiedGoogle.email,
          keepCustomName,
          verifiedGoogle.picture,
          net.netTag,
          net.subnetTag,
          net.ipHint,
          now,
          now,
          currentSessionUser.id
        );
        finalUser = {
          ...currentSessionUser,
          google_sub: verifiedGoogle.sub,
          email: verifiedGoogle.email,
          display_name: keepCustomName,
          avatar_url: verifiedGoogle.picture,
          auth_provider: 'google',
          last_seen_at: now,
          updated_at: now,
        };
      } else {
        const id = `u_${randomHex(12)}`;
        const rawSeedChamp = sanitizeChampion(body.selectedChampion, 'redflame');
        const seedChamp = FREE_CHAMPIONS.includes(rawSeedChamp) ? rawSeedChamp : 'redflame';
        const unlockedJson = JSON.stringify(FREE_CHAMPIONS);
        const rawSeedName =
          body.displayName && body.displayName !== 'Cơ thủ'
            ? sanitizeDisplayName(body.displayName, verifiedGoogle.name)
            : verifiedGoogle.name;
        let seedName = isReservedAdminDisplayName(rawSeedName) ? 'Cơ thủ' : rawSeedName;
        let seedNameNorm = normalizeDisplayNameKey(seedName);
        let suffix = 2;
        while (
          this.sql
            .exec<{ id: string }>(
              "SELECT id FROM users WHERE auth_provider != 'guest' AND display_name_norm = ? LIMIT 1",
              seedNameNorm
            )
            .toArray()[0] && suffix < 100
        ) {
          seedName = sanitizeDisplayName(`${rawSeedName.slice(0, 17)} #${suffix}`, `Cơ thủ #${suffix}`);
          seedNameNorm = normalizeDisplayNameKey(seedName);
          suffix += 1;
        }

        this.sql.exec(
          `INSERT INTO users (
            id, username, password_hash, google_sub, email, display_name, display_name_norm, avatar_url,
            selected_champion, auth_provider, matches_played, wins, high_run,
            coins, rank_points, rank_wins, rank_losses, unlocked_champions, ai_reward_day, ai_reward_count,
            last_net_tag, last_subnet_tag, last_ip_hint,
            is_banned, ban_reason, token_version, last_seen_at, created_at, updated_at
          ) VALUES (?, NULL, '', ?, ?, ?, ?, ?, ?, 'google', 0, 0, 0, ?, 0, 0, 0, ?, '', 0, ?, ?, ?, 0, '', 1, ?, ?, ?)`,
          id,
          verifiedGoogle.sub,
          verifiedGoogle.email,
          seedName,
          seedNameNorm,
          verifiedGoogle.picture,
          seedChamp,
          INITIAL_COINS,
          unlockedJson,
          net.netTag,
          net.subnetTag,
          net.ipHint,
          now,
          now,
          now
        );

        finalUser = {
          id,
          username: null,
          password_hash: '',
          google_sub: verifiedGoogle.sub,
          email: verifiedGoogle.email,
          display_name: seedName,
          display_name_norm: seedNameNorm,
          role: 'player',
          coadmin_perms: '',
          is_verified: 0,
          avatar_url: verifiedGoogle.picture,
          selected_champion: seedChamp,
          auth_provider: 'google',
          matches_played: 0,
          wins: 0,
          high_run: 0,
          coins: INITIAL_COINS,
          rank_points: 0,
          rank_wins: 0,
          rank_losses: 0,
          item_expiries: '{}',
          unlocked_champions: unlockedJson,
          selected_cue: 'classic',
          unlocked_cues: JSON.stringify(FREE_CUES),
          selected_cloth: 'navy',
          unlocked_cloths: JSON.stringify(FREE_CLOTHS),
          ai_reward_day: '',
          ai_reward_count: 0,
          ai_last_match_at: 0,
          recent_match_keys: '',
          last_net_tag: net.netTag,
          last_subnet_tag: net.subnetTag,
          last_ip_hint: net.ipHint,
          last_ranked_at: 0,
          is_banned: 0,
          ban_reason: '',
          token_version: 1,
          discord_reward_claimed_at: 0,
          referral_reward_claimed_at: 0,
          referred_by: '',
          referral_count: 0,
          bio: '',
          peak_rank_points: 0,
          mode_stats: null,
          recent_matches: null,
          last_seen_at: now,
          last_activity: '',
          created_at: now,
          updated_at: now,
        };
      }

      const tv = Math.max(1, Number(finalUser.token_version) || 1);
      const [token, wsTicket] = await Promise.all([
        issueSessionToken(finalUser.id, secret, tv),
        issueWsTicket(finalUser.id, secret, tv),
      ]);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(finalUser),
          sessionToken: token,
          wsTicket,
          googleClientId,
        },
        200,
        token
      );
    }

    // 7. POST /api/auth/logout — revoke session version & clear cookie back to unauthenticated state
    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      const caller = await this.resolveAuthenticatedUser(request, secret, { allowBanned: true });
      if (caller && caller.auth_provider !== 'guest') {
        const nextTv = Math.max(1, Number(caller.token_version) || 1) + 1;
        this.sql.exec(
          'UPDATE users SET token_version = ?, updated_at = ? WHERE id = ?',
          nextTv,
          Date.now(),
          caller.id
        );
      }
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: false,
          user: null,
          sessionToken: '',
          googleClientId,
        },
        200,
        ''
      );
    }

    return this.authJsonResponse(request, { ok: false, error: 'Method not allowed' }, 405);
  }
}
