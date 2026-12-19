import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, '.auth_secret');

const SESSION_COOKIE_NAME = 'bida3d_session';
const SESSION_TTL_SEC = 30 * 24 * 3600;
const PBKDF2_ITERATIONS = 100_000;
const VALID_CHAMPIONS = new Set(['braum', 'ekko', 'masteryi', 'nasus', 'spiderman', 'naruto']);
const USERNAME_REGEX = /^[a-z0-9._-]{3,24}$/;
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const AUTH_MAX_ATTEMPTS = 8;
const AUTH_WINDOW_MS = 60_000;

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
const loginFailures = new Map();

function ensureDataLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(USERS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      const list = Array.isArray(raw?.users) ? raw.users : [];
      for (const u of list) {
        if (u && typeof u.id === 'string') {
          usersById.set(u.id, u);
          if (u.username) userIdByUsername.set(String(u.username).toLowerCase(), u.id);
          if (u.googleSub) userIdByGoogleSub.set(u.googleSub, u.id);
        }
      }
    }
  } catch {
    // start clean on corrupted local file
  }
}

function flushUsersToDisk() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${USERS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ users: [...usersById.values()] }, null, 2), 'utf8');
    fs.renameSync(tmp, USERS_FILE);
  } catch {
    // ignore disk errors on read-only containers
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
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t<>&"]/g, '')
    .trim();
  return (cleaned || fallback).slice(0, 22);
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

function issueSessionToken(userId, secret) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = base64UrlEncode(Buffer.from(JSON.stringify({ uid: userId, exp }), 'utf8'));
  const sig = hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

function verifySessionToken(token, secret) {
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
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    return { uid: parsed.uid, exp: parsed.exp };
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
  return {
    id: u.id,
    username: u.username || '',
    email: u.email || '',
    displayName: u.displayName || 'Cơ thủ',
    avatarUrl: u.avatarUrl || '',
    selectedChampion: sanitizeChampion(u.selectedChampion, 'braum'),
    authProvider: provider,
    matchesPlayed: Number(u.matchesPlayed) || 0,
    wins: Number(u.wins) || 0,
    highRun: Number(u.highRun) || 0,
    createdAt: Number(u.createdAt) || Date.now(),
    updatedAt: Number(u.updatedAt) || Date.now(),
  };
}

function resolveAuthenticatedUser(req, secret) {
  const rawToken = extractRequestSessionToken(req);
  if (!rawToken) return null;
  const verified = verifySessionToken(rawToken, secret);
  if (!verified) return null;
  return usersById.get(verified.uid) || null;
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

function checkRateLimit(key) {
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (!rec || rec.resetAt <= now) return true;
  return rec.count < AUTH_MAX_ATTEMPTS;
}

function recordFailure(key) {
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (!rec || rec.resetAt <= now) {
    loginFailures.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

function sendAuthJSON(req, res, status, payload, setSessionToken = undefined) {
  const origin = String(req.headers['origin'] || '');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Vary'] = 'Origin';
  } else {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  if (setSessionToken !== undefined) {
    const proto = String(req.headers['x-forwarded-proto'] || '');
    const isSecure = proto === 'https';
    headers['Set-Cookie'] = buildSessionSetCookie(setSessionToken, isSecure);
  }
  res.writeHead(status, headers);
  res.end(status === 204 ? '' : JSON.stringify(payload));
}

export function isAuthOrProfileRoute(pathname) {
  return (
    pathname === '/api/auth/session' ||
    pathname === '/api/auth/register' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/google' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/profile' ||
    pathname === '/api/profile/match-result'
  );
}

export function handleAuthOrProfileApi(req, res, urlObj, readBody) {
  const pathname = urlObj.pathname;
  if (!isAuthOrProfileRoute(pathname)) return false;

  ensureDataLoaded();
  const secret = getSigningSecret();
  const googleClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();

  if (req.method === 'OPTIONS') {
    sendAuthJSON(req, res, 204, {});
    return true;
  }

  if ((pathname === '/api/auth/session' || pathname === '/api/profile') && req.method === 'GET') {
    const existing = resolveAuthenticatedUser(req, secret);
    if (!existing || existing.authProvider === 'guest') {
      sendAuthJSON(req, res, 200, {
        ok: true,
        authenticated: false,
        user: null,
        googleClientId,
      });
      return true;
    }
    const token = issueSessionToken(existing.id, secret);
    sendAuthJSON(
      req,
      res,
      200,
      {
        ok: true,
        authenticated: true,
        user: toDTO(existing),
        sessionToken: token,
        googleClientId,
      },
      token
    );
    return true;
  }

  if (pathname === '/api/auth/register' && req.method === 'POST') {
    readBody(req).then((body) => {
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
      if (password.length < 6 || password.length > 64) {
        sendAuthJSON(req, res, 400, {
          ok: false,
          error: 'Mật khẩu cần từ 6 đến 64 ký tự.',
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
      const displayName = sanitizeDisplayName(body.displayName || username, username);
      const selectedChampion = sanitizeChampion(body.selectedChampion, 'braum');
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
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(id, user);
      userIdByUsername.set(username, id);
      flushUsersToDisk();

      const token = issueSessionToken(user.id, secret);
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
    readBody(req).then((body) => {
      const loginId = String(body.loginId ?? body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const ip = String(req.socket?.remoteAddress || 'local');
      const throttleKey = `${ip}:${loginId}`;

      if (!checkRateLimit(throttleKey)) {
        sendAuthJSON(req, res, 429, {
          ok: false,
          error: 'Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 1 phút.',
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
        sendAuthJSON(req, res, 401, {
          ok: false,
          error: 'Tài khoản hoặc mật khẩu không chính xác.',
        });
        return;
      }

      loginFailures.delete(throttleKey);
      const token = issueSessionToken(user.id, secret);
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
        user.displayName = sanitizeDisplayName(body.displayName, user.displayName);
      }
      if (body.selectedChampion !== undefined) {
        user.selectedChampion = sanitizeChampion(body.selectedChampion, user.selectedChampion);
      }
      user.updatedAt = Date.now();
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret);
      sendAuthJSON(
        req,
        res,
        200,
        { ok: true, authenticated: true, user: toDTO(user), sessionToken: token },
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
      const matchKey = String(body.matchKey ?? '')
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 64);
      const won = body.won === true;
      const rawRun = Math.max(0, Math.min(150, Math.floor(Number(body.highRun) || 0)));

      const prevKeys = Array.isArray(user.recentMatchKeys) ? user.recentMatchKeys : [];
      if ((matchMode !== 'online' && matchMode !== 'ai') || (matchKey && prevKeys.includes(matchKey))) {
        const token = issueSessionToken(user.id, secret);
        sendAuthJSON(req, res, 200, {
          ok: true,
          skipped: true,
          authenticated: true,
          user: toDTO(user),
          sessionToken: token,
        });
        return;
      }

      if (matchKey) {
        user.recentMatchKeys = [...prevKeys.slice(-11), matchKey];
      }

      user.matchesPlayed = (Number(user.matchesPlayed) || 0) + 1;
      user.wins = (Number(user.wins) || 0) + (won ? 1 : 0);
      user.highRun = Math.max(Number(user.highRun) || 0, rawRun);
      user.updatedAt = Date.now();
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret);
      sendAuthJSON(
        req,
        res,
        200,
        { ok: true, authenticated: true, user: toDTO(user), sessionToken: token },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/auth/google' && req.method === 'POST') {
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
        existingGoogleUser.email = verifiedGoogle.email || existingGoogleUser.email || '';
        existingGoogleUser.avatarUrl = verifiedGoogle.picture || existingGoogleUser.avatarUrl || '';
        existingGoogleUser.authProvider = 'google';
        existingGoogleUser.updatedAt = now;
        finalUser = existingGoogleUser;
      } else {
        const id = `u_${crypto.randomBytes(12).toString('hex')}`;
        finalUser = {
          id,
          username: '',
          passwordHash: '',
          googleSub: verifiedGoogle.sub,
          email: verifiedGoogle.email,
          displayName:
            body.displayName && body.displayName !== 'Cơ thủ'
              ? sanitizeDisplayName(body.displayName, verifiedGoogle.name)
              : verifiedGoogle.name,
          avatarUrl: verifiedGoogle.picture,
          selectedChampion: sanitizeChampion(body.selectedChampion, 'braum'),
          authProvider: 'google',
          matchesPlayed: 0,
          wins: 0,
          highRun: 0,
          createdAt: now,
          updatedAt: now,
        };
        usersById.set(id, finalUser);
        userIdByGoogleSub.set(verifiedGoogle.sub, id);
      }

      flushUsersToDisk();
      const token = issueSessionToken(finalUser.id, secret);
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
