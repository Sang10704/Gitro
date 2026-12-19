import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const {
  createTableSpec,
  createInitialBalls,
  cloneBalls,
  simulateShotHeadless,
  areBallsMoving,
} = await vite.ssrLoadModule('/src/physics/BilliardsPhysics.ts');
const { createInitialMatchState, evaluateShotRules, getActiveCueBallId } =
  await vite.ssrLoadModule('/src/rules/GameRules.ts');
const { isAdminAccount } = await vite.ssrLoadModule('/src/types/game.ts');
const table = await import('../server/table.mjs');
await vite.close();

function match(gameMode, count) {
  const spec = createTableSpec(gameMode);
  const balls = createInitialBalls(gameMode, spec);
  const state = createInitialMatchState({
    gameMode, matchMode: 'online', p1Champion: 'braum', p2Champion: 'ekko', targetScore: 12,
    seats: Array.from({ length: count }, (_, i) => ({ name: String(i), champion: 'braum' })),
  });
  function shoot(firstHitBallId, pottedBallIds = [], hitOrder = []) {
    const before = cloneBalls(balls);
    for (const id of pottedBallIds) balls.find(b => b.id === id).pocketed = true;
    evaluateShotRules(state, balls, {
      firstHitBallId, pottedBallIds, hitOrder, cushionsBeforeSecondBall: 3,
      cueScratched: false, anyRailAfterContact: true,
    }, spec, before);
  }
  return { state, balls, shoot };
}

for (const mode of ['libre', 'carom3c']) {
  const { state, shoot } = match(mode, 3);
  for (let i = 0; i < 6; i++) {
    const cue = i % 2 ? 101 : 0;
    assert.equal(state.activePlayerIndex, i % 3);
    assert.equal(getActiveCueBallId(state), cue);
    const other = cue === 0 ? 101 : 0;
    shoot(other, [], [other, 102]);
    assert.equal(state.players[i % 3].score, Math.floor(i / 3) + 1);
    assert.equal(state.activePlayerIndex, i % 3);
    assert.equal(getActiveCueBallId(state), cue);
    shoot(null);
  }
}

for (const count of [2, 3, 4]) {
  const nine = match('pool9', count);
  nine.shoot(1, [1]);
  assert.equal(nine.state.activePlayerIndex, 0);
  for (let i = 1; i <= count; i++) {
    nine.shoot(2);
    assert.equal(nine.state.activePlayerIndex, i % count);
  }
  const { state, balls, shoot } = match('pool8', count);
  shoot(1, [1]);
  shoot(9, [9]);
  if (count === 2) {
    assert.deepEqual(state.players.map(p => p.poolGroup), ['stripe', 'solid']);
    continue;
  }
  assert.ok(state.players.every(p => p.poolGroup === 'none'));
  assert.equal(state.activePlayerIndex, 0);
  shoot(2);
  assert.equal(state.activePlayerIndex, 1);
  shoot(8, [8]);
  assert.equal(balls.find(b => b.id === 8).pocketed, false);
  assert.equal(state.gameOver, false);
  assert.equal(state.ballInHand, true);
  assert.equal(state.activePlayerIndex, 2);
  for (const b of balls) if (b.id !== 0 && b.id !== 8) b.pocketed = true;
  shoot(8, [8]);
  assert.equal(state.winnerIndex, 2);
}

// 1. 3D Jump-Off-Table Physics: leaps over cushion, drops to room floor (y = radius), rolls to rest, grants next player Ball-In-Hand
for (const mode of ['pool8', 'pool9', 'carom3c']) {
  const spec = createTableSpec(mode);
  const balls = createInitialBalls(mode, spec);
  const state = createInitialMatchState({
    gameMode: mode,
    matchMode: 'online',
    p1Champion: 'braum',
    p2Champion: 'ekko',
    targetScore: 12,
    seats: [
      { name: 'P1', champion: 'braum', ready: true },
      { name: 'P2', champion: 'ekko', ready: true },
    ],
  });
  const cue = balls.find(b => b.id === 0);
  cue.pos.x = 0.15;
  cue.pos.z = spec.halfWidth - 0.14;
  const before = cloneBalls(balls);
  const { balls: afterBalls, outcome } = simulateShotHeadless(
    balls,
    spec,
    {
      cueBallId: 0,
      aimAngle: Math.PI / 2,
      elevationDeg: 46,
      tipOffsetX: 0,
      tipOffsetY: -0.1,
      power: 0.86,
      chalked: true,
      autoChalk: true,
    },
    8
  );
  const afterCue = afterBalls.find(b => b.id === 0);
  assert.equal(outcome.cueJumpedOff, true, `${mode}: cue ball should jump off table`);
  assert.equal(afterCue.offTable, true, `${mode}: cue ball should finish offTable before rule respot`);
  assert.ok(Math.abs(afterCue.pos.y - afterCue.radius) < 1e-3, `${mode}: jumped ball must drop to room floor y=radius`);
  assert.equal(areBallsMoving(afterBalls), false, `${mode}: off-table floor roll must settle cleanly without freezing`);
  assert.ok(outcome.duration < 5.0, `${mode}: off-table floor roll must settle quickly (<5s)`);

  evaluateShotRules(state, afterBalls, outcome, spec, before);
  assert.equal(afterCue.offTable, false, `${mode}: jumped cue ball must be respotted onto table`);
  assert.equal(afterCue.pocketed, false);
  assert.ok(Math.abs(afterCue.pos.y - (spec.bedY + afterCue.radius)) < 1e-4);
  assert.equal(state.activePlayerIndex, 1, `${mode}: turn must pass to next player`);
  assert.equal(state.ballInHand, true, `${mode}: next player must get ball placement`);
  assert.equal(state.phase, 'ballPlacement', `${mode}: phase must enter ballPlacement`);
}

// 2. Airborne ball landing directly on another ball must never chatter-freeze spin indefinitely
{
  const spec = createTableSpec('pool8');
  const balls = createInitialBalls('pool8', spec);
  const cue = balls.find(b => b.id === 0);
  const b1 = balls.find(b => b.id === 1);
  b1.pos.x = 0;
  b1.pos.z = 0;
  cue.pos.x = -0.22;
  cue.pos.z = 0;
  const { balls: settled, outcome } = simulateShotHeadless(
    balls,
    spec,
    {
      cueBallId: 0,
      aimAngle: 0,
      elevationDeg: 38,
      tipOffsetX: 0.4,
      tipOffsetY: -0.25,
      power: 0.68,
      chalked: true,
      autoChalk: true,
    },
    10
  );
  assert.equal(areBallsMoving(settled), false, '3D jump ball-on-ball impact must always settle');
  assert.ok(outcome.duration < 9.5);
}

// 3. Server table.mjs anti-deadlock checks: shot_rejected feedback, busy expiry, request_resync, Carom cueBallId placement
{
  const sentHost = [];
  const sentGuest = [];
  const peers = [
    { id: 'h1', send: pkt => sentHost.push(pkt) },
    { id: 'g1', send: pkt => sentGuest.push(pkt) },
  ];
  const room = {
    code: 'TEST01',
    hostClientId: 'h1',
    hostName: 'Host',
    hostChampion: 'braum',
    gameMode: 'carom3c',
    maxPlayers: 2,
    assistLevel: 'short',
    targetScore: 12,
    status: 'waiting',
  };
  table.initialize(room);
  table.arrive(room, 'g1');
  table.route(room, 'g1', JSON.stringify({ type: 'guest_pick', name: 'Guest', champion: 'naruto', ready: true }), peers);
  const initBalls = createInitialBalls('carom3c', createTableSpec('carom3c'));
  table.route(
    room,
    'h1',
    JSON.stringify({
      type: 'start_match',
      config: { gameMode: 'carom3c', matchMode: 'online', p1Champion: 'braum', p2Champion: 'naruto', targetScore: 12 },
      balls: initBalls,
    }),
    peers
  );
  assert.equal(room.status, 'playing');
  assert.equal(room.turn, 0);

  // Out-of-turn Guest take_shot must receive shot_rejected + match_resync rather than silent hang
  sentGuest.length = 0;
  table.route(room, 'g1', JSON.stringify({ type: 'take_shot', shotId: 1, params: {}, ballsBefore: initBalls }), peers);
  assert.ok(sentGuest.some(p => p.type === 'shot_rejected' && p.turn === 0));
  assert.ok(sentGuest.some(p => p.type === 'match_resync'));

  // Stale room.busy (>14s) must auto-expire and allow valid turn shot
  room.busy = true;
  room.busySince = Date.now() - 15_000;
  sentGuest.length = 0;
  table.route(room, 'h1', JSON.stringify({ type: 'take_shot', shotId: 2, params: {}, ballsBefore: initBalls }), peers);
  assert.ok(sentGuest.some(p => p.type === 'take_shot'), 'expired busy lock must clear and relay take_shot');
  assert.equal(room.busy, true);

  // Host sync_after_shot hands turn to Guest with ballInHand on Carom yellow ball (id 101)
  table.route(
    room,
    'h1',
    JSON.stringify({
      type: 'sync_after_shot',
      shotId: 2,
      totalTicks: 120,
      balls: initBalls,
      match: { activePlayerIndex: 1, ballInHand: true, phase: 'ballPlacement' },
    }),
    peers
  );
  assert.equal(room.busy, false);
  assert.equal(room.turn, 1);

  // Guest places Carom yellow cue ball (id 101) -> server updates ball 101 & clears ballInHand in liveMatch
  table.route(room, 'g1', JSON.stringify({ type: 'place_cue_ball', x: -0.45, z: 0.22, cueBallId: 101 }), peers);
  const yellow = room.liveMatch.balls.find(b => b.id === 101);
  assert.equal(yellow.pos.x, -0.45);
  assert.equal(yellow.pos.z, 0.22);
  assert.equal(room.liveMatch.match.ballInHand, false);
  assert.equal(room.liveMatch.match.phase, 'aiming');

  // Guest request_resync replies with match_resync and notifies Host
  sentHost.length = 0;
  sentGuest.length = 0;
  table.route(room, 'g1', JSON.stringify({ type: 'request_resync' }), peers);
  assert.ok(sentGuest.some(p => p.type === 'match_resync'));
  assert.ok(sentHost.some(p => p.type === 'request_resync' && p.requesterSeat === 1));
}

// 4. Admin identity recognition for "Cần Thơ"
assert.equal(isAdminAccount('Cần Thơ'), true);
assert.equal(isAdminAccount('  cần   thơ '), true);
assert.equal(isAdminAccount('Cơ thủ', 'cantho'), true);
assert.equal(isAdminAccount('Người Chơi Thường', 'player01'), false);

console.log('Passed pool group, free-for-all, seat rotation, carom cue, 3D jump-off-table, anti-deadlock & Admin identity tests.');
