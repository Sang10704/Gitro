// Shared by the Node relay and the per-table Durable Object. Never publish client ids.
import { isReservedAdminDisplayName, sanitizeDisplayName } from './rankRules.mjs';

export const MAX_SPECTATORS = 12;
export const KICK_BAN_MS = 30_000;

export function capacity(mode, value) {
  const pool = mode === 'pool8' || mode === 'pool9';
  return Math.max(pool ? 2 : 1, Math.min(pool ? 4 : 3, Math.trunc(Number(value)) || 2));
}

const clean = (value, fallback = 'Cơ thủ', allowAdmin = false) => {
  const sanitized = sanitizeDisplayName(value, fallback);
  if (!allowAdmin && isReservedAdminDisplayName(sanitized)) return fallback;
  return sanitized;
};
const champion = id => {
  const s = id === 'banhkha' ? 'streetman' : id;
  return ['redflame', 'streetman', 'stallion', 'nguuma', 'mandan', 'mactuoc'].includes(s) ? s : 'redflame';
};
const cue = id => ['classic','carbon','pvc','bamboo','mop','tube','ruler','katana','phonglon','pointer', 'angler','dongson','recon','flux','silverbolt','goldpearl','platcrystal','diamondice','mastercrimson'].includes(id) ? id : 'classic';
export const VALID_MAPS = ['club', 'football', 'square', 'modern', 'intersection'];
export const validMap = id => VALID_MAPS.includes(id) ? id : 'club';
export const randomMap = () => VALID_MAPS[Math.floor(Math.random() * VALID_MAPS.length)] || 'club';
export const VALID_CLOTHS = ['navy','emerald','slate','burgundy','camel','charcoal','royalpurple','gitro_navy','gitro_wine','gitro_obsidian'];
export const validCloth = id => VALID_CLOTHS.includes(id) ? id : 'navy';
const sanitizeRp = val => (Number.isFinite(Number(val)) ? Math.max(0, Math.min(99999, Math.floor(Number(val)))) : undefined);
const validVoiceSdp = sdp =>
  sdp && typeof sdp === 'object' && (sdp.type === 'offer' || sdp.type === 'answer') &&
  typeof sdp.sdp === 'string' && sdp.sdp.length > 0 && sdp.sdp.length <= 24000;
const validVoiceIce = cand =>
  cand && typeof cand === 'object' && typeof cand.candidate === 'string' && cand.candidate.length <= 2048;

function getTableExtents(gameMode) {
  const isCarom = gameMode === 'carom3c' || gameMode === 'libre';
  const halfLength = isCarom ? 1.42 : 1.27;
  const halfWidth = isCarom ? 0.71 : 0.635;
  const ballRadius = isCarom ? 0.03075 : 0.028575;
  const headStringX = -halfLength * 0.5;
  return { isCarom, halfLength, halfWidth, ballRadius, headStringX };
}

function validateBallsSnapshotMatch(expectedBalls, incomingBalls) {
  if (!Array.isArray(expectedBalls) || expectedBalls.length === 0) return true;
  if (!Array.isArray(incomingBalls) || incomingBalls.length !== expectedBalls.length) return false;
  const byId = new Map();
  for (const b of expectedBalls) {
    if (!b || typeof b.id !== 'number') return false;
    byId.set(b.id, b);
  }
  for (const b of incomingBalls) {
    if (!b || typeof b.id !== 'number' || !b.pos) return false;
    const exp = byId.get(b.id);
    if (!exp || !exp.pos) return false;
    if (Boolean(b.pocketed) !== Boolean(exp.pocketed)) return false;
    if (exp.pocketed) continue;
    const dx = Number(b.pos.x) - Number(exp.pos.x);
    const dz = Number(b.pos.z) - Number(exp.pos.z);
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return false;
    if (Math.hypot(dx, dz) > 0.045) return false;
  }
  return true;
}

function findVoiceTargetPeer(room, peers, targetKey) {
  if (typeof targetKey !== 'string') return null;
  if (targetKey.startsWith('seat:')) {
    const idx = Number(targetKey.slice(5));
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.seats.length) return null;
    const targetSeat = room.seats[idx];
    if (!targetSeat || targetSeat.left) return null;
    return peers.find(peer => peer.id === targetSeat.id) || null;
  }
  if (targetKey.startsWith('sp')) {
    const targetSpec = (room.spectators || []).find(s => s.publicId === targetKey);
    if (!targetSpec) return null;
    return peers.find(peer => peer.id === targetSpec.id) || null;
  }
  return null;
}
const profiles = room =>
  room.seats.map(({ userId, name, champion, cue: seatCue, showCue, ready, rankPoints, teamIndex, isAdmin, afkWarnings, left }, idx) => ({
    ...(userId ? { userId } : {}),
    name,
    champion,
    cue: cue(seatCue),
    showCue: showCue !== false,
    ready,
    rankPoints: sanitizeRp(rankPoints),
    teamIndex: room.teamSize === 2 ? (teamIndex ?? (idx % 2)) : undefined,
    ...(isAdmin ? { isAdmin: true } : {}),
    ...(afkWarnings ? { afkWarnings } : {}),
    ...(left ? { left: true } : {}),
  }));
const spectatorProfiles = room =>
  (room.spectators || []).map(({ publicId, userId, name, champion, cue: equipped, showCue, isAdmin }) => ({
    cue: cue(equipped),
    showCue: showCue !== false,
    id: publicId,
    ...(userId ? { userId } : {}),
    name,
    champion,
    ...(isAdmin ? { isAdmin: true } : {}),
  }));

export function initialize(room) {
  room.maxPlayers = capacity(room.gameMode, room.maxPlayers);
  room.mapId = validMap(room.mapId);
  room.teamSize = room.teamSize === 2 ? 2 : 1;
  room.isRanked = Boolean(room.isRanked);
  room.clothId = room.isRanked ? 'navy' : validCloth(room.clothId);
  room.chalkEnabled = room.isRanked ? true : room.chalkEnabled !== false;
  room.seats ??= [{
    id: room.hostClientId,
    userId: room.hostUserId || undefined,
    isAdmin: Boolean(room.hostIsAdmin),
    name: clean(room.hostName, 'Cơ thủ', Boolean(room.hostIsAdmin)),
    champion: champion(room.hostChampion),
    cue: cue(room.hostCue),
    ready: true,
    rankPoints: sanitizeRp(room.hostRankPoints),
  }];
  room.spectators ??= [];
  room.nextSpecSeq ??= 1;
  room.kickedUntil ??= {};
}

/**
 * @param {any} room
 * @param {string} id
 * @param {string} [userId]
 */
export function isKicked(room, id, userId) {
  initialize(room);
  const now = Date.now();
  const map = room.kickedUntil || {};
  for (const k of Object.keys(map)) {
    if (!map[k] || map[k] <= now) delete map[k];
  }
  const byCid = id && map[id] ? map[id] - now : 0;
  const byUid = userId && map[`u:${userId}`] ? map[`u:${userId}`] - now : 0;
  const remMs = Math.max(byCid, byUid);
  return remMs > 0 ? Math.ceil(remMs / 1000) : 0;
}

/**
 * @param {any} room
 * @param {string} id
 * @param {string} [userId]
 * @param {number} [banMs]
 */
export function banFromRoom(room, id, userId, banMs = KICK_BAN_MS) {
  initialize(room);
  if (banMs <= 0) return;
  const until = Date.now() + banMs;
  if (id) room.kickedUntil[id] = until;
  if (userId) room.kickedUntil[`u:${userId}`] = until;
}

export function isSpectator(room, id) {
  initialize(room);
  return room.spectators.some(s => s.id === id);
}

/**
 * @param {any} room
 * @param {string} id
 * @param {boolean} [asSpectator]
 * @param {string} [userId]
 */
export function canJoin(room, id, asSpectator = false, userId) {
  initialize(room);
  if (!id || id === room.hostClientId) return false;
  if (isKicked(room, id, userId) > 0) return false;
  if (asSpectator) {
    if (room.status === 'playing' && room.seats.some(s => s.id === id && !s.left)) return false;
    return room.spectators.some(s => s.id === id) || room.spectators.length < MAX_SPECTATORS;
  }
  return room.seats.some(s => s.id === id && !s.left) ||
    (room.status === 'waiting' && room.seats.length < room.maxPlayers);
}

export function checkMatchForfeitEnd(room) {
  initialize(room);
  const activeSeats = room.seats.filter(s => !s.left);
  if (activeSeats.length === 0) {
    return { ended: true, winnerSeat: 0, winnerTeam: undefined, activePlayers: 0 };
  }
  const isTeam2v2 = room.teamSize === 2 && room.seats.length === 4;
  if (isTeam2v2) {
    const aliveTeams = new Set(
      room.seats
        .map((s, idx) => (!s.left ? (s.teamIndex ?? (idx % 2)) : -1))
        .filter(t => t >= 0)
    );
    if (aliveTeams.size <= 1) {
      const winnerSeat = Math.max(0, room.seats.findIndex(s => !s.left));
      const winnerTeam = room.seats[winnerSeat]?.teamIndex ?? (winnerSeat % 2);
      return { ended: true, winnerSeat, winnerTeam, activePlayers: activeSeats.length };
    }
    return { ended: false, activePlayers: activeSeats.length };
  }
  if (activeSeats.length <= 1) {
    const winnerSeat = Math.max(0, room.seats.findIndex(s => !s.left));
    return { ended: true, winnerSeat, winnerTeam: undefined, activePlayers: activeSeats.length };
  }
  return { ended: false, activePlayers: activeSeats.length };
}

export function promoteNextHost(room, departingHostId) {
  initialize(room);
  const oldIdx = room.seats.findIndex(s => s.id === departingHostId);
  const oldName = oldIdx >= 0 ? room.seats[oldIdx].name : (room.hostName || 'Chủ phòng');
  if (room.status === 'waiting') {
    const nextSeats = room.seats.filter(s => s.id !== departingHostId && !s.left);
    if (nextSeats.length === 0) return null;
    room.seats = nextSeats;
    const nextHost = room.seats[0];
    room.hostClientId = nextHost.id;
    room.hostUserId = nextHost.userId || undefined;
    room.hostName = nextHost.name;
    room.hostChampion = nextHost.champion;
    room.hostCue = nextHost.cue || 'classic';
    room.hostRankPoints = nextHost.rankPoints;
    room.hostIsAdmin = Boolean(nextHost.isAdmin);
    nextHost.ready = true;
    reset(room);
    return {
      newHostId: nextHost.id,
      newHostSeat: 0,
      newHostName: nextHost.name,
      oldHostSeat: oldIdx,
      oldHostName: oldName,
    };
  }
  // Playing: keep seat indices intact, mark old host left, promote first remaining active seat
  if (oldIdx >= 0) room.seats[oldIdx].left = true;
  const nextIdx = room.seats.findIndex(s => !s.left && s.id !== departingHostId);
  if (nextIdx < 0) return null;
  const nextHost = room.seats[nextIdx];
  room.hostClientId = nextHost.id;
  room.hostUserId = nextHost.userId || undefined;
  room.hostName = nextHost.name;
  room.hostChampion = nextHost.champion;
  room.hostCue = nextHost.cue || 'classic';
  room.hostRankPoints = nextHost.rankPoints;
  room.hostIsAdmin = Boolean(nextHost.isAdmin);
  room.players = room.seats.filter(s => !s.left).length;
  return {
    newHostId: nextHost.id,
    newHostSeat: nextIdx,
    newHostName: nextHost.name,
    oldHostSeat: oldIdx,
    oldHostName: oldName,
  };
}

export function kickSeat(room, targetSeatIdx, banMs = KICK_BAN_MS) {
  initialize(room);
  const idx = Math.trunc(Number(targetSeatIdx));
  if (!Number.isInteger(idx) || idx < 0 || idx >= room.seats.length) return null;
  const target = room.seats[idx];
  if (!target || target.left) return null;
  const wasHost = target.id === room.hostClientId;
  if (banMs > 0) {
    banFromRoom(room, target.id, target.userId, banMs);
  }
  if (room.status === 'waiting') {
    room.seats = room.seats.filter((_, i) => i !== idx);
    reset(room);
    return { target, seatIdx: idx, wasHost, activePlayers: room.seats.length };
  }
  target.left = true;
  const activePlayers = room.seats.filter(s => !s.left).length;
  room.players = activePlayers;
  return { target, seatIdx: idx, wasHost, activePlayers };
}

function reset(room) {
  room.players = room.seats.length;
  room.seats.forEach((s,i) => { s.ready = i === 0; });
}

/**
 * @param {any} room
 * @param {string} id
 * @param {boolean} [asSpectator]
 * @param {{ id: string; displayName?: string; rankPoints?: number; isAdmin?: boolean } | null} [authUser]
 */
export function arrive(room, id, asSpectator = false, authUser = null) {
  initialize(room);
  const verifiedUid = authUser?.id ? String(authUser.id) : undefined;
  const verifiedAdmin = Boolean(authUser?.isAdmin);
  const verifiedRp = authUser && Number.isFinite(Number(authUser.rankPoints))
    ? sanitizeRp(authUser.rankPoints)
    : undefined;

  if (asSpectator) {
    if (room.status === 'waiting' && room.seats.some(s => s.id === id && s.id !== room.hostClientId)) {
      room.seats = room.seats.filter(s => s.id !== id);
      reset(room);
    }
    const existingSpec = room.spectators.find(s => s.id === id);
    if (!existingSpec) {
      const publicId = `sp${room.nextSpecSeq++}`;
      const seedName = verifiedUid
        ? clean(authUser.displayName, 'Khán giả', verifiedAdmin)
        : 'Khán giả';
      room.spectators.push({ id, publicId, name: seedName, champion: 'redflame', isAdmin: verifiedAdmin, userId: verifiedUid });
    } else if (verifiedUid) {
      existingSpec.userId = verifiedUid;
      existingSpec.isAdmin = verifiedAdmin;
      existingSpec.name = clean(existingSpec.name, 'Khán giả', verifiedAdmin);
    }
    return;
  }
  if (room.spectators.some(s => s.id === id)) {
    room.spectators = room.spectators.filter(s => s.id !== id);
  }
  const existingSeat = room.seats.find(s => s.id === id);
  if (existingSeat) {
    if (verifiedUid) {
      existingSeat.userId = verifiedUid;
      existingSeat.isAdmin = verifiedAdmin;
      if (verifiedRp !== undefined) existingSeat.rankPoints = verifiedRp;
      existingSeat.name = clean(existingSeat.name, 'Cơ thủ', verifiedAdmin);
    }
    if (room.isRanked) existingSeat.ready = true;
  } else {
    const seedName = verifiedUid
      ? clean(authUser.displayName, 'Cơ thủ', verifiedAdmin)
      : 'Cơ thủ';
    room.seats.push({
      id,
      userId: verifiedUid,
      isAdmin: verifiedAdmin,
      rankPoints: verifiedRp,
      name: seedName,
      champion: 'redflame',
      cue: 'classic',
      ready: false,
    });
    reset(room);
  }
}

export function depart(room, id) {
  initialize(room);
  if (room.spectators.some(s => s.id === id)) {
    room.spectators = room.spectators.filter(s => s.id !== id);
    return;
  }
  if (room.status === 'playing' || id === room.hostClientId) return;
  if (room.isRanked) {
    const seat = room.seats.find(s => s.id === id);
    if (seat) seat.ready = false;
    return;
  }
  room.seats = room.seats.filter(s => s.id !== id);
  reset(room);
}

export function publish(room, listing, peers) {
  initialize(room);
  const seats = profiles(room);
  if (room.status === 'waiting') {
    const now = Date.now();
    room.seats.forEach((player, i) => {
      player.idleSinceMs ??= now;
      seats[i].idleSinceMs = player.idleSinceMs;
    });
  }
  const spectators = spectatorProfiles(room);
  const activePlayers = room.seats.filter(s => !s.left).length;
  const roomInfo = {...listing, players: activePlayers, spectators: spectators.length};
  for (const peer of peers) {
    const seat = room.seats.findIndex(s => s.id === peer.id);
    if (seat >= 0) {
      peer.send({type:'table_state', seat, spectator: false, seats, spectators, room: roomInfo});
      continue;
    }
    const spec = room.spectators.find(s => s.id === peer.id);
    if (spec) {
      peer.send({type:'table_state', seat: -1, spectator: true, spectatorId: spec.publicId, seats, spectators, room: roomInfo});
    }
  }
}

const ROOM_LIVE_POSES = new WeakMap();

function getRoomPoseCache(room) {
  let cache = ROOM_LIVE_POSES.get(room);
  if (!cache) {
    cache = { seats: Object.create(null), specs: Object.create(null) };
    ROOM_LIVE_POSES.set(room, cache);
  }
  return cache;
}

export function resyncSeat(room, id, send) {
  if (room.status !== 'playing' || !room.liveMatch?.config || !Array.isArray(room.liveMatch.balls)) return;
  const inRoom = room.seats?.some(s => s.id === id) || room.spectators?.some(s => s.id === id);
  if (!inRoom) return;
  send({
    type: 'match_resync',
    config: room.liveMatch.config,
    balls: room.liveMatch.balls,
    match: room.liveMatch.match || null,
    turn: room.turn ?? 0,
    shotClockSec: typeof room.liveMatch.shotClockSec === 'number' ? room.liveMatch.shotClockSec : undefined,
  });
  // Replay latest in-RAM avatar poses (0 SQLite cost, 0 extra incoming DO requests)
  // so spectators & reconnecting players immediately see exact player/viewer positions.
  const cache = ROOM_LIVE_POSES.get(room);
  if (cache) {
    for (const [seatKey, state] of Object.entries(cache.seats)) {
      const seatIdx = Number(seatKey);
      if (!Number.isInteger(seatIdx) || seatIdx < 0) continue;
      if (room.seats?.[seatIdx]?.id === id) continue;
      send({ type: 'avatar_state', senderSeat: seatIdx, state });
    }
    const selfSpecId = room.spectators?.find(s => s.id === id)?.publicId || '';
    for (const [specId, state] of Object.entries(cache.specs)) {
      if (specId === selfSpecId) continue;
      if (!room.spectators?.some(s => s.publicId === specId)) continue;
      send({ type: 'avatar_state', spectatorId: specId, state });
    }
  }
}

// Returns true when the room must be persisted and republished.
export function route(room, id, text, peers) {
  initialize(room);
  let p;
  try { p = JSON.parse(text); } catch { return false; }
  if (!p?.type) return false;
  const i = room.seats.findIndex(s => s.id === id && !s.left);
  const spec = i < 0 ? room.spectators.find(s => s.id === id) : null;
  if (i < 0 && !spec) return false;
  const waiting = room.status === 'waiting';
  if (room.busy && Date.now() - (room.busySince || 0) > 14_000) {
    room.busy = false;
    room.busySince = 0;
  }

  if (spec) {
    switch (p.type) {
      case 'lobby_cue':
        if (!waiting || typeof p.visible !== 'boolean' || (spec.showCue !== false) === p.visible) return false;
        spec.showCue = p.visible;
        return true;
      case 'seat_wardrobe': {
        if (!waiting) return false;
        let changed = false;
        if (typeof p.champion === 'string') {
          const nextChamp = champion(p.champion);
          if (spec.champion !== nextChamp) {
            spec.champion = nextChamp;
            changed = true;
          }
        }
        if (typeof p.cue === 'string') {
          const nextCue = cue(p.cue);
          if (spec.cue !== nextCue) {
            spec.cue = nextCue;
            changed = true;
          }
        }
        return changed;
      }
      case 'guest_join':
      case 'guest_pick':
        spec.name = clean(p.name, 'Khán giả', Boolean(spec.isAdmin));
        spec.champion = champion(p.champion);
        spec.cue = cue(p.cue);
        if (typeof p.showCue === 'boolean') spec.showCue = p.showCue;
        return true;
      case 'lobby_emote':
        if (!waiting || !['laugh','clap','jump','wave','flex','shrug','cue_flex'].includes(p.emoteId)) return false;
        p = {type:'lobby_emote', emoteId:p.emoteId, spectatorId:spec.publicId};
        break;
      case 'avatar_state':
        if (waiting || !p.state) return false;
        getRoomPoseCache(room).specs[spec.publicId] = p.state;
        p = {type:'avatar_state', spectatorId:spec.publicId, state:p.state};
        break;
      case 'emote':
        if (waiting || !['laugh','clap','jump','wave','flex','shrug','cue_flex'].includes(p.emoteId)) return false;
        p = {type:'emote', emoteId:p.emoteId, spectatorId:spec.publicId, senderName:spec.name};
        break;
      case 'chat_ping':
        p = {
          type: 'chat_ping',
          sender: `${spec.name} (Xem)`,
          text: String(p.text || '').replace(/[\r\n\t\u0000-\u001F\u007F]/g, '').trim().slice(0, 140),
          ...(spec.isAdmin ? { isAdmin: true } : {}),
        };
        if (!p.text) return false;
        break;
      case 'request_resync': {
        if (!waiting && !room.busy) {
          const sender = peers.find(peer => peer.id === id);
          if (sender) resyncSeat(room, id, sender.send);
        }
        return false;
      }
      case 'voice_hello': {
        // Spectators are strictly listen-only: notify seated players so active speakers can send recvonly offer.
        const out = { type: 'voice_hello', from: spec.publicId, listenOnly: true };
        for (const s of room.seats) {
          if (s.left) continue;
          peers.find(peer => peer.id === s.id)?.send(out);
        }
        return false;
      }
      case 'voice_answer': {
        if (typeof p.to !== 'string' || !p.to.startsWith('seat:') || !validVoiceSdp(p.sdp)) return false;
        findVoiceTargetPeer(room, peers, p.to)?.send({
          type: 'voice_answer',
          from: spec.publicId,
          sdp: { type: 'answer', sdp: p.sdp.sdp },
        });
        return false;
      }
      case 'voice_ice': {
        if (typeof p.to !== 'string' || !p.to.startsWith('seat:') || !validVoiceIce(p.candidate)) return false;
        findVoiceTargetPeer(room, peers, p.to)?.send({
          type: 'voice_ice',
          from: spec.publicId,
          candidate: {
            candidate: p.candidate.candidate,
            sdpMid: typeof p.candidate.sdpMid === 'string' ? p.candidate.sdpMid.slice(0, 32) : null,
            sdpMLineIndex: typeof p.candidate.sdpMLineIndex === 'number' ? p.candidate.sdpMLineIndex : null,
          },
        });
        return false;
      }
      case 'voice_bye': {
        const out = { type: 'voice_bye', from: spec.publicId };
        for (const s of room.seats) {
          if (s.left) continue;
          peers.find(peer => peer.id === s.id)?.send(out);
        }
        return false;
      }
      default:
        return false;
    }
    for (const peer of peers) if (peer.id !== id) peer.send(p);
    return false;
  }

  const host = i === 0;
  const me = room.seats[i];
  const sendAll = packet => peers.forEach(peer => peer.send(packet));
  switch (p.type) {
    case 'lobby_cue':
      if (!waiting || typeof p.visible !== 'boolean' || (me.showCue !== false) === p.visible) return false;
      me.showCue = p.visible;
      return true;
    case 'seat_wardrobe': {
      if (!waiting) return false;
      let changed = false;
      if (typeof p.champion === 'string') {
        const nextChamp = champion(p.champion);
        if (me.champion !== nextChamp) {
          me.champion = nextChamp;
          me.idleSinceMs = Date.now();
          if (host) room.hostChampion = nextChamp;
          changed = true;
        }
      }
      if (typeof p.cue === 'string') {
        const nextCue = cue(p.cue);
        if (me.cue !== nextCue) {
          me.cue = nextCue;
          if (host) room.hostCue = nextCue;
          changed = true;
        }
      }
      if (host && !room.isRanked && typeof p.clothId === 'string') {
        const nextCloth = validCloth(p.clothId);
        if (room.clothId !== nextCloth) {
          room.clothId = nextCloth;
          changed = true;
        }
      }
      return changed;
    }
    case 'guest_join':
    case 'guest_pick':
      if (host || !waiting) return false;
      me.name = clean(p.name, 'Cơ thủ', Boolean(me.isAdmin));
      if (me.champion !== champion(p.champion)) me.idleSinceMs = Date.now();
      me.champion = champion(p.champion);
      me.cue = cue(p.cue);
      if (typeof p.showCue === 'boolean') me.showCue = p.showCue;
      // Never accept client-claimed rankPoints on WS frames
      if (p.type === 'guest_pick') me.ready = room.isRanked ? true : p.ready === true;
      return true;
    case 'table_settings':
      if (room.isRanked || !host || !waiting || !['pool8','pool9','libre','carom3c'].includes(p.gameMode)) return false;
      if (capacity(p.gameMode,p.maxPlayers) < room.seats.length) return false;
      room.gameMode = p.gameMode;
      if (p.mapId) room.mapId = validMap(p.mapId);
      room.maxPlayers = capacity(p.gameMode,p.maxPlayers);
      room.assistLevel = ['short','full','realistic'].includes(p.assistLevel) ? p.assistLevel : 'short';
      room.targetScore = Math.min(50, Math.max(5, Number(p.targetScore) || 12));
      if (typeof p.chalkEnabled === 'boolean') room.chalkEnabled = p.chalkEnabled;
      reset(room);
      return true;
    case 'return_table':
      if (!host) return false;
      ROOM_LIVE_POSES.delete(room);
      room.status = 'waiting';
      for (const player of room.seats) delete player.idleSinceMs;
      room.busy = false;
      room.busySince = 0;
      room.liveMatch = null;
      room.casualSettled = false;
      room.matchNum = (Number(room.matchNum) || 1) + 1;
      room.seats = room.seats.filter(s => peers.some(peer => peer.id === s.id));
      room.spectators = room.spectators.filter(s => peers.some(peer => peer.id === s.id));
      reset(room);
      sendAll({type:'return_table'});
      return true;
    case 'start_match': {
      if (!host || !waiting || !p.config || !Array.isArray(p.balls)) return false;
      const seats = profiles(room);
      if (seats.length < Math.min(2,room.maxPlayers) || room.seats.some(s =>
        !s.ready || !peers.some(peer => peer.id === s.id)) || p.config.gameMode !== room.gameMode) {
        peers.find(peer => peer.id === id)?.send({type:'room_rejected',reason:'Kiểm tra lại số ghế và trạng thái sẵn sàng.'});
        return true;
      }
      room.status = 'playing';
      ROOM_LIVE_POSES.delete(room);
      p.config.openingSeat = 0;
      room.turn = 0;
      room.busy = false;
      room.busySince = 0;
      room.casualSettled = false;
      const isPool = room.gameMode === 'pool8' || room.gameMode === 'pool9';
      Object.assign(p.config, {
        seats,
        matchMode: 'online',
        gameMode: room.gameMode,
        mapId: validMap(room.mapId),
        clothId: room.isRanked ? 'navy' : validCloth(room.clothId),
        assistLevel: room.assistLevel,
        targetScore: room.targetScore,
        isRanked: Boolean(room.isRanked),
        autoChalk: room.isRanked ? false : room.chalkEnabled === false,
        teamSize: room.teamSize === 2 ? 2 : 1,
        p1Name: me.name,
        p1Champion: me.champion,
        p1Cue: cue(me.cue),
        p2Name: seats[1]?.name,
        p2Champion: seats[1]?.champion,
        p2Cue: cue(seats[1]?.cue),
      });
      room.liveMatch = {
        config: p.config,
        balls: p.balls,
        match: null,
        shotCount: 0,
        shotsBySeat: {},
        matchStartedAt: Date.now(),
        breakPlacementOpen: isPool,
        extendUsedBySeat: {},
      };
      sendAll(p);
      return true;
    }
    case 'rematch': {
      if (room.isRanked) return false;
      if (!host || waiting || !p.config || !Array.isArray(p.balls)) return false;
      const seats = profiles(room);
      const previous = room.liveMatch?.match;
      const winner = previous?.gameOver ? previous.winnerIndex : null;
      room.turn = Number.isInteger(winner) && room.seats[winner] && !room.seats[winner].left
        ? winner : Math.max(0, room.seats.findIndex(s => !s.left));
      p.config.openingSeat = room.turn;
      room.busy = false;
      room.busySince = 0;
      room.casualSettled = false;
      room.matchNum = (Number(room.matchNum) || 1) + 1;
      const isPool = room.gameMode === 'pool8' || room.gameMode === 'pool9';
      Object.assign(p.config, {seats, matchMode:'online', gameMode:room.gameMode,
        mapId: validMap(room.mapId),
        clothId: room.isRanked ? 'navy' : validCloth(room.clothId),
        assistLevel:room.assistLevel, targetScore:room.targetScore,
        autoChalk: room.isRanked ? false : room.chalkEnabled === false,
        p1Name:me.name, p1Champion:me.champion, p1Cue:cue(me.cue), p2Name:seats[1]?.name, p2Champion:seats[1]?.champion, p2Cue:cue(seats[1]?.cue)});
      room.liveMatch = {
        config: p.config,
        balls: p.balls,
        match: null,
        shotCount: 0,
        shotsBySeat: {},
        matchStartedAt: Date.now(),
        breakPlacementOpen: isPool,
        extendUsedBySeat: {},
      };
      sendAll(p);
      return true;
    }
    case 'rematch_request':
      if (waiting) return false;
      p.senderSeat = i;
      break;
    case 'shot_clock_extend': {
      if (waiting || room.busy || room.turn !== i || !room.liveMatch) return false;
      room.liveMatch.extendUsedBySeat ??= {};
      if (room.liveMatch.extendUsedBySeat[i]) return false;
      room.liveMatch.extendUsedBySeat[i] = true;
      p.seat = i;
      break;
    }
    case 'chalk_cue': {
      if (waiting || !room.liveMatch || i < 0) return false;
      const chalkOn = room.isRanked || room.chalkEnabled !== false;
      if (!chalkOn) return false;
      if (!p.nextSpot || typeof p.nextSpot !== 'object') return false;
      const nx = Number(p.nextSpot.x);
      const nz = Number(p.nextSpot.z);
      const nyaw = Number(p.nextSpot.yaw) || 0;
      const nuses = Math.max(0, Math.min(2, Math.trunc(Number(p.nextSpot.uses) || 0)));
      if (!Number.isFinite(nx) || !Number.isFinite(nz) || Math.abs(nx) > 1.7 || Math.abs(nz) > 1.0) return false;
      const cubeIndex = p.cubeIndex === 1 ? 1 : 0;
      p.seat = i;
      p.cubeIndex = cubeIndex;
      p.nextSpot = {
        x: Math.round(nx * 1000) / 1000,
        z: Math.round(nz * 1000) / 1000,
        yaw: Math.round(nyaw * 1000) / 1000,
        uses: nuses,
      };
      if (room.liveMatch.match && typeof room.liveMatch.match === 'object') {
        const pl = room.liveMatch.match.players?.[i];
        if (pl && typeof pl === 'object') {
          pl.chalkCharges = 3;
          pl.noChalkStreak = 0;
        }
        const m = room.liveMatch.match;
        const spots = Array.isArray(m.chalkSpots) && m.chalkSpots.length >= 2
          ? m.chalkSpots.slice(0, 2).map((s) => ({ ...s }))
          : [{ ...(m.chalkSpot || p.nextSpot) }, { ...p.nextSpot }];
        spots[cubeIndex] = { ...p.nextSpot };
        m.chalkSpots = spots;
        m.chalkSpot = { ...spots[0] };
      }
      break;
    }
    case 'take_shot': {
      if (waiting || !room.liveMatch) return false;
      if (room.busy || room.turn !== i) {
        const sender = peers.find(peer => peer.id === id);
        if (sender) {
          sender.send({ type: 'shot_rejected', turn: room.turn ?? 0, busy: !!room.busy });
          if (!room.busy) resyncSeat(room, id, sender.send);
        }
        return false;
      }
      if (!p.params || !Number.isFinite(Number(p.params.aimAngle)) || !Number.isFinite(Number(p.params.power))) {
        return false;
      }
      if (!validateBallsSnapshotMatch(room.liveMatch.balls, p.ballsBefore)) {
        const sender = peers.find(peer => peer.id === id);
        if (sender) {
          sender.send({ type: 'shot_rejected', turn: room.turn ?? 0, busy: false, reason: 'Trạng thái bi không hợp lệ.' });
          resyncSeat(room, id, sender.send);
        }
        return false;
      }
      p.params = {
        ...p.params,
        aimAngle: Number(p.params.aimAngle),
        elevationDeg: Math.max(0, Math.min(80, Number(p.params.elevationDeg) || 4)),
        tipOffsetX: Math.max(-0.85, Math.min(0.85, Number(p.params.tipOffsetX) || 0)),
        tipOffsetY: Math.max(-0.85, Math.min(0.85, Number(p.params.tipOffsetY) || 0)),
        power: Math.max(0.02, Math.min(1.0, Number(p.params.power) || 0.25)),
        chalked: p.params.chalked !== false,
        autoChalk: room.isRanked ? false : room.chalkEnabled === false,
        ...(p.params.miscued === true
          ? {
              miscued: true,
              miscueYawDelta: Math.max(-0.55, Math.min(0.55, Number(p.params.miscueYawDelta) || 0.22)),
              miscuePowerScale: Math.max(0.12, Math.min(0.65, Number(p.params.miscuePowerScale) || 0.28)),
            }
          : { miscued: false }),
      };
      p.shooterIndex = i;
      room.busy = true;
      room.busySince = Date.now();
      room.liveMatch.shotCount = (room.liveMatch.shotCount || 0) + 1;
      room.liveMatch.shotsBySeat ??= {};
      room.liveMatch.shotsBySeat[i] = (Number(room.liveMatch.shotsBySeat[i]) || 0) + 1;
      room.liveMatch.breakPlacementOpen = false;
      break;
    }
    case 'place_cue_ball': {
      if (waiting || !room.liveMatch) return false;
      const canBreakPlace = (room.liveMatch.shotCount || 0) === 0 && Boolean(room.liveMatch.breakPlacementOpen);
      const hasBallInHand = canBreakPlace || Boolean(room.liveMatch.match?.ballInHand);
      if (room.busy || room.turn !== i || !hasBallInHand) {
        const sender = peers.find(peer => peer.id === id);
        if (sender) {
          sender.send({ type: 'shot_rejected', turn: room.turn ?? 0, busy: !!room.busy });
          if (!room.busy) resyncSeat(room, id, sender.send);
        }
        return false;
      }
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
      const ext = getTableExtents(room.gameMode);
      const maxX = ext.halfLength - ext.ballRadius;
      const maxZ = ext.halfWidth - ext.ballRadius;
      const behindHead =
        canBreakPlace || Boolean(room.liveMatch.match?.ballInHandBehindHeadString);
      let clampedX = Math.max(-maxX, Math.min(maxX, Number(p.x)));
      const clampedZ = Math.max(-maxZ, Math.min(maxZ, Number(p.z)));
      if (behindHead) {
        clampedX = Math.min(ext.headStringX, clampedX);
      }
      p.x = clampedX;
      p.z = clampedZ;

      if (Array.isArray(room.liveMatch?.balls)) {
        const cueId = Number.isFinite(p.cueBallId) ? Number(p.cueBallId) : 0;
        const cue =
          room.liveMatch.balls.find(b => b && b.id === cueId) ||
          room.liveMatch.balls.find(b => b && b.id === 0);
        if (cue && cue.pos) {
          cue.pos.x = clampedX;
          cue.pos.z = clampedZ;
          cue.pocketed = false;
          cue.offTable = false;
          cue.pocketIndex = -1;
          if (cue.vel) { cue.vel.x = 0; cue.vel.y = 0; cue.vel.z = 0; }
        }
      }
      if (p.keepBallInHand !== true) {
        room.liveMatch.breakPlacementOpen = false;
        if (room.liveMatch?.match && typeof room.liveMatch.match === 'object') {
          room.liveMatch.match.ballInHand = false;
          room.liveMatch.match.ballInHandBehindHeadString = false;
          if (room.liveMatch.match.phase === 'ballPlacement') {
            room.liveMatch.match.phase = 'aiming';
          }
        }
      }
      break;
    }
    case 'sync_after_shot': {
      if (!host || !p.match) return false;
      const seatCount = Math.max(1, room.seats.length);
      const rawTurn = Math.trunc(Number(p.match.activePlayerIndex) || 0);
      room.turn = Math.max(0, Math.min(seatCount - 1, rawTurn));
      room.busy = false;
      room.busySince = 0;

      // Authoritative shot count: NEVER trust client-inflated p.match.shotCount
      const serverShots = Math.max(0, Number(room.liveMatch?.shotCount) || 0);
      p.match.shotCount = serverShots;
      if (Array.isArray(p.match.players)) {
        const maxPlausibleRun = Math.min(150, serverShots + 14);
        for (const pl of p.match.players) {
          if (pl && typeof pl === 'object') {
            pl.highRun = Math.max(0, Math.min(maxPlausibleRun, Math.floor(Number(pl.highRun) || 0)));
          }
        }
      }

      if (p.match.gameOver) {
        let validGameOver = serverShots >= 1 && Array.isArray(p.balls);
        if (validGameOver && room.gameMode === 'pool8') {
          const b8 = p.balls.find(b => b && b.id === 8);
          if (!b8 || !b8.pocketed) validGameOver = false;
        } else if (validGameOver && room.gameMode === 'pool9') {
          const b9 = p.balls.find(b => b && b.id === 9);
          if (!b9 || !b9.pocketed) validGameOver = false;
        } else if (validGameOver && (room.gameMode === 'carom3c' || room.gameMode === 'libre')) {
          const wIdx = Math.trunc(Number(p.match.winnerIndex));
          const wScore = Number(p.match.players?.[wIdx]?.score) || 0;
          if (wScore < (Number(room.targetScore) || 12)) validGameOver = false;
        }
        if (!validGameOver) {
          p.match.gameOver = false;
          p.match.winnerIndex = null;
        }
      }

      if (Array.isArray(p.balls)) {
        room.liveMatch = {
          config: room.liveMatch?.config || null,
          balls: p.balls,
          match: p.match,
          shotCount: serverShots,
          shotsBySeat: room.liveMatch?.shotsBySeat || {},
          matchStartedAt: room.liveMatch?.matchStartedAt || Date.now(),
          breakPlacementOpen: false,
          extendUsedBySeat: room.liveMatch?.extendUsedBySeat || {},
          shotClockSec: typeof p.shotClockSec === 'number' ? p.shotClockSec : undefined,
        };
      }
      break;
    }
    case 'request_resync': {
      if (waiting) return false;
      const sender = peers.find(peer => peer.id === id);
      if (sender && !room.busy) {
        resyncSeat(room, id, sender.send);
      }
      if (!host && room.seats[0]?.id) {
        const hostPeer = peers.find(peer => peer.id === room.seats[0].id);
        hostPeer?.send({ type: 'request_resync', requesterSeat: i });
      }
      return false;
    }
    case 'live_balls':
      if (!host) return false;
      break;
    case 'match_resync':
      if (!host) return false;
      if (Array.isArray(p.balls)) {
        room.liveMatch = {
          config: p.config || room.liveMatch?.config || null,
          balls: p.balls,
          match: p.match || room.liveMatch?.match || null,
          shotCount: room.liveMatch?.shotCount || 0,
          shotsBySeat: room.liveMatch?.shotsBySeat || {},
          matchStartedAt: room.liveMatch?.matchStartedAt || Date.now(),
          breakPlacementOpen: Boolean(room.liveMatch?.breakPlacementOpen),
          extendUsedBySeat: room.liveMatch?.extendUsedBySeat || {},
          shotClockSec: typeof p.shotClockSec === 'number' ? p.shotClockSec : room.liveMatch?.shotClockSec,
        };
      }
      break;
    case 'lobby_emote': {
      if (!waiting || !['laugh','clap','jump','wave','flex','shrug'].includes(p.emoteId)) return false;
      const now = Date.now();
      room._emoteCooldown ??= {};
      if (now - (room._emoteCooldown[id] || 0) < 450) return false;
      room._emoteCooldown[id] = now;
      // Reserve the longest preview clip before starting a fresh idle period.
      me.idleSinceMs = now + 5000;
      // Echo just the emote and epoch, not a full room/directory update.
      sendAll({type:'lobby_emote', emoteId:p.emoteId, senderSeat:i, idleSinceMs:me.idleSinceMs});
      return false;
    }
    case 'avatar_state':
      if (waiting || !p.state || typeof p.state !== 'object') return false;
      if (!Number.isFinite(Number(p.state.x)) || !Number.isFinite(Number(p.state.z))) return false;
      getRoomPoseCache(room).seats[i] = p.state;
      p.senderSeat = i;
      break;
    case 'emote': {
      if (waiting || !['laugh','clap','jump','wave','flex','shrug'].includes(p.emoteId)) return false;
      const now = Date.now();
      room._emoteCooldown ??= {};
      if (now - (room._emoteCooldown[id] || 0) < 450) return false;
      room._emoteCooldown[id] = now;
      p.senderSeat = i;
      break;
    }
    case 'chat_ping': {
      const now = Date.now();
      room._chatCooldown ??= {};
      if (now - (room._chatCooldown[id] || 0) < 450) return false;
      room._chatCooldown[id] = now;
      const cleanTxt = String(p.text || '').replace(/[\r\n\t\u0000-\u001F\u007F]/g, '').trim().slice(0, 140);
      if (!cleanTxt) return false;
      p = {
        type: 'chat_ping',
        sender: me.name,
        text: cleanTxt,
        ...(me.isAdmin ? { isAdmin: true } : {}),
      };
      break;
    }
    case 'voice_hello':
      p = { type: 'voice_hello', from: `seat:${i}`, active: Boolean(p.active) };
      break;
    case 'voice_bye':
      p = { type: 'voice_bye', from: `seat:${i}` };
      break;
    case 'voice_offer': {
      if (!validVoiceSdp(p.sdp) || p.sdp.type !== 'offer') return false;
      const target = findVoiceTargetPeer(room, peers, p.to);
      if (target && target.id !== id) {
        target.send({ type: 'voice_offer', from: `seat:${i}`, sdp: { type: 'offer', sdp: p.sdp.sdp } });
      }
      return false;
    }
    case 'voice_answer': {
      if (!validVoiceSdp(p.sdp) || p.sdp.type !== 'answer') return false;
      const target = findVoiceTargetPeer(room, peers, p.to);
      if (target && target.id !== id) {
        target.send({ type: 'voice_answer', from: `seat:${i}`, sdp: { type: 'answer', sdp: p.sdp.sdp } });
      }
      return false;
    }
    case 'voice_ice': {
      if (!validVoiceIce(p.candidate)) return false;
      const target = findVoiceTargetPeer(room, peers, p.to);
      if (target && target.id !== id) {
        target.send({
          type: 'voice_ice',
          from: `seat:${i}`,
          candidate: {
            candidate: p.candidate.candidate,
            sdpMid: typeof p.candidate.sdpMid === 'string' ? p.candidate.sdpMid.slice(0, 32) : null,
            sdpMLineIndex: typeof p.candidate.sdpMLineIndex === 'number' ? p.candidate.sdpMLineIndex : null,
          },
        });
      }
      return false;
    }
    default: return false;
  }
  for (const peer of peers) if (peer.id !== id) peer.send(p);
  return (
    p.type === 'sync_after_shot' ||
    (p.type === 'place_cue_ball' && p.keepBallInHand !== true)
  );
}
