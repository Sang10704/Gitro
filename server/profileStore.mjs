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
const VALID_CHAMPIONS = new Set(['braum', 'ekko', 'masteryi', 'nasus']);
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

let cachedGoogleJwks = null;
let loaded = false;
let signingSecretCache = '';

/** @type {Map<string, any>} */
const usersById = new Map();
/** @type {Map<string, string>} */
const userIdByGoogleSub = new Map();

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
          if (u.googleSub) {
            userIdByGoogleSub.set(u.googleSub, u.id);
          }
        }
      }
    }
  } catch {
    // start with clean map on corrupted local file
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

function sanitizeChampion(raw, fallback = 'braum') {
  const s = String(raw ?? '').trim().toLowerCase();
  return VALID_CHAMPIONS.has(s) ? s : fallback;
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
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_TTL_SEC}`,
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
    email: String(payload.email ?? '').trim().slice(0, 120),
    name: sanitizeDisplayName(payload.name, 'Cơ thủ'),
    picture: String(payload.picture ?? '').trim().slice(0, 400),
  };
}

function toDTO(u) {
  return {
    id: u.id,
    email: u.email || '',
    displayName: u.displayName || 'Cơ thủ',
    avatarUrl: u.avatarUrl || '',
    selectedChampion: sanitizeChampion(u.selectedChampion, 'braum'),
    authProvider: u.authProvider === 'google' ? 'google' : 'guest',
    matchesPlayed: Number(u.matchesPlayed) || 0,
    wins: Number(u.wins) || 0,
    highRun: Number(u.highRun) || 0,
    createdAt: Number(u.createdAt) || Date.now(),
    updatedAt: Number(u.updatedAt) || Date.now(),
  };
}

function createGuestUser(seedName, seedChamp) {
  const now = Date.now();
  const id = `u_${crypto.randomBytes(12).toString('hex')}`;
  const user = {
    id,
    googleSub: null,
    email: '',
    displayName: sanitizeDisplayName(seedName, 'Cơ thủ'),
    avatarUrl: '',
    selectedChampion: sanitizeChampion(seedChamp, 'braum'),
    authProvider: 'guest',
    matchesPlayed: 0,
    wins: 0,
    highRun: 0,
    createdAt: now,
    updatedAt: now,
  };
  usersById.set(id, user);
  flushUsersToDisk();
  return user;
}

function resolveOrCreateUser(req, secret, seedName, seedChamp) {
  const rawToken = extractRequestSessionToken(req);
  if (rawToken) {
    const verified = verifySessionToken(rawToken, secret);
    if (verified) {
      const existing = usersById.get(verified.uid);
      if (existing) return existing;
    }
  }
  return createGuestUser(seedName, seedChamp);
}

function sendAuthJSON(req, res, status, payload, setSessionToken = '') {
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
  if (setSessionToken) {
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
    const seedNick = urlObj.searchParams.get('nick') || undefined;
    const seedChamp = urlObj.searchParams.get('champ') || undefined;
    const user = resolveOrCreateUser(req, secret, seedNick, seedChamp);
    const token = issueSessionToken(user.id, secret);
    sendAuthJSON(
      req,
      res,
      200,
      {
        ok: true,
        user: toDTO(user),
        sessionToken: token,
        googleClientId,
      },
      token
    );
    return true;
  }

  if (pathname === '/api/profile' && (req.method === 'PUT' || req.method === 'POST')) {
    readBody(req).then((body) => {
      const user = resolveOrCreateUser(req, secret, body.displayName, body.selectedChampion);
      if (body.displayName !== undefined) {
        user.displayName = sanitizeDisplayName(body.displayName, user.displayName);
      }
      if (body.selectedChampion !== undefined) {
        user.selectedChampion = sanitizeChampion(body.selectedChampion, user.selectedChampion);
      }
      user.updatedAt = Date.now();
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret);
      sendAuthJSON(req, res, 200, { ok: true, user: toDTO(user), sessionToken: token }, token);
    });
    return true;
  }

  if (pathname === '/api/profile/match-result' && req.method === 'POST') {
    readBody(req).then((body) => {
      const user = resolveOrCreateUser(req, secret);
      const matchMode = String(body.matchMode ?? '');
      const won = body.won === true;
      const rawRun = Math.max(0, Math.min(150, Math.floor(Number(body.highRun) || 0)));

      if (matchMode !== 'online' && matchMode !== 'ai') {
        const token = issueSessionToken(user.id, secret);
        sendAuthJSON(req, res, 200, {
          ok: true,
          skipped: true,
          user: toDTO(user),
          sessionToken: token,
        });
        return;
      }

      user.matchesPlayed = (Number(user.matchesPlayed) || 0) + 1;
      user.wins = (Number(user.wins) || 0) + (won ? 1 : 0);
      user.highRun = Math.max(Number(user.highRun) || 0, rawRun);
      user.updatedAt = Date.now();
      flushUsersToDisk();
      const token = issueSessionToken(user.id, secret);
      sendAuthJSON(req, res, 200, { ok: true, user: toDTO(user), sessionToken: token }, token);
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

      let currentSessionUser = null;
      const rawToken = extractRequestSessionToken(req);
      if (rawToken) {
        const verifiedSession = verifySessionToken(rawToken, secret);
        if (verifiedSession) {
          currentSessionUser = usersById.get(verifiedSession.uid) || null;
        }
      }

      const existingGoogleId = userIdByGoogleSub.get(verifiedGoogle.sub);
      const existingGoogleUser = existingGoogleId ? usersById.get(existingGoogleId) : null;
      const now = Date.now();
      let finalUser;

      if (existingGoogleUser) {
        if (
          currentSessionUser &&
          currentSessionUser.id !== existingGoogleUser.id &&
          currentSessionUser.authProvider === 'guest'
        ) {
          existingGoogleUser.matchesPlayed =
            (Number(existingGoogleUser.matchesPlayed) || 0) +
            (Number(currentSessionUser.matchesPlayed) || 0);
          existingGoogleUser.wins =
            (Number(existingGoogleUser.wins) || 0) + (Number(currentSessionUser.wins) || 0);
          existingGoogleUser.highRun = Math.max(
            Number(existingGoogleUser.highRun) || 0,
            Number(currentSessionUser.highRun) || 0
          );
          usersById.delete(currentSessionUser.id);
        }
        existingGoogleUser.email = verifiedGoogle.email || existingGoogleUser.email || '';
        existingGoogleUser.avatarUrl = verifiedGoogle.picture || existingGoogleUser.avatarUrl || '';
        existingGoogleUser.updatedAt = now;
        finalUser = existingGoogleUser;
      } else if (currentSessionUser && currentSessionUser.authProvider === 'guest') {
        const keepCustomName =
          currentSessionUser.displayName && currentSessionUser.displayName !== 'Cơ thủ'
            ? currentSessionUser.displayName
            : verifiedGoogle.name;
        currentSessionUser.googleSub = verifiedGoogle.sub;
        currentSessionUser.email = verifiedGoogle.email;
        currentSessionUser.displayName = keepCustomName;
        currentSessionUser.avatarUrl = verifiedGoogle.picture;
        currentSessionUser.authProvider = 'google';
        currentSessionUser.updatedAt = now;
        userIdByGoogleSub.set(verifiedGoogle.sub, currentSessionUser.id);
        finalUser = currentSessionUser;
      } else {
        const id = `u_${crypto.randomBytes(12).toString('hex')}`;
        finalUser = {
          id,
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
        { ok: true, user: toDTO(finalUser), sessionToken: token, googleClientId },
        token
      );
    });
    return true;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const freshGuest = createGuestUser('Cơ thủ', 'braum');
    const token = issueSessionToken(freshGuest.id, secret);
    sendAuthJSON(
      req,
      res,
      200,
      { ok: true, user: toDTO(freshGuest), sessionToken: token, googleClientId },
      token
    );
    return true;
  }

  sendAuthJSON(req, res, 405, { ok: false, error: 'Method not allowed' });
  return true;
}
