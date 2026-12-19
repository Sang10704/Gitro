export type ValidChampionId = 'braum' | 'ekko' | 'masteryi' | 'nasus' | 'spiderman' | 'naruto';

export interface UserProfileDTO {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  selectedChampion: ValidChampionId;
  authProvider: 'guest' | 'local' | 'google';
  matchesPlayed: number;
  wins: number;
  highRun: number;
  createdAt: number;
  updatedAt: number;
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
  recent_match_keys: string | null;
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
const PBKDF2_ITERATIONS = 100_000;
const VALID_CHAMPIONS: ReadonlySet<string> = new Set(['braum', 'ekko', 'masteryi', 'nasus', 'spiderman', 'naruto']);
const USERNAME_REGEX = /^[a-z0-9._-]{3,24}$/;
const ADMIN_NAME_ALIASES = new Set(['cần thơ', 'can tho', 'cantho', 'can_tho', 'can-tho']);

function isReservedAdminDisplayName(raw: unknown): boolean {
  const norm = String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return ADMIN_NAME_ALIASES.has(norm);
}
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const AUTH_MAX_ATTEMPTS = 8;
const AUTH_WINDOW_MS = 60_000;

let cachedGoogleJwks: { keys: GoogleJwk[]; expiresAt: number } | null = null;

function sanitizeDisplayName(raw: unknown, fallback = 'Cơ thủ'): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t<>&"]/g, '')
    .trim();
  return (cleaned || fallback).slice(0, 22);
}

function normalizeUsername(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function sanitizeChampion(raw: unknown, fallback: ValidChampionId = 'braum'): ValidChampionId {
  const s = String(raw ?? '').trim().toLowerCase();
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

export async function issueSessionToken(userId: string, secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ uid: userId, exp })));
  const sig = await hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string,
  secret: string
): Promise<{ uid: string; exp: number } | null> {
  if (!token || !secret) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const expectedSig = await hmacSign(secret, payloadB64);
  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const json = new TextDecoder().decode(base64UrlDecode(payloadB64));
    const parsed = JSON.parse(json) as { uid?: unknown; exp?: unknown };
    if (typeof parsed.uid !== 'string' || !parsed.uid) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    return { uid: parsed.uid, exp: parsed.exp };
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
  return {
    id: row.id,
    username: row.username || '',
    email: row.email || '',
    displayName: row.display_name || 'Cơ thủ',
    avatarUrl: row.avatar_url || '',
    selectedChampion: sanitizeChampion(row.selected_champion, 'braum'),
    authProvider: provider,
    matchesPlayed: Number(row.matches_played) || 0,
    wins: Number(row.wins) || 0,
    highRun: Number(row.high_run) || 0,
    createdAt: Number(row.created_at) || Date.now(),
    updatedAt: Number(row.updated_at) || Date.now(),
  };
}

export class ProfileAuthStore {
  private cachedAutoSecret = '';
  private loginFailures = new Map<string, { count: number; resetAt: number }>();

  constructor(private sql: SqlStorage) {
    this.initSchema();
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
        selected_champion TEXT NOT NULL DEFAULT 'braum',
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
    this.sql.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL'
    );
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

  private async resolveAuthenticatedUser(request: Request, secret: string): Promise<UserRow | null> {
    const rawToken = extractRequestSessionToken(request);
    if (!rawToken) return null;
    const verified = await verifySessionToken(rawToken, secret);
    if (!verified) return null;
    return this.getUserById(verified.uid);
  }

  private getAdminOwnerUserId(): string | null {
    const rows = this.sql
      .exec<{ id: string; username: string | null; display_name: string }>(
        `SELECT id, username, display_name FROM users WHERE auth_provider != 'guest'`
      )
      .toArray();
    for (const r of rows) {
      if (isReservedAdminDisplayName(r.display_name) || isReservedAdminDisplayName(r.username)) {
        return r.id;
      }
    }
    return null;
  }

  private checkRateLimit(key: string): boolean {
    const now = Date.now();
    const rec = this.loginFailures.get(key);
    if (!rec || rec.resetAt <= now) return true;
    return rec.count < AUTH_MAX_ATTEMPTS;
  }

  private recordFailure(key: string) {
    const now = Date.now();
    const rec = this.loginFailures.get(key);
    if (!rec || rec.resetAt <= now) {
      this.loginFailures.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  }

  private clearFailure(key: string) {
    this.loginFailures.delete(key);
  }

  private authJsonResponse(
    request: Request,
    payload: Record<string, unknown>,
    status = 200,
    setSessionToken?: string
  ): Response {
    const origin = request.headers.get('Origin') || '';
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Credentials', 'true');
      headers.set('Vary', 'Origin');
    } else {
      headers.set('Access-Control-Allow-Origin', '*');
    }
    if (setSessionToken !== undefined) {
      const isSecure = new URL(request.url).protocol === 'https:';
      headers.set('Set-Cookie', buildSessionSetCookie(setSessionToken, isSecure));
    }
    return new Response(JSON.stringify(payload), { status, headers });
  }

  isAuthOrProfileRoute(pathname: string): boolean {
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

  async handleRequest(
    request: Request,
    opts: { authSecret?: string; googleClientId?: string }
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const secret = this.getSigningSecret(opts.authSecret);
    const googleClientId = (opts.googleClientId || '').trim();

    if (request.method === 'OPTIONS') {
      return this.authJsonResponse(request, { ok: true }, 204);
    }

    // 1. GET /api/auth/session (or GET /api/profile)
    if (
      (pathname === '/api/auth/session' || pathname === '/api/profile') &&
      request.method === 'GET'
    ) {
      const existing = await this.resolveAuthenticatedUser(request, secret);
      if (!existing || existing.auth_provider === 'guest') {
        return this.authJsonResponse(request, {
          ok: true,
          authenticated: false,
          user: null,
          googleClientId,
        });
      }
      const token = await issueSessionToken(existing.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(existing),
          sessionToken: token,
          googleClientId,
        },
        200,
        token
      );
    }

    // 2. POST /api/auth/register — create username + PBKDF2-hashed password account
    if (pathname === '/api/auth/register' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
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
      if (password.length < 6 || password.length > 64) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Mật khẩu cần từ 6 đến 64 ký tự.' },
          400
        );
      }
      if (this.getUserByUsername(username)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tên tài khoản này đã có người đăng ký.' },
          409
        );
      }

      const passwordHash = await hashPasswordPBKDF2(password);
      const displayName = sanitizeDisplayName(body.displayName || username, username);
      if (isReservedAdminDisplayName(displayName) || isReservedAdminDisplayName(username)) {
        const adminOwnerId = this.getAdminOwnerUserId();
        if (adminOwnerId) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Tên tài khoản hoặc tên hiển thị Cần Thơ thuộc quản trị viên hệ thống.' },
            409
          );
        }
      }
      const selectedChampion = sanitizeChampion(body.selectedChampion, 'braum');
      const now = Date.now();

      const currentSessionUser = await this.resolveAuthenticatedUser(request, secret);
      let finalUser: UserRow;

      if (currentSessionUser && currentSessionUser.auth_provider === 'guest') {
        this.sql.exec(
          `UPDATE users
             SET username = ?, password_hash = ?, email = ?, display_name = ?,
                 selected_champion = ?, auth_provider = 'local', updated_at = ?
           WHERE id = ?`,
          username,
          passwordHash,
          email,
          displayName,
          selectedChampion,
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
          updated_at: now,
        };
      } else {
        const id = `u_${randomHex(12)}`;
        this.sql.exec(
          `INSERT INTO users (
            id, username, password_hash, google_sub, email, display_name, avatar_url,
            selected_champion, auth_provider, matches_played, wins, high_run, created_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, '', ?, 'local', 0, 0, 0, ?, ?)`,
          id,
          username,
          passwordHash,
          email,
          displayName,
          selectedChampion,
          now,
          now
        );
        finalUser = {
          id,
          username,
          password_hash: passwordHash,
          google_sub: null,
          email,
          display_name: displayName,
          avatar_url: '',
          selected_champion: selectedChampion,
          auth_provider: 'local',
          matches_played: 0,
          wins: 0,
          high_run: 0,
          recent_match_keys: '',
          created_at: now,
          updated_at: now,
        };
      }

      const token = await issueSessionToken(finalUser.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(finalUser),
          sessionToken: token,
          googleClientId,
        },
        200,
        token
      );
    }

    // 3. POST /api/auth/login — verify username/email + PBKDF2 password
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const loginId = String(body.loginId ?? body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const throttleKey = `${ip}:${loginId}`;

      if (!this.checkRateLimit(throttleKey)) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 1 phút.' },
          429
        );
      }

      if (!loginId || !password) {
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Vui lòng nhập tên tài khoản và mật khẩu.' },
          400
        );
      }

      const user = this.getUserByLoginId(loginId);
      if (!user || !user.password_hash) {
        this.recordFailure(throttleKey);
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tài khoản hoặc mật khẩu không chính xác.' },
          401
        );
      }

      const okPass = await verifyPasswordPBKDF2(password, user.password_hash);
      if (!okPass) {
        this.recordFailure(throttleKey);
        return this.authJsonResponse(
          request,
          { ok: false, error: 'Tài khoản hoặc mật khẩu không chính xác.' },
          401
        );
      }

      this.clearFailure(throttleKey);
      const token = await issueSessionToken(user.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(user),
          sessionToken: token,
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
      if (isReservedAdminDisplayName(nextName)) {
        const adminOwnerId = this.getAdminOwnerUserId();
        if (adminOwnerId && adminOwnerId !== user.id) {
          return this.authJsonResponse(
            request,
            { ok: false, error: 'Tên hiển thị Cần Thơ thuộc quản trị viên hệ thống.' },
            409
          );
        }
      }
      const nextChamp =
        body.selectedChampion !== undefined
          ? sanitizeChampion(body.selectedChampion, sanitizeChampion(user.selected_champion))
          : sanitizeChampion(user.selected_champion);
      const now = Date.now();

      this.sql.exec(
        'UPDATE users SET display_name = ?, selected_champion = ?, updated_at = ? WHERE id = ?',
        nextName,
        nextChamp,
        now,
        user.id
      );

      const updated: UserRow = {
        ...user,
        display_name: nextName,
        selected_champion: nextChamp,
        updated_at: now,
      };
      const token = await issueSessionToken(updated.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(updated),
          sessionToken: token,
        },
        200,
        token
      );
    }

    // 5. POST /api/profile/match-result — record match stats (matchesPlayed, wins, highRun)
    if (pathname === '/api/profile/match-result' && request.method === 'POST') {
      const user = await this.resolveAuthenticatedUser(request, secret);
      if (!user || user.auth_provider === 'guest') {
        return this.authJsonResponse(request, { ok: false, error: 'Chưa đăng nhập.' }, 401);
      }

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const matchMode = String(body.matchMode ?? '');
      const matchKey = String(body.matchKey ?? '')
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 64);
      const won = body.won === true;
      const rawRun = Math.max(0, Math.min(150, Math.floor(Number(body.highRun) || 0)));

      const prevKeys = String(user.recent_match_keys || '')
        .split(',')
        .filter(Boolean);
      if ((matchMode !== 'online' && matchMode !== 'ai') || (matchKey && prevKeys.includes(matchKey))) {
        const token = await issueSessionToken(user.id, secret);
        return this.authJsonResponse(request, {
          ok: true,
          skipped: true,
          authenticated: true,
          user: rowToDTO(user),
          sessionToken: token,
        });
      }

      const nextKeys = matchKey ? [...prevKeys.slice(-11), matchKey].join(',') : prevKeys.join(',');
      const nextMatches = (Number(user.matches_played) || 0) + 1;
      const nextWins = (Number(user.wins) || 0) + (won ? 1 : 0);
      const nextHighRun = Math.max(Number(user.high_run) || 0, rawRun);
      const now = Date.now();

      this.sql.exec(
        'UPDATE users SET matches_played = ?, wins = ?, high_run = ?, recent_match_keys = ?, updated_at = ? WHERE id = ?',
        nextMatches,
        nextWins,
        nextHighRun,
        nextKeys,
        now,
        user.id
      );

      const updated: UserRow = {
        ...user,
        matches_played: nextMatches,
        wins: nextWins,
        high_run: nextHighRun,
        recent_match_keys: nextKeys,
        updated_at: now,
      };
      const token = await issueSessionToken(updated.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(updated),
          sessionToken: token,
        },
        200,
        token
      );
    }

    // 6. POST /api/auth/google — verify Google ID token & load/create account
    if (pathname === '/api/auth/google' && request.method === 'POST') {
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
        const nextAvatar = verifiedGoogle.picture || existingGoogleUser.avatar_url || '';
        const nextEmail = verifiedGoogle.email || existingGoogleUser.email || '';
        this.sql.exec(
          `UPDATE users SET email = ?, avatar_url = ?, auth_provider = 'google', updated_at = ? WHERE id = ?`,
          nextEmail,
          nextAvatar,
          now,
          existingGoogleUser.id
        );
        finalUser = {
          ...existingGoogleUser,
          email: nextEmail,
          avatar_url: nextAvatar,
          auth_provider: 'google',
          updated_at: now,
        };
      } else if (currentSessionUser && currentSessionUser.auth_provider === 'guest') {
        const keepCustomName =
          currentSessionUser.display_name && currentSessionUser.display_name !== 'Cơ thủ'
            ? currentSessionUser.display_name
            : verifiedGoogle.name;
        this.sql.exec(
          `UPDATE users
             SET google_sub = ?, email = ?, display_name = ?, avatar_url = ?,
                 auth_provider = 'google', updated_at = ?
           WHERE id = ?`,
          verifiedGoogle.sub,
          verifiedGoogle.email,
          keepCustomName,
          verifiedGoogle.picture,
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
          updated_at: now,
        };
      } else {
        const id = `u_${randomHex(12)}`;
        const seedChamp = sanitizeChampion(body.selectedChampion, 'braum');
        const seedName =
          body.displayName && body.displayName !== 'Cơ thủ'
            ? sanitizeDisplayName(body.displayName, verifiedGoogle.name)
            : verifiedGoogle.name;

        this.sql.exec(
          `INSERT INTO users (
            id, username, password_hash, google_sub, email, display_name, avatar_url,
            selected_champion, auth_provider, matches_played, wins, high_run, created_at, updated_at
          ) VALUES (?, NULL, '', ?, ?, ?, ?, ?, 'google', 0, 0, 0, ?, ?)`,
          id,
          verifiedGoogle.sub,
          verifiedGoogle.email,
          seedName,
          verifiedGoogle.picture,
          seedChamp,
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
          avatar_url: verifiedGoogle.picture,
          selected_champion: seedChamp,
          auth_provider: 'google',
          matches_played: 0,
          wins: 0,
          high_run: 0,
          recent_match_keys: '',
          created_at: now,
          updated_at: now,
        };
      }

      const token = await issueSessionToken(finalUser.id, secret);
      return this.authJsonResponse(
        request,
        {
          ok: true,
          authenticated: true,
          user: rowToDTO(finalUser),
          sessionToken: token,
          googleClientId,
        },
        200,
        token
      );
    }

    // 7. POST /api/auth/logout — clear session cookie back to unauthenticated state
    if (pathname === '/api/auth/logout' && request.method === 'POST') {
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
