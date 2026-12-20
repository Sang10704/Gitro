import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AI_DAILY_REWARD_CAP,
  AI_DAILY_STATS_CAP,
  AI_MAX_HIGHRUN_CLAIM,
  AI_MIN_MATCH_INTERVAL_MS,
  CHAMPION_PRICES,
  COIN_REWARDS,
  FREE_CHAMPIONS,
  INITIAL_COINS,
  RANK_FEEDER_DAILY_CAP,
  RANK_FEEDER_MAX_AGE_MS,
  RANK_FEEDER_MAX_MATCHES,
  RANK_PAIR_MAX_FULL_REWARDS,
  RANK_PAIR_WINDOW_MS,
  RANK_SAME_IP_MAX_REWARDS,
  SOLE_ADMIN_USERNAME as SHARED_SOLE_ADMIN_USERNAME,
  calcRankDelta,
  isAllowedHttpOrigin,
  isLoopbackIp,
  isReservedAdminDisplayName as sharedIsReservedAdminDisplayName,
  isStrictAdminAccount,
  isValidEmail,
  maskClientIpHint,
  normalizeClientIpKey,
  normalizeClientSubnetKey,
  normalizePairKey,
  sanitizeCoins,
  sanitizeDisplayName as sharedSanitizeDisplayName,
  sanitizeRankPoints,
  sanitizeUnlockedChampions,
} from './rankRules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.GITRO_DATA_DIR
  ? path.resolve(process.env.GITRO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, '.auth_secret');

const SESSION_COOKIE_NAME = 'bida3d_session';
const SESSION_TTL_SEC = 30 * 24 * 3600;
const WS_TICKET_TTL_SEC = 120;
const PBKDF2_ITERATIONS = 100_000;
const VALID_CHAMPIONS = new Set(['braum', 'ekko', 'masteryi', 'nasus', 'spiderman', 'naruto']);
const USERNAME_REGEX = /^[a-z0-9._-]{3,24}$/;
const SOLE_ADMIN_USERNAME = SHARED_SOLE_ADMIN_USERNAME;
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export function isReservedAdminDisplayName(raw) {
  return sharedIsReservedAdminDisplayName(raw);
}

function isStrictAdminUser(u) {
  return isStrictAdminAccount(u);
}
const AUTH_MAX_ATTEMPTS = 8;
const AUTH_WINDOW_MS = 60_000;
const REGISTER_MAX_PER_IP = 3;
const REGISTER_MAX_PER_SUBNET_DAILY = 6;
const REGISTER_DAILY_WINDOW_MS = 24 * 60 * 60_000;
const REGISTER_ATTEMPTS_PER_IP = 15;
const REGISTER_WINDOW_MS = 15 * 60_000;
const REG_CHALLENGE_TTL_MS = 3 * 60_000;
const REG_POW_ZERO_BITS = 12;
const RANK_MATCH_COOLDOWN_MS = 20_000;

let cachedGoogleJwks = null;
let loaded = false;
let signingSecretCache = '';

/** @type {Map<string, any>} */
const usersById = new Map();
/** @type {Map<string, string>} */
const userIdByUsername = new Map();
/** @type {Map<string, string>} */
const userIdByGoogleSub = new Map();
/** @type {Map<string, { count: number, resetAt: number }>} */
const rateLimits = new Map();
/** @type {Map<string, number[]>} */
const pairWinHistory = new Map();
/** @type {Map<string, number[]>} */
const ipPairWinHistory = new Map();
/** @type {Map<string, number[]>} */
const feederWinHistory = new Map();
/** @type {Map<string, { tag: string; kind: 'ip' | 'subnet'; hint: string; reason: string; bannedAt: number; expiresAt: number | null; bannedBy: string }>} */
const bannedNetworks = new Map();
/** @type {Map<string, number>} */
const usedRegNonces = new Map();
/** @type {Map<string, number[]>} */
const registerSubnetHistory = new Map();
/** @type {Array<{ actor: string, action: string, targetId: string, detail: string, createdAt: number }>} */
const adminAuditLogs = [];
function recordAuditLog(actor, action, targetId, detail) {
  adminAuditLogs.unshift({
    actor: String(actor || 'admin').slice(0, 48),
    action: String(action || '').slice(0, 48),
    targetId: String(targetId || '').slice(0, 64),
    detail: String(detail || '').slice(0, 240),
    createdAt: Date.now(),
  });
  if (adminAuditLogs.length > 200) adminAuditLogs.length = 200;
}
/** @type {Record<string, unknown>} */
let storeMigrations = {};

function ensureDataLoaded() {
  if (loaded) return;
  loaded = true;
  let dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(USERS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      const list = Array.isArray(raw?.users) ? raw.users : [];
      storeMigrations = raw && typeof raw._migrations === 'object' && raw._migrations ? { ...raw._migrations } : {};
      for (const u of list) {
        if (u && typeof u.id === 'string') {
          usersById.set(u.id, u);
          if (u.username) userIdByUsername.set(String(u.username).toLowerCase(), u.id);
          if (u.googleSub) userIdByGoogleSub.set(u.googleSub, u.id);
        }
      }
      if (Array.isArray(raw?.bannedNetworks)) {
        for (const bn of raw.bannedNetworks) {
          if (bn && typeof bn.netTag === 'string' && bn.netTag) {
            bannedNetworks.set(bn.netTag, {
              netTag: bn.netTag,
              kind: bn.kind === 'subnet' ? 'subnet' : 'net',
              hint: String(bn.hint || 'net').slice(0, 32),
              reason: String(bn.reason || '').slice(0, 120),
              createdAt: Number(bn.createdAt) || Date.now(),
            });
          }
        }
      }
      if (!storeMigrations.strictRankOnlyV2) {
        storeMigrations.strictRankOnlyV2 = Date.now();
        dirty = true;
      }
    }
  } catch {
    // start clean on corrupted local file
  }
  if (dirty) {
    flushUsersToDisk();
  }
}

function flushUsersToDisk() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${USERS_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          _migrations: storeMigrations,
          users: [...usersById.values()],
          bannedNetworks: [...bannedNetworks.values()],
        },
        null,
        2
      ),
      'utf8'
    );
    fs.renameSync(tmp, USERS_FILE);
  } catch {
    // ignore disk errors on read-only containers
  }
}

export function extractHttpClientIp(req) {
  const remote = String(req?.socket?.remoteAddress || '127.0.0.1').trim();
  const trustProxy = process.env.TRUST_PROXY === '1';
  if (trustProxy) {
    const cf = String(req?.headers?.['cf-connecting-ip'] || '').trim();
    if (cf) return cf;
    const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0]?.trim();
    if (xff) return xff;
    const xri = String(req?.headers?.['x-real-ip'] || '').trim();
    if (xri) return xri;
  } else if (isLoopbackIp(remote)) {
    const cf = String(req?.headers?.['cf-connecting-ip'] || '').trim();
    if (cf) return cf;
  }
  return remote || '127.0.0.1';
}

function hmacHexShort(secret, input) {
  return crypto.createHmac('sha256', secret).update(input).digest('hex');
}

function b64UrlEnc(bufOrStr) {
  return Buffer.from(bufOrStr)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function b64UrlDec(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function safeEqualStr(a, b) {
  const ab = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function deriveNetworkInfo(rawIp) {
  if (isLoopbackIp(rawIp)) {
    return { netTag: 'loopback', subnetTag: 'loopback', ipHint: 'local', isLoopback: true };
  }
  const secret = getSigningSecret();
  const ipKey = normalizeClientIpKey(rawIp);
  const subKey = normalizeClientSubnetKey(rawIp);
  const netSig = b64UrlEnc(crypto.createHmac('sha256', secret).update(`net:${ipKey}`).digest());
  const subSig = b64UrlEnc(crypto.createHmac('sha256', secret).update(`sub:${subKey}`).digest());
  return {
    netTag: `n_${netSig.slice(0, 14)}`,
    subnetTag: `s_${subSig.slice(0, 14)}`,
    ipHint: maskClientIpHint(rawIp),
    isLoopback: false,
  };
}

export function isNetworkBannedTags(netTag, subnetTag) {
  for (const tag of [netTag, subnetTag]) {
    if (!tag || tag === 'loopback') continue;
    const hit = bannedNetworks.get(tag);
    if (hit) {
      return { banned: true, reason: String(hit.reason || '') };
    }
  }
  return { banned: false, reason: '' };
}

export function inspectNetwork(rawIp) {
  ensureDataLoaded();
  const info = deriveNetworkInfo(rawIp);
  const ban = info.isLoopback ? { banned: false, reason: '' } : isNetworkBannedTags(info.netTag, info.subnetTag);
  return {
    ...info,
    banned: ban.banned,
    banReason: ban.reason,
  };
}

export function touchUserNetwork(userId, rawIp) {
  ensureDataLoaded();
  if (!userId) return;
  const u = usersById.get(userId);
  if (!u) return;
  const info = deriveNetworkInfo(rawIp);
  u.lastNetTag = info.netTag;
  u.lastSubnetTag = info.subnetTag;
  u.lastIpHint = info.ipHint;
  u.lastSeenAt = Date.now();
  flushUsersToDisk();
}

function issueRegChallenge(netTag, secret, difficulty = REG_POW_ZERO_BITS) {
  const nonce = crypto.randomBytes(10).toString('hex');
  const exp = Math.floor(Date.now() / 1000) + Math.floor(REG_CHALLENGE_TTL_MS / 1000);
  const prefix = `bida_${nonce}`;
  const payload = b64UrlEnc(JSON.stringify({ nonce, netTag, exp, difficulty, prefix }));
  const sig = b64UrlEnc(crypto.createHmac('sha256', secret).update(`regpow:${payload}`).digest());
  return {
    challengeToken: `${payload}.${sig}`,
    prefix,
    difficulty,
  };
}

function verifyRegChallenge(challengeToken, challengeNonce, expectedNetTag, secret) {
  const tok = String(challengeToken || '').trim();
  const nonceStr = String(challengeNonce || '').trim().slice(0, 32);
  if (!tok || !nonceStr) return false;
  const dot = tok.indexOf('.');
  if (dot <= 0 || dot >= tok.length - 1) return false;
  const payloadB64 = tok.slice(0, dot);
  const sigB64 = tok.slice(dot + 1);
  const expectedSig = b64UrlEnc(crypto.createHmac('sha256', secret).update(`regpow:${payloadB64}`).digest());
  if (!safeEqualStr(sigB64, expectedSig)) return false;

  let parsed;
  try {
    parsed = JSON.parse(b64UrlDec(payloadB64).toString('utf8'));
  } catch {
    return false;
  }
  if (
    !parsed ||
    typeof parsed.nonce !== 'string' ||
    typeof parsed.prefix !== 'string' ||
    typeof parsed.exp !== 'number' ||
    typeof parsed.difficulty !== 'number'
  ) {
    return false;
  }
  const now = Date.now();
  if (parsed.exp * 1000 <= now) return false;
  if (parsed.netTag !== expectedNetTag) return false;

  const digest = crypto.createHash('sha256').update(`${parsed.prefix}:${nonceStr}`).digest();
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

  for (const [k, expAt] of usedRegNonces) {
    if (expAt < now) usedRegNonces.delete(k);
  }
  if (usedRegNonces.has(parsed.nonce)) return false;
  usedRegNonces.set(parsed.nonce, parsed.exp * 1000);
  if (usedRegNonces.size > 2000) {
    const oldest = usedRegNonces.keys().next().value;
    if (oldest) usedRegNonces.delete(oldest);
  }
  return true;
}

async function verifyTurnstileIfConfigured(turnstileSecretKey, turnstileToken, remoteIp) {
  const secretKey = String(turnstileSecretKey || '').trim();
  if (!secretKey) return true;
  const tok = String(turnstileToken || '').trim();
  if (!tok) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', secretKey);
    form.set('response', tok);
    if (remoteIp && !isLoopbackIp(remoteIp)) form.set('remoteip', remoteIp);
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    return Boolean(data && data.success);
  } catch {
    return false;
  }
}

function getSigningSecret() {
  const envSecret = String(process.env.AUTH_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;
  if (signingSecretCache) return signingSecretCache;

  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(SECRET_FILE)) {
      const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) {
        signingSecretCache = existing;
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE, generated, 'utf8');
    signingSecretCache = generated;
    return generated;
  } catch {
    signingSecretCache = crypto.randomBytes(32).toString('hex');
    return signingSecretCache;
  }
}

function sanitizeDisplayName(raw, fallback = 'Cơ thủ') {
  return sharedSanitizeDisplayName(raw, fallback);
}

function normalizeUsername(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

function sanitizeChampion(raw, fallback = 'braum') {
  const s = String(raw ?? '').trim().toLowerCase();
  return VALID_CHAMPIONS.has(s) ? s : fallback;
}

function hashPasswordPBKDF2(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(String(password), salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifyPasswordPBKDF2(password, stored) {
  if (!stored || !String(stored).startsWith('pbkdf2$')) return false;
  const parts = String(stored).split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) return false;
  const salt = Buffer.from(parts[2], 'hex');
  const expected = Buffer.from(parts[3], 'hex');
  const actual = crypto.pbkdf2Sync(String(password), salt, iterations, expected.length, 'sha256');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const norm = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

function hmacSign(secret, data) {
  return base64UrlEncode(crypto.createHmac('sha256', secret).update(data).digest());
}

function issueSessionToken(userId, secret, tokenVersion = 1) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const tv = Math.max(1, Math.trunc(Number(tokenVersion) || 1));
  const payload = base64UrlEncode(Buffer.from(JSON.stringify({ uid: userId, exp, tv }), 'utf8'));
  const sig = hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

function issueWsTicket(userId, secret, tokenVersion = 1) {
  const exp = Math.floor(Date.now() / 1000) + WS_TICKET_TTL_SEC;
  const tv = Math.max(1, Math.trunc(Number(tokenVersion) || 1));
  const payload = base64UrlEncode(
    Buffer.from(JSON.stringify({ uid: userId, exp, tv, purpose: 'ws' }), 'utf8')
  );
  const sig = hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

function verifySessionToken(token, secret, opts = {}) {
  if (!token || !secret) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const expectedSig = hmacSign(secret, payloadB64);
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
    if (typeof parsed.uid !== 'string' || !parsed.uid) return null;
    if (parsed.purpose === 'ws' && !opts.allowWsTicket) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    const tv = typeof parsed.tv === 'number' && Number.isFinite(parsed.tv) ? Math.trunc(parsed.tv) : 1;
    return { uid: parsed.uid, exp: parsed.exp, tv };
  } catch {
    return null;
  }
}

function extractRequestSessionToken(req) {
  const authHeader = String(req.headers['authorization'] || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieHeader = String(req.headers['cookie'] || '');
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return '';
}

function buildSessionSetCookie(token, isSecure) {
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

async function fetchGoogleJwks(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleJwks && cachedGoogleJwks.expiresAt > now) {
    return cachedGoogleJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(`Không tải được khóa xác thực Google (${res.status}).`);
  }
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  cachedGoogleJwks = { keys, expiresAt: now + 55 * 60_000 };
  return keys;
}

async function verifyGoogleIdToken(idToken, expectedClientId) {
  if (!expectedClientId) {
    throw new Error('Máy chủ chưa cấu hình GOOGLE_CLIENT_ID.');
  }
  const segments = String(idToken || '').trim().split('.');
  if (segments.length !== 3) {
    throw new Error('Token Google không đúng định dạng JWT.');
  }
  const [headerB64, payloadB64, sigB64] = segments;

  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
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

  const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(pubKey, base64UrlDecode(sigB64));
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

function toDTO(u) {
  const provider =
    u.authProvider === 'google'
      ? 'google'
      : u.authProvider === 'local'
      ? 'local'
      : 'guest';
  const selectedChampion = sanitizeChampion(u.selectedChampion, 'braum');
  const unlockedChampions = sanitizeUnlockedChampions(u.unlockedChampions, selectedChampion);
  return {
    id: u.id,
    username: u.username || '',
    email: u.email || '',
    displayName: u.displayName || 'Cơ thủ',
    avatarUrl: u.avatarUrl || '',
    selectedChampion,
    authProvider: provider,
    matchesPlayed: Number(u.matchesPlayed) || 0,
    wins: Number(u.wins) || 0,
    highRun: Number(u.highRun) || 0,
    coins: u.coins === undefined || u.coins === null ? INITIAL_COINS : sanitizeCoins(u.coins),
    rankPoints: sanitizeRankPoints(u.rankPoints),
    rankWins: Math.max(0, Number(u.rankWins) || 0),
    rankLosses: Math.max(0, Number(u.rankLosses) || 0),
    unlockedChampions,
    isAdmin: isStrictAdminUser(u),
    isBanned: Boolean(u.isBanned),
    banReason: String(u.banReason || ''),
    lastSeenAt: Number(u.lastSeenAt) || Number(u.updatedAt) || Number(u.createdAt) || 0,
    createdAt: Number(u.createdAt) || Date.now(),
    updatedAt: Number(u.updatedAt) || Date.now(),
  };
}

const settledRankKeys = new Set();
let leaderboardCache = null;

export function getUserSummaryForQueue(userId) {
  ensureDataLoaded();
  const u = usersById.get(userId);
  if (!u || u.authProvider === 'guest' || u.isBanned) return null;
  const dto = toDTO(u);
  return {
    id: dto.id,
    displayName: dto.displayName,
    selectedChampion: dto.selectedChampion,
    rankPoints: dto.rankPoints,
    coins: dto.coins,
    isAdmin: dto.isAdmin,
  };
}

export function resolveWsAuthUser(req) {
  ensureDataLoaded();
  const secret = getSigningSecret();
  let rawToken = extractRequestSessionToken(req);
  if (!rawToken) {
    try {
      const u = new URL(req.url || '/', 'http://localhost');
      rawToken = String(u.searchParams.get('wsTicket') || '').trim();
    } catch {
      rawToken = '';
    }
  }
  if (!rawToken) return null;
  const verified = verifySessionToken(rawToken, secret, { allowWsTicket: true });
  if (!verified) return null;
  const user = usersById.get(verified.uid);
  if (!user || user.authProvider === 'guest' || user.isBanned) return null;
  const currentTv = Math.max(1, Number(user.tokenVersion) || 1);
  if (verified.tv !== currentTv) return null;
  return toDTO(user);
}

export function settleRankedMatch({ matchKey, earlyAborted = false, outcomes }) {
  ensureDataLoaded();
  const cleanKey = String(matchKey || '').replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 64);
  if (!cleanKey) return { ok: false, results: [] };

  const seenIds = new Set();
  const validOutcomes = [];
  for (const o of outcomes || []) {
    const uid = String(o.userId || '').trim();
    if (!uid || seenIds.has(uid)) continue;
    const u = usersById.get(uid);
    if (!u || u.authProvider === 'guest') continue;
    seenIds.add(uid);
    validOutcomes.push({
      u,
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

  if (settledRankKeys.has(cleanKey)) {
    return { ok: true, alreadySettled: true, results: [] };
  }
  settledRankKeys.add(cleanKey);
  if (settledRankKeys.size > 300) {
    const oldest = settledRankKeys.values().next().value;
    if (oldest) settledRankKeys.delete(oldest);
  }

  const now = Date.now();
  const isEarlyAborted = Boolean(earlyAborted);
  let pairCapped = false;
  const feederWindowMs = 24 * 60 * 60_000;
  const isDisposableFeeder = (u) => {
    const rp = sanitizeRankPoints(u.rankPoints);
    const mp = Number(u.matchesPlayed) || 0;
    const rw = Number(u.rankWins) || 0;
    const ageMs = Math.max(0, now - (Number(u.createdAt) || now));
    return rp === 0 && rw === 0 && mp < RANK_FEEDER_MAX_MATCHES && ageMs < RANK_FEEDER_MAX_AGE_MS;
  };
  const loserIsFeeder = losers.some((l) => isDisposableFeeder(l.u));

  if (!isEarlyAborted) {
    for (const [k, tsList] of pairWinHistory) {
      const fresh = tsList.filter((t) => now - t < RANK_PAIR_WINDOW_MS);
      if (fresh.length === 0) pairWinHistory.delete(k);
      else pairWinHistory.set(k, fresh);
    }
    for (const [k, tsList] of ipPairWinHistory) {
      const fresh = tsList.filter((t) => now - t < RANK_PAIR_WINDOW_MS);
      if (fresh.length === 0) ipPairWinHistory.delete(k);
      else ipPairWinHistory.set(k, fresh);
    }
    for (const [k, tsList] of feederWinHistory) {
      const fresh = tsList.filter((t) => now - t < feederWindowMs);
      if (fresh.length === 0) feederWinHistory.delete(k);
      else feederWinHistory.set(k, fresh);
    }
    for (const w of winners) {
      if (now - (Number(w.u.lastRankedAt) || 0) < RANK_MATCH_COOLDOWN_MS) {
        pairCapped = true;
        break;
      }
      if (loserIsFeeder) {
        const fList = feederWinHistory.get(w.u.id) || [];
        if (fList.length >= RANK_FEEDER_DAILY_CAP) {
          pairCapped = true;
          break;
        }
      }
      for (const l of losers) {
        const pk = normalizePairKey(w.u.id, l.u.id);
        const list = pairWinHistory.get(pk) || [];
        if (list.length >= RANK_PAIR_MAX_FULL_REWARDS) {
          pairCapped = true;
          break;
        }
        const wNet = w.ipHash || String(w.u.lastNetTag || '');
        const lNet = l.ipHash || String(l.u.lastNetTag || '');
        if (wNet && lNet && wNet !== 'loopback' && wNet === lNet) {
          const ipList = ipPairWinHistory.get(wNet) || [];
          if (ipList.length >= RANK_SAME_IP_MAX_REWARDS) {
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
          const fList = feederWinHistory.get(w.u.id) || [];
          fList.push(now);
          feederWinHistory.set(w.u.id, fList);
        }
        for (const l of losers) {
          const pk = normalizePairKey(w.u.id, l.u.id);
          const list = pairWinHistory.get(pk) || [];
          list.push(now);
          pairWinHistory.set(pk, list);
          const wNet = w.ipHash || String(w.u.lastNetTag || '');
          const lNet = l.ipHash || String(l.u.lastNetTag || '');
          if (wNet && lNet && wNet !== 'loopback' && wNet === lNet) {
            const ipList = ipPairWinHistory.get(wNet) || [];
            ipList.push(now);
            ipPairWinHistory.set(wNet, ipList);
          }
        }
      }
    }
  }

  const results = [];
  for (const o of validOutcomes) {
    const u = o.u;
    const oldRp = sanitizeRankPoints(u.rankPoints);
    const oldCoins = u.coins === undefined || u.coins === null ? INITIAL_COINS : sanitizeCoins(u.coins);
    const won = o.won;
    const forfeit = o.forfeit;

    let rankDelta = 0;
    let coinsDelta = 0;
    let countMatch = true;
    let countWin = won;
    let countRankWin = false;
    let countRankLoss = false;

    if (isEarlyAborted) {
      if (!won && forfeit) {
        rankDelta = calcRankDelta(oldRp, false);
        coinsDelta = 0;
        countRankLoss = true;
      } else {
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
    const newCoins = sanitizeCoins(oldCoins + coinsDelta);

    if (countMatch || rankDelta !== 0 || countRankLoss) {
      u.coins = newCoins;
      u.rankPoints = newRp;
      u.rankWins = (Number(u.rankWins) || 0) + (countRankWin ? 1 : 0);
      u.rankLosses = (Number(u.rankLosses) || 0) + (countRankLoss ? 1 : 0);
      if (countMatch) {
        u.matchesPlayed = (Number(u.matchesPlayed) || 0) + 1;
        u.wins = (Number(u.wins) || 0) + (countWin ? 1 : 0);
        u.highRun = Math.max(Number(u.highRun) || 0, o.highRun);
        u.lastRankedAt = now;
      }
      u.updatedAt = now;
    }

    results.push({
      userId: u.id,
      seat: o.seat,
      won,
      forfeit,
      coinsDelta,
      rankDelta,
      oldRankPoints: oldRp,
      newRankPoints: newRp,
      coins: newCoins,
      ...(isEarlyAborted ? { earlyAborted: true } : {}),
      ...(pairCapped ? { pairCapped: true } : {}),
    });
  }
  leaderboardCache = null;
  flushUsersToDisk();
  return { ok: true, earlyAborted: isEarlyAborted, pairCapped, results };
}

export function settleCasualMatch({ matchKey, durationMs, outcomes }) {
  ensureDataLoaded();
  const rawKey = String(matchKey || '').replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 56);
  if (!rawKey) return { ok: false, results: [] };
  if (typeof durationMs === 'number' && durationMs < 10_000) {
    return { ok: false, results: [] };
  }
  const cleanKey = `casual:${rawKey}`.slice(0, 64);
  if (settledRankKeys.has(cleanKey)) {
    return { ok: true, alreadySettled: true, results: [] };
  }

  const seenIds = new Set();
  const validOutcomes = [];
  for (const o of outcomes || []) {
    const uid = String(o.userId || '').trim();
    if (!uid || seenIds.has(uid)) continue;
    seenIds.add(uid);
    const u = usersById.get(uid);
    if (!u || u.authProvider === 'guest' || u.isBanned) continue;
    validOutcomes.push({
      u,
      seat: Number(o.seat) || 0,
      won: Boolean(o.won),
      highRun: Math.max(0, Math.min(150, Math.floor(Number(o.highRun) || 0))),
    });
  }
  if (validOutcomes.length === 0) return { ok: false, results: [] };

  settledRankKeys.add(cleanKey);
  if (settledRankKeys.size > 300) {
    const oldest = settledRankKeys.values().next().value;
    if (oldest) settledRankKeys.delete(oldest);
  }

  const now = Date.now();
  const winners = validOutcomes.filter((o) => o.won);
  const losers = validOutcomes.filter((o) => !o.won);
  let pairCapped = false;
  if (winners.length > 0 && losers.length > 0) {
    for (const w of winners) {
      for (const l of losers) {
        const pk = `casual:${normalizePairKey(w.u.id, l.u.id)}`;
        const fresh = (pairWinHistory.get(pk) || []).filter((t) => now - t < RANK_PAIR_WINDOW_MS);
        pairWinHistory.set(pk, fresh);
        if (fresh.length >= 3) {
          pairCapped = true;
          break;
        }
      }
      if (pairCapped) break;
    }
    if (!pairCapped) {
      for (const w of winners) {
        for (const l of losers) {
          const pk = `casual:${normalizePairKey(w.u.id, l.u.id)}`;
          const list = pairWinHistory.get(pk) || [];
          list.push(now);
          pairWinHistory.set(pk, list);
        }
      }
    }
  }

  const results = [];
  for (const o of validOutcomes) {
    const u = o.u;
    const oldCoins = u.coins === undefined || u.coins === null ? INITIAL_COINS : sanitizeCoins(u.coins);
    const coinsDelta = pairCapped ? 0 : o.won ? COIN_REWARDS.online.win : COIN_REWARDS.online.loss;
    const newCoins = sanitizeCoins(oldCoins + coinsDelta);
    if (!pairCapped) {
      u.coins = newCoins;
      u.matchesPlayed = (Number(u.matchesPlayed) || 0) + 1;
      u.wins = (Number(u.wins) || 0) + (o.won ? 1 : 0);
      u.highRun = Math.max(Number(u.highRun) || 0, o.highRun);
      u.updatedAt = now;
    }
    results.push({
      userId: u.id,
      seat: o.seat,
      won: o.won,
      coinsDelta,
      coins: newCoins,
      ...(pairCapped ? { pairCapped: true } : {}),
    });
  }
  if (!pairCapped) {
    leaderboardCache = null;
    flushUsersToDisk();
  }
  return { ok: true, pairCapped, results };
}

function resolveAuthenticatedUser(req, secret, opts = {}) {
  const rawToken = extractRequestSessionToken(req);
  if (!rawToken) return null;
  const verified = verifySessionToken(rawToken, secret);
  if (!verified) return null;
  const u = usersById.get(verified.uid) || null;
  if (!u) return null;
  const currentTv = Math.max(1, Number(u.tokenVersion) || 1);
  if (verified.tv !== currentTv) return null;
  if (!opts.allowBanned && u.isBanned) return null;
  return u;
}

function findUserByLoginId(loginId) {
  const norm = String(loginId || '').trim().toLowerCase();
  if (!norm) return null;
  const uid = userIdByUsername.get(norm);
  if (uid && usersById.has(uid)) return usersById.get(uid);
  for (const u of usersById.values()) {
    if (u.passwordHash && String(u.email || '').toLowerCase() === norm) {
      return u;
    }
  }
  return null;
}

function checkRateLimit(key, maxAttempts = AUTH_MAX_ATTEMPTS) {
  const now = Date.now();
  const rec = rateLimits.get(key);
  if (!rec || rec.resetAt <= now) return true;
  return rec.count < maxAttempts;
}

function recordFailure(key, windowMs = AUTH_WINDOW_MS) {
  const now = Date.now();
  const rec = rateLimits.get(key);
  if (!rec || rec.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
  } else {
    rec.count += 1;
  }
}

function sendAuthJSON(req, res, status, payload, setSessionToken = undefined) {
  const reqOrigin = `http://${req.headers['host'] || 'localhost'}`;
  const origin = String(req.headers['origin'] || '');
  const extraAllowed = String(process.env.ALLOWED_ORIGINS || '').trim();
  const allowedOrigin = origin && isAllowedHttpOrigin(origin, reqOrigin, extraAllowed);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), usb=()',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  if (setSessionToken !== undefined) {
    const proto = String(req.headers['x-forwarded-proto'] || '');
    const isSecure = proto === 'https';
    headers['Set-Cookie'] = buildSessionSetCookie(setSessionToken, isSecure);
  }
  res.writeHead(status, headers);
  res.end(status === 204 ? '' : JSON.stringify(payload));
}

function isAdminApiRoute(pathname) {
  return (
    pathname === '/api/admin/overview' ||
    pathname === '/api/admin/purge-suspects' ||
    pathname === '/api/admin/ips/ban' ||
    pathname.startsWith('/api/admin/ips/') ||
    pathname === '/api/admin/rooms/sweep' ||
    pathname.startsWith('/api/admin/rooms/') ||
    pathname.startsWith('/api/admin/users/')
  );
}

export function isAuthOrProfileRoute(pathname) {
  return (
    pathname === '/api/auth/session' ||
    pathname === '/api/auth/ws-ticket' ||
    pathname === '/api/auth/challenge' ||
    pathname === '/api/auth/register' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/google' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/profile' ||
    pathname === '/api/profile/match-result' ||
    pathname === '/api/leaderboard' ||
    pathname === '/api/shop/unlock' ||
    isAdminApiRoute(pathname)
  );
}

export function handleAuthOrProfileApi(req, res, urlObj, readBody, adminHooks = {}) {
  const pathname = urlObj.pathname;
  if (!isAuthOrProfileRoute(pathname)) return false;

  ensureDataLoaded();
  const secret = getSigningSecret();
  const googleClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const reqOrigin = `http://${req.headers['host'] || 'localhost'}`;
  const originHeader = String(req.headers['origin'] || '');
  const extraAllowed = String(process.env.ALLOWED_ORIGINS || '').trim();

  if (originHeader && !isAllowedHttpOrigin(originHeader, reqOrigin, extraAllowed)) {
    if (req.method === 'OPTIONS') {
      res.writeHead(403);
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendAuthJSON(req, res, 403, { ok: false, error: 'Nguồn truy cập không được phép (Origin rejected).' });
      return true;
    }
  }
  if (!originHeader && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    const authHdr = String(req.headers['authorization'] || '');
    const refHdr = String(req.headers['referer'] || '');
    if (!authHdr.startsWith('Bearer ') && refHdr) {
      let refOrigin = '';
      try {
        refOrigin = new URL(refHdr).origin;
      } catch {
        refOrigin = 'invalid://origin';
      }
      if (!isAllowedHttpOrigin(refOrigin, reqOrigin, extraAllowed)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Nguồn truy cập không hợp lệ (Referer rejected).' });
        return true;
      }
    }
  }

  if (req.method === 'OPTIONS') {
    sendAuthJSON(req, res, 204, {});
    return true;
  }

  if (isAdminApiRoute(pathname)) {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!caller || caller.authProvider === 'guest') {
      sendAuthJSON(req, res, 401, { ok: false, error: 'Chưa đăng nhập.' });
      return true;
    }
    if (!isStrictAdminUser(caller)) {
      sendAuthJSON(req, res, 403, {
        ok: false,
        error: 'Chỉ quản trị viên Cần Thơ (@sang_107) mới có quyền truy cập.',
      });
      return true;
    }

    if (pathname === '/api/admin/overview' && req.method === 'GET') {
      const snapshot = adminHooks.getOnlineSnapshot?.() ?? {
        byUid: new Map(),
        anonymousOnline: 0,
        totalOnline: 0,
        totalInMatch: 0,
      };
      const allNonGuest = [...usersById.values()].filter((u) => u && u.authProvider !== 'guest');
      const netCounts = new Map();
      for (const u of allNonGuest) {
        const nt = String(u.lastNetTag || '');
        if (nt && nt !== 'loopback') {
          netCounts.set(nt, (netCounts.get(nt) || 0) + 1);
        }
      }
      let bannedUsers = 0;
      let onlineRegisteredUsers = 0;
      let inMatchRegisteredUsers = 0;
      const users = allNonGuest
        .map((u) => {
          const dto = toDTO(u);
          if (dto.isBanned) bannedUsers += 1;
          const live = snapshot.byUid.get(u.id);
          const online = Boolean(live);
          const inMatch = Boolean(live?.inMatch);
          if (online) onlineRegisteredUsers += 1;
          if (inMatch) inMatchRegisteredUsers += 1;
          const netTag = String(u.lastNetTag || '');
          return {
            ...dto,
            networkTag: netTag,
            subnetTag: String(u.lastSubnetTag || ''),
            ipHint: String(u.lastIpHint || ''),
            sameNetUsers: netTag && netTag !== 'loopback' ? netCounts.get(netTag) || 1 : 0,
            online,
            inMatch,
            tabs: live?.tabs ?? 0,
            connectedAt: live?.connectedAt ?? null,
          };
        })
        .sort((a, b) => {
          const rank = (u) => (u.inMatch ? 3 : u.online ? 2 : u.isAdmin ? 1 : 0);
          const rd = rank(b) - rank(a);
          if (rd !== 0) return rd;
          return (b.lastSeenAt || b.updatedAt) - (a.lastSeenAt || a.updatedAt);
        });
      const rooms = adminHooks.getActiveRooms?.() ?? [];
      const bannedNetList = [...bannedNetworks.values()].sort((a, b) => b.createdAt - a.createdAt);
      sendAuthJSON(req, res, 200, {
        ok: true,
        summary: {
          totalUsers: users.length,
          onlineUsers: Math.max(snapshot.totalOnline, onlineRegisteredUsers),
          onlineRegisteredUsers,
          inMatchUsers: Math.max(snapshot.totalInMatch, inMatchRegisteredUsers),
          anonymousOnline: snapshot.anonymousOnline,
          bannedUsers,
          bannedNetworksCount: bannedNetList.length,
          activeRooms: rooms.length,
        },
        users,
        rooms,
        bannedNetworks: bannedNetList,
        auditLogs: adminAuditLogs.slice(0, 30),
        serverTime: Date.now(),
      });
      return true;
    }

    if (pathname === '/api/admin/ips/ban' && req.method === 'POST') {
      readBody(req).then((body) => {
        const targetUid = String(body.userId || '').trim();
        const scope = body.scope === 'subnet' ? 'subnet' : 'net';
        let netTag = String(body.netTag || '').trim().slice(0, 32);
        let hint = String(body.hint || '').trim().slice(0, 32);
        if (!netTag && targetUid) {
          const tUser = usersById.get(targetUid);
          if (tUser) {
            netTag = scope === 'subnet' ? String(tUser.lastSubnetTag || '') : String(tUser.lastNetTag || '');
            hint = String(tUser.lastIpHint || '');
          }
        }
        if (!netTag || netTag === 'loopback') {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Không có địa chỉ mạng IP hợp lệ để chặn.' });
          return;
        }
        const reason = String(body.reason ?? 'Chặn IP do buff bẩn / spam tài khoản')
          .replace(/[\r\n\t<>]/g, '')
          .trim()
          .slice(0, 120);
        const now = Date.now();
        bannedNetworks.set(netTag, {
          netTag,
          kind: scope,
          hint: hint || 'net',
          reason,
          createdAt: now,
        });
        const banUsers = body.banUsers !== false;
        let bannedAccounts = 0;
        if (banUsers) {
          for (const u of usersById.values()) {
            if (!u || u.authProvider === 'guest' || isStrictAdminUser(u)) continue;
            if (u.lastNetTag === netTag || u.lastSubnetTag === netTag) {
              u.isBanned = true;
              u.banReason = reason;
              u.tokenVersion = Math.max(1, Number(u.tokenVersion) || 1) + 1;
              u.updatedAt = now;
              adminHooks.disconnectUserSockets?.(u.id, `Mạng IP bị chặn: ${reason}`);
              bannedAccounts += 1;
            }
          }
          if (bannedAccounts > 0) leaderboardCache = null;
        }
        flushUsersToDisk();
        adminHooks.disconnectNetworkSockets?.(netTag, `Mạng IP bị quản trị viên chặn: ${reason}`);
        recordAuditLog(caller.username || caller.id, 'ban_ip', netTag, `scope=${scope}, accountsBanned=${bannedAccounts}`);
        sendAuthJSON(req, res, 200, { ok: true, netTag, bannedAccounts });
      });
      return true;
    }

    const ipUnbanMatch = pathname.match(/^\/api\/admin\/ips\/([A-Za-z0-9_-]+)$/);
    if (ipUnbanMatch && req.method === 'DELETE') {
      const netTag = ipUnbanMatch[1];
      bannedNetworks.delete(netTag);
      flushUsersToDisk();
      recordAuditLog(caller.username || caller.id, 'unban_ip', netTag, 'Unbanned network tag');
      sendAuthJSON(req, res, 200, { ok: true, netTag });
      return true;
    }

    if (pathname === '/api/admin/purge-suspects' && req.method === 'POST') {
      readBody(req).then((body) => {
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
          sendAuthJSON(req, res, 400, { ok: false, error: 'Tiền tố lọc cần tối thiểu 2 ký tự (ví dụ: rb0 hoặc rk0).' });
          return;
        }
        if (mode === 'network' && (!netTag || netTag === 'loopback')) {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Thiếu mã mạng IP hợp lệ.' });
          return;
        }
        const targets = [...usersById.values()].filter((u) => {
          if (!u || u.authProvider === 'guest' || isStrictAdminUser(u)) return false;
          if (mode === 'prefix') {
            const un = String(u.username || '').toLowerCase();
            const dn = String(u.displayName || '').toLowerCase();
            return un.startsWith(prefix) || dn.startsWith(prefix);
          }
          if (mode === 'network') {
            return u.lastNetTag === netTag || u.lastSubnetTag === netTag;
          }
          return (
            Number(u.matchesPlayed || 0) <= 1 &&
            Number(u.wins || 0) === 0 &&
            Number(u.rankWins || 0) === 0 &&
            sanitizeRankPoints(u.rankPoints) === 0
          );
        });
        const now = Date.now();
        for (const u of targets) {
          if (action === 'delete') {
            adminHooks.disconnectUserSockets?.(u.id, 'Tài khoản bot/clone đã bị quản trị viên dọn dẹp.');
            usersById.delete(u.id);
            if (u.username) userIdByUsername.delete(String(u.username).toLowerCase());
            if (u.googleSub) userIdByGoogleSub.delete(u.googleSub);
          } else if (action === 'ban') {
            u.isBanned = true;
            u.banReason = reason;
            u.tokenVersion = Math.max(1, Number(u.tokenVersion) || 1) + 1;
            u.updatedAt = now;
            adminHooks.disconnectUserSockets?.(u.id, `Tài khoản bị khóa: ${reason}`);
          } else {
            u.rankPoints = 0;
            u.rankWins = 0;
            u.rankLosses = 0;
            u.updatedAt = now;
          }
        }
        if (targets.length > 0) {
          leaderboardCache = null;
          flushUsersToDisk();
        }
        recordAuditLog(
          caller.username || caller.id,
          `purge_${mode}_${action}`,
          mode === 'prefix' ? prefix : mode === 'network' ? netTag : 'zero_clones',
          `affected=${targets.length}`
        );
        sendAuthJSON(req, res, 200, { ok: true, affectedCount: targets.length });
      });
      return true;
    }

    if (pathname === '/api/admin/rooms/sweep' && req.method === 'POST') {
      const result = adminHooks.sweepStaleRooms?.() ?? { checked: 0, removed: 0, remaining: 0 };
      recordAuditLog(caller.username || caller.id, 'sweep_rooms', 'all', `checked=${result.checked}, removed=${result.removed}`);
      sendAuthJSON(req, res, 200, { ok: true, ...result });
      return true;
    }

    const roomAdminMatch = pathname.match(/^\/api\/admin\/rooms\/([A-Za-z0-9]+)$/);
    if (roomAdminMatch && req.method === 'DELETE') {
      const code = roomAdminMatch[1].toUpperCase().slice(0, 10);
      const result = adminHooks.forceCloseRoom?.(code, 'Quản trị viên đã đóng bàn này.') ?? {
        ok: true,
        code,
      };
      recordAuditLog(caller.username || caller.id, 'close_room', code, 'Force-closed public room');
      sendAuthJSON(req, res, 200, { ok: result.ok, code: result.code });
      return true;
    }

    const userMatch = pathname.match(/^\/api\/admin\/users\/([A-Za-z0-9_-]+)(?:\/(kick))?$/);
    if (!userMatch) {
      sendAuthJSON(req, res, 404, { ok: false, error: 'Đường dẫn quản trị không hợp lệ.' });
      return true;
    }
    const target = usersById.get(userMatch[1]);
    const subAction = userMatch[2] || '';
    if (!target || target.authProvider === 'guest') {
      sendAuthJSON(req, res, 404, { ok: false, error: 'Không tìm thấy tài khoản.' });
      return true;
    }
    const targetIsAdmin = isStrictAdminUser(target);

    if (subAction === 'kick' && req.method === 'POST') {
      if (targetIsAdmin) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Không thể thu hồi phiên của quản trị viên duy nhất.' });
        return true;
      }
      target.tokenVersion = Math.max(1, Number(target.tokenVersion) || 1) + 1;
      target.updatedAt = Date.now();
      recordAuditLog(caller.username || caller.id, 'kick_user', target.id, target.username || target.displayName);
      flushUsersToDisk();
      adminHooks.disconnectUserSockets?.(target.id, 'Quản trị viên đã đăng xuất phiên hoạt động của bạn.');
      sendAuthJSON(req, res, 200, { ok: true, id: target.id });
      return true;
    }

    if (!subAction && req.method === 'PUT') {
      readBody(req).then((body) => {
        const nextName =
          body.displayName !== undefined
            ? sanitizeDisplayName(body.displayName, target.displayName)
            : target.displayName;
        if (!targetIsAdmin && isReservedAdminDisplayName(nextName)) {
          sendAuthJSON(req, res, 409, {
            ok: false,
            error: 'Tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.',
          });
          return;
        }
        const wasBanned = Boolean(target.isBanned);
        let passwordChanged = false;
        if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
          if (body.newPassword.length < 6 || body.newPassword.length > 64) {
            sendAuthJSON(req, res, 400, { ok: false, error: 'Mật khẩu mới cần từ 6 đến 64 ký tự.' });
            return;
          }
          target.passwordHash = hashPasswordPBKDF2(body.newPassword);
          passwordChanged = true;
        }
        if (typeof body.isBanned === 'boolean') {
          if (body.isBanned && targetIsAdmin) {
            sendAuthJSON(req, res, 400, { ok: false, error: 'Không thể khóa tài khoản quản trị viên duy nhất.' });
            return;
          }
          target.isBanned = body.isBanned;
          target.banReason = body.isBanned
            ? String(body.banReason ?? '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 120)
            : '';
        } else if (body.banReason !== undefined && target.isBanned) {
          target.banReason = String(body.banReason ?? '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 120);
        }
        target.displayName = nextName;
        if (body.selectedChampion !== undefined) {
          target.selectedChampion = sanitizeChampion(body.selectedChampion, target.selectedChampion);
        }
        if (body.matchesPlayed !== undefined) {
          target.matchesPlayed = Math.max(0, Math.min(999_999, Math.trunc(Number(body.matchesPlayed) || 0)));
        }
        if (body.wins !== undefined) {
          target.wins = Math.min(
            Number(target.matchesPlayed) || 0,
            Math.max(0, Math.min(999_999, Math.trunc(Number(body.wins) || 0)))
          );
        }
        if (body.highRun !== undefined) {
          target.highRun = Math.max(0, Math.min(999, Math.trunc(Number(body.highRun) || 0)));
        }
        if (body.coins !== undefined) {
          target.coins = sanitizeCoins(body.coins);
        }
        if (body.resetRank === true) {
          target.rankPoints = 0;
          target.rankWins = 0;
          target.rankLosses = 0;
        } else {
          if (body.rankPoints !== undefined) {
            target.rankPoints = sanitizeRankPoints(body.rankPoints);
          }
          if (body.rankWins !== undefined) {
            target.rankWins = Math.max(0, Math.min(999_999, Math.trunc(Number(body.rankWins) || 0)));
          }
          if (body.rankLosses !== undefined) {
            target.rankLosses = Math.max(0, Math.min(999_999, Math.trunc(Number(body.rankLosses) || 0)));
          }
        }
        leaderboardCache = null;
        if ((!wasBanned && target.isBanned) || (passwordChanged && !targetIsAdmin)) {
          target.tokenVersion = Math.max(1, Number(target.tokenVersion) || 1) + 1;
        }
        target.updatedAt = Date.now();
        recordAuditLog(
          caller.username || caller.id,
          body.resetRank === true ? 'reset_rank' : target.isBanned && !wasBanned ? 'ban_user' : !target.isBanned && wasBanned ? 'unban_user' : 'edit_user',
          target.id,
          `rp=${target.rankPoints}, coins=${target.coins}, banned=${Boolean(target.isBanned)}`
        );
        flushUsersToDisk();
        if (!wasBanned && target.isBanned) {
          adminHooks.disconnectUserSockets?.(
            target.id,
            target.banReason
              ? `Tài khoản của bạn đã bị khóa: ${target.banReason}`
              : 'Tài khoản của bạn đã bị quản trị viên khóa.'
          );
        } else if (passwordChanged && !targetIsAdmin) {
          adminHooks.disconnectUserSockets?.(
            target.id,
            'Quản trị viên đã đặt lại mật khẩu. Vui lòng đăng nhập lại.'
          );
        }
        sendAuthJSON(req, res, 200, { ok: true, user: toDTO(target) });
      });
      return true;
    }

    if (!subAction && req.method === 'DELETE') {
      if (targetIsAdmin) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Không thể xóa tài khoản quản trị viên duy nhất.' });
        return true;
      }
      adminHooks.disconnectUserSockets?.(target.id, 'Tài khoản của bạn đã bị quản trị viên xóa.');
      usersById.delete(target.id);
      if (target.username) userIdByUsername.delete(String(target.username).toLowerCase());
      if (target.googleSub) userIdByGoogleSub.delete(target.googleSub);
      recordAuditLog(caller.username || caller.id, 'delete_user', target.id, target.username || target.displayName);
      leaderboardCache = null;
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, deletedId: target.id });
      return true;
    }

    sendAuthJSON(req, res, 405, { ok: false, error: 'Method not allowed' });
    return true;
  }

  if ((pathname === '/api/auth/session' || pathname === '/api/profile') && req.method === 'GET') {
    const existing = resolveAuthenticatedUser(req, secret, { allowBanned: true });
    if (!existing || existing.authProvider === 'guest') {
      sendAuthJSON(req, res, 200, {
        ok: true,
        authenticated: false,
        user: null,
        googleClientId,
      });
      return true;
    }
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    if (existing.isBanned || (net.banned && !isStrictAdminUser(existing))) {
      const banMsg =
        net.banned && !existing.isBanned
          ? net.banReason
            ? `Mạng IP đã bị chặn: ${net.banReason}`
            : 'Mạng IP của bạn đã bị quản trị viên chặn.'
          : existing.banReason
          ? `Tài khoản đã bị khóa: ${existing.banReason}`
          : 'Tài khoản đã bị quản trị viên khóa.';
      sendAuthJSON(
        req,
        res,
        200,
        {
          ok: true,
          authenticated: false,
          banned: true,
          error: banMsg,
          user: null,
          googleClientId,
        },
        ''
      );
      return true;
    }
    if (!existing.lastNetTag) {
      existing.lastNetTag = net.netTag;
      existing.lastSubnetTag = net.subnetTag;
      existing.lastIpHint = net.ipHint;
      flushUsersToDisk();
    }
    const token = issueSessionToken(existing.id, secret, Number(existing.tokenVersion) || 1);
    sendAuthJSON(
      req,
      res,
      200,
      {
        ok: true,
        authenticated: true,
        user: toDTO(existing),
        googleClientId,
      },
      token
    );
    return true;
  }

  if (pathname === '/api/auth/ws-ticket' && (req.method === 'GET' || req.method === 'POST')) {
    const existing = resolveAuthenticatedUser(req, secret);
    if (!existing || existing.authProvider === 'guest') {
      sendAuthJSON(req, res, 200, { ok: true, authenticated: false, wsTicket: '' });
      return true;
    }
    const ticket = issueWsTicket(existing.id, secret, Number(existing.tokenVersion) || 1);
    sendAuthJSON(req, res, 200, { ok: true, authenticated: true, wsTicket: ticket });
    return true;
  }

  if (pathname === '/api/auth/challenge' && (req.method === 'GET' || req.method === 'POST')) {
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    if (net.banned) {
      sendAuthJSON(req, res, 403, {
        ok: false,
        error: net.banReason
          ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
          : 'Mạng IP của bạn đã bị quản trị viên chặn.',
      });
      return true;
    }
    const ch = issueRegChallenge(net.netTag, secret, REG_POW_ZERO_BITS);
    sendAuthJSON(req, res, 200, {
      ok: true,
      ...ch,
      turnstileSiteKey: String(process.env.TURNSTILE_SITE_KEY || '').trim(),
    });
    return true;
  }

  if (pathname === '/api/auth/register' && req.method === 'POST') {
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    if (net.banned) {
      sendAuthJSON(req, res, 403, {
        ok: false,
        error: net.banReason
          ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
          : 'Mạng IP của bạn đã bị quản trị viên chặn.',
      });
      return true;
    }
    const regKey = `reg:${net.netTag}`;
    const regDailyKey = `reg24h:${net.netTag}`;
    const regSubnetKey = `regsub:${net.subnetTag}`;
    const regAttemptKey = `reg_att:${net.netTag}`;
    const regLimit = Math.max(
      1,
      Math.trunc(Number(process.env.REGISTER_RATE_LIMIT) || (net.isLoopback ? 8 : REGISTER_MAX_PER_IP))
    );
    if (
      !checkRateLimit(regKey, regLimit) ||
      (!net.isLoopback && !checkRateLimit(regDailyKey, 5)) ||
      (!net.isLoopback && !checkRateLimit(regSubnetKey, REGISTER_MAX_PER_SUBNET_DAILY)) ||
      !checkRateLimit(regAttemptKey, REGISTER_ATTEMPTS_PER_IP)
    ) {
      sendAuthJSON(req, res, 429, {
        ok: false,
        error: 'Bạn đã tạo quá nhiều tài khoản từ mạng IP này. Vui lòng thử lại sau.',
      });
      return true;
    }
    recordFailure(regAttemptKey, REGISTER_WINDOW_MS);

    readBody(req).then(async (body) => {
      const challengeToken = String(body.challengeToken ?? '').trim();
      const challengeNonce = String(body.challengeNonce ?? '').trim();
      if (!verifyRegChallenge(challengeToken, challengeNonce, net.netTag, secret)) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Phiên xác thực chống bot không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
        });
        return;
      }
      const turnstileToken = String(body.turnstileToken ?? '').trim();
      const okTurnstile = await verifyTurnstileIfConfigured(
        process.env.TURNSTILE_SECRET_KEY,
        turnstileToken,
        clientIp
      );
      if (!okTurnstile) {
        sendAuthJSON(req, res, 403, {
          ok: false,
          error: 'Xác thực Turnstile thất bại. Vui lòng thử lại.',
        });
        return;
      }

      const username = normalizeUsername(body.username);
      const password = String(body.password ?? '');
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 120);

      if (!USERNAME_REGEX.test(username)) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Tên tài khoản cần từ 3–24 ký tự (chữ thường a-z, số 0-9, dấu chấm hoặc gạch dưới).',
        });
        return;
      }
      if (!isValidEmail(email)) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Địa chỉ email không hợp lệ.',
        });
        return;
      }
      if (password.length < 6 || password.length > 64) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Mật khẩu cần từ 6 đến 64 ký tự.',
        });
        return;
      }
      const displayName = sanitizeDisplayName(body.displayName || username, username);
      if (
        (isReservedAdminDisplayName(displayName) || isReservedAdminDisplayName(username)) &&
        username !== SOLE_ADMIN_USERNAME
      ) {
        sendAuthJSON(req, res, 409, {
          ok: false,
          error: 'Tên tài khoản hoặc tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.',
        });
        return;
      }
      if (userIdByUsername.has(username)) {
        sendAuthJSON(req, res, 409, {
          ok: false,
          error: 'Tên tài khoản này đã có người đăng ký.',
        });
        return;
      }

      const passwordHash = hashPasswordPBKDF2(password);
      recordFailure(regKey, REGISTER_WINDOW_MS);
      if (!net.isLoopback) {
        recordFailure(regDailyKey, REGISTER_DAILY_WINDOW_MS);
        recordFailure(regSubnetKey, 60 * 60_000);
      }
      const rawChamp = sanitizeChampion(body.selectedChampion, 'braum');
      const selectedChampion = FREE_CHAMPIONS.includes(rawChamp) ? rawChamp : 'braum';
      const now = Date.now();
      const id = `u_${crypto.randomBytes(12).toString('hex')}`;
      const user = {
        id,
        username,
        passwordHash,
        googleSub: null,
        email,
        displayName,
        avatarUrl: '',
        selectedChampion,
        authProvider: 'local',
        matchesPlayed: 0,
        wins: 0,
        highRun: 0,
        coins: INITIAL_COINS,
        rankPoints: 0,
        rankWins: 0,
        rankLosses: 0,
        unlockedChampions: [...FREE_CHAMPIONS],
        aiRewardDay: '',
        aiRewardCount: 0,
        lastNetTag: net.netTag,
        lastSubnetTag: net.subnetTag,
        lastIpHint: net.ipHint,
        lastRankedAt: 0,
        isBanned: false,
        banReason: '',
        tokenVersion: 1,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(id, user);
      userIdByUsername.set(username, id);
      flushUsersToDisk();

      const token = issueSessionToken(user.id, secret, 1);
      sendAuthJSON(
        req,
        res,
        200,
        {
          ok: true,
          authenticated: true,
          user: toDTO(user),
          sessionToken: token,
          googleClientId,
        },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    readBody(req).then((body) => {
      const loginId = String(body.loginId ?? body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const throttleKey = `login:${net.netTag}:${loginId}`;
      const ipSprayKey = `loginip:${net.netTag}`;

      if (!checkRateLimit(throttleKey) || !checkRateLimit(ipSprayKey, 16)) {
        sendAuthJSON(req, res, 429, {
          ok: false,
          error: 'Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.',
        });
        return;
      }
      if (!loginId || !password) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Vui lòng nhập tên tài khoản và mật khẩu.',
        });
        return;
      }

      const user = findUserByLoginId(loginId);
      if (!user || !user.passwordHash || !verifyPasswordPBKDF2(password, user.passwordHash)) {
        recordFailure(throttleKey);
        recordFailure(ipSprayKey, 5 * 60_000);
        sendAuthJSON(req, res, 401, {
          ok: false,
          error: 'Tài khoản hoặc mật khẩu không chính xác.',
        });
        return;
      }

      if (net.banned && !isStrictAdminUser(user)) {
        sendAuthJSON(req, res, 403, {
          ok: false,
          banned: true,
          error: net.banReason
            ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
            : 'Mạng IP của bạn đã bị quản trị viên chặn.',
        });
        return;
      }

      if (user.isBanned) {
        sendAuthJSON(req, res, 403, {
          ok: false,
          banned: true,
          error: user.banReason
            ? `Tài khoản đã bị khóa: ${user.banReason}`
            : 'Tài khoản đã bị quản trị viên khóa.',
        });
        return;
      }

      rateLimits.delete(throttleKey);
      user.lastNetTag = net.netTag;
      user.lastSubnetTag = net.subnetTag;
      user.lastIpHint = net.ipHint;
      user.lastSeenAt = Date.now();
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
        {
          ok: true,
          authenticated: true,
          user: toDTO(user),
          sessionToken: token,
          googleClientId,
        },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/profile' && (req.method === 'PUT' || req.method === 'POST')) {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để lưu hồ sơ.' });
        return;
      }
      if (body.displayName !== undefined) {
        const candidateName = sanitizeDisplayName(body.displayName, user.displayName);
        if (isReservedAdminDisplayName(candidateName) && !isStrictAdminUser(user)) {
          sendAuthJSON(req, res, 409, {
            ok: false,
            error: 'Tên hiển thị Cần Thơ chỉ dành riêng cho quản trị viên duy nhất.',
          });
          return;
        }
        user.displayName = candidateName;
      }
      if (body.selectedChampion !== undefined) {
        const unlocked = sanitizeUnlockedChampions(user.unlockedChampions, user.selectedChampion);
        const requested = sanitizeChampion(body.selectedChampion, user.selectedChampion);
        if (!unlocked.includes(requested)) {
          sendAuthJSON(req, res, 403, {
            ok: false,
            error: 'Nhân vật này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.',
          });
          return;
        }
        user.selectedChampion = requested;
      }
      user.lastSeenAt = Date.now();
      user.updatedAt = Date.now();
      leaderboardCache = null;
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
        { ok: true, authenticated: true, user: toDTO(user) },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const now = Date.now();
    const requestedTab = urlObj.searchParams.get('mode') === 'wins' ? 'wins' : 'rank';
    const toPublicLb = (dto, rank) => ({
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
    });

    if (!leaderboardCache || leaderboardCache.expiresAt <= now) {
      const baseDtos = [...usersById.values()]
        .filter((u) => u && u.authProvider !== 'guest' && !u.isBanned)
        .map((u) => toDTO(u));

      const rankSorted = [...baseDtos]
        .sort((a, b) => {
          if (b.rankPoints !== a.rankPoints) return b.rankPoints - a.rankPoints;
          if (b.rankWins !== a.rankWins) return b.rankWins - a.rankWins;
          const wrA = a.rankWins + a.rankLosses > 0 ? a.rankWins / (a.rankWins + a.rankLosses) : 0;
          const wrB = b.rankWins + b.rankLosses > 0 ? b.rankWins / (b.rankWins + b.rankLosses) : 0;
          if (wrB !== wrA) return wrB - wrA;
          return b.wins - a.wins;
        })
        .map((dto, idx) => toPublicLb(dto, idx + 1));

      const winsSorted = [...baseDtos]
        .sort((a, b) => {
          if (b.wins !== a.wins) return b.wins - a.wins;
          const wrA = a.matchesPlayed > 0 ? a.wins / a.matchesPlayed : 0;
          const wrB = b.matchesPlayed > 0 ? b.wins / b.matchesPlayed : 0;
          if (wrB !== wrA) return wrB - wrA;
          if (b.matchesPlayed !== a.matchesPlayed) return b.matchesPlayed - a.matchesPlayed;
          return b.highRun - a.highRun;
        })
        .map((dto, idx) => toPublicLb(dto, idx + 1));

      leaderboardCache = {
        rankSorted,
        winsSorted,
        expiresAt: now + 35_000,
      };
    }

    const meUser = resolveAuthenticatedUser(req, secret);
    const isRegMe = Boolean(meUser && meUser.authProvider !== 'guest');
    const rankMe = isRegMe ? leaderboardCache.rankSorted.find((e) => e.id === meUser.id) || null : null;
    const winsMe = isRegMe ? leaderboardCache.winsSorted.find((e) => e.id === meUser.id) || null : null;
    const rankEntries = leaderboardCache.rankSorted.slice(0, 50);
    const winsEntries = leaderboardCache.winsSorted.slice(0, 50);
    const activeEntries = requestedTab === 'wins' ? winsEntries : rankEntries;
    const activeMe = requestedTab === 'wins' ? winsMe : rankMe;

    sendAuthJSON(req, res, 200, {
      ok: true,
      mode: requestedTab,
      entries: activeEntries,
      me: activeMe,
      rankEntries,
      rankMe,
      winsEntries,
      winsMe,
      cachedAt: now,
    });
    return true;
  }

  if (pathname === '/api/shop/unlock' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để mở khóa nhân vật.' });
        return;
      }
      const rawId = String(body.championId ?? '').trim().toLowerCase();
      if (!(rawId in CHAMPION_PRICES)) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Nhân vật không hợp lệ.' });
        return;
      }
      const price = CHAMPION_PRICES[rawId];
      const unlocked = sanitizeUnlockedChampions(user.unlockedChampions, user.selectedChampion);
      if (unlocked.includes(rawId)) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Bạn đã sở hữu nhân vật này rồi.' });
        return;
      }
      const curCoins = user.coins === undefined || user.coins === null ? INITIAL_COINS : sanitizeCoins(user.coins);
      if (curCoins < price) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: `Cần ${price} Xu để mở khóa (bạn hiện có ${curCoins} Xu).`,
        });
        return;
      }
      user.coins = sanitizeCoins(curCoins - price);
      user.unlockedChampions = [...unlocked, rawId];
      if (body.equip !== false) {
        user.selectedChampion = rawId;
      }
      user.lastSeenAt = Date.now();
      user.updatedAt = Date.now();
      leaderboardCache = null;
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
        { ok: true, authenticated: true, user: toDTO(user) },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/profile/match-result' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Chưa đăng nhập.' });
        return;
      }
      const matchMode = String(body.matchMode ?? '');
      const isRanked = body.isRanked === true;
      const matchKey = String(body.matchKey ?? '')
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 64);
      const won = body.won === true;
      const rawRun = Math.max(0, Math.min(AI_MAX_HIGHRUN_CLAIM, Math.floor(Number(body.highRun) || 0)));

      if (isRanked || matchMode === 'online') {
        sendAuthJSON(req, res, 403, {
          ok: false,
          error: 'Kết quả Đấu Rank và Đấu Online chỉ được máy chủ bàn đấu xác nhận trực tiếp.',
        });
        return;
      }

      const prevKeys = Array.isArray(user.recentMatchKeys) ? user.recentMatchKeys : [];
      if (matchMode !== 'ai' || (matchKey && prevKeys.includes(matchKey))) {
        const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
        sendAuthJSON(
          req,
          res,
          200,
          {
            ok: true,
            skipped: true,
            authenticated: true,
            user: toDTO(user),
          },
          token
        );
        return;
      }

      const now = Date.now();
      const lastAiAt = Math.max(0, Number(user.aiLastMatchAt) || 0);
      if (lastAiAt > 0 && now - lastAiAt < AI_MIN_MATCH_INTERVAL_MS) {
        sendAuthJSON(req, res, 429, {
          ok: false,
          error: 'Gửi kết quả trận AI quá nhanh. Vui lòng đợi giây lát.',
        });
        return;
      }

      if (matchKey) {
        user.recentMatchKeys = [...prevKeys.slice(-11), matchKey];
      }

      const todayKey = new Date(now).toISOString().slice(0, 10);
      if (user.aiRewardDay !== todayKey) {
        user.aiRewardDay = todayKey;
        user.aiRewardCount = 0;
      }
      const curCount = Math.max(0, Number(user.aiRewardCount) || 0);
      const withinStatsCap = curCount < AI_DAILY_STATS_CAP;
      const coinsDelta =
        curCount < AI_DAILY_REWARD_CAP
          ? won
            ? COIN_REWARDS.ai.win
            : COIN_REWARDS.ai.loss
          : 0;
      user.aiRewardCount = curCount + 1;
      user.aiLastMatchAt = now;

      const oldCoins = user.coins === undefined || user.coins === null ? INITIAL_COINS : sanitizeCoins(user.coins);
      user.coins = sanitizeCoins(oldCoins + coinsDelta);
      if (withinStatsCap) {
        user.matchesPlayed = (Number(user.matchesPlayed) || 0) + 1;
        user.wins = (Number(user.wins) || 0) + (won ? 1 : 0);
        user.highRun = Math.max(Number(user.highRun) || 0, rawRun);
        leaderboardCache = null;
      }
      user.lastSeenAt = now;
      user.updatedAt = now;
      flushUsersToDisk();
      const rp = sanitizeRankPoints(user.rankPoints);
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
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
          user: toDTO(user),
        },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/auth/google' && req.method === 'POST') {
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    if (net.banned) {
      sendAuthJSON(req, res, 403, {
        ok: false,
        banned: true,
        error: net.banReason
          ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
          : 'Mạng IP của bạn đã bị quản trị viên chặn.',
      });
      return true;
    }
    readBody(req).then(async (body) => {
      const credential = String(body.credential ?? '').trim();
      if (!credential) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Thiếu mã xác thực Google.' });
        return;
      }

      let verifiedGoogle;
      try {
        verifiedGoogle = await verifyGoogleIdToken(credential, googleClientId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Xác thực Google thất bại.';
        sendAuthJSON(req, res, 401, { ok: false, error: msg });
        return;
      }

      const existingGoogleId = userIdByGoogleSub.get(verifiedGoogle.sub);
      const existingGoogleUser = existingGoogleId ? usersById.get(existingGoogleId) : null;
      const now = Date.now();
      let finalUser;

      if (existingGoogleUser) {
        if (existingGoogleUser.isBanned) {
          sendAuthJSON(req, res, 403, {
            ok: false,
            banned: true,
            error: existingGoogleUser.banReason
              ? `Tài khoản đã bị khóa: ${existingGoogleUser.banReason}`
              : 'Tài khoản đã bị quản trị viên khóa.',
          });
          return;
        }
        existingGoogleUser.email = verifiedGoogle.email || existingGoogleUser.email || '';
        existingGoogleUser.avatarUrl = verifiedGoogle.picture || existingGoogleUser.avatarUrl || '';
        existingGoogleUser.authProvider = 'google';
        existingGoogleUser.lastNetTag = net.netTag;
        existingGoogleUser.lastSubnetTag = net.subnetTag;
        existingGoogleUser.lastIpHint = net.ipHint;
        existingGoogleUser.lastSeenAt = now;
        existingGoogleUser.updatedAt = now;
        finalUser = existingGoogleUser;
      } else {
        const gRegKey = `greg:${net.netTag}`;
        if (!net.isLoopback && !checkRateLimit(gRegKey, REGISTER_MAX_PER_IP)) {
          sendAuthJSON(req, res, 429, {
            ok: false,
            error: 'Quá nhiều tài khoản mới được tạo từ mạng IP này.',
          });
          return;
        }
        recordFailure(gRegKey, REGISTER_WINDOW_MS);
        const id = `u_${crypto.randomBytes(12).toString('hex')}`;
        const rawSeedChamp = sanitizeChampion(body.selectedChampion, 'braum');
        const seedChamp = FREE_CHAMPIONS.includes(rawSeedChamp) ? rawSeedChamp : 'braum';
        const rawSeedName =
          body.displayName && body.displayName !== 'Cơ thủ'
            ? sanitizeDisplayName(body.displayName, verifiedGoogle.name)
            : verifiedGoogle.name;
        const seedName = isReservedAdminDisplayName(rawSeedName) ? 'Cơ thủ' : rawSeedName;
        finalUser = {
          id,
          username: '',
          passwordHash: '',
          googleSub: verifiedGoogle.sub,
          email: verifiedGoogle.email,
          displayName: seedName,
          avatarUrl: verifiedGoogle.picture,
          selectedChampion: seedChamp,
          authProvider: 'google',
          matchesPlayed: 0,
          wins: 0,
          highRun: 0,
          coins: INITIAL_COINS,
          rankPoints: 0,
          rankWins: 0,
          rankLosses: 0,
          unlockedChampions: [...FREE_CHAMPIONS],
          aiRewardDay: '',
          aiRewardCount: 0,
          aiLastMatchAt: 0,
          lastNetTag: net.netTag,
          lastSubnetTag: net.subnetTag,
          lastIpHint: net.ipHint,
          lastRankedAt: 0,
          isBanned: false,
          banReason: '',
          tokenVersion: 1,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        };
        usersById.set(id, finalUser);
        userIdByGoogleSub.set(verifiedGoogle.sub, id);
      }

      flushUsersToDisk();
      const token = issueSessionToken(finalUser.id, secret, Number(finalUser.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
        {
          ok: true,
          authenticated: true,
          user: toDTO(finalUser),
          sessionToken: token,
          googleClientId,
        },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const caller = resolveAuthenticatedUser(req, secret, { allowBanned: true });
    if (caller && caller.authProvider !== 'guest') {
      caller.tokenVersion = Math.max(1, Number(caller.tokenVersion) || 1) + 1;
      caller.updatedAt = Date.now();
      flushUsersToDisk();
    }
    sendAuthJSON(
      req,
      res,
      200,
      {
        ok: true,
        authenticated: false,
        user: null,
        sessionToken: '',
        googleClientId,
      },
      ''
    );
    return true;
  }

  sendAuthJSON(req, res, 405, { ok: false, error: 'Method not allowed' });
  return true;
}
