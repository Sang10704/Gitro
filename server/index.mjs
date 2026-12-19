import * as table from './table.mjs';
import { handleAuthOrProfileApi } from './profileStore.mjs';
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

const ROOM_IDLE_TTL_MS = 60_000;
const HOST_WAITING_GRACE_MS = 35_000;
const HOST_PLAYING_GRACE_MS = 25_000;
const GUEST_WAITING_GRACE_MS = 15_000;
const GUEST_PLAYING_GRACE_MS = 25_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 12_000;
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
    assistLevel: r.assistLevel,
    targetScore: r.targetScore,
    isPublic: Boolean(r.isPublic),
    hasPassword: Boolean(r.password),
    status: r.status === 'playing' ? 'playing' : 'waiting',
    players: r.seats?.length ?? effectivePlayers,
    maxPlayers: r.maxPlayers ?? 2,
    spectators: r.spectators?.length ?? 0,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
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
    .filter((r) => !modeFilter || modeFilter === 'all' || r.gameMode === modeFilter)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    })
    .map(toPublicRoom);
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

const lobbyPresenceMeta = new Map();
const PRESENCE_COALESCE_MS = 3000;
const WORLD_CHAT_HISTORY_LIMIT = 28;
const WORLD_CHAT_COOLDOWN_MS = 1500;
const WORLD_INVITE_COOLDOWN_MS = 12000;
const worldChatHistory = [];
const chatRateByKey = new Map();
const inviteRateByKey = new Map();
let worldMsgSeq = 0;
let lastBroadcastPresence = { online: -1, inMatch: -1 };
let lastPresencePushAt = 0;
let pendingPresenceTimer = null;

function pushWorldEntryToMenuClients(entry, senderSock) {
  worldChatHistory.push(entry);
  if (worldChatHistory.length > WORLD_CHAT_HISTORY_LIMIT) {
    worldChatHistory.splice(0, worldChatHistory.length - WORLD_CHAT_HISTORY_LIMIT);
  }
  const otherFrame = encodeWsText(JSON.stringify({ __sys: 'world_chat', message: entry }));
  const selfFrame = encodeWsText(JSON.stringify({ __sys: 'world_chat', message: entry, self: true }));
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
    broadcastLobbyEvent({ __sys: 'lobby_remove', code, serverTime: Date.now() });
  }
}

const voluntaryLeavers = new Set();

function handleVoluntaryLeave(code, clientId) {
  const r = rooms.get(code);
  if (!r || !clientId) return;
  const key = `${code}:${clientId}`;
  voluntaryLeavers.add(key);
  try {
    if (clientId === r.hostClientId) {
      closeRoomAndNotify(code, 'host', 'Chủ phòng đã rời bàn.');
      return;
    }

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
    const activeSeats = r.seats.filter((s) => !s.left);
    r.players = activeSeats.length;

    if (activeSeats.length <= 1) {
      closeRoomAndNotify(code, 'guest', 'Đối thủ đã rời phòng — Bàn đấu kết thúc.');
      return;
    }

    if (peers) {
      for (const p of peers) {
        sendWsJSON(p.socket, {
          __sys: 'seat_left',
          seat: seatIdx,
          name: departedSeat.name,
          activePlayers: activeSeats.length,
        });
      }
    }
    syncRoomToLobby(r);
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
  if (['full', 'short', 'realistic'].includes(body.assistLevel)) r.assistLevel = body.assistLevel;
  if (body.targetScore) r.targetScore = Math.max(5, Math.min(50, Number(body.targetScore) || r.targetScore));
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
  for (const [code, room] of rooms.entries()) {
    const { hasHost, liveCount } = getRoomPeerFlags(code);

    if (!hasHost) {
      if (room.hostDisconnectedAt === null || room.hostDisconnectedAt === undefined) {
        room.hostDisconnectedAt = room.updatedAt || now;
      }
      const hostGrace = room.status === 'playing' ? HOST_PLAYING_GRACE_MS : HOST_WAITING_GRACE_MS;
      if (now - room.hostDisconnectedAt > hostGrace) {
        closeRoomAndNotify(code, 'host', 'Chủ phòng mất kết nối quá thời gian chờ.');
        continue;
      }
      if (now - room.hostDisconnectedAt >= LOBBY_HIDE_DISCONNECTED_HOST_MS && room._lobbyListed) {
        syncRoomToLobby(room);
      }
    } else if (room.hostDisconnectedAt !== null) {
      room.hostDisconnectedAt = null;
      syncRoomToLobby(room);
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
    }
  }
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

function handleApi(req, res, urlObj) {
  if (handleAuthOrProfileApi(req, res, urlObj, readBody)) return true;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id, Authorization',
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

  if (pathname === '/api/rooms' && req.method === 'GET') {
    const modeFilter = urlObj.searchParams.get('mode') || '';
    const stats = computePresenceStats();
    sendJSON(res, 200, {
      rooms: getSortedPublicRooms(modeFilter),
      online: stats.online,
      inMatch: stats.inMatch,
      serverTime: Date.now(),
    });
    return true;
  }

  if (pathname === '/api/rooms' && req.method === 'POST') {
    readBody(req).then((body) => {
    const code = sanitizeCode(body.code) || crypto.randomBytes(3).toString('hex').toUpperCase();
      const now = Date.now();
      const existing = rooms.get(code);
      const incomingCid = sanitizeStr(req.headers['x-client-id'] || body.clientId, 48, '');
      if (existing && existing.hostClientId && incomingCid !== existing.hostClientId) {
        sendJSON(res, 403, { error: 'Mã bàn đã thuộc về chủ phòng khác.' });
        return;
      }
      const { hasHost, liveCount } = getRoomPeerFlags(code);
      const room = {
        code,
        name: sanitizeStr(body.name, 42, `Bàn #${code}`),
        hostName: sanitizeStr(body.hostName, 24, 'Chủ bàn'),
        hostChampion: sanitizeStr(body.hostChampion, 16, 'ekko'),
        maxPlayers: table.capacity(body.gameMode, body.maxPlayers),
        seats: existing?.seats,
        spectators: existing?.spectators,
        nextSpecSeq: existing?.nextSpecSeq,
        liveMatch: existing?.liveMatch || null,
        verifyFailures: existing?.verifyFailures || {},
        admissions: existing?.admissions || {},
        guestName: existing?.guestName || '',
        guestChampion: existing?.guestChampion || '',
        hostClientId: incomingCid || existing?.hostClientId || '',
        guestClientId: existing?.guestClientId || '',
        hostDisconnectedAt: hasHost ? null : now,
        guestDisconnectedAt: existing?.guestDisconnectedAt ?? null,
        gameMode: ['pool8', 'pool9', 'carom3c', 'libre'].includes(body.gameMode) ? body.gameMode : 'pool8',
        assistLevel: ['full', 'short', 'realistic'].includes(body.assistLevel) ? body.assistLevel : 'short',
        targetScore: Math.max(5, Math.min(50, Number(body.targetScore) || 12)),
        isPublic: body.isPublic !== false,
        password: sanitizeStr(body.password, 24, ''),
        status: body.status === 'playing' ? 'playing' : 'waiting',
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
        if (!table.canJoin(r, cid, asSpectator)) {
          sendJSON(res, 409, {
            ok: false,
            error: asSpectator
              ? 'Phòng đã đạt giới hạn số người xem.'
              : 'Bàn đã đầy hoặc đang chơi.',
          });
          return;
        }
        if (r.password && String(body.password ?? '').trim() !== r.password) {
          const prevCount = failRec && failRec.resetAt > now ? failRec.count : 0;
          r.verifyFailures[throttleKey] = { count: prevCount + 1, resetAt: now + VERIFY_LOCKOUT_MS };
          sendJSON(res, 403, { ok: false, error: 'Mật khẩu phòng không chính xác.' });
          return;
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
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  if (handleApi(req, res, urlObj)) return;
  serveStatic(req, res, urlObj);
});

server.on('upgrade', (req, socket) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  // 1. Live Lobby Push Stream (`/ws/lobby`)
  if (urlObj.pathname === '/ws/lobby') {
    if (!acceptWsHandshake(req, socket)) return;
    const cid = sanitizeStr(urlObj.searchParams.get('cid'), 48, '');
    const uid = sanitizeStr(urlObj.searchParams.get('uid'), 48, '');
    const inMatch = urlObj.searchParams.get('inMatch') === '1';
    const key = uid || cid || `s_${crypto.randomBytes(4).toString('hex')}`;
    lobbyWatchers.add(socket);
    lobbyPresenceMeta.set(socket, { key, cid, uid, inMatch });
    const stats = computePresenceStats();
    sendWsJSON(socket, {
      __sys: 'lobby_snapshot',
      rooms: getSortedPublicRooms(),
      worldChat: inMatch ? [] : worldChatHistory,
      online: stats.online,
      inMatch: stats.inMatch,
      serverTime: Date.now(),
    });
    schedulePresenceBroadcast();

    const wsState = { buf: Buffer.alloc(0), socket, fragChunks: null, fragBytes: 0 };
    let cleaned = false;
    const cleanupLobby = () => {
      if (cleaned) return;
      cleaned = true;
      lobbyWatchers.delete(socket);
      lobbyPresenceMeta.delete(socket);
      schedulePresenceBroadcast(socket);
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
          if (text && text.length <= 1024 && text.startsWith('{"__sys":')) {
            try {
              const parsed = JSON.parse(text);
              if (parsed.__sys === 'presence_state') {
                const prev = lobbyPresenceMeta.get(socket) || { key, cid, uid: '', inMatch: false };
                const nextUid = parsed.uid !== undefined ? sanitizeStr(parsed.uid, 48, '') : prev.uid;
                const nextInMatch = typeof parsed.inMatch === 'boolean' ? parsed.inMatch : prev.inMatch;
                const nextKey = nextUid || prev.cid || prev.key;
                const leavingMatch = prev.inMatch && !nextInMatch;
                if (nextKey !== prev.key || nextUid !== prev.uid || nextInMatch !== prev.inMatch) {
                  lobbyPresenceMeta.set(socket, {
                    key: nextKey,
                    cid: prev.cid,
                    uid: nextUid,
                    inMatch: nextInMatch,
                  });
                  schedulePresenceBroadcast();
                }
                if (leavingMatch && worldChatHistory.length > 0) {
                  sendWsJSON(socket, { __sys: 'world_chat_history', messages: worldChatHistory });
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
                const sender = sanitizeStr(parsed.sender, 22, 'Cơ thủ');
                chatRateByKey.set(rateKey, now);
                const entry = {
                  id: `wc_${now.toString(36)}_${(++worldMsgSeq).toString(36)}`,
                  kind: 'chat',
                  sender,
                  text: textClean,
                  ts: now,
                };
                pushWorldEntryToMenuClients(entry, socket);
              } else if (parsed.__sys === 'world_invite_send') {
                const meta = lobbyPresenceMeta.get(socket);
                if (meta?.inMatch) return;
                const code = sanitizeCode(parsed.code);
                if (!code) return;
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
                const hostName = sanitizeStr(parsed.hostName, 22, 'Chủ bàn');
                const roomName = sanitizeStr(parsed.roomName, 42, `Bàn #${code}`);
                const gameMode = ['pool8', 'pool9', 'carom3c', 'libre'].includes(parsed.gameMode)
                  ? parsed.gameMode
                  : 'pool8';
                const maxPlayers = Math.max(2, Math.min(4, Math.trunc(Number(parsed.maxPlayers) || 2)));
                const players = Math.max(1, Math.min(maxPlayers, Math.trunc(Number(parsed.players) || 1)));
                const hasPassword = Boolean(parsed.hasPassword);
                const entry = {
                  id: `wi_${now.toString(36)}_${(++worldMsgSeq).toString(36)}`,
                  kind: 'invite',
                  sender: hostName,
                  text: `mời vào bàn ${roomName}`,
                  ts: now,
                  invite: { code, roomName, gameMode, players, maxPlayers, hasPassword },
                };
                pushWorldEntryToMenuClients(entry, socket);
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
  if (!roomCode) {
    socket.destroy();
    return;
  }

  if (!acceptWsHandshake(req, socket)) return;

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
  const allowed = role === 'host' ? clientId === roomEntry.hostClientId :
    table.canJoin(roomEntry, clientId, isSpec) && (!roomEntry.password || returning || roomEntry.admissions?.[clientId] > Date.now());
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
  table.arrive(roomEntry, clientId, isSpec);
  const client = { socket, role, roomCode, clientId };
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
            syncRoomToLobby(r);
          }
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
          if (sys.__sys === 'room_meta' && role === 'host' && r) {
            applyRoomMetaPatch(r, sys);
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
