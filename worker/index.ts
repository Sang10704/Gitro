import * as table from '../server/table.mjs';
import {
  HALL_CATALOG,
  HALL_MAX_PLAYERS,
  computeHallDirectory,
  createDefaultHallTables,
  getHallDef,
  getHallEffectiveMaxPlayers,
  parseHallTableCode,
  validHallChamp,
  validHallCue,
} from '../server/hallProtocol.mjs';
import { buildSecurityHeaders } from '../server/securityHeaders.mjs';

interface HallTableRecord {
  index: number;
  roomCode: string;
  gameMode: string;
  assistLevel: string;
  targetScore: number;
  chalkEnabled: boolean;
  status: 'empty' | 'solo' | 'waiting' | 'playing';
  players: Array<{ cid?: string; uid?: string; name: string; champion: string; cue?: string; score: number; ready?: boolean; isAdmin?: boolean }>;
  maxPlayers: number;
  spectators: number;
  activePlayerIndex: number;
  balls?: Array<{ id: number; x: number; y: number; z: number; pocketed?: boolean }>;
  matchState?: unknown;
  calloutText?: string;
  calloutUntil?: number;
  matchNum?: number;
  matchStartedAt?: number;
  shotCount?: number;
  lastSettledShotSeq?: number;
  casualSettled?: boolean;
}
const HALL_RECONNECT_GRACE_MS = 12_000;
import { DiscordInviteDispatcher } from '../server/discordInvite.mjs';
import {
  MAX_CONCURRENT_ACCOUNTS_PER_IP,
  MAX_CONCURRENT_SOCKETS_PER_IP,
  RANK_MIN_MATCH_DURATION_MS,
  RANK_MIN_VALID_SHOTS,
  isAllowedHttpOrigin,
  isReservedAdminDisplayName,
} from '../server/rankRules.mjs';
import { DurableObject } from 'cloudflare:workers';
import {
  ProfileAuthStore,
  type ActivityLogEntry,
  type OnlinePresenceSnapshot,
  type OnlineUserPresence,
  type UserPresenceActivity,
  type PublicLiveStatusDTO,
  type UserProfileDTO,
  type WorkerHallAdminPolicy,
} from './profileAuth';

export interface Env {
  ASSETS: Fetcher;
  LOBBY_HUB: DurableObjectNamespace<LobbyHub>;
  GAME_ROOM: DurableObjectNamespace<GameRoom>;
  GOOGLE_CLIENT_ID?: string;
  AUTH_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ALLOW_SAME_IP_RANK?: string;
  DISCORD_WEBHOOK_URL?: string;
  PUBLIC_SITE_URL?: string;
}

export interface PublicRoomListing {
  code: string;
  name: string;
  hostName: string;
  hostChampion: string;
  guestName?: string;
  guestChampion?: string;
  gameMode: string;
  mapId?: string;
  clothId?: string;
  assistLevel: string;
  targetScore: number;
  chalkEnabled?: boolean;
  isPublic: boolean;
  hasPassword: boolean;
  status: 'waiting' | 'playing';
  players: number;
  maxPlayers: number;
  spectators?: number;
  isRanked?: boolean;
  teamSize?: 1 | 2;
  memberUids?: string[];
  createdAt: number;
  updatedAt: number;
}

interface RoomSeatRecord {
  id: string;
  userId?: string;
  ipHash?: string;
  isAdmin?: boolean;
  name: string;
  champion: string;
  cue?: string;
  ready: boolean;
  left?: boolean;
  rankPoints?: number;
  teamIndex?: 0 | 1;
  afkWarnings?: number;
}

interface RoomStateRecord {
  maxPlayers: number;
  admissions?: Record<string,number>;
  invitedUids?: Record<string, number>;
  kickedUntil?: Record<string, number>;
  verifyFailures?: Record<string, { count: number; resetAt: number }>;
  seatDisconnects?: Record<string, number>;
  liveMatch?: {
    config?: unknown;
    balls?: unknown;
    match?: { highRun?: number; shotCount?: number; players?: Array<{ highRun?: number }> } | null;
    shotCount?: number;
    shotsBySeat?: Record<string, number>;
    matchStartedAt?: number;
    shotClockSec?: number;
  } | null;
  seats?: RoomSeatRecord[];
  spectators?: Array<{id:string;publicId:string;name:string;champion:string;cue?:string;showCue?:boolean;isAdmin?:boolean;userId?:string}>;
  nextSpecSeq?: number;
  isRanked?: boolean;
  teamSize?: 1 | 2;
  rankSettled?: boolean;
  casualSettled?: boolean;
  matchNum?: number;
  code: string;
  name: string;
  hostName: string;
  hostChampion: string;
  hostCue?: string;
  hostUserId?: string;
  hostIsAdmin?: boolean;
  hostRankPoints?: number;
  guestName: string;
  guestChampion: string;
  hostClientId: string;
  guestClientId: string;
  hostDisconnectedAt: number | null;
  guestDisconnectedAt: number | null;
  gameMode: string;
  mapId?: string;
  clothId?: string;
  assistLevel: string;
  targetScore: number;
  chalkEnabled?: boolean;
  isPublic: boolean;
  password: string;
  status: 'waiting' | 'playing';
  players: number;
  createdAt: number;
  updatedAt: number;
  lastActivityAt?: number;
  lastHostAliveAt?: number;
}

interface WsMeta {
  roomCode: string;
  role: 'host' | 'guest' | 'spectator';
  clientId: string;
}

interface LobbyWsMeta {
  key: string;
  cid: string;
  uid: string;
  ipHash?: string;
  subnetTag?: string;
  authenticated: boolean;
  isAdmin: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  inMatch: boolean;
  connectedAt?: number;
  activity?: UserPresenceActivity | null;
}

const VALID_ACTIVITY_KINDS = new Set([
  'menu', 'practice', 'ai', 'room_wait', 'room_play', 'ranked', 'spectate', 'hall_walk', 'hall_play',
]);

function sanitizePresenceActivity(raw: unknown): UserPresenceActivity | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const kind = String(obj.kind ?? '').trim();
  if (!VALID_ACTIVITY_KINDS.has(kind)) return null;
  const out: UserPresenceActivity = {
    kind: kind as UserPresenceActivity['kind'],
    since: Number.isFinite(Number(obj.since)) ? Math.floor(Number(obj.since)) : Date.now(),
  };
  const detail = sanitizeStr(obj.detail, 64, '');
  if (detail) out.detail = detail;
  const lastAction = sanitizeStr(obj.lastAction, 64, '');
  if (lastAction) out.lastAction = lastAction;
  const roomCode = sanitizeStr(obj.roomCode, 10, '').toUpperCase();
  if (roomCode) out.roomCode = roomCode;
  const hallId = sanitizeStr(obj.hallId, 20, '').toLowerCase();
  if (hallId) out.hallId = hallId;
  const gameMode = sanitizeStr(obj.gameMode, 16, '').toLowerCase();
  if (gameMode) out.gameMode = gameMode;
  if (obj.tableIndex !== undefined && obj.tableIndex !== null && obj.tableIndex !== '' && Number.isInteger(Number(obj.tableIndex))) {
    out.tableIndex = Math.max(0, Math.min(9, Math.trunc(Number(obj.tableIndex))));
  }
  return out;
}

const MAJOR_PERSIST_ACTIVITY_KINDS = new Set([
  'ai', 'practice', 'room_play', 'ranked', 'hall_play', 'spectate',
]);
const ACTIVITY_LOG_LIMIT = 100;
const ACTIVITY_PERSIST_THROTTLE_MS = 30_000;
const ACTIVITY_LOG_DEDUPE_MS = 5_000;

function activitySignature(act: UserPresenceActivity | null | undefined): string {
  if (!act) return '';
  return [
    act.kind || '',
    act.detail || '',
    act.lastAction || '',
    act.roomCode || '',
    act.hallId || '',
    act.tableIndex === undefined ? '' : String(act.tableIndex),
    act.gameMode || '',
  ].join('|');
}

interface WorldChatEntry {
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
  invite?: {
    code: string;
    roomName: string;
    gameMode: string;
    players: number;
    maxPlayers: number;
    hasPassword: boolean;
    isDuo?: boolean;
  };
}

interface RankQueueMember {
  showCue?: boolean;
  cue?: string;
  idleSinceMs?: number;
  ws: WebSocket;
  uid: string;
  cid: string;
  ipHash?: string;
  displayName: string;
  champion: string;
  rankPoints: number;
  joinedAt: number;
}

interface RankQueueUnit {
  partyCode?: string;
  members: RankQueueMember[];
  joinedAt: number;
}

interface RankParty {
  code: string;
  members: RankQueueMember[];
  createdAt: number;
}

interface RankTeamMemberLike {
  uid?: string;
  ipHash?: string;
}

function canOpposeInRank<M extends RankTeamMemberLike>(
  teamA: M[],
  teamB: M[],
  allowSameIp = false
): boolean {
  const uidsA = new Set(teamA.map((m) => m.uid).filter(Boolean));
  for (const m of teamB) {
    if (m.uid && uidsA.has(m.uid)) return false;
  }
  if (allowSameIp) return true;
  const netsA = new Set(
    teamA.map((m) => String(m.ipHash || '')).filter((t) => Boolean(t && t !== 'loopback'))
  );
  if (netsA.size === 0) return true;
  for (const m of teamB) {
    const t = String(m.ipHash || '');
    if (t && t !== 'loopback' && netsA.has(t)) return false;
  }
  return true;
}

function pickTeamsFor2v2<M extends RankTeamMemberLike>(
  units: Array<{ members: M[] }>,
  allowSameIp = false
): { used: number[]; teamA: M[]; teamB: M[] } | null {
  const duos: number[] = [];
  const solos: number[] = [];
  for (let i = 0; i < units.length; i++) {
    if (units[i].members.length === 2) duos.push(i);
    else if (units[i].members.length === 1) solos.push(i);
  }
  for (let a = 0; a < duos.length; a++) {
    for (let b = a + 1; b < duos.length; b++) {
      const tA = [...units[duos[a]].members];
      const tB = [...units[duos[b]].members];
      if (canOpposeInRank(tA, tB, allowSameIp)) {
        return { used: [duos[a], duos[b]], teamA: tA, teamB: tB };
      }
    }
  }
  for (const d of duos) {
    const tA = [...units[d].members];
    for (let s1 = 0; s1 < solos.length; s1++) {
      for (let s2 = s1 + 1; s2 < solos.length; s2++) {
        const tB = [units[solos[s1]].members[0], units[solos[s2]].members[0]];
        if (tB[0].uid !== tB[1].uid && canOpposeInRank(tA, tB, allowSameIp)) {
          return { used: [d, solos[s1], solos[s2]], teamA: tA, teamB: tB };
        }
      }
    }
  }
  if (solos.length >= 4) {
    for (let i = 0; i < solos.length; i++) {
      for (let j = i + 1; j < solos.length; j++) {
        const tA = [units[solos[i]].members[0], units[solos[j]].members[0]];
        if (tA[0].uid === tA[1].uid) continue;
        const rem = solos.filter((_, idx) => idx !== i && idx !== j);
        for (let k = 0; k < rem.length; k++) {
          for (let l = k + 1; l < rem.length; l++) {
            const tB = [units[rem[k]].members[0], units[rem[l]].members[0]];
            if (tB[0].uid !== tB[1].uid && canOpposeInRank(tA, tB, allowSameIp)) {
              return { used: [solos[i], solos[j], rem[k], rem[l]], teamA: tA, teamB: tB };
            }
          }
        }
      }
    }
  }
  return null;
}

const PRESENCE_COALESCE_MS = 3_000;
const WORLD_CHAT_HISTORY_LIMIT = 60;
const WORLD_CHAT_COOLDOWN_MS = 1_500;
const WORLD_INVITE_COOLDOWN_MS = 12_000;
const WORLD_MEGAPHONE_COOLDOWN_MS = 5 * 60_000;

const ROOM_IDLE_TTL_MS = 60_000;
const HOST_SOLO_WAITING_GRACE_MS = 15_000;
const HOST_WAITING_GRACE_MS = 35_000;
const HOST_PLAYING_GRACE_MS = 25_000;
const GUEST_WAITING_GRACE_MS = 15_000;
const GUEST_PLAYING_GRACE_MS = 25_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 12_000;
const HOST_WAITING_LIVENESS_TTL_MS = 3 * 60_000;
const WAITING_ROOM_MAX_IDLE_MS = 8 * 60_000;
const HOST_PLAYING_LIVENESS_TTL_MS = 7 * 60_000;
const PLAYING_ROOM_MAX_IDLE_MS = 15 * 60_000;
const LOBBY_WAITING_ZOMBIE_TTL_MS = 5 * 60_000;
const LOBBY_PLAYING_ZOMBIE_TTL_MS = 12 * 60_000;
const LOBBY_ZOMBIE_TTL_MS = LOBBY_PLAYING_ZOMBIE_TTL_MS;
const SQL_FLUSH_INTERVAL_MS = 300_000;
const MAX_WS_PAYLOAD_BYTES = 65_536;
const WS_RATE_LIMIT_PER_SEC = 90;
const VERIFY_MAX_FAILURES = 5;
const VERIFY_LOCKOUT_MS = 30_000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id, Authorization',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

interface EdgeVerifiedResult {
  user: UserProfileDTO | null;
  net: {
    netTag: string;
    subnetTag: string;
    banned: boolean;
    banReason: string;
  };
}

async function verifyCallerSessionAtEdge(
  env: Env,
  request: Request,
  wsTicket = ''
): Promise<EdgeVerifiedResult> {
  const cookie = request.headers.get('Cookie') || '';
  const auth = request.headers.get('Authorization') || '';
  const cfIp = request.headers.get('CF-Connecting-IP') || '';
  try {
    const lobbyStub = env.LOBBY_HUB.get(env.LOBBY_HUB.idFromName('global-lobby'));
    const verifyUrl = wsTicket
      ? `https://lobby.internal/internal/verify-session?wsTicket=${encodeURIComponent(wsTicket)}`
      : 'https://lobby.internal/internal/verify-session';
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (auth) headers.set('Authorization', auth);
    if (cfIp) headers.set('CF-Connecting-IP', cfIp);
    const res = await lobbyStub.fetch(new Request(verifyUrl, { method: 'GET', headers }));
    if (!res.ok) {
      return { user: null, net: { netTag: '', subnetTag: '', banned: false, banReason: '' } };
    }
    const data = (await res.json()) as {
      user?: UserProfileDTO | null;
      net?: { netTag?: string; subnetTag?: string; banned?: boolean; banReason?: string };
    };
    return {
      user: data.user || null,
      net: {
        netTag: String(data.net?.netTag || ''),
        subnetTag: String(data.net?.subnetTag || ''),
        banned: Boolean(data.net?.banned),
        banReason: String(data.net?.banReason || ''),
      },
    };
  } catch {
    return { user: null, net: { netTag: '', subnetTag: '', banned: false, banReason: '' } };
  }
}

function buildSanitizedForwardRequest(
  request: Request,
  verified: UserProfileDTO | null,
  verifiedNet = ''
): Request {
  const headers = new Headers();
  for (const [k, v] of request.headers.entries()) {
    const lower = k.toLowerCase();
    if (lower.startsWith('x-verified-') || lower.startsWith('x-internal-')) continue;
    headers.set(k, v);
  }
  if (verifiedNet) {
    headers.set('X-Verified-Net', verifiedNet);
  }
  if (verified) {
    headers.set('X-Verified-Uid', verified.id);
    headers.set('X-Verified-Name', encodeURIComponent(verified.displayName));
    headers.set('X-Verified-Champ', verified.selectedChampion);
    headers.set('X-Verified-Rp', String(verified.rankPoints));
    headers.set('X-Verified-Admin', verified.isAdmin ? '1' : '0');
    headers.set('X-Verified-Role', verified.role || 'player');
    headers.set('X-Verified-Verified', verified.isVerified ? '1' : '0');
  }
  return new Request(request, { headers });
}

function resolveDoLocationHint(request: Request): DurableObjectLocationHint {
  const continent = (request as Request & { cf?: { continent?: string } }).cf?.continent || '';
  switch (continent) {
    case 'AS':
      return 'apac';
    case 'OC':
      return 'oc';
    case 'EU':
      return 'weur';
    case 'NA':
      return 'wnam';
    case 'SA':
      return 'sam';
    case 'AF':
      return 'afr';
    default:
      return 'apac';
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function sanitizeStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = String(val ?? '').replace(/[\r\n\t<>]/g, '').trim();
  return (s || fallback).slice(0, maxLen);
}

function sanitizeCode(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

function validMode(raw: unknown, fallback = 'pool8'): string {
  const s = String(raw ?? '');
  return ['pool8', 'pool9', 'carom3c', 'libre'].includes(s) ? s : fallback;
}

function validAssist(raw: unknown, fallback = 'short'): string {
  const s = String(raw ?? '');
  return ['full', 'short', 'realistic'].includes(s) ? s : fallback;
}

async function handleFetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Never expose internal DO endpoints to public internet traffic
    if (pathname.startsWith('/internal/')) {
      return new Response('Forbidden', { status: 403 });
    }

    if (
      request.method === 'OPTIONS' &&
      pathname.startsWith('/api/') &&
      !pathname.startsWith('/api/auth/') &&
      !pathname.startsWith('/api/profile') &&
      !pathname.startsWith('/api/users/') &&
      !pathname.startsWith('/api/friends') &&
      !pathname.startsWith('/api/mail') &&
      !pathname.startsWith('/api/giftcode') &&
      !pathname.startsWith('/api/leaderboard') &&
      !pathname.startsWith('/api/shop/') &&
      !pathname.startsWith('/api/admin/')
    ) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // 1. Live Lobby WebSocket stream, Auth/Profile/Admin SQLite Store & Public Room Directory -> single global LobbyHub
      if (
        pathname === '/ws/lobby' ||
        pathname === '/api/health' ||
        pathname.startsWith('/api/auth/') ||
        pathname === '/api/profile' ||
        pathname.startsWith('/api/profile/') ||
        pathname.startsWith('/api/users/') ||
        pathname === '/api/friends' ||
        pathname.startsWith('/api/friends/') ||
        pathname === '/api/mail' ||
        pathname.startsWith('/api/mail/') ||
        pathname === '/api/giftcode' ||
        pathname.startsWith('/api/giftcode/') ||
        pathname === '/api/leaderboard' ||
        pathname.startsWith('/api/shop/') ||
        pathname.startsWith('/api/admin/') ||
        pathname === '/api/world-chat' ||
        pathname === '/api/halls' ||
        (pathname === '/api/rooms' && request.method === 'GET')
      ) {
        const lobbyStub = env.LOBBY_HUB.get(env.LOBBY_HUB.idFromName('global-lobby'));
        return await lobbyStub.fetch(request);
      }

      // 1b. Persistent 3D Social Hall WebSocket (`/ws/hall?hall=hongvan|lamdien|moccang&cid=...`)
      if (pathname === '/ws/hall') {
        const originHdr = request.headers.get('Origin') || '';
        if (originHdr && !isAllowedHttpOrigin(originHdr, url.origin, env.ALLOWED_ORIGINS || '')) {
          return new Response('Forbidden', { status: 403 });
        }
        const hallDef = getHallDef(url.searchParams.get('hall'));
        if (!hallDef) return new Response('Invalid hall', { status: 400 });
        const wsTicket = sanitizeStr(url.searchParams.get('wsTicket'), 512, '');
        const caller = await verifyCallerSessionAtEdge(env, request, wsTicket);
        if (caller.net.banned && !caller.user?.isAdmin) {
          return new Response('IP blocked', { status: 403 });
        }
        const hallStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`HALL_${hallDef.id.toUpperCase()}`), {
          locationHint: resolveDoLocationHint(request),
        });
        return await hallStub.fetch(
          buildSanitizedForwardRequest(request, caller.user, caller.net.netTag)
        );
      }

      // 2. Casual Room creation -> allocate code at edge and route straight to dedicated GameRoom DO (NEVER trust client isRanked/preSeats/hostRankPoints)
      if (pathname === '/api/rooms' && request.method === 'POST') {
        const originHdr = request.headers.get('Origin') || '';
        if (originHdr && !isAllowedHttpOrigin(originHdr, url.origin, env.ALLOWED_ORIGINS || '')) {
          return jsonResponse({ error: 'Origin không được phép.' }, 403);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const code = sanitizeCode(body.code) || randomRoomCode();
        const locationHint = resolveDoLocationHint(request);
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), { locationHint });
        const reqClientId = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        const caller = await verifyCallerSessionAtEdge(env, request);
        if (caller.net.banned && !caller.user?.isAdmin) {
          return jsonResponse(
            {
              error: caller.net.banReason
                ? `Mạng IP của bạn đã bị chặn: ${caller.net.banReason}`
                : 'Mạng IP của bạn đã bị quản trị viên chặn.',
            },
            403
          );
        }
        const verified = caller.user;
        const rawHostName = verified
          ? verified.displayName
          : sanitizeStr(body.hostName, 22, 'Chủ bàn');
        const safeHostName =
          !verified?.isAdmin && isReservedAdminDisplayName(rawHostName) ? 'Chủ bàn' : rawHostName;
        const reqCloth = table.validCloth(body.hostCloth ?? body.clothId ?? verified?.selectedCloth);
        const verifiedCloth = verified
          ? (Array.isArray(verified.unlockedCloths) && verified.unlockedCloths.includes(reqCloth as never)
              ? reqCloth
              : table.validCloth(verified.selectedCloth))
          : 'navy';
        const safePayload = {
          ...body,
          code,
          isRanked: false,
          teamSize: 1,
          preSeats: undefined,
          hostName: safeHostName,
          hostUserId: verified ? verified.id : '',
          hostIsAdmin: Boolean(verified?.isAdmin),
          hostRankPoints: verified ? verified.rankPoints : undefined,
          clothId: verifiedCloth,
        };
        return await roomStub.fetch(
          new Request(`https://room.internal/api/rooms/${code}/public-upsert`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(reqClientId ? { 'X-Client-Id': reqClientId } : {}),
            },
            body: JSON.stringify(safePayload),
          })
        );
      }

      // 3. Per-room REST actions -> route straight to dedicated GameRoom DO (strip forged internal headers)
      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
      if (roomMatch) {
        const originHdr = request.headers.get('Origin') || '';
        if (
          originHdr &&
          request.method !== 'GET' &&
          !isAllowedHttpOrigin(originHdr, url.origin, env.ALLOWED_ORIGINS || '')
        ) {
          return jsonResponse({ error: 'Origin không được phép.' }, 403);
        }
        const code = sanitizeCode(roomMatch[1]);
        if (!code) return jsonResponse({ error: 'Invalid room code' }, 400);
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), {
          locationHint: resolveDoLocationHint(request),
        });
        let verifiedUser: UserProfileDTO | null = null;
        if (roomMatch[2] === 'verify' && request.headers.get('X-Invite-Claim') === '1') {
          const caller = await verifyCallerSessionAtEdge(env, request);
          verifiedUser = caller.user;
        }
        return await roomStub.fetch(buildSanitizedForwardRequest(request, verifiedUser));
      }

      // 4. Per-room high-frequency WebSocket relay -> verify caller session before forwarding upgrade to GameRoom DO
      if (pathname === '/ws') {
        const originHdr = request.headers.get('Origin') || '';
        if (originHdr && !isAllowedHttpOrigin(originHdr, url.origin, env.ALLOWED_ORIGINS || '')) {
          return new Response('Forbidden', { status: 403 });
        }
        const code = sanitizeCode(url.searchParams.get('room'));
        if (!code) return new Response('Missing room', { status: 400 });
        const wsTicket = sanitizeStr(url.searchParams.get('wsTicket'), 512, '');
        const caller = await verifyCallerSessionAtEdge(env, request, wsTicket);
        if (caller.net.banned && !caller.user?.isAdmin) {
          return new Response('IP blocked', { status: 403 });
        }
        const roomStub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code), {
          locationHint: resolveDoLocationHint(request),
        });
        return await roomStub.fetch(
          buildSanitizedForwardRequest(request, caller.user, caller.net.netTag)
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return jsonResponse({ ok: false, error: msg }, 500);
    }

    return env.ASSETS.fetch(request);
}

function withSecurityHeaders(request: Request, response: Response): Response {
  // WebSocket upgrades carry a 101 response with an immutable webSocket handle.
  if (response.status === 101 || (response as Response & { webSocket?: unknown }).webSocket) {
    return response;
  }
  const requestUrl = new URL(request.url);
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = requestUrl.protocol === 'https:' || forwardedProto === 'https';
  const securityHeaders = buildSecurityHeaders({ host: requestUrl.host, isHttps });

  let headers: Headers | null = null;
  for (const [name, value] of Object.entries(securityHeaders)) {
    if (response.headers.has(name)) continue;
    if (!headers) headers = new Headers(response.headers);
    headers.set(name, value);
  }
  if (!headers) return response;

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const response = await handleFetch(request, env);
    return withSecurityHeaders(request, response);
  },
} satisfies ExportedHandler<Env>;

/**
 * Global Public Room Directory + Instant Lobby Push Stream (`/ws/lobby`).
 * Does NOT relay any in-match 25-30Hz traffic; reads are O(1) from hydrated RAM cache.
 */
export class LobbyHub extends DurableObject<Env> {
  private roomsCache = new Map<string, PublicRoomListing>();
  private profileStore!: ProfileAuthStore;
  private lastBroadcastPresence = { online: -1, inMatch: -1 };
  private lastPresencePushAt = 0;
  private presenceTimerPending = false;
  private worldChatHistory: WorldChatEntry[] = [];
  private oldestWorldSeq: number | null = null;
  private chatRateByKey = new Map<string, number>();
  private inviteRateByKey = new Map<string, number>();
  private friendInviteRateByKey = new Map<string, number>();
  private megaphoneRateByKey = new Map<string, number>();
  private worldMsgSeq = 0;
  private rankQueues: {
    '1v1': RankQueueUnit[];
    '2v2': RankQueueUnit[];
  } = { '1v1': [], '2v2': [] };
  private rankParties = new Map<string, RankParty>();
  private lobbyRateWindows = new WeakMap<WebSocket, { count: number; windowStart: number }>();
  private recentActivityLogs: ActivityLogEntry[] = [];
  private lastActivityPersistAt = new Map<string, number>();
  private lastLoggedActivitySig = new Map<string, { sig: string; at: number }>();
  private discordInvites = new DiscordInviteDispatcher();
  private hallStats: Record<string, { players: number; activeTables: number }> = {
    hongvan: { players: 0, activeTables: 0 },
    lamdien: { players: 0, activeTables: 0 },
    moccang: { players: 0, activeTables: 0 },
  };
  private hallUnlocked = { lamdien: false, moccang: false };

  private getHallSummaries() {
    const policy = this.profileStore.getHallAdminPolicy();
    const res = computeHallDirectory(this.hallStats, this.hallUnlocked, policy);
    this.hallUnlocked = res.unlocked;
    return res.summaries;
  }

  private async getHallAdminDetails() {
    const policy = this.profileStore.getHallAdminPolicy();
    const summaries = this.getHallSummaries();
    const details = await Promise.all(
      summaries.map(async (sum) => {
        const cfg = policy.halls?.[sum.id] ?? { mode: 'auto' as const, maxPlayers: null, notice: '' };
        let tables: HallTableRecord[] = createDefaultHallTables(sum.id) as HallTableRecord[];
        let visitors: Array<Record<string, unknown>> = [];
        try {
          const hallStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(`HALL_${sum.id.toUpperCase()}`));
          const res = await hallStub.fetch(`https://hall.internal/internal/hall-admin-detail?hall=${sum.id}`);
          if (res.ok) {
            const data = (await res.json()) as {
              tables?: HallTableRecord[];
              visitors?: Array<Record<string, unknown>>;
            };
            if (Array.isArray(data.tables)) tables = data.tables;
            if (Array.isArray(data.visitors)) visitors = data.visitors;
          }
        } catch {
          // fallback to empty live snapshot
        }
        return {
          ...sum,
          players: visitors.length,
          activeTables: tables.filter((t) => t.status !== 'empty').length,
          policy: {
            mode: cfg.mode || 'auto',
            maxPlayers: cfg.maxPlayers || 0,
            notice: cfg.notice || '',
          },
          tables,
          visitors,
        };
      })
    );
    return details;
  }

  private async syncHallPolicyToAllDOs(policy: WorkerHallAdminPolicy) {
    const summaries = this.getHallSummaries();
    await Promise.all(
      HALL_CATALOG.map(async (def) => {
        const sum = summaries.find((s) => s.id === def.id);
        const cfg = policy.halls?.[def.id];
        const hallStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(`HALL_${def.id.toUpperCase()}`));
        try {
          await hallStub.fetch('https://hall.internal/internal/hall-policy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              hallId: def.id,
              mode: cfg?.mode ?? 'auto',
              maxPlayers: getHallEffectiveMaxPlayers(policy, def.id),
              notice: cfg?.notice ?? '',
              unlocked: sum ? sum.unlocked : def.id === 'hongvan',
            }),
          });
        } catch {
          // ignore
        }
      })
    );
    this.broadcastHallsSnapshot();
  }

  private async dispatchHallAdminAction(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const action = String(body.action || '').trim();
    const hallId = String(body.hallId || '').trim();
    if (action === 'broadcast_notice' && hallId === 'all') {
      const results = await Promise.all(
        HALL_CATALOG.map(async (def) => {
          const hallStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(`HALL_${def.id.toUpperCase()}`));
          const res = await hallStub.fetch('https://hall.internal/internal/hall-admin-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, hallId: def.id }),
          });
          return (await res.json().catch(() => ({ ok: false, delivered: 0 }))) as { ok?: boolean; delivered?: number };
        })
      );
      const delivered = results.reduce((sum, r) => sum + (Number(r.delivered) || 0), 0);
      return { ok: true, delivered, detail: `Broadcast to all halls (${delivered} online)` };
    }
    const def = getHallDef(hallId);
    if (!def) return { ok: false, error: 'Không tìm thấy sảnh.' };
    const hallStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(`HALL_${def.id.toUpperCase()}`));
    const res = await hallStub.fetch('https://hall.internal/internal/hall-admin-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, hallId: def.id }),
    });
    const out = (await res.json().catch(() => ({ ok: false, error: 'Lỗi thực thi hành động sảnh.' }))) as Record<string, unknown>;
    if (out.ok && (action === 'reset_table' || action === 'kick_visitor')) {
      this.broadcastHallsSnapshot();
    }
    return out;
  }

  private broadcastHallsSnapshot() {
    const payload = JSON.stringify({
      __sys: 'halls_snapshot',
      halls: this.getHallSummaries(),
    });
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws.readyState !== 1) continue;
      try {
        ws.send(payload);
      } catch {
        // ignore
      }
    }
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"__sys":"ping"}', '{"__sys":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      this.profileStore = new ProfileAuthStore(this.ctx.storage.sql);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS lobby_listings (
          code TEXT PRIMARY KEY,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      const rows = this.ctx.storage.sql
        .exec<{ code: string; payload: string; updated_at: number }>('SELECT code, payload, updated_at FROM lobby_listings')
        .toArray();
      const now = Date.now();
      for (const r of rows) {
        if (now - r.updated_at > LOBBY_ZOMBIE_TTL_MS) {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', r.code);
          continue;
        }
        try {
          const parsed = JSON.parse(r.payload) as PublicRoomListing;
          if (parsed && parsed.code) {
            this.roomsCache.set(parsed.code, parsed);
          }
        } catch {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', r.code);
        }
      }

      // Permanent SQLite archive for World Chat ONLY (excludes ephemeral room invites & table chat)
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS world_chat_messages (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL DEFAULT 'chat',
          sender TEXT NOT NULL,
          sender_uid TEXT NOT NULL DEFAULT '',
          text TEXT NOT NULL,
          rank_points INTEGER NOT NULL DEFAULT 0,
          is_admin INTEGER NOT NULL DEFAULT 0,
          ts INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_world_chat_ts ON world_chat_messages(ts);
      `);
      const wcCols = new Set(
        this.ctx.storage.sql
          .exec<{ name: string }>('PRAGMA table_info(world_chat_messages)')
          .toArray()
          .map((c) => c.name)
      );
      if (!wcCols.has('sender_uid')) {
        this.ctx.storage.sql.exec("ALTER TABLE world_chat_messages ADD COLUMN sender_uid TEXT NOT NULL DEFAULT ''");
      }
      const worldRows = this.ctx.storage.sql
        .exec<{
          seq: number;
          id: string;
          kind: string;
          sender: string;
          sender_uid: string;
          text: string;
          rank_points: number;
          is_admin: number;
          ts: number;
        }>(
          `SELECT seq, id, kind, sender, COALESCE(sender_uid, '') AS sender_uid, text, rank_points, is_admin, ts
           FROM world_chat_messages
           ORDER BY seq DESC
           LIMIT ?`,
          WORLD_CHAT_HISTORY_LIMIT
        )
        .toArray();
      worldRows.reverse();
      this.worldChatHistory = worldRows.map((row) => ({
        seq: row.seq,
        id: row.id,
        kind: row.kind === 'megaphone' ? 'megaphone' : 'chat',
        sender: row.sender,
        ...(row.sender_uid ? { senderUid: row.sender_uid } : {}),
        text: row.text,
        ts: row.ts,
        ...(row.kind === 'megaphone' ? { rankPoints: row.rank_points } : {}),
        ...(row.is_admin ? { isAdmin: true } : {}),
      }));
      const minSeqRow = this.ctx.storage.sql
        .exec<{ seq: number }>('SELECT seq FROM world_chat_messages ORDER BY seq ASC LIMIT 1')
        .toArray()[0];
      this.oldestWorldSeq = minSeqRow && Number.isFinite(minSeqRow.seq) ? minSeqRow.seq : null;
    });
  }

  private persistWorldChatEntry(entry: WorldChatEntry) {
    if (entry.kind !== 'chat' && entry.kind !== 'megaphone') return;
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO world_chat_messages (id, kind, sender, sender_uid, text, rank_points, is_admin, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.kind,
      entry.sender,
      entry.senderUid || '',
      entry.text,
      entry.rankPoints ?? 0,
      entry.isAdmin ? 1 : 0,
      entry.ts
    );
    const seqRow = this.ctx.storage.sql
      .exec<{ seq: number }>('SELECT seq FROM world_chat_messages WHERE id = ?', entry.id)
      .toArray()[0];
    if (seqRow && Number.isFinite(seqRow.seq)) {
      entry.seq = seqRow.seq;
      if (this.oldestWorldSeq === null || seqRow.seq < this.oldestWorldSeq) {
        this.oldestWorldSeq = seqRow.seq;
      }
    }
  }

  private hasOlderWorldChat(): boolean {
    if (this.oldestWorldSeq === null) return false;
    for (const item of this.worldChatHistory) {
      if (typeof item.seq === 'number') {
        return item.seq > this.oldestWorldSeq;
      }
    }
    return false;
  }

  private queryWorldChatPage(beforeSeq: number | null, limit = 40): { messages: WorldChatEntry[]; hasMore: boolean } {
    const safeLimit = Math.max(1, Math.min(60, Math.trunc(limit) || 40));
    const rows =
      beforeSeq !== null && Number.isFinite(beforeSeq) && beforeSeq > 0
        ? this.ctx.storage.sql
            .exec<{
              seq: number;
              id: string;
              kind: string;
              sender: string;
              sender_uid: string;
              text: string;
              rank_points: number;
              is_admin: number;
              ts: number;
            }>(
              `SELECT seq, id, kind, sender, COALESCE(sender_uid, '') AS sender_uid, text, rank_points, is_admin, ts
               FROM world_chat_messages
               WHERE seq < ?
               ORDER BY seq DESC
               LIMIT ?`,
              beforeSeq,
              safeLimit + 1
            )
            .toArray()
        : this.ctx.storage.sql
            .exec<{
              seq: number;
              id: string;
              kind: string;
              sender: string;
              sender_uid: string;
              text: string;
              rank_points: number;
              is_admin: number;
              ts: number;
            }>(
              `SELECT seq, id, kind, sender, COALESCE(sender_uid, '') AS sender_uid, text, rank_points, is_admin, ts
               FROM world_chat_messages
               ORDER BY seq DESC
               LIMIT ?`,
              safeLimit + 1
            )
            .toArray();
    const hasMore = rows.length > safeLimit;
    const sliced = hasMore ? rows.slice(0, safeLimit) : rows;
    sliced.reverse();
    return {
      messages: sliced.map((row) => ({
        seq: row.seq,
        id: row.id,
        kind: row.kind === 'megaphone' ? 'megaphone' : 'chat',
        sender: row.sender,
        ...(row.sender_uid ? { senderUid: row.sender_uid } : {}),
        text: row.text,
        ts: row.ts,
        ...(row.kind === 'megaphone' ? { rankPoints: row.rank_points } : {}),
        ...(row.is_admin ? { isAdmin: true } : {}),
      })),
      hasMore,
    };
  }

  private getRoomZombieTtlMs(r: PublicRoomListing): number {
    return r.status === 'playing' ? LOBBY_PLAYING_ZOMBIE_TTL_MS : LOBBY_WAITING_ZOMBIE_TTL_MS;
  }

  private pruneExpiredRooms(broadcast = true): number {
    const now = Date.now();
    let removed = 0;
    for (const [code, room] of this.roomsCache.entries()) {
      const ttl = this.getRoomZombieTtlMs(room);
      if (!room.isPublic || now - (room.updatedAt || room.createdAt || 0) > ttl) {
        this.roomsCache.delete(code);
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
        if (broadcast) {
          this.broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: now });
        }
        removed += 1;
      }
    }
    return removed;
  }

  private getSortedPublicRooms(modeFilter = ''): PublicRoomListing[] {
    this.pruneExpiredRooms(true);
    const list: PublicRoomListing[] = [];
    for (const r of this.roomsCache.values()) {
      if (!r.isPublic) continue;
      if (parseHallTableCode(r.code)) continue;
      if (modeFilter && modeFilter !== 'all' && r.gameMode !== modeFilter) continue;
      list.push(r);
    }
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
    return list;
  }

  private samePublicRoomFields(a: PublicRoomListing | undefined, b: PublicRoomListing): boolean {
    if (!a) return false;
    return (
      a.name === b.name &&
      a.hostName === b.hostName &&
      a.hostChampion === b.hostChampion &&
      (a.guestName ?? '') === (b.guestName ?? '') &&
      (a.guestChampion ?? '') === (b.guestChampion ?? '') &&
      a.gameMode === b.gameMode &&
      (a.mapId ?? 'club') === (b.mapId ?? 'club') &&
      (a.clothId ?? 'navy') === (b.clothId ?? 'navy') &&
      a.assistLevel === b.assistLevel &&
      a.targetScore === b.targetScore &&
      (a.chalkEnabled !== false) === (b.chalkEnabled !== false) &&
      a.isPublic === b.isPublic &&
      a.hasPassword === b.hasPassword &&
      a.status === b.status &&
      a.players === b.players &&
      a.maxPlayers === b.maxPlayers &&
      (a.spectators ?? 0) === (b.spectators ?? 0)
    );
  }

  private broadcastLobbyEvent(payload: unknown, excludeWs?: WebSocket) {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws === excludeWs || ws.readyState !== 1) continue;
      try {
        ws.send(text);
      } catch {
        // ignore closed watcher
      }
    }
  }

  private pushWorldEntryToMenuClients(entry: WorldChatEntry, senderWs: WebSocket, opts?: { megaphone?: boolean }) {
    if (entry.kind === 'chat' || entry.kind === 'megaphone') {
      this.persistWorldChatEntry(entry);
    }
    this.worldChatHistory.push(entry);
    if (this.worldChatHistory.length > WORLD_CHAT_HISTORY_LIMIT) {
      this.worldChatHistory.splice(0, this.worldChatHistory.length - WORLD_CHAT_HISTORY_LIMIT);
    }
    const isMega = Boolean(opts?.megaphone);
    const otherFrame = JSON.stringify({
      __sys: 'world_chat',
      message: entry,
      ...(isMega ? { megaphone: true } : {}),
    });
    const selfFrame = JSON.stringify({
      __sys: 'world_chat',
      message: entry,
      self: true,
      ...(isMega ? { megaphone: true } : {}),
    });
    for (const peer of this.ctx.getWebSockets('lobby')) {
      if (peer.readyState !== 1) continue;
      if (peer === senderWs) {
        try {
          peer.send(selfFrame);
        } catch {
          // ignore
        }
        continue;
      }
      const meta = (peer.deserializeAttachment() as LobbyWsMeta | null) || null;
      // Never disturb players currently inside an active gameplay table!
      if (meta?.inMatch) continue;
      try {
        peer.send(otherFrame);
      } catch {
        // ignore closed watcher
      }
    }
  }

  private pruneRateMaps(now: number) {
    if (this.chatRateByKey.size > 256) {
      for (const [k, ts] of this.chatRateByKey) {
        if (now - ts > 30_000) this.chatRateByKey.delete(k);
      }
    }
    if (this.inviteRateByKey.size > 256) {
      for (const [k, ts] of this.inviteRateByKey) {
        if (now - ts > 60_000) this.inviteRateByKey.delete(k);
      }
    }
    if (this.megaphoneRateByKey.size > 256) {
      for (const [k, ts] of this.megaphoneRateByKey) {
        if (now - ts > WORLD_MEGAPHONE_COOLDOWN_MS) this.megaphoneRateByKey.delete(k);
      }
    }
  }

  private computePresenceStats(excludeWs?: WebSocket): { online: number; inMatch: number } {
    const onlineKeys = new Set<string>();
    const matchKeys = new Set<string>();
    let anonIdx = 0;
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws === excludeWs || ws.readyState !== 1) continue;
      const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      const key = meta?.uid || meta?.cid || meta?.key || `anon_${++anonIdx}`;
      onlineKeys.add(key);
      if (meta?.inMatch) {
        matchKeys.add(key);
      }
    }
    return { online: onlineKeys.size, inMatch: matchKeys.size };
  }

  private flushPresenceBroadcast(stats: { online: number; inMatch: number }, excludeWs?: WebSocket) {
    if (
      stats.online === this.lastBroadcastPresence.online &&
      stats.inMatch === this.lastBroadcastPresence.inMatch
    ) {
      return;
    }
    const now = Date.now();
    this.lastBroadcastPresence = { online: stats.online, inMatch: stats.inMatch };
    this.lastPresencePushAt = now;
    this.broadcastLobbyEvent(
      {
        __sys: 'presence',
        online: stats.online,
        inMatch: stats.inMatch,
        serverTime: now,
      },
      excludeWs
    );
  }

  private schedulePresenceBroadcast(excludeWs?: WebSocket) {
    const stats = this.computePresenceStats(excludeWs);
    if (
      stats.online === this.lastBroadcastPresence.online &&
      stats.inMatch === this.lastBroadcastPresence.inMatch
    ) {
      return;
    }
    const elapsed = Date.now() - this.lastPresencePushAt;
    if (elapsed >= PRESENCE_COALESCE_MS) {
      this.flushPresenceBroadcast(stats, excludeWs);
      return;
    }
    if (this.presenceTimerPending) return;
    this.presenceTimerPending = true;
    const waitMs = Math.max(120, PRESENCE_COALESCE_MS - elapsed);
    this.ctx.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          this.presenceTimerPending = false;
          this.flushPresenceBroadcast(this.computePresenceStats());
          resolve();
        }, waitMs);
      })
    );
  }

  private async ensureZombieSweepAlarm() {
    if (this.roomsCache.size === 0) return;
    const existing = await this.ctx.storage.getAlarm();
    if (!existing || existing < Date.now() + 1_000) {
      await this.ctx.storage.setAlarm(Date.now() + 180_000);
    }
  }

  async alarm() {
    this.pruneExpiredRooms(true);
    await this.ensureZombieSweepAlarm();
  }

  private removeRoomFromCache(code: string) {
    const clean = sanitizeCode(code);
    if (!clean) return false;
    const existed = this.roomsCache.delete(clean);
    this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', clean);
    if (existed) {
      this.broadcastLobbyEvent({ __sys: 'lobby_remove', code: clean, serverTime: Date.now() });
    }
    return existed;
  }

  private async forceCloseRoom(codeRaw: string, reason = 'Quản trị viên đã đóng bàn này.') {
    const code = sanitizeCode(codeRaw);
    if (!code) return { ok: false, code: '' };
    try {
      const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code));
      await stub.fetch(`https://room.internal/internal/admin-close?code=${encodeURIComponent(code)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, reason }),
      });
    } catch {
      // ensure cache is still cleaned even if DO failed
    }
    this.removeRoomFromCache(code);
    return { ok: true, code };
  }

  private async sweepStaleRooms(): Promise<{ checked: number; removed: number; remaining: number }> {
    let removed = this.pruneExpiredRooms(true);
    const codes = [...this.roomsCache.keys()];
    const results = await Promise.allSettled(
      codes.map(async (code) => {
        const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code));
        const res = await stub.fetch(
          `https://room.internal/internal/health-check?code=${encodeURIComponent(code)}`,
          { method: 'POST' }
        );
        if (!res.ok) return { code, alive: false };
        const data = (await res.json().catch(() => ({ alive: false }))) as { alive?: boolean };
        return { code, alive: Boolean(data.alive) };
      })
    );
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      const code = codes[i];
      const alive = r.status === 'fulfilled' && r.value.alive;
      if (!alive && this.removeRoomFromCache(code)) {
        removed += 1;
      }
    }
    return {
      checked: codes.length,
      removed,
      remaining: this.roomsCache.size,
    };
  }

  private buildOnlinePresenceSnapshot(): OnlinePresenceSnapshot {
    const byUid = new Map<string, OnlineUserPresence>();
    const anonKeys = new Set<string>();
    const allKeys = new Set<string>();
    const matchKeys = new Set<string>();
    let anonIdx = 0;

    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws.readyState !== 1) continue;
      const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      const uid = meta?.uid || '';
      const key = uid || meta?.cid || meta?.key || `anon_${++anonIdx}`;
      allKeys.add(key);
      if (meta?.inMatch) matchKeys.add(key);

      if (uid) {
        const cur = byUid.get(uid);
        const connAt = typeof meta?.connectedAt === 'number' ? meta.connectedAt : null;
        const act = meta?.activity ?? null;
        if (cur) {
          cur.tabs += 1;
          if (meta?.inMatch) cur.inMatch = true;
          if (connAt !== null && (cur.connectedAt === null || connAt < cur.connectedAt)) {
            cur.connectedAt = connAt;
          }
          if (act && (!cur.activity || (cur.activity.kind === 'menu' && act.kind !== 'menu'))) {
            cur.activity = act;
          }
        } else {
          byUid.set(uid, {
            inMatch: Boolean(meta?.inMatch),
            tabs: 1,
            connectedAt: connAt,
            activity: act,
          });
        }
      } else {
        anonKeys.add(key);
      }
    }

    return {
      byUid,
      anonymousOnline: anonKeys.size,
      totalOnline: allKeys.size,
      totalInMatch: matchKeys.size,
    };
  }

  private disconnectMatchingSockets(predicate: (meta: LobbyWsMeta) => boolean, reason: string) {
    let closedAny = false;
    const notice = JSON.stringify({ __sys: 'account_revoked', reason });
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws.readyState !== 1) continue;
      const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      if (!meta || !predicate(meta)) continue;
      closedAny = true;
      this.leaveRankParty(ws, meta.uid || undefined);
      this.removeFromRankQueues(ws, meta.uid || undefined, false);
      try {
        ws.send(notice);
        ws.close(4003, 'account_revoked');
      } catch {
        // ignore
      }
    }
    if (closedAny) {
      this.schedulePresenceBroadcast();
    }
  }

  private disconnectUserSockets(userId: string, reason: string) {
    if (!userId) return;
    this.disconnectMatchingSockets((meta) => meta.uid === userId, reason);
  }

  private disconnectNetworkSockets(netTag: string, reason: string) {
    if (!netTag || netTag === 'loopback') return;
    this.disconnectMatchingSockets(
      (meta) => meta.ipHash === netTag || meta.subnetTag === netTag,
      reason
    );
  }

  private resolveUserLiveStatus(uid: string): PublicLiveStatusDTO {
    if (!uid) return { state: 'offline' };
    let online = false;
    let inMatch = false;
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws.readyState !== 1) continue;
      const m = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      if (m && m.authenticated && m.uid === uid) {
        online = true;
        if (m.inMatch) inMatch = true;
      }
    }
    if (!online) return { state: 'offline' };
    for (const r of this.roomsCache.values()) {
      if (!r.memberUids?.includes(uid)) continue;
      if (r.isPublic && !r.hasPassword && !r.isRanked) {
        return {
          state: r.status === 'playing' || inMatch ? 'in_match' : 'in_room',
          room: {
            code: r.code,
            name: r.name,
            gameMode: r.gameMode,
            players: r.players,
            maxPlayers: r.maxPlayers,
            status: r.status,
          },
        };
      }
      return {
        state: r.status === 'playing' || inMatch ? 'in_match' : 'in_room',
        privateRoom: true,
      };
    }
    return inMatch ? { state: 'in_match', privateRoom: true } : { state: 'lobby' };
  }

  private pushToUserLobbySockets(
    targetUid: string,
    payload: Record<string, unknown>,
    skipInMatch = false
  ): number {
    if (!targetUid) return 0;
    let sent = 0;
    const raw = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets('lobby')) {
      if (ws.readyState !== 1) continue;
      const m = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      if (!m || !m.authenticated || m.uid !== targetUid) continue;
      if (skipInMatch && m.inMatch) continue;
      try {
        ws.send(raw);
        sent += 1;
      } catch {
        // ignore
      }
    }
    return sent;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (this.profileStore.isAuthOrProfileRoute(url.pathname)) {
      return await this.profileStore.handleRequest(request, {
        authSecret: this.env.AUTH_SECRET,
        googleClientId: this.env.GOOGLE_CLIENT_ID,
        allowedOrigins: this.env.ALLOWED_ORIGINS,
        turnstileSiteKey: this.env.TURNSTILE_SITE_KEY,
        turnstileSecretKey: this.env.TURNSTILE_SECRET_KEY,
        getOnlineSnapshot: () => this.buildOnlinePresenceSnapshot(),
        getActivityLogs: () => this.recentActivityLogs,
        getActiveRooms: () => this.getSortedPublicRooms(),
        resolveUserLiveStatus: (uid) => this.resolveUserLiveStatus(uid),
        onFriendEvent: (ev) => {
          this.pushToUserLobbySockets(ev.targetUid, {
            __sys: 'friend_event',
            kind: ev.kind,
            fromUid: ev.fromUid,
            fromName: ev.fromName,
            pendingCount: ev.targetPendingCount,
          });
        },
        disconnectUserSockets: (userId, reason) => this.disconnectUserSockets(userId, reason),
        disconnectNetworkSockets: (netTag, reason) => this.disconnectNetworkSockets(netTag, reason),
        forceCloseRoom: (code, reason) => this.forceCloseRoom(code, reason),
        sweepStaleRooms: () => this.sweepStaleRooms(),
        onShopCatalogUpdated: (shopCatalog) =>
          this.broadcastLobbyEvent({ __sys: 'shop_catalog', shopCatalog }),
        getHallAdminDetails: () => this.getHallAdminDetails(),
        onHallPolicyUpdated: (policy) => this.syncHallPolicyToAllDOs(policy),
        onHallAdminAction: (body) => this.dispatchHallAdminAction(body),
        discordWebhookUrl: this.env.DISCORD_WEBHOOK_URL,
      });
    }

    if (url.pathname === '/internal/verify-session') {
      const user = await this.profileStore.resolveWsAuthUser(request, this.env.AUTH_SECRET);
      const clientIp = request.headers.get('CF-Connecting-IP') || '';
      const net = await this.profileStore.inspectNetwork(clientIp, this.env.AUTH_SECRET);
      if (user?.id && clientIp) {
        await this.profileStore.touchUserNetwork(user.id, clientIp, this.env.AUTH_SECRET);
      }
      return jsonResponse({ ok: true, user, net });
    }

    if (url.pathname === '/internal/upsert' && request.method === 'POST') {
      const room = (await request.json()) as PublicRoomListing;
      const now = Date.now();
      room.updatedAt = now;
      if (!room.isPublic) {
        if (this.roomsCache.delete(room.code)) {
          this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', room.code);
          this.broadcastLobbyEvent({ __sys: 'lobby_remove', code: room.code, serverTime: now });
        }
        return jsonResponse({ ok: true });
      }
      const prev = this.roomsCache.get(room.code);
      const changed = !this.samePublicRoomFields(prev, room);
      this.roomsCache.set(room.code, room);
      if (changed) {
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO lobby_listings (code, payload, updated_at) VALUES (?, ?, ?)',
          room.code,
          JSON.stringify(room),
          now
        );
        this.broadcastLobbyEvent({ __sys: 'lobby_upsert', room, serverTime: now });
      } else {
        this.ctx.storage.sql.exec(
          'UPDATE lobby_listings SET updated_at = ? WHERE code = ?',
          now,
          room.code
        );
      }
      await this.ensureZombieSweepAlarm();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/hall-stats' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        hallId?: string;
        players?: number;
        activeTables?: number;
        joinedVisitor?: { key?: string; name?: string };
      };
      const def = getHallDef(body.hallId);
      if (def) {
        const players = Math.max(0, Math.min(24, Math.floor(Number(body.players) || 0)));
        const activeTables = Math.max(0, Math.min(4, Math.floor(Number(body.activeTables) || 0)));
        this.hallStats[def.id] = { players, activeTables };
        this.broadcastHallsSnapshot();
        if (players <= 0) {
          this.discordInvites.clearHall(def.id);
        } else if (body.joinedVisitor?.key) {
          const webhookUrl = this.env.DISCORD_WEBHOOK_URL || '';
          if (webhookUrl && this.profileStore.isDiscordWebhookEnabled()) {
            const maxPlayers = getHallEffectiveMaxPlayers(this.profileStore.getHallAdminPolicy(), def.id);
            this.ctx.waitUntil(
              this.discordInvites
                .dispatchHallJoin({
                  webhookUrl,
                  enabled: true,
                  hallId: def.id,
                  hallName: def.name,
                  visitorKey: String(body.joinedVisitor.key),
                  visitorName: String(body.joinedVisitor.name || 'Cơ thủ'),
                  players,
                  maxPlayers,
                  activeTables,
                })
                .then(() => {}, () => {})
            );
          }
        }
      }
      return jsonResponse({ ok: true, halls: this.getHallSummaries() });
    }

    if (url.pathname === '/internal/hall-policy' && request.method === 'GET') {
      const def = getHallDef(url.searchParams.get('hall'));
      const policy = this.profileStore.getHallAdminPolicy();
      const summaries = this.getHallSummaries();
      if (def) {
        const cfg = policy.halls?.[def.id];
        const sum = summaries.find((s) => s.id === def.id);
        return jsonResponse({
          ok: true,
          hallId: def.id,
          mode: cfg?.mode ?? 'auto',
          maxPlayers: getHallEffectiveMaxPlayers(policy, def.id),
          notice: cfg?.notice ?? '',
          unlocked: sum ? sum.unlocked : def.id === 'hongvan',
        });
      }
      return jsonResponse({ ok: true, policy, halls: summaries });
    }

    if (url.pathname === '/internal/remove' && request.method === 'POST') {
      const { code } = (await request.json().catch(() => ({ code: '' }))) as { code: string };
      if (code && this.roomsCache.delete(code)) {
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
        this.broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: Date.now() });
      } else if (code) {
        this.ctx.storage.sql.exec('DELETE FROM lobby_listings WHERE code = ?', code);
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/rank-settle' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        matchKey?: string;
        gameMode?: string;
        earlyAborted?: boolean;
        outcomes?: Array<{ userId: string; seat: number; won: boolean; forfeit?: boolean; highRun?: number; ipHash?: string }>;
      };
      const settled = this.profileStore.settleRankedMatch({
        matchKey: String(body.matchKey || ''),
        gameMode: typeof body.gameMode === 'string' ? body.gameMode : 'pool8',
        earlyAborted: Boolean(body.earlyAborted),
        outcomes: Array.isArray(body.outcomes) ? body.outcomes : [],
      });
      return jsonResponse(settled);
    }

    if (url.pathname === '/internal/casual-settle' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        matchKey?: string;
        gameMode?: string;
        durationMs?: number;
        shotCount?: number;
        outcomes?: Array<{ userId: string; seat: number; won: boolean; forfeit?: boolean; highRun?: number }>;
      };
      const settled = this.profileStore.settleCasualMatch({
        matchKey: String(body.matchKey || ''),
        gameMode: typeof body.gameMode === 'string' ? body.gameMode : 'pool8',
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : undefined,
        shotCount: typeof body.shotCount === 'number' ? body.shotCount : undefined,
        outcomes: Array.isArray(body.outcomes) ? body.outcomes : [],
      });
      return jsonResponse(settled);
    }

    if (url.pathname === '/ws/lobby') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const originHdr = request.headers.get('Origin') || '';
      if (originHdr && !isAllowedHttpOrigin(originHdr, url.origin, this.env.ALLOWED_ORIGINS || '')) {
        return new Response('Forbidden', { status: 403 });
      }
      const cid = sanitizeStr(url.searchParams.get('cid'), 48, '');
      const authUser = await this.profileStore.resolveWsAuthUser(request, this.env.AUTH_SECRET);
      const uid = authUser ? authUser.id : '';
      const clientIp = request.headers.get('CF-Connecting-IP') || '';
      const net = await this.profileStore.inspectNetwork(clientIp, this.env.AUTH_SECRET);
      const inMatch = url.searchParams.get('inMatch') === '1';
      const key = uid || cid || `s_${randomRoomCode()}_${Date.now().toString(36)}`;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      if ((net.banned && !authUser?.isAdmin) || (uid && this.profileStore.isUserBanned(uid))) {
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'account_revoked',
              reason: net.banned
                ? net.banReason
                  ? `Mạng IP của bạn đã bị chặn: ${net.banReason}`
                  : 'Mạng IP của bạn đã bị quản trị viên chặn.'
                : 'Tài khoản của bạn đã bị quản trị viên khóa.',
            })
          );
          server.close(4003, 'account_banned');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      const replacedSockets = new Set<WebSocket>();
      if (cid) {
        for (const w of this.ctx.getWebSockets('lobby')) {
          const m = (w.deserializeAttachment() as LobbyWsMeta | null) || null;
          if (m && m.cid === cid) {
            replacedSockets.add(w);
            try {
              w.close(1000, 'replaced');
            } catch {
              // ignore
            }
          }
        }
      }

      if (!net.isLoopback) {
        let sameNetSockets = 0;
        const sameNetUids = new Set<string>();
        for (const w of this.ctx.getWebSockets('lobby')) {
          if (replacedSockets.has(w) || w.readyState !== 1) continue;
          const m = (w.deserializeAttachment() as LobbyWsMeta | null) || null;
          if (!m || m.ipHash !== net.netTag) continue;
          sameNetSockets += 1;
          if (m.uid) sameNetUids.add(m.uid);
        }
        if (sameNetSockets >= MAX_CONCURRENT_SOCKETS_PER_IP) {
          this.ctx.acceptWebSocket(server);
          try {
            server.send(
              JSON.stringify({
                __sys: 'world_notice',
                error: 'Quá nhiều tab/kết nối đồng thời từ mạng Wi-Fi này.',
              })
            );
            server.close(4008, 'too_many_connections');
          } catch {
            // ignore
          }
          return new Response(null, { status: 101, webSocket: client });
        }
        if (uid && !authUser?.isAdmin && !sameNetUids.has(uid) && sameNetUids.size >= MAX_CONCURRENT_ACCOUNTS_PER_IP) {
          this.ctx.acceptWebSocket(server);
          try {
            server.send(
              JSON.stringify({
                __sys: 'world_notice',
                error: `Mỗi mạng IP chỉ được trực tuyến tối đa ${MAX_CONCURRENT_ACCOUNTS_PER_IP} tài khoản cùng lúc.`,
              })
            );
            server.close(4008, 'too_many_accounts');
          } catch {
            // ignore
          }
          return new Response(null, { status: 101, webSocket: client });
        }
      }

      if (uid && clientIp) {
        await this.profileStore.touchUserNetwork(uid, clientIp, this.env.AUTH_SECRET);
      }

      this.ctx.acceptWebSocket(server, ['lobby']);
      server.serializeAttachment({
        key,
        cid,
        uid,
        ipHash: net.netTag,
        subnetTag: net.subnetTag,
        authenticated: Boolean(authUser),
        isAdmin: Boolean(authUser?.isAdmin),
        isCoAdmin: Boolean(authUser?.isCoAdmin),
        isVerified: Boolean(authUser?.isVerified),
        inMatch,
        connectedAt: Date.now(),
        activity: { kind: inMatch ? 'room_play' : 'menu', since: Date.now() },
      } satisfies LobbyWsMeta);
      const stats = this.computePresenceStats();
      const pendingFriendCount = uid ? this.profileStore.getIncomingFriendCount(uid) : 0;
      try {
        server.send(
          JSON.stringify({
            __sys: 'lobby_snapshot',
            rooms: this.getSortedPublicRooms(),
            halls: this.getHallSummaries(),
            worldChat: inMatch ? [] : this.worldChatHistory,
            hasMoreWorldChat: inMatch ? false : this.hasOlderWorldChat(),
            pendingFriendCount,
            online: stats.online,
            inMatch: stats.inMatch,
            serverTime: Date.now(),
          })
        );
      } catch {
        // ignore
      }
      this.schedulePresenceBroadcast();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/api/health') {
      const stats = this.computePresenceStats();
      return jsonResponse({
        ok: true,
        arch: 'sharded-do-v5',
        rooms: this.roomsCache.size,
        lobbyWatchers: this.ctx.getWebSockets('lobby').filter((w) => w.readyState === 1).length,
        online: stats.online,
        inMatch: stats.inMatch,
      });
    }

    if (url.pathname === '/api/world-chat' && request.method === 'GET') {
      const beforeRaw = url.searchParams.get('before');
      const beforeSeq = beforeRaw !== null && /^\d+$/.test(beforeRaw) ? Number(beforeRaw) : null;
      const limit = Number(url.searchParams.get('limit') || 40);
      const page = this.queryWorldChatPage(beforeSeq, limit);
      return jsonResponse({
        ok: true,
        messages: page.messages,
        hasMore: page.hasMore,
      });
    }

    if (url.pathname === '/api/halls' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        halls: this.getHallSummaries(),
        serverTime: Date.now(),
      });
    }

    if (url.pathname === '/api/rooms' && request.method === 'GET') {
      const modeFilter = url.searchParams.get('mode') || '';
      const stats = this.computePresenceStats();
      return jsonResponse({
        rooms: this.getSortedPublicRooms(modeFilter),
        halls: this.getHallSummaries(),
        online: stats.online,
        inMatch: stats.inMatch,
        serverTime: Date.now(),
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const byteLen = typeof message === 'string' ? message.length : message.byteLength;
    if (byteLen > 1024) return;
    const now = Date.now();
    let wsRate = this.lobbyRateWindows.get(ws);
    if (!wsRate || now - wsRate.windowStart >= 1000) {
      wsRate = { count: 1, windowStart: now };
      this.lobbyRateWindows.set(ws, wsRate);
    } else {
      wsRate.count += 1;
      if (wsRate.count > 28) return;
    }

    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (text === '{"__sys":"ping"}') {
      try {
        ws.send('{"__sys":"pong"}');
      } catch {
        // ignore
      }
      return;
    }
    if (!text.startsWith('{"__sys":')) return;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (parsed.__sys === 'presence_state') {
        const prev = (ws.deserializeAttachment() as LobbyWsMeta | null) || {
          key: `s_${randomRoomCode()}`,
          cid: '',
          uid: '',
          authenticated: false,
          isAdmin: false,
          inMatch: false,
        };
        const nextUid = prev.authenticated ? prev.uid : '';
        const nextInMatch =
          typeof parsed.inMatch === 'boolean' ? parsed.inMatch : prev.inMatch;
        const nextActivity =
          parsed.activity !== undefined
            ? sanitizePresenceActivity(parsed.activity)
            : prev.activity ?? null;
        const nextKey = nextUid || prev.cid || prev.key;
        const leavingMatch = prev.inMatch && !nextInMatch;
        if (
          (nextUid && this.profileStore.isUserBanned(nextUid)) ||
          (!prev.isAdmin &&
            prev.ipHash &&
            prev.ipHash !== 'loopback' &&
            this.profileStore.isNetworkBannedTags(prev.ipHash, prev.subnetTag || '').banned)
        ) {
          try {
            ws.send(
              JSON.stringify({
                __sys: 'account_revoked',
                reason: 'Tài khoản hoặc mạng IP của bạn đã bị quản trị viên khóa.',
              })
            );
            ws.close(4003, 'account_banned');
          } catch {
            // ignore
          }
          return;
        }
        const prevSig = activitySignature(prev.activity);
        const nextSig = activitySignature(nextActivity);
        const activityChanged = nextSig !== prevSig;
        if (nextKey !== prev.key || nextInMatch !== prev.inMatch || activityChanged) {
          ws.serializeAttachment({
            key: nextKey,
            cid: prev.cid,
            uid: nextUid,
            ipHash: prev.ipHash,
            subnetTag: prev.subnetTag,
            authenticated: prev.authenticated,
            isAdmin: prev.isAdmin,
            isCoAdmin: prev.isCoAdmin,
            isVerified: prev.isVerified,
            inMatch: nextInMatch,
            connectedAt: prev.connectedAt || Date.now(),
            activity: nextActivity,
          } satisfies LobbyWsMeta);
          if (activityChanged && nextUid && nextActivity) {
            const now = Date.now();
            const lastLog = this.lastLoggedActivitySig.get(nextUid);
            if (!lastLog || lastLog.sig !== nextSig || now - lastLog.at >= ACTIVITY_LOG_DEDUPE_MS) {
              this.lastLoggedActivitySig.set(nextUid, { sig: nextSig, at: now });
              const brief = this.profileStore.getUserBrief(nextUid);
              this.recentActivityLogs.unshift({
                uid: nextUid,
                displayName: brief?.displayName || 'Cơ thủ',
                username: brief?.username || '',
                kind: nextActivity.kind,
                detail: nextActivity.detail || '',
                lastAction: nextActivity.lastAction || '',
                roomCode: nextActivity.roomCode || '',
                hallId: nextActivity.hallId || '',
                ...(nextActivity.tableIndex !== undefined ? { tableIndex: nextActivity.tableIndex } : {}),
                gameMode: nextActivity.gameMode || '',
                at: now,
              });
              if (this.recentActivityLogs.length > ACTIVITY_LOG_LIMIT) {
                this.recentActivityLogs.length = ACTIVITY_LOG_LIMIT;
              }
            }
            if (
              MAJOR_PERSIST_ACTIVITY_KINDS.has(nextActivity.kind) &&
              now - (this.lastActivityPersistAt.get(nextUid) || 0) >= ACTIVITY_PERSIST_THROTTLE_MS
            ) {
              this.lastActivityPersistAt.set(nextUid, now);
              this.profileStore.persistLastActivity(nextUid, nextActivity);
            }
          }
          if (nextKey !== prev.key || nextInMatch !== prev.inMatch) {
            this.schedulePresenceBroadcast();
          }
        }
        if (leavingMatch && this.worldChatHistory.length > 0) {
          try {
            ws.send(
              JSON.stringify({
                __sys: 'world_chat_history',
                messages: this.worldChatHistory,
                hasMoreWorldChat: this.hasOlderWorldChat(),
              })
            );
          } catch {
            // ignore
          }
        }
        return;
      }

      if (parsed.__sys === 'world_chat_send') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        if (meta?.inMatch) return;
        const rateKey = meta?.uid || meta?.cid || meta?.key || 'anon';
        const now = Date.now();
        this.pruneRateMaps(now);
        const lastAt = this.chatRateByKey.get(rateKey) || 0;
        if (now - lastAt < WORLD_CHAT_COOLDOWN_MS) {
          try {
            ws.send(JSON.stringify({ __sys: 'world_notice', error: 'Bạn nhắn hơi nhanh, chờ 1–2 giây rồi gửi tiếp.' }));
          } catch {
            // ignore
          }
          return;
        }
        const textClean = sanitizeStr(parsed.text, 140, '');
        if (!textClean) return;
        const summary = meta?.authenticated && meta.uid ? this.profileStore.getUserSummaryForQueue(meta.uid) : null;
        const rawSender = summary?.displayName || sanitizeStr(parsed.sender, 22, 'Cơ thủ');
        const isAdmin = Boolean(summary?.isAdmin);
        const isCoAdmin = Boolean(!isAdmin && summary?.isCoAdmin);
        const isVerified = Boolean(summary?.isVerified);
        const sender = !isAdmin && isReservedAdminDisplayName(rawSender) ? 'Cơ thủ' : rawSender;
        this.chatRateByKey.set(rateKey, now);
        const entry: WorldChatEntry = {
          id: `wc_${now.toString(36)}_${(++this.worldMsgSeq).toString(36)}`,
          kind: 'chat',
          sender,
          ...(summary?.id ? { senderUid: summary.id } : {}),
          text: textClean,
          ts: now,
          ...(isAdmin ? { isAdmin: true } : {}),
          ...(isCoAdmin ? { isCoAdmin: true } : {}),
          ...(isVerified ? { isVerified: true } : {}),
        };
        this.pushWorldEntryToMenuClients(entry, ws);
        return;
      }

      if (parsed.__sys === 'world_megaphone_send') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        if (meta?.inMatch) return;
        const rateKey = meta?.uid || meta?.cid || meta?.key || 'anon';
        const now = Date.now();
        this.pruneRateMaps(now);
        const lastAt = this.megaphoneRateByKey.get(rateKey) || 0;
        const remainMs = WORLD_MEGAPHONE_COOLDOWN_MS - (now - lastAt);
        if (remainMs > 0) {
          const totalSec = Math.max(1, Math.ceil(remainMs / 1000));
          const m = Math.floor(totalSec / 60);
          const s = totalSec % 60;
          const waitLabel = m > 0 ? `${m} phút ${String(s).padStart(2, '0')} giây` : `${s} giây`;
          this.sendJsonSafe(ws, {
            __sys: 'world_notice',
            error: `Loa lớn đang hồi: chờ ${waitLabel} (mỗi 5 phút dùng 1 lần).`,
            megaphoneRetryAt: lastAt + WORLD_MEGAPHONE_COOLDOWN_MS,
          });
          return;
        }
        const textClean = sanitizeStr(parsed.text, 110, '');
        if (!textClean) return;
        const summary = meta?.authenticated && meta.uid ? this.profileStore.getUserSummaryForQueue(meta.uid) : null;
        const rawSender = summary?.displayName || sanitizeStr(parsed.sender, 22, 'Cơ thủ');
        const isAdmin = Boolean(summary?.isAdmin);
        const isCoAdmin = Boolean(!isAdmin && summary?.isCoAdmin);
        const isVerified = Boolean(summary?.isVerified);
        const sender = !isAdmin && isReservedAdminDisplayName(rawSender) ? 'Cơ thủ' : rawSender;
        const rankPoints = summary ? summary.rankPoints : 0;
        this.megaphoneRateByKey.set(rateKey, now);
        const entry: WorldChatEntry = {
          id: `wm_${now.toString(36)}_${(++this.worldMsgSeq).toString(36)}`,
          kind: 'megaphone',
          sender,
          ...(summary?.id ? { senderUid: summary.id } : {}),
          text: textClean,
          ts: now,
          rankPoints,
          ...(isAdmin ? { isAdmin: true } : {}),
          ...(isCoAdmin ? { isCoAdmin: true } : {}),
          ...(isVerified ? { isVerified: true } : {}),
        };
        this.pushWorldEntryToMenuClients(entry, ws, { megaphone: true });
        return;
      }

      if (parsed.__sys === 'rank_party_create') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const uid = meta?.authenticated ? meta.uid : '';
        const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
        if (!uid || !cid) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để tạo tổ đội.' });
          return;
        }
        const summary = this.profileStore.getUserSummaryForQueue(uid);
        if (!summary) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
          return;
        }
        const existing = this.findRankPartyBySocketOrUid(ws, uid);
        if (existing) {
          const self = existing.members.find((m) => m.uid === uid);
          if (self) {
            self.ws = ws;
            self.cid = cid;
            self.displayName = summary.displayName;
            self.champion = summary.selectedChampion;
            self.rankPoints = summary.rankPoints;
          }
          this.broadcastRankPartyState(existing);
          return;
        }
        this.removeFromRankQueues(ws, uid);
        let code = `D${randomRoomCode().slice(0, 5)}`;
        while (this.rankParties.has(code)) {
          code = `D${randomRoomCode().slice(0, 5)}`;
        }
        const party: RankParty = {
          code,
          members: [
            {
              ws,
              uid: summary.id,
              cid,
              ipHash: meta?.ipHash || '',
              displayName: summary.displayName,
              champion: summary.selectedChampion,
              cue: summary.selectedCue,
              showCue: true,
              rankPoints: summary.rankPoints,
              joinedAt: Date.now(),
            },
          ],
          createdAt: Date.now(),
        };
        this.rankParties.set(code, party);
        this.broadcastRankPartyState(party);
        return;
      }

      if (parsed.__sys === 'rank_party_join') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const uid = meta?.authenticated ? meta.uid : '';
        const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
        const code = sanitizeCode(parsed.code);
        if (!uid || !cid) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để vào tổ đội.' });
          return;
        }
        if (!code) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Mã tổ đội không hợp lệ.' });
          return;
        }
        const summary = this.profileStore.getUserSummaryForQueue(uid);
        if (!summary) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
          return;
        }
        const party = this.rankParties.get(code);
        if (!party) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Không tìm thấy tổ đội hoặc mã đã hết hạn.' });
          return;
        }
        party.members = party.members.filter((m) => m.ws.readyState === 1);
        if (party.members.length === 0) {
          this.rankParties.delete(code);
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Tổ đội đã giải tán.' });
          return;
        }
        const alreadyIn = party.members.find((m) => m.uid === uid);
        if (alreadyIn) {
          alreadyIn.ws = ws;
          alreadyIn.cid = cid;
          alreadyIn.displayName = summary.displayName;
          alreadyIn.champion = summary.selectedChampion;
          alreadyIn.rankPoints = summary.rankPoints;
          this.broadcastRankPartyState(party);
          return;
        }
        if (party.members.length >= 2) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Tổ đội đã đủ 2 người.' });
          return;
        }
        this.removePartyFromRankQueues(party.code);
        this.leaveRankParty(ws, uid);
        this.removeFromRankQueues(ws, uid);
        party.members.push({
          ws,
          uid: summary.id,
          cid,
          ipHash: meta?.ipHash || '',
          displayName: summary.displayName,
          champion: summary.selectedChampion,
          cue: summary.selectedCue,
          showCue: true,
          rankPoints: summary.rankPoints,
          joinedAt: Date.now(),
        });
        this.broadcastRankPartyState(party);
        return;
      }

      if (parsed.__sys === 'rank_party_leave') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        this.leaveRankParty(ws, meta?.uid);
        this.sendJsonSafe(ws, { __sys: 'rank_party_state', party: null });
        return;
      }

      if (parsed.__sys === 'rank_party_kick') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const uid = meta?.authenticated ? meta.uid : '';
        const targetUid = sanitizeStr(parsed.targetUid, 48, '');
        if (!uid) return;
        const party = this.findRankPartyBySocketOrUid(ws, uid);
        if (!party || party.members[0]?.uid !== uid || !targetUid || targetUid === uid) return;
        const idx = party.members.findIndex((m) => m.uid === targetUid);
        if (idx <= 0) return;
        this.removePartyFromRankQueues(party.code);
        const [kicked] = party.members.splice(idx, 1);
        this.sendJsonSafe(kicked.ws, { __sys: 'rank_party_state', party: null });
        this.sendJsonSafe(kicked.ws, { __sys: 'rank_notice', error: 'Trưởng nhóm đã mời bạn rời tổ đội.' });
        this.broadcastRankPartyState(party);
        return;
      }

      if (parsed.__sys === 'rank_party_cue' || parsed.__sys === 'rank_party_emote') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const party = this.findRankPartyBySocketOrUid(ws, meta?.uid);
        if (!party) return;
        const slot = party.members.findIndex((m) => m.ws === ws || (meta?.uid && m.uid === meta.uid));
        if (parsed.__sys === 'rank_party_cue') {
          const member = party.members[slot];
          if (!member || member.ws !== ws || typeof parsed.visible !== 'boolean') return;
          if (member.showCue === parsed.visible) return;
          member.showCue = parsed.visible;
          this.broadcastRankPartyState(party);
          return;
        }
        const emote = sanitizeStr(parsed.emote, 24, '');
        if (slot < 0 || !emote) return;
        const idleSinceMs = party.members[slot].idleSinceMs = Date.now() + 5000;
        for (const m of party.members) {
          this.sendJsonSafe(m.ws, { __sys: 'rank_party_emote', slot, emote, idleSinceMs });
        }
        return;
      }

      if (parsed.__sys === 'rank_party_voice') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const party = this.findRankPartyBySocketOrUid(ws, meta?.uid);
        if (!party) return;
        const fromSlot = party.members.findIndex((m) => m.ws === ws || (meta?.uid && m.uid === meta.uid));
        if (fromSlot < 0) return;
        const kind = sanitizeStr(parsed.kind, 12, '');
        if (!['hello', 'bye', 'offer', 'answer', 'ice'].includes(kind)) return;
        const out: Record<string, unknown> = { __sys: 'rank_party_voice', fromSlot, kind };
        if (kind === 'hello') {
          out.active = Boolean(parsed.active);
        } else if (kind === 'offer' || kind === 'answer') {
          const sdp = parsed.sdp as { type?: unknown; sdp?: unknown } | undefined;
          if (!sdp || sdp.type !== kind || typeof sdp.sdp !== 'string' || sdp.sdp.length === 0 || sdp.sdp.length > 24_000) return;
          out.sdp = { type: kind, sdp: sdp.sdp };
        } else if (kind === 'ice') {
          const cand = parsed.candidate as { candidate?: unknown; sdpMid?: unknown; sdpMLineIndex?: unknown } | undefined;
          if (!cand || typeof cand.candidate !== 'string' || cand.candidate.length > 2048) return;
          out.candidate = {
            candidate: cand.candidate,
            sdpMid: typeof cand.sdpMid === 'string' ? cand.sdpMid.slice(0, 32) : null,
            sdpMLineIndex: typeof cand.sdpMLineIndex === 'number' ? cand.sdpMLineIndex : null,
          };
        }
        for (let idx = 0; idx < party.members.length; idx++) {
          if (idx === fromSlot) continue;
          this.sendJsonSafe(party.members[idx].ws, out);
        }
        return;
      }

      if (parsed.__sys === 'rank_queue_leave') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        this.removeFromRankQueues(ws, meta?.uid, true);
        this.sendJsonSafe(ws, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
        return;
      }

      if (parsed.__sys === 'rank_queue_join') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const mode: '1v1' | '2v2' = parsed.mode === '2v2' ? '2v2' : '1v1';
        const uid = meta?.authenticated ? meta.uid : '';
        const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
        if (!uid || !cid) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để tham gia Đấu Rank.' });
          return;
        }
        const summary = this.profileStore.getUserSummaryForQueue(uid);
        if (!summary) {
          this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
          return;
        }

        if (mode === '1v1') {
          this.leaveRankParty(ws, uid);
          this.removeFromRankQueues(ws, uid, true);
          this.rankQueues['1v1'].push({
            members: [
              {
                ws,
                uid: summary.id,
                cid,
                ipHash: meta?.ipHash || '',
                displayName: summary.displayName,
                champion: summary.selectedChampion,
                rankPoints: summary.rankPoints,
                joinedAt: Date.now(),
              },
            ],
            joinedAt: Date.now(),
          });
          this.pruneDisconnectedRankQueue('1v1');
          if (this.countQueuedPlayers('1v1') >= 2) {
            void this.tryFormRankMatch('1v1');
          } else {
            this.broadcastRankQueueCount('1v1');
          }
          return;
        }

        // Mode 2v2: supports both solo (1 player) and duo party (2 players on same team)
        const party = this.findRankPartyBySocketOrUid(ws, uid);
        if (party) {
          party.members = party.members.filter((m) => m.ws.readyState === 1);
          if (party.members.length === 0) {
            this.rankParties.delete(party.code);
          }
        }

        if (party && party.members.length === 2) {
          if (party.members[0].uid !== uid) {
            this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Chờ trưởng nhóm bấm Tìm trận.' });
            return;
          }
          const refreshedMembers: RankQueueMember[] = [];
          for (const m of party.members) {
            const fresh = this.profileStore.getUserSummaryForQueue(m.uid);
            if (!fresh) {
              this.sendJsonSafe(ws, { __sys: 'rank_notice', error: 'Có thành viên không đủ điều kiện đấu Rank.' });
              return;
            }
            m.displayName = fresh.displayName;
            m.champion = fresh.selectedChampion;
            m.rankPoints = fresh.rankPoints;
            refreshedMembers.push({ ...m, joinedAt: Date.now() });
          }
          this.removePartyFromRankQueues(party.code);
          for (const m of refreshedMembers) {
            this.removeFromRankQueues(m.ws, m.uid, false);
          }
          this.rankQueues['2v2'].push({
            partyCode: party.code,
            members: refreshedMembers,
            joinedAt: Date.now(),
          });
        } else {
          this.removeFromRankQueues(ws, uid, true);
          this.rankQueues['2v2'].push({
            partyCode: party?.code,
            members: [
              {
                ws,
                uid: summary.id,
                cid,
                ipHash: meta?.ipHash || '',
                displayName: summary.displayName,
                champion: summary.selectedChampion,
                rankPoints: summary.rankPoints,
                joinedAt: Date.now(),
              },
            ],
            joinedAt: Date.now(),
          });
        }
        this.pruneDisconnectedRankQueue('2v2');
        if (this.countQueuedPlayers('2v2') >= 4) {
          void this.tryFormRankMatch('2v2');
        } else {
          this.broadcastRankQueueCount('2v2');
        }
        return;
      }

      if (parsed.__sys === 'world_invite_send') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        if (meta?.inMatch) return;
        const code = sanitizeCode(parsed.code);
        if (!code) return;
        const isDuo = Boolean(parsed.isDuo);
        const rateKey = meta?.uid || meta?.cid || meta?.key || code;
        const now = Date.now();
        this.pruneRateMaps(now);
        const lastUserAt = this.inviteRateByKey.get(rateKey) || 0;
        const lastRoomAt = this.inviteRateByKey.get(`room:${code}`) || 0;
        const remainMs = WORLD_INVITE_COOLDOWN_MS - Math.min(now - lastUserAt, now - lastRoomAt);
        if (remainMs > 0) {
          const waitSec = Math.max(1, Math.ceil(remainMs / 1000));
          try {
            ws.send(
              JSON.stringify({
                __sys: 'world_notice',
                error: `Vui lòng chờ ${waitSec}s trước khi mời lại kênh thế giới.`,
              })
            );
          } catch {
            // ignore
          }
          return;
        }
        this.inviteRateByKey.set(rateKey, now);
        this.inviteRateByKey.set(`room:${code}`, now);
        const summary =
          meta?.authenticated && meta.uid
            ? this.profileStore.getUserSummaryForQueue(meta.uid)
            : null;
        const rawHostName = summary?.displayName || sanitizeStr(parsed.hostName, 22, 'Chủ bàn');
        const isAdmin = Boolean(meta?.isAdmin && summary?.isAdmin);
        const hostName = !isAdmin && isReservedAdminDisplayName(rawHostName) ? 'Chủ bàn' : rawHostName;
        const roomName = sanitizeStr(parsed.roomName, 42, isDuo ? 'Tổ đội Rank 2v2' : `Bàn #${code}`);
        const gameMode = validMode(parsed.gameMode, 'pool8');
        const maxPlayers = isDuo ? 2 : Math.max(2, Math.min(4, Math.trunc(Number(parsed.maxPlayers) || 2)));
        const players = Math.max(1, Math.min(maxPlayers, Math.trunc(Number(parsed.players) || 1)));
        const hasPassword = isDuo ? false : Boolean(parsed.hasPassword);
        const entry: WorldChatEntry = {
          id: `wi_${now.toString(36)}_${(++this.worldMsgSeq).toString(36)}`,
          kind: 'invite',
          sender: hostName,
          ...(summary?.id ? { senderUid: summary.id } : {}),
          text: isDuo ? 'mời tổ đội Rank 2v2' : `mời vào bàn ${roomName}`,
          ts: now,
          ...(isAdmin ? { isAdmin: true } : {}),
          invite: {
            code,
            roomName,
            gameMode,
            players,
            maxPlayers,
            hasPassword,
            ...(isDuo ? { isDuo: true } : {}),
          },
        };
        this.pushWorldEntryToMenuClients(entry, ws);
        if (meta?.authenticated && meta.uid) {
          this.ctx.waitUntil(
            this.forwardVerifiedWorldInviteToDiscord({
              uid: meta.uid,
              cid: meta.cid,
              ipHash: meta.ipHash || '',
              code,
              isDuo,
              hostName,
            })
          );
        }
        return;
      }

      if (parsed.__sys === 'friend_invite_send') {
        const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
        const fromUid = meta?.authenticated ? meta.uid : '';
        const targetUid = sanitizeStr(parsed.targetUid, 48, '');
        const code = sanitizeCode(parsed.code);
        const isDuo = parsed.kind === 'duo';
        if (!fromUid || !targetUid || fromUid === targetUid || !code) return;
        const now = Date.now();
        if (this.friendInviteRateByKey.size > 256) {
          for (const [k, ts] of this.friendInviteRateByKey) {
            if (now - ts > 30_000) this.friendInviteRateByKey.delete(k);
          }
        }
        const pairKey = `${fromUid}->${targetUid}`;
        const lastPair = this.friendInviteRateByKey.get(pairKey) || 0;
        if (now - lastPair < 10_000) {
          this.sendJsonSafe(ws, {
            __sys: 'friend_invite_ack',
            ok: false,
            error: `Vui lòng chờ ${Math.max(1, Math.ceil((10_000 - (now - lastPair)) / 1000))}s trước khi mời lại người này.`,
          });
          return;
        }
        if (this.profileStore.areUsersBlocked(fromUid, targetUid)) {
          this.sendJsonSafe(ws, {
            __sys: 'friend_invite_ack',
            ok: false,
            error: 'Không thể gửi lời mời tới người chơi này.',
          });
          return;
        }
        const senderSummary = this.profileStore.getUserSummaryForQueue(fromUid);
        if (!senderSummary) return;

        if (isDuo) {
          const party = this.rankParties.get(code);
          if (!party || party.members.length >= 2 || !party.members.some((m) => m.uid === fromUid)) {
            this.sendJsonSafe(ws, {
              __sys: 'friend_invite_ack',
              ok: false,
              error: 'Tổ đội 2v2 không tồn tại hoặc đã đủ người.',
            });
            return;
          }
          this.friendInviteRateByKey.set(pairKey, now);
          const delivered = this.pushToUserLobbySockets(
            targetUid,
            {
              __sys: 'friend_invite',
              kind: 'duo',
              code,
              roomName: 'Tổ đội Đấu Rank 2v2',
              gameMode: 'pool8',
              fromUid,
              fromName: senderSummary.displayName,
              fromChampion: senderSummary.selectedChampion,
              inviteGrant: false,
            },
            true
          );
          this.sendJsonSafe(ws, {
            __sys: 'friend_invite_ack',
            ok: delivered > 0,
            targetUid,
            error: delivered > 0 ? undefined : 'Người chơi đang trong trận hoặc ngoại tuyến.',
          });
          return;
        }

        // Fast O(1) path for public passwordless rooms already in roomsCache
        const cached = this.roomsCache.get(code);
        if (cached && !cached.hasPassword && !cached.isRanked && cached.memberUids?.includes(fromUid)) {
          this.friendInviteRateByKey.set(pairKey, now);
          const delivered = this.pushToUserLobbySockets(
            targetUid,
            {
              __sys: 'friend_invite',
              kind: 'room',
              code: cached.code,
              roomName: cached.name,
              gameMode: cached.gameMode,
              fromUid,
              fromName: senderSummary.displayName,
              fromChampion: senderSummary.selectedChampion,
              inviteGrant: false,
            },
            true
          );
          this.sendJsonSafe(ws, {
            __sys: 'friend_invite_ack',
            ok: delivered > 0,
            targetUid,
            error: delivered > 0 ? undefined : 'Người chơi đang trong trận hoặc ngoại tuyến.',
          });
          return;
        }

        // Private or passworded room: verify membership & register 90s direct-admission grant on GameRoom DO
        this.ctx.waitUntil(
          (async () => {
            try {
              const roomStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code));
              const checkRes = await roomStub.fetch(
                new Request(
                  `https://room.internal/internal/room-invite-check?fromUid=${encodeURIComponent(
                    fromUid
                  )}&fromCid=${encodeURIComponent(meta?.cid || '')}&grantUid=${encodeURIComponent(targetUid)}`
                )
              );
              if (!checkRes.ok) {
                this.sendJsonSafe(ws, {
                  __sys: 'friend_invite_ack',
                  ok: false,
                  error: 'Bàn không tồn tại hoặc đã đóng.',
                });
                return;
              }
              const checkData = (await checkRes.json()) as {
                ok?: boolean;
                isMember?: boolean;
                granted?: boolean;
                room?: { code: string; name: string; gameMode: string; isRanked?: boolean };
              };
              if (!checkData.ok || !checkData.room || checkData.room.isRanked || !checkData.isMember) {
                this.sendJsonSafe(ws, {
                  __sys: 'friend_invite_ack',
                  ok: false,
                  error: 'Bạn cần ngồi trong bàn này để gửi lời mời.',
                });
                return;
              }
              this.friendInviteRateByKey.set(pairKey, Date.now());
              const delivered = this.pushToUserLobbySockets(
                targetUid,
                {
                  __sys: 'friend_invite',
                  kind: 'room',
                  code: checkData.room.code,
                  roomName: checkData.room.name,
                  gameMode: checkData.room.gameMode,
                  fromUid,
                  fromName: senderSummary.displayName,
                  fromChampion: senderSummary.selectedChampion,
                  inviteGrant: Boolean(checkData.granted),
                },
                true
              );
              this.sendJsonSafe(ws, {
                __sys: 'friend_invite_ack',
                ok: delivered > 0,
                targetUid,
                error: delivered > 0 ? undefined : 'Người chơi đang trong trận hoặc ngoại tuyến.',
              });
            } catch {
              // ignore
            }
          })()
        );
        return;
      }
    } catch {
      // ignore malformed control frame
    }
  }

  private async forwardVerifiedWorldInviteToDiscord(params: {
    uid: string;
    cid: string;
    ipHash: string;
    code: string;
    isDuo: boolean;
    hostName: string;
  }): Promise<void> {
    const webhookUrl = this.env.DISCORD_WEBHOOK_URL || '';
    if (!webhookUrl || !this.profileStore.isDiscordWebhookEnabled()) return;
    const siteUrl = this.env.PUBLIC_SITE_URL || 'https://gitro.gitrohub.workers.dev';

    if (params.isDuo) {
      const party = this.rankParties.get(params.code);
      if (!party || party.members.length === 0 || party.members.length >= 2) return;
      if (party.members[0].uid !== params.uid) return;
      await this.discordInvites.dispatchInvite({
        webhookUrl,
        enabled: true,
        uid: params.uid,
        ipHash: params.ipHash,
        code: params.code,
        isDuo: true,
        hostName: party.members[0].displayName || params.hostName,
        roomName: 'Tổ đội Đấu Rank 2v2',
        gameMode: 'pool8',
        players: party.members.length,
        maxPlayers: 2,
        hasPassword: false,
        siteUrl,
      });
      return;
    }

    try {
      const roomStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(params.code));
      const res = await roomStub.fetch(new Request('https://room.internal/internal/room-invite-check'));
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        room?: {
          code: string;
          name: string;
          hostName: string;
          hostUserId?: string;
          hostClientId?: string;
          gameMode: string;
          mapId?: string;
          status: string;
          players: number;
          maxPlayers: number;
          hasPassword: boolean;
          isRanked?: boolean;
        };
      };
      const r = data?.room;
      if (!r || r.isRanked || r.status !== 'waiting' || r.players >= r.maxPlayers) return;
      const isHost =
        (r.hostUserId && r.hostUserId === params.uid) ||
        (params.cid && r.hostClientId && r.hostClientId === params.cid);
      if (!isHost) return;

      await this.discordInvites.dispatchInvite({
        webhookUrl,
        enabled: true,
        uid: params.uid,
        ipHash: params.ipHash,
        code: r.code,
        isDuo: false,
        hostName: params.hostName || r.hostName,
        roomName: r.name,
        gameMode: r.gameMode,
        mapId: r.mapId,
        players: r.players,
        maxPlayers: r.maxPlayers,
        hasPassword: r.hasPassword,
        siteUrl,
      });
    } catch {
      // never fail lobby traffic on background webhook check
    }
  }

  private sendJsonSafe(ws: WebSocket, payload: unknown) {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket
    }
  }

  private serializeRankParty(party: RankParty) {
    return {
      code: party.code,
      members: party.members.map((m, idx) => ({
        idleSinceMs: m.idleSinceMs ??= Date.now(),
        uid: m.uid,
        displayName: m.displayName,
        champion: m.champion,
        showCue: m.showCue, cue: m.cue,
        rankPoints: m.rankPoints,
        isLeader: idx === 0,
      })),
    };
  }

  private broadcastRankPartyState(party: RankParty) {
    const payload = { __sys: 'rank_party_state', party: this.serializeRankParty(party) };
    for (const m of party.members) {
      this.sendJsonSafe(m.ws, payload);
    }
  }

  private findRankPartyBySocketOrUid(ws?: WebSocket, uid?: string): RankParty | null {
    for (const party of this.rankParties.values()) {
      if (party.members.some((m) => (ws && m.ws === ws) || (uid && m.uid === uid))) {
        return party;
      }
    }
    return null;
  }

  private leaveRankParty(ws?: WebSocket, uid?: string) {
    for (const [code, party] of [...this.rankParties.entries()]) {
      const had = party.members.some((m) => (ws && m.ws === ws) || (uid && m.uid === uid));
      if (!had) continue;
      this.removePartyFromRankQueues(code);
      party.members = party.members.filter(
        (m) => (!ws || m.ws !== ws) && (!uid || m.uid !== uid) && m.ws.readyState === 1
      );
      if (party.members.length === 0) {
        this.rankParties.delete(code);
      } else {
        this.broadcastRankPartyState(party);
      }
    }
  }

  private removePartyFromRankQueues(partyCode: string) {
    if (!partyCode) return;
    const prev = this.rankQueues['2v2'];
    const removed: RankQueueUnit[] = [];
    this.rankQueues['2v2'] = prev.filter((u) => {
      if (u.partyCode === partyCode) {
        removed.push(u);
        return false;
      }
      return true;
    });
    if (removed.length > 0) {
      for (const u of removed) {
        for (const m of u.members) {
          this.sendJsonSafe(m.ws, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
        }
      }
      this.broadcastRankQueueCount('2v2');
    }
  }

  private countQueuedPlayers(mode: '1v1' | '2v2'): number {
    let total = 0;
    for (const u of this.rankQueues[mode]) total += u.members.length;
    return total;
  }

  private removeFromRankQueues(ws?: WebSocket, uid?: string, notifyPeers = false) {
    for (const mode of ['1v1', '2v2'] as const) {
      const prevCount = this.countQueuedPlayers(mode);
      const removed: RankQueueUnit[] = [];
      this.rankQueues[mode] = this.rankQueues[mode].filter((u) => {
        const hit = u.members.some((m) => (ws && m.ws === ws) || (uid && m.uid === uid));
        const allAlive = u.members.every((m) => m.ws.readyState === 1);
        if (hit || !allAlive) {
          removed.push(u);
          return false;
        }
        return true;
      });
      if (notifyPeers && removed.length > 0) {
        for (const u of removed) {
          for (const m of u.members) {
            if ((!ws || m.ws !== ws) && (!uid || m.uid !== uid)) {
              this.sendJsonSafe(m.ws, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
            }
          }
        }
      }
      if (this.countQueuedPlayers(mode) !== prevCount) {
        this.broadcastRankQueueCount(mode);
      }
    }
  }

  private pruneDisconnectedRankQueue(mode: '1v1' | '2v2') {
    const removed: RankQueueUnit[] = [];
    this.rankQueues[mode] = this.rankQueues[mode].filter((u) => {
      const allAlive = u.members.every((m) => m.ws.readyState === 1);
      if (!allAlive) {
        removed.push(u);
        return false;
      }
      return true;
    });
    for (const u of removed) {
      for (const m of u.members) {
        if (m.ws.readyState === 1) {
          this.sendJsonSafe(m.ws, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
        }
      }
    }
  }

  private broadcastRankQueueCount(mode: '1v1' | '2v2') {
    const q = this.rankQueues[mode];
    const msg = JSON.stringify({
      __sys: 'rank_queue_state',
      queued: true,
      mode,
      queueCount: this.countQueuedPlayers(mode),
      needed: mode === '2v2' ? 4 : 2,
    });
    for (const unit of q) {
      for (const entry of unit.members) {
        try {
          entry.ws.send(msg);
        } catch {
          // ignore
        }
      }
    }
  }

  private async tryFormRankMatch(mode: '1v1' | '2v2') {
    this.pruneDisconnectedRankQueue(mode);
    const needed = mode === '2v2' ? 4 : 2;
    const q = this.rankQueues[mode];
    let matchedUnits: RankQueueUnit[] = [];
    let group: RankQueueMember[] = [];

    const allowSameIp = this.env.ALLOW_SAME_IP_RANK === '1';
    if (mode === '1v1') {
      if (q.length < 2) {
        this.broadcastRankQueueCount(mode);
        return;
      }
      let foundPair: [number, number] | null = null;
      for (let i = 0; i < q.length && !foundPair; i++) {
        for (let j = i + 1; j < q.length; j++) {
          if (canOpposeInRank(q[i].members, q[j].members, allowSameIp)) {
            foundPair = [i, j];
            break;
          }
        }
      }
      if (!foundPair) {
        this.broadcastRankQueueCount(mode);
        return;
      }
      const [i, j] = foundPair;
      matchedUnits = [q[i], q[j]];
      this.rankQueues['1v1'] = q.filter((_, idx) => idx !== i && idx !== j);
      group = matchedUnits.map((u) => u.members[0]);
    } else {
      const picked = pickTeamsFor2v2(q, allowSameIp);
      if (!picked) {
        this.broadcastRankQueueCount(mode);
        return;
      }
      const usedSet = new Set(picked.used);
      matchedUnits = picked.used.map((idx) => q[idx]);
      this.rankQueues['2v2'] = q.filter((_, idx) => !usedSet.has(idx));
      // Interleave Team A (seats 0, 2) and Team B (seats 1, 3) so teamIndex = idx % 2 preserves Duo teammates!
      group = [picked.teamA[0], picked.teamB[0], picked.teamA[1], picked.teamB[1]];
    }

    const uniqUids = new Set(group.map((g) => g.uid).filter(Boolean));
    if (uniqUids.size < needed) {
      this.broadcastRankQueueCount(mode);
      return;
    }

    const code = `R${randomRoomCode().slice(0, 5)}`;
    const teamSize: 1 | 2 = mode === '2v2' ? 2 : 1;
    const preSeats: RoomSeatRecord[] = group.map((g, idx) => {
      const fresh = this.profileStore.getUserSummaryForQueue(g.uid);
      return {
        id: g.cid,
        userId: g.uid,
        ipHash: g.ipHash || '',
        isAdmin: Boolean(fresh?.isAdmin),
        name: fresh?.displayName || g.displayName,
        champion: fresh?.selectedChampion || g.champion,
        cue: fresh?.selectedCue || 'classic',
        ready: false,
        rankPoints: fresh?.rankPoints ?? g.rankPoints,
        teamIndex: teamSize === 2 ? ((idx % 2) as 0 | 1) : undefined,
      };
    });

    try {
      const roomStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code));
      const res = await roomStub.fetch(
        new Request(`https://room.internal/internal/ranked-upsert`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': group[0].cid,
          },
          body: JSON.stringify({
            code,
            name: teamSize === 2 ? `Rank 2v2 #${code}` : `Rank 1v1 #${code}`,
            hostName: preSeats[0].name,
            hostChampion: preSeats[0].champion,
            hostCue: preSeats[0].cue || 'classic',
            hostUserId: preSeats[0].userId,
            hostIsAdmin: Boolean(preSeats[0].isAdmin),
            maxPlayers: needed,
            gameMode: 'pool8',
            mapId: table.randomMap(),
            assistLevel: 'short',
            targetScore: 12,
            isPublic: false,
            isRanked: true,
            teamSize,
            preSeats,
          }),
        })
      );
      if (!res.ok) throw new Error('upsert_failed');

      // Dissolve matched Duo parties now that their Ranked room is allocated
      for (const u of matchedUnits) {
        if (u.partyCode) this.rankParties.delete(u.partyCode);
      }

      const playersSummary = preSeats.map((s) => ({
        name: s.name,
        champion: s.champion,
        rankPoints: s.rankPoints ?? 0,
        teamIndex: s.teamIndex,
        ...(s.isAdmin ? { isAdmin: true } : {}),
      }));
      group.forEach((g, idx) => {
        this.sendJsonSafe(g.ws, {
          __sys: 'rank_match_found',
          code,
          mode,
          teamSize,
          seat: idx,
          role: idx === 0 ? 'host' : 'guest',
          players: playersSummary,
        });
      });
      this.broadcastRankQueueCount(mode);
    } catch {
      // Return surviving units back to front of queue if room allocation failed
      const aliveUnits = matchedUnits.filter((u) => u.members.every((m) => m.ws.readyState === 1));
      this.rankQueues[mode] = [...aliveUnits, ...this.rankQueues[mode]];
      this.broadcastRankQueueCount(mode);
    }
  }

  webSocketClose(ws: WebSocket, code?: number) {
    try {
      const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      if (meta?.uid && meta.activity) {
        this.profileStore.persistLastActivity(meta.uid, meta.activity);
      }
    } catch {
      // ignore
    }
    try {
      ws.close(typeof code === 'number' && code >= 1000 ? code : 1000, 'closed');
    } catch {
      // ignore
    }
    this.leaveRankParty(ws);
    this.removeFromRankQueues(ws, undefined, true);
    this.schedulePresenceBroadcast(ws);
  }

  webSocketError(ws: WebSocket) {
    try {
      const meta = (ws.deserializeAttachment() as LobbyWsMeta | null) || null;
      if (meta?.uid && meta.activity) {
        this.profileStore.persistLastActivity(meta.uid, meta.activity);
      }
    } catch {
      // ignore
    }
    try {
      ws.close(1011, 'error');
    } catch {
      // ignore
    }
    this.leaveRankParty(ws);
    this.removeFromRankQueues(ws, undefined, true);
    this.schedulePresenceBroadcast(ws);
  }
}

/**
 * Dedicated Per-Match Durable Object (`1 room = 1 isolated DO instance`).
 * Relays 25-30Hz gameplay packets in O(1) without JSON parsing on the hot path.
 */
export class GameRoom extends DurableObject<Env> {
  private room: RoomStateRecord | null = null;
  private destroyed = false;
  private lastSqlFlushAt = 0;
  private lobbyListed = false;
  private lastLobbySig = '';
  private lastLobbySyncedAt = 0;
  private wsRateWindows = new Map<WebSocket, { count: number; windowStart: number }>();

  // --- Social Hall Host State (used when DO instance is HALL_HONGVAN / HALL_LAMDIEN / HALL_MOCCANG) ---
  private hallId: string | null = null;
  private hallTables: HallTableRecord[] = [];
  private hallMaxPlayers = HALL_MAX_PLAYERS;
  private hallAccessMode: 'auto' | 'open' | 'closed' = 'auto';
  private hallUnlockedRuntime = true;
  private hallNoticeRuntime = '';
  private hallPolicySyncedAt = 0;
  private hallDirtyPoseCids = new Set<string>();
  private hallPoseFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private hallChatRate = new Map<string, number>();
  private hallCalloutRate = new Map<number, number>();
  private hallLastWatcherCount = new Map<number, number>();
  private hallDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // --- Linked Hall Table State (used when DO instance is a Hall table room like HV01..MC04) ---
  private hallTableWatchers = 0;
  private lastHallBallsPushAt = 0;

  private setHallTableWatchers(count: number) {
    const next = Math.max(0, Math.floor(count));
    const wasWatching = this.hallTableWatchers > 0;
    const nowWatching = next > 0;
    this.hallTableWatchers = next;
    if (wasWatching !== nowWatching) {
      const msg = JSON.stringify({ __sys: 'hall_watchers', count: next });
      for (const s of this.ctx.getWebSockets('host')) {
        try {
          s.send(msg);
        } catch {
          // ignore
        }
      }
    }
  }

  private ensureHallInitialized(id: string) {
    if (this.hallId === id && this.hallTables.length === 4) return;
    this.hallId = id;
    this.hallTables = createDefaultHallTables(id) as HallTableRecord[];
  }

  private async persistHallState() {
    if (!this.hallId || this.hallTables.length !== 4) return;
    try {
      await this.ctx.storage.put('hall_state', {
        hallId: this.hallId,
        tables: this.hallTables,
      });
    } catch {
      // ignore storage error
    }
  }

  private getHallSockets(exclude?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets('hall').filter((w) => w !== exclude && w.readyState === 1);
  }

  private clearHallDisconnectTimer(cid: string) {
    if (!cid) return;
    const t = this.hallDisconnectTimers.get(cid);
    if (t !== undefined) {
      clearTimeout(t);
      this.hallDisconnectTimers.delete(cid);
    }
  }

  private hasLiveHallSocketForCid(cid: string, exclude?: WebSocket): boolean {
    if (!cid) return false;
    for (const w of this.getHallSockets(exclude)) {
      const m = w.deserializeAttachment() as Record<string, unknown> | null;
      if (m?.kind === 'hall' && String(m.cid) === cid) return true;
    }
    return false;
  }

  private getHallVisitorsList(exclude?: WebSocket) {
    const out: Array<Record<string, unknown>> = [];
    for (const w of this.getHallSockets(exclude)) {
      const m = w.deserializeAttachment() as Record<string, unknown> | null;
      if (!m || m.kind !== 'hall') continue;
      const aimTable = typeof m.aimTable === 'number' ? Math.trunc(m.aimTable) : -1;
      const item: Record<string, unknown> = {
        cid: m.cid,
        uid: m.uid || undefined,
        name: m.name,
        champion: m.champion,
        cue: m.cue,
        isAdmin: Boolean(m.isAdmin),
        isCoAdmin: Boolean(m.isCoAdmin),
        isVerified: Boolean(m.isVerified),
        x: Number(m.x) || 0,
        z: Number(m.z) || 0,
        yaw: Number(m.yaw) || 0,
        speed: Number(m.speed) || 0,
        seatChair: typeof m.seatChair === 'number' ? m.seatChair : -1,
        nearTable: typeof m.nearTable === 'number' ? m.nearTable : -1,
      };
      if (aimTable >= 0 && aimTable <= 3) {
        item.aimTable = aimTable;
        item.aimAngle = Number(m.aimAngle) || 0;
        item.elev = Number(m.elev) || 5;
        item.pull = Number(m.pull) || 0;
        item.tipX = Number(m.tipX) || 0;
        item.tipY = Number(m.tipY) || 0;
      }
      out.push(item);
    }
    return out;
  }

  private broadcastHallTableNear(tableIndex: number, payload: Record<string, unknown>, exclude?: WebSocket) {
    const text = JSON.stringify(payload);
    const tbl = this.hallTables[tableIndex];
    const seatedCids = new Set((tbl?.players || []).map((p) => p.cid).filter(Boolean));
    for (const w of this.getHallSockets(exclude)) {
      const m = w.deserializeAttachment() as Record<string, unknown> | null;
      if (!m || m.kind !== 'hall') continue;
      if (m.nearTable === tableIndex || seatedCids.has(String(m.cid))) {
        try {
          w.send(text);
        } catch {
          // ignore
        }
      }
    }
  }

  private async settleWorkerHallTable(
    tbl: HallTableRecord,
    winnerSeat: number,
    forfeitSeat = -1,
    matchState: { shotCount?: number; players?: Array<{ highRun?: number }> } | null = null
  ) {
    if (!this.hallId || !tbl || tbl.status !== 'playing' || tbl.casualSettled || tbl.players.length < 2) {
      return;
    }
    const shotCount = Math.max(Number(tbl.shotCount || 0), Number(matchState?.shotCount || 0));
    if (shotCount < 1) return;
    const startedAt = Number(tbl.matchStartedAt) || 0;
    const durationMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
    if (durationMs < 8_000 && shotCount < 3) return;
    tbl.casualSettled = true;
    void this.persistHallState();

    const outcomes = tbl.players
      .map((p, idx) => {
        if (!p.uid) return null;
        return {
          userId: p.uid,
          seat: idx,
          won: idx === winnerSeat,
          forfeit: idx === forfeitSeat,
          highRun: Math.max(0, Math.floor(Number(matchState?.players?.[idx]?.highRun) || 0)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (outcomes.length === 0) return;

    try {
      const lobbyStub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
      const res = await lobbyStub.fetch('https://lobby.internal/internal/casual-settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchKey: `h_${this.hallId}_t${tbl.index}_m${tbl.matchNum || 1}_${startedAt || Date.now()}`,
          gameMode: tbl.gameMode || 'pool8',
          durationMs,
          shotCount,
          outcomes,
        }),
      });
      if (res.ok) {
        const settled = (await res.json()) as { results?: unknown[] };
        if (Array.isArray(settled.results) && settled.results.length > 0) {
          this.broadcastHallTableNear(tbl.index, {
            __sys: 'hall_casual_settled',
            table: tbl.index,
            forfeit: forfeitSeat >= 0,
            results: settled.results,
          });
        }
      }
    } catch {
      // ignore internal network error
    }
  }

  private removeCidFromHallTables(cid: string, excludeWs?: WebSocket) {
    if (!cid || this.hallTables.length === 0) return;
    let statsChanged = false;
    let tablesChanged = false;
    for (const tbl of this.hallTables) {
      const idx = tbl.players.findIndex((p) => p.cid === cid);
      if (idx < 0) continue;
      tablesChanged = true;
      if (tbl.status === 'playing' && tbl.players.length === 2 && !tbl.casualSettled) {
        void this.settleWorkerHallTable(
          tbl,
          idx === 0 ? 1 : 0,
          idx,
          (tbl.matchState as { shotCount?: number; players?: Array<{ highRun?: number }> } | null) || null
        );
      }
      const prevStatus = tbl.status;
      tbl.players.splice(idx, 1);
      if (tbl.players.length === 0) {
        tbl.status = 'empty';
        tbl.activePlayerIndex = 0;
        tbl.balls = undefined;
        tbl.matchState = undefined;
        tbl.casualSettled = false;
        tbl.shotCount = 0;
        tbl.lastSettledShotSeq = 0;
      } else {
        tbl.status = 'solo';
        tbl.activePlayerIndex = 0;
        tbl.players[0].score = 0;
        tbl.balls = undefined;
        tbl.matchState = undefined;
        tbl.casualSettled = false;
        tbl.shotCount = 0;
        tbl.lastSettledShotSeq = 0;
      }
      if (prevStatus !== tbl.status) statsChanged = true;
      this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl }, excludeWs);
    }
    if (tablesChanged) void this.persistHallState();
    if (statsChanged) this.pushHallStatsToLobby(excludeWs);
  }

  private broadcastHallJson(payload: Record<string, unknown>, exclude?: WebSocket) {
    const text = JSON.stringify(payload);
    for (const w of this.getHallSockets(exclude)) {
      try {
        w.send(text);
      } catch {
        // ignore
      }
    }
  }

  private countTableWatchers(tableIndex: number, exclude?: WebSocket): number {
    let count = 0;
    for (const w of this.getHallSockets(exclude)) {
      const m = w.deserializeAttachment() as Record<string, unknown> | null;
      if (m?.kind === 'hall' && m.nearTable === tableIndex) count += 1;
    }
    return count;
  }

  private notifyLinkedTableWatchers(tableIndex: number, exclude?: WebSocket) {
    if (!this.hallId) return;
    const tbl = this.hallTables[tableIndex];
    if (!tbl || tbl.status === 'empty') return;
    const count = this.countTableWatchers(tableIndex, exclude);
    const prev = this.hallLastWatcherCount.get(tableIndex) ?? -1;
    if ((prev > 0) === (count > 0) && prev >= 0) return;
    this.hallLastWatcherCount.set(tableIndex, count);
    const roomStub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(tbl.roomCode));
    void roomStub
      .fetch('https://room.internal/internal/hall-watchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watchers: count }),
      })
      .catch(() => {});
  }

  private pushHallStatsToLobby(exclude?: WebSocket, joinedVisitor?: { key: string; name: string }) {
    if (!this.hallId) return;
    const players = this.getHallSockets(exclude).length;
    const activeTables = this.hallTables.filter((t) => t.status !== 'empty').length;
    const stub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
    void stub
      .fetch('https://lobby.internal/internal/hall-stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hallId: this.hallId,
          players,
          activeTables,
          ...(joinedVisitor ? { joinedVisitor } : {}),
        }),
      })
      .catch(() => {});
  }

  private scheduleHallPoseFlush() {
    if (this.hallPoseFlushTimer !== null) return;
    this.hallPoseFlushTimer = setTimeout(() => {
      this.hallPoseFlushTimer = null;
      if (this.hallDirtyPoseCids.size === 0) return;
      const dirty = new Set(this.hallDirtyPoseCids);
      this.hallDirtyPoseCids.clear();
      const poses: Array<number[] | (string | number)[]> = [];
      for (const w of this.getHallSockets()) {
        const m = w.deserializeAttachment() as Record<string, unknown> | null;
        if (!m || m.kind !== 'hall' || !dirty.has(String(m.cid))) continue;
        const aimTable = typeof m.aimTable === 'number' ? Math.trunc(m.aimTable) : -1;
        const base: (string | number)[] = [
          String(m.cid),
          Math.round((Number(m.x) || 0) * 100) / 100,
          Math.round((Number(m.z) || 0) * 100) / 100,
          Math.round((Number(m.yaw) || 0) * 100) / 100,
          Math.round((Number(m.speed) || 0) * 100) / 100,
          typeof m.seatChair === 'number' ? m.seatChair : -1,
        ];
        if (aimTable >= 0 && aimTable <= 3) {
          base.push(
            aimTable,
            Math.round((Number(m.aimAngle) || 0) * 1000) / 1000,
            Math.round((Number(m.elev) || 5) * 10) / 10,
            Math.round((Number(m.pull) || 0) * 1000) / 1000,
            Math.round((Number(m.tipX) || 0) * 1000) / 1000,
            Math.round((Number(m.tipY) || 0) * 1000) / 1000
          );
        }
        poses.push(base);
      }
      if (poses.length > 0) {
        this.broadcastHallJson({ __sys: 'hall_poses', poses });
      }
    }, 110);
  }

  private pushStateToParentHall(emptyReset = false) {
    if (!this.room) return;
    const parsed = parseHallTableCode(this.room.code);
    if (!parsed) return;
    const lm = this.room.liveMatch as {
      balls?: Array<{ id: number; pos?: { x: number; y: number; z: number }; pocketed?: boolean }>;
      match?: {
        activePlayerIndex?: number;
        players?: Array<{ score?: number }>;
      };
    } | null;
    const compactBalls =
      !emptyReset && Array.isArray(lm?.balls)
        ? lm!.balls.map((b) => ({
            id: Number(b.id) || 0,
            x: Math.round((Number(b.pos?.x) || 0) * 1000) / 1000,
            y: Math.round((Number(b.pos?.y) || 0) * 1000) / 1000,
            z: Math.round((Number(b.pos?.z) || 0) * 1000) / 1000,
            pocketed: Boolean(b.pocketed),
          }))
        : undefined;
    const seats = !emptyReset && Array.isArray(this.room.seats)
      ? this.room.seats
          .filter((s) => !s.left)
          .map((s, idx) => ({
            name: s.name,
            champion: s.champion,
            score: Math.max(0, Math.floor(Number(lm?.match?.players?.[idx]?.score) || 0)),
            ready: Boolean(s.ready),
            isAdmin: Boolean(s.isAdmin),
          }))
      : [];
    const status: 'empty' | 'waiting' | 'playing' =
      emptyReset || seats.length === 0
        ? 'empty'
        : this.room.status === 'playing'
        ? 'playing'
        : 'waiting';
    const hallStub = this.env.GAME_ROOM.get(
      this.env.GAME_ROOM.idFromName(`HALL_${parsed.hallId.toUpperCase()}`)
    );
    void hallStub
      .fetch('https://hall.internal/internal/hall-table-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hallId: parsed.hallId,
          tableIndex: parsed.tableIndex,
          roomCode: this.room.code,
          gameMode: this.room.gameMode,
          assistLevel: this.room.assistLevel,
          targetScore: this.room.targetScore,
          chalkEnabled: this.room.chalkEnabled !== false,
          status,
          players: seats,
          maxPlayers: this.room.maxPlayers || 2,
          spectators: this.room.spectators?.length || 0,
          activePlayerIndex: Math.max(0, Math.floor(Number(lm?.match?.activePlayerIndex) || 0)),
          balls: compactBalls,
        }),
      })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const d = data as { watchers?: number } | null;
        if (d && typeof d.watchers === 'number') {
          this.setHallTableWatchers(d.watchers);
        }
      })
      .catch(() => {});
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"__sys":"ping"}', '{"__sys":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<RoomStateRecord>('room_state');
      if (saved && saved.code) {
        this.room = saved;
      }
      const listed = await this.ctx.storage.get<boolean>('lobby_listed');
      this.lobbyListed = Boolean(listed);
      if (this.room && this.lobbyListed) {
        this.lastLobbySyncedAt = this.room.updatedAt || Date.now();
        this.lastLobbySig = this.lobbyListingSignature(this.toPublic(this.room));
      }
      const savedHall = await this.ctx.storage.get<{ hallId: string; tables: HallTableRecord[] }>('hall_state');
      if (savedHall && savedHall.hallId && Array.isArray(savedHall.tables) && savedHall.tables.length === 4) {
        this.hallId = savedHall.hallId;
        this.hallTables = savedHall.tables;
        const liveCids = new Set<string>();
        for (const s of this.ctx.getWebSockets('hall')) {
          const m = s.deserializeAttachment() as Record<string, unknown> | null;
          if (m?.kind === 'hall' && typeof m.cid === 'string' && m.cid) liveCids.add(m.cid);
        }
        let pruned = false;
        for (const tbl of this.hallTables) {
          if (tbl.players.length === 0) continue;
          const beforeLen = tbl.players.length;
          tbl.players = tbl.players.filter((p) => Boolean(p.cid && liveCids.has(p.cid)));
          if (tbl.players.length !== beforeLen) {
            pruned = true;
            tbl.activePlayerIndex = 0;
            tbl.balls = undefined;
            tbl.matchState = undefined;
            tbl.casualSettled = false;
            tbl.shotCount = 0;
            tbl.lastSettledShotSeq = 0;
            if (tbl.players.length === 0) {
              tbl.status = 'empty';
            } else {
              tbl.status = 'solo';
              tbl.players[0].score = 0;
            }
          }
        }
        if (pruned) {
          await this.persistHallState();
        }
      }
    });
  }

  private endpoints(exclude?: WebSocket) {
    return this.ctx.getWebSockets().filter(ws => ws !== exclude && ws.readyState === 1).map(ws => ({
      id: (ws.deserializeAttachment() as WsMeta | null)?.clientId,
      send: (packet: unknown) => { try { ws.send(JSON.stringify(packet)); } catch {} }
    }));
  }

  private getPeerFlags(excludeWs?: WebSocket) {
    const allOpen = this.ctx.getWebSockets().filter((s) => s !== excludeWs && s.readyState === 1);
    const hostSockets: WebSocket[] = [];
    const guestSockets: WebSocket[] = [];
    const spectatorSockets: WebSocket[] = [];
    for (const s of allOpen) {
      const role = (s.deserializeAttachment() as WsMeta | null)?.role;
      if (role === 'host') hostSockets.push(s);
      else if (role === 'spectator') spectatorSockets.push(s);
      else if (role === 'guest') guestSockets.push(s);
    }
    const hasHost = hostSockets.length > 0;
    const hasGuest = guestSockets.length > 0;
    let guestClientId = '';
    if (hasGuest) {
      const meta = guestSockets[0].deserializeAttachment() as WsMeta | null;
      guestClientId = meta?.clientId || '';
    }
    const activePlayerKeys = new Set<string>();
    for (const s of [...hostSockets, ...guestSockets]) {
      const cid = (s.deserializeAttachment() as WsMeta | null)?.clientId;
      if (cid) activePlayerKeys.add(cid);
    }
    const liveCount = activePlayerKeys.size || hostSockets.length + guestSockets.length;
    return {
      hostSockets,
      guestSockets,
      spectatorSockets,
      hasHost,
      hasGuest,
      liveCount,
      totalLiveCount: liveCount + spectatorSockets.length,
      guestClientId,
    };
  }

  private toPublic(r: RoomStateRecord): PublicRoomListing {
    const { liveCount } = this.getPeerFlags();
    const activeSeatsCount = r.seats ? r.seats.filter((s) => !s.left).length : undefined;
    const effectivePlayers =
      liveCount > 0 ? Math.max(liveCount, r.guestDisconnectedAt ? 2 : 1) : r.players;
    const memberUids = Array.from(
      new Set(
        [
          r.hostUserId || '',
          ...(r.seats || []).filter((s) => !s.left && s.userId).map((s) => s.userId!),
        ].filter(Boolean)
      )
    );
    return {
      code: r.code,
      name: r.name,
      hostName: r.hostName,
      hostChampion: r.hostChampion,
      guestName: r.guestName || undefined,
      guestChampion: r.guestChampion || undefined,
      gameMode: r.gameMode,
      mapId: table.validMap(r.mapId),
      clothId: r.isRanked ? 'navy' : table.validCloth(r.clothId),
      assistLevel: r.assistLevel,
      targetScore: r.targetScore,
      chalkEnabled: r.isRanked ? true : r.chalkEnabled !== false,
      isPublic: r.isPublic,
      hasPassword: r.password.length > 0,
      status: r.status === 'playing' ? 'playing' : 'waiting',
      players: activeSeatsCount ?? effectivePlayers,
      maxPlayers: r.maxPlayers ?? 2,
      spectators: r.spectators?.length ?? 0,
      isRanked: Boolean(r.isRanked),
      teamSize: r.teamSize === 2 ? 2 : 1,
      ...(memberUids.length > 0 ? { memberUids } : {}),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private async settleRankedOutcome(opts: {
    winnerSeat?: number;
    winnerTeam?: number;
    forfeitSeat?: number;
    earlyAborted?: boolean;
    matchState?: { players?: Array<{ highRun?: number }>; shotCount?: number } | null;
  }) {
    if (!this.room?.isRanked || this.room.rankSettled || !this.room.seats?.length) return;
    this.room.rankSettled = true;
    await this.persistRoom(true);

    const isTeam = this.room.teamSize === 2 && this.room.seats.length === 4;
    const winTeam =
      typeof opts.winnerTeam === 'number'
        ? opts.winnerTeam
        : typeof opts.winnerSeat === 'number'
        ? this.room.seats[opts.winnerSeat]?.teamIndex ?? (opts.winnerSeat % 2)
        : 0;
    const shotsBySeat = this.room.liveMatch?.shotsBySeat || {};
    const shotTotalFromMap = Object.values(shotsBySeat).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
    const seatsWhoShot = Object.values(shotsBySeat).filter((v) => Number(v) > 0).length;
    const shotCount = Math.max(
      Number(this.room.liveMatch?.shotCount ?? opts.matchState?.shotCount ?? this.room.liveMatch?.match?.shotCount ?? 0),
      shotTotalFromMap
    );
    const startedAt = Number(this.room.liveMatch?.matchStartedAt) || 0;
    const elapsedMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
    const tooShortOrSingleShooter =
      shotCount < RANK_MIN_VALID_SHOTS ||
      elapsedMs < RANK_MIN_MATCH_DURATION_MS ||
      (seatsWhoShot < 2 && shotCount < 6);
    const earlyAborted = Boolean(opts.earlyAborted ?? tooShortOrSingleShooter);

    const outcomes = this.room.seats
      .map((seat, idx) => {
        if (!seat.userId) return null;
        const won = isTeam
          ? (seat.teamIndex ?? (idx % 2)) === winTeam
          : idx === opts.winnerSeat;
        const highRun = opts.matchState?.players?.[idx]?.highRun ?? 0;
        return {
          userId: seat.userId,
          seat: idx,
          won,
          forfeit: idx === opts.forfeitSeat,
          highRun,
          ipHash: seat.ipHash || '',
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (outcomes.length === 0) return;

    try {
      const lobbyStub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
      const res = await lobbyStub.fetch('https://lobby.internal/internal/rank-settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchKey: `${this.room.code}_r${this.room.matchNum || 1}`,
          gameMode: this.room.gameMode || 'pool8',
          earlyAborted,
          outcomes,
        }),
      });
      if (res.ok) {
        const settled = (await res.json()) as { results?: unknown[]; earlyAborted?: boolean };
        if (Array.isArray(settled.results) && settled.results.length > 0) {
          const pkt = JSON.stringify({
            type: 'rank_settled',
            results: settled.results,
            earlyAborted: Boolean(settled.earlyAborted),
          });
          for (const ws of this.ctx.getWebSockets()) {
            try {
              ws.send(pkt);
            } catch {
              // ignore
            }
          }
        }
      }
    } catch {
      // ignore internal network error
    }
  }

  private async settleCasualOutcome(opts: {
    winnerSeat: number;
    winnerTeam?: number;
    forfeitSeat?: number;
    matchState?: { players?: Array<{ highRun?: number }>; shotCount?: number } | null;
  }) {
    if (!this.room || this.room.isRanked || this.room.casualSettled || !this.room.seats || this.room.seats.length < 2) {
      return;
    }
    const shotsBySeat = this.room.liveMatch?.shotsBySeat || {};
    const shotTotalFromMap = Object.values(shotsBySeat).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
    const shotCount = Math.max(
      Number(this.room.liveMatch?.shotCount ?? opts.matchState?.shotCount ?? this.room.liveMatch?.match?.shotCount ?? 0),
      shotTotalFromMap
    );
    if (shotCount < 1) return;
    const startedAt = Number(this.room.liveMatch?.matchStartedAt) || 0;
    const durationMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
    if (durationMs < 8_000 && shotCount < 3) return;
    this.room.casualSettled = true;
    await this.persistRoom(true);

    const isTeam = this.room.teamSize === 2 && this.room.seats.length === 4;
    const winTeam =
      typeof opts.winnerTeam === 'number'
        ? opts.winnerTeam
        : this.room.seats[opts.winnerSeat]?.teamIndex ?? (opts.winnerSeat % 2);
    const outcomes = this.room.seats
      .map((seat, idx) => {
        if (!seat.userId) return null;
        const won = isTeam ? (seat.teamIndex ?? (idx % 2)) === winTeam : idx === opts.winnerSeat;
        const highRun = opts.matchState?.players?.[idx]?.highRun ?? 0;
        return {
          userId: seat.userId,
          seat: idx,
          won,
          forfeit: idx === opts.forfeitSeat,
          highRun,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (outcomes.length === 0) return;

    try {
      const lobbyStub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
      const res = await lobbyStub.fetch('https://lobby.internal/internal/casual-settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchKey: `${this.room.code}_c${this.room.matchNum || 1}`,
          gameMode: this.room.gameMode || 'pool8',
          durationMs,
          shotCount,
          outcomes,
        }),
      });
      if (res.ok) {
        const settled = (await res.json()) as { results?: unknown[] };
        if (Array.isArray(settled.results) && settled.results.length > 0) {
          const pkt = JSON.stringify({ type: 'casual_settled', results: settled.results });
          for (const ws of this.ctx.getWebSockets()) {
            try {
              ws.send(pkt);
            } catch {
              // ignore
            }
          }
        }
      }
    } catch {
      // ignore internal network error
    }
  }

  private async persistRoom(force = false) {
    if (!this.room) return;
    const now = Date.now();
    this.room.updatedAt = now;
    if (force || now - this.lastSqlFlushAt >= SQL_FLUSH_INTERVAL_MS) {
      this.lastSqlFlushAt = now;
      await this.ctx.storage.put('room_state', this.room);
    }
  }

  private lobbyListingSignature(pub: PublicRoomListing): string {
    return JSON.stringify([
      pub.name,
      pub.hostName,
      pub.hostChampion,
      pub.guestName ?? '',
      pub.guestChampion ?? '',
      pub.gameMode,
      pub.mapId ?? 'club',
      pub.assistLevel,
      pub.targetScore,
      pub.isPublic,
      pub.hasPassword,
      pub.status,
      pub.players,
      pub.maxPlayers,
      pub.spectators ?? 0,
    ]);
  }

  private async syncLobbyDirectory(force = false, excludeWs?: WebSocket) {
    if (this.destroyed || !this.room) return;
    if (parseHallTableCode(this.room.code)) {
      const { totalLiveCount } = this.getPeerFlags(excludeWs);
      this.pushStateToParentHall(totalLiveCount === 0);
      return;
    }
    const stub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
    const now = Date.now();
    const { hasHost, totalLiveCount } = this.getPeerFlags(excludeWs);
    const hostNeverConnected = (this.room.lastHostAliveAt || 0) <= this.room.createdAt;
    const initialGracePassed = now - this.room.createdAt > (hostNeverConnected ? 10_000 : 4_000);
    const soloHostGone =
      !hasHost &&
      this.room.status === 'waiting' &&
      totalLiveCount === 0 &&
      this.room.hostDisconnectedAt !== null &&
      (Boolean(excludeWs) || !hostNeverConnected || initialGracePassed);
    const hostGoneTooLong =
      soloHostGone ||
      (this.room.hostDisconnectedAt !== null &&
        now - this.room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS);

    if (this.room.isPublic && !hostGoneTooLong) {
      const pub = this.toPublic(this.room);
      const sig = this.lobbyListingSignature(pub);
      const refreshWindow = this.room.status === 'waiting' ? 3.5 * 60_000 : 8 * 60_000;
      if (
        !force &&
        this.lobbyListed &&
        sig === this.lastLobbySig &&
        now - this.lastLobbySyncedAt < refreshWindow
      ) {
        return;
      }
      if (!this.lobbyListed) {
        this.lobbyListed = true;
        await this.ctx.storage.put('lobby_listed', true);
      }
      if (this.destroyed || !this.room) return;
      this.lastLobbySig = sig;
      this.lastLobbySyncedAt = now;
      await stub
        .fetch('https://lobby.internal/internal/upsert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pub),
        })
        .catch(() => {});
    } else if (this.lobbyListed) {
      this.lobbyListed = false;
      this.lastLobbySig = '';
      this.lastLobbySyncedAt = 0;
      await this.ctx.storage.put('lobby_listed', false);
      await stub
        .fetch('https://lobby.internal/internal/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: this.room.code }),
        })
        .catch(() => {});
    }
  }

  private async removeFromLobbyDirectory(code: string) {
    if (!code) return;
    if (parseHallTableCode(code)) {
      const parsed = parseHallTableCode(code)!;
      const hallStub = this.env.GAME_ROOM.get(
        this.env.GAME_ROOM.idFromName(`HALL_${parsed.hallId.toUpperCase()}`)
      );
      void hallStub
        .fetch('https://hall.internal/internal/hall-table-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hallId: parsed.hallId,
            tableIndex: parsed.tableIndex,
            roomCode: code,
            status: 'empty',
            players: [],
            spectators: 0,
          }),
        })
        .catch(() => {});
      return;
    }
    this.lobbyListed = false;
    this.lastLobbySig = '';
    this.lastLobbySyncedAt = 0;
    const stub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
    await stub
      .fetch('https://lobby.internal/internal/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      .catch(() => {});
  }

  private voluntaryLeavers = new Set<string>();

  private async scheduleNextAlarm(excludeWs?: WebSocket) {
    if (this.destroyed || !this.room) return;
    const now = Date.now();
    const { hasHost, hasGuest, liveCount, totalLiveCount } = this.getPeerFlags(excludeWs);
    const isWaiting = this.room.status !== 'playing';
    let targetAt = now + (isWaiting ? 180_000 : 300_000);

    if (!hasHost || this.room.hostDisconnectedAt !== null) {
      const discAt = this.room.hostDisconnectedAt ?? now;
      const hostGrace = !isWaiting
        ? HOST_PLAYING_GRACE_MS
        : totalLiveCount === 0
        ? HOST_SOLO_WAITING_GRACE_MS
        : HOST_WAITING_GRACE_MS;
      if (this.lobbyListed && now - discAt < LOBBY_HIDE_DISCONNECTED_HOST_MS) {
        targetAt = Math.min(targetAt, discAt + LOBBY_HIDE_DISCONNECTED_HOST_MS + 250);
      }
      targetAt = Math.min(targetAt, discAt + hostGrace + 250);
    } else {
      const lastHostAlive = this.room.lastHostAliveAt || this.room.updatedAt || this.room.createdAt;
      const livenessTtl = isWaiting ? HOST_WAITING_LIVENESS_TTL_MS : HOST_PLAYING_LIVENESS_TTL_MS;
      targetAt = Math.min(targetAt, lastHostAlive + livenessTtl + 250);
    }

    const lastAct = this.room.lastActivityAt || this.room.updatedAt || this.room.createdAt;
    const maxIdleTtl = isWaiting ? WAITING_ROOM_MAX_IDLE_MS : PLAYING_ROOM_MAX_IDLE_MS;
    targetAt = Math.min(targetAt, lastAct + maxIdleTtl + 250);

    if (hasHost && liveCount > 0 && this.room.isPublic && this.lobbyListed) {
      const refreshWindow = isWaiting ? 3.5 * 60_000 : 8 * 60_000;
      const lastSync = this.lastLobbySyncedAt || this.room.updatedAt || this.room.createdAt;
      targetAt = Math.min(targetAt, lastSync + refreshWindow + 500);
    }

    const guestGrace = !isWaiting ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
    if (this.room.seatDisconnects) {
      for (const discAt of Object.values(this.room.seatDisconnects)) {
        if (typeof discAt === 'number' && Number.isFinite(discAt)) {
          targetAt = Math.min(targetAt, discAt + guestGrace + 250);
        }
      }
    }
    if (!hasGuest && this.room.guestDisconnectedAt !== null) {
      targetAt = Math.min(targetAt, this.room.guestDisconnectedAt + guestGrace + 250);
    }
    if (liveCount === 0) {
      targetAt = Math.min(targetAt, this.room.updatedAt + ROOM_IDLE_TTL_MS + 250);
    }

    const nextAt = Math.max(now + 1_500, targetAt);
    const existing = await this.ctx.storage.getAlarm();
    const tolerance = nextAt - now <= 60_000 ? 1_500 : 30_000;
    if (
      existing &&
      existing > now + 500 &&
      existing <= nextAt + tolerance &&
      existing >= nextAt - tolerance
    ) {
      return;
    }
    await this.ctx.storage.setAlarm(nextAt);
  }

  private async closeRoomAndDestroy(roleWhoClosed: 'host' | 'guest' = 'host', reason?: string) {
    this.destroyed = true;
    if (this.room?.status === 'playing') {
      if (this.room.isRanked && !this.room.rankSettled) {
        if (roleWhoClosed === 'host') {
          const hostTeam = this.room.seats?.[0]?.teamIndex ?? 0;
          const winTeam = hostTeam === 0 ? 1 : 0;
          const oppSeat = Math.max(1, this.room.seats?.findIndex((s) => (s.teamIndex ?? 1) === winTeam && !s.left) ?? 1);
          await this.settleRankedOutcome({ winnerSeat: oppSeat, winnerTeam: winTeam, forfeitSeat: 0 });
        } else {
          await this.settleRankedOutcome({ winnerSeat: 0, winnerTeam: this.room.seats?.[0]?.teamIndex ?? 0, forfeitSeat: 1 });
        }
      } else if (!this.room.isRanked && !this.room.casualSettled) {
        const forfeitSeat = roleWhoClosed === 'host' ? 0 : 1;
        const winSeat = roleWhoClosed === 'host'
          ? Math.max(1, this.room.seats?.findIndex((s, i) => i !== 0 && !s.left) ?? 1)
          : 0;
        await this.settleCasualOutcome({ winnerSeat: winSeat, forfeitSeat, matchState: this.room.liveMatch?.match });
      }
    }
    const code = this.room?.code || '';
    const msg = JSON.stringify({
      __sys: 'peer_closed',
      role: roleWhoClosed,
      roomClosed: true,
      reason,
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
        ws.close(1000, 'room_closed');
      } catch {
        // ignore
      }
    }
    this.room = null;
    await this.ctx.storage.deleteAll();
    if (code) {
      await this.removeFromLobbyDirectory(code);
    }
  }

  private async handleSeatEliminatedInMatch(
    seatIdx: number,
    departedName: string,
    reason: string,
    excludeClientId?: string
  ) {
    if (!this.room || !this.room.seats) return;
    const endCheck = table.checkMatchForfeitEnd(this.room);
    this.room.players = endCheck.activePlayers;

    if (endCheck.ended) {
      if (this.room.isRanked && !this.room.rankSettled) {
        await this.settleRankedOutcome({
          winnerSeat: endCheck.winnerSeat,
          winnerTeam: endCheck.winnerTeam,
          forfeitSeat: seatIdx,
        });
      } else if (!this.room.isRanked && !this.room.casualSettled) {
        await this.settleCasualOutcome({
          winnerSeat: endCheck.winnerSeat ?? 0,
          winnerTeam: endCheck.winnerTeam,
          forfeitSeat: seatIdx,
          matchState: this.room.liveMatch?.match,
        });
      }
      const winMsg = JSON.stringify({
        __sys: 'match_forfeit_win',
        winnerSeat: endCheck.winnerSeat,
        winnerTeam: endCheck.winnerTeam,
        departedSeat: seatIdx,
        departedName,
        reason,
      });
      for (const peerWs of this.ctx.getWebSockets()) {
        const meta = peerWs.deserializeAttachment() as WsMeta | null;
        if (excludeClientId && meta?.clientId === excludeClientId) continue;
        try {
          peerWs.send(winMsg);
        } catch {
          // ignore
        }
      }
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      await this.scheduleNextAlarm();
      return;
    }

    const seatLeftMsg = JSON.stringify({
      __sys: 'seat_left',
      seat: seatIdx,
      name: departedName,
      activePlayers: endCheck.activePlayers,
      reason,
    });
    for (const peerWs of this.ctx.getWebSockets()) {
      const meta = peerWs.deserializeAttachment() as WsMeta | null;
      if (excludeClientId && meta?.clientId === excludeClientId) continue;
      try {
        peerWs.send(seatLeftMsg);
      } catch {
        // ignore
      }
    }
    await this.persistRoom(true);
    await this.syncLobbyDirectory();
    await this.scheduleNextAlarm();
  }

  private async promoteHostOrClose(departingHostId: string, emptyReason: string): Promise<{ migrated: boolean; oldHostSeat: number; oldHostName: string }> {
    if (!this.room) return { migrated: false, oldHostSeat: -1, oldHostName: 'Chủ phòng' };
    table.initialize(this.room);
    const promoted = table.promoteNextHost(this.room, departingHostId);
    if (!promoted) {
      await this.closeRoomAndDestroy('host', emptyReason);
      return { migrated: false, oldHostSeat: -1, oldHostName: 'Chủ phòng' };
    }
    // Update WebSocket attachment roles so promoted host socket is recognized as 'host'
    for (const peerWs of this.ctx.getWebSockets()) {
      const m = peerWs.deserializeAttachment() as WsMeta | null;
      if (!m) continue;
      if (m.clientId === promoted.newHostId) {
        peerWs.serializeAttachment({ ...m, role: 'host' } satisfies WsMeta);
      }
    }
    this.room.hostDisconnectedAt = null;
    this.room.lastHostAliveAt = Date.now();
    for (const peerWs of this.ctx.getWebSockets()) {
      const m = peerWs.deserializeAttachment() as WsMeta | null;
      if (!m || m.clientId === departingHostId) continue;
      try {
        peerWs.send(
          JSON.stringify({
            __sys: 'host_transferred',
            newHostSeat: promoted.newHostSeat,
            newHostName: promoted.newHostName,
            oldHostName: promoted.oldHostName,
            youAreHost: m.clientId === promoted.newHostId,
          })
        );
      } catch {
        // ignore
      }
    }
    table.publish(this.room, this.toPublic(this.room), this.endpoints());
    await this.persistRoom(true);
    await this.syncLobbyDirectory();
    return { migrated: true, oldHostSeat: promoted.oldHostSeat, oldHostName: promoted.oldHostName };
  }

  private async handleKickSeat(
    requesterMeta: WsMeta,
    targetSeatIdx: number,
    opts: { isAfkAutoKick?: boolean; reason?: string } = {}
  ) {
    if (!this.room || requesterMeta.role !== 'host') return;
    table.initialize(this.room);
    const idx = Math.trunc(Number(targetSeatIdx));
    if (!Number.isInteger(idx) || idx < 0 || idx >= (this.room.seats?.length ?? 0)) return;
    const target = this.room.seats![idx];
    if (!target || target.left) return;

    const isWaiting = this.room.status === 'waiting';
    if (!opts.isAfkAutoKick) {
      if (this.room.isRanked) return;
      if (target.id === this.room.hostClientId) return;
      if (!isWaiting && (target.afkWarnings || 0) < 1) return;
    }

    const banMs = opts.isAfkAutoKick ? 0 : table.KICK_BAN_MS;
    const kickReason =
      opts.reason ||
      (opts.isAfkAutoKick
        ? 'Bạn đã bị mời khỏi phòng do AFK 2 lượt liên tiếp.'
        : 'Bạn đã bị chủ phòng mời khỏi bàn (khóa vào lại 30 giây).');

    const targetCid = target.id;
    const targetName = target.name;
    const wasHost = targetCid === this.room.hostClientId;

    // Notify and close kicked client's WebSockets
    this.voluntaryLeavers.add(targetCid);
    try {
      for (const s of this.ctx.getWebSockets()) {
        const m = s.deserializeAttachment() as WsMeta | null;
        if (m?.clientId !== targetCid) continue;
        this.wsRateWindows.delete(s);
        try {
          s.send(JSON.stringify({ __sys: 'kicked', reason: kickReason }));
          s.close(1000, 'kicked');
        } catch {
          // ignore
        }
      }

      if (wasHost) {
        const res = await this.promoteHostOrClose(targetCid, `${targetName} bị rời phòng do AFK 2 lượt liên tiếp.`);
        if (res.migrated && !isWaiting) {
          await this.handleSeatEliminatedInMatch(
            idx,
            targetName,
            `${targetName} đã bị rời phòng do AFK 2 lượt liên tiếp.`,
            targetCid
          );
        }
        return;
      }

      const kicked = table.kickSeat(this.room, idx, banMs);
      if (!kicked) return;

      if (isWaiting) {
        this.room.players = this.room.seats?.length ?? 1;
        table.publish(this.room, this.toPublic(this.room), this.endpoints());
        await this.persistRoom(true);
        await this.syncLobbyDirectory();
        return;
      }

      const publicReason = opts.isAfkAutoKick
        ? `${targetName} đã bị rời phòng do AFK 2 lượt liên tiếp.`
        : `${targetName} đã bị chủ phòng mời khỏi bàn do AFK.`;
      await this.handleSeatEliminatedInMatch(idx, targetName, publicReason, targetCid);
    } finally {
      this.voluntaryLeavers.delete(targetCid);
    }
  }

  private async handleVoluntaryLeave(clientId: string) {
    if (!this.room || !clientId) return;
    this.voluntaryLeavers.add(clientId);
    try {
      table.initialize(this.room);

      const leavingSockets = this.ctx
        .getWebSockets()
        .filter((s) => (s.deserializeAttachment() as WsMeta | null)?.clientId === clientId);
      for (const s of leavingSockets) {
        this.wsRateWindows.delete(s);
        try {
          s.close(1000, 'client_left');
        } catch {
          // ignore
        }
      }

      if (clientId === this.room.hostClientId) {
        const isPlaying = this.room.status === 'playing';
        const res = await this.promoteHostOrClose(clientId, 'Chủ phòng đã rời bàn.');
        if (res.migrated && isPlaying && res.oldHostSeat >= 0) {
          await this.handleSeatEliminatedInMatch(
            res.oldHostSeat,
            res.oldHostName,
            `${res.oldHostName} đã rời bàn.`,
            clientId
          );
        }
        return;
      }

      if (this.room.spectators?.some((sp) => sp.id === clientId)) {
        table.depart(this.room, clientId);
        table.publish(this.room, this.toPublic(this.room), this.endpoints());
        await this.persistRoom(true);
        await this.syncLobbyDirectory();
        return;
      }

      if (this.room.seatDisconnects?.[clientId]) {
        delete this.room.seatDisconnects[clientId];
      }
      if (this.room.guestClientId === clientId) {
        this.room.guestDisconnectedAt = null;
      }

      const seatIdx = this.room.seats?.findIndex((s) => s.id === clientId && !s.left) ?? -1;
      if (seatIdx < 0) return;

      if (this.room.status === 'waiting') {
        if (this.room.isRanked) {
          const departedName = this.room.seats?.[seatIdx]?.name || 'Người chơi';
          await this.closeRoomAndDestroy('guest', `${departedName} đã rời khỏi phòng chờ Rank.`);
          return;
        }
        table.depart(this.room, clientId);
        this.room.players = this.room.seats?.length ?? 1;
        table.publish(this.room, this.toPublic(this.room), this.endpoints());
        await this.persistRoom(true);
        await this.syncLobbyDirectory();
        return;
      }

      // Active match ('playing'): mark seat as forfeited without shifting indices
      const departedSeat = this.room.seats![seatIdx];
      departedSeat.left = true;
      await this.handleSeatEliminatedInMatch(
        seatIdx,
        departedSeat.name,
        `${departedSeat.name} đã rời bàn.`,
        clientId
      );
    } finally {
      this.voluntaryLeavers.delete(clientId);
    }
  }

  private async evaluateRoomHealth(): Promise<boolean> {
    if (this.destroyed || !this.room) return false;
    const now = Date.now();
    const { hasHost, liveCount, totalLiveCount } = this.getPeerFlags();
    const isWaiting = this.room.status !== 'playing';

    if (!hasHost) {
      if (this.room.hostDisconnectedAt === null) {
        this.room.hostDisconnectedAt = now;
        await this.persistRoom(true);
      }
      const hostGrace = !isWaiting
        ? HOST_PLAYING_GRACE_MS
        : totalLiveCount === 0
        ? HOST_SOLO_WAITING_GRACE_MS
        : HOST_WAITING_GRACE_MS;
      if (now - this.room.hostDisconnectedAt > hostGrace) {
        const oldHostId = this.room.hostClientId;
        const res = await this.promoteHostOrClose(oldHostId, 'Chủ phòng mất kết nối quá thời gian chờ.');
        if (!res.migrated) return false;
        if (!isWaiting && res.oldHostSeat >= 0) {
          await this.handleSeatEliminatedInMatch(
            res.oldHostSeat,
            res.oldHostName,
            `${res.oldHostName} mất kết nối quá thời gian chờ.`,
            oldHostId
          );
        }
        return true;
      }
      const hostNeverConnected = (this.room.lastHostAliveAt || 0) <= this.room.createdAt;
      const soloExpiredVisibility =
        isWaiting && totalLiveCount === 0 && now - this.room.createdAt > (hostNeverConnected ? 10_000 : 4_000);
      if (
        (soloExpiredVisibility || now - this.room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS) &&
        this.lobbyListed
      ) {
        await this.syncLobbyDirectory();
      }
    } else if (this.room.hostDisconnectedAt !== null) {
      this.room.hostDisconnectedAt = null;
      this.room.lastHostAliveAt = now;
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
    }

    // Half-open TCP / frozen background mobile tab guard:
    // Auto-close rooms where host stops sending real liveness heartbeats (time_ping / gameplay)
    if (hasHost) {
      const lastHostAlive = this.room.lastHostAliveAt || this.room.updatedAt || this.room.createdAt;
      const livenessTtl = isWaiting ? HOST_WAITING_LIVENESS_TTL_MS : HOST_PLAYING_LIVENESS_TTL_MS;
      if (now - lastHostAlive > livenessTtl) {
        await this.closeRoomAndDestroy(
          'host',
          'Chủ phòng không còn hoạt động — Bàn đã tự động đóng.'
        );
        return false;
      }
    }

    // AFK idle room guard (even when host tab remains open with no real action)
    const lastAct = this.room.lastActivityAt || this.room.updatedAt || this.room.createdAt;
    const maxIdleTtl = isWaiting ? WAITING_ROOM_MAX_IDLE_MS : PLAYING_ROOM_MAX_IDLE_MS;
    if (now - lastAct > maxIdleTtl) {
      await this.closeRoomAndDestroy(
        'host',
        isWaiting
          ? 'Bàn chờ quá lâu chưa bắt đầu — Đã tự động đóng.'
          : 'Bàn không có hoạt động trong thời gian dài — Đã tự động đóng.'
      );
      return false;
    }

    const guestGrace =
      this.room.status === 'playing' ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
    const liveGuestIds = new Set(
      this.ctx
        .getWebSockets('guest')
        .filter((ws) => ws.readyState === 1)
        .map((ws) => (ws.deserializeAttachment() as WsMeta | null)?.clientId || '')
        .filter(Boolean)
    );

    if (this.room.seatDisconnects) {
      for (const cid of Object.keys(this.room.seatDisconnects)) {
        if (liveGuestIds.has(cid)) {
          delete this.room.seatDisconnects[cid];
          continue;
        }
        const discAt = this.room.seatDisconnects[cid];
        if (now - discAt <= guestGrace) continue;
        delete this.room.seatDisconnects[cid];

        if (this.room.status === 'playing') {
          const seatIdx = this.room.seats?.findIndex((s) => s.id === cid && !s.left) ?? -1;
          if (seatIdx >= 0 && this.room.seats) {
            const departedName = this.room.seats[seatIdx].name;
            this.room.seats[seatIdx].left = true;
            this.room.guestDisconnectedAt = null;
            await this.handleSeatEliminatedInMatch(
              seatIdx,
              departedName,
              `${departedName} mất kết nối quá thời gian chờ.`,
              cid
            );
          }
        } else {
          if (this.room.isRanked) {
            await this.closeRoomAndDestroy('guest', 'Người chơi mất kết nối trước khi vào trận Rank.');
            return false;
          }
          table.depart(this.room, cid);
          this.room.guestDisconnectedAt = null;
          this.room.players = this.room.seats?.length ?? 1;
          table.publish(this.room, this.toPublic(this.room), this.endpoints());
          await this.persistRoom(true);
          await this.syncLobbyDirectory();
        }
      }
    }

    if (liveGuestIds.size === 0 && this.room.guestDisconnectedAt !== null) {
      if (now - this.room.guestDisconnectedAt > guestGrace) {
        this.room.guestDisconnectedAt = null;
        if (this.room.status === 'playing') {
          await this.closeRoomAndDestroy('guest', 'Đối thủ mất kết nối quá thời gian chờ.');
          return false;
        }
      }
    }

    if (liveCount === 0 && now - this.room.updatedAt > ROOM_IDLE_TTL_MS) {
      await this.closeRoomAndDestroy('host');
      return false;
    }

    // Keep active or healthy waiting public rooms registered in LobbyHub past LOBBY_ZOMBIE_TTL_MS
    const lobbyRefreshWindow = isWaiting ? 3.5 * 60_000 : 8 * 60_000;
    if (
      hasHost &&
      liveCount > 0 &&
      this.room.isPublic &&
      this.lobbyListed &&
      now - this.lastLobbySyncedAt > lobbyRefreshWindow
    ) {
      await this.syncLobbyDirectory(true);
    }

    return true;
  }

  async alarm() {
    const alive = await this.evaluateRoomHealth();
    if (alive && this.room) {
      await this.scheduleNextAlarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 0. Internal health-check & admin force-close endpoints (called by LobbyHub)
    if (url.pathname === '/internal/hall-watchers' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { watchers?: number };
      this.setHallTableWatchers(Number(body.watchers) || 0);
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/hall-table-update' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Partial<HallTableRecord> & {
        hallId?: string;
        tableIndex?: number;
      };
      const def = getHallDef(body.hallId);
      const idx = Math.trunc(Number(body.tableIndex));
      if (!def || !Number.isInteger(idx) || idx < 0 || idx > 3) {
        return jsonResponse({ ok: false }, 400);
      }
      this.ensureHallInitialized(def.id);
      const prev = this.hallTables[idx];
      const next: HallTableRecord = {
        ...prev,
        ...(body.gameMode ? { gameMode: validMode(body.gameMode, prev.gameMode) } : {}),
        ...(body.assistLevel ? { assistLevel: validAssist(body.assistLevel, prev.assistLevel) } : {}),
        ...(typeof body.targetScore === 'number'
          ? { targetScore: Math.max(5, Math.min(50, Math.round(body.targetScore))) }
          : {}),
        ...(typeof body.chalkEnabled === 'boolean' ? { chalkEnabled: body.chalkEnabled } : {}),
        status:
          body.status === 'playing' || body.status === 'waiting' || body.status === 'empty'
            ? body.status
            : prev.status,
        players: Array.isArray(body.players) ? body.players.slice(0, 4) : prev.players,
        maxPlayers:
          typeof body.maxPlayers === 'number'
            ? Math.max(2, Math.min(4, Math.trunc(body.maxPlayers)))
            : prev.maxPlayers,
        spectators: Math.max(0, Math.floor(Number(body.spectators) || 0)),
        activePlayerIndex: Math.max(0, Math.floor(Number(body.activePlayerIndex) || 0)),
        balls: body.status === 'empty' ? undefined : body.balls !== undefined ? body.balls : prev.balls,
        calloutText: body.status === 'playing' ? '' : prev.calloutText,
        calloutUntil: body.status === 'playing' ? 0 : prev.calloutUntil,
      };
      this.hallTables[idx] = next;
      void this.persistHallState();
      this.broadcastHallJson({ __sys: 'hall_table_update', table: next });
      if (prev.status !== next.status) {
        this.pushHallStatsToLobby();
      }
      return jsonResponse({ ok: true, watchers: this.countTableWatchers(idx) });
    }

    if (url.pathname === '/internal/hall-table-balls' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        hallId?: string;
        tableIndex?: number;
        balls?: Array<{ id: number; x: number; y: number; z: number; pocketed?: boolean }>;
      };
      const def = getHallDef(body.hallId);
      const idx = Math.trunc(Number(body.tableIndex));
      if (!def || !Number.isInteger(idx) || idx < 0 || idx > 3 || !Array.isArray(body.balls)) {
        return jsonResponse({ ok: false, watchers: 0 }, 400);
      }
      this.ensureHallInitialized(def.id);
      const payload = JSON.stringify({
        __sys: 'hall_table_balls',
        table: idx,
        balls: body.balls,
      });
      let watchers = 0;
      for (const w of this.getHallSockets()) {
        const m = w.deserializeAttachment() as Record<string, unknown> | null;
        if (m?.kind === 'hall' && m.nearTable === idx) {
          watchers += 1;
          try {
            w.send(payload);
          } catch {
            // ignore
          }
        }
      }
      return jsonResponse({ ok: true, watchers });
    }

    if (url.pathname === '/internal/hall-policy' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        hallId?: string;
        mode?: string;
        maxPlayers?: number;
        notice?: string;
        unlocked?: boolean;
      };
      const def = getHallDef(body.hallId || this.hallId);
      if (def) this.ensureHallInitialized(def.id);
      if (body.mode === 'open' || body.mode === 'closed' || body.mode === 'auto') {
        this.hallAccessMode = body.mode;
      }
      if (typeof body.maxPlayers === 'number' && Number.isFinite(body.maxPlayers)) {
        this.hallMaxPlayers = Math.max(4, Math.min(24, Math.trunc(body.maxPlayers)));
      }
      if (typeof body.notice === 'string') {
        this.hallNoticeRuntime = sanitizeStr(body.notice, 90, '');
      }
      if (typeof body.unlocked === 'boolean') {
        this.hallUnlockedRuntime = body.unlocked;
      }
      this.hallPolicySyncedAt = Date.now();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/hall-admin-detail' && request.method === 'GET') {
      const def = getHallDef(url.searchParams.get('hall') || this.hallId);
      if (!def) return jsonResponse({ ok: false, tables: [], visitors: [] }, 400);
      this.ensureHallInitialized(def.id);
      const tableByCid = new Map<string, number>();
      for (const tbl of this.hallTables) {
        for (const p of tbl.players || []) {
          if (p.cid) tableByCid.set(p.cid, tbl.index);
        }
      }
      const visitors = this.getHallVisitorsList().map((v) => ({
        ...v,
        playingTable: tableByCid.has(String(v.cid)) ? tableByCid.get(String(v.cid)) : -1,
      }));
      return jsonResponse({
        ok: true,
        hallId: def.id,
        tables: this.hallTables,
        visitors,
      });
    }

    if (url.pathname === '/internal/hall-admin-action' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        action?: string;
        hallId?: string;
        tableIndex?: number;
        cid?: string;
        text?: string;
        reason?: string;
      };
      const def = getHallDef(body.hallId || this.hallId);
      if (!def) return jsonResponse({ ok: false, error: 'Không tìm thấy sảnh.' }, 400);
      this.ensureHallInitialized(def.id);
      const action = String(body.action || '').trim();

      if (action === 'broadcast_notice') {
        const cleanText = sanitizeStr(body.text, 110, '');
        if (!cleanText) return jsonResponse({ ok: false, error: 'Vui lòng nhập nội dung thông báo.' }, 400);
        const sockets = this.getHallSockets();
        this.broadcastHallJson({
          __sys: 'hall_callout',
          table: -1,
          text: `[Admin] ${cleanText}`,
          until: Date.now() + 12_000,
        });
        return jsonResponse({ ok: true, delivered: sockets.length, detail: `Broadcast to ${def.id}: ${cleanText}` });
      }

      if (action === 'reset_table') {
        const idx = Math.trunc(Number(body.tableIndex));
        if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
          return jsonResponse({ ok: false, error: 'Số thứ tự bàn không hợp lệ.' }, 400);
        }
        const tbl = this.hallTables[idx];
        for (const p of tbl.players) {
          if (p.cid) this.clearHallDisconnectTimer(p.cid);
        }
        tbl.status = 'empty';
        tbl.players = [];
        tbl.spectators = 0;
        tbl.activePlayerIndex = 0;
        tbl.balls = undefined;
        tbl.matchState = undefined;
        tbl.calloutText = '';
        tbl.calloutUntil = 0;
        tbl.shotCount = 0;
        tbl.lastSettledShotSeq = 0;
        void this.persistHallState();
        this.broadcastHallJson({ __sys: 'hall_table_reset', table: idx, reason: `Quản trị viên đã làm mới Bàn 0${idx + 1}.` });
        this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl });
        this.pushHallStatsToLobby();
        return jsonResponse({ ok: true, detail: `Reset table ${idx + 1} in ${def.id}` });
      }

      if (action === 'kick_visitor') {
        const targetCid = sanitizeStr(body.cid, 48, '');
        if (!targetCid) return jsonResponse({ ok: false, error: 'Thiếu mã khách cần mời ra.' }, 400);
        const reason = sanitizeStr(body.reason, 110, 'Quản trị viên đã mời bạn rời khỏi sảnh.');
        let kickedName = '';
        for (const sock of this.getHallSockets()) {
          const m = sock.deserializeAttachment() as Record<string, unknown> | null;
          if (!m || m.kind !== 'hall' || String(m.cid) !== targetCid) continue;
          if (m.isAdmin) {
            return jsonResponse({ ok: false, error: 'Không thể mời quản trị viên khỏi sảnh.' }, 400);
          }
          kickedName = String(m.name || targetCid);
          this.clearHallDisconnectTimer(targetCid);
          this.removeCidFromHallTables(targetCid, sock);
          try {
            sock.send(JSON.stringify({ __sys: 'hall_kicked', reason }));
            sock.close(4010, 'admin_kick');
          } catch {
            // ignore
          }
          this.broadcastHallJson({ __sys: 'hall_leave', cid: targetCid }, sock);
          this.pushHallStatsToLobby(sock);
          break;
        }
        if (!kickedName) return jsonResponse({ ok: false, error: 'Người chơi không còn trong sảnh này.' }, 400);
        return jsonResponse({ ok: true, detail: `Kicked ${kickedName} from ${def.id}` });
      }

      return jsonResponse({ ok: false, error: 'Hành động quản trị sảnh không hợp lệ.' }, 400);
    }

    if (url.pathname === '/ws/hall') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const def = getHallDef(url.searchParams.get('hall'));
      if (!def) return new Response('Invalid hall', { status: 400 });
      this.ensureHallInitialized(def.id);

      // Sync latest Admin hall policy from LobbyHub if stale (> 8s or cold DO start)
      if (Date.now() - this.hallPolicySyncedAt > 8_000) {
        try {
          const lobbyStub = this.env.LOBBY_HUB.get(this.env.LOBBY_HUB.idFromName('global-lobby'));
          const pRes = await lobbyStub.fetch(`https://lobby.internal/internal/hall-policy?hall=${def.id}`);
          if (pRes.ok) {
            const pData = (await pRes.json()) as {
              mode?: string;
              maxPlayers?: number;
              notice?: string;
              unlocked?: boolean;
            };
            if (pData.mode === 'open' || pData.mode === 'closed' || pData.mode === 'auto') {
              this.hallAccessMode = pData.mode;
            }
            if (typeof pData.maxPlayers === 'number' && Number.isFinite(pData.maxPlayers)) {
              this.hallMaxPlayers = Math.max(4, Math.min(24, Math.trunc(pData.maxPlayers)));
            }
            if (typeof pData.notice === 'string') {
              this.hallNoticeRuntime = sanitizeStr(pData.notice, 90, '');
            }
            if (typeof pData.unlocked === 'boolean') {
              this.hallUnlockedRuntime = pData.unlocked;
            }
            this.hallPolicySyncedAt = Date.now();
          }
        } catch {
          // keep cached runtime policy
        }
      }

      const cid = sanitizeStr(url.searchParams.get('cid'), 48, '') || `hv_${randomRoomCode()}`;
      const verifiedUid = sanitizeStr(request.headers.get('X-Verified-Uid'), 48, '');
      let verifiedName = '';
      try {
        verifiedName = sanitizeStr(decodeURIComponent(request.headers.get('X-Verified-Name') || ''), 22, '');
      } catch {
        verifiedName = '';
      }
      const verifiedAdmin = request.headers.get('X-Verified-Admin') === '1';
      const verifiedCoAdmin = !verifiedAdmin && request.headers.get('X-Verified-Role') === 'coadmin';
      const verifiedBadge = request.headers.get('X-Verified-Verified') === '1';
      const rawName = verifiedName || sanitizeStr(url.searchParams.get('name'), 22, 'Cơ thủ');
      const safeName = !verifiedAdmin && isReservedAdminDisplayName(rawName) ? 'Cơ thủ' : rawName;
      const champion = validHallChamp(url.searchParams.get('champ'));
      const cue = validHallCue(url.searchParams.get('cue'));

      // Replace duplicate tab with same cid
      let replacedExisting = false;
      for (const existing of this.getHallSockets()) {
        const m = existing.deserializeAttachment() as Record<string, unknown> | null;
        if (m?.kind === 'hall' && m.cid === cid) {
          replacedExisting = true;
          try {
            existing.close(1000, 'replaced');
          } catch {
            // ignore
          }
        }
      }

      const currentCount = this.getHallSockets().filter((w) => {
        const m = w.deserializeAttachment() as Record<string, unknown> | null;
        return m?.kind === 'hall' && m.cid !== cid;
      }).length;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      if (this.hallAccessMode === 'closed' && !verifiedAdmin) {
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'hall_rejected',
              reason: this.hallNoticeRuntime
                ? `Sảnh ${def.name} đang bảo trì: ${this.hallNoticeRuntime}`
                : `Sảnh ${def.name} hiện đang tạm khóa để bảo trì.`,
            })
          );
          server.close(4008, 'hall_closed');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      if (!this.hallUnlockedRuntime && !verifiedAdmin) {
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'hall_rejected',
              reason: `Sảnh ${def.name} chưa mở. Vui lòng chọn sảnh đang hoạt động.`,
            })
          );
          server.close(4007, 'hall_locked');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      if (currentCount >= this.hallMaxPlayers && !verifiedAdmin) {
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'hall_rejected',
              reason: `Sảnh ${def.name} đã đủ ${this.hallMaxPlayers}/${this.hallMaxPlayers} người.`,
            })
          );
          server.close(4009, 'hall_full');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      this.clearHallDisconnectTimer(cid);
      const rejoinTbl = this.hallTables.find((t) => t.players.some((p) => p.cid === cid)) || null;
      const spawnX = Number(url.searchParams.get('x')) || 0;
      const spawnZ = Number(url.searchParams.get('z')) || 0;
      const spawnYaw = Number(url.searchParams.get('yaw')) || 0;
      const attachment = {
        kind: 'hall',
        hallId: def.id,
        cid,
        uid: verifiedUid,
        name: safeName,
        champion,
        cue,
        isAdmin: verifiedAdmin,
        isCoAdmin: verifiedCoAdmin,
        isVerified: verifiedBadge,
        x: Math.max(-25, Math.min(25, spawnX)),
        z: Math.max(-25, Math.min(25, spawnZ)),
        yaw: Number.isFinite(spawnYaw) ? spawnYaw : 0,
        speed: 0,
        seatChair: -1,
        nearTable: rejoinTbl ? rejoinTbl.index : -1,
        aimTable: -1,
      };
      this.ctx.acceptWebSocket(server, ['hall']);
      server.serializeAttachment(attachment);

      try {
        server.send(
          JSON.stringify({
            __sys: 'hall_snapshot',
            hallId: def.id,
            selfCid: cid,
            tables: this.hallTables,
            visitors: this.getHallVisitorsList(server),
          })
        );
      } catch {
        // ignore
      }
      if (rejoinTbl) {
        this.broadcastHallTableNear(
          rejoinTbl.index,
          { __sys: 'hall_callout', table: rejoinTbl.index, text: `${safeName} đã kết nối lại bàn!` },
          server
        );
      }
      this.broadcastHallJson(
        {
          __sys: 'hall_join',
          visitor: {
            cid,
            uid: verifiedUid || undefined,
            name: safeName,
            champion,
            cue,
            isAdmin: verifiedAdmin,
            isCoAdmin: verifiedCoAdmin,
            isVerified: verifiedBadge,
            x: attachment.x,
            z: attachment.z,
            yaw: attachment.yaw,
            speed: 0,
            seatChair: -1,
            nearTable: -1,
          },
        },
        server
      );
      this.pushHallStatsToLobby(
        undefined,
        !rejoinTbl && !replacedExisting ? { key: verifiedUid || cid, name: safeName } : undefined
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/internal/health-check' && request.method === 'POST') {
      const code = sanitizeCode(url.searchParams.get('code') || this.room?.code);
      const alive = await this.evaluateRoomHealth();
      if (!alive || !this.room) {
        if (code) await this.removeFromLobbyDirectory(code);
        return jsonResponse({ ok: true, alive: false });
      }
      await this.scheduleNextAlarm();
      const now = Date.now();
      return jsonResponse({
        ok: true,
        alive: true,
        status: this.room.status,
        players: this.room.players,
        idleMs: now - (this.room.lastActivityAt || this.room.updatedAt || this.room.createdAt),
        hostSilentMs: now - (this.room.lastHostAliveAt || this.room.updatedAt || this.room.createdAt),
      });
    }

    if (url.pathname === '/internal/admin-close' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { code?: string; reason?: string };
      const code = sanitizeCode(body.code || url.searchParams.get('code') || this.room?.code);
      const reason = sanitizeStr(body.reason, 120, 'Quản trị viên đã đóng bàn này.');
      if (this.room) {
        await this.closeRoomAndDestroy('host', reason);
      } else if (code) {
        await this.removeFromLobbyDirectory(code);
      }
      return jsonResponse({ ok: true, closed: true });
    }

    await this.evaluateRoomHealth();

    // 1. Create / Re-register Room (`POST /api/rooms/:code/public-upsert` or internal `/internal/ranked-upsert`)
    const publicUpsertMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/(?:public-)?upsert$/);
    const isInternalRankedUpsert = url.pathname === '/internal/ranked-upsert';
    if ((publicUpsertMatch || isInternalRankedUpsert) && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const code = sanitizeCode(body.code || publicUpsertMatch?.[1]);
      const now = Date.now();
      const prev = this.room;
      const incomingCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
      if (prev && prev.hostClientId && incomingCid !== prev.hostClientId) {
        return jsonResponse({ error: 'Mã bàn đã thuộc về chủ phòng khác.' }, 403);
      }
      if (!isInternalRankedUpsert && prev?.isRanked) {
        return jsonResponse({ error: 'Không thể ghi đè bàn Đấu Rank.' }, 403);
      }
      const { hasHost, liveCount } = this.getPeerFlags();

      const preSeats =
        isInternalRankedUpsert && Array.isArray(body.preSeats)
          ? (body.preSeats as RoomSeatRecord[]).map((s, idx) => ({
              id: sanitizeStr(s.id, 48, ''),
              userId: s.userId ? sanitizeStr(s.userId, 48, '') : undefined,
              ipHash: s.ipHash ? sanitizeStr(s.ipHash, 48, '') : '',
              isAdmin: Boolean(s.isAdmin),
              name: sanitizeStr(s.name, 22, `Cơ thủ ${idx + 1}`),
              champion: sanitizeStr(s.champion, 16, 'redflame'),
              cue: sanitizeStr(s.cue, 16, 'classic'),
              ready: Boolean(s.ready),
              rankPoints: Number.isFinite(Number(s.rankPoints)) ? Math.max(0, Math.floor(Number(s.rankPoints))) : 0,
              teamIndex: body.teamSize === 2 ? (((idx % 2) as 0 | 1)) : undefined,
            }))
          : prev?.seats;

      const hostIsAdmin = Boolean(isInternalRankedUpsert ? body.hostIsAdmin : body.hostIsAdmin);
      const rawHostName = sanitizeStr(body.hostName, 22, prev?.hostName || 'Chủ bàn');
      const safeHostName = !hostIsAdmin && isReservedAdminDisplayName(rawHostName) ? 'Chủ bàn' : rawHostName;

      this.destroyed = false;
      this.room = {
        code,
        name: sanitizeStr(body.name, 42, prev?.name || `Bàn #${code}`),
        hostName: safeHostName,
        hostChampion: sanitizeStr(body.hostChampion, 16, prev?.hostChampion || 'streetman'),
        hostCue: sanitizeStr(body.hostCue, 16, prev?.hostCue || 'classic'),
        hostUserId: sanitizeStr(body.hostUserId, 48, prev?.hostUserId || ''),
        hostIsAdmin,
        hostRankPoints:
          body.hostRankPoints !== undefined && Number.isFinite(Number(body.hostRankPoints))
            ? Math.max(0, Math.min(99_999, Math.floor(Number(body.hostRankPoints))))
            : prev?.hostRankPoints,
        maxPlayers: table.capacity(body.gameMode, body.maxPlayers),
        seats: preSeats,
        spectators: prev?.spectators,
        nextSpecSeq: prev?.nextSpecSeq,
        liveMatch: prev?.liveMatch,
        verifyFailures: prev?.verifyFailures,
        admissions: prev?.admissions,
        isRanked: isInternalRankedUpsert && body.isRanked === true,
        teamSize: isInternalRankedUpsert && body.teamSize === 2 ? 2 : 1,
        rankSettled: prev?.rankSettled ?? false,
        casualSettled: prev?.casualSettled ?? false,
        matchNum: prev?.matchNum ?? 1,
        guestName: prev?.guestName ?? '',
        guestChampion: prev?.guestChampion ?? '',
        hostClientId: incomingCid || prev?.hostClientId || '',
        guestClientId: prev?.guestClientId ?? '',
        hostDisconnectedAt: hasHost ? null : now,
        guestDisconnectedAt: prev?.guestDisconnectedAt ?? null,
        gameMode: validMode(body.gameMode, prev?.gameMode || 'pool8'),
        mapId: table.validMap(body.mapId ?? prev?.mapId),
        clothId: isInternalRankedUpsert && body.isRanked === true
          ? 'navy'
          : table.validCloth(body.clothId ?? prev?.clothId),
        assistLevel: validAssist(body.assistLevel, prev?.assistLevel || 'short'),
        targetScore: Math.max(5, Math.min(50, Number(body.targetScore) || prev?.targetScore || 12)),
        chalkEnabled: isInternalRankedUpsert && body.isRanked === true
          ? true
          : typeof body.chalkEnabled === 'boolean'
          ? body.chalkEnabled
          : prev?.chalkEnabled !== false,
        isPublic: isInternalRankedUpsert ? false : body.isPublic !== false,
        password: sanitizeStr(body.password, 24, prev?.password ?? ''),
        status: prev?.status === 'playing' ? 'playing' : 'waiting',
        players: preSeats?.length || Math.max(1, liveCount || prev?.players || 1),
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
        lastActivityAt: now,
        lastHostAliveAt: now,
      };

      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      await this.scheduleNextAlarm();
      return jsonResponse({ room: this.toPublic(this.room) });
    }

    // 2. Hibernatable Per-Room WebSocket Relay (`/ws?room=CODE&role=host|guest|spectator&cid=...`)
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const code = sanitizeCode(url.searchParams.get('room'));
      const rawRole = url.searchParams.get('role');
      const role: 'host' | 'guest' | 'spectator' =
        rawRole === 'host' ? 'host' : rawRole === 'spectator' ? 'spectator' : 'guest';
      const clientId = sanitizeStr(url.searchParams.get('cid'), 48, '');
      const verifiedUid = sanitizeStr(request.headers.get('X-Verified-Uid'), 48, '');
      const verifiedNet = sanitizeStr(request.headers.get('X-Verified-Net'), 48, '');
      let verifiedName = '';
      try {
        verifiedName = sanitizeStr(decodeURIComponent(request.headers.get('X-Verified-Name') || ''), 22, '');
      } catch {
        verifiedName = '';
      }
      const verifiedRpRaw = request.headers.get('X-Verified-Rp');
      const verifiedRp =
        verifiedRpRaw !== null && Number.isFinite(Number(verifiedRpRaw))
          ? Math.max(0, Math.min(99_999, Math.floor(Number(verifiedRpRaw))))
          : undefined;
      const verifiedAdmin = request.headers.get('X-Verified-Admin') === '1';

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      if (!this.room || this.room.code !== code) {
        if (code) void this.removeFromLobbyDirectory(code);
        this.ctx.acceptWebSocket(server);
        try {
          server.send(
            JSON.stringify({
              __sys: 'peer_closed',
              role: 'host',
              reason: 'Bàn không tồn tại hoặc đã đóng.',
            })
          );
          server.close(1000, 'room_missing');
        } catch {
          // ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      table.initialize(this.room);
      const isSpec = role === 'spectator';
      const returningSeat = !isSpec && Boolean(this.room.seats?.some(s => s.id === clientId));
      const returningSpec = isSpec && Boolean(this.room.spectators?.some(s => s.id === clientId));
      const returning = returningSeat || returningSpec;

      let allowed =
        role === 'host'
          ? clientId === this.room.hostClientId
          : table.canJoin(this.room, clientId, isSpec, verifiedUid || undefined) &&
            (!this.room.password || returning || (this.room.admissions?.[clientId] ?? 0) > Date.now());

      if (allowed && this.room.isRanked) {
        if (isSpec || !verifiedUid) {
          allowed = false;
        } else {
          const seatMatch = this.room.seats?.find((s) => s.id === clientId);
          if (!seatMatch || !seatMatch.userId || seatMatch.userId !== verifiedUid) {
            allowed = false;
          }
        }
      }

      if (!allowed) {
        this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify({__sys:'room_rejected',reason:'Không thể vào bàn.'}));
        server.close(1008,'room_full');
        return new Response(null, { status:101, webSocket:client });
      }
      for (const existing of this.ctx.getWebSockets()) {
        if ((existing.deserializeAttachment() as WsMeta | null)?.clientId === clientId) {
          try { existing.close(1000, 'replaced'); } catch {}
        }
      }
      table.arrive(
        this.room,
        clientId,
        isSpec,
        verifiedUid
          ? {
              id: verifiedUid,
              displayName: verifiedName,
              rankPoints: verifiedRp,
              isAdmin: verifiedAdmin,
            }
          : null
      );
      if (!isSpec && verifiedNet) {
        const arriveSeat = this.room.seats?.find((s) => s.id === clientId);
        if (arriveSeat && !arriveSeat.ipHash) arriveSeat.ipHash = verifiedNet;
      }
      this.ctx.acceptWebSocket(server, [role]);
      server.serializeAttachment({ roomCode: code, role, clientId } satisfies WsMeta);

      const flags = this.getPeerFlags();
      const wsNow = Date.now();
      this.room.lastActivityAt = wsNow;
      if (role === 'host') {
        this.room.hostDisconnectedAt = null;
        this.room.lastHostAliveAt = wsNow;
        if (clientId) this.room.hostClientId = clientId;
        if (this.hallTableWatchers > 0) {
          try {
            server.send(JSON.stringify({ __sys: 'hall_watchers', count: this.hallTableWatchers }));
          } catch {
            // ignore
          }
        }
      } else if (role === 'guest') {
        this.room.guestDisconnectedAt = null;
        if (clientId) {
          this.room.guestClientId = clientId;
          if (this.room.seatDisconnects?.[clientId]) {
            delete this.room.seatDisconnects[clientId];
          }
        }
      }
      this.room.players = this.room.seats!.filter((s) => !s.left).length;
      table.publish(this.room, this.toPublic(this.room), this.endpoints());
      if ((returningSeat || isSpec) && this.room.status === 'playing') {
        table.resyncSeat(this.room, clientId, (pkt: unknown) => {
          try {
            server.send(JSON.stringify(pkt));
          } catch {
            // ignore
          }
        });
      }
      await this.persistRoom(true);
      await this.syncLobbyDirectory();

      if (role === 'spectator') {
        try {
          if (flags.hasHost) {
            server.send(JSON.stringify({ __sys: 'peer_connected', roomCode: code, serverTime: Date.now() }));
          } else {
            server.send(JSON.stringify({ __sys: 'peer_reconnecting', role: 'host' }));
          }
        } catch {
          // ignore
        }
      } else if (flags.hasHost && (flags.hasGuest || flags.spectatorSockets.length > 0)) {
        const notice = JSON.stringify({
          __sys: 'peer_connected',
          roomCode: code,
          serverTime: Date.now(),
        });
        const targets = flags.hasGuest
          ? [...flags.hostSockets, ...flags.guestSockets, ...(role === 'host' ? flags.spectatorSockets : [])]
          : [...flags.spectatorSockets];
        for (const ws of targets) {
          try {
            ws.send(notice);
          } catch {
            // ignore
          }
        }
      } else if (role === 'guest' && !flags.hasHost) {
        try {
          server.send(JSON.stringify({ __sys: 'peer_reconnecting', role: 'host' }));
        } catch {
          // ignore
        }
      }

      await this.scheduleNextAlarm();
      return new Response(null, { status: 101, webSocket: client });
    }

    // 3. Per-room REST endpoints (`/api/rooms/:code[/action]`)
    if (url.pathname === '/internal/room-invite-check' && request.method === 'GET') {
      if (!this.room || this.destroyed) {
        return jsonResponse({ ok: false }, 404);
      }
      const pub = this.toPublic(this.room);
      const fromUid = sanitizeStr(url.searchParams.get('fromUid'), 48, '');
      const fromCid = sanitizeStr(url.searchParams.get('fromCid'), 48, '');
      const grantUid = sanitizeStr(url.searchParams.get('grantUid'), 48, '');
      const isMember = Boolean(
        (fromUid && (this.room.hostUserId === fromUid || this.room.seats?.some((s) => !s.left && s.userId === fromUid))) ||
          (fromCid && (this.room.hostClientId === fromCid || this.room.seats?.some((s) => !s.left && s.id === fromCid)))
      );
      let granted = false;
      if (isMember && grantUid && this.room.password) {
        const now = Date.now();
        const nextInv: Record<string, number> = {};
        for (const [k, exp] of Object.entries(this.room.invitedUids || {})) {
          if (exp > now) nextInv[k] = exp;
        }
        nextInv[grantUid] = now + 90_000;
        this.room.invitedUids = nextInv;
        granted = true;
        await this.persistRoom(true);
      }
      return jsonResponse({
        ok: true,
        isMember,
        granted,
        room: {
          code: pub.code,
          name: pub.name,
          hostName: pub.hostName,
          hostUserId: this.room.hostUserId || '',
          hostClientId: this.room.hostClientId || '',
          gameMode: pub.gameMode,
          mapId: pub.mapId || 'club',
          status: pub.status,
          players: pub.players,
          maxPlayers: pub.maxPlayers,
          hasPassword: pub.hasPassword,
          isRanked: Boolean(this.room.isRanked),
        },
      });
    }

    const m = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
    if (m) {
      const reqCode = sanitizeCode(m[1]);
      const action = m[2] || '';

      if (!action && request.method === 'GET') {
        if (!this.room) {
          if (reqCode) void this.removeFromLobbyDirectory(reqCode);
          return jsonResponse({ error: 'Not found' }, 404);
        }
        return jsonResponse({ room: this.toPublic(this.room) });
      }

      if ((!action && request.method === 'DELETE') || (action === 'close' && request.method === 'POST')) {
        if (!this.room) {
          if (reqCode) void this.removeFromLobbyDirectory(reqCode);
          return jsonResponse({ ok: true });
        }
        const body =
          request.method === 'POST'
            ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
            : {};
        const reqCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        if (this.room.hostClientId && reqCid !== this.room.hostClientId) {
          return jsonResponse({ ok: false, error: 'Chỉ chủ bàn mới có quyền đóng phòng.' }, 403);
        }
        await this.closeRoomAndDestroy('host');
        return jsonResponse({ ok: true });
      }

      if (action === 'leave' && request.method === 'POST') {
        if (!this.room) {
          if (reqCode) void this.removeFromLobbyDirectory(reqCode);
          return jsonResponse({ ok: true });
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const reqCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        if (reqCid) {
          await this.handleVoluntaryLeave(reqCid);
        }
        return jsonResponse({ ok: true });
      }

      if (action === 'verify' && request.method === 'POST') {
        if (!this.room) {
          if (reqCode) void this.removeFromLobbyDirectory(reqCode);
          return jsonResponse({ ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' }, 404);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const cid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        const throttleKey =
          cid || sanitizeStr(request.headers.get('CF-Connecting-IP'), 48, 'anon');
        const now = Date.now();
        const failRec = this.room.verifyFailures?.[throttleKey];
        if (failRec && failRec.resetAt > now && failRec.count >= VERIFY_MAX_FAILURES) {
          return jsonResponse(
            { ok: false, error: 'Nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 30 giây.' },
            429
          );
        }
        table.initialize(this.room);
        const isSameGuestReturning = Boolean(this.room.seats?.some(s => s.id === cid && !s.left));
        const roomFullOrPlaying =
          this.room.status === 'playing' || (this.room.seats?.length ?? 1) >= this.room.maxPlayers;
        const asSpectator = body.spectate === true || (!isSameGuestReturning && roomFullOrPlaying);
        const verifiedInviteUid = sanitizeStr(request.headers.get('X-Verified-Uid'), 48, '');
        const kickedRemSec = table.isKicked(this.room, cid, verifiedInviteUid || undefined);
        if (kickedRemSec > 0) {
          return jsonResponse(
            {
              ok: false,
              error: `Bạn vừa bị mời khỏi phòng. Vui lòng thử lại sau ${kickedRemSec} giây.`,
            },
            403
          );
        }
        if (!table.canJoin(this.room, cid, asSpectator, verifiedInviteUid || undefined)) {
          return jsonResponse(
            {
              ok: false,
              error: asSpectator
                ? 'Phòng đã đạt giới hạn số người xem.'
                : 'Bàn đã đầy hoặc đang chơi.',
            },
            409
          );
        }
        const hasValidInviteGrant =
          Boolean(verifiedInviteUid) &&
          (this.room.invitedUids?.[verifiedInviteUid] ?? 0) > now;
        if (
          this.room.password &&
          !hasValidInviteGrant &&
          String(body.password ?? '').trim() !== this.room.password
        ) {
          const prevCount = failRec && failRec.resetAt > now ? failRec.count : 0;
          this.room.verifyFailures = {
            ...this.room.verifyFailures,
            [throttleKey]: { count: prevCount + 1, resetAt: now + VERIFY_LOCKOUT_MS },
          };
          await this.persistRoom(true);
          return jsonResponse({ ok: false, error: 'Mật khẩu phòng không chính xác.' }, 403);
        }
        if (hasValidInviteGrant && this.room.invitedUids) {
          delete this.room.invitedUids[verifiedInviteUid];
        }
        if (this.room.verifyFailures?.[throttleKey]) {
          delete this.room.verifyFailures[throttleKey];
        }
        this.room.admissions = {...this.room.admissions, [cid]: now + 30000};
        await this.persistRoom(true);
        return jsonResponse({
          ok: true,
          spectate: asSpectator,
          rejoin: !asSpectator && isSameGuestReturning && this.room.status === 'playing',
          room: this.toPublic(this.room),
        });
      }

      if (action === 'heartbeat' && request.method === 'POST') {
        if (!this.room) {
          if (reqCode) void this.removeFromLobbyDirectory(reqCode);
          return jsonResponse({ ok: false }, 404);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const reqCid = sanitizeStr(request.headers.get('X-Client-Id') || body.clientId, 48, '');
        if (this.room.hostClientId && reqCid !== this.room.hostClientId) {
          return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
        }
        await this.applyRoomMetaPatch(body);
        return jsonResponse({ ok: true, room: this.toPublic(this.room) });
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  private async applyRoomMetaPatch(body: Record<string, unknown>) {
    if (!this.room) return;
    if (body.name) this.room.name = sanitizeStr(body.name, 42, this.room.name);
    if (body.hostName) this.room.hostName = sanitizeStr(body.hostName, 24, this.room.hostName);
    if (body.hostChampion) {
      this.room.hostChampion = sanitizeStr(body.hostChampion, 16, this.room.hostChampion);
    }
    if (body.guestName !== undefined) {
      this.room.guestName = sanitizeStr(body.guestName, 24, '');
    }
    if (body.guestChampion !== undefined) {
      this.room.guestChampion = sanitizeStr(body.guestChampion, 16, '');
    }
    if (body.gameMode) {
      this.room.gameMode = validMode(body.gameMode, this.room.gameMode);
    }
    if (body.mapId && !this.room.isRanked) {
      this.room.mapId = table.validMap(body.mapId);
    }
    if (body.assistLevel) {
      this.room.assistLevel = validAssist(body.assistLevel, this.room.assistLevel);
    }
    if (body.targetScore) {
      this.room.targetScore = Math.max(
        5,
        Math.min(50, Number(body.targetScore) || this.room.targetScore)
      );
    }
    if (body.status === 'waiting' || body.status === 'playing') {
      this.room.status = body.status;
    }

    const patchNow = Date.now();
    this.room.lastActivityAt = patchNow;
    this.room.lastHostAliveAt = patchNow;
    const { hasHost, hasGuest, liveCount } = this.getPeerFlags();
    if (hasHost) this.room.hostDisconnectedAt = null;
    this.room.players =
      this.room.seats?.length ??
      (hasGuest
        ? Math.max(2, liveCount)
        : this.room.guestDisconnectedAt !== null && this.room.status === 'playing'
        ? 2
        : 1);

    await this.persistRoom(true);
    await this.syncLobbyDirectory();
    await this.scheduleNextAlarm();
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const byteLen = typeof message === 'string' ? message.length : message.byteLength;
    if (byteLen > MAX_WS_PAYLOAD_BYTES) {
      try {
        ws.close(1009, 'payload_too_large');
      } catch {
        // ignore
      }
      return;
    }

    const now = Date.now();
    let rate = this.wsRateWindows.get(ws);
    if (!rate || now - rate.windowStart >= 1000) {
      rate = { count: 1, windowStart: now };
      this.wsRateWindows.set(ws, rate);
    } else {
      rate.count += 1;
      if (rate.count > WS_RATE_LIMIT_PER_SEC * 2) {
        try {
          ws.close(1008, 'rate_limit_exceeded');
        } catch {
          // ignore
        }
        return;
      }
      if (rate.count > WS_RATE_LIMIT_PER_SEC) {
        return;
      }
    }

    const rawAttach = ws.deserializeAttachment() as Record<string, unknown> | null;
    if (!rawAttach) return;

    // --- Social Hall WebSocket Handler ---
    if (rawAttach.kind === 'hall') {
      if (typeof message !== 'string') return;
      if (message === '{"__sys":"ping"}') {
        try {
          ws.send('{"__sys":"pong"}');
        } catch {
          // ignore
        }
        return;
      }
      if (!message.startsWith('{"__sys":')) return;
      try {
        const sys = JSON.parse(message) as Record<string, unknown>;
        const cid = String(rawAttach.cid || '');
        if (this.hallId) this.ensureHallInitialized(this.hallId);
        else if (typeof rawAttach.hallId === 'string') this.ensureHallInitialized(rawAttach.hallId);

        if (sys.__sys === 'hall_pose') {
          const x = Number(sys.x);
          const z = Number(sys.z);
          const yaw = Number(sys.yaw);
          const speed = Number(sys.speed);
          const seatChair = typeof sys.seatChair === 'number' ? Math.trunc(sys.seatChair) : -1;
          if (!Number.isFinite(x) || !Number.isFinite(z)) return;
          rawAttach.x = Math.max(-25, Math.min(25, x));
          rawAttach.z = Math.max(-25, Math.min(25, z));
          rawAttach.yaw = Number.isFinite(yaw) ? yaw : 0;
          rawAttach.speed = Number.isFinite(speed) ? Math.max(0, Math.min(6, speed)) : 0;
          rawAttach.seatChair = Math.max(-1, Math.min(32, seatChair));
          const aimTable = typeof sys.aimTable === 'number' ? Math.trunc(sys.aimTable) : -1;
          if (aimTable >= 0 && aimTable <= 3) {
            const aimAngle = Number(sys.aimAngle);
            const elev = Number(sys.elev);
            const pull = Number(sys.pull);
            const tipX = Number(sys.tipX);
            const tipY = Number(sys.tipY);
            rawAttach.aimTable = aimTable;
            rawAttach.aimAngle = Number.isFinite(aimAngle) ? aimAngle : 0;
            rawAttach.elev = Number.isFinite(elev) ? Math.max(4, Math.min(65, elev)) : 5;
            rawAttach.pull = Number.isFinite(pull) ? Math.max(0, Math.min(1, pull)) : 0;
            rawAttach.tipX = Number.isFinite(tipX) ? Math.max(-0.85, Math.min(0.85, tipX)) : 0;
            rawAttach.tipY = Number.isFinite(tipY) ? Math.max(-0.85, Math.min(0.85, tipY)) : 0;
          } else {
            rawAttach.aimTable = -1;
          }
          ws.serializeAttachment(rawAttach);
          this.hallDirtyPoseCids.add(cid);
          this.scheduleHallPoseFlush();
          return;
        }
        if (sys.__sys === 'hall_near') {
          const prevNear = typeof rawAttach.nearTable === 'number' ? rawAttach.nearTable : -1;
          const nextNear =
            typeof sys.table === 'number' && sys.table >= 0 && sys.table <= 3
              ? Math.trunc(sys.table)
              : -1;
          if (prevNear !== nextNear) {
            rawAttach.nearTable = nextNear;
            ws.serializeAttachment(rawAttach);
            if (prevNear >= 0) this.notifyLinkedTableWatchers(prevNear);
            if (nextNear >= 0) this.notifyLinkedTableWatchers(nextNear);
          }
          return;
        }
        if (sys.__sys === 'hall_emote') {
          const eid = String(sys.emoteId || '');
          if (!['laugh', 'clap', 'jump', 'wave', 'flex', 'shrug', 'cue_flex'].includes(eid)) return;
          this.broadcastHallJson({ __sys: 'hall_emote', cid, emoteId: eid }, ws);
          return;
        }
        if (sys.__sys === 'hall_cue') {
          const nextCue = validHallCue(sys.cue);
          rawAttach.cue = nextCue;
          ws.serializeAttachment(rawAttach);
          this.broadcastHallJson({ __sys: 'hall_cue', cid, cue: nextCue }, ws);
          return;
        }
        if (sys.__sys === 'hall_chat') {
          const lastAt = this.hallChatRate.get(cid) || 0;
          if (now - lastAt < 1200) return;
          const cleanText = sanitizeStr(sys.text, 60, '').replace(/[\r\n\t<>]/g, ' ').trim();
          if (!cleanText) return;
          this.hallChatRate.set(cid, now);
          this.broadcastHallJson({
            __sys: 'hall_chat',
            cid,
            name: String(rawAttach.name || 'Cơ thủ'),
            isAdmin: Boolean(rawAttach.isAdmin),
            isCoAdmin: Boolean(rawAttach.isCoAdmin),
            isVerified: Boolean(rawAttach.isVerified),
            text: cleanText,
            ts: now,
          });
          return;
        }
        if (sys.__sys === 'hall_table_config') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl || tbl.status === 'playing') return;
          if (tbl.players.length > 0 && tbl.players[0].cid && tbl.players[0].cid !== cid) return;
          tbl.gameMode = validMode(sys.gameMode, tbl.gameMode);
          tbl.assistLevel = validAssist(sys.assistLevel, tbl.assistLevel);
          if (typeof sys.targetScore === 'number' && Number.isFinite(sys.targetScore)) {
            tbl.targetScore = Math.max(5, Math.min(50, Math.round(sys.targetScore)));
          }
          if (typeof sys.chalkEnabled === 'boolean') {
            tbl.chalkEnabled = sys.chalkEnabled;
          }
          tbl.balls = undefined;
          tbl.matchState = undefined;
          void this.persistHallState();
          this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl, configChanged: true });
          return;
        }
        if (sys.__sys === 'hall_table_join') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl) return;
          // Already seated at this table -> just acknowledge
          const already = tbl.players.findIndex((p) => p.cid === cid);
          if (already >= 0) {
            ws.send(JSON.stringify({ __sys: 'hall_table_joined', table: tbl, seat: already }));
            return;
          }
          if (tbl.players.length >= 2) {
            ws.send(JSON.stringify({ __sys: 'hall_callout', table: idx, text: 'Bàn đã đủ 2 người — bạn có thể đứng ngay cạnh xem trực tiếp.' }));
            return;
          }
          // Leave any other table first
          this.clearHallDisconnectTimer(cid);
          this.removeCidFromHallTables(cid);
          const seatIdx = tbl.players.length;
          const visitorUid = typeof rawAttach.uid === 'string' && rawAttach.uid ? rawAttach.uid : undefined;
          tbl.players.push({
            cid,
            ...(visitorUid ? { uid: visitorUid } : {}),
            name: String(rawAttach.name || 'Cơ thủ'),
            champion: String(rawAttach.champion || 'redflame'),
            cue: String(rawAttach.cue || 'classic'),
            score: 0,
            ready: true,
            isAdmin: Boolean(rawAttach.isAdmin),
          });
          if (tbl.players.length === 1) {
            tbl.status = 'solo';
            tbl.activePlayerIndex = 0;
            tbl.balls = undefined;
            tbl.matchState = undefined;
            tbl.casualSettled = false;
            tbl.shotCount = 0;
            tbl.lastSettledShotSeq = 0;
          } else {
            tbl.status = 'playing';
            tbl.activePlayerIndex = 0;
            tbl.players.forEach((p) => { p.score = 0; });
            tbl.balls = undefined;
            tbl.matchState = undefined;
            tbl.calloutText = '';
            tbl.calloutUntil = 0;
            tbl.matchNum = (Number(tbl.matchNum) || 0) + 1;
            tbl.matchStartedAt = Date.now();
            tbl.shotCount = 0;
            tbl.lastSettledShotSeq = 0;
            tbl.casualSettled = false;
          }
          rawAttach.nearTable = idx;
          ws.serializeAttachment(rawAttach);
          void this.persistHallState();
          this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl });
          ws.send(JSON.stringify({ __sys: 'hall_table_joined', table: tbl, seat: seatIdx }));
          if (tbl.status === 'playing') {
            this.broadcastHallTableNear(idx, { __sys: 'hall_table_start', table: tbl }, ws);
          }
          this.pushHallStatsToLobby();
          return;
        }
        if (sys.__sys === 'hall_table_leave') {
          this.clearHallDisconnectTimer(cid);
          this.removeCidFromHallTables(cid);
          ws.send(JSON.stringify({ __sys: 'hall_table_left' }));
          return;
        }
        if (sys.__sys === 'hall_table_shot') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl) return;
          const seatIdx = tbl.players.findIndex((p) => p.cid === cid);
          if (seatIdx < 0) return;
          if (tbl.status === 'playing' && tbl.activePlayerIndex !== seatIdx) return;
          tbl.shotCount = (Number(tbl.shotCount) || 0) + 1;
          void this.persistHallState();
          this.broadcastHallTableNear(
            idx,
            {
              __sys: 'hall_table_shot',
              table: idx,
              shooterSeat: seatIdx,
              shooterCid: cid,
              shotSeq: tbl.shotCount,
              params: sys.params,
              ballsBefore: sys.ballsBefore,
            },
            ws
          );
          return;
        }
        if (sys.__sys === 'hall_table_settled') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl) return;
          const seatIdx = tbl.players.findIndex((p) => p.cid === cid);
          if (seatIdx < 0) return;
          const isTimeout = sys.isTimeout === true;
          const isFallback = sys.fallback === true;
          const reqShotSeq = typeof sys.shotSeq === 'number' && sys.shotSeq > 0 ? Math.trunc(sys.shotSeq) : 0;
          if (isTimeout) {
            if (tbl.status === 'playing' && tbl.activePlayerIndex !== seatIdx) return;
            tbl.shotCount = (Number(tbl.shotCount) || 0) + 1;
          } else if (isFallback) {
            if ((tbl.lastSettledShotSeq || 0) >= (tbl.shotCount || 0)) return;
          } else if (reqShotSeq > 0 && reqShotSeq <= (tbl.lastSettledShotSeq || 0)) {
            return;
          }
          tbl.lastSettledShotSeq = tbl.shotCount || 0;
          if (Array.isArray(sys.balls)) {
            tbl.balls = (sys.balls as Array<{ id: number; x: number; y: number; z: number; pocketed?: boolean }>).slice(0, 16);
          }
          if (Array.isArray(sys.scores)) {
            (sys.scores as number[]).forEach((sc, i) => {
              if (tbl.players[i]) tbl.players[i].score = Math.max(0, Math.floor(Number(sc) || 0));
            });
          }
          if (typeof sys.activePlayerIndex === 'number') {
            tbl.activePlayerIndex = Math.max(0, Math.min(Math.max(0, tbl.players.length - 1), Math.trunc(sys.activePlayerIndex)));
          }
          if (sys.matchState !== undefined) {
            tbl.matchState = sys.matchState;
          }
          void this.persistHallState();
          this.broadcastHallJson({
            __sys: 'hall_table_update',
            table: tbl,
            settled: true,
            settledByCid: cid,
            shotSeq: tbl.shotCount || 0,
          });
          const ms = tbl.matchState as { gameOver?: boolean; winnerIndex?: number; shotCount?: number; players?: Array<{ highRun?: number }> } | null;
          if (tbl.status === 'playing' && !tbl.casualSettled && ms?.gameOver === true && typeof ms.winnerIndex === 'number') {
            void this.settleWorkerHallTable(tbl, ms.winnerIndex, -1, ms);
          }
          return;
        }
        if (sys.__sys === 'hall_table_chalk') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl) return;
          const seatIdx = tbl.players.findIndex((p) => p.cid === cid);
          if (seatIdx < 0) return;
          const cubeIndex = sys.cubeIndex === 1 ? 1 : 0;
          let validNextSpot: { x: number; z: number; yaw: number; uses: number } | undefined;
          if (sys.nextSpot && typeof sys.nextSpot === 'object') {
            const ns = sys.nextSpot as { x?: unknown; z?: unknown; yaw?: unknown; uses?: unknown };
            const nx = Number(ns.x);
            const nz = Number(ns.z);
            const nyaw = Number(ns.yaw) || 0;
            const nuses = Math.max(0, Math.min(2, Math.trunc(Number(ns.uses) || 0)));
            if (Number.isFinite(nx) && Number.isFinite(nz) && Math.abs(nx) <= 1.7 && Math.abs(nz) <= 1.0) {
              validNextSpot = {
                x: Math.round(nx * 1000) / 1000,
                z: Math.round(nz * 1000) / 1000,
                yaw: Math.round(nyaw * 1000) / 1000,
                uses: nuses,
              };
            }
          }
          const ms = tbl.matchState as {
            players?: Array<{ chalkCharges?: number; noChalkStreak?: number }>;
            chalkSpot?: { x: number; z: number; yaw: number; uses?: number } | null;
            chalkSpots?: Array<{ x: number; z: number; yaw: number; uses?: number }>;
          } | undefined;
          if (ms?.players?.[seatIdx]) {
            ms.players[seatIdx].chalkCharges = 3;
            ms.players[seatIdx].noChalkStreak = 0;
            if (validNextSpot) {
              const spots = Array.isArray(ms.chalkSpots) && ms.chalkSpots.length >= 2
                ? ms.chalkSpots.slice(0, 2).map((s) => ({ ...s }))
                : [{ ...(ms.chalkSpot || validNextSpot) }, { ...validNextSpot }];
              spots[cubeIndex] = { ...validNextSpot };
              ms.chalkSpots = spots;
              ms.chalkSpot = { ...spots[0] };
            }
            void this.persistHallState();
          }
          this.broadcastHallTableNear(
            idx,
            {
              __sys: 'hall_table_chalk',
              table: idx,
              seat: seatIdx,
              cid,
              cubeIndex,
              ...(validNextSpot ? { nextSpot: validNextSpot } : {}),
            },
            ws
          );
          return;
        }
        if (sys.__sys === 'hall_table_place_ball') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl || !tbl.players.some((p) => p.cid === cid)) return;
          this.broadcastHallTableNear(
            idx,
            {
              __sys: 'hall_table_place_ball',
              table: idx,
              x: Number(sys.x) || 0,
              z: Number(sys.z) || 0,
              cueBallId: Number(sys.cueBallId) || 0,
            },
            ws
          );
          return;
        }
        if (sys.__sys === 'hall_table_rematch') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl || !tbl.players.some((p) => p.cid === cid)) return;
          tbl.players.forEach((p) => { p.score = 0; });
          tbl.activePlayerIndex = 0;
          tbl.balls = undefined;
          tbl.matchState = undefined;
          tbl.matchNum = (Number(tbl.matchNum) || 0) + 1;
          tbl.matchStartedAt = Date.now();
          tbl.shotCount = 0;
          tbl.lastSettledShotSeq = 0;
          tbl.casualSettled = false;
          void this.persistHallState();
          this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl });
          this.broadcastHallTableNear(idx, { __sys: 'hall_table_start', table: tbl });
          return;
        }
        if (sys.__sys === 'hall_table_callout') {
          const idx = Math.trunc(Number(sys.table));
          if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
          const tbl = this.hallTables[idx];
          if (!tbl || tbl.status === 'playing') return;
          const lastCallout = this.hallCalloutRate.get(idx) || 0;
          if (now - lastCallout < 20_000) return;
          this.hallCalloutRate.set(idx, now);
          const modeLabels: Record<string, string> = {
            pool8: '8 bi',
            pool9: '9 bi',
            libre: 'Líp',
            carom3c: '3 băng',
          };
          const modeLbl = modeLabels[tbl.gameMode] || tbl.gameMode;
          const sender = String(rawAttach.name || 'Cơ thủ');
          tbl.calloutText = `${sender} hô kèo · Bàn ${idx + 1} (${modeLbl})`;
          tbl.calloutUntil = now + 18_000;
          this.broadcastHallJson({ __sys: 'hall_table_update', table: tbl });
          this.broadcastHallJson({
            __sys: 'hall_callout',
            table: idx,
            text: tbl.calloutText,
            until: tbl.calloutUntil,
          });
          return;
        }
      } catch {
        // ignore malformed hall control frame
      }
      return;
    }

    const meta = rawAttach as unknown as WsMeta;

    if (typeof message !== 'string' || !this.room) return;
    if (!message.startsWith('{"__sys":')) {
      this.room.updatedAt = now;
      this.room.lastActivityAt = now;
      if (meta.role === 'host') {
        this.room.lastHostAliveAt = now;
      }
      const peers = this.endpoints();
      if (table.route(this.room, meta.clientId, message, peers)) {
        table.publish(this.room, this.toPublic(this.room), peers);
        const lm = this.room.liveMatch as {
          match?: {
            gameOver?: boolean;
            winnerIndex?: number | null;
            shotCount?: number;
            players?: Array<{ highRun?: number }>;
          };
          shotCount?: number;
        } | null;
        if (lm?.match?.gameOver && typeof lm.match.winnerIndex === 'number') {
          if (this.room.isRanked && !this.room.rankSettled) {
            void this.settleRankedOutcome({
              winnerSeat: lm.match.winnerIndex,
              matchState: lm.match,
            });
          } else if (!this.room.isRanked && !this.room.casualSettled) {
            void this.settleCasualOutcome({
              winnerSeat: lm.match.winnerIndex,
              matchState: lm.match,
            });
          }
        }
        void this.persistRoom(true);
        void this.syncLobbyDirectory();
      } else if (now - this.lastSqlFlushAt >= SQL_FLUSH_INTERVAL_MS) {
        void this.persistRoom(false);
      }
      // Ultra-light <5m Hall live-ball relay: ONLY fires when a visitor in the parent Hall is within 5m of this table!
      if (
        this.hallTableWatchers > 0 &&
        now - this.lastHallBallsPushAt >= 180 &&
        message.includes('"live_balls"')
      ) {
        const parsedHall = parseHallTableCode(this.room.code);
        if (parsedHall) {
          try {
            const pkt = JSON.parse(message) as { type?: string; balls?: Array<number[]> };
            if (pkt.type === 'live_balls' && Array.isArray(pkt.balls)) {
              this.lastHallBallsPushAt = now;
              const compact = pkt.balls.map((t) => ({
                id: Number(t[0]) || 0,
                x: Math.round((Number(t[1]) || 0) * 1000) / 1000,
                y: Math.round((Number(t[2]) || 0) * 1000) / 1000,
                z: Math.round((Number(t[3]) || 0) * 1000) / 1000,
                pocketed: ((Number(t[14]) || 0) & 1) !== 0,
              }));
              const hallStub = this.env.GAME_ROOM.get(
                this.env.GAME_ROOM.idFromName(`HALL_${parsedHall.hallId.toUpperCase()}`)
              );
              void hallStub
                .fetch('https://hall.internal/internal/hall-table-balls', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    hallId: parsedHall.hallId,
                    tableIndex: parsedHall.tableIndex,
                    balls: compact,
                  }),
                })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => {
                  const res = d as { watchers?: number } | null;
                  if (res && typeof res.watchers === 'number') {
                    this.setHallTableWatchers(res.watchers);
                  }
                })
                .catch(() => {});
            }
          } catch {
            // ignore
          }
        }
      }
      return;
    }

    try {
      const sys = JSON.parse(message) as Record<string, unknown>;
      if (sys.__sys === 'ping') {
        ws.send('{"__sys":"pong"}');
        return;
      }
      if (sys.__sys === 'time_ping') {
        if (meta.role === 'host') {
          this.room.lastHostAliveAt = now;
        }
        ws.send(JSON.stringify({ __sys: 'time_pong', t0: sys.t0, ts: Date.now() }));
        return;
      }
      if (sys.__sys === 'leave') {
        void this.handleVoluntaryLeave(meta.clientId);
        return;
      }
      if (sys.__sys === 'kick_seat' && meta.role === 'host') {
        const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
        void this.handleKickSeat(meta, seatIdx, { isAfkAutoKick: false });
        return;
      }
      if (sys.__sys === 'seat_afk_warn' && meta.role === 'host') {
        const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
        const warnings = typeof sys.warnings === 'number' ? Math.max(0, Math.min(5, Math.trunc(sys.warnings))) : 0;
        if (this.room.seats && seatIdx >= 0 && seatIdx < this.room.seats.length) {
          this.room.seats[seatIdx].afkWarnings = warnings;
          table.publish(this.room, this.toPublic(this.room), this.endpoints());
          void this.persistRoom(false);
        }
        return;
      }
      if (sys.__sys === 'afk_kick' && meta.role === 'host') {
        const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
        void this.handleKickSeat(meta, seatIdx, {
          isAfkAutoKick: true,
          reason: 'Bạn đã bị rời phòng do AFK 2 lượt liên tiếp.',
        });
        return;
      }
      if (sys.__sys === 'room_meta' && meta.role === 'host') {
        void this.applyRoomMetaPatch(sys);
        return;
      }
      if (sys.__sys === 'rtc_signal') {
        if (byteLen > 16_384) return;
        if (meta.role !== 'host' && meta.role !== 'guest') return;
        const sigType = typeof sys.sigType === 'string' ? sys.sigType : '';
        if (sigType !== 'offer' && sigType !== 'answer' && sigType !== 'ice' && sigType !== 'reset') {
          return;
        }
        if ((this.room.seats?.length ?? 0) > 2) return;
        const targetRole = meta.role === 'host' ? 'guest' : 'host';
        const targetSockets = this.ctx.getWebSockets(targetRole);
        if (targetSockets.length !== 1) return;
        const relay = JSON.stringify({
          __sys: 'rtc_signal',
          sigType,
          gen: typeof sys.gen === 'number' && Number.isFinite(sys.gen) ? Math.trunc(sys.gen) : 0,
          sdp: typeof sys.sdp === 'string' ? sys.sdp.slice(0, 12_000) : undefined,
          candidate:
            sys.candidate && typeof sys.candidate === 'object' ? sys.candidate : undefined,
        });
        try {
          targetSockets[0].send(relay);
        } catch {
          // ignore
        }
        return;
      }
    } catch {
      // ignore malformed control frame
    }
  }

  private async handleWsLeave(ws: WebSocket) {
    this.wsRateWindows.delete(ws);
    const rawAttach = ws.deserializeAttachment() as Record<string, unknown> | null;
    if (rawAttach?.kind === 'hall') {
      const cid = String(rawAttach.cid || '');
      const prevNear = typeof rawAttach.nearTable === 'number' ? rawAttach.nearTable : -1;
      // Ignore superseded socket close when same cid already reconnected in another socket
      if (cid && this.hasLiveHallSocketForCid(cid, ws)) {
        if (prevNear >= 0) this.notifyLinkedTableWatchers(prevNear, ws);
        return;
      }
      this.hallChatRate.delete(cid);
      this.hallDirtyPoseCids.delete(cid);
      const remainingSockets = this.getHallSockets(ws);
      if (cid) {
        this.broadcastHallJson({ __sys: 'hall_leave', cid }, ws);
        const playingTbl = this.hallTables.find(
          (t) => t.status === 'playing' && t.players.some((p) => p.cid === cid)
        );
        if (playingTbl && remainingSockets.length > 0) {
          this.clearHallDisconnectTimer(cid);
          const pName =
            playingTbl.players.find((p) => p.cid === cid)?.name || String(rawAttach.name || 'Cơ thủ');
          this.broadcastHallTableNear(
            playingTbl.index,
            {
              __sys: 'hall_callout',
              table: playingTbl.index,
              text: `${pName} tạm mất kết nối — giữ bàn 12 giây...`,
            },
            ws
          );
          const timer = setTimeout(() => {
            this.hallDisconnectTimers.delete(cid);
            if (!this.hasLiveHallSocketForCid(cid)) {
              this.removeCidFromHallTables(cid);
            }
          }, HALL_RECONNECT_GRACE_MS);
          this.hallDisconnectTimers.set(cid, timer);
        } else {
          this.clearHallDisconnectTimer(cid);
          this.removeCidFromHallTables(cid, ws);
          if (remainingSockets.length === 0 && this.hallDisconnectTimers.size > 0) {
            for (const [pendingCid, t] of [...this.hallDisconnectTimers.entries()]) {
              clearTimeout(t);
              this.hallDisconnectTimers.delete(pendingCid);
              this.removeCidFromHallTables(pendingCid, ws);
            }
          }
        }
      }
      if (prevNear >= 0) this.notifyLinkedTableWatchers(prevNear, ws);
      this.pushHallStatsToLobby(ws);
      return;
    }
    const meta = rawAttach as unknown as WsMeta | null;
    if (!meta || !this.room) return;
    if (this.voluntaryLeavers.has(meta.clientId)) return;
    if (this.room.seats?.some((s) => s.id === meta.clientId && s.left)) return;

    const sameRoleRemaining = this.ctx.getWebSockets(meta.role).filter((s) => s !== ws);
    if (sameRoleRemaining.some(peer => (peer.deserializeAttachment() as WsMeta)?.clientId === meta.clientId)) return;

    if (meta.role === 'spectator') {
      table.depart(this.room, meta.clientId);
      table.publish(this.room, this.toPublic(this.room), this.endpoints(ws));
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      return;
    }

    if (meta.role === 'guest' && this.room.status === 'waiting' && !this.room.isRanked) {
      table.depart(this.room, meta.clientId);
      table.publish(this.room, this.toPublic(this.room), this.endpoints(ws));
      await this.persistRoom(true);
      await this.syncLobbyDirectory();
      return;
    }

    const graceMs =
      meta.role === 'host'
        ? this.room.status === 'playing'
          ? HOST_PLAYING_GRACE_MS
          : HOST_WAITING_GRACE_MS
        : this.room.status === 'playing'
        ? GUEST_PLAYING_GRACE_MS
        : GUEST_WAITING_GRACE_MS;
    const noticeMsg = JSON.stringify({ __sys: 'peer_reconnecting', role: meta.role, graceMs });
    const recipients =
      meta.role === 'host'
        ? [...this.ctx.getWebSockets('guest'), ...this.ctx.getWebSockets('spectator')].filter(
            (s) => s !== ws && s.readyState === 1
          )
        : [
            ...this.ctx.getWebSockets('host'),
            ...this.ctx.getWebSockets('guest'),
            ...this.ctx.getWebSockets('spectator'),
          ].filter((s) => s !== ws && s.readyState === 1);
    for (const peer of recipients) {
      try {
        peer.send(noticeMsg);
      } catch {
        // ignore
      }
    }

    const now = Date.now();
    if (meta.role === 'host') {
      this.room.hostDisconnectedAt = now;
    } else {
      this.room.guestDisconnectedAt = now;
      this.room.seatDisconnects = { ...(this.room.seatDisconnects || {}), [meta.clientId]: now };
      if (this.room.status !== 'playing' && !this.room.isRanked) {
        this.room.players = this.room.seats?.filter((s) => !s.left).length ?? 1;
      }
    }

    await this.persistRoom(true);
    const otherPeersLeft = this.ctx.getWebSockets().filter((s) => s !== ws && s.readyState === 1).length;
    if (
      (meta.role === 'guest' && this.room.status !== 'playing') ||
      (meta.role === 'host' && this.room.status !== 'playing' && otherPeersLeft === 0)
    ) {
      await this.syncLobbyDirectory(false, ws);
    }
    await this.scheduleNextAlarm(ws);
  }

  webSocketClose(ws: WebSocket, code?: number) {
    try {
      ws.close(typeof code === 'number' && code >= 1000 ? code : 1000, 'closed');
    } catch {
      // ignore
    }
    return this.handleWsLeave(ws);
  }

  webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, 'error');
    } catch {
      // ignore
    }
    return this.handleWsLeave(ws);
  }
}
