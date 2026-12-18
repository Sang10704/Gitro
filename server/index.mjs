import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';

const ROOM_IDLE_TTL_MS = 30_000;
const HOST_WAITING_GRACE_MS = 8_000;
const HOST_PLAYING_GRACE_MS = 18_000;
const GUEST_WAITING_GRACE_MS = 5_000;
const GUEST_PLAYING_GRACE_MS = 18_000;
const LOBBY_HIDE_DISCONNECTED_HOST_MS = 2_000;

/** @type {Map<string, any>} */
const rooms = new Map();

/** @type {Map<string, Set<{ socket: any, role: string, roomCode: string, clientId: string }>>} */
const wsRooms = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.fbx': 'application/octet-stream',
  '.dae': 'application/xml; charset=utf-8',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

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
    return { hasHost: false, hasGuest: false, liveCount: 0, hostClientId: '', guestClientId: '' };
  }
  let hasHost = false;
  let hasGuest = false;
  let hostClientId = '';
  let guestClientId = '';
  for (const p of peers) {
    if (p.role === 'host') {
      hasHost = true;
      hostClientId = p.clientId || '';
    } else if (p.role === 'guest') {
      hasGuest = true;
      guestClientId = p.clientId || '';
    }
  }
  return {
    hasHost,
    hasGuest,
    liveCount: (hasHost ? 1 : 0) + (hasGuest ? 1 : 0),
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
    status: r.status,
    players: Math.max(1, Math.min(2, effectivePlayers)),
    maxPlayers: 2,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function closeRoomAndNotify(code, roleWhoClosed = 'host') {
  const peers = wsRooms.get(code);
  if (peers) {
    for (const p of peers) {
      sendWsJSON(p.socket, { __sys: 'peer_closed', role: roleWhoClosed });
      try {
        p.socket.end();
      } catch {
        // ignore
      }
    }
    wsRooms.delete(code);
  }
  rooms.delete(code);
}

function pruneStaleRooms() {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const { hasHost, hasGuest, liveCount } = getRoomPeerFlags(code);

    // 1. Host never connected or host dropped past grace window -> kill room & notify any guest
    if (!hasHost) {
      if (room.hostDisconnectedAt === null || room.hostDisconnectedAt === undefined) {
        room.hostDisconnectedAt = room.updatedAt || now;
      }
      const hostGrace = room.status === 'playing' ? HOST_PLAYING_GRACE_MS : HOST_WAITING_GRACE_MS;
      if (now - room.hostDisconnectedAt > hostGrace) {
        closeRoomAndNotify(code, 'host');
        continue;
      }
    } else {
      room.hostDisconnectedAt = null;
    }

    // 2. Guest dropped past grace window -> free guest slot cleanly & notify host
    if (!hasGuest && room.guestDisconnectedAt !== null && room.guestDisconnectedAt !== undefined) {
      const guestGrace = room.status === 'playing' ? GUEST_PLAYING_GRACE_MS : GUEST_WAITING_GRACE_MS;
      if (now - room.guestDisconnectedAt > guestGrace) {
        room.guestDisconnectedAt = null;
        room.guestClientId = '';
        room.guestName = '';
        room.guestChampion = '';
        room.players = 1;
        room.status = 'waiting';
        room.updatedAt = now;
        const peers = wsRooms.get(code);
        if (peers) {
          for (const p of peers) {
            if (p.role === 'host') {
              sendWsJSON(p.socket, { __sys: 'peer_closed', role: 'guest' });
            }
          }
        }
      }
    }

    // 3. No active sockets & idle past TTL -> delete
    if (liveCount === 0 && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
      wsRooms.delete(code);
      rooms.delete(code);
    }
  }
}

setInterval(pruneStaleRooms, 3_000).unref?.();

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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

// ---------------- Minimal RFC 6455 WebSocket Helpers (zero external deps) ----------------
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
  state.buf = Buffer.concat([state.buf, chunk]);
  while (state.buf.length >= 2) {
    const b0 = state.buf[0];
    const b1 = state.buf[1];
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
      payloadLen = Number(state.buf.readBigUInt64BE(2));
      offset = 10;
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
    } else if (opcode === 0x1) {
      onMessage(payload.toString('utf8'));
    }
  }
}

function handleApi(req, res, urlObj) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return true;
  }

  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/api/')) return false;

  pruneStaleRooms();

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJSON(res, 200, { ok: true, rooms: rooms.size, uptimeSec: Math.round(process.uptime()) });
    return true;
  }

  if (pathname === '/api/rooms' && req.method === 'GET') {
    const modeFilter = urlObj.searchParams.get('mode') || '';
    const now = Date.now();
    const list = [...rooms.values()]
      .filter((r) => r.isPublic)
      .filter((r) => r.hostDisconnectedAt === null || now - r.hostDisconnectedAt < LOBBY_HIDE_DISCONNECTED_HOST_MS)
      .filter((r) => !modeFilter || modeFilter === 'all' || r.gameMode === modeFilter)
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
        return b.createdAt - a.createdAt;
      })
      .map(toPublicRoom);
    sendJSON(res, 200, { rooms: list, serverTime: now });
    return true;
  }

  if (pathname === '/api/rooms' && req.method === 'POST') {
    readBody(req).then((body) => {
      const code = sanitizeCode(body.code) || crypto.randomBytes(3).toString('hex').toUpperCase();
      const now = Date.now();
      const existing = rooms.get(code);
      const { hasHost, liveCount } = getRoomPeerFlags(code);
      const room = {
        code,
        name: sanitizeStr(body.name, 42, `Bàn #${code}`),
        hostName: sanitizeStr(body.hostName, 24, 'Chủ bàn'),
        hostChampion: sanitizeStr(body.hostChampion, 16, 'ekko'),
        guestName: existing?.guestName || '',
        guestChampion: existing?.guestChampion || '',
        hostClientId: sanitizeStr(body.clientId, 48, existing?.hostClientId || ''),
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
      };
      rooms.set(code, room);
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
      if (!r || (r.hostDisconnectedAt !== null && Date.now() - r.hostDisconnectedAt > LOBBY_HIDE_DISCONNECTED_HOST_MS)) {
        sendJSON(res, 404, { error: 'Không tìm thấy bàn này.' });
        return true;
      }
      sendJSON(res, 200, { room: toPublicRoom(r) });
      return true;
    }

    if ((!action && req.method === 'DELETE') || (action === 'close' && req.method === 'POST')) {
      closeRoomAndNotify(code, 'host');
      sendJSON(res, 200, { ok: true });
      return true;
    }

    if (action === 'leave' && req.method === 'POST') {
      const peers = wsRooms.get(code);
      if (peers) {
        for (const p of peers) {
          if (p.role === 'host') {
            sendWsJSON(p.socket, { __sys: 'peer_closed', role: 'guest' });
          } else if (p.role === 'guest') {
            peers.delete(p);
            try {
              p.socket.end();
            } catch {
              // ignore
            }
          }
        }
      }
      const r = rooms.get(code);
      if (r) {
        r.players = 1;
        r.guestName = '';
        r.guestChampion = '';
        r.guestClientId = '';
        r.guestDisconnectedAt = null;
        r.status = 'waiting';
        r.updatedAt = Date.now();
      }
      sendJSON(res, 200, { ok: true });
      return true;
    }

    if (action === 'verify' && req.method === 'POST') {
      readBody(req).then((body) => {
        const r = rooms.get(code);
        if (!r) {
          sendJSON(res, 404, { ok: false, error: 'Bàn không tồn tại hoặc đã đóng.' });
          return;
        }
        const cid = sanitizeStr(body.clientId, 48, '');
        const { hasHost, hasGuest, guestClientId } = getRoomPeerFlags(code);
        if (!hasHost && r.hostDisconnectedAt !== null && Date.now() - r.hostDisconnectedAt > LOBBY_HIDE_DISCONNECTED_HOST_MS) {
          sendJSON(res, 404, { ok: false, error: 'Chủ bàn đã rời phòng.' });
          return;
        }
        const isSameGuestReturning = Boolean(
          cid && (guestClientId === cid || r.guestClientId === cid)
        );
        const guestSlotTaken =
          (hasGuest || (r.guestDisconnectedAt !== null && r.status === 'playing') || r.players >= 2) &&
          !isSameGuestReturning;

        if (!body.rejoin && guestSlotTaken) {
          sendJSON(res, 409, { ok: false, error: 'Bàn này đã đủ 2 người chơi.' });
          return;
        }
        if (r.password && String(body.password ?? '').trim() !== r.password) {
          sendJSON(res, 403, { ok: false, error: 'Mật khẩu phòng không chính xác.' });
          return;
        }
        sendJSON(res, 200, {
          ok: true,
          rejoin: isSameGuestReturning && r.status === 'playing',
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

        const { hasHost, hasGuest, liveCount } = getRoomPeerFlags(code);
        if (hasHost) r.hostDisconnectedAt = null;
        r.players = hasGuest
          ? Math.max(2, liveCount)
          : r.guestDisconnectedAt !== null && r.status === 'playing'
          ? 2
          : 1;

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
  const cacheControl =
    ext === '.html' || filePath.endsWith('manifest.json') || filePath.endsWith('sw.js')
      ? 'no-cache'
      : 'public, max-age=3600';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  if (handleApi(req, res, urlObj)) return;
  serveStatic(req, res, urlObj);
});

server.on('upgrade', (req, socket) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  if (urlObj.pathname !== '/ws') {
    socket.destroy();
    return;
  }

  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const roomCode = sanitizeCode(urlObj.searchParams.get('room'));
  const role = urlObj.searchParams.get('role') === 'host' ? 'host' : 'guest';
  const clientId = sanitizeStr(urlObj.searchParams.get('cid'), 48, '');
  if (!roomCode) {
    socket.destroy();
    return;
  }

  const acceptKey = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
  );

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

  // Reject a different client trying to hijack an already-occupied live role slot
  for (const existing of peers) {
    if (existing.role === role) {
      if (existing.clientId && clientId && existing.clientId !== clientId) {
        sendWsJSON(socket, {
          __sys: 'room_rejected',
          reason: 'Bàn này đã đủ 2 người chơi.',
        });
        try {
          socket.end();
        } catch {
          // ignore
        }
        return;
      }
      peers.delete(existing);
      try {
        existing.socket.destroy();
      } catch {
        // ignore
      }
    }
  }

  const client = { socket, role, roomCode, clientId };
  peers.add(client);

  roomEntry.updatedAt = Date.now();
  if (role === 'host') {
    roomEntry.hostDisconnectedAt = null;
    if (clientId) roomEntry.hostClientId = clientId;
  } else {
    roomEntry.guestDisconnectedAt = null;
    if (clientId) roomEntry.guestClientId = clientId;
  }
  const flags = getRoomPeerFlags(roomCode);
  roomEntry.players = Math.max(1, Math.min(2, flags.liveCount));

  // Notify both sides when a pair (host + guest) is present!
  if (flags.hasHost && flags.hasGuest) {
    for (const p of peers) {
      sendWsJSON(p.socket, { __sys: 'peer_connected', roomCode });
    }
  }

  const wsState = { buf: Buffer.alloc(0), socket };
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const hadClient = peers.delete(client);
    if (!hadClient) return;

    const now = Date.now();
    const r = rooms.get(roomCode);
    const { hasHost, hasGuest, liveCount } = getRoomPeerFlags(roomCode);

    for (const other of peers) {
      sendWsJSON(other.socket, { __sys: 'peer_reconnecting', role });
    }

    if (r) {
      r.updatedAt = now;
      if (role === 'host' && !hasHost) {
        r.hostDisconnectedAt = now;
      } else if (role === 'guest' && !hasGuest) {
        r.guestDisconnectedAt = now;
        if (r.status !== 'playing') {
          r.players = Math.max(1, liveCount);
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
        const r = rooms.get(roomCode);
        if (r) r.updatedAt = Date.now();
        if (text === '{"__sys":"ping"}') {
          sendWsJSON(socket, { __sys: 'pong' });
          return;
        }
        for (const other of peers) {
          if (other !== client) {
            try {
              other.socket.write(encodeWsText(text));
            } catch {
              // ignore
            }
          }
        }
      },
      () => {
        cleanup();
        socket.end();
      }
    );
  });

  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(`[Bida 3D Server] Running at http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`);
  console.log(`[Bida 3D Server] Live Lobby API: /api/rooms · WebSocket Relay: /ws`);
});
