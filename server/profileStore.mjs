import { encodeReward, permanent, inventory, grantItems } from './rewards.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDiscordWebhookStatus } from './discordInvite.mjs';
import { createDefaultHallPolicy, normalizeHallPolicy } from './hallProtocol.mjs';
import { buildSecurityHeaders } from './securityHeaders.mjs';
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
  MAX_FRIENDS_PER_USER,
  MAX_PENDING_FRIEND_REQUESTS,
  RANK_FEEDER_DAILY_CAP,
  RANK_FEEDER_MAX_AGE_MS,
  RANK_FEEDER_MAX_MATCHES,
  CASUAL_PAIR_MAX_REWARDS,
  RANK_PAIR_MAX_FULL_REWARDS,
  RANK_PAIR_WINDOW_MS,
  RANK_SAME_IP_MAX_REWARDS,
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
} from './rankRules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.GITRO_DATA_DIR
  ? path.resolve(process.env.GITRO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, '.auth_secret');
const DISCORD_WEBHOOK_FILE = path.join(DATA_DIR, '.discord_webhook');

const SESSION_COOKIE_NAME = 'bida3d_session';
const SESSION_TTL_SEC = 30 * 24 * 3600;
const WS_TICKET_TTL_SEC = 120;
const PBKDF2_ITERATIONS = 100_000;
const VALID_CHAMPIONS = new Set(['redflame', 'streetman', 'stallion', 'nguuma', 'mandan', 'mactuoc']);
const USERNAME_REGEX = /^[a-z0-9._-]{3,24}$/;
const SOLE_ADMIN_USERNAME = SHARED_SOLE_ADMIN_USERNAME;
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export function isReservedAdminDisplayName(raw) {
  return sharedIsReservedAdminDisplayName(raw);
}

function isStrictAdminUser(u) {
  return isStrictAdminAccount(u);
}

function isCoAdminUser(u) {
  return isCoAdminAccount(u);
}

function hasPermUser(u, perm) {
  return hasCoAdminPerm(u, perm);
}

function userRole(u) {
  if (isStrictAdminUser(u)) return 'admin';
  if (isCoAdminUser(u)) return 'coadmin';
  return 'player';
}

function findDuplicateDisplayName(candidateName, excludeUserId = '') {
  const norm = normalizeDisplayNameKey(candidateName);
  if (!norm) return null;
  for (const u of usersById.values()) {
    if (!u || u.authProvider === 'guest') continue;
    if (excludeUserId && u.id === excludeUserId) continue;
    if (normalizeDisplayNameKey(u.displayName || '') === norm) return u;
  }
  return null;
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
const mails=[], mailStates=new Map(), giftcodes=new Map(), giftRedeems=new Set();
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
/** @type {Map<string, { userA: string; userB: string; status: string; updatedAt: number; createdAt: number }>} */
const friendshipsByKey = new Map();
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
let shopCatalogState = buildDefaultShopCatalog();
let discordWebhookEnabled = true;
let hallAdminPolicy = createDefaultHallPolicy();

export function getHallAdminPolicy() {
  ensureDataLoaded();
  return hallAdminPolicy;
}

export function getResolvedDiscordWebhookUrl() {
  const envUrl = String(process.env.DISCORD_WEBHOOK_URL || '').trim();
  if (envUrl) return envUrl;
  try {
    if (fs.existsSync(DISCORD_WEBHOOK_FILE)) {
      return fs.readFileSync(DISCORD_WEBHOOK_FILE, 'utf8').trim();
    }
  } catch {
    // ignore
  }
  return '';
}

export function isDiscordInviteEnabled() {
  ensureDataLoaded();
  return discordWebhookEnabled;
}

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
      if (raw && raw.shopCatalog && typeof raw.shopCatalog === 'object') {
        shopCatalogState = normalizeShopCatalog(raw.shopCatalog);
      }
      if (raw && typeof raw.discordWebhookEnabled === 'boolean') {
        discordWebhookEnabled = raw.discordWebhookEnabled;
      }
      if (raw && raw.hallAdminPolicy && typeof raw.hallAdminPolicy === 'object') {
        hallAdminPolicy = normalizeHallPolicy(raw.hallAdminPolicy);
      }
      for(const mail of raw.mails ?? []) mails.push(mail);
      for(const [k,v] of raw.mailStates ?? []) mailStates.set(k,v);
      for(const [k,v] of raw.giftcodes ?? []) giftcodes.set(k,v);
      for(const key of raw.giftRedeems ?? []) giftRedeems.add(key);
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
      if (Array.isArray(raw?.friendships)) {
        for (const f of raw.friendships) {
          if (f && typeof f.userA === 'string' && typeof f.userB === 'string' && typeof f.status === 'string') {
            friendshipsByKey.set(`${f.userA}:${f.userB}`, {
              userA: f.userA,
              userB: f.userB,
              status: f.status,
              updatedAt: Number(f.updatedAt) || Date.now(),
              createdAt: Number(f.createdAt) || Date.now(),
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
          shopCatalog: shopCatalogState,
          discordWebhookEnabled,
          hallAdminPolicy,
          users: [...usersById.values()], mails, mailStates:[...mailStates], giftcodes:[...giftcodes], giftRedeems:[...giftRedeems],
          bannedNetworks: [...bannedNetworks.values()],
          friendships: [...friendshipsByKey.values()],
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

function sanitizeChampion(raw, fallback = 'redflame') {
  const mapped = String(raw ?? '').trim().toLowerCase();
  const s = mapped === 'banhkha' ? 'streetman' : mapped;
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
  const {selectedChampion,selectedCue,selectedCloth,unlockedChampions,unlockedCues,unlockedCloths,itemExpiries}=inventory(u);
  const rp = sanitizeRankPoints(u.rankPoints);
  const peakRankPoints = Math.max(rp, sanitizeRankPoints(u.peakRankPoints));
  return {
    id: u.id,
    username: u.username || '',
    email: u.email || '',
    displayName: u.displayName || 'Cơ thủ',
    bio: sanitizeBio(u.bio || ''),
    avatarUrl: u.avatarUrl || '',
    selectedChampion,
    selectedCue,
    selectedCloth,
    authProvider: provider,
    matchesPlayed: Number(u.matchesPlayed) || 0,
    wins: Number(u.wins) || 0,
    highRun: Number(u.highRun) || 0,
    coins: u.coins === undefined || u.coins === null ? INITIAL_COINS : sanitizeCoins(u.coins),
    rankPoints: rp,
    peakRankPoints,
    rankWins: Math.max(0, Number(u.rankWins) || 0),
    rankLosses: Math.max(0, Number(u.rankLosses) || 0),
    modeStats: normalizeModeStats(u.modeStats),
    recentMatches: normalizeRecentMatches(u.recentMatches),
    itemExpiries,
    unlockedChampions,
    unlockedCues,
    unlockedCloths,
    discordRewardClaimed: Number(u.discordRewardClaimedAt) > 0,
    referralRewardClaimed: Number(u.referralRewardClaimedAt) > 0,
    referralCount: Math.max(0, Math.floor(Number(u.referralCount) || 0)),
    role: userRole(u),
    isAdmin: isStrictAdminUser(u),
    isCoAdmin: isCoAdminUser(u),
    coAdminPerms: isStrictAdminUser(u)
      ? COADMIN_PERM_KEYS.reduce((acc, k) => { acc[k] = true; return acc; }, {})
      : isCoAdminUser(u)
      ? normalizeCoAdminPerms(u.coAdminPerms)
      : {},
    isVerified: Boolean(u.isVerified),
    isBanned: Boolean(u.isBanned),
    banReason: String(u.banReason || ''),
    lastSeenAt: Number(u.lastSeenAt) || Number(u.updatedAt) || Number(u.createdAt) || 0,
    lastActivity: u.lastActivity && typeof u.lastActivity === 'object' ? u.lastActivity : null,
    createdAt: Number(u.createdAt) || Date.now(),
    updatedAt: Number(u.updatedAt) || Date.now(),
  };
}

export function getUserBrief(userId) {
  ensureDataLoaded();
  if (!userId) return null;
  const u = usersById.get(userId);
  if (!u) return null;
  return {
    displayName: String(u.displayName || 'Cơ thủ'),
    username: String(u.username || ''),
  };
}

export function persistLastActivity(userId, activity) {
  ensureDataLoaded();
  if (!userId) return;
  const u = usersById.get(userId);
  if (!u) return;
  const now = Date.now();
  u.lastActivity = activity && typeof activity === 'object' ? activity : null;
  u.lastSeenAt = now;
  flushUsersToDisk();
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
    selectedCue: dto.selectedCue,
    rankPoints: dto.rankPoints,
    coins: dto.coins,
    role: dto.role,
    isAdmin: dto.isAdmin,
    isCoAdmin: dto.isCoAdmin,
    isVerified: dto.isVerified,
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

export function getFriendRelation(viewerUid, targetUid) {
  ensureDataLoaded();
  if (!targetUid) return 'none';
  if (viewerUid && viewerUid === targetUid) return 'self';
  const pair = canonicalFriendPair(viewerUid, targetUid);
  if (!pair) return 'none';
  const rec = friendshipsByKey.get(`${pair.userA}:${pair.userB}`);
  if (!rec) return 'none';
  const st = rec.status;
  if (st === 'accepted') return 'friends';
  if (st === 'pending_a_to_b') return pair.callerIsA ? 'outgoing_pending' : 'incoming_pending';
  if (st === 'pending_b_to_a') return pair.callerIsA ? 'incoming_pending' : 'outgoing_pending';
  if (st === 'blocked_by_a') return pair.callerIsA ? 'blocked' : 'blocked_by';
  if (st === 'blocked_by_b') return pair.callerIsA ? 'blocked_by' : 'blocked';
  return 'none';
}

export function areUsersBlocked(uid1, uid2) {
  const rel = getFriendRelation(uid1, uid2);
  return rel === 'blocked' || rel === 'blocked_by';
}

export function getIncomingFriendCount(uid) {
  ensureDataLoaded();
  if (!uid) return 0;
  let cnt = 0;
  for (const r of friendshipsByKey.values()) {
    if ((r.userA === uid && r.status === 'pending_b_to_a') || (r.userB === uid && r.status === 'pending_a_to_b')) {
      cnt += 1;
    }
  }
  return cnt;
}

export function settleRankedMatch({ matchKey, gameMode = 'pool8', earlyAborted = false, outcomes }) {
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
      const modeKey = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(gameMode)) ? String(gameMode) : 'pool8';
      u.coins = newCoins;
      u.rankPoints = newRp;
      u.peakRankPoints = Math.max(sanitizeRankPoints(u.peakRankPoints), oldRp, newRp);
      u.unlockedCues = permanent(u,'cue',newRp);
      u.rankWins = (Number(u.rankWins) || 0) + (countRankWin ? 1 : 0);
      u.rankLosses = (Number(u.rankLosses) || 0) + (countRankLoss ? 1 : 0);
      if (countMatch) {
        u.matchesPlayed = (Number(u.matchesPlayed) || 0) + 1;
        u.wins = (Number(u.wins) || 0) + (countWin ? 1 : 0);
        u.highRun = Math.max(Number(u.highRun) || 0, o.highRun);
        u.modeStats = appendModeStatOutcome(u.modeStats, modeKey, countWin, o.highRun);
        const oppOutcome =
          validOutcomes.find((other) => other.u.id !== u.id && other.won !== o.won) ||
          validOutcomes.find((other) => other.u.id !== u.id);
        u.recentMatches = prependRecentMatch(u.recentMatches, {
          mode: modeKey,
          isRanked: true,
          won,
          oppUid: oppOutcome ? oppOutcome.u.id : '',
          oppName: oppOutcome ? oppOutcome.u.displayName : 'Đối thủ',
          oppChampion: oppOutcome ? sanitizeChampion(oppOutcome.u.selectedChampion) : 'redflame',
          highRun: o.highRun,
          rpDelta: rankDelta,
          coinsDelta,
          ts: now,
        });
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

export function settleCasualMatch({ matchKey, gameMode = 'pool8', durationMs, shotCount = 0, outcomes }) {
  ensureDataLoaded();
  const rawKey = String(matchKey || '').replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 56);
  if (!rawKey) return { ok: false, results: [] };
  const validShots = Math.max(0, Math.floor(Number(shotCount) || 0));
  if (typeof durationMs === 'number' && durationMs < 8_000 && validShots < 3) {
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
      forfeit: Boolean(o.forfeit),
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
        if (fresh.length >= CASUAL_PAIR_MAX_REWARDS) {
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
    const coinsDelta = pairCapped
      ? 0
      : o.forfeit
      ? COIN_REWARDS.online.forfeit
      : o.won
      ? COIN_REWARDS.online.win
      : COIN_REWARDS.online.loss;
    const newCoins = sanitizeCoins(oldCoins + coinsDelta);
    if (!pairCapped) {
      const modeKey = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(gameMode)) ? String(gameMode) : 'pool8';
      u.coins = newCoins;
      u.matchesPlayed = (Number(u.matchesPlayed) || 0) + 1;
      u.wins = (Number(u.wins) || 0) + (o.won ? 1 : 0);
      u.highRun = Math.max(Number(u.highRun) || 0, o.highRun);
      u.modeStats = appendModeStatOutcome(u.modeStats, modeKey, o.won, o.highRun);
      const oppOutcome =
        validOutcomes.find((other) => other.u.id !== u.id && other.won !== o.won) ||
        validOutcomes.find((other) => other.u.id !== u.id);
      u.recentMatches = prependRecentMatch(u.recentMatches, {
        mode: modeKey,
        isRanked: false,
        won: o.won,
        oppUid: oppOutcome ? oppOutcome.u.id : '',
        oppName: oppOutcome ? oppOutcome.u.displayName : 'Đối thủ',
        oppChampion: oppOutcome ? sanitizeChampion(oppOutcome.u.selectedChampion) : 'redflame',
        highRun: o.highRun,
        rpDelta: 0,
        coinsDelta,
        ts: now,
      });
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
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = Boolean(req.socket?.encrypted) || forwardedProto === 'https';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...buildSecurityHeaders({ host: req.headers['host'] || 'localhost', isHttps }),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  if (setSessionToken !== undefined) {
    headers['Set-Cookie'] = buildSessionSetCookie(setSessionToken, isHttps);
  }
  res.writeHead(status, headers);
  res.end(status === 204 ? '' : JSON.stringify(payload));
}

function isAdminApiRoute(pathname) {
  return (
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
    pathname.startsWith('/api/admin/users/') ||
    pathname.startsWith('/api/admin/mail/') ||
    pathname === '/api/admin/giftcodes' ||
    pathname.startsWith('/api/admin/giftcodes/')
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

  if (isAdminApiRoute(pathname) && !pathname.startsWith('/api/admin/mail/') && !pathname.startsWith('/api/admin/giftcodes')) {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!caller || caller.authProvider === 'guest') {
      sendAuthJSON(req, res, 401, { ok: false, error: 'Chưa đăng nhập.' });
      return true;
    }
    const callerIsAdmin = isStrictAdminUser(caller);
    const callerIsCoAdmin = isCoAdminUser(caller);
    const callerPerms = callerIsAdmin
      ? COADMIN_PERM_KEYS.reduce((acc, k) => { acc[k] = true; return acc; }, {})
      : callerIsCoAdmin
      ? normalizeCoAdminPerms(caller.coAdminPerms)
      : {};
    if (!callerIsAdmin && !callerIsCoAdmin) {
      sendAuthJSON(req, res, 403, {
        ok: false,
        error: 'Chỉ quản trị viên hoặc đồng quản trị mới có quyền truy cập.',
      });
      return true;
    }
    const isVerifyRoute = /^\/api\/admin\/users\/[A-Za-z0-9_-]+\/verify$/.test(pathname);
    const isRoleRoute = /^\/api\/admin\/users\/[A-Za-z0-9_-]+\/role$/.test(pathname);
    const isReadOverview = pathname === '/api/admin/overview' && req.method === 'GET';
    const isReadHalls = pathname === '/api/admin/halls' && req.method === 'GET';
    const isCloseRoom =
      (pathname === '/api/admin/rooms/sweep' && req.method === 'POST') ||
      (/^\/api\/admin\/rooms\/[A-Za-z0-9]+$/.test(pathname) && req.method === 'DELETE');
    if (!callerIsAdmin) {
      const allowCoAdmin =
        (isReadOverview && (callerPerms.view_overview || callerPerms.view_users || callerPerms.view_rooms_halls || callerPerms.view_audit_logs)) ||
        (isReadHalls && callerPerms.view_rooms_halls) ||
        (isVerifyRoute && req.method === 'POST' && callerPerms.grant_verified) ||
        (isCloseRoom && callerPerms.close_zombie_rooms);
      if (!allowCoAdmin || isRoleRoute) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Bạn không có quyền thực hiện thao tác quản trị này.' });
        return true;
      }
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
          const showPii = callerIsAdmin;
          return {
            ...dto,
            email: showPii ? dto.email : '',
            networkTag: showPii ? netTag : '',
            subnetTag: showPii ? String(u.lastSubnetTag || '') : '',
            ipHint: showPii ? String(u.lastIpHint || '') : '',
            sameNetUsers: showPii && netTag && netTag !== 'loopback' ? netCounts.get(netTag) || 1 : 0,
            online,
            inMatch,
            tabs: live?.tabs ?? 0,
            connectedAt: live?.connectedAt ?? null,
            activity: live?.activity ?? null,
            lastActivity: dto.lastActivity ?? null,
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
        callerRole: userRole(caller),
        callerPerms,
        users: callerIsAdmin || callerPerms.view_users || callerPerms.grant_verified ? users : [],
        rooms: callerIsAdmin || callerPerms.view_rooms_halls ? rooms : [],
        bannedNetworks: callerIsAdmin ? bannedNetList : [],
        auditLogs: callerIsAdmin || callerPerms.view_audit_logs ? adminAuditLogs.slice(0, 30) : [],
        activityLogs: callerIsAdmin || callerPerms.view_overview || callerPerms.view_users ? (adminHooks.getActivityLogs?.() ?? []) : [],
        shopCatalog: callerIsAdmin ? shopCatalogState : undefined,
        hallPolicy: callerIsAdmin || callerPerms.view_rooms_halls ? hallAdminPolicy : undefined,
        discordWebhook: callerIsAdmin
          ? getDiscordWebhookStatus(getResolvedDiscordWebhookUrl(), discordWebhookEnabled)
          : undefined,
        serverTime: Date.now(),
      });
      return true;
    }

    if (pathname === '/api/admin/discord' && req.method === 'PUT') {
      readBody(req).then((body) => {
        discordWebhookEnabled = Boolean(body?.enabled);
        flushUsersToDisk();
        recordAuditLog(
          caller.username || caller.id,
          'toggle_discord',
          'discord_webhook',
          discordWebhookEnabled ? 'Enabled Discord room invite webhook' : 'Disabled Discord room invite webhook'
        );
        sendAuthJSON(req, res, 200, {
          ok: true,
          discordWebhook: getDiscordWebhookStatus(getResolvedDiscordWebhookUrl(), discordWebhookEnabled),
        });
      });
      return true;
    }

    if (pathname === '/api/admin/shop' && req.method === 'PUT') {
      readBody(req).then((body) => {
        const next = normalizeShopCatalog(body?.shopCatalog ?? body);
        next.updatedAt = Date.now();
        shopCatalogState = next;
        flushUsersToDisk();
        recordAuditLog(caller.username || caller.id, 'update_shop', 'shop_catalog', 'Updated shop base prices and discounts');
        adminHooks.onShopCatalogUpdated?.(shopCatalogState);
        sendAuthJSON(req, res, 200, { ok: true, shopCatalog: shopCatalogState });
      });
      return true;
    }

    if (pathname === '/api/admin/halls' && req.method === 'GET') {
      const halls = adminHooks.getHallAdminDetails?.() ?? [];
      sendAuthJSON(req, res, 200, {
        ok: true,
        policy: hallAdminPolicy,
        halls,
        serverTime: Date.now(),
      });
      return true;
    }

    if (pathname === '/api/admin/halls' && req.method === 'PUT') {
      readBody(req).then((body) => {
        const next = normalizeHallPolicy(body?.policy ?? body);
        next.updatedAt = Date.now();
        hallAdminPolicy = next;
        flushUsersToDisk();
        recordAuditLog(
          caller.username || caller.id,
          'update_halls_policy',
          'halls',
          `auto=${next.autoScaleEnabled ? 'on' : 'off'}, threshold=${next.unlockThresholdPct}%, max=${next.maxPlayersPerHall}`
        );
        adminHooks.onHallPolicyUpdated?.(hallAdminPolicy);
        const halls = adminHooks.getHallAdminDetails?.() ?? [];
        sendAuthJSON(req, res, 200, {
          ok: true,
          policy: hallAdminPolicy,
          halls,
          serverTime: Date.now(),
        });
      });
      return true;
    }

    if (pathname === '/api/admin/halls/action' && req.method === 'POST') {
      readBody(req).then((body) => {
        const action = String(body?.action || '').trim();
        const hallId = String(body?.hallId || '').trim();
        const result = adminHooks.onHallAdminAction?.(body || {}) ?? { ok: false, error: 'Hành động không hợp lệ.' };
        if (result?.ok) {
          recordAuditLog(
            caller.username || caller.id,
            `hall_${action || 'action'}`,
            hallId || 'all',
            String(result.detail || action).slice(0, 180)
          );
        }
        const halls = adminHooks.getHallAdminDetails?.() ?? [];
        sendAuthJSON(req, res, result?.ok ? 200 : 400, {
          ok: Boolean(result?.ok),
          ...(result || {}),
          policy: hallAdminPolicy,
          halls,
        });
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

    const userMatch = pathname.match(/^\/api\/admin\/users\/([A-Za-z0-9_-]+)(?:\/(kick|verify|role))?$/);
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

    if (subAction === 'verify' && req.method === 'POST') {
      readBody(req).then((body) => {
        target.isVerified = Boolean(body?.verified);
        target.updatedAt = Date.now();
        leaderboardCache = null;
        recordAuditLog(
          caller.username || caller.id,
          target.isVerified ? 'grant_verified' : 'revoke_verified',
          target.id,
          target.username || target.displayName
        );
        flushUsersToDisk();
        sendAuthJSON(req, res, 200, { ok: true, user: toDTO(target) });
      });
      return true;
    }

    if (subAction === 'role' && req.method === 'POST') {
      if (!callerIsAdmin) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Chỉ quản trị viên mới có quyền quản lý đồng quản trị.' });
        return true;
      }
      if (targetIsAdmin) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Không thể thay đổi vai trò của quản trị viên.' });
        return true;
      }
      readBody(req).then((body) => {
        const nextRole = body?.role === 'coadmin' ? 'coadmin' : 'player';
        target.role = nextRole;
        target.coAdminPerms = nextRole === 'coadmin' ? normalizeCoAdminPerms(body?.perms ?? target.coAdminPerms) : {};
        const shouldKick = Boolean(body?.kick);
        if (shouldKick) {
          target.tokenVersion = Math.max(1, Number(target.tokenVersion) || 1) + 1;
        }
        target.updatedAt = Date.now();
        leaderboardCache = null;
        recordAuditLog(
          caller.username || caller.id,
          nextRole === 'coadmin' ? 'set_coadmin' : shouldKick ? 'kick_coadmin' : 'revoke_coadmin',
          target.id,
          `${target.username || target.displayName} -> ${nextRole}`
        );
        flushUsersToDisk();
        if (shouldKick) {
          adminHooks.disconnectUserSockets?.(
            target.id,
            nextRole === 'player'
              ? 'Quyền đồng quản trị của bạn đã bị thu hồi.'
              : 'Quyền truy cập của bạn đã được cập nhật. Vui lòng đăng nhập lại.'
          );
        }
        sendAuthJSON(req, res, 200, { ok: true, user: toDTO(target) });
      });
      return true;
    }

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
        if (findDuplicateDisplayName(nextName, target.id)) {
          sendAuthJSON(req, res, 409, {
            ok: false,
            error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.',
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
        target.unlockedCues=permanent(target,'cue',target.rankPoints);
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
        shopCatalog: shopCatalogState,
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
        shopCatalog: shopCatalogState,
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
      if (findDuplicateDisplayName(displayName)) {
        sendAuthJSON(req, res, 409, {
          ok: false,
          error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.',
        });
        return;
      }

      const passwordHash = hashPasswordPBKDF2(password);
      recordFailure(regKey, REGISTER_WINDOW_MS);
      if (!net.isLoopback) {
        recordFailure(regDailyKey, REGISTER_DAILY_WINDOW_MS);
        recordFailure(regSubnetKey, 60 * 60_000);
      }
      const rawChamp = sanitizeChampion(body.selectedChampion, 'redflame');
      const selectedChampion = FREE_CHAMPIONS.includes(rawChamp) ? rawChamp : 'redflame';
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
        referralRewardClaimedAt: 0,
        referredBy: '',
        referralCount: 0,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const refUsername = normalizeUsername(body.referredBy);
      if (refUsername && refUsername !== username) {
        const refId = userIdByUsername.get(refUsername);
        const refUser = refId ? usersById.get(refId) : null;
        const sameNet =
          !net.isLoopback &&
          refUser &&
          ((refUser.lastNetTag && refUser.lastNetTag === net.netTag) ||
            (refUser.lastSubnetTag && refUser.lastSubnetTag === net.subnetTag));
        if (
          refUser &&
          refUser.id !== id &&
          !refUser.isBanned &&
          !(Number(refUser.referralRewardClaimedAt) > 0) &&
          !sameNet
        ) {
          user.referredBy = refUser.id;
          refUser.coins = sanitizeCoins((Number(refUser.coins) || 0) + 500);
          refUser.referralRewardClaimedAt = now;
          refUser.referralCount = Math.max(0, Math.floor(Number(refUser.referralCount) || 0)) + 1;
          refUser.updatedAt = now;
        }
      }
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
        if (
          normalizeDisplayNameKey(candidateName) !== normalizeDisplayNameKey(user.displayName || '') &&
          findDuplicateDisplayName(candidateName, user.id)
        ) {
          sendAuthJSON(req, res, 409, {
            ok: false,
            error: 'Tên hiển thị đã có người sử dụng. Vui lòng chọn tên khác.',
          });
          return;
        }
        user.displayName = candidateName;
      }
      if (body.selectedChampion !== undefined) {
        const unlocked = inventory(user).unlockedChampions;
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
      if (body.selectedCue !== undefined) {
        const unlockedCues = inventory(user).unlockedCues;
        const requestedCue = sanitizeCue(body.selectedCue, user.selectedCue || 'classic');
        if (!unlockedCues.includes(requestedCue)) {
          const rankReq = getCueRankRequirement(requestedCue);
          sendAuthJSON(req, res, 403, {
            ok: false,
            error: rankReq
              ? `Cây cơ này là phần thưởng đạt bậc Rank ${rankReq.tierName} (${rankReq.minRankPoints} RP).`
              : 'Cây cơ này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.',
          });
          return;
        }
        user.selectedCue = requestedCue;
      }
      if (body.selectedCloth !== undefined) {
        const unlockedCloths = inventory(user).unlockedCloths;
        const requestedCloth = sanitizeCloth(body.selectedCloth, user.selectedCloth || 'navy');
        if (!unlockedCloths.includes(requestedCloth)) {
          sendAuthJSON(req, res, 403, {
            ok: false,
            error: 'Mẫu nỉ bàn này chưa được mở khóa. Hãy dùng Xu để mở khóa trong Tủ đồ.',
          });
          return;
        }
        user.selectedCloth = requestedCloth;
      }
      if (body.bio !== undefined) {
        user.bio = sanitizeBio(body.bio);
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

  if (pathname.startsWith('/api/users/') && req.method === 'GET') {
    const rawRef = decodeURIComponent(pathname.slice('/api/users/'.length)).trim();
    if (!rawRef || rawRef.length > 64) {
      sendAuthJSON(req, res, 400, { ok: false, error: 'Định danh người chơi không hợp lệ.' });
      return true;
    }
    const findByHandle = (h) => {
      const id = userIdByUsername.get(h.toLowerCase());
      return id ? usersById.get(id) || null : null;
    };
    const target = rawRef.startsWith('@')
      ? findByHandle(rawRef.slice(1))
      : usersById.get(rawRef) || findByHandle(rawRef);
    if (!target || target.authProvider === 'guest' || target.isBanned) {
      sendAuthJSON(req, res, 404, { ok: false, error: 'Không tìm thấy hồ sơ cơ thủ này.' });
      return true;
    }
    const viewer = resolveAuthenticatedUser(req, secret);
    const viewerUid = viewer && viewer.authProvider !== 'guest' ? viewer.id : '';
    const dto = toDTO(target);
    const relation = viewerUid ? getFriendRelation(viewerUid, dto.id) : 'none';
    const isBlockedEither = relation === 'blocked' || relation === 'blocked_by';
    const live = isBlockedEither
      ? { state: 'offline' }
      : adminHooks.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' };

    sendAuthJSON(req, res, 200, {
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
    return true;
  }

  if (pathname === '/api/friends' && req.method === 'GET') {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!caller || caller.authProvider === 'guest') {
      sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để xem bạn bè.' });
      return true;
    }
    const myUid = caller.id;
    const toFriendCard = (other, relation, updatedAt) => {
      const dto = toDTO(other);
      const live =
        relation === 'friends'
          ? adminHooks.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' }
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

    const friends = [];
    const incoming = [];
    const outgoing = [];
    const blockedSet = new Set();

    for (const r of friendshipsByKey.values()) {
      if (r.userA !== myUid && r.userB !== myUid) continue;
      const isA = r.userA === myUid;
      const otherUid = isA ? r.userB : r.userA;
      if (r.status === 'blocked_by_a' || r.status === 'blocked_by_b') {
        blockedSet.add(otherUid);
        continue;
      }
      const other = usersById.get(otherUid);
      if (!other || other.authProvider === 'guest' || other.isBanned) continue;
      if (r.status === 'accepted') {
        friends.push(toFriendCard(other, 'friends', r.updatedAt));
      } else if ((r.status === 'pending_a_to_b' && !isA) || (r.status === 'pending_b_to_a' && isA)) {
        incoming.push(toFriendCard(other, 'incoming_pending', r.updatedAt));
      } else if ((r.status === 'pending_a_to_b' && isA) || (r.status === 'pending_b_to_a' && !isA)) {
        outgoing.push(toFriendCard(other, 'outgoing_pending', r.updatedAt));
      }
    }

    const liveOrder = (st) => (st === 'lobby' ? 3 : st === 'in_room' ? 2 : st === 'in_match' ? 1 : 0);
    friends.sort((a, b) => {
      const ld = liveOrder(b.live.state) - liveOrder(a.live.state);
      if (ld !== 0) return ld;
      return (b.lastSeenAt || b.updatedAt) - (a.lastSeenAt || a.updatedAt);
    });

    const seenOpp = new Set();
    const recentOpponents = [];
    for (const m of normalizeRecentMatches(caller.recentMatches)) {
      if (!m.oppUid || m.oppUid === myUid || seenOpp.has(m.oppUid) || blockedSet.has(m.oppUid)) continue;
      seenOpp.add(m.oppUid);
      const opp = usersById.get(m.oppUid);
      if (!opp || opp.authProvider === 'guest' || opp.isBanned) continue;
      const oppDto = toDTO(opp);
      recentOpponents.push({
        id: oppDto.id,
        username: oppDto.username,
        displayName: oppDto.displayName,
        selectedChampion: oppDto.selectedChampion,
        rankPoints: oppDto.rankPoints,
        isAdmin: oppDto.isAdmin,
        relation: getFriendRelation(myUid, oppDto.id),
        live: adminHooks.resolveUserLiveStatus?.(oppDto.id) ?? { state: 'offline' },
        lastMode: m.mode,
        lastWon: m.won,
        lastTs: m.ts,
      });
    }

    sendAuthJSON(req, res, 200, { ok: true, friends, incoming, outgoing, recentOpponents });
    return true;
  }

  if (pathname === '/api/friends/search' && req.method === 'GET') {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!caller || caller.authProvider === 'guest') {
      sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để tìm bạn.' });
      return true;
    }
    const rawQ = String(urlObj.searchParams.get('q') || '').trim();
    const cleanQ = (rawQ.startsWith('@') ? rawQ.slice(1) : rawQ).trim().toLowerCase();
    if (cleanQ.length < 2) {
      sendAuthJSON(req, res, 200, { ok: true, results: [] });
      return true;
    }
    const candidates = [];
    for (const u of usersById.values()) {
      if (!u || u.authProvider === 'guest' || u.isBanned || u.id === caller.id) continue;
      const uname = String(u.username || '').toLowerCase();
      const dname = String(u.displayName || '').toLowerCase();
      if (!uname.includes(cleanQ) && !dname.includes(cleanQ)) continue;
      const rel = getFriendRelation(caller.id, u.id);
      if (rel === 'blocked_by') continue;
      const dto = toDTO(u);
      candidates.push({
        rankOrder: uname === cleanQ ? 0 : uname.startsWith(cleanQ) ? 1 : 2,
        item: {
          id: dto.id,
          username: dto.username,
          displayName: dto.displayName,
          selectedChampion: dto.selectedChampion,
          rankPoints: dto.rankPoints,
          isAdmin: dto.isAdmin,
          isCoAdmin: dto.isCoAdmin,
          isVerified: dto.isVerified,
          relation: rel,
          live: rel === 'friends' ? adminHooks.resolveUserLiveStatus?.(dto.id) ?? { state: 'offline' } : { state: 'offline' },
        },
      });
    }
    candidates.sort((a, b) => a.rankOrder - b.rankOrder || b.item.rankPoints - a.item.rankPoints);
    sendAuthJSON(req, res, 200, { ok: true, results: candidates.slice(0, 10).map((c) => c.item) });
    return true;
  }

  if (pathname === '/api/friends/action' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!caller || caller.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để thao tác bạn bè.' });
        return;
      }
      const targetUid = String(body.targetUid || '').trim();
      const act = String(body.action || '').trim();
      const pair = canonicalFriendPair(caller.id, targetUid);
      if (!pair) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Tài khoản đích không hợp lệ.' });
        return;
      }
      const target = usersById.get(targetUid);
      if (!target || target.authProvider === 'guest' || target.isBanned) {
        sendAuthJSON(req, res, 404, { ok: false, error: 'Không tìm thấy người chơi này.' });
        return;
      }
      const rateKey = `friend_act:${caller.id}`;
      if (!checkRateLimit(rateKey, 25)) {
        sendAuthJSON(req, res, 429, { ok: false, error: 'Thao tác quá nhanh, vui lòng chờ ít giây.' });
        return;
      }
      recordFailure(rateKey, 30_000);

      const mapKey = `${pair.userA}:${pair.userB}`;
      const curRel = getFriendRelation(caller.id, targetUid);
      const now = Date.now();
      let nextRel = curRel;

      if (act === 'request') {
        if (curRel === 'blocked_by') {
          sendAuthJSON(req, res, 403, { ok: false, error: 'Không thể gửi lời mời kết bạn tới người này.' });
          return;
        }
        if (curRel === 'friends') {
          sendAuthJSON(req, res, 200, { ok: true, relation: 'friends', pendingCount: getIncomingFriendCount(caller.id) });
          return;
        }
        let myFriendCnt = 0;
        for (const r of friendshipsByKey.values()) {
          if ((r.userA === caller.id || r.userB === caller.id) && r.status === 'accepted') myFriendCnt += 1;
        }
        if (myFriendCnt >= MAX_FRIENDS_PER_USER) {
          sendAuthJSON(req, res, 400, { ok: false, error: `Danh sách bạn bè đã đầy (${MAX_FRIENDS_PER_USER} người).` });
          return;
        }
        if (curRel === 'incoming_pending') {
          const prev = friendshipsByKey.get(mapKey);
          friendshipsByKey.set(mapKey, {
            userA: pair.userA,
            userB: pair.userB,
            status: 'accepted',
            updatedAt: now,
            createdAt: prev?.createdAt || now,
          });
          nextRel = 'friends';
          flushUsersToDisk();
          adminHooks.onFriendEvent?.({
            kind: 'accepted',
            fromUid: caller.id,
            fromName: caller.displayName,
            targetUid,
            targetPendingCount: getIncomingFriendCount(targetUid),
          });
        } else if (curRel !== 'outgoing_pending') {
          let outCnt = 0;
          for (const r of friendshipsByKey.values()) {
            if ((r.userA === caller.id && r.status === 'pending_a_to_b') || (r.userB === caller.id && r.status === 'pending_b_to_a')) {
              outCnt += 1;
            }
          }
          if (outCnt >= MAX_PENDING_FRIEND_REQUESTS) {
            sendAuthJSON(req, res, 400, { ok: false, error: `Bạn đang gửi tối đa ${MAX_PENDING_FRIEND_REQUESTS} lời mời chờ phản hồi.` });
            return;
          }
          const st = pair.callerIsA ? 'pending_a_to_b' : 'pending_b_to_a';
          friendshipsByKey.set(mapKey, {
            userA: pair.userA,
            userB: pair.userB,
            status: st,
            updatedAt: now,
            createdAt: now,
          });
          nextRel = 'outgoing_pending';
          flushUsersToDisk();
          adminHooks.onFriendEvent?.({
            kind: 'request',
            fromUid: caller.id,
            fromName: caller.displayName,
            targetUid,
            targetPendingCount: getIncomingFriendCount(targetUid),
          });
        }
      } else if (act === 'accept') {
        if (curRel !== 'incoming_pending') {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Lời mời kết bạn không còn tồn tại.' });
          return;
        }
        const prev = friendshipsByKey.get(mapKey);
        friendshipsByKey.set(mapKey, {
          userA: pair.userA,
          userB: pair.userB,
          status: 'accepted',
          updatedAt: now,
          createdAt: prev?.createdAt || now,
        });
        nextRel = 'friends';
        flushUsersToDisk();
        adminHooks.onFriendEvent?.({
          kind: 'accepted',
          fromUid: caller.id,
          fromName: caller.displayName,
          targetUid,
          targetPendingCount: getIncomingFriendCount(targetUid),
        });
      } else if (act === 'remove') {
        if (curRel !== 'blocked_by') {
          friendshipsByKey.delete(mapKey);
          nextRel = 'none';
          flushUsersToDisk();
          adminHooks.onFriendEvent?.({
            kind: 'removed',
            fromUid: caller.id,
            fromName: caller.displayName,
            targetUid,
            targetPendingCount: getIncomingFriendCount(targetUid),
          });
        }
      } else if (act === 'block') {
        const st = pair.callerIsA ? 'blocked_by_a' : 'blocked_by_b';
        friendshipsByKey.set(mapKey, {
          userA: pair.userA,
          userB: pair.userB,
          status: st,
          updatedAt: now,
          createdAt: now,
        });
        nextRel = 'blocked';
        flushUsersToDisk();
      } else if (act === 'unblock') {
        if (curRel === 'blocked') {
          friendshipsByKey.delete(mapKey);
          nextRel = 'none';
          flushUsersToDisk();
        }
      } else {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Hành động không hợp lệ.' });
        return;
      }

      sendAuthJSON(req, res, 200, {
        ok: true,
        relation: nextRel,
        pendingCount: getIncomingFriendCount(caller.id),
      });
    });
    return true;
  }

  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const now = Date.now();
    const modeParam = urlObj.searchParams.get('mode');
    const requestedTab = modeParam === 'wins' ? 'wins' : modeParam === 'highrun' ? 'highrun' : 'rank';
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
      isCoAdmin: dto.isCoAdmin,
      isVerified: dto.isVerified,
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

      const highRunSorted = [...baseDtos]
        .sort((a, b) => {
          if (b.highRun !== a.highRun) return b.highRun - a.highRun;
          if (b.wins !== a.wins) return b.wins - a.wins;
          return b.matchesPlayed - a.matchesPlayed;
        })
        .map((dto, idx) => toPublicLb(dto, idx + 1));

      leaderboardCache = {
        rankSorted,
        winsSorted,
        highRunSorted,
        expiresAt: now + 35_000,
      };
    }

    const meUser = resolveAuthenticatedUser(req, secret);
    const isRegMe = Boolean(meUser && meUser.authProvider !== 'guest');
    const rankMe = isRegMe ? leaderboardCache.rankSorted.find((e) => e.id === meUser.id) || null : null;
    const winsMe = isRegMe ? leaderboardCache.winsSorted.find((e) => e.id === meUser.id) || null : null;
    const highRunMe = isRegMe ? leaderboardCache.highRunSorted.find((e) => e.id === meUser.id) || null : null;
    const rankEntries = leaderboardCache.rankSorted.slice(0, 50);
    const winsEntries = leaderboardCache.winsSorted.slice(0, 50);
    const highRunEntries = leaderboardCache.highRunSorted.slice(0, 50);
    const activeEntries =
      requestedTab === 'wins' ? winsEntries : requestedTab === 'highrun' ? highRunEntries : rankEntries;
    const activeMe =
      requestedTab === 'wins' ? winsMe : requestedTab === 'highrun' ? highRunMe : rankMe;

    sendAuthJSON(req, res, 200, {
      ok: true,
      mode: requestedTab,
      entries: activeEntries,
      me: activeMe,
      rankEntries,
      rankMe,
      winsEntries,
      winsMe,
      highRunEntries,
      highRunMe,
      cachedAt: now,
    });
    return true;
  }

  if (pathname === '/api/shop/catalog' && req.method === 'GET') {
    sendAuthJSON(req, res, 200, { ok: true, shopCatalog: shopCatalogState });
    return true;
  }

  if (pathname === '/api/shop/unlock' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập để mở khóa vật phẩm.' });
        return;
      }
      const rawClothId = String(body.clothId ?? '').trim().toLowerCase();
      if (rawClothId) {
        if (!(rawClothId in CLOTH_PRICES)) {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Mẫu nỉ bàn không hợp lệ.' });
          return;
        }
        const rawPrice = shopCatalogState.cloths[rawClothId]?.finalPrice ?? CLOTH_PRICES[rawClothId];
        const price = hasPermUser(user, 'free_shop') ? 0 : rawPrice;
        const unlockedCloths = permanent(user,'cloth');
        if (unlockedCloths.includes(rawClothId)) {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Bạn đã sở hữu mẫu nỉ bàn này rồi.' });
          return;
        }
        const curCoins = user.coins === undefined || user.coins === null ? INITIAL_COINS : sanitizeCoins(user.coins);
        if (curCoins < price) {
          sendAuthJSON(req, res, 400, {
            ok: false,
            error: `Cần ${price} Xu để mở khóa nỉ bàn (bạn hiện có ${curCoins} Xu).`,
          });
          return;
        }
        user.coins = sanitizeCoins(curCoins - price);
        user.unlockedCloths = [...unlockedCloths, rawClothId];
        if (body.equip !== false) {
          user.selectedCloth = rawClothId;
        }
        user.lastSeenAt = Date.now();
        user.updatedAt = Date.now();
        flushUsersToDisk();
        const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
        sendAuthJSON(
          req,
          res,
          200,
          { ok: true, authenticated: true, user: toDTO(user) },
          token
        );
        return;
      }
      const rawCueId = String(body.cueId ?? '').trim().toLowerCase();
      if (rawCueId) {
        if (!(rawCueId in CUE_PRICES)) {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Cây cơ không hợp lệ.' });
          return;
        }
        const rankReq = getCueRankRequirement(rawCueId);
        if (rankReq) {
          sendAuthJSON(req, res, 400, {
            ok: false,
            error: `Cây cơ này là phần thưởng đạt bậc Rank ${rankReq.tierName} (${rankReq.minRankPoints} RP), không mở khóa bằng Xu.`,
          });
          return;
        }
        const rawPrice = shopCatalogState.cues[rawCueId]?.finalPrice ?? CUE_PRICES[rawCueId];
        const price = hasPermUser(user, 'free_shop') ? 0 : rawPrice;
        const unlockedCues = permanent(user,'cue');
        if (unlockedCues.includes(rawCueId)) {
          sendAuthJSON(req, res, 400, { ok: false, error: 'Bạn đã sở hữu cây cơ này rồi.' });
          return;
        }
        const curCoins = user.coins === undefined || user.coins === null ? INITIAL_COINS : sanitizeCoins(user.coins);
        if (curCoins < price) {
          sendAuthJSON(req, res, 400, {
            ok: false,
            error: `Cần ${price} Xu để mở khóa cơ (bạn hiện có ${curCoins} Xu).`,
          });
          return;
        }
        user.coins = sanitizeCoins(curCoins - price);
        user.unlockedCues = [...unlockedCues, rawCueId];
        if (body.equip !== false) {
          user.selectedCue = rawCueId;
        }
        user.lastSeenAt = Date.now();
        user.updatedAt = Date.now();
        flushUsersToDisk();
        const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
        sendAuthJSON(
          req,
          res,
          200,
          { ok: true, authenticated: true, user: toDTO(user) },
          token
        );
        return;
      }
      const rawId = String(body.championId ?? '').trim().toLowerCase();
      if (!(rawId in CHAMPION_PRICES)) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Nhân vật không hợp lệ.' });
        return;
      }
      const rawPrice = shopCatalogState.champions[rawId]?.finalPrice ?? CHAMPION_PRICES[rawId];
      const price = hasPermUser(user, 'free_shop') ? 0 : rawPrice;
      const unlocked = permanent(user,'champion');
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

  if (pathname === '/api/profile/discord-reward' && req.method === 'POST') {
    readBody(req).then(() => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, {
          ok: false,
          error: 'Vui lòng đăng nhập tài khoản để nhận thưởng Discord.',
        });
        return;
      }
      if (user.isBanned) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Tài khoản đã bị khóa.' });
        return;
      }
      if (Number(user.discordRewardClaimedAt) > 0) {
        sendAuthJSON(req, res, 200, {
          ok: true,
          alreadyClaimed: true,
          coinsAdded: 0,
          authenticated: true,
          user: toDTO(user),
        });
        return;
      }
      const rewardCoins = 500;
      const curCoins =
        user.coins === undefined || user.coins === null ? INITIAL_COINS : sanitizeCoins(user.coins);
      const now = Date.now();
      user.coins = sanitizeCoins(curCoins + rewardCoins);
      user.discordRewardClaimedAt = now;
      user.lastSeenAt = now;
      user.updatedAt = now;
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(
        req,
        res,
        200,
        {
          ok: true,
          alreadyClaimed: false,
          coinsAdded: rewardCoins,
          authenticated: true,
          user: toDTO(user),
        },
        token
      );
    });
    return true;
  }

  // Node in-memory Mailbox & Giftcode store (mirrors Worker DO SQLite)
  if (pathname === '/api/mail' && req.method === 'GET') {
    const user = resolveAuthenticatedUser(req, secret);
    if (!user || user.authProvider === 'guest') {
      sendAuthJSON(req, res, 401, { ok: false, error: 'Chưa đăng nhập.' });
      return true;
    }
    const now = Date.now();
    const items = mails
      .filter((m) => (m.targetUserId === user.id || m.targetUserId === '*') && (m.expiresAt === 0 || m.expiresAt > now))
      .map((m) => {
        const st = mailStates.get(`${m.id}:${user.id}`) || { readAt: 0, claimedAt: 0, deletedAt: 0 };
        return { ...m, ...st };
      })
      .filter((m) => !m.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
    const unreadCount = items.filter((it) => it.readAt === 0 || (it.hasReward && it.claimedAt === 0)).length;
    sendAuthJSON(req, res, 200, { ok: true, unreadCount, items });
    return true;
  }

  if (pathname === '/api/mail/action' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Chưa đăng nhập.' });
        return;
      }
      const action = String(body?.action || '').trim();
      const mailId = String(body?.mailId || '').trim();
      const now = Date.now();
      let coinsAdded = 0;
      const unlockedItems = [];
      const grant = (m) => {
        if (m.rewardCoins > 0) {
          user.coins = sanitizeCoins((user.coins ?? INITIAL_COINS) + m.rewardCoins);
          coinsAdded += m.rewardCoins;
        }
        const {patch,granted}=grantItems(user,m.rewardType,m.rewardItemId,now);
        Object.assign(user,patch);
        unlockedItems.push(...granted);
      };
      if (action === 'read' && mailId) {
        const key = `${mailId}:${user.id}`;
        const st = mailStates.get(key) || { readAt: 0, claimedAt: 0, deletedAt: 0 };
        if (!st.readAt) st.readAt = now;
        mailStates.set(key, st);
      } else if (action === 'claim' && mailId) {
        const m = mails.find((x) => x.id === mailId && (x.targetUserId === user.id || x.targetUserId === '*'));
        if (!m) {
          sendAuthJSON(req, res, 404, { ok: false, error: 'Thư không tồn tại.' });
          return;
        }
        const key = `${mailId}:${user.id}`;
        const st = mailStates.get(key) || { readAt: 0, claimedAt: 0, deletedAt: 0 };
        if (!st.claimedAt && !st.deletedAt && (!m.expiresAt || m.expiresAt>now)) {
          st.readAt = st.readAt || now;
          st.claimedAt = now;
          mailStates.set(key, st);
          grant(m);
        }
      } else if (action === 'claim_all') {
        for (const m of mails) {
          if (m.targetUserId !== user.id && m.targetUserId !== '*') continue;
          if (!m.hasReward || (m.expiresAt && m.expiresAt<=now)) continue;
          const key = `${m.id}:${user.id}`;
          const st = mailStates.get(key) || { readAt: 0, claimedAt: 0, deletedAt: 0 };
          if (st.deletedAt || st.claimedAt) continue;
          st.readAt = st.readAt || now;
          st.claimedAt = now;
          mailStates.set(key, st);
          grant(m);
        }
      } else if (action === 'delete' && mailId) {
        const key = `${mailId}:${user.id}`;
        const st = mailStates.get(key) || { readAt: 0, claimedAt: 0, deletedAt: 0 };
        st.deletedAt = now;
        mailStates.set(key, st);
      } else if (action === 'clear_read') {
        for (const m of mails) {
          const key = `${m.id}:${user.id}`;
          const st = mailStates.get(key);
          if (st && st.readAt && (!m.hasReward || st.claimedAt)) {
            st.deletedAt = now;
            mailStates.set(key, st);
          }
        }
      }
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(req, res, 200, { ok: true, coinsAdded, unlockedItems, authenticated: true, user: toDTO(user) }, token);
    });
    return true;
  }

  if (pathname === '/api/giftcode/redeem' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveAuthenticatedUser(req, secret);
      if (!user || user.authProvider === 'guest') {
        sendAuthJSON(req, res, 401, { ok: false, error: 'Vui lòng đăng nhập tài khoản để nhập Giftcode.' });
        return;
      }
      const code = String(body?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
      const gc = giftcodes.get(code);
      if (!gc || !gc.isActive) {
        sendAuthJSON(req, res, 404, { ok: false, error: 'Mã Giftcode không tồn tại hoặc đã tạm đóng.' });
        return;
      }
      if (gc.expiresAt > 0 && gc.expiresAt <= Date.now()) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Mã Giftcode đã hết hạn sử dụng.' });
        return;
      }
      if (gc.maxUses > 0 && gc.usedCount >= gc.maxUses) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Mã Giftcode đã hết lượt sử dụng.' });
        return;
      }
      const rKey = `${code}:${user.id}`;
      if (giftRedeems.has(rKey)) {
        sendAuthJSON(req, res, 409, { ok: false, error: 'Bạn đã sử dụng mã Giftcode này rồi.' });
        return;
      }
      giftRedeems.add(rKey);
      gc.usedCount += 1;
      if (gc.coins > 0) user.coins = sanitizeCoins((user.coins ?? INITIAL_COINS) + gc.coins);
      const {patch,granted}=grantItems(user,gc.rewardType,gc.rewardItemId,Date.now());
      Object.assign(user,patch);
      const itemUnlocked=granted.join(',');
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret, Number(user.tokenVersion) || 1);
      sendAuthJSON(req, res, 200, { ok: true, code, coinsAdded: gc.coins, itemUnlocked, authenticated: true, user: toDTO(user) }, token);
    });
    return true;
  }

  if (pathname === '/api/admin/mail/send' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!isStrictAdminUser(caller)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
        return;
      }
      const rawTarget = String(body?.target || '*').trim();
      const title = String(body?.title || '').trim().slice(0, 80);
      const msgBody = String(body?.body || '').trim().slice(0, 600);
      const rewardCoins = Math.max(0, Math.min(5_000_000, Math.floor(Number(body?.coins) || 0)));
      const attachment=encodeReward(body ?? {});
      if(!attachment) return sendAuthJSON(req,res,400,{ok:false,error:'Quà tặng không hợp lệ.'});
      const {rewardType,rewardItemId}=attachment;
      if (!title || !msgBody) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Vui lòng nhập tiêu đề và nội dung thư.' });
        return;
      }
      const now = Date.now();
      const targetUserId=rawTarget==='*' ? '*' : usersById.get(rawTarget)?.id ?? userIdByUsername.get(rawTarget.replace(/^@/,'').toLowerCase());
      if(!targetUserId) return sendAuthJSON(req,res,404,{ok:false,error:'Không tìm thấy người nhận.'});
      const mail = {
        id: `m_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        targetUserId,
        senderName: 'Hệ thống Gitro',
        title,
        body: msgBody,
        rewardCoins,
        rewardType,
        rewardItemId,
        hasReward: rewardCoins > 0 || (Boolean(rewardType) && Boolean(rewardItemId)),
        isBroadcast: !rawTarget || rawTarget === '*',
        createdAt: now,
        expiresAt: now + 30 * 86400_000,
      };
      mails.push(mail);
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, mailId: mail.id, targetUserId: mail.targetUserId });
    });
    return true;
  }

  if (pathname === '/api/admin/mail/list' && req.method === 'GET') {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!isStrictAdminUser(caller)) {
      sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
      return true;
    }
    const items = [...mails]
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, 80)
      .map((m) => {
        const prefix = `${m.id}:`;
        let readCount = 0;
        let claimedCount = 0;
        for (const [k, st] of mailStates.entries()) {
          if (!String(k).startsWith(prefix)) continue;
          if (st?.readAt > 0) readCount += 1;
          if (st?.claimedAt > 0) claimedCount += 1;
        }
        const target = m.targetUserId === '*' ? null : usersById.get(m.targetUserId);
        return {
          id: m.id,
          targetUserId: m.targetUserId || '*',
          targetDisplayName: target?.displayName || '',
          targetUsername: target?.username || '',
          isBroadcast: m.targetUserId === '*',
          senderName: m.senderName || 'Hệ thống Gitro',
          title: m.title || '',
          body: m.body || '',
          coins: Number(m.rewardCoins) || 0,
          rewardType: m.rewardType || '',
          rewardItemId: m.rewardItemId || '',
          createdAt: Number(m.createdAt) || 0,
          expiresAt: Number(m.expiresAt) || 0,
          readCount,
          claimedCount,
        };
      });
    sendAuthJSON(req, res, 200, { ok: true, items });
    return true;
  }

  if (pathname === '/api/admin/mail/revoke' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!isStrictAdminUser(caller)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
        return;
      }
      const mailId = String(body?.mailId || '').trim();
      if (!mailId) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Thiếu mã thư cần thu hồi.' });
        return;
      }
      const idx = mails.findIndex((m) => m.id === mailId);
      if (idx < 0) {
        sendAuthJSON(req, res, 404, { ok: false, error: 'Thư không tồn tại hoặc đã bị thu hồi.' });
        return;
      }
      const prefix = `${mailId}:`;
      let claimedCount = 0;
      for (const [k, st] of [...mailStates.entries()]) {
        if (!String(k).startsWith(prefix)) continue;
        if (st?.claimedAt > 0) claimedCount += 1;
        mailStates.delete(k);
      }
      mails.splice(idx, 1);
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, mailId, claimedCount });
    });
    return true;
  }

  if (pathname === '/api/admin/giftcodes' && req.method === 'GET') {
    const caller = resolveAuthenticatedUser(req, secret);
    if (!isStrictAdminUser(caller)) {
      sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
      return true;
    }
    sendAuthJSON(req, res, 200, { ok: true, items: Array.from(giftcodes.values()) });
    return true;
  }

  if (pathname === '/api/admin/giftcodes/create' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!isStrictAdminUser(caller)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
        return;
      }
      const code = String(body?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
      const coins = Math.max(0, Math.min(5_000_000, Math.floor(Number(body?.coins) || 0)));
      const attachment=encodeReward(body ?? {});
      if(!attachment) return sendAuthJSON(req,res,400,{ok:false,error:'Quà tặng không hợp lệ.'});
      const {rewardType,rewardItemId}=attachment;
      const maxUses = Math.max(0, Math.min(1_000_000, Math.floor(Number(body?.maxUses) || 0)));
      const expiresInDays = Math.max(0, Math.min(365, Math.floor(Number(body?.expiresInDays) || 0)));
      const note = String(body?.note || '').trim().slice(0, 120);
      if (code.length < 3) {
        sendAuthJSON(req, res, 400, { ok: false, error: 'Mã Giftcode phải có từ 3–24 ký tự.' });
        return;
      }
      const now = Date.now();
      if(!coins && !rewardType) return sendAuthJSON(req,res,400,{ok:false,error:'Chọn quà hoặc nhập số Xu.'});
      if(giftcodes.has(code)) return sendAuthJSON(req,res,409,{ok:false,error:'Mã đã tồn tại.'});
      giftcodes.set(code, {
        code,
        coins,
        rewardType,
        rewardItemId,
        maxUses,
        usedCount: 0,
        isActive: true,
        note,
        createdAt: now,
        expiresAt: expiresInDays > 0 ? now + expiresInDays * 86400_000 : 0,
      });
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, code });
    });
    return true;
  }

  if (pathname === '/api/admin/giftcodes/toggle' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!isStrictAdminUser(caller)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
        return;
      }
      const code = String(body?.code || '').trim().toUpperCase();
      const gc = giftcodes.get(code);
      if (gc) gc.isActive = Boolean(body?.isActive);
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, code, isActive: Boolean(body?.isActive) });
    });
    return true;
  }

  if (pathname === '/api/admin/giftcodes/delete' && req.method === 'POST') {
    readBody(req).then((body) => {
      const caller = resolveAuthenticatedUser(req, secret);
      if (!isStrictAdminUser(caller)) {
        sendAuthJSON(req, res, 403, { ok: false, error: 'Không có quyền quản trị.' });
        return;
      }
      const code = String(body?.code || '').trim().toUpperCase();
      giftcodes.delete(code);
      for (const key of giftRedeems) if (key.startsWith(code + ":")) giftRedeems.delete(key);
      flushUsersToDisk();
      sendAuthJSON(req, res, 200, { ok: true, code });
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
        const aiMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(String(body.gameMode))
          ? String(body.gameMode)
          : 'pool8';
        user.matchesPlayed = (Number(user.matchesPlayed) || 0) + 1;
        user.wins = (Number(user.wins) || 0) + (won ? 1 : 0);
        user.highRun = Math.max(Number(user.highRun) || 0, rawRun);
        user.modeStats = appendModeStatOutcome(user.modeStats, aiMode, won, rawRun);
        user.recentMatches = prependRecentMatch(user.recentMatches, {
          mode: aiMode,
          isRanked: false,
          won,
          oppUid: '',
          oppName: sanitizeDisplayName(body.oppName, 'AI'),
          oppChampion: sanitizeChampion(body.oppChampion, 'streetman'),
          highRun: rawRun,
          rpDelta: 0,
          coinsDelta,
          ts: now,
        });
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
        const rawSeedChamp = sanitizeChampion(body.selectedChampion, 'redflame');
        const seedChamp = FREE_CHAMPIONS.includes(rawSeedChamp) ? rawSeedChamp : 'redflame';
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
