import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { createTableSpec } = await vite.ssrLoadModule('/src/physics/BilliardsPhysics.ts');
const { advanceAIWalk, computeStandingPosBehindCueBall, computeTableSafeWalkWaypoints,
  getDefaultSpawnPositions, clampAvatarPosition, PLAYER_AIM_CLEARANCE, MIN_PLAYER_SEPARATION } =
  await vite.ssrLoadModule('/src/physics/TableCollision.ts');
await vite.close();

const dist = (a,b) => Math.hypot(a.x-b.x, a.z-b.z);
let cases = 0, longest = 0;
for (const mode of ['pool8', 'pool9', 'libre', 'carom3c']) {
  const spec = createTableSpec(mode);
  const { p1, p2 } = getDefaultSpawnPositions(spec);
  for (let i = 0; i < 180; i++) {
    const dt = 1 / [20, 30, 60, 120][i % 4];
    const start = i % 2 ? p2 : clampAvatarPosition(2.3*Math.cos(i), 1.65*Math.sin(i), spec);
    const actor = { ...start, yaw: p2.yaw, mode:'idle', speed:0 };
    const stand = computeStandingPosBehindCueBall(
      { x: 1.1*Math.cos(i*3), z: .55*Math.sin(i*7) }, i*Math.PI/90, spec);
    let spectator = i % 3 ? p1 : { x:0, z:-1.5 };
    const walk = { stand, spectator, route:computeTableSafeWalkWaypoints(start, stand, spec, spectator) };
    let elapsed = 0;
    for (;;) {
      if (i % 5 === 0 && elapsed > .32) spectator = { x:1, z:1.55 };
      const old = {...actor};
      const arrived = advanceAIWalk(walk, actor, spectator, spec, dt);
      elapsed += dt;
      assert.ok(elapsed < 10, 'AI stuck');
      const step = dist(old, actor);
      assert.ok(step <= 2.05*dt + 1e-8, 'Position jumped');
      assert.equal(actor.mode === 'walk', step/dt > .08);
      assert.ok(Math.abs(actor.yaw-old.yaw) <= 9*dt + 1e-8, 'Yaw jumped');
      const safe = clampAvatarPosition(actor.x, actor.z, spec,
        walk.route.length ? undefined : { clearance:PLAYER_AIM_CLEARANCE });
      assert.ok(dist(actor,safe) < 1e-5, 'Crossed rail');
      if (arrived) break;
    }
    assert.ok(dist(actor,stand) < 1e-6);
    assert.ok(Math.cos(actor.yaw-stand.yaw) > .999999);
    longest = Math.max(elapsed,longest);
    cases++;
  }
  const start = {x:-1.6,z:1.55}, goal = {x:1.6,z:1.55}, blocker = {x:0,z:1.55};
  const route = computeTableSafeWalkWaypoints(start, goal, spec, blocker);
  let a = start;
  for (const b of route) {
    for (let t=0;t<=1;t+=.01) {
      assert.ok(dist({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t},blocker) >= MIN_PLAYER_SEPARATION-1e-5);
    }
    a=b;
  }
}
console.log(cases, 'AI walks passed, longest', longest.toFixed(2), 's');
