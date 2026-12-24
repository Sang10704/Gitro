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
const { CHAMPIONS, EMOTES } = await vite.ssrLoadModule('/src/types/game.ts');
const { buildBilliardsClipsOnXbot, palmOffset } = await vite.ssrLoadModule('/src/assets/MixamoRetargeter.ts');
await vite.close();

globalThis.window = globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({width:1,height:1});
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
const buffer = path => Uint8Array.from(fs.readFileSync('public/assets/' + path)).buffer;
const { scene, animations } = await new GLTFLoader().parseAsync(buffer('mixamo/xbot_mixamo.glb'), '');
const clips = {
  ...buildBilliardsClipsOnXbot(scene),
  idle: { sourceGroup: scene, clip: animations.find(a => a.name.toLowerCase() === 'idle') },
};
const loader = new AssetLoader();
const vector = () => new THREE.Vector3();

for (const {id, cueAction} of EMOTES) {
  if (cueAction) continue;
  const sourceGroup = new FBXLoader().parse(buffer('mixamo-anims/' + id + '.fbx'), '');
  clips[id] = { sourceGroup, clip: sourceGroup.animations[0] };
}
for (const [id, info] of Object.entries(CHAMPIONS)) {
  const path = info.modelPath.replace('./assets/', '').split('?')[0];
  const glb = path.endsWith('.glb') ? await new GLTFLoader().parseAsync(buffer(path), '') : null;
  const raw = glb?.scene ?? new FBXLoader().parse(buffer(path), '');
  if (glb) raw.animations = glb.animations;
  const wrapper = loader.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
  wrapper.userData.tposeClip = raw.animations[0];
  const make = () => loader.createChampionRig(id, new Map([[id, wrapper]]), new THREE.Group(),
    { clips, bakedClipCache: new Map(), bakedClipSources: new Map() }, new Set([id]));
  const a = make(), b = make();
  b.root.position.set(1.8, 0, -1.2);
  b.root.rotation.y = Math.PI * .91;
  const pose = (rig, emote = null) => poseChampionAvatar(rig,
    { mode: 'idle', walkSpeed: 0, dt: 1/60, time: 0, emote, showCue:true });
  const anim = a.nativeMixamoAnim;
  anim.mixamoData.pendingEmotes = new Set(['laugh']);
  pose(a, {id:'laugh', time:0, progress:0});
  assert.equal(anim.currentAction, 'idle');
  assert.equal(anim.actions.laugh, undefined);
  anim.mixamoData.pendingEmotes.clear();
  for (let i=0; i<30; i++) pose(b);
  for (const {id: key, cueAction} of EMOTES) {
    if (cueAction) continue;
    let motion = 0;
    for (let i=0; i<90; i++) {
      const emote = { id:key, time:i/60, progress:i/90 };
      const last = a.bones.rHand.getWorldPosition(vector());
      pose(a, emote);
      pose(b, emote);
      assert.equal(a.nativeMixamoAnim.currentAction, key);
      assert.equal(a.cueAnchor.visible, false);
      const hand = a.bones.rHand.getWorldPosition(vector());
      motion += hand.distanceTo(last);
      if (i >= 16) {
        for (const bone of ['lHand','rHand','head','pelvis']) {
          const local = rig => rig.root.worldToLocal(rig.bones[bone].getWorldPosition(vector()));
          const diff = local(a).distanceTo(local(b));
          assert.ok(diff < .001, id+' '+key+' '+bone+' differs by '+diff+' m after turning');
        }
      }
    }
    assert.ok(motion > .02, key+' is frozen');
    for (let i=0; i<18; i++) { pose(a); pose(b); }
    assert.ok(a.cueAnchor.visible && b.cueAnchor.visible);
  }
  for (const {id:key, cueAction} of EMOTES) {
    if (cueAction) continue;
    for (let i=0; i<5; i++) {
      const before = a.bones.rHand.getWorldPosition(vector());
      pose(a, {id:key, time:i/60, progress:i/90});
      const delta = before.distanceTo(a.bones.rHand.getWorldPosition(vector()));
      assert.ok(delta < .35, key+' hand snapped '+delta+' m in one frame');
    }
  }
  for (let i=0; i<20; i++) pose(a);
  assert.equal(anim.currentAction, 'idle');
  assert.ok(anim.actions.idle.getEffectiveWeight() > .999);
  console.log(id, 'all six emotes passed');
}
