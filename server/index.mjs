import * as table from './table.mjs';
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
} from './hallProtocol.mjs';
import { applySecurityHeaders } from './securityHeaders.mjs';
import { DiscordInviteDispatcher } from './discordInvite.mjs';
import {
  MAX_CONCURRENT_ACCOUNTS_PER_IP,
  MAX_CONCURRENT_SOCKETS_PER_IP,
  RANK_MIN_MATCH_DURATION_MS,
  RANK_MIN_VALID_SHOTS,
  isAllowedHttpOrigin,
  isReservedAdminDisplayName,
} from './rankRules.mjs';
import {
  areUsersBlocked,
  extractHttpClientIp,
  getHallAdminPolicy,
  getIncomingFriendCount,
  getResolvedDiscordWebhookUrl,
  getUserBrief,
  getUserSummaryForQueue,
  handleAuthOrProfileApi,
  inspectNetwork,
  isDiscordInviteEnabled,
  persistLastActivity,
  resolveWsAuthUser,
  settleCasualMatch,
  settleRankedMatch,
  touchUserNetwork,
} from './profileStore.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';

const DISCORD_DISPATCHER = new DiscordInviteDispatcher();
const PUBLIC_SITE_URL = process.env.PUBLIC_SITE_URL || 'https://gitro.gitrohub.workers.dev';
const ROOM_IDLE_TTL_MS = 60_000;
const HOST_SOLO_WAITING_GRACE_MS = 15_000;
const HOST_WAITING_GRACE_MS = 35_000;
const HOST_PLAYING_GRACE_MS = 25_000;
const GUEST_WAITING_GRACE_MS = 15_000;
const GUEST_PLAYING_GRACE_MS = 25_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 12_000;
const WAITING_ROOM_MAX_IDLE_MS = 8 * 60_000;
const PLAYING_ROOM_MAX_IDLE_MS = 15 * 60_000;
const MAX_WS_PAYLOAD_BYTES = 65_536; // 64 KB safety cap
const WS_RATE_LIMIT_PER_SEC = 90;
const VERIFY_MAX_FAILURES = 5;
const VERIFY_LOCKOUT_MS = 30_000;

/** @type {Map<string, any>} */
const rooms = new Map();

/** @type {Map<string, Set<{ socket: any, role: string, roomCode: string, clientId: string }>>} */
const wsRooms = new Map();

/** @type {Set<any>} */
const lobbyWatchers = new Set();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.fbx': 'application/octet-stream',
  '.dae': 'application/xml; charset=utf-8',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.dae',
  '.obj',
  '.mtl',
  '.txt',
]);

function sanitizeStr(val, maxLen = 40, fallback = '') {
  const s = String(val ?? '').replace(/[\r\n\t<>]/g, '').trim();
  return (s || fallback).slice(0, maxLen);
}

function sanitizeCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

function getRoomPeerFlags(code) {
  const peers = wsRooms.get(code);
  if (!peers || peers.size === 0) {
    return {
      hasHost: false,
      hasGuest: false,
      hasSpectator: false,
      liveCount: 0,
      totalLiveCount: 0,
      hostClientId: '',
      guestClientId: '',
    };
  }
  let hasHost = false;
  let hasGuest = false;
  let hasSpectator = false;
  let playerLiveCount = 0;
  let hostClientId = '';
  let guestClientId = '';
  for (const p of peers) {
    if (p.role === 'host') {
      hasHost = true;
      playerLiveCount += 1;
      hostClientId = p.clientId || '';
    } else if (p.role === 'guest') {
      hasGuest = true;
      playerLiveCount += 1;
      guestClientId = p.clientId || '';
    } else if (p.role === 'spectator') {
      hasSpectator = true;
    }
  }
  return {
    hasHost,
    hasGuest,
    hasSpectator,
    liveCount: playerLiveCount,
    totalLiveCount: peers.size,
    hostClientId,
    guestClientId,
  };
}

function toPublicRoom(r) {
  const { liveCount } = getRoomPeerFlags(r.code);
  const effectivePlayers = liveCount > 0 ? Math.max(liveCount, r.guestDisconnectedAt ? 2 : 1) : r.players;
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
    isPublic: Boolean(r.isPublic),
    hasPassword: Boolean(r.password),
    status: r.status === 'playing' ? 'playing' : 'waiting',
    players: r.seats?.length ?? effectivePlayers,
    maxPlayers: r.maxPlayers ?? 2,
    spectators: r.spectators?.length ?? 0,
    isRanked: Boolean(r.isRanked),
    teamSize: r.teamSize === 2 ? 2 : 1,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const rankQueues = { '1v1': [], '2v2': [] };
const rankParties = new Map();

function canOpposeInRank(teamA, teamB) {
  const allowSameIp = process.env.ALLOW_SAME_IP_RANK === '1';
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

function pickTeamsFor2v2(units) {
  const duos = [];
  const solos = [];
  for (let i = 0; i < units.length; i++) {
    if (units[i].members.length === 2) duos.push(i);
    else if (units[i].members.length === 1) solos.push(i);
  }
  for (let a = 0; a < duos.length; a++) {
    for (let b = a + 1; b < duos.length; b++) {
      const tA = [...units[duos[a]].members];
      const tB = [...units[duos[b]].members];
      if (canOpposeInRank(tA, tB)) {
        return { used: [duos[a], duos[b]], teamA: tA, teamB: tB };
      }
    }
  }
  for (const d of duos) {
    const tA = [...units[d].members];
    for (let s1 = 0; s1 < solos.length; s1++) {
      for (let s2 = s1 + 1; s2 < solos.length; s2++) {
        const tB = [units[solos[s1]].members[0], units[solos[s2]].members[0]];
        if (tB[0].uid !== tB[1].uid && canOpposeInRank(tA, tB)) {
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
            if (tB[0].uid !== tB[1].uid && canOpposeInRank(tA, tB)) {
              return { used: [solos[i], solos[j], rem[k], rem[l]], teamA: tA, teamB: tB };
            }
          }
        }
      }
    }
  }
  return null;
}

function serializeRankParty(party) {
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

function broadcastRankPartyState(party) {
  const payload = { __sys: 'rank_party_state', party: serializeRankParty(party) };
  for (const m of party.members) {
    if (!m.socket.destroyed) sendWsJSON(m.socket, payload);
  }
}

function findRankPartyBySocketOrUid(sock, uid) {
  for (const party of rankParties.values()) {
    if (party.members.some((m) => (sock && m.socket === sock) || (uid && m.uid === uid))) {
      return party;
    }
  }
  return null;
}

function countQueuedPlayers(mode) {
  let total = 0;
  for (const u of rankQueues[mode]) total += u.members.length;
  return total;
}

function removePartyFromRankQueues(partyCode) {
  if (!partyCode) return;
  const removed = [];
  rankQueues['2v2'] = rankQueues['2v2'].filter((u) => {
    if (u.partyCode === partyCode) {
      removed.push(u);
      return false;
    }
    return true;
  });
  if (removed.length > 0) {
    for (const u of removed) {
      for (const m of u.members) {
        if (!m.socket.destroyed) {
          sendWsJSON(m.socket, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
        }
      }
    }
    broadcastRankQueueState('2v2');
  }
}

function leaveRankParty(sock, uid) {
  for (const [code, party] of [...rankParties.entries()]) {
    const had = party.members.some((m) => (sock && m.socket === sock) || (uid && m.uid === uid));
    if (!had) continue;
    removePartyFromRankQueues(code);
    party.members = party.members.filter(
      (m) => (!sock || m.socket !== sock) && (!uid || m.uid !== uid) && !m.socket.destroyed
    );
    if (party.members.length === 0) {
      rankParties.delete(code);
    } else {
      broadcastRankPartyState(party);
    }
  }
}

function removeFromRankQueues(sock, uid, notifyPeers = false) {
  for (const mode of ['1v1', '2v2']) {
    const prev = countQueuedPlayers(mode);
    const removed = [];
    rankQueues[mode] = rankQueues[mode].filter((u) => {
      const hit = u.members.some((m) => (sock && m.socket === sock) || (uid && m.uid === uid));
      const allAlive = u.members.every((m) => !m.socket.destroyed);
      if (hit || !allAlive) {
        removed.push(u);
        return false;
      }
      return true;
    });
    if (notifyPeers && removed.length > 0) {
      for (const u of removed) {
        for (const m of u.members) {
          if ((!sock || m.socket !== sock) && (!uid || m.uid !== uid) && !m.socket.destroyed) {
            sendWsJSON(m.socket, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
          }
        }
      }
    }
    if (countQueuedPlayers(mode) !== prev) {
      broadcastRankQueueState(mode);
    }
  }
}

function broadcastRankQueueState(mode) {
  const q = rankQueues[mode];
  const msg = {
    __sys: 'rank_queue_state',
    queued: true,
    mode,
    queueCount: countQueuedPlayers(mode),
    needed: mode === '2v2' ? 4 : 2,
  };
  for (const unit of q) {
    for (const entry of unit.members) {
      if (!entry.socket.destroyed) sendWsJSON(entry.socket, msg);
    }
  }
}

function tryFormRankMatch(mode) {
  rankQueues[mode] = rankQueues[mode].filter((u) => {
    const allAlive = u.members.every((m) => !m.socket.destroyed);
    if (!allAlive) {
      for (const m of u.members) {
        if (!m.socket.destroyed) {
          sendWsJSON(m.socket, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
        }
      }
    }
    return allAlive;
  });
  const needed = mode === '2v2' ? 4 : 2;
  const q = rankQueues[mode];
  let matchedUnits = [];
  let group = [];
  if (mode === '1v1') {
    if (q.length < 2) {
      broadcastRankQueueState(mode);
      return;
    }
    let foundPair = null;
    for (let i = 0; i < q.length && !foundPair; i++) {
      for (let j = i + 1; j < q.length; j++) {
        if (canOpposeInRank(q[i].members, q[j].members)) {
          foundPair = [i, j];
          break;
        }
      }
    }
    if (!foundPair) {
      broadcastRankQueueState(mode);
      return;
    }
    const [i, j] = foundPair;
    matchedUnits = [q[i], q[j]];
    rankQueues['1v1'] = q.filter((_, idx) => idx !== i && idx !== j);
    group = matchedUnits.map((u) => u.members[0]);
  } else {
    const picked = pickTeamsFor2v2(q);
    if (!picked) {
      broadcastRankQueueState(mode);
      return;
    }
    const usedSet = new Set(picked.used);
    matchedUnits = picked.used.map((idx) => q[idx]);
    rankQueues['2v2'] = q.filter((_, idx) => !usedSet.has(idx));
    group = [picked.teamA[0], picked.teamB[0], picked.teamA[1], picked.teamB[1]];
  }
  const uniqUids = new Set(group.map((g) => g.uid).filter(Boolean));
  if (uniqUids.size < needed) {
    broadcastRankQueueState(mode);
    return;
  }
  const code = `R${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
  const teamSize = mode === '2v2' ? 2 : 1;
  const now = Date.now();
  const preSeats = group.map((g, idx) => {
    const fresh = getUserSummaryForQueue(g.uid);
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
      teamIndex: teamSize === 2 ? (idx % 2) : undefined,
    };
  });
  const room = {
    code,
    name: teamSize === 2 ? `Rank 2v2 #${code}` : `Rank 1v1 #${code}`,
    hostName: preSeats[0].name,
    hostChampion: preSeats[0].champion,
    hostUserId: preSeats[0].userId,
    hostIsAdmin: Boolean(preSeats[0].isAdmin),
    maxPlayers: needed,
    seats: preSeats,
    spectators: [],
    nextSpecSeq: 1,
    liveMatch: null,
    verifyFailures: {},
    admissions: {},
    isRanked: true,
    teamSize,
    rankSettled: false,
    casualSettled: false,
    matchNum: 1,
    guestName: '',
    guestChampion: '',
    hostClientId: group[0].cid,
    guestClientId: '',
    hostDisconnectedAt: null,
    guestDisconnectedAt: null,
    gameMode: 'pool8',
    mapId: table.randomMap(),
    assistLevel: 'short',
    targetScore: 12,
    isPublic: false,
    password: '',
    status: 'waiting',
    players: needed,
    createdAt: now,
    updatedAt: now,
    _lobbyListed: false,
  };
  table.initialize(room);
  rooms.set(code, room);

  for (const u of matchedUnits) {
    if (u.partyCode) rankParties.delete(u.partyCode);
  }

  const playersSummary = preSeats.map((s) => ({
    name: s.name,
    champion: s.champion,
    rankPoints: s.rankPoints ?? 0,
    teamIndex: s.teamIndex,
    ...(s.isAdmin ? { isAdmin: true } : {}),
  }));
  group.forEach((g, idx) => {
    sendWsJSON(g.socket, {
      __sys: 'rank_match_found',
      code,
      mode,
      teamSize,
      seat: idx,
      role: idx === 0 ? 'host' : 'guest',
      players: playersSummary,
    });
  });
  broadcastRankQueueState(mode);
}

function settleNodeRankedRoom(r, opts) {
  if (!r?.isRanked || r.rankSettled || !Array.isArray(r.seats) || r.seats.length === 0) return;
  r.rankSettled = true;
  const isTeam = r.teamSize === 2 && r.seats.length === 4;
  const winTeam =
    typeof opts.winnerTeam === 'number'
      ? opts.winnerTeam
      : typeof opts.winnerSeat === 'number'
      ? (r.seats[opts.winnerSeat]?.teamIndex ?? (opts.winnerSeat % 2))
      : 0;
  const shotsBySeat = r.liveMatch?.shotsBySeat || {};
  const shotTotalFromMap = Object.values(shotsBySeat).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
  const seatsWhoShot = Object.values(shotsBySeat).filter((v) => Number(v) > 0).length;
  const shotCount = Math.max(Number(r.liveMatch?.shotCount ?? r.liveMatch?.match?.shotCount ?? 0), shotTotalFromMap);
  const startedAt = Number(r.liveMatch?.matchStartedAt) || 0;
  const elapsedMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
  const tooShortOrSingleShooter =
    shotCount < RANK_MIN_VALID_SHOTS ||
    elapsedMs < RANK_MIN_MATCH_DURATION_MS ||
    (seatsWhoShot < 2 && shotCount < 6);
  const earlyAborted = Boolean(opts.earlyAborted ?? tooShortOrSingleShooter);
  const outcomes = r.seats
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
    .filter(Boolean);
  if (outcomes.length === 0) return;
  const settled = settleRankedMatch({
    matchKey: `${r.code}_r${r.matchNum || 1}`,
    gameMode: r.gameMode || 'pool8',
    earlyAborted,
    outcomes,
  });
  if (settled?.results?.length > 0) {
    const peers = wsRooms.get(r.code);
    if (peers) {
      for (const p of peers) {
        sendWsJSON(p.socket, { type: 'rank_settled', results: settled.results, earlyAborted });
      }
    }
  }
}

function settleNodeCasualRoom(r, opts) {
  if (!r || r.isRanked || r.casualSettled || !Array.isArray(r.seats) || r.seats.length < 2) return;
  const shotsBySeat = r.liveMatch?.shotsBySeat || {};
  const shotTotalFromMap = Object.values(shotsBySeat).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0);
  const shotCount = Math.max(Number(r.liveMatch?.shotCount ?? r.liveMatch?.match?.shotCount ?? 0), shotTotalFromMap);
  if (shotCount < 1) return;
  const startedAt = Number(r.liveMatch?.matchStartedAt) || 0;
  const durationMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
  if (durationMs < 8_000 && shotCount < 3) return;
  r.casualSettled = true;
  const isTeam = r.teamSize === 2 && r.seats.length === 4;
  const winTeam =
    typeof opts.winnerTeam === 'number'
      ? opts.winnerTeam
      : r.seats[opts.winnerSeat]?.teamIndex ?? (opts.winnerSeat % 2);
  const outcomes = r.seats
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
    .filter(Boolean);
  if (outcomes.length === 0) return;
  const settled = settleCasualMatch({
    matchKey: `${r.code}_c${r.matchNum || 1}`,
    gameMode: r.gameMode || 'pool8',
    durationMs,
    shotCount,
    outcomes,
  });
  if (settled?.results?.length > 0) {
    const peers = wsRooms.get(r.code);
    if (peers) {
      for (const p of peers) {
        sendWsJSON(p.socket, { type: 'casual_settled', results: settled.results });
      }
    }
  }
}

function isRoomVisibleInLobby(r, now = Date.now()) {
  if (!r || !r.isPublic) return false;
  if (r.hostDisconnectedAt !== null && now - r.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS) {
    return false;
  }
  return true;
}

function getSortedPublicRooms(modeFilter = '') {
  const now = Date.now();
  return [...rooms.values()]
    .filter((r) => isRoomVisibleInLobby(r, now))
    .filter((r) => !parseHallTableCode(r.code))
    .filter((r) => !modeFilter || modeFilter === 'all' || r.gameMode === modeFilter)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    })
    .map(toPublicRoom);
}

// --- Persistent 3D Social Halls (12 max/hall, 4 live tables, 50% auto-scaling) ---
const HALL_RECONNECT_GRACE_MS = 12_000;
const hallStateById = new Map(
  HALL_CATALOG.map((def) => [
    def.id,
    {
      id: def.id,
      visitors: new Map(), // socket -> meta
      tables: createDefaultHallTables(def.id),
      dirtyCids: new Set(),
      flushTimer: null,
      chatRate: new Map(),
      calloutRate: new Map(),
      lastBallsPushByTable: new Map(),
      disconnectTimers: new Map(),
    },
  ])
);

function clearHallDisconnectTimerNode(hall, cid) {
  if (!hall || !cid || !hall.disconnectTimers) return;
  const t = hall.disconnectTimers.get(cid);
  if (t !== undefined) {
    clearTimeout(t);
    hall.disconnectTimers.delete(cid);
  }
}

function hasLiveHallVisitorForCidNode(hall, cid, excludeSock = null) {
  if (!hall || !cid) return false;
  for (const [sock, m] of hall.visitors.entries()) {
    if (sock !== excludeSock && m?.cid === cid) return true;
  }
  return false;
}
let hallUnlockedState = { lamdien: false, moccang: false };

function getHallSummaries() {
  const stats = {};
  for (const [id, st] of hallStateById.entries()) {
    stats[id] = {
      players: st.visitors.size,
      activeTables: st.tables.filter((t) => t.status !== 'empty').length,
    };
  }
  const policy = getHallAdminPolicy();
  const res = computeHallDirectory(stats, hallUnlockedState, policy);
  hallUnlockedState = res.unlocked;
  return res.summaries;
}

function getHallAdminDetailsNode() {
  const policy = getHallAdminPolicy();
  const summaries = getHallSummaries();
  return summaries.map((sum) => {
    const st = hallStateById.get(sum.id);
    const cfg = policy.halls?.[sum.id] || { mode: 'auto', maxPlayers: null, notice: '' };
    const tableByCid = new Map();
    if (st) {
      for (const tbl of st.tables) {
        for (const p of tbl.players || []) {
          if (p.cid) tableByCid.set(p.cid, tbl.index);
        }
      }
    }
    const visitors = st
      ? [...st.visitors.values()].map((v) => ({
          cid: v.cid,
          uid: v.uid || undefined,
          name: v.name,
          champion: v.champion,
          cue: v.cue,
          isAdmin: Boolean(v.isAdmin),
          seatChair: typeof v.seatChair === 'number' ? v.seatChair : -1,
          nearTable: typeof v.nearTable === 'number' ? v.nearTable : -1,
          playingTable: tableByCid.has(v.cid) ? tableByCid.get(v.cid) : -1,
        }))
      : [];
    const tables = st
      ? st.tables.map((t) => ({
          index: t.index,
          roomCode: t.roomCode,
          gameMode: t.gameMode,
          assistLevel: t.assistLevel,
          targetScore: t.targetScore,
          chalkEnabled: t.chalkEnabled !== false,
          status: t.status,
          players: (t.players || []).map((p) => ({
            cid: p.cid,
            name: p.name,
            champion: p.champion,
            score: p.score || 0,
            isAdmin: Boolean(p.isAdmin),
          })),
          maxPlayers: t.maxPlayers || 2,
          spectators: t.spectators || 0,
          activePlayerIndex: t.activePlayerIndex || 0,
        }))
      : [];
    return {
      ...sum,
      policy: {
        mode: cfg.mode || 'auto',
        maxPlayers: cfg.maxPlayers || 0,
        notice: cfg.notice || '',
      },
      tables,
      visitors,
    };
  });
}

function handleNodeHallAdminAction(body) {
  const action = String(body?.action || '').trim();
  const hallId = String(body?.hallId || '').trim();

  if (action === 'broadcast_notice') {
    const cleanText = sanitizeStr(body?.text, 110, '');
    if (!cleanText) return { ok: false, error: 'Vui lòng nhập nội dung thông báo.' };
    const targets = hallId === 'all' ? [...hallStateById.values()] : [hallStateById.get(hallId)].filter(Boolean);
    if (targets.length === 0) return { ok: false, error: 'Không tìm thấy sảnh mục tiêu.' };
    let delivered = 0;
    for (const h of targets) {
      delivered += h.visitors.size;
      broadcastToHall(h, {
        __sys: 'hall_callout',
        table: -1,
        text: `[Admin] ${cleanText}`,
        until: Date.now() + 12_000,
      });
    }
    return { ok: true, delivered, detail: `Broadcast to ${hallId} (${delivered} online): ${cleanText}` };
  }

  const hall = hallStateById.get(hallId);
  if (!hall) return { ok: false, error: 'Không tìm thấy sảnh.' };

  if (action === 'reset_table') {
    const idx = Math.trunc(Number(body?.tableIndex));
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
      return { ok: false, error: 'Số thứ tự bàn không hợp lệ.' };
    }
    const tbl = hall.tables[idx];
    if (!tbl) return { ok: false, error: 'Không tìm thấy bàn.' };
    for (const p of tbl.players) {
      if (p.cid) clearHallDisconnectTimerNode(hall, p.cid);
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
    broadcastToHall(hall, { __sys: 'hall_table_reset', table: idx, reason: `Quản trị viên đã làm mới Bàn 0${idx + 1}.` });
    broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl });
    broadcastHallsSnapshot();
    return { ok: true, detail: `Reset table ${idx + 1} in ${hallId}` };
  }

  if (action === 'kick_visitor') {
    const targetCid = sanitizeStr(body?.cid, 48, '');
    if (!targetCid) return { ok: false, error: 'Thiếu mã khách cần mời ra.' };
    const reason = sanitizeStr(body?.reason, 110, 'Quản trị viên đã mời bạn rời khỏi sảnh.');
    let kickedName = '';
    for (const [sock, m] of [...hall.visitors.entries()]) {
      if (m.cid !== targetCid) continue;
      if (m.isAdmin) return { ok: false, error: 'Không thể mời quản trị viên khỏi sảnh.' };
      kickedName = m.name || targetCid;
      hall.visitors.delete(sock);
      hall.dirtyCids.delete(targetCid);
      hall.chatRate.delete(targetCid);
      clearHallDisconnectTimerNode(hall, targetCid);
      removeCidFromHallTablesNode(hall, targetCid, sock);
      sendWsJSON(sock, { __sys: 'hall_kicked', reason });
      try { sock.end(); } catch {}
      broadcastToHall(hall, { __sys: 'hall_leave', cid: targetCid }, sock);
      broadcastHallsSnapshot();
      break;
    }
    if (!kickedName) return { ok: false, error: 'Người chơi không còn trong sảnh này.' };
    return { ok: true, detail: `Kicked ${kickedName} from ${hallId}` };
  }

  return { ok: false, error: 'Hành động quản trị sảnh không hợp lệ.' };
}

function broadcastHallsSnapshot() {
  broadcastLobbyEvent({ __sys: 'halls_snapshot', halls: getHallSummaries() });
}

function broadcastToHallTableNear(hall, tableIndex, payload, excludeSock = null) {
  if (!hall || hall.visitors.size === 0) return;
  const tbl = hall.tables[tableIndex];
  const seatedCids = new Set((tbl?.players || []).map((p) => p.cid).filter(Boolean));
  const frame = encodeWsText(JSON.stringify(payload));
  for (const [sock, m] of hall.visitors.entries()) {
    if (sock === excludeSock) continue;
    if (!sock || sock.destroyed || !sock.writable) continue;
    if (m.nearTable === tableIndex || seatedCids.has(m.cid)) {
      try {
        sock.write(frame);
      } catch {
        // ignore
      }
    }
  }
}

function settleNodeHallTable(hall, tbl, winnerSeat, forfeitSeat = -1, matchState = null) {
  if (!hall || !tbl || tbl.status !== 'playing' || tbl.casualSettled || !Array.isArray(tbl.players) || tbl.players.length < 2) {
    return;
  }
  const shotCount = Math.max(
    Number(tbl.shotCount || 0),
    Number(matchState?.shotCount || 0)
  );
  if (shotCount < 1) return;
  const startedAt = Number(tbl.matchStartedAt) || 0;
  const durationMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
  if (durationMs < 8_000 && shotCount < 3) return;
  tbl.casualSettled = true;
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
    .filter(Boolean);
  if (outcomes.length === 0) return;
  const settled = settleCasualMatch({
    matchKey: `h_${hall.id}_t${tbl.index}_m${tbl.matchNum || 1}_${startedAt || Date.now()}`,
    gameMode: tbl.gameMode || 'pool8',
    durationMs,
    shotCount,
    outcomes,
  });
  if (settled?.results?.length > 0) {
    broadcastToHallTableNear(hall, tbl.index, {
      __sys: 'hall_casual_settled',
      table: tbl.index,
      forfeit: forfeitSeat >= 0,
      results: settled.results,
    });
  }
}

function removeCidFromHallTablesNode(hall, cid, excludeSock = null) {
  if (!hall || !cid) return;
  let statsChanged = false;
  for (const tbl of hall.tables) {
    const idx = tbl.players.findIndex((p) => p.cid === cid);
    if (idx < 0) continue;
    if (tbl.status === 'playing' && tbl.players.length === 2 && !tbl.casualSettled) {
      settleNodeHallTable(hall, tbl, idx === 0 ? 1 : 0, idx, tbl.matchState || null);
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
    broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl }, excludeSock);
  }
  if (statsChanged) broadcastHallsSnapshot();
}

function broadcastToHall(hall, payload, excludeSock = null) {
  if (!hall || hall.visitors.size === 0) return;
  const frame = encodeWsText(JSON.stringify(payload));
  for (const sock of hall.visitors.keys()) {
    if (sock === excludeSock) continue;
    if (!sock || sock.destroyed || !sock.writable) continue;
    try {
      sock.write(frame);
    } catch {
      // ignore
    }
  }
}

function scheduleHallPoseFlushNode(hall) {
  if (hall.flushTimer) return;
  hall.flushTimer = setTimeout(() => {
    hall.flushTimer = null;
    if (hall.dirtyCids.size === 0) return;
    const dirty = new Set(hall.dirtyCids);
    hall.dirtyCids.clear();
    const poses = [];
    for (const m of hall.visitors.values()) {
      if (!dirty.has(m.cid)) continue;
      const aimTable = typeof m.aimTable === 'number' ? Math.trunc(m.aimTable) : -1;
      const row = [
        m.cid,
        Math.round((Number(m.x) || 0) * 100) / 100,
        Math.round((Number(m.z) || 0) * 100) / 100,
        Math.round((Number(m.yaw) || 0) * 100) / 100,
        Math.round((Number(m.speed) || 0) * 100) / 100,
        typeof m.seatChair === 'number' ? m.seatChair : -1,
      ];
      if (aimTable >= 0 && aimTable <= 3) {
        row.push(
          aimTable,
          Math.round((Number(m.aimAngle) || 0) * 1000) / 1000,
          Math.round((Number(m.elev) || 5) * 10) / 10,
          Math.round((Number(m.pull) || 0) * 1000) / 1000,
          Math.round((Number(m.tipX) || 0) * 1000) / 1000,
          Math.round((Number(m.tipY) || 0) * 1000) / 1000
        );
      }
      poses.push(row);
    }
    if (poses.length > 0) {
      broadcastToHall(hall, { __sys: 'hall_poses', poses });
    }
  }, 110);
}

function syncRoomToParentHallNode(room, emptyReset = false) {
  if (!room) return;
  const parsed = parseHallTableCode(room.code);
  if (!parsed) return;
  const hall = hallStateById.get(parsed.hallId);
  if (!hall) return;
  const prev = hall.tables[parsed.tableIndex];
  const lm = room.liveMatch;
  const compactBalls =
    !emptyReset && Array.isArray(lm?.balls)
      ? lm.balls.map((b) => ({
          id: Number(b.id) || 0,
          x: Math.round((Number(b.pos?.x) || 0) * 1000) / 1000,
          y: Math.round((Number(b.pos?.y) || 0) * 1000) / 1000,
          z: Math.round((Number(b.pos?.z) || 0) * 1000) / 1000,
          pocketed: Boolean(b.pocketed),
        }))
      : undefined;
  const seats =
    !emptyReset && Array.isArray(room.seats)
      ? room.seats
          .filter((s) => !s.left)
          .map((s, idx) => ({
            name: s.name,
            champion: s.champion,
            score: Math.max(0, Math.floor(Number(lm?.match?.players?.[idx]?.score) || 0)),
            ready: Boolean(s.ready),
            isAdmin: Boolean(s.isAdmin),
          }))
      : [];
  const status =
    emptyReset || seats.length === 0
      ? 'empty'
      : room.status === 'playing'
      ? 'playing'
      : 'waiting';
  const next = {
    ...prev,
    gameMode: room.gameMode || prev.gameMode,
    assistLevel: room.assistLevel || prev.assistLevel,
    targetScore: room.targetScore || prev.targetScore,
    chalkEnabled: room.chalkEnabled !== false,
    status,
    players: seats,
    maxPlayers: room.maxPlayers || 2,
    spectators: room.spectators?.length || 0,
    activePlayerIndex: Math.max(0, Math.floor(Number(lm?.match?.activePlayerIndex) || 0)),
    balls: status === 'empty' ? undefined : compactBalls ?? prev.balls,
    calloutText: status === 'playing' ? '' : prev.calloutText,
    calloutUntil: status === 'playing' ? 0 : prev.calloutUntil,
  };
  hall.tables[parsed.tableIndex] = next;
  broadcastToHall(hall, { __sys: 'hall_table_update', table: next });
  if (prev.status !== next.status) broadcastHallsSnapshot();
}

function relayLiveBallsToParentHallNode(room, rawText) {
  if (!room || !rawText.includes('"live_balls"')) return;
  const parsed = parseHallTableCode(room.code);
  if (!parsed) return;
  const hall = hallStateById.get(parsed.hallId);
  if (!hall || hall.visitors.size === 0) return;
  const now = Date.now();
  const lastAt = hall.lastBallsPushByTable.get(parsed.tableIndex) || 0;
  if (now - lastAt < 180) return;
  const nearSockets = [];
  for (const [sock, m] of hall.visitors.entries()) {
    if (m.nearTable === parsed.tableIndex && sock && !sock.destroyed && sock.writable) {
      nearSockets.push(sock);
    }
  }
  if (nearSockets.length === 0) return;
  try {
    const pkt = JSON.parse(rawText);
    if (pkt?.type !== 'live_balls' || !Array.isArray(pkt.balls)) return;
    hall.lastBallsPushByTable.set(parsed.tableIndex, now);
    const compact = pkt.balls.map((t) => ({
      id: Number(t[0]) || 0,
      x: Math.round((Number(t[1]) || 0) * 1000) / 1000,
      y: Math.round((Number(t[2]) || 0) * 1000) / 1000,
      z: Math.round((Number(t[3]) || 0) * 1000) / 1000,
      pocketed: ((Number(t[14]) || 0) & 1) !== 0,
    }));
    const frame = encodeWsText(
      JSON.stringify({ __sys: 'hall_table_balls', table: parsed.tableIndex, balls: compact })
    );
    for (const sock of nearSockets) {
      try {
        sock.write(frame);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function broadcastLobbyEvent(payload, excludeSock = null) {
  if (lobbyWatchers.size === 0) return;
  const frame = encodeWsText(JSON.stringify(payload));
  for (const sock of lobbyWatchers) {
    if (sock === excludeSock) continue;
    if (!sock || sock.destroyed || !sock.writable) {
      lobbyWatchers.delete(sock);
      lobbyPresenceMeta.delete(sock);
      continue;
    }
    try {
      sock.write(frame);
    } catch {
      lobbyWatchers.delete(sock);
      lobbyPresenceMeta.delete(sock);
    }
  }
}

const DATA_DIR = process.env.GITRO_DATA_DIR
  ? path.resolve(process.env.GITRO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
const WORLD_CHAT_FILE = path.join(DATA_DIR, 'world-chat.jsonl');
const lobbyPresenceMeta = new Map();
const PRESENCE_COALESCE_MS = 3000;
const WORLD_CHAT_HISTORY_LIMIT = 60;
const WORLD_CHAT_COOLDOWN_MS = 1500;
const WORLD_INVITE_COOLDOWN_MS = 12000;
const WORLD_MEGAPHONE_COOLDOWN_MS = 5 * 60_000;
const persistedWorldChat = [];
const worldChatHistory = [];
const chatRateByKey = new Map();
const inviteRateByKey = new Map();
const friendInviteRateByKey = new Map();
const megaphoneRateByKey = new Map();
const recentActivityLogs = [];
const lastActivityPersistAt = new Map();
const lastLoggedActivitySig = new Map();
const MAJOR_PERSIST_ACTIVITY_KINDS = new Set(['ai', 'practice', 'room_play', 'ranked', 'hall_play', 'spectate']);
const ACTIVITY_LOG_LIMIT = 100;
const ACTIVITY_PERSIST_THROTTLE_MS = 30_000;
const ACTIVITY_LOG_DEDUPE_MS = 5_000;

function activitySignature(act) {
  if (!act || typeof act !== 'object') return '';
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

function pushToUserNodeLobbySockets(targetUid, payload, skipInMatch = false) {
  if (!targetUid) return 0;
  let sent = 0;
  for (const [sock, meta] of lobbyPresenceMeta.entries()) {
    if (!sock || sock.destroyed || !meta?.authenticated || meta.uid !== targetUid) continue;
    if (skipInMatch && meta.inMatch) continue;
    sendWsJSON(sock, payload);
    sent += 1;
  }
  return sent;
}

function resolveNodeUserLiveStatus(uid) {
  if (!uid) return { state: 'offline' };
  let online = false;
  let inMatch = false;
  for (const [sock, meta] of lobbyPresenceMeta.entries()) {
    if (!sock || sock.destroyed) continue;
    if (meta?.authenticated && meta.uid === uid) {
      online = true;
      if (meta.inMatch) inMatch = true;
    }
  }
  if (!online) return { state: 'offline' };
  for (const r of rooms.values()) {
    const seated =
      r.hostUserId === uid ||
      (Array.isArray(r.seats) && r.seats.some((s) => !s.left && s.userId === uid));
    if (!seated) continue;
    if (r.isPublic && !r.password && !r.isRanked) {
      return {
        state: r.status === 'playing' || inMatch ? 'in_match' : 'in_room',
        room: {
          code: r.code,
          name: r.name,
          gameMode: r.gameMode,
          players: r.players || 1,
          maxPlayers: r.maxPlayers || 2,
          status: r.status === 'playing' ? 'playing' : 'waiting',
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
let worldMsgSeq = 0;
let worldPersistSeq = 0;
let lastBroadcastPresence = { online: -1, inMatch: -1 };
let lastPresencePushAt = 0;
let pendingPresenceTimer = null;

function loadPersistedWorldChat() {
  try {
    if (!fs.existsSync(WORLD_CHAT_FILE)) return;
    const raw = fs.readFileSync(WORLD_CHAT_FILE, 'utf8');
    if (!raw) return;
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (!parsed || !parsed.id || (parsed.kind !== 'chat' && parsed.kind !== 'megaphone')) continue;
        const seq = Number.isFinite(parsed.seq) && parsed.seq > 0 ? Math.trunc(parsed.seq) : ++worldPersistSeq;
        if (seq > worldPersistSeq) worldPersistSeq = seq;
        persistedWorldChat.push({ ...parsed, seq });
      } catch {
        // ignore corrupt line
      }
    }
    if (persistedWorldChat.length > 0) {
      worldChatHistory.push(...persistedWorldChat.slice(-WORLD_CHAT_HISTORY_LIMIT));
    }
  } catch {
    // ignore read failure
  }
}

loadPersistedWorldChat();

function persistWorldChatEntry(entry) {
  if (!entry || (entry.kind !== 'chat' && entry.kind !== 'megaphone')) return;
  entry.seq = ++worldPersistSeq;
  persistedWorldChat.push(entry);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(WORLD_CHAT_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // ignore write failure
  }
}

function hasOlderWorldChat() {
  if (persistedWorldChat.length === 0) return false;
  const oldestSeq = persistedWorldChat[0].seq;
  for (const item of worldChatHistory) {
    if (typeof item.seq === 'number') {
      return item.seq > oldestSeq;
    }
  }
  return false;
}

function queryWorldChatPage(beforeSeq, limit = 40) {
  const safeLimit = Math.max(1, Math.min(60, Math.trunc(limit) || 40));
  const filtered =
    beforeSeq !== null && Number.isFinite(beforeSeq) && beforeSeq > 0
      ? persistedWorldChat.filter((m) => typeof m.seq === 'number' && m.seq < beforeSeq)
      : persistedWorldChat;
  const hasMore = filtered.length > safeLimit;
  const messages = hasMore ? filtered.slice(-safeLimit) : [...filtered];
  return { messages, hasMore };
}

function pushWorldEntryToMenuClients(entry, senderSock, opts = {}) {
  if (entry.kind === 'chat' || entry.kind === 'megaphone') {
    persistWorldChatEntry(entry);
  }
  worldChatHistory.push(entry);
  if (worldChatHistory.length > WORLD_CHAT_HISTORY_LIMIT) {
    worldChatHistory.splice(0, worldChatHistory.length - WORLD_CHAT_HISTORY_LIMIT);
  }
  const isMega = Boolean(opts?.megaphone);
  const otherFrame = encodeWsText(JSON.stringify({
    __sys: 'world_chat',
    message: entry,
    ...(isMega ? { megaphone: true } : {}),
  }));
  const selfFrame = encodeWsText(JSON.stringify({
    __sys: 'world_chat',
    message: entry,
    self: true,
    ...(isMega ? { megaphone: true } : {}),
  }));
  for (const sock of lobbyWatchers) {
    if (!sock || sock.destroyed || !sock.writable) continue;
    if (sock === senderSock) {
      try {
        sock.write(selfFrame);
      } catch {
        // ignore
      }
      continue;
    }
    const meta = lobbyPresenceMeta.get(sock);
    if (meta?.inMatch) continue;
    try {
      sock.write(otherFrame);
    } catch {
      // ignore
    }
  }
}

function computePresenceStats(excludeSock = null) {
  const onlineKeys = new Set();
  const matchKeys = new Set();
  let anonIdx = 0;
  for (const sock of lobbyWatchers) {
    if (sock === excludeSock || !sock || sock.destroyed) continue;
    const meta = lobbyPresenceMeta.get(sock);
    const key = meta?.uid || meta?.cid || meta?.key || `anon_${++anonIdx}`;
    onlineKeys.add(key);
    if (meta?.inMatch) matchKeys.add(key);
  }
  return { online: onlineKeys.size, inMatch: matchKeys.size };
}

function flushPresenceBroadcast(stats, excludeSock = null) {
  if (
    stats.online === lastBroadcastPresence.online &&
    stats.inMatch === lastBroadcastPresence.inMatch
  ) {
    return;
  }
  const now = Date.now();
  lastBroadcastPresence = { online: stats.online, inMatch: stats.inMatch };
  lastPresencePushAt = now;
  broadcastLobbyEvent(
    {
      __sys: 'presence',
      online: stats.online,
      inMatch: stats.inMatch,
      serverTime: now,
    },
    excludeSock
  );
}

function schedulePresenceBroadcast(excludeSock = null) {
  const stats = computePresenceStats(excludeSock);
  if (
    stats.online === lastBroadcastPresence.online &&
    stats.inMatch === lastBroadcastPresence.inMatch
  ) {
    return;
  }
  const elapsed = Date.now() - lastPresencePushAt;
  if (elapsed >= PRESENCE_COALESCE_MS) {
    if (pendingPresenceTimer) {
      clearTimeout(pendingPresenceTimer);
      pendingPresenceTimer = null;
    }
    flushPresenceBroadcast(stats, excludeSock);
    return;
  }
  if (pendingPresenceTimer) return;
  const waitMs = Math.max(120, PRESENCE_COALESCE_MS - elapsed);
  pendingPresenceTimer = setTimeout(() => {
    pendingPresenceTimer = null;
    flushPresenceBroadcast(computePresenceStats());
  }, waitMs);
  pendingPresenceTimer.unref?.();
}

function syncRoomToLobby(room) {
  if (!room) return;
  if (parseHallTableCode(room.code)) {
    const { totalLiveCount } = getRoomPeerFlags(room.code);
    syncRoomToParentHallNode(room, totalLiveCount === 0);
    return;
  }
  const now = Date.now();
  if (isRoomVisibleInLobby(room, now)) {
    room._lobbyListed = true;
    broadcastLobbyEvent({ __sys: 'lobby_upsert', room: toPublicRoom(room), serverTime: now });
  } else if (room._lobbyListed) {
    room._lobbyListed = false;
    broadcastLobbyEvent({ __sys: 'lobby_remove', code: room.code, serverTime: now });
  }
}

function closeRoomAndNotify(code, roleWhoClosed = 'host', reason) {
  const r = rooms.get(code);
  if (r?.status === 'playing') {
    if (r.isRanked && !r.rankSettled) {
      if (roleWhoClosed === 'host') {
        const hostTeam = r.seats?.[0]?.teamIndex ?? 0;
        const winTeam = hostTeam === 0 ? 1 : 0;
        const oppSeat = Math.max(1, r.seats?.findIndex((s) => (s.teamIndex ?? 1) === winTeam && !s.left) ?? 1);
        settleNodeRankedRoom(r, { winnerSeat: oppSeat, winnerTeam: winTeam, forfeitSeat: 0 });
      } else {
        settleNodeRankedRoom(r, { winnerSeat: 0, winnerTeam: r.seats?.[0]?.teamIndex ?? 0, forfeitSeat: 1 });
      }
    } else if (!r.isRanked && !r.casualSettled) {
      const forfeitSeat = roleWhoClosed === 'host' ? 0 : 1;
      const winSeat = roleWhoClosed === 'host'
        ? Math.max(1, r.seats?.findIndex((s, i) => i !== 0 && !s.left) ?? 1)
        : 0;
      settleNodeCasualRoom(r, { winnerSeat: winSeat, forfeitSeat, matchState: r.liveMatch?.match });
    }
  }
  const peers = wsRooms.get(code);
  if (peers) {
    for (const p of peers) {
      sendWsJSON(p.socket, { __sys: 'peer_closed', role: roleWhoClosed, roomClosed: true, reason });
      try {
        p.socket.end();
      } catch {
        // ignore
      }
    }
    wsRooms.delete(code);
  }
  const existed = rooms.delete(code);
  if (existed) {
    if (r && parseHallTableCode(code)) {
      syncRoomToParentHallNode(r, true);
    } else {
      broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: Date.now() });
    }
  }
}

const voluntaryLeavers = new Set();

function handleNodeSeatEliminatedInMatch(code, r, seatIdx, departedName, reason, excludeClientId = '') {
  const endCheck = table.checkMatchForfeitEnd(r);
  r.players = endCheck.activePlayers;
  const peers = wsRooms.get(code);

  if (endCheck.ended) {
    if (r.isRanked && !r.rankSettled) {
      settleNodeRankedRoom(r, {
        winnerSeat: endCheck.winnerSeat,
        winnerTeam: endCheck.winnerTeam,
        forfeitSeat: seatIdx,
      });
    } else if (!r.isRanked && !r.casualSettled) {
      settleNodeCasualRoom(r, {
        winnerSeat: endCheck.winnerSeat,
        winnerTeam: endCheck.winnerTeam,
        forfeitSeat: seatIdx,
        matchState: r.liveMatch?.match,
      });
    }
    if (peers) {
      for (const p of peers) {
        if (excludeClientId && p.clientId === excludeClientId) continue;
        sendWsJSON(p.socket, {
          __sys: 'match_forfeit_win',
          winnerSeat: endCheck.winnerSeat,
          winnerTeam: endCheck.winnerTeam,
          departedSeat: seatIdx,
          departedName,
          reason,
        });
      }
    }
    syncRoomToLobby(r);
    return;
  }

  if (peers) {
    for (const p of peers) {
      if (excludeClientId && p.clientId === excludeClientId) continue;
      sendWsJSON(p.socket, {
        __sys: 'seat_left',
        seat: seatIdx,
        name: departedName,
        activePlayers: endCheck.activePlayers,
        reason,
      });
    }
  }
  syncRoomToLobby(r);
}

function promoteNodeHostOrClose(code, r, departingHostId, emptyReason) {
  table.initialize(r);
  const promoted = table.promoteNextHost(r, departingHostId);
  if (!promoted) {
    closeRoomAndNotify(code, 'host', emptyReason);
    return { migrated: false, oldHostSeat: -1, oldHostName: 'Chủ phòng' };
  }
  const peers = wsRooms.get(code);
  if (peers) {
    for (const p of peers) {
      if (p.clientId === promoted.newHostId) {
        p.role = 'host';
      }
    }
    for (const p of peers) {
      if (p.clientId === departingHostId) continue;
      sendWsJSON(p.socket, {
        __sys: 'host_transferred',
        newHostSeat: promoted.newHostSeat,
        newHostName: promoted.newHostName,
        oldHostName: promoted.oldHostName,
        youAreHost: p.clientId === promoted.newHostId,
      });
    }
    const endpoints = () =>
      Array.from(peers, (p) => ({ id: p.clientId, send: (pkt) => sendWsJSON(p.socket, pkt) }));
    table.publish(r, toPublicRoom(r), endpoints());
  }
  r.hostDisconnectedAt = null;
  syncRoomToLobby(r);
  return { migrated: true, oldHostSeat: promoted.oldHostSeat, oldHostName: promoted.oldHostName };
}

function handleNodeKickSeat(code, requesterCid, targetSeatIdx, opts = {}) {
  const r = rooms.get(code);
  if (!r || r.hostClientId !== requesterCid) return;
  table.initialize(r);
  const idx = Math.trunc(Number(targetSeatIdx));
  if (!Number.isInteger(idx) || idx < 0 || idx >= r.seats.length) return;
  const target = r.seats[idx];
  if (!target || target.left) return;

  const isWaiting = r.status === 'waiting';
  if (!opts.isAfkAutoKick) {
    if (r.isRanked) return;
    if (target.id === r.hostClientId) return;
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
  const wasHost = targetCid === r.hostClientId;
  const key = `${code}:${targetCid}`;
  voluntaryLeavers.add(key);
  try {
    const peers = wsRooms.get(code);
    if (peers) {
      for (const p of [...peers]) {
        if (p.clientId === targetCid) {
          sendWsJSON(p.socket, { __sys: 'kicked', reason: kickReason });
          peers.delete(p);
          try {
            p.socket.end();
          } catch {
            // ignore
          }
        }
      }
    }

    if (wasHost) {
      const res = promoteNodeHostOrClose(code, r, targetCid, `${targetName} bị rời phòng do AFK 2 lượt liên tiếp.`);
      if (res.migrated && !isWaiting) {
        handleNodeSeatEliminatedInMatch(
          code,
          r,
          idx,
          targetName,
          `${targetName} đã bị rời phòng do AFK 2 lượt liên tiếp.`,
          targetCid
        );
      }
      return;
    }

    const kicked = table.kickSeat(r, idx, banMs);
    if (!kicked) return;

    if (isWaiting) {
      r.players = r.seats.length;
      const endpoints = () =>
        peers ? Array.from(peers, (p) => ({ id: p.clientId, send: (pkt) => sendWsJSON(p.socket, pkt) })) : [];
      table.publish(r, toPublicRoom(r), endpoints());
      syncRoomToLobby(r);
      return;
    }

    const publicReason = opts.isAfkAutoKick
      ? `${targetName} đã bị rời phòng do AFK 2 lượt liên tiếp.`
      : `${targetName} đã bị chủ phòng mời khỏi bàn do AFK.`;
    handleNodeSeatEliminatedInMatch(code, r, idx, targetName, publicReason, targetCid);
  } finally {
    voluntaryLeavers.delete(key);
  }
}

function handleVoluntaryLeave(code, clientId) {
  const r = rooms.get(code);
  if (!r || !clientId) return;
  const key = `${code}:${clientId}`;
  voluntaryLeavers.add(key);
  try {
    table.initialize(r);
    const peers = wsRooms.get(code);
    if (peers) {
      for (const p of [...peers]) {
        if (p.clientId === clientId) {
          peers.delete(p);
          try {
            p.socket.end();
          } catch {
            // ignore
          }
        }
      }
    }

    if (clientId === r.hostClientId) {
      const isPlaying = r.status === 'playing';
      const res = promoteNodeHostOrClose(code, r, clientId, 'Chủ phòng đã rời bàn.');
      if (res.migrated && isPlaying && res.oldHostSeat >= 0) {
        handleNodeSeatEliminatedInMatch(code, r, res.oldHostSeat, res.oldHostName, `${res.oldHostName} đã rời bàn.`, clientId);
      }
      return;
    }

    const endpoints = () =>
      peers ? Array.from(peers, (p) => ({ id: p.clientId, send: (pkt) => sendWsJSON(p.socket, pkt) })) : [];

    if (r.spectators?.some((sp) => sp.id === clientId)) {
      table.depart(r, clientId);
      table.publish(r, toPublicRoom(r), endpoints());
      syncRoomToLobby(r);
      return;
    }

    if (r.seatDisconnects?.[clientId]) {
      delete r.seatDisconnects[clientId];
    }
    if (r.guestClientId === clientId) {
      r.guestDisconnectedAt = null;
    }

    const seatIdx = r.seats?.findIndex((s) => s.id === clientId && !s.left) ?? -1;
    if (seatIdx < 0) return;

    if (r.status === 'waiting') {
      table.depart(r, clientId);
      r.players = r.seats.length;
      table.publish(r, toPublicRoom(r), endpoints());
      syncRoomToLobby(r);
      return;
    }

    const departedSeat = r.seats[seatIdx];
    departedSeat.left = true;
    handleNodeSeatEliminatedInMatch(code, r, seatIdx, departedSeat.name, `${departedSeat.name} đã rời bàn.`, clientId);
  } finally {
    voluntaryLeavers.delete(key);
  }
}

function applyRoomMetaPatch(r, body) {
  if (!r || !body) return;
  r.updatedAt = Date.now();
  if (body.name) r.name = sanitizeStr(body.name, 42, r.name);
  if (body.hostName) r.hostName = sanitizeStr(body.hostName, 24, r.hostName);
  if (body.hostChampion) r.hostChampion = sanitizeStr(body.hostChampion, 16, r.hostChampion);
  if (body.guestName !== undefined) r.guestName = sanitizeStr(body.guestName, 24, '');
  if (body.guestChampion !== undefined) r.guestChampion = sanitizeStr(body.guestChampion, 16, '');
  if (['pool8', 'pool9', 'carom3c', 'libre'].includes(body.gameMode)) r.gameMode = body.gameMode;
  if (body.mapId && !r.isRanked) r.mapId = table.validMap(body.mapId);
  if (['full', 'short', 'realistic'].includes(body.assistLevel)) r.assistLevel = body.assistLevel;
  if (body.targetScore) r.targetScore = Math.max(5, Math.min(50, Number(body.targetScore) || r.targetScore));
  if (typeof body.chalkEnabled === 'boolean' && !r.isRanked) r.chalkEnabled = body.chalkEnabled;
  if (body.status === 'waiting' || body.status === 'playing') r.status = body.status;

  const { hasHost, hasGuest, liveCount } = getRoomPeerFlags(r.code);
  if (hasHost) r.hostDisconnectedAt = null;
  r.players =
    r.seats?.length ??
    (hasGuest
      ? Math.max(2, liveCount)
      : r.guestDisconnectedAt !== null && r.status === 'playing'
      ? 2
      : 1);
  syncRoomToLobby(r);
}

function pruneStaleRooms() {
  const now = Date.now();
  let removed = 0;
  for (const [code, room] of rooms.entries()) {
    const { hasHost, liveCount, totalLiveCount } = getRoomPeerFlags(code);
    const isWaiting = room.status !== 'playing';

    if (!hasHost) {
      if (room.hostDisconnectedAt === null || room.hostDisconnectedAt === undefined) {
        room.hostDisconnectedAt = room.updatedAt || now;
      }
      const hostGrace = !isWaiting
        ? HOST_PLAYING_GRACE_MS
        : totalLiveCount === 0
        ? HOST_SOLO_WAITING_GRACE_MS
        : HOST_WAITING_GRACE_MS;
      if (now - room.hostDisconnectedAt > hostGrace) {
        closeRoomAndNotify(code, 'host', 'Chủ phòng mất kết nối quá thời gian chờ.');
        removed += 1;
        continue;
      }
      if (now - room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS && room._lobbyListed) {
        syncRoomToLobby(room);
      }
    } else if (room.hostDisconnectedAt !== null) {
      room.hostDisconnectedAt = null;
      syncRoomToLobby(room);
    }

    const lastAct = room.lastActivityAt || room.updatedAt || room.createdAt || now;
    const maxIdleTtl = isWaiting ? WAITING_ROOM_MAX_IDLE_MS : PLAYING_ROOM_MAX_IDLE_MS;
    if (now - lastAct > maxIdleTtl) {
      closeRoomAndNotify(
        code,
        'host',
        isWaiting
          ? 'Bàn chờ quá lâu chưa bắt đầu — Đã tự động đóng.'
          : 'Bàn không có hoạt động trong thời gian dài — Đã tự động đóng.'
      );
      removed += 1;
      continue;
    }

    const guestGrace = room.status === 'playing' ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
    const peers = wsRooms.get(code);
    const liveGuestIds = new Set(
      peers ? [...peers].filter((p) => p.role === 'guest').map((p) => p.clientId).filter(Boolean) : []
    );

    if (room.seatDisconnects) {
      let roomDestroyed = false;
      for (const cid of Object.keys(room.seatDisconnects)) {
        if (liveGuestIds.has(cid)) {
          delete room.seatDisconnects[cid];
          continue;
        }
        if (now - room.seatDisconnects[cid] <= guestGrace) continue;
        delete room.seatDisconnects[cid];

        if (room.status === 'playing') {
          const seatIdx = room.seats?.findIndex((s) => s.id === cid && !s.left) ?? -1;
          if (seatIdx >= 0 && room.seats) {
            const departedName = room.seats[seatIdx].name;
            room.seats[seatIdx].left = true;
            const activeSeats = room.seats.filter((s) => !s.left);
            room.players = activeSeats.length;
            room.guestDisconnectedAt = null;
            if (room.isRanked && !room.rankSettled) {
              const isTeam = room.teamSize === 2 && room.seats.length === 4;
              const departedTeam = room.seats[seatIdx].teamIndex ?? (seatIdx % 2);
              const oppTeam = departedTeam === 0 ? 1 : 0;
              if (!isTeam || activeSeats.filter((s) => (s.teamIndex ?? 0) === departedTeam).length === 0) {
                const winnerSeat = Math.max(0, room.seats.findIndex((s) => !s.left));
                settleNodeRankedRoom(room, { winnerSeat, winnerTeam: oppTeam, forfeitSeat: seatIdx });
                closeRoomAndNotify(code, 'guest', `${departedName} mất kết nối quá thời gian chờ.`);
                roomDestroyed = true;
                break;
              }
            }
            if (activeSeats.length <= 1) {
              closeRoomAndNotify(code, 'guest', 'Đối thủ mất kết nối quá thời gian chờ.');
              roomDestroyed = true;
              break;
            }
            if (peers) {
              for (const p of peers) {
                sendWsJSON(p.socket, {
                  __sys: 'seat_left',
                  seat: seatIdx,
                  name: departedName,
                  activePlayers: activeSeats.length,
                });
              }
            }
            syncRoomToLobby(room);
          }
        } else {
          table.depart(room, cid);
          room.guestDisconnectedAt = null;
          room.players = room.seats?.length ?? 1;
          const endpoints = peers
            ? Array.from(peers, (p) => ({ id: p.clientId, send: (pkt) => sendWsJSON(p.socket, pkt) }))
            : [];
          table.publish(room, toPublicRoom(room), endpoints);
          syncRoomToLobby(room);
        }
      }
      if (roomDestroyed) continue;
    }

    if (liveGuestIds.size === 0 && room.guestDisconnectedAt !== null && room.guestDisconnectedAt !== undefined) {
      if (now - room.guestDisconnectedAt > guestGrace) {
        room.guestDisconnectedAt = null;
        if (room.status === 'playing') {
          closeRoomAndNotify(code, 'guest', 'Đối thủ mất kết nối quá thời gian chờ.');
          continue;
        }
      }
    }

    if (liveCount === 0 && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
      closeRoomAndNotify(code, 'host');
      removed += 1;
    }
  }
  return removed;
}

setInterval(pruneStaleRooms, 4_000).unref?.();

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id',
  });
  res.end(body);
}

async function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

// ---------------- RFC 6455 WebSocket Helpers (supports fragmented frames & payload caps) ----------------
function encodeWsText(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWsJSON(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    socket.write(encodeWsText(JSON.stringify(obj)));
  } catch {
    // ignore broken pipe
  }
}

function decodeWsFrames(state, chunk, onMessage, onClose) {
  state.buf = state.buf.length === 0 ? chunk : Buffer.concat([state.buf, chunk]);
  if (state.buf.length > MAX_WS_PAYLOAD_BYTES * 2) {
    onClose();
    return;
  }

  while (state.buf.length >= 2) {
    const b0 = state.buf[0];
    const b1 = state.buf[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (state.buf.length < 4) return;
      payloadLen = state.buf.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (state.buf.length < 10) return;
      const bigLen = state.buf.readBigUInt64BE(2);
      if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
        onClose();
        return;
      }
      payloadLen = Number(bigLen);
      offset = 10;
    }

    if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
      onClose();
      return;
    }

    const maskLen = masked ? 4 : 0;
    const frameLen = offset + maskLen + payloadLen;
    if (state.buf.length < frameLen) return;

    let payload = state.buf.subarray(offset + maskLen, frameLen);
    if (masked) {
      const mask = state.buf.subarray(offset, offset + 4);
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }
    state.buf = state.buf.subarray(frameLen);

    if (opcode === 0x8) {
      onClose();
      return;
    } else if (opcode === 0x9) {
      try {
        const pong = Buffer.concat([
          Buffer.from([0x8a, payload.length < 126 ? payload.length : 0]),
          payload.length < 126 ? payload : Buffer.alloc(0),
        ]);
        state.socket.write(pong);
      } catch {
        // ignore
      }
    } else if (opcode === 0x1 || opcode === 0x0) {
      if (opcode === 0x1) {
        state.fragChunks = [payload];
        state.fragBytes = payload.length;
      } else if (state.fragChunks) {
        state.fragBytes += payload.length;
        if (state.fragBytes > MAX_WS_PAYLOAD_BYTES) {
          onClose();
          return;
        }
        state.fragChunks.push(payload);
      }
      if (fin && state.fragChunks) {
        const full =
          state.fragChunks.length === 1 ? state.fragChunks[0] : Buffer.concat(state.fragChunks);
        state.fragChunks = null;
        state.fragBytes = 0;
        onMessage(full.toString('utf8'));
      }
    }
  }
}

function buildOnlinePresenceSnapshot() {
  const byUid = new Map();
  const anonKeys = new Set();
  const allKeys = new Set();
  const matchKeys = new Set();
  let anonIdx = 0;
  for (const sock of lobbyWatchers) {
    if (!sock || sock.destroyed) continue;
    const meta = lobbyPresenceMeta.get(sock);
    const uid = meta?.uid || '';
    const key = uid || meta?.cid || meta?.key || `anon_${++anonIdx}`;
    allKeys.add(key);
    if (meta?.inMatch) matchKeys.add(key);
    if (uid) {
      const cur = byUid.get(uid);
      const act = meta?.activity ?? null;
      if (cur) {
        cur.tabs += 1;
        if (meta?.inMatch) cur.inMatch = true;
        if (act && (!cur.activity || (cur.activity.kind === 'menu' && act.kind !== 'menu'))) {
          cur.activity = act;
        }
      } else {
        byUid.set(uid, {
          inMatch: Boolean(meta?.inMatch),
          tabs: 1,
          connectedAt: meta?.connectedAt ?? null,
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

function disconnectMatchingSockets(predicate, reason) {
  let closed = false;
  for (const sock of [...lobbyWatchers]) {
    const meta = lobbyPresenceMeta.get(sock);
    if (!predicate(meta, null)) continue;
    closed = true;
    leaveRankParty(sock, meta?.uid);
    removeFromRankQueues(sock, meta?.uid, false);
    try {
      sendWsJSON(sock, { __sys: 'account_revoked', reason });
      sock.end();
    } catch {
      // ignore
    }
    lobbyWatchers.delete(sock);
    lobbyPresenceMeta.delete(sock);
  }
  for (const peers of wsRooms.values()) {
    for (const peer of [...peers]) {
      if (!predicate(null, peer)) continue;
      try {
        sendWsJSON(peer.socket, { __sys: 'account_revoked', reason });
        peer.socket.end();
      } catch {
        // ignore
      }
      peers.delete(peer);
    }
  }
  if (closed) schedulePresenceBroadcast();
}

function disconnectUserLobbySockets(userId, reason) {
  if (!userId) return;
  disconnectMatchingSockets((meta, peer) => (meta ? meta.uid === userId : peer?.uid === userId), reason);
}

function disconnectNetworkLobbySockets(netTag, reason) {
  if (!netTag || netTag === 'loopback') return;
  disconnectMatchingSockets(
    (meta, peer) =>
      meta
        ? meta.ipHash === netTag || meta.subnetTag === netTag
        : peer?.netTag === netTag || peer?.subnetTag === netTag,
    reason
  );
}

function handleApi(req, res, urlObj) {
  if (
    handleAuthOrProfileApi(req, res, urlObj, readBody, {
      getOnlineSnapshot: buildOnlinePresenceSnapshot,
      getActivityLogs: () => recentActivityLogs,
      getActiveRooms: () => getSortedPublicRooms(),
      resolveUserLiveStatus: resolveNodeUserLiveStatus,
      onFriendEvent: (ev) => {
        pushToUserNodeLobbySockets(ev.targetUid, {
          __sys: 'friend_event',
          kind: ev.kind,
          fromUid: ev.fromUid,
          fromName: ev.fromName,
          pendingCount: ev.targetPendingCount,
        });
      },
      disconnectUserSockets: disconnectUserLobbySockets,
      disconnectNetworkSockets: disconnectNetworkLobbySockets,
      forceCloseRoom: (code, reason) => {
        const clean = sanitizeCode(code);
        if (!clean) return { ok: false, code: '' };
        closeRoomAndNotify(clean, 'host', reason || 'Quản trị viên đã đóng bàn này.');
        return { ok: true, code: clean };
      },
      sweepStaleRooms: () => {
        const checked = rooms.size;
        const removed = pruneStaleRooms();
        return { checked, removed, remaining: rooms.size };
      },
      onShopCatalogUpdated: (shopCatalog) => {
        broadcastLobbyEvent({ __sys: 'shop_catalog', shopCatalog });
      },
      getHallAdminDetails: getHallAdminDetailsNode,
      onHallPolicyUpdated: () => {
        broadcastHallsSnapshot();
      },
      onHallAdminAction: handleNodeHallAdminAction,
    })
  ) {
    return true;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id, X-Invite-Claim, Authorization',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return true;
  }

  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/api/')) return false;

  if (pathname === '/api/health' && req.method === 'GET') {
    const stats = computePresenceStats();
    sendJSON(res, 200, {
      ok: true,
      arch: 'node-v5',
      rooms: rooms.size,
      lobbyWatchers: lobbyWatchers.size,
      online: stats.online,
      inMatch: stats.inMatch,
      uptimeSec: Math.round(process.uptime()),
    });
    return true;
  }

  if (pathname === '/api/world-chat' && req.method === 'GET') {
    const beforeRaw = urlObj.searchParams.get('before');
    const beforeSeq = beforeRaw !== null && /^\d+$/.test(beforeRaw) ? Number(beforeRaw) : null;
    const limit = Number(urlObj.searchParams.get('limit') || 40);
    const page = queryWorldChatPage(beforeSeq, limit);
    sendJSON(res, 200, {
      ok: true,
      messages: page.messages,
      hasMore: page.hasMore,
    });
    return true;
  }

  if (pathname === '/api/halls' && req.method === 'GET') {
    sendJSON(res, 200, {
      ok: true,
      halls: getHallSummaries(),
      serverTime: Date.now(),
    });
    return true;
  }

  if (pathname === '/api/rooms' && req.method === 'GET') {
    const modeFilter = urlObj.searchParams.get('mode') || '';
    const stats = computePresenceStats();
    sendJSON(res, 200, {
      rooms: getSortedPublicRooms(modeFilter),
      halls: getHallSummaries(),
      online: stats.online,
      inMatch: stats.inMatch,
      serverTime: Date.now(),
    });
    return true;
  }

  if (pathname === '/api/rooms' && req.method === 'POST') {
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    const verifiedHost = resolveWsAuthUser(req);
    if (net.banned && !verifiedHost?.isAdmin) {
      sendJSON(res, 403, { error: 'Mạng IP của bạn đã bị quản trị viên chặn.' });
      return true;
    }
    const originHeader = String(req.headers['origin'] || '');
    const reqOrigin = `http://${req.headers['host'] || 'localhost'}`;
    const extraAllowed = String(process.env.ALLOWED_ORIGINS || '').trim();
    if (originHeader && !isAllowedHttpOrigin(originHeader, reqOrigin, extraAllowed)) {
      sendJSON(res, 403, { error: 'Origin không được phép.' });
      return true;
    }
    readBody(req).then((body) => {
      const code = sanitizeCode(body.code) || crypto.randomBytes(3).toString('hex').toUpperCase();
      const now = Date.now();
      const existing = rooms.get(code);
      const incomingCid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
      if (existing && existing.hostClientId && incomingCid !== existing.hostClientId) {
        sendJSON(res, 403, { error: 'Mã bàn đã thuộc về chủ phòng khác.' });
        return;
      }
      if (existing?.isRanked) {
        sendJSON(res, 403, { error: 'Không thể ghi đè bàn Đấu Rank.' });
        return;
      }
      const rawHostName = verifiedHost
        ? verifiedHost.displayName
        : sanitizeStr(body.hostName, 22, 'Chủ bàn');
      const hostIsAdmin = Boolean(verifiedHost?.isAdmin);
      const safeHostName = !hostIsAdmin && isReservedAdminDisplayName(rawHostName) ? 'Chủ bàn' : rawHostName;
      const reqCloth = table.validCloth(body.hostCloth ?? body.clothId ?? verifiedHost?.selectedCloth ?? existing?.clothId);
      const verifiedCloth = verifiedHost
        ? (Array.isArray(verifiedHost.unlockedCloths) && verifiedHost.unlockedCloths.includes(reqCloth)
            ? reqCloth
            : table.validCloth(verifiedHost.selectedCloth))
        : 'navy';
      const { hasHost, liveCount } = getRoomPeerFlags(code);
      const room = {
        code,
        name: sanitizeStr(body.name, 42, `Bàn #${code}`),
        hostName: safeHostName,
        hostChampion: sanitizeStr(body.hostChampion, 16, 'streetman'),
        hostCue: sanitizeStr(body.hostCue, 16, verifiedHost?.selectedCue || existing?.hostCue || 'classic'),
        hostUserId: verifiedHost ? verifiedHost.id : '',
        hostIsAdmin,
        hostRankPoints: verifiedHost ? verifiedHost.rankPoints : undefined,
        maxPlayers: table.capacity(body.gameMode, body.maxPlayers),
        seats: existing?.seats,
        spectators: existing?.spectators,
        nextSpecSeq: existing?.nextSpecSeq,
        liveMatch: existing?.liveMatch || null,
        verifyFailures: existing?.verifyFailures || {},
        admissions: existing?.admissions || {},
        isRanked: false,
        teamSize: 1,
        casualSettled: existing?.casualSettled || false,
        matchNum: existing?.matchNum || 1,
        guestName: existing?.guestName || '',
        guestChampion: existing?.guestChampion || '',
        hostClientId: incomingCid || existing?.hostClientId || '',
        guestClientId: existing?.guestClientId || '',
        hostDisconnectedAt: hasHost ? null : now,
        guestDisconnectedAt: existing?.guestDisconnectedAt ?? null,
        gameMode: ['pool8', 'pool9', 'carom3c', 'libre'].includes(body.gameMode) ? body.gameMode : 'pool8',
        mapId: table.validMap(body.mapId ?? existing?.mapId),
        clothId: verifiedCloth,
        assistLevel: ['full', 'short', 'realistic'].includes(body.assistLevel) ? body.assistLevel : 'short',
        targetScore: Math.max(5, Math.min(50, Number(body.targetScore) || 12)),
        chalkEnabled: body.chalkEnabled !== false,
        isPublic: body.isPublic !== false,
        password: sanitizeStr(body.password, 24, ''),
        status: existing?.status === 'playing' ? 'playing' : 'waiting',
        players: Math.max(1, liveCount || existing?.players || 1),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        _lobbyListed: existing?._lobbyListed || false,
      };
      table.initialize(room);
      rooms.set(code, room);
      syncRoomToLobby(room);
      sendJSON(res, 200, { room: toPublicRoom(room) });
    });
    return true;
  }

  const mRoom = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(heartbeat|verify|close|leave))?$/);
  if (mRoom) {
    const code = sanitizeCode(mRoom[1]);
    const action = mRoom[2] || '';

    if (!action && req.method === 'GET') {
      const r = rooms.get(code);
      if (!r) {
        sendJSON(res, 404, { error: 'Không tìm thấy bàn này.' });
        return true;
      }
      sendJSON(res, 200, { room: toPublicRoom(r) });
      return true;
    }

    if ((!action && req.method === 'DELETE') || (action === 'close' && req.method === 'POST')) {
      readBody(req).then((body) => {
        const r = rooms.get(code);
        if (!r) {
          sendJSON(res, 200, { ok: true });
          return;
        }
        const reqCid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
        if (r.hostClientId && reqCid !== r.hostClientId) {
          sendJSON(res, 403, { ok: false, error: 'Chỉ chủ bàn mới có quyền đóng phòng.' });
          return;
        }
        closeRoomAndNotify(code, 'host');
        sendJSON(res, 200, { ok: true });
      });
      return true;
    }

    if (action === 'leave' && req.method === 'POST') {
      readBody(req).then((body) => {
        const reqCid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
        if (reqCid) {
          handleVoluntaryLeave(code, reqCid);
        }
        sendJSON(res, 200, { ok: true });
      });
      return true;
    }

    if (action === 'verify' && req.method === 'POST') {
      readBody(req).then((body) => {
        const r = rooms.get(code);
        if (!r) {
          sendJSON(res, 404, { ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' });
          return;
        }
        const cid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
        const throttleKey = cid || sanitizeStr(req.socket?.remoteAddress, 48, 'anon');
        const now = Date.now();
        r.verifyFailures ??= {};
        const failRec = r.verifyFailures[throttleKey];
        if (failRec && failRec.resetAt > now && failRec.count >= VERIFY_MAX_FAILURES) {
          sendJSON(res, 429, {
            ok: false,
            error: 'Nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 30 giây.',
          });
          return;
        }
        table.initialize(r);
        const isSameGuestReturning = r.seats.some(s => s.id === cid && !s.left);
        const roomFullOrPlaying = r.status === 'playing' || r.seats.length >= r.maxPlayers;
        const asSpectator = body.spectate === true || (!isSameGuestReturning && roomFullOrPlaying);
        const authCallerForKick = resolveWsAuthUser(req);
        const kickedRemSec = table.isKicked(r, cid, authCallerForKick?.id);
        if (kickedRemSec > 0) {
          sendJSON(res, 403, {
            ok: false,
            error: `Bạn vừa bị mời khỏi phòng. Vui lòng thử lại sau ${kickedRemSec} giây.`,
          });
          return;
        }
        if (!table.canJoin(r, cid, asSpectator, authCallerForKick?.id)) {
          sendJSON(res, 409, {
            ok: false,
            error: asSpectator
              ? 'Phòng đã đạt giới hạn số người xem.'
              : 'Bàn đã đầy hoặc đang chơi.',
          });
          return;
        }
        const verifiedCaller =
          req.headers['x-invite-claim'] === '1' ? resolveWsAuthUser(req) : null;
        const verifiedInviteUid = verifiedCaller ? verifiedCaller.id : '';
        const hasValidInviteGrant =
          Boolean(verifiedInviteUid) &&
          (r.invitedUids?.[verifiedInviteUid] ?? 0) > now;
        if (r.password && !hasValidInviteGrant && String(body.password ?? '').trim() !== r.password) {
          const prevCount = failRec && failRec.resetAt > now ? failRec.count : 0;
          r.verifyFailures[throttleKey] = { count: prevCount + 1, resetAt: now + VERIFY_LOCKOUT_MS };
          sendJSON(res, 403, { ok: false, error: 'Mật khẩu phòng không chính xác.' });
          return;
        }
        if (hasValidInviteGrant && r.invitedUids) {
          delete r.invitedUids[verifiedInviteUid];
        }
        delete r.verifyFailures[throttleKey];
        r.admissions = {...r.admissions, [cid]: now + 30000};
        sendJSON(res, 200, {
          ok: true,
          spectate: asSpectator,
          rejoin: !asSpectator && isSameGuestReturning && r.status === 'playing',
          room: toPublicRoom(r),
        });
      });
      return true;
    }

    if (action === 'heartbeat' && req.method === 'POST') {
      readBody(req).then((body) => {
        const r = rooms.get(code);
        if (!r) {
          sendJSON(res, 404, { ok: false });
          return;
        }
        const reqCid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
        if (r.hostClientId && reqCid !== r.hostClientId) {
          sendJSON(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        applyRoomMetaPatch(r, body);
        sendJSON(res, 200, { ok: true, room: toPublicRoom(r) });
      });
      return true;
    }
  }

  sendJSON(res, 404, { error: 'Not found' });
  return true;
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/' || !reqPath) reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath);

  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (!path.extname(safePath)) {
      filePath = path.join(DIST_DIR, 'index.html');
    } else {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const relUnix = reqPath.replace(/\\/g, '/');
  const cacheControl =
    ext === '.html' || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('sw.js')
      ? 'no-cache'
      : relUnix.startsWith('/_immutable/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400, stale-while-revalidate=604800';

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const canCompress = COMPRESSIBLE_EXTS.has(ext);
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  };

  const rawStream = fs.createReadStream(filePath);
  if (canCompress && acceptEnc.includes('br')) {
    headers['Content-Encoding'] = 'br';
    headers['Vary'] = 'Accept-Encoding';
    res.writeHead(200, headers);
    rawStream.pipe(zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })).pipe(res);
    return;
  }
  if (canCompress && acceptEnc.includes('gzip')) {
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
    res.writeHead(200, headers);
    rawStream.pipe(zlib.createGzip({ level: 6 })).pipe(res);
    return;
  }

  res.writeHead(200, headers);
  rawStream.pipe(res);
}

function acceptWsHandshake(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return false;
  }
  const acceptKey = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.setNoDelay?.(true);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
  );
  return true;
}

const server = http.createServer((req, res) => {
  applySecurityHeaders(req, res);
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  if (handleApi(req, res, urlObj)) return;
  serveStatic(req, res, urlObj);
});

server.on('upgrade', (req, socket) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const originHeader = String(req.headers['origin'] || '');
  const reqOrigin = `http://${req.headers.host || 'localhost'}`;
  const extraAllowed = String(process.env.ALLOWED_ORIGINS || '').trim();
  if (originHeader && !isAllowedHttpOrigin(originHeader, reqOrigin, extraAllowed)) {
    socket.destroy();
    return;
  }

  // 1b. Persistent 3D Social Hall WebSocket (`/ws/hall?hall=hongvan|lamdien|moccang&cid=...`)
  if (urlObj.pathname === '/ws/hall') {
    const def = getHallDef(urlObj.searchParams.get('hall'));
    if (!def) {
      socket.destroy();
      return;
    }
    const hall = hallStateById.get(def.id);
    if (!hall) {
      socket.destroy();
      return;
    }
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    const authUser = resolveWsAuthUser(req);
    if (net.banned && !authUser?.isAdmin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nIP blocked');
      socket.destroy();
      return;
    }
    if (!acceptWsHandshake(req, socket)) return;

    const cid = sanitizeStr(urlObj.searchParams.get('cid'), 48, '') || `hv_${crypto.randomBytes(4).toString('hex')}`;
    const hallPolicy = getHallAdminPolicy();
    const hallCfg = hallPolicy.halls?.[def.id];
    const effectiveMaxPlayers = getHallEffectiveMaxPlayers(hallPolicy, def.id);
    const curSummary = getHallSummaries().find((s) => s.id === def.id);
    if (hallCfg?.mode === 'closed' && !authUser?.isAdmin) {
      sendWsJSON(socket, {
        __sys: 'hall_rejected',
        reason: hallCfg.notice
          ? `Sảnh ${def.name} đang bảo trì: ${hallCfg.notice}`
          : `Sảnh ${def.name} hiện đang tạm khóa để bảo trì.`,
      });
      try { socket.end(); } catch {}
      return;
    }
    if (curSummary && !curSummary.unlocked && !authUser?.isAdmin) {
      sendWsJSON(socket, {
        __sys: 'hall_rejected',
        reason: `Sảnh ${def.name} chưa mở. Vui lòng chọn sảnh đang hoạt động.`,
      });
      try { socket.end(); } catch {}
      return;
    }
    let replacedExisting = false;
    for (const [oldSock, m] of hall.visitors.entries()) {
      if (m.cid === cid) {
        replacedExisting = true;
        hall.visitors.delete(oldSock);
        try { oldSock.end(); } catch {}
      }
    }
    if (hall.visitors.size >= effectiveMaxPlayers && !authUser?.isAdmin) {
      sendWsJSON(socket, {
        __sys: 'hall_rejected',
        reason: `Sảnh ${def.name} đã đủ ${effectiveMaxPlayers}/${effectiveMaxPlayers} người.`,
      });
      try { socket.end(); } catch {}
      return;
    }
    clearHallDisconnectTimerNode(hall, cid);
    const rejoinTbl = hall.tables.find((t) => t.players.some((p) => p.cid === cid)) || null;
    const rawName = authUser?.displayName || sanitizeStr(urlObj.searchParams.get('name'), 22, 'Cơ thủ');
    const safeName = !authUser?.isAdmin && isReservedAdminDisplayName(rawName) ? 'Cơ thủ' : rawName;
    const visitor = {
      cid,
      uid: authUser?.id || undefined,
      name: safeName,
      champion: validHallChamp(urlObj.searchParams.get('champ')),
      cue: validHallCue(urlObj.searchParams.get('cue')),
      isAdmin: Boolean(authUser?.isAdmin),
      isCoAdmin: Boolean(authUser?.isCoAdmin),
      isVerified: Boolean(authUser?.isVerified),
      x: Math.max(-25, Math.min(25, Number(urlObj.searchParams.get('x')) || 0)),
      z: Math.max(-25, Math.min(25, Number(urlObj.searchParams.get('z')) || 0)),
      yaw: Number(urlObj.searchParams.get('yaw')) || 0,
      speed: 0,
      seatChair: -1,
      nearTable: rejoinTbl ? rejoinTbl.index : -1,
      aimTable: -1,
    };
    const existingList = [...hall.visitors.values()];
    hall.visitors.set(socket, visitor);
    sendWsJSON(socket, {
      __sys: 'hall_snapshot',
      hallId: def.id,
      selfCid: cid,
      tables: hall.tables,
      visitors: existingList,
    });
    if (rejoinTbl) {
      broadcastToHallTableNear(
        hall,
        rejoinTbl.index,
        { __sys: 'hall_callout', table: rejoinTbl.index, text: `${safeName} đã kết nối lại bàn!` },
        socket
      );
    }
    broadcastToHall(hall, { __sys: 'hall_join', visitor }, socket);
    broadcastHallsSnapshot();
    if (!rejoinTbl && !replacedExisting) {
      const webhookUrl = getResolvedDiscordWebhookUrl();
      if (webhookUrl && isDiscordInviteEnabled()) {
        void DISCORD_DISPATCHER.dispatchHallJoin({
          webhookUrl,
          enabled: true,
          hallId: def.id,
          hallName: def.name,
          visitorKey: authUser?.id || cid,
          visitorName: safeName,
          players: hall.visitors.size,
          maxPlayers: effectiveMaxPlayers,
          activeTables: hall.tables.filter((t) => t.status !== 'empty').length,
        });
      }
    }

    const wsState = { buf: Buffer.alloc(0), socket, fragChunks: null, fragBytes: 0 };
    let cleanedHall = false;
    const cleanupHall = () => {
      if (cleanedHall) return;
      cleanedHall = true;
      if (!hall.visitors.delete(socket)) return;
      if (hasLiveHallVisitorForCidNode(hall, cid, socket)) return;
      hall.dirtyCids.delete(cid);
      hall.chatRate.delete(cid);
      broadcastToHall(hall, { __sys: 'hall_leave', cid }, socket);
      const playingTbl = hall.tables.find(
        (t) => t.status === 'playing' && t.players.some((p) => p.cid === cid)
      );
      if (playingTbl && hall.visitors.size > 0) {
        clearHallDisconnectTimerNode(hall, cid);
        const pName = playingTbl.players.find((p) => p.cid === cid)?.name || visitor.name || 'Cơ thủ';
        broadcastToHallTableNear(
          hall,
          playingTbl.index,
          {
            __sys: 'hall_callout',
            table: playingTbl.index,
            text: `${pName} tạm mất kết nối — giữ bàn 12 giây...`,
          },
          socket
        );
        const timer = setTimeout(() => {
          hall.disconnectTimers.delete(cid);
          if (!hasLiveHallVisitorForCidNode(hall, cid)) {
            removeCidFromHallTablesNode(hall, cid);
          }
        }, HALL_RECONNECT_GRACE_MS);
        hall.disconnectTimers.set(cid, timer);
      } else {
        clearHallDisconnectTimerNode(hall, cid);
        removeCidFromHallTablesNode(hall, cid, socket);
        if (hall.visitors.size === 0 && hall.disconnectTimers.size > 0) {
          for (const [pendingCid, t] of [...hall.disconnectTimers.entries()]) {
            clearTimeout(t);
            hall.disconnectTimers.delete(pendingCid);
            removeCidFromHallTablesNode(hall, pendingCid, socket);
          }
        }
      }
      if (hall.visitors.size === 0) {
        DISCORD_DISPATCHER.clearHall(hall.id);
      }
      broadcastHallsSnapshot();
    };
    socket.on('data', (chunk) => {
      decodeWsFrames(
        wsState,
        chunk,
        (text) => {
          if (text === '{"__sys":"ping"}') {
            sendWsJSON(socket, { __sys: 'pong' });
            return;
          }
          if (!text.startsWith('{"__sys":')) return;
          try {
            const sys = JSON.parse(text);
            const now = Date.now();
            if (sys.__sys === 'hall_pose') {
              const x = Number(sys.x);
              const z = Number(sys.z);
              if (!Number.isFinite(x) || !Number.isFinite(z)) return;
              visitor.x = Math.max(-25, Math.min(25, x));
              visitor.z = Math.max(-25, Math.min(25, z));
              visitor.yaw = Number.isFinite(Number(sys.yaw)) ? Number(sys.yaw) : 0;
              visitor.speed = Number.isFinite(Number(sys.speed)) ? Math.max(0, Math.min(6, Number(sys.speed))) : 0;
              visitor.seatChair = typeof sys.seatChair === 'number' ? Math.max(-1, Math.min(32, Math.trunc(sys.seatChair))) : -1;
              const aimTable = typeof sys.aimTable === 'number' ? Math.trunc(sys.aimTable) : -1;
              if (aimTable >= 0 && aimTable <= 3) {
                const aimAngle = Number(sys.aimAngle);
                const elev = Number(sys.elev);
                const pull = Number(sys.pull);
                const tipX = Number(sys.tipX);
                const tipY = Number(sys.tipY);
                visitor.aimTable = aimTable;
                visitor.aimAngle = Number.isFinite(aimAngle) ? aimAngle : 0;
                visitor.elev = Number.isFinite(elev) ? Math.max(4, Math.min(65, elev)) : 5;
                visitor.pull = Number.isFinite(pull) ? Math.max(0, Math.min(1, pull)) : 0;
                visitor.tipX = Number.isFinite(tipX) ? Math.max(-0.85, Math.min(0.85, tipX)) : 0;
                visitor.tipY = Number.isFinite(tipY) ? Math.max(-0.85, Math.min(0.85, tipY)) : 0;
              } else {
                visitor.aimTable = -1;
              }
              hall.dirtyCids.add(cid);
              scheduleHallPoseFlushNode(hall);
              return;
            }
            if (sys.__sys === 'hall_near') {
              visitor.nearTable =
                typeof sys.table === 'number' && sys.table >= 0 && sys.table <= 3
                  ? Math.trunc(sys.table)
                  : -1;
              return;
            }
            if (sys.__sys === 'hall_emote') {
              const eid = String(sys.emoteId || '');
              if (!['laugh', 'clap', 'jump', 'wave', 'flex', 'shrug', 'cue_flex'].includes(eid)) return;
              broadcastToHall(hall, { __sys: 'hall_emote', cid, emoteId: eid }, socket);
              return;
            }
            if (sys.__sys === 'hall_cue') {
              visitor.cue = validHallCue(sys.cue);
              broadcastToHall(hall, { __sys: 'hall_cue', cid, cue: visitor.cue }, socket);
              return;
            }
            if (sys.__sys === 'hall_chat') {
              const lastAt = hall.chatRate.get(cid) || 0;
              if (now - lastAt < 1200) return;
              const cleanText = sanitizeStr(sys.text, 60, '').replace(/[\r\n\t<>]/g, ' ').trim();
              if (!cleanText) return;
              hall.chatRate.set(cid, now);
              broadcastToHall(hall, {
                __sys: 'hall_chat',
                cid,
                name: visitor.name,
                isAdmin: visitor.isAdmin,
                isCoAdmin: Boolean(visitor.isCoAdmin),
                isVerified: Boolean(visitor.isVerified),
                text: cleanText,
                ts: now,
              });
              return;
            }
            if (sys.__sys === 'hall_table_config') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl || tbl.status === 'playing') return;
              if (tbl.players.length > 0 && tbl.players[0].cid && tbl.players[0].cid !== cid) return;
              const rawMode = String(sys.gameMode ?? '');
              if (['pool8', 'pool9', 'carom3c', 'libre'].includes(rawMode)) tbl.gameMode = rawMode;
              const rawAssist = String(sys.assistLevel ?? '');
              if (['full', 'short', 'realistic'].includes(rawAssist)) tbl.assistLevel = rawAssist;
              if (typeof sys.targetScore === 'number' && Number.isFinite(sys.targetScore)) {
                tbl.targetScore = Math.max(5, Math.min(50, Math.round(sys.targetScore)));
              }
              if (typeof sys.chalkEnabled === 'boolean') tbl.chalkEnabled = sys.chalkEnabled;
              tbl.balls = undefined;
              tbl.matchState = undefined;
              broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl, configChanged: true });
              return;
            }
            if (sys.__sys === 'hall_table_join') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl) return;
              const already = tbl.players.findIndex((p) => p.cid === cid);
              if (already >= 0) {
                sendWsJSON(socket, { __sys: 'hall_table_joined', table: tbl, seat: already });
                return;
              }
              if (tbl.players.length >= 2) {
                sendWsJSON(socket, { __sys: 'hall_callout', table: idx, text: 'Bàn đã đủ 2 người — bạn có thể đứng ngay cạnh xem trực tiếp.' });
                return;
              }
              clearHallDisconnectTimerNode(hall, cid);
              removeCidFromHallTablesNode(hall, cid);
              const seatIdx = tbl.players.length;
              tbl.players.push({
                cid,
                ...(visitor.uid ? { uid: visitor.uid } : {}),
                name: visitor.name,
                champion: visitor.champion,
                cue: visitor.cue,
                score: 0,
                ready: true,
                isAdmin: visitor.isAdmin,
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
              visitor.nearTable = idx;
              broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl });
              sendWsJSON(socket, { __sys: 'hall_table_joined', table: tbl, seat: seatIdx });
              if (tbl.status === 'playing') {
                broadcastToHallTableNear(hall, idx, { __sys: 'hall_table_start', table: tbl }, socket);
              }
              broadcastHallsSnapshot();
              return;
            }
            if (sys.__sys === 'hall_table_leave') {
              clearHallDisconnectTimerNode(hall, cid);
              removeCidFromHallTablesNode(hall, cid);
              sendWsJSON(socket, { __sys: 'hall_table_left' });
              return;
            }
            if (sys.__sys === 'hall_table_shot') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl) return;
              const seatIdx = tbl.players.findIndex((p) => p.cid === cid);
              if (seatIdx < 0) return;
              if (tbl.status === 'playing' && tbl.activePlayerIndex !== seatIdx) return;
              tbl.shotCount = (Number(tbl.shotCount) || 0) + 1;
              broadcastToHallTableNear(
                hall,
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
                socket
              );
              return;
            }
            if (sys.__sys === 'hall_table_settled') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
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
              if (Array.isArray(sys.balls)) tbl.balls = sys.balls.slice(0, 16);
              if (Array.isArray(sys.scores)) {
                sys.scores.forEach((sc, i) => {
                  if (tbl.players[i]) tbl.players[i].score = Math.max(0, Math.floor(Number(sc) || 0));
                });
              }
              if (typeof sys.activePlayerIndex === 'number') {
                tbl.activePlayerIndex = Math.max(0, Math.min(Math.max(0, tbl.players.length - 1), Math.trunc(sys.activePlayerIndex)));
              }
              if (sys.matchState !== undefined) tbl.matchState = sys.matchState;
              broadcastToHall(hall, {
                __sys: 'hall_table_update',
                table: tbl,
                settled: true,
                settledByCid: cid,
                shotSeq: tbl.shotCount || 0,
              });
              if (
                tbl.status === 'playing' &&
                !tbl.casualSettled &&
                tbl.matchState?.gameOver === true &&
                typeof tbl.matchState?.winnerIndex === 'number'
              ) {
                settleNodeHallTable(hall, tbl, tbl.matchState.winnerIndex, -1, tbl.matchState);
              }
              return;
            }
            if (sys.__sys === 'hall_table_chalk') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl) return;
              const seatIdx = tbl.players.findIndex((p) => p.cid === cid);
              if (seatIdx < 0) return;
              const cubeIndex = sys.cubeIndex === 1 ? 1 : 0;
              let validNextSpot;
              if (sys.nextSpot && typeof sys.nextSpot === 'object') {
                const nx = Number(sys.nextSpot.x);
                const nz = Number(sys.nextSpot.z);
                const nyaw = Number(sys.nextSpot.yaw) || 0;
                const nuses = Math.max(0, Math.min(2, Math.trunc(Number(sys.nextSpot.uses) || 0)));
                if (Number.isFinite(nx) && Number.isFinite(nz) && Math.abs(nx) <= 1.7 && Math.abs(nz) <= 1.0) {
                  validNextSpot = {
                    x: Math.round(nx * 1000) / 1000,
                    z: Math.round(nz * 1000) / 1000,
                    yaw: Math.round(nyaw * 1000) / 1000,
                    uses: nuses,
                  };
                }
              }
              if (tbl.matchState?.players?.[seatIdx]) {
                tbl.matchState.players[seatIdx].chalkCharges = 3;
                tbl.matchState.players[seatIdx].noChalkStreak = 0;
                if (validNextSpot) {
                  const spots = Array.isArray(tbl.matchState.chalkSpots) && tbl.matchState.chalkSpots.length >= 2
                    ? tbl.matchState.chalkSpots.slice(0, 2).map((s) => ({ ...s }))
                    : [{ ...(tbl.matchState.chalkSpot || validNextSpot) }, { ...validNextSpot }];
                  spots[cubeIndex] = { ...validNextSpot };
                  tbl.matchState.chalkSpots = spots;
                  tbl.matchState.chalkSpot = { ...spots[0] };
                }
              }
              broadcastToHallTableNear(
                hall,
                idx,
                {
                  __sys: 'hall_table_chalk',
                  table: idx,
                  seat: seatIdx,
                  cid,
                  cubeIndex,
                  ...(validNextSpot ? { nextSpot: validNextSpot } : {}),
                },
                socket
              );
              return;
            }
            if (sys.__sys === 'hall_table_place_ball') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl || !tbl.players.some((p) => p.cid === cid)) return;
              broadcastToHallTableNear(
                hall,
                idx,
                {
                  __sys: 'hall_table_place_ball',
                  table: idx,
                  x: Number(sys.x) || 0,
                  z: Number(sys.z) || 0,
                  cueBallId: Number(sys.cueBallId) || 0,
                },
                socket
              );
              return;
            }
            if (sys.__sys === 'hall_table_rematch') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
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
              broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl });
              broadcastToHallTableNear(hall, idx, { __sys: 'hall_table_start', table: tbl });
              return;
            }
            if (sys.__sys === 'hall_table_callout') {
              const idx = Math.trunc(Number(sys.table));
              if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
              const tbl = hall.tables[idx];
              if (!tbl || tbl.status === 'playing') return;
              const lastCo = hall.calloutRate.get(idx) || 0;
              if (now - lastCo < 20_000) return;
              hall.calloutRate.set(idx, now);
              const ml = { pool8: '8 bi', pool9: '9 bi', libre: 'Líp', carom3c: '3 băng' };
              tbl.calloutText = `${visitor.name} hô kèo · Bàn ${idx + 1} (${ml[tbl.gameMode] || tbl.gameMode})`;
              tbl.calloutUntil = now + 18_000;
              broadcastToHall(hall, { __sys: 'hall_table_update', table: tbl });
              broadcastToHall(hall, {
                __sys: 'hall_callout',
                table: idx,
                text: tbl.calloutText,
                until: tbl.calloutUntil,
              });
              return;
            }
          } catch {
            // ignore
          }
        },
        cleanupHall
      );
    });
    socket.on('close', cleanupHall);
    socket.on('error', cleanupHall);
    return;
  }

  // 1. Live Lobby Push Stream (`/ws/lobby`)
  if (urlObj.pathname === '/ws/lobby') {
    const cid = sanitizeStr(urlObj.searchParams.get('cid'), 48, '');
    const authUser = resolveWsAuthUser(req);
    const uid = authUser ? authUser.id : '';
    const clientIp = extractHttpClientIp(req);
    const net = inspectNetwork(clientIp);
    if (net.banned && !authUser?.isAdmin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nIP blocked');
      socket.destroy();
      return;
    }
    if (!net.isLoopback) {
      let sameNetSockets = 0;
      const sameNetUids = new Set();
      for (const sock of lobbyWatchers) {
        if (!sock || sock.destroyed) continue;
        const m = lobbyPresenceMeta.get(sock);
        if (!m || m.ipHash !== net.netTag) continue;
        sameNetSockets += 1;
        if (m.uid) sameNetUids.add(m.uid);
      }
      if (sameNetSockets >= MAX_CONCURRENT_SOCKETS_PER_IP) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\nContent-Type: text/plain\r\n\r\nToo many connections');
        socket.destroy();
        return;
      }
      if (uid && !authUser?.isAdmin && !sameNetUids.has(uid) && sameNetUids.size >= MAX_CONCURRENT_ACCOUNTS_PER_IP) {
        if (!acceptWsHandshake(req, socket)) return;
        sendWsJSON(socket, {
          __sys: 'account_revoked',
          reason: `Mạng IP của bạn đã đạt giới hạn ${MAX_CONCURRENT_ACCOUNTS_PER_IP} tài khoản trực tuyến cùng lúc.`,
        });
        try { socket.end(); } catch {}
        return;
      }
    }
    if (!acceptWsHandshake(req, socket)) return;
    if (uid) touchUserNetwork(uid, clientIp);
    const ipHash = net.netTag;
    const subnetTag = net.subnetTag;
    const inMatch = urlObj.searchParams.get('inMatch') === '1';
    const key = uid || cid || `s_${crypto.randomBytes(4).toString('hex')}`;
    lobbyWatchers.add(socket);
    lobbyPresenceMeta.set(socket, {
      key,
      cid,
      uid,
      ipHash,
      subnetTag,
      authenticated: Boolean(authUser),
      isAdmin: Boolean(authUser?.isAdmin),
      inMatch,
      connectedAt: Date.now(),
    });
    const stats = computePresenceStats();
    const pendingFriendCount = uid ? getIncomingFriendCount(uid) : 0;
    sendWsJSON(socket, {
      __sys: 'lobby_snapshot',
      rooms: getSortedPublicRooms(),
      halls: getHallSummaries(),
      worldChat: inMatch ? [] : worldChatHistory,
      hasMoreWorldChat: inMatch ? false : hasOlderWorldChat(),
      pendingFriendCount,
      online: stats.online,
      inMatch: stats.inMatch,
      serverTime: Date.now(),
    });
    schedulePresenceBroadcast();

    const wsState = { buf: Buffer.alloc(0), socket, fragChunks: null, fragBytes: 0 };
    let lobbyRateCount = 0;
    let lobbyRateWindow = Date.now();
    let cleaned = false;
    const cleanupLobby = () => {
      if (cleaned) return;
      cleaned = true;
      const meta = lobbyPresenceMeta.get(socket);
      if (meta?.uid && meta.activity) {
        try { persistLastActivity(meta.uid, meta.activity); } catch { /* ignore */ }
      }
      leaveRankParty(socket);
      removeFromRankQueues(socket, undefined, true);
      lobbyWatchers.delete(socket);
      lobbyPresenceMeta.delete(socket);
      schedulePresenceBroadcast(socket);
    };

    socket.on('data', (chunk) => {
      decodeWsFrames(
        wsState,
        chunk,
        (text) => {
          const msgNow = Date.now();
          if (msgNow - lobbyRateWindow >= 1000) {
            lobbyRateWindow = msgNow;
            lobbyRateCount = 1;
          } else {
            lobbyRateCount += 1;
            if (lobbyRateCount > 28) return;
          }
          if (text === '{"__sys":"ping"}') {
            sendWsJSON(socket, { __sys: 'pong' });
            return;
          }
          if (text && text.length <= 1024 && text.startsWith('{"__sys":')) {
            try {
              const parsed = JSON.parse(text);
              if (parsed.__sys === 'presence_state') {
                const prev = lobbyPresenceMeta.get(socket) || {
                  key,
                  cid,
                  uid: '',
                  authenticated: false,
                  isAdmin: false,
                  inMatch: false,
                };
                const nextUid = prev.authenticated ? prev.uid : '';
                const nextInMatch = typeof parsed.inMatch === 'boolean' ? parsed.inMatch : prev.inMatch;
                const validKinds = new Set(['menu', 'practice', 'ai', 'room_wait', 'room_play', 'ranked', 'spectate', 'hall_walk', 'hall_play']);
                let nextActivity = prev.activity ?? null;
                if (parsed.activity && typeof parsed.activity === 'object' && validKinds.has(String(parsed.activity.kind))) {
                  nextActivity = {
                    kind: String(parsed.activity.kind),
                    detail: String(parsed.activity.detail || '').slice(0, 64),
                    lastAction: parsed.activity.lastAction ? String(parsed.activity.lastAction).slice(0, 64) : undefined,
                    roomCode: parsed.activity.roomCode ? String(parsed.activity.roomCode).toUpperCase().slice(0, 10) : undefined,
                    hallId: parsed.activity.hallId ? String(parsed.activity.hallId).toLowerCase().slice(0, 20) : undefined,
                    gameMode: parsed.activity.gameMode ? String(parsed.activity.gameMode).toLowerCase().slice(0, 16) : undefined,
                    tableIndex: parsed.activity.tableIndex !== undefined && parsed.activity.tableIndex !== null && parsed.activity.tableIndex !== '' && Number.isInteger(Number(parsed.activity.tableIndex)) ? Math.max(0, Math.min(9, Math.trunc(Number(parsed.activity.tableIndex)))) : undefined,
                    since: Number.isFinite(Number(parsed.activity.since)) ? Math.floor(Number(parsed.activity.since)) : Date.now(),
                  };
                }
                const nextKey = nextUid || prev.cid || prev.key;
                const leavingMatch = prev.inMatch && !nextInMatch;
                const prevSig = activitySignature(prev.activity);
                const nextSig = activitySignature(nextActivity);
                const actChanged = nextSig !== prevSig;
                if (nextKey !== prev.key || nextInMatch !== prev.inMatch || actChanged) {
                  lobbyPresenceMeta.set(socket, {
                    ...prev,
                    key: nextKey,
                    uid: nextUid,
                    inMatch: nextInMatch,
                    activity: nextActivity,
                    connectedAt: prev.connectedAt || Date.now(),
                  });
                  if (actChanged && nextUid && nextActivity) {
                    const now = Date.now();
                    const lastLog = lastLoggedActivitySig.get(nextUid);
                    if (!lastLog || lastLog.sig !== nextSig || now - lastLog.at >= ACTIVITY_LOG_DEDUPE_MS) {
                      lastLoggedActivitySig.set(nextUid, { sig: nextSig, at: now });
                      const brief = getUserBrief(nextUid);
                      recentActivityLogs.unshift({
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
                      if (recentActivityLogs.length > ACTIVITY_LOG_LIMIT) {
                        recentActivityLogs.length = ACTIVITY_LOG_LIMIT;
                      }
                    }
                    if (
                      MAJOR_PERSIST_ACTIVITY_KINDS.has(nextActivity.kind) &&
                      now - (lastActivityPersistAt.get(nextUid) || 0) >= ACTIVITY_PERSIST_THROTTLE_MS
                    ) {
                      lastActivityPersistAt.set(nextUid, now);
                      try { persistLastActivity(nextUid, nextActivity); } catch { /* ignore */ }
                    }
                  }
                  if (nextKey !== prev.key || nextInMatch !== prev.inMatch) {
                    schedulePresenceBroadcast();
                  }
                }
                if (leavingMatch && worldChatHistory.length > 0) {
                  sendWsJSON(socket, {
                    __sys: 'world_chat_history',
                    messages: worldChatHistory,
                    hasMoreWorldChat: hasOlderWorldChat(),
                  });
                }
              } else if (parsed.__sys === 'world_chat_send') {
                const meta = lobbyPresenceMeta.get(socket);
                if (meta?.inMatch) return;
                const rateKey = meta?.uid || meta?.cid || meta?.key || 'anon';
                const now = Date.now();
                const lastAt = chatRateByKey.get(rateKey) || 0;
                if (now - lastAt < WORLD_CHAT_COOLDOWN_MS) {
                  sendWsJSON(socket, { __sys: 'world_notice', error: 'Bạn nhắn hơi nhanh, chờ 1–2 giây rồi gửi tiếp.' });
                  return;
                }
                const textClean = sanitizeStr(parsed.text, 140, '');
                if (!textClean) return;
                const summary = meta?.authenticated && meta.uid ? getUserSummaryForQueue(meta.uid) : null;
                const rawSender = summary?.displayName || sanitizeStr(parsed.sender, 22, 'Cơ thủ');
                const isAdmin = Boolean(meta?.isAdmin && summary?.isAdmin);
                const sender = !isAdmin && isReservedAdminDisplayName(rawSender) ? 'Cơ thủ' : rawSender;
                chatRateByKey.set(rateKey, now);
                const entry = {
                  id: `wc_${now.toString(36)}_${(++worldMsgSeq).toString(36)}`,
                  kind: 'chat',
                  sender,
                  ...(summary?.id ? { senderUid: summary.id } : {}),
                  text: textClean,
                  ts: now,
                  ...(isAdmin ? { isAdmin: true } : {}),
                  ...(!isAdmin && summary?.isCoAdmin ? { isCoAdmin: true } : {}),
                  ...(summary?.isVerified ? { isVerified: true } : {}),
                };
                pushWorldEntryToMenuClients(entry, socket);
              } else if (parsed.__sys === 'world_megaphone_send') {
                const meta = lobbyPresenceMeta.get(socket);
                if (meta?.inMatch) return;
                const rateKey = meta?.uid || meta?.cid || meta?.key || 'anon';
                const now = Date.now();
                const lastAt = megaphoneRateByKey.get(rateKey) || 0;
                const remainMs = WORLD_MEGAPHONE_COOLDOWN_MS - (now - lastAt);
                if (remainMs > 0) {
                  const totalSec = Math.max(1, Math.ceil(remainMs / 1000));
                  const m = Math.floor(totalSec / 60);
                  const s = totalSec % 60;
                  const waitLabel = m > 0 ? `${m} phút ${String(s).padStart(2, '0')} giây` : `${s} giây`;
                  sendWsJSON(socket, {
                    __sys: 'world_notice',
                    error: `Loa lớn đang hồi: chờ ${waitLabel} (mỗi 5 phút dùng 1 lần).`,
                    megaphoneRetryAt: lastAt + WORLD_MEGAPHONE_COOLDOWN_MS,
                  });
                  return;
                }
                const textClean = sanitizeStr(parsed.text, 110, '');
                if (!textClean) return;
                const summary = meta?.authenticated && meta.uid ? getUserSummaryForQueue(meta.uid) : null;
                const rawSender = summary?.displayName || sanitizeStr(parsed.sender, 22, 'Cơ thủ');
                const isAdmin = Boolean(meta?.isAdmin && summary?.isAdmin);
                const sender = !isAdmin && isReservedAdminDisplayName(rawSender) ? 'Cơ thủ' : rawSender;
                const rankPoints = summary ? summary.rankPoints : 0;
                megaphoneRateByKey.set(rateKey, now);
                const entry = {
                  id: `wm_${now.toString(36)}_${(++worldMsgSeq).toString(36)}`,
                  kind: 'megaphone',
                  sender,
                  ...(summary?.id ? { senderUid: summary.id } : {}),
                  text: textClean,
                  ts: now,
                  rankPoints,
                  ...(isAdmin ? { isAdmin: true } : {}),
                  ...(!isAdmin && summary?.isCoAdmin ? { isCoAdmin: true } : {}),
                  ...(summary?.isVerified ? { isVerified: true } : {}),
                };
                pushWorldEntryToMenuClients(entry, socket, { megaphone: true });
              } else if (parsed.__sys === 'rank_party_create') {
                const meta = lobbyPresenceMeta.get(socket);
                const uid = meta?.authenticated ? meta.uid : '';
                const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
                if (!uid || !cid) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để tạo tổ đội.' });
                  return;
                }
                const summary = getUserSummaryForQueue(uid);
                if (!summary) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
                  return;
                }
                const existing = findRankPartyBySocketOrUid(socket, uid);
                if (existing) {
                  const self = existing.members.find((m) => m.uid === uid);
                  if (self) {
                    self.socket = socket;
                    self.cid = cid;
                    self.displayName = summary.displayName;
                    self.champion = summary.selectedChampion;
                    self.rankPoints = summary.rankPoints;
                  }
                  broadcastRankPartyState(existing);
                  return;
                }
                removeFromRankQueues(socket, uid, true);
                let code = `D${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
                while (rankParties.has(code)) {
                  code = `D${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
                }
                const party = {
                  code,
                  members: [
                    {
                      socket,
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
                rankParties.set(code, party);
                broadcastRankPartyState(party);
              } else if (parsed.__sys === 'rank_party_join') {
                const meta = lobbyPresenceMeta.get(socket);
                const uid = meta?.authenticated ? meta.uid : '';
                const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
                const code = sanitizeCode(parsed.code);
                if (!uid || !cid) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để vào tổ đội.' });
                  return;
                }
                if (!code) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Mã tổ đội không hợp lệ.' });
                  return;
                }
                const summary = getUserSummaryForQueue(uid);
                if (!summary) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
                  return;
                }
                const party = rankParties.get(code);
                if (!party) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Không tìm thấy tổ đội hoặc mã đã hết hạn.' });
                  return;
                }
                party.members = party.members.filter((m) => !m.socket.destroyed);
                if (party.members.length === 0) {
                  rankParties.delete(code);
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Tổ đội đã giải tán.' });
                  return;
                }
                const alreadyIn = party.members.find((m) => m.uid === uid);
                if (alreadyIn) {
                  alreadyIn.socket = socket;
                  alreadyIn.cid = cid;
                  alreadyIn.displayName = summary.displayName;
                  alreadyIn.champion = summary.selectedChampion;
                  alreadyIn.rankPoints = summary.rankPoints;
                  broadcastRankPartyState(party);
                  return;
                }
                if (party.members.length >= 2) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Tổ đội đã đủ 2 người.' });
                  return;
                }
                removePartyFromRankQueues(party.code);
                leaveRankParty(socket, uid);
                removeFromRankQueues(socket, uid, true);
                party.members.push({
                  socket,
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
                broadcastRankPartyState(party);
              } else if (parsed.__sys === 'rank_party_leave') {
                const meta = lobbyPresenceMeta.get(socket);
                leaveRankParty(socket, meta?.uid);
                sendWsJSON(socket, { __sys: 'rank_party_state', party: null });
              } else if (parsed.__sys === 'rank_party_kick') {
                const meta = lobbyPresenceMeta.get(socket);
                const uid = meta?.authenticated ? meta.uid : '';
                const targetUid = sanitizeStr(parsed.targetUid, 48, '');
                if (!uid) return;
                const party = findRankPartyBySocketOrUid(socket, uid);
                if (!party || party.members[0]?.uid !== uid || !targetUid || targetUid === uid) return;
                const idx = party.members.findIndex((m) => m.uid === targetUid);
                if (idx <= 0) return;
                removePartyFromRankQueues(party.code);
                const [kicked] = party.members.splice(idx, 1);
                if (!kicked.socket.destroyed) {
                  sendWsJSON(kicked.socket, { __sys: 'rank_party_state', party: null });
                  sendWsJSON(kicked.socket, { __sys: 'rank_notice', error: 'Trưởng nhóm đã mời bạn rời tổ đội.' });
                }
                broadcastRankPartyState(party);
              } else if (parsed.__sys === 'rank_party_cue' || parsed.__sys === 'rank_party_emote') {
                const meta = lobbyPresenceMeta.get(socket);
                const party = findRankPartyBySocketOrUid(socket, meta?.uid);
                if (!party) return;
                const slot = party.members.findIndex((m) => m.socket === socket || (meta?.uid && m.uid === meta.uid));
                if (parsed.__sys === 'rank_party_cue') {
                  const member = party.members[slot];
                  if (!member || member.socket !== socket || typeof parsed.visible !== 'boolean') return;
                  if (member.showCue === parsed.visible) return;
                  member.showCue = parsed.visible;
                  broadcastRankPartyState(party);
                  return;
                }
                const emote = sanitizeStr(parsed.emote, 24, '');
                if (slot < 0 || !emote) return;
                const idleSinceMs = party.members[slot].idleSinceMs = Date.now() + 5000;
                for (const m of party.members) {
                  if (!m.socket.destroyed) sendWsJSON(m.socket, { __sys: 'rank_party_emote', slot, emote, idleSinceMs });
                }
              } else if (parsed.__sys === 'rank_party_voice') {
                const meta = lobbyPresenceMeta.get(socket);
                const party = findRankPartyBySocketOrUid(socket, meta?.uid);
                if (!party) return;
                const fromSlot = party.members.findIndex((m) => m.socket === socket || (meta?.uid && m.uid === meta.uid));
                if (fromSlot < 0) return;
                const kind = sanitizeStr(parsed.kind, 12, '');
                if (!['hello', 'bye', 'offer', 'answer', 'ice'].includes(kind)) return;
                const out = { __sys: 'rank_party_voice', fromSlot, kind };
                if (kind === 'hello') {
                  out.active = Boolean(parsed.active);
                } else if (kind === 'offer' || kind === 'answer') {
                  const sdp = parsed.sdp;
                  if (!sdp || sdp.type !== kind || typeof sdp.sdp !== 'string' || sdp.sdp.length === 0 || sdp.sdp.length > 24000) return;
                  out.sdp = { type: kind, sdp: sdp.sdp };
                } else if (kind === 'ice') {
                  const cand = parsed.candidate;
                  if (!cand || typeof cand.candidate !== 'string' || cand.candidate.length > 2048) return;
                  out.candidate = {
                    candidate: cand.candidate,
                    sdpMid: typeof cand.sdpMid === 'string' ? cand.sdpMid.slice(0, 32) : null,
                    sdpMLineIndex: typeof cand.sdpMLineIndex === 'number' ? cand.sdpMLineIndex : null,
                  };
                }
                for (let idx = 0; idx < party.members.length; idx++) {
                  if (idx === fromSlot) continue;
                  const target = party.members[idx];
                  if (!target.socket.destroyed) sendWsJSON(target.socket, out);
                }
              } else if (parsed.__sys === 'rank_queue_leave') {
                const meta = lobbyPresenceMeta.get(socket);
                removeFromRankQueues(socket, meta?.uid, true);
                sendWsJSON(socket, { __sys: 'rank_queue_state', queued: false, mode: null, queueCount: 0 });
              } else if (parsed.__sys === 'rank_queue_join') {
                const meta = lobbyPresenceMeta.get(socket);
                const mode = parsed.mode === '2v2' ? '2v2' : '1v1';
                const uid = meta?.authenticated ? meta.uid : '';
                const cid = sanitizeStr(meta?.cid || parsed.cid, 48, '');
                if (!uid || !cid) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Vui lòng đăng nhập để tham gia Đấu Rank.' });
                  return;
                }
                const summary = getUserSummaryForQueue(uid);
                if (!summary) {
                  sendWsJSON(socket, { __sys: 'rank_notice', error: 'Tài khoản không đủ điều kiện đấu Rank.' });
                  return;
                }
                if (mode === '1v1') {
                  leaveRankParty(socket, uid);
                  removeFromRankQueues(socket, uid, true);
                  rankQueues['1v1'].push({
                    members: [
                      {
                        socket,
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
                  if (countQueuedPlayers('1v1') >= 2) {
                    tryFormRankMatch('1v1');
                  } else {
                    broadcastRankQueueState('1v1');
                  }
                } else {
                  const party = findRankPartyBySocketOrUid(socket, uid);
                  if (party) {
                    party.members = party.members.filter((m) => !m.socket.destroyed);
                    if (party.members.length === 0) rankParties.delete(party.code);
                  }
                  if (party && party.members.length === 2) {
                    if (party.members[0].uid !== uid) {
                      sendWsJSON(socket, { __sys: 'rank_notice', error: 'Chờ trưởng nhóm bấm Tìm trận.' });
                      return;
                    }
                    const refreshedMembers = [];
                    for (const m of party.members) {
                      const fresh = getUserSummaryForQueue(m.uid);
                      if (!fresh) {
                        sendWsJSON(socket, { __sys: 'rank_notice', error: 'Có thành viên không đủ điều kiện đấu Rank.' });
                        return;
                      }
                      m.displayName = fresh.displayName;
                      m.champion = fresh.selectedChampion;
                      m.rankPoints = fresh.rankPoints;
                      refreshedMembers.push({ ...m, joinedAt: Date.now() });
                    }
                    removePartyFromRankQueues(party.code);
                    for (const m of refreshedMembers) removeFromRankQueues(m.socket, m.uid, false);
                    rankQueues['2v2'].push({
                      partyCode: party.code,
                      members: refreshedMembers,
                      joinedAt: Date.now(),
                    });
                  } else {
                    removeFromRankQueues(socket, uid, true);
                    rankQueues['2v2'].push({
                      partyCode: party?.code,
                      members: [
                        {
                          socket,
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
                  if (countQueuedPlayers('2v2') >= 4) {
                    tryFormRankMatch('2v2');
                  } else {
                    broadcastRankQueueState('2v2');
                  }
                }
              } else if (parsed.__sys === 'world_invite_send') {
                const meta = lobbyPresenceMeta.get(socket);
                if (meta?.inMatch) return;
                const code = sanitizeCode(parsed.code);
                if (!code) return;
                const isDuo = Boolean(parsed.isDuo);
                const rateKey = meta?.uid || meta?.cid || meta?.key || code;
                const now = Date.now();
                const lastUserAt = inviteRateByKey.get(rateKey) || 0;
                const lastRoomAt = inviteRateByKey.get(`room:${code}`) || 0;
                const remainMs = WORLD_INVITE_COOLDOWN_MS - Math.min(now - lastUserAt, now - lastRoomAt);
                if (remainMs > 0) {
                  const waitSec = Math.max(1, Math.ceil(remainMs / 1000));
                  sendWsJSON(socket, {
                    __sys: 'world_notice',
                    error: `Vui lòng chờ ${waitSec}s trước khi mời lại kênh thế giới.`,
                  });
                  return;
                }
                inviteRateByKey.set(rateKey, now);
                inviteRateByKey.set(`room:${code}`, now);
                const summary =
                  meta?.authenticated && meta.uid ? getUserSummaryForQueue(meta.uid) : null;
                const rawHostName = summary?.displayName || sanitizeStr(parsed.hostName, 22, 'Chủ bàn');
                const isAdmin = Boolean(meta?.isAdmin && summary?.isAdmin);
                const hostName = !isAdmin && isReservedAdminDisplayName(rawHostName) ? 'Chủ bàn' : rawHostName;
                const roomName = sanitizeStr(parsed.roomName, 42, isDuo ? 'Tổ đội Rank 2v2' : `Bàn #${code}`);
                const gameMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(parsed.gameMode)
                  ? parsed.gameMode
                  : 'pool8';
                const maxPlayers = isDuo ? 2 : Math.max(2, Math.min(4, Math.trunc(Number(parsed.maxPlayers) || 2)));
                const players = Math.max(1, Math.min(maxPlayers, Math.trunc(Number(parsed.players) || 1)));
                const hasPassword = isDuo ? false : Boolean(parsed.hasPassword);
                const entry = {
                  id: `wi_${now.toString(36)}_${(++worldMsgSeq).toString(36)}`,
                  kind: 'invite',
                  sender: hostName,
                  ...(summary?.id ? { senderUid: summary.id } : {}),
                  text: isDuo ? 'mời tổ đội Rank 2v2' : `mời vào bàn ${roomName}`,
                  ts: now,
                  ...(isAdmin ? { isAdmin: true } : {}),
                  invite: { code, roomName, gameMode, players, maxPlayers, hasPassword, ...(isDuo ? { isDuo: true } : {}) },
                };
                pushWorldEntryToMenuClients(entry, socket);
                if (meta?.authenticated && meta.uid) {
                  const webhookUrl = getResolvedDiscordWebhookUrl();
                  if (webhookUrl && isDiscordInviteEnabled()) {
                    if (isDuo) {
                      const party = rankParties.get(code);
                      if (party && party.members.length > 0 && party.members.length < 2 && party.members[0].uid === meta.uid) {
                        void DISCORD_DISPATCHER.dispatchInvite({
                          webhookUrl,
                          enabled: true,
                          uid: meta.uid,
                          ipHash: meta.ipHash || '',
                          code,
                          isDuo: true,
                          hostName: party.members[0].displayName || hostName,
                          roomName: 'Tổ đội Đấu Rank 2v2',
                          gameMode: 'pool8',
                          players: party.members.length,
                          maxPlayers: 2,
                          hasPassword: false,
                          siteUrl: PUBLIC_SITE_URL,
                        });
                      }
                    } else {
                      const liveRoom = rooms.get(code);
                      const isRoomHost =
                        liveRoom &&
                        !liveRoom.isRanked &&
                        liveRoom.status === 'waiting' &&
                        (liveRoom.players || 1) < (liveRoom.maxPlayers || 2) &&
                        ((liveRoom.hostUserId && liveRoom.hostUserId === meta.uid) ||
                          (meta.cid && liveRoom.hostClientId === meta.cid));
                      if (isRoomHost) {
                        void DISCORD_DISPATCHER.dispatchInvite({
                          webhookUrl,
                          enabled: true,
                          uid: meta.uid,
                          ipHash: meta.ipHash || '',
                          code: liveRoom.code,
                          isDuo: false,
                          hostName: hostName || liveRoom.hostName,
                          roomName: liveRoom.name,
                          gameMode: liveRoom.gameMode,
                          mapId: liveRoom.mapId,
                          players: liveRoom.players || 1,
                          maxPlayers: liveRoom.maxPlayers || 2,
                          hasPassword: Boolean(liveRoom.password),
                          siteUrl: PUBLIC_SITE_URL,
                        });
                      }
                    }
                  }
                }
              } else if (parsed.__sys === 'friend_invite_send') {
                const meta = lobbyPresenceMeta.get(socket);
                const fromUid = meta?.authenticated ? meta.uid : '';
                const targetUid = sanitizeStr(parsed.targetUid, 48, '');
                const code = sanitizeCode(parsed.code);
                const isDuo = parsed.kind === 'duo';
                if (!fromUid || !targetUid || fromUid === targetUid || !code) return;
                const now = Date.now();
                const pairKey = `${fromUid}->${targetUid}`;
                const lastPair = friendInviteRateByKey.get(pairKey) || 0;
                if (now - lastPair < 10_000) {
                  sendWsJSON(socket, {
                    __sys: 'friend_invite_ack',
                    ok: false,
                    error: `Vui lòng chờ ${Math.max(1, Math.ceil((10_000 - (now - lastPair)) / 1000))}s trước khi mời lại người này.`,
                  });
                  return;
                }
                if (areUsersBlocked(fromUid, targetUid)) {
                  sendWsJSON(socket, {
                    __sys: 'friend_invite_ack',
                    ok: false,
                    error: 'Không thể gửi lời mời tới người chơi này.',
                  });
                  return;
                }
                const senderSummary = getUserSummaryForQueue(fromUid);
                if (!senderSummary) return;

                if (isDuo) {
                  const party = rankParties.get(code);
                  if (!party || party.members.length >= 2 || !party.members.some((m) => m.uid === fromUid)) {
                    sendWsJSON(socket, {
                      __sys: 'friend_invite_ack',
                      ok: false,
                      error: 'Tổ đội 2v2 không tồn tại hoặc đã đủ người.',
                    });
                    return;
                  }
                  friendInviteRateByKey.set(pairKey, now);
                  const delivered = pushToUserNodeLobbySockets(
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
                  sendWsJSON(socket, {
                    __sys: 'friend_invite_ack',
                    ok: delivered > 0,
                    targetUid,
                    error: delivered > 0 ? undefined : 'Người chơi đang trong trận hoặc ngoại tuyến.',
                  });
                  return;
                }

                const liveRoom = rooms.get(code);
                const isMember =
                  liveRoom &&
                  !liveRoom.isRanked &&
                  (liveRoom.hostUserId === fromUid ||
                    liveRoom.hostClientId === meta?.cid ||
                    (Array.isArray(liveRoom.seats) &&
                      liveRoom.seats.some((s) => !s.left && (s.userId === fromUid || s.id === meta?.cid))));
                if (!isMember) {
                  sendWsJSON(socket, {
                    __sys: 'friend_invite_ack',
                    ok: false,
                    error: 'Bạn cần ngồi trong bàn này để gửi lời mời.',
                  });
                  return;
                }
                let granted = false;
                if (liveRoom.password) {
                  liveRoom.invitedUids ??= {};
                  liveRoom.invitedUids[targetUid] = now + 90_000;
                  granted = true;
                }
                friendInviteRateByKey.set(pairKey, now);
                const delivered = pushToUserNodeLobbySockets(
                  targetUid,
                  {
                    __sys: 'friend_invite',
                    kind: 'room',
                    code: liveRoom.code,
                    roomName: liveRoom.name,
                    gameMode: liveRoom.gameMode,
                    fromUid,
                    fromName: senderSummary.displayName,
                    fromChampion: senderSummary.selectedChampion,
                    inviteGrant: granted,
                  },
                  true
                );
                sendWsJSON(socket, {
                  __sys: 'friend_invite_ack',
                  ok: delivered > 0,
                  targetUid,
                  error: delivered > 0 ? undefined : 'Người chơi đang trong trận hoặc ngoại tuyến.',
                });
              }
            } catch {
              // ignore malformed control frame
            }
          }
        },
        () => {
          cleanupLobby();
          try {
            socket.end();
          } catch {
            // ignore
          }
        }
      );
    });
    socket.on('close', cleanupLobby);
    socket.on('error', cleanupLobby);
    return;
  }

  // 2. Per-Room Gameplay Relay (`/ws`)
  if (urlObj.pathname !== '/ws') {
    socket.destroy();
    return;
  }

  const roomCode = sanitizeCode(urlObj.searchParams.get('room'));
  const rawRole = urlObj.searchParams.get('role');
  const role = rawRole === 'host' ? 'host' : rawRole === 'spectator' ? 'spectator' : 'guest';
  const clientId = sanitizeStr(urlObj.searchParams.get('cid'), 48, '');
  const verifiedUser = resolveWsAuthUser(req);
  const clientIp = extractHttpClientIp(req);
  const net = inspectNetwork(clientIp);
  if (!roomCode) {
    socket.destroy();
    return;
  }
  if (net.banned && !verifiedUser?.isAdmin) {
    socket.write('HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nIP blocked');
    socket.destroy();
    return;
  }

  if (!acceptWsHandshake(req, socket)) return;
  if (verifiedUser) touchUserNetwork(verifiedUser.id, clientIp);

  const roomEntry = rooms.get(roomCode);
  if (!roomEntry) {
    sendWsJSON(socket, {
      __sys: 'peer_closed',
      role: 'host',
      reason: 'Bàn không tồn tại hoặc đã đóng.',
    });
    try {
      socket.end();
    } catch {
      // ignore
    }
    return;
  }

  if (!wsRooms.has(roomCode)) wsRooms.set(roomCode, new Set());
  const peers = wsRooms.get(roomCode);

  table.initialize(roomEntry);
  const isSpec = role === 'spectator';
  const returningSeat = !isSpec && roomEntry.seats.some(s => s.id === clientId);
  const returningSpec = isSpec && roomEntry.spectators.some(s => s.id === clientId);
  const returning = returningSeat || returningSpec;
  let allowed =
    role === 'host'
      ? clientId === roomEntry.hostClientId
      : table.canJoin(roomEntry, clientId, isSpec) &&
        (!roomEntry.password || returning || roomEntry.admissions?.[clientId] > Date.now());
  if (allowed && roomEntry.isRanked) {
    if (isSpec || !verifiedUser) {
      allowed = false;
    } else {
      const seatMatch = roomEntry.seats?.find((s) => s.id === clientId);
      if (!seatMatch || !seatMatch.userId || seatMatch.userId !== verifiedUser.id) {
        allowed = false;
      }
    }
  }
  if (!allowed) {
    sendWsJSON(socket, {__sys:'room_rejected', reason:'Không thể vào bàn.'});
    socket.end();
    return;
  }
  for (const existing of peers) {
    if (existing.clientId === clientId) {
      peers.delete(existing);
      existing.socket.destroy();
    }
  }
  const endpoints = () => Array.from(peers, p => ({id:p.clientId, send:packet => sendWsJSON(p.socket,packet)}));
  table.arrive(roomEntry, clientId, isSpec, verifiedUser);
  if (!isSpec) {
    const arriveSeat = roomEntry.seats?.find((s) => s.id === clientId);
    if (arriveSeat && !arriveSeat.ipHash) arriveSeat.ipHash = net.netTag;
  }
  const client = {
    socket,
    role,
    roomCode,
    clientId,
    uid: verifiedUser?.id || '',
    netTag: net.netTag,
    subnetTag: net.subnetTag,
  };
  peers.add(client);

  roomEntry.updatedAt = Date.now();
  if (role === 'host') {
    roomEntry.hostDisconnectedAt = null;
    if (clientId) roomEntry.hostClientId = clientId;
  } else if (role === 'guest') {
    roomEntry.guestDisconnectedAt = null;
    if (clientId) {
      roomEntry.guestClientId = clientId;
      if (roomEntry.seatDisconnects?.[clientId]) {
        delete roomEntry.seatDisconnects[clientId];
      }
    }
  }
  const flags = getRoomPeerFlags(roomCode);
  roomEntry.players = roomEntry.seats.filter((s) => !s.left).length;
  table.publish(roomEntry, toPublicRoom(roomEntry), endpoints());
  if ((returningSeat || isSpec) && roomEntry.status === 'playing') {
    table.resyncSeat(roomEntry, clientId, (pkt) => sendWsJSON(socket, pkt));
  }
  syncRoomToLobby(roomEntry);

  if (role === 'spectator') {
    if (flags.hasHost) {
      sendWsJSON(socket, { __sys: 'peer_connected', roomCode, serverTime: Date.now() });
    } else {
      sendWsJSON(socket, { __sys: 'peer_reconnecting', role: 'host' });
    }
  } else if (flags.hasHost && (flags.hasGuest || flags.hasSpectator)) {
    const now = Date.now();
    for (const p of peers) {
      if (p.role === 'spectator' && role !== 'host') continue;
      if (!flags.hasGuest && p.role === 'host') continue;
      sendWsJSON(p.socket, { __sys: 'peer_connected', roomCode, serverTime: now });
    }
  } else if (role === 'guest' && !flags.hasHost) {
    sendWsJSON(socket, { __sys: 'peer_reconnecting', role: 'host' });
  }

  const wsState = { buf: Buffer.alloc(0), socket, fragChunks: null, fragBytes: 0 };
  let rateCount = 0;
  let rateWindowStart = Date.now();
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const hadClient = peers.delete(client);
    if (!hadClient) return;
    if (voluntaryLeavers.has(`${roomCode}:${clientId}`)) return;

    const now = Date.now();
    const r = rooms.get(roomCode);
    if (r?.seats?.some((s) => s.id === clientId && s.left)) return;
    const { hasHost, hasGuest, liveCount } = getRoomPeerFlags(roomCode);

    if (role === 'spectator') {
      if (r) {
        table.depart(r, clientId);
        table.publish(r, toPublicRoom(r), endpoints());
        syncRoomToLobby(r);
      }
      if (peers.size === 0) wsRooms.delete(roomCode);
      return;
    }

    if (r && role === 'guest' && r.status === 'waiting') {
      table.depart(r,clientId);
      table.publish(r,toPublicRoom(r),endpoints());
      syncRoomToLobby(r);
      return;
    }
    const graceMs =
      role === 'host'
        ? r?.status === 'playing'
          ? HOST_PLAYING_GRACE_MS
          : HOST_WAITING_GRACE_MS
        : GUEST_PLAYING_GRACE_MS;
    for (const other of peers) {
      sendWsJSON(other.socket, { __sys: 'peer_reconnecting', role, graceMs });
    }

    if (r) {
      r.updatedAt = now;
      if (role === 'host' && !hasHost) {
        r.hostDisconnectedAt = now;
      } else if (role === 'guest') {
        r.seatDisconnects = { ...(r.seatDisconnects || {}), [clientId]: now };
        if (!hasGuest) {
          r.guestDisconnectedAt = now;
        }
        if (r.status !== 'playing') {
          r.players = Math.max(1, liveCount);
          syncRoomToLobby(r);
        }
      }
    }
    if (peers.size === 0) wsRooms.delete(roomCode);
  };

  socket.on('data', (chunk) => {
    decodeWsFrames(
      wsState,
      chunk,
      (text) => {
        const now = Date.now();
        if (now - rateWindowStart >= 1000) {
          rateWindowStart = now;
          rateCount = 1;
        } else {
          rateCount += 1;
          if (rateCount > WS_RATE_LIMIT_PER_SEC * 2) {
            cleanup();
            try { socket.end(); } catch {}
            return;
          }
          if (rateCount > WS_RATE_LIMIT_PER_SEC) {
            return;
          }
        }
        const r = rooms.get(roomCode);
        if (r) r.updatedAt = now;

        if (!text.startsWith('{"__sys":')) {
          if (r && peers.has(client) && table.route(r,clientId,text,endpoints())) {
            table.publish(r,toPublicRoom(r),endpoints());
            if (r.liveMatch?.match?.gameOver && typeof r.liveMatch.match.winnerIndex === 'number') {
              if (r.isRanked && !r.rankSettled) {
                settleNodeRankedRoom(r, {
                  winnerSeat: r.liveMatch.match.winnerIndex,
                  matchState: r.liveMatch.match,
                });
              } else if (!r.isRanked && !r.casualSettled) {
                settleNodeCasualRoom(r, {
                  winnerSeat: r.liveMatch.match.winnerIndex,
                  matchState: r.liveMatch.match,
                });
              }
            }
            syncRoomToLobby(r);
          }
          relayLiveBallsToParentHallNode(r, text);
          return;
        }

        try {
          const sys = JSON.parse(text);
          if (sys.__sys === 'ping') {
            sendWsJSON(socket, { __sys: 'pong' });
            return;
          }
          if (sys.__sys === 'time_ping') {
            sendWsJSON(socket, { __sys: 'time_pong', t0: sys.t0, ts: Date.now() });
            return;
          }
          if (sys.__sys === 'leave') {
            handleVoluntaryLeave(roomCode, clientId);
            return;
          }
          if (sys.__sys === 'kick_seat' && client.role === 'host' && r) {
            const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
            handleNodeKickSeat(roomCode, clientId, seatIdx, { isAfkAutoKick: false });
            return;
          }
          if (sys.__sys === 'seat_afk_warn' && client.role === 'host' && r) {
            const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
            const warnings = typeof sys.warnings === 'number' ? Math.max(0, Math.min(5, Math.trunc(sys.warnings))) : 0;
            if (r.seats && seatIdx >= 0 && seatIdx < r.seats.length) {
              r.seats[seatIdx].afkWarnings = warnings;
              table.publish(r, toPublicRoom(r), endpoints());
            }
            return;
          }
          if (sys.__sys === 'afk_kick' && client.role === 'host' && r) {
            const seatIdx = typeof sys.seat === 'number' ? Math.trunc(sys.seat) : -1;
            handleNodeKickSeat(roomCode, clientId, seatIdx, {
              isAfkAutoKick: true,
              reason: 'Bạn đã bị rời phòng do AFK 2 lượt liên tiếp.',
            });
            return;
          }
          if (sys.__sys === 'room_meta' && client.role === 'host' && r) {
            applyRoomMetaPatch(r, sys);
            return;
          }
          if (sys.__sys === 'rtc_signal' && r) {
            if (text.length > 16_384) return;
            if (role !== 'host' && role !== 'guest') return;
            const sigType = typeof sys.sigType === 'string' ? sys.sigType : '';
            if (sigType !== 'offer' && sigType !== 'answer' && sigType !== 'ice' && sigType !== 'reset') {
              return;
            }
            if ((r.seats?.length ?? 0) > 2) return;
            const targetRole = role === 'host' ? 'guest' : 'host';
            const targets = Array.from(peers).filter((p) => p.role === targetRole);
            if (targets.length !== 1) return;
            sendWsJSON(targets[0].socket, {
              __sys: 'rtc_signal',
              sigType,
              gen: typeof sys.gen === 'number' && Number.isFinite(sys.gen) ? Math.trunc(sys.gen) : 0,
              sdp: typeof sys.sdp === 'string' ? sys.sdp.slice(0, 12_000) : undefined,
              candidate:
                sys.candidate && typeof sys.candidate === 'object' ? sys.candidate : undefined,
            });
            return;
          }
        } catch {
          // ignore
        }
      },
      () => {
        cleanup();
        try {
          socket.end();
        } catch {
          // ignore
        }
      }
    );
  });

  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(`[Gitro Server] Running at http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`);
  console.log(`[Gitro Server] Live Lobby Stream: /ws/lobby · Room Relay: /ws`);
});
