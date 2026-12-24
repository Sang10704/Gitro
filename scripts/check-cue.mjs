import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'vite';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Exercise the production retargeter on the shipped skeletons, without WebGL.
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { AssetLoader, poseChampionAvatar } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
const { CHAMPIONS } = await vite.ssrLoadModule('/src/types/game.ts');
const { buildBilliardsClipsOnXbot, palmOffset } = await vite.ssrLoadModule('/src/assets/MixamoRetargeter.ts');
const { canShowOnlineAim, captureStroke, sampleStroke, cueLine, cueTravel } = await vite.ssrLoadModule('/src/scene/CueStroke.ts');
await vite.close();

// A late aim snapshot must not reattach the cue during recovery or simulation.
const match = { phase: 'aiming', activePlayerIndex: 1 };
assert.equal(canShowOnlineAim(match, 1, true), false);
match.phase = 'simulating';
assert.equal(canShowOnlineAim(match, 1, false), false);
match.phase = 'aiming';
assert.equal(canShowOnlineAim(match, 0, false), false);
assert.equal(canShowOnlineAim(match, 1, false), true);

globalThis.window = globalThis.self = globalThis;
globalThis.URL.createObjectURL = () => 'blob:stub';
globalThis.URL.revokeObjectURL = () => {};
class StubImage {
  set src(_v) { setTimeout(() => this.onload && this.onload(), 0); }
  addEventListener(ev, fn) { if (ev === 'load') this.onload = fn; }
  removeEventListener() {}
}
globalThis.Image = StubImage;
globalThis.HTMLImageElement = StubImage;
globalThis.document ??= {
  createElementNS: (_ns, tag) => tag === 'img' ? new StubImage() : ({ style: {}, addEventListener() {}, removeEventListener() {} }),
  createElement: (tag) => tag === 'img' ? new StubImage() : ({ style: {}, addEventListener() {}, removeEventListener() {} }),
};
delete globalThis.createImageBitmap;
THREE.TextureLoader.prototype.load = (_url, onLoad) => {
  const t = new THREE.Texture();
  onLoad?.(t);
  return t;
};
const buffer = path => Uint8Array.from(fs.readFileSync('public/assets/' + path)).buffer;
const { scene, animations } = await new GLTFLoader().parseAsync(buffer('mixamo/xbot_mixamo.glb'), '');
const clips = {
  ...buildBilliardsClipsOnXbot(scene),
  idle: { sourceGroup: scene, clip: animations.find(a => a.name.toLowerCase() === 'idle') },
};
const loader = new AssetLoader();
const vector = () => new THREE.Vector3();

for (const power of [0.05, 0.5, 1]) {
  const travel = t => {
    const { pullback, thrust } = sampleStroke(t, power);
    return cueTravel(pullback, thrust);
  };
  let lo = 0, hi = 1;
  for (let i = 0; i < 45; i++) {
    const t = (lo + hi) / 2;
    if (sampleStroke(t, power).hit) hi = t;
    else lo = t;
  }
  assert.ok(Math.abs(travel(hi)) < 1e-9);
  assert.ok(travel(hi - 0.001) > 0 && travel(hi + 0.001) < 0);
  assert.ok(Math.abs(travel(hi - 1e-5) + travel(hi + 1e-5)) < 1e-7);
  assert.equal(travel(1), travel(0));
}

const manifest = JSON.parse(fs.readFileSync('public/assets/mixamo-champions/manifest.json', 'utf8'));
for (const [id, info] of Object.entries(CHAMPIONS)) {
  const relUrl = (manifest.champions[id] || info.modelPath).replace(/^\.\/assets\//, '').split('?')[0];
  let raw;
  if (relUrl.toLowerCase().endsWith('.glb')) {
    const gltf = await new GLTFLoader().parseAsync(buffer(relUrl), '');
    raw = gltf.scene;
    raw.animations = gltf.animations;
  } else {
    raw = new FBXLoader().parse(buffer(relUrl), '');
  }
  const wrapper = loader.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
  wrapper.userData.tposeClip = raw.animations[0];
  const rig = loader.createChampionRig(id, new Map([[id, wrapper]]), new THREE.Group(),
    { clips, bakedClipCache: new Map(), bakedClipSources: new Map() }, new Set([id]));
  poseChampionAvatar(rig, { mode: 'idle', time: 0, dt: 1 / 60, walkSpeed: 0 });
  assert.ok(rig.cueAnchor.getWorldDirection(vector()).y < -0.9);
  const { lHand, rHand } = rig.bones;
  const palm = hand => hand.getWorldPosition(vector()).add(
    palmOffset(hand, hand === lHand).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))
  );
  for (let i = 0; i < 36; i++) {
    rig.root.rotation.y = i * Math.PI / 18;
    poseChampionAvatar(rig, { mode: 'idle', time: i / 30, dt: 1 / 30, walkSpeed: 0, wardrobe: true });
    const axis = rig.cueAnchor.getWorldDirection(vector());
    const tip = rig.cueAnchor.getWorldPosition(vector());
    assert.ok(tip.clone().addScaledVector(axis, .9).distanceTo(palm(rHand)) < .001, id + ' wardrobe grip');
    assert.ok(tip.y < 1.919 && tip.y + axis.y * 1.47 > 0, id + ' wardrobe framing');
    const across = vector().set(1, 0, 0).applyQuaternion(rHand.getWorldQuaternion(new THREE.Quaternion()));
    assert.ok(across.dot(axis) < -.999, id + ' wardrobe wrist');
  }
  for (const distance of [0.92, 1.09, 1.36, 1.7, 2.2]) {
    rig.root.rotation.y = distance * 3;
    rig.root.position.set(0.4, 0, -0.7);
    const ball = { pos: rig.root.localToWorld(vector().set(0.22, 0.8286, -distance)), radius: 0.0286 };
    const shot = { aimAngle: -Math.PI / 2 - rig.root.rotation.y, elevationDeg: 5, tipOffsetX: 0, tipOffsetY: 0 };
    const frozen = captureStroke(ball, shot);
    const start = ball.pos.clone();
    let bridge, grip;
    for (let frame = -20; frame <= 50; frame++) {
      const time = frame / 60;
      const { pullback, thrust, hit } = sampleStroke(time, 1);
      if (hit) {
        ball.pos.x += 0.12;
        shot.aimAngle += 0.05;
      }
      const line = cueLine(frozen.anchor, frozen.params, cueTravel(pullback, thrust));
      assert.ok(line.ballCenter.distanceTo(start) < 1e-6);
      poseChampionAvatar(rig, {
        mode: 'aim', time, dt: 1 / 60, walkSpeed: 0, pullback, strikeThrust: thrust, worldCue: line,
      });
      if (frame < 0) continue;
      const tip = rig.cueAnchor.getWorldPosition(vector());
      const axis = rig.cueAnchor.getWorldDirection(vector());
      assert.ok(tip.distanceTo(line.tipWorld) < 1e-5 && axis.distanceTo(line.buttDirWorld) < 1e-5);
      bridge ??= palm(lHand);
      grip ??= palm(rHand).sub(tip).dot(axis);
      const ray = new THREE.Ray(tip, axis);
      assert.ok(ray.distanceToPoint(bridge) < 0.001 && bridge.distanceTo(palm(lHand)) < 0.001);
      assert.ok(grip < 1.47 + (rig.extension.visible ? rig.extension.scale.y : 0));
      assert.ok(ray.at(grip, vector()).distanceTo(palm(rHand)) < 0.001, id + ' at ' + distance);
    }
    for (let i = 0; i < 20; i++) {
      poseChampionAvatar(rig, { mode: 'idle', time: i / 60, dt: 1 / 60, walkSpeed: 0 });
      const ray = new THREE.Ray(rig.cueAnchor.getWorldPosition(vector()), rig.cueAnchor.getWorldDirection(vector()));
      assert.ok(ray.distanceToPoint(palm(rHand)) < 0.001);
    }
  }
  console.log(id, 'OK');
}
