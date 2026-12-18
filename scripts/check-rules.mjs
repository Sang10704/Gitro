import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { createTableSpec, createInitialBalls, cloneBalls } =
  await vite.ssrLoadModule('/src/physics/BilliardsPhysics.ts');
const { createInitialMatchState, evaluateShotRules, getActiveCueBallId } =
  await vite.ssrLoadModule('/src/rules/GameRules.ts');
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
console.log('Passed pool group, free-for-all, seat rotation and carom cue tests.');
