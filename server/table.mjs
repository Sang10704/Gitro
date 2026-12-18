// Shared by the Node relay and the per-table Durable Object. Never publish client ids.
export function capacity(mode, value) {
  const pool = mode === 'pool8' || mode === 'pool9';
  return Math.max(pool ? 2 : 1, Math.min(pool ? 4 : 3, Math.trunc(Number(value)) || 2));
}

const clean = value => String(value || '').replace(/[<>&]/g, '').trim().slice(0, 22) || 'Cơ thủ';
const champion = id => ['braum','ekko','masteryi','nasus'].includes(id) ? id : 'braum';
const profiles = room => room.seats.map(({name, champion, ready}) => ({name, champion, ready}));

export function initialize(room) {
  room.maxPlayers = capacity(room.gameMode, room.maxPlayers);
  room.seats ??= [{id: room.hostClientId, name: clean(room.hostName), champion: champion(room.hostChampion), ready: true}];
}

export function canJoin(room, id) {
  initialize(room);
  return !!id && id !== room.hostClientId && (room.seats.some(s => s.id === id) ||
    (room.status === 'waiting' && room.seats.length < room.maxPlayers));
}

function reset(room) {
  room.players = room.seats.length;
  room.seats.forEach((s,i) => { s.ready = i === 0; });
}

export function arrive(room, id) {
  initialize(room);
  if (!room.seats.some(s => s.id === id)) {
    room.seats.push({id, name: 'Cơ thủ', champion: 'braum', ready: false});
    reset(room);
  }
}

export function depart(room, id) {
  if (room.status === 'playing' || id === room.hostClientId) return;
  room.seats = room.seats.filter(s => s.id !== id);
  reset(room);
}

export function publish(room, listing, peers) {
  initialize(room);
  const seats = profiles(room);
  for (const peer of peers) {
    const seat = room.seats.findIndex(s => s.id === peer.id);
    if (seat >= 0) peer.send({type:'table_state', seat, seats, room:{...listing, players:seats.length}});
  }
}

export function resyncSeat(room, id, send) {
  if (room.status !== 'playing' || !room.liveMatch?.config || !Array.isArray(room.liveMatch.balls)) return;
  if (!room.seats?.some(s => s.id === id)) return;
  send({
    type: 'match_resync',
    config: room.liveMatch.config,
    balls: room.liveMatch.balls,
    match: room.liveMatch.match || null,
    turn: room.turn ?? 0,
  });
}

// Returns true when the room must be persisted and republished.
export function route(room, id, text, peers) {
  let p;
  try { p = JSON.parse(text); } catch { return false; }
  const i = room.seats.findIndex(s => s.id === id);
  if (i < 0 || !p?.type) return false;
  const host = i === 0;
  const waiting = room.status === 'waiting';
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
      room.liveMatch = null;
      room.seats = room.seats.filter(s => peers.some(peer => peer.id === s.id));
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
    case 'take_shot':
      if (waiting || room.busy || room.turn !== i) return false;
      p.shooterIndex = i;
      room.busy = true;
      break;
    case 'place_cue_ball':
      if (waiting || room.busy || room.turn !== i) return false;
      if (Array.isArray(room.liveMatch?.balls) && Number.isFinite(p.x) && Number.isFinite(p.z)) {
        const cue = room.liveMatch.balls.find(b => b && b.id === 0);
        if (cue && cue.pos) {
          cue.pos.x = Number(p.x);
          cue.pos.z = Number(p.z);
          cue.pocketed = false;
          cue.pocketIndex = -1;
          if (cue.vel) { cue.vel.x = 0; cue.vel.y = 0; cue.vel.z = 0; }
        }
      }
      break;
    case 'sync_after_shot':
      if (!host || !p.match) return false;
      room.turn = p.match.activePlayerIndex;
      room.busy = false;
      if (Array.isArray(p.balls)) {
        room.liveMatch = {
          config: room.liveMatch?.config || null,
          balls: p.balls,
          match: p.match,
        };
      }
      break;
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
