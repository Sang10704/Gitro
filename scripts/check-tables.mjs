import assert from 'node:assert/strict';
import { Box3, Raycaster, Vector3 } from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (path) => server.ssrLoadModule('/src/' + path + '.ts');
  const { applyTableCloth, buildGitroTable, getClothCardThumbnailDataUrl } = await load('assets/GitroTables');
  const { CLOTHS, CLOTH_IDS } = await load('types/game');
  const { createTableSpec, simulateShotHeadless, stepPhysicsSubstep } = await load('physics/BilliardsPhysics');
  const { railTopY, CORNER_GAP, SIDE_GAP } = await load('physics/TableDimensions');
  const { getTableOuterBounds } = await load('physics/TableCollision');
  const { pickRandomChalkRailSpot } = await load('rules/GameRules');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, `${a} expected ${b}`);
  for (const mode of ['pool8', 'pool9', 'libre', 'carom3c']) {
    const spec = createTableSpec(mode),
      root = buildGitroTable(spec);
    const { halfLength: l, halfWidth: w, bedY: y, cushionHeight: h, isCarom } = spec;
    if(!isCarom){
      near(CORNER_GAP,.072);
      near(SIDE_GAP,.066);
      for(const pocket of spec.pockets)near(pocket.radius,pocket.isCorner ? .072 : .068);
    }
    const bounds = new Box3().setFromObject(root, true);
    const { outerHalfX, outerHalfZ } = getTableOuterBounds(spec);
    near(bounds.min.y, 0);
    for (const sign of [-1, 1]) {
      const v = sign === 1 ? bounds.max : bounds.min;
      near(v.x, sign * outerHalfX);
      near(v.z, sign * outerHalfZ);
    }
    const hit = (name, p, d) =>
      new Raycaster(new Vector3(...p), new Vector3(...d)).intersectObject(root.getObjectByName(name))[0];
    const down = (name, x, z) => hit(name, [x, 1, z], [0, -1, 0])?.point.y;
    near(down('cloth', 0, 0), y);
    for (const k of [-1, 1])
      for (const j of [-1, 1]) {
        const long = (x) => hit('cushions', [j * x, y + h - 0.000001, 0], [0, 0, k])?.distance;
        const short = (z) => hit('cushions', [0, y + h - 0.000001, j * z], [k, 0, 0])?.distance;
        near(long(0.5), w);
        near(short(0.25), l);
        if (isCarom) {
          near(long(0), w);
          near(short(w - 0.001), l);
        } else {
          near(long(SIDE_GAP + 0.001), w);
          near(long(l - CORNER_GAP - 0.001), w);
          near(short(w - CORNER_GAP - 0.001), l);
          assert.ok(!(long(SIDE_GAP - 0.001) < w + 0.0001));
          assert.ok(!(long(l - CORNER_GAP + 0.001) < w + 0.0001));
          assert.ok(!(short(w - CORNER_GAP + 0.001) < l + 0.0001));
        }
      }
    assert.equal(spec.pockets.length, isCarom ? 0 : 6);
    for (const p of spec.pockets) {
      for (const name of ['rails', 'leather', 'cloth', 'cushions'])
        assert.equal(down(name, p.x, p.z), undefined);
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI) / 16;
        const sample = (r) => down('cloth', p.x + r * Math.cos(a), p.z + r * Math.sin(a));
        assert.equal(sample(p.radius - 0.0005), undefined);
        near(sample(p.radius + 0.0005), y);
      }
    }
    let seed = 91;
    for (let i = 0; i < 80; i++) {
      const { x, z } = pickRandomChalkRailSpot(
        mode,
        null,
        () => (seed = (seed * 16807) % 2147483647) / 2147483647,
      );
      near(down('rails', x, z), railTopY(isCarom));
    }
    assert.equal(Boolean(root.getObjectByName('carom-spots')), isCarom);
    assert.equal(CLOTH_IDS.length, 10);
    for (const clothId of CLOTH_IDS) {
      applyTableCloth(root, clothId);
      const logoObj = root.getObjectByName('cloth-logo');
      assert.ok(logoObj, 'cloth-logo decal mesh must exist on table');
      assert.equal(logoObj.visible, CLOTHS[clothId].logoStyle !== 'none');
      const thumb = getClothCardThumbnailDataUrl(clothId);
      assert.ok(thumb.startsWith('data:image/svg+xml;utf8,'), `Invalid SVG thumbnail for cloth ${clothId}`);
    }
    applyTableCloth(root, 'navy');
    if (!isCarom) {
      for (const zOff of [0.0005, 0.002]) {
        const cue = {
          id: 0,
          label: 'Cue',
          kind: 'cue',
          pos: { x: 0.2, y: y + spec.ballRadius, z: -w + spec.ballRadius + zOff },
          vel: { x: 0, y: 0, z: 0 },
          omega: { x: 0, y: 0, z: 0 },
          quat: { x: 0, y: 0, z: 0, w: 1 },
          radius: spec.ballRadius,
          mass: spec.ballMass,
          pocketed: false,
          pocketIndex: -1,
          inAir: false,
          offTable: false,
        };
        const res = simulateShotHeadless([cue], spec, {
          cueBallId: 0,
          aimAngle: 0,
          elevationDeg: 5,
          tipOffsetX: 0,
          tipOffsetY: 0,
          power: 0.45,
          chalked: true,
          autoChalk: true,
        });
        assert.equal(res.outcome.cueScratched, true, `Rail-hugging shot (${zOff}m) must drop cleanly into corner pocket`);
        for (let t = 0; t < 30; t++) stepPhysicsSubstep(res.balls, spec);
        const fallen = res.balls[0];
        const corner = spec.pockets[fallen.pocketIndex];
        assert.ok(
          Math.hypot(fallen.pos.x - corner.x, fallen.pos.z - corner.z) <= corner.radius - spec.ballRadius,
          'Pocketed ball must settle cleanly inside 3D pocket cup radius without clipping cloth rim',
        );
      }
    }
    console.log(mode, root.name, 'OK');
  }
} finally {
  await server.close();
}
