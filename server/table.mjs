// Shared by the Node relay and the per-table Durable Object. Never publish client ids.
export const MAX_SPECTATORS = 12;

export function capacity(mode, value) {
  const pool = mode === 'pool8' || mode === 'pool9';
  return Math.max(pool ? 2 : 1, Math.min(pool ? 4 : 3, Math.trunc(Number(value)) || 2));
}

const clean = (value, fallback = 'Cơ thủ') => String(value || '').replace(/[<>&]/g, '').trim().slice(0, 22) || fallback;
const champion = id => ['braum','ekko','masteryi','nasus','spiderman','naruto'].includes(id) ? id : 'braum';
const profiles = room => room.seats.map(({name, champion, ready}) => ({name, champion, ready}));
const spectatorProfiles = room => (room.spectators || []).map(({publicId, name, champion}) => ({id: publicId, name, champion}));

export function initialize(room) {
  room.maxPlayers = capacity(room.gameMode, room.maxPlayers);
  room.seats ??= [{id: room.hostClientId, name: clean(room.hostName), champion: champion(room.hostChampion), ready: true}];
  room.spectators ??= [];
  room.nextSpecSeq ??= 1;
}

export function isSpectator(room, id) {
  initialize(room);
  return room.spectators.some(s => s.id === id);
}

export function canJoin(room, id, asSpectator = false) {
  initialize(room);
  if (!id || id === room.hostClientId) return false;
  if (asSpectator) {
    if (room.status === 'playing' && room.seats.some(s => s.id === id && !s.left)) return false;
    return room.spectators.some(s => s.id === id) || room.spectators.length < MAX_SPECTATORS;
  }
  return room.seats.some(s => s.id === id && !s.left) ||
    (room.status === 'waiting' && room.seats.length < room.maxPlayers);
}

function reset(room) {
  room.players = room.seats.length;
  room.seats.forEach((s,i) => { s.ready = i === 0; });
}

export function arrive(room, id, asSpectator = false) {
  initialize(room);
  if (asSpectator) {
    if (room.status === 'waiting' && room.seats.some(s => s.id === id && s.id !== room.hostClientId)) {
      room.seats = room.seats.filter(s => s.id !== id);
      reset(room);
    }
    if (!room.spectators.some(s => s.id === id)) {
      const publicId = `sp${room.nextSpecSeq++}`;
      room.spectators.push({id, publicId, name: 'Khán giả', champion: 'braum'});
    }
    return;
  }
  if (room.spectators.some(s => s.id === id)) {
    room.spectators = room.spectators.filter(s => s.id !== id);
  }
  if (!room.seats.some(s => s.id === id)) {
    room.seats.push({id, name: 'Cơ thủ', champion: 'braum', ready: false});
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
  room.seats = room.seats.filter(s => s.id !== id);
  reset(room);
}

export function publish(room, listing, peers) {
  initialize(room);
  const seats = profiles(room);
  const spectators = spectatorProfiles(room);
  const roomInfo = {...listing, players: seats.length, spectators: spectators.length};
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
      case 'guest_join':
      case 'guest_pick':
        spec.name = clean(p.name, 'Khán giả');
        spec.champion = champion(p.champion);
        return true;
      case 'lobby_emote':
        if (!waiting || !['laugh','clap','jump','wave','flex','shrug'].includes(p.emoteId)) return false;
        p = {type:'lobby_emote', emoteId:p.emoteId, spectatorId:spec.publicId};
        break;
      case 'avatar_state':
        if (waiting || !p.state) return false;
        p = {type:'avatar_state', spectatorId:spec.publicId, state:p.state};
        break;
      case 'emote':
        if (waiting || !['laugh','clap','jump','wave','flex','shrug'].includes(p.emoteId)) return false;
        p = {type:'emote', emoteId:p.emoteId, spectatorId:spec.publicId, senderName:spec.name};
        break;
      case 'chat_ping':
        p = {type:'chat_ping', sender:`${spec.name} (Xem)`, text:String(p.text || '').slice(0,160)};
        break;
      case 'request_resync': {
        if (!waiting && !room.busy) {
          const sender = peers.find(peer => peer.id === id);
          if (sender) resyncSeat(room, id, sender.send);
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
    case 'guest_join':
    case 'guest_pick':
      if (host || !waiting) return false;
      me.name = clean(p.name);
      me.champion = champion(p.champion);
      if (p.type === 'guest_pick') me.ready = p.ready === true;
      return true;
    case 'table_settings':
      if (!host || !waiting || !['pool8','pool9','libre','carom3c'].includes(p.gameMode)) return false;
      if (capacity(p.gameMode,p.maxPlayers) < room.seats.length) return false;
      room.gameMode = p.gameMode;
      room.maxPlayers = capacity(p.gameMode,p.maxPlayers);
      room.assistLevel = ['short','full','realistic'].includes(p.assistLevel) ? p.assistLevel : 'short';
      room.targetScore = Math.min(50, Math.max(5, Number(p.targetScore) || 12));
      reset(room);
      return true;
    case 'return_table':
      if (!host) return false;
      room.status = 'waiting';
      room.busy = false;
      room.busySince = 0;
      room.liveMatch = null;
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
      room.turn = 0;
      room.busy = false;
      room.busySince = 0;
      Object.assign(p.config, {seats, matchMode:'online', gameMode:room.gameMode,
        assistLevel:room.assistLevel, targetScore:room.targetScore,
        p1Name:me.name, p1Champion:me.champion, p2Name:seats[1]?.name, p2Champion:seats[1]?.champion});
      room.liveMatch = { config: p.config, balls: p.balls, match: null };
      sendAll(p);
      return true;
    }
    case 'rematch': {
      if (!host || waiting || !p.config || !Array.isArray(p.balls)) return false;
      const seats = profiles(room);
      room.turn = 0;
      room.busy = false;
      room.busySince = 0;
      Object.assign(p.config, {seats, matchMode:'online', gameMode:room.gameMode,
        assistLevel:room.assistLevel, targetScore:room.targetScore,
        p1Name:me.name, p1Champion:me.champion, p2Name:seats[1]?.name, p2Champion:seats[1]?.champion});
      room.liveMatch = { config: p.config, balls: p.balls, match: null };
      break;
    }
    case 'rematch_request':
      if (waiting) return false;
      p.senderSeat = i;
      break;
    case 'shot_clock_extend':
      if (waiting || room.busy || room.turn !== i) return false;
      p.seat = i;
      break;
    case 'take_shot': {
      if (waiting) return false;
      if (room.busy || room.turn !== i) {
        const sender = peers.find(peer => peer.id === id);
        if (sender) {
          sender.send({ type: 'shot_rejected', turn: room.turn ?? 0, busy: !!room.busy });
          if (!room.busy) resyncSeat(room, id, sender.send);
        }
        return false;
      }
      p.shooterIndex = i;
      room.busy = true;
      room.busySince = Date.now();
      break;
    }
    case 'place_cue_ball': {
      if (waiting) return false;
      if (room.busy || room.turn !== i) {
        const sender = peers.find(peer => peer.id === id);
        if (sender) {
          sender.send({ type: 'shot_rejected', turn: room.turn ?? 0, busy: !!room.busy });
          if (!room.busy) resyncSeat(room, id, sender.send);
        }
        return false;
      }
      if (Array.isArray(room.liveMatch?.balls) && Number.isFinite(p.x) && Number.isFinite(p.z)) {
        const cueId = Number.isFinite(p.cueBallId) ? Number(p.cueBallId) : 0;
        const cue =
          room.liveMatch.balls.find(b => b && b.id === cueId) ||
          room.liveMatch.balls.find(b => b && b.id === 0);
        if (cue && cue.pos) {
          cue.pos.x = Number(p.x);
          cue.pos.z = Number(p.z);
          cue.pocketed = false;
          cue.offTable = false;
          cue.pocketIndex = -1;
          if (cue.vel) { cue.vel.x = 0; cue.vel.y = 0; cue.vel.z = 0; }
        }
      }
      if (room.liveMatch?.match && typeof room.liveMatch.match === 'object') {
        room.liveMatch.match.ballInHand = false;
        if (room.liveMatch.match.phase === 'ballPlacement') {
          room.liveMatch.match.phase = 'aiming';
        }
      }
      break;
    }
    case 'sync_after_shot':
      if (!host || !p.match) return false;
      room.turn = p.match.activePlayerIndex;
      room.busy = false;
      room.busySince = 0;
      if (Array.isArray(p.balls)) {
        room.liveMatch = {
          config: room.liveMatch?.config || null,
          balls: p.balls,
          match: p.match,
          shotClockSec: typeof p.shotClockSec === 'number' ? p.shotClockSec : undefined,
        };
      }
      break;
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
          shotClockSec: typeof p.shotClockSec === 'number' ? p.shotClockSec : room.liveMatch?.shotClockSec,
        };
      }
      break;
    case 'lobby_emote':
      if (!waiting || !['laugh','clap','jump','wave','flex','shrug'].includes(p.emoteId)) return false;
      p = {type:'lobby_emote', emoteId:p.emoteId, senderSeat:i};
      break;
    case 'avatar_state':
    case 'emote':
      if (waiting) return false;
      p.senderSeat = i;
      break;
    case 'chat_ping':
      p.sender = me.name;
      p.text = String(p.text || '').slice(0,160);
      break;
    default: return false;
  }
  for (const peer of peers) if (peer.id !== id) peer.send(p);
  return p.type === 'sync_after_shot' || p.type === 'take_shot' || p.type === 'rematch' || p.type === 'place_cue_ball';
}
