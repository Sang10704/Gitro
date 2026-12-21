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
const { buildBilliardsClipsOnXbot } = await vite.ssrLoadModule('/src/assets/MixamoRetargeter.ts');
await vite.close();

globalThis.window = globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width:1, height:1 });
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
const buffer = path => Uint8Array.from(fs.readFileSync('public/assets/' + path)).buffer;
const { scene, animations } = await new GLTFLoader().parseAsync(buffer('mixamo/xbot_mixamo.glb'), '');
const clips = {
  ...buildBilliardsClipsOnXbot(scene),
  idle: { sourceGroup: scene, clip: animations.find(a => a.name.toLowerCase() === 'idle') },
};
const loader = new AssetLoader();
const vector = () => new THREE.Vector3();

for (const [id, info] of Object.entries(CHAMPIONS)) {
  const path=JSON.parse(fs.readFileSync('public/assets/mixamo-champions/manifest.json')).champions[id].replace('./assets/','');
  const glb=path.endsWith('.glb') ? await new GLTFLoader().parseAsync(buffer(path),'') : null;
  const raw=glb?.scene ?? new FBXLoader().parse(buffer(path), '');
  if(glb) raw.animations=glb.animations;
  const wrapper = loader.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
  wrapper.userData.tposeClip = raw.animations[0];
  const make = () => loader.createChampionRig(id, new Map([[id, wrapper]]), new THREE.Group(),
    { clips, bakedClipCache: new Map(), bakedClipSources: new Map() }, new Set([id]));


  const a=make();
  a.root.rotation.y=2.15;
  a.root.position.set(1,0,-2);
  const frame = (t, opts={})=>poseChampionAvatar(a,{mode:'idle',dt:1/60,time:t,idleClock:t,walkSpeed:0,...opts});
  const local = bone=>a.root.worldToLocal(bone.getWorldPosition(vector()));
  const {lHand,rHand,head}=a.bones;
  let last, maxStep=0, smoke, closest=Infinity;
  for(let i=0;i<=1000;i++){
    const t=i/60;
    frame(t);
    smoke=a.root.getObjectByName('IdleSmoke');
    if(t<10) assert.ok(!smoke?.visible);
    if(t>=10 && t<16.4)assert.ok(smoke.visible);
    const hand=local(lHand);
    if(t>10){
      maxStep=Math.max(maxStep,hand.distanceTo(last));
      if(t>=11.2 && t<12.2){
        const tip=local(smoke.getObjectByName('Cigarette'));
        const h=local(head);
        assert.ok(tip.z<h.z && Math.abs(tip.x-h.x)<.07);
        closest=Math.min(closest,tip.distanceTo(h));
        // Measure at the finger, since glove length differs between models.
        const index=lHand.children.find(c=>/Index1$/i.test(c.name));
        assert.ok(local(index).distanceTo(tip)<.105, id+' detached cigarette');
      }
      if(t>13 && t<14) assert.ok(smoke.children[1].count>10);
      assert.ok(a.cueAnchor.visible && local(rHand).y<local(head).y-.15);
    }
    last=hand;
  }
  assert.ok(maxStep<.065);
  assert.ok(!smoke.visible);
  for(let i=1001;i<1690;i++) frame(i/60);
  assert.ok(smoke.visible);
  const raised=local(lHand);
  frame(28.2,{mode:'walk',walkSpeed:1});
  assert.ok(raised.distanceTo(local(lHand))<.065, id+' wrist snapped on walk');
  assert.ok(!smoke.visible);
  for(let i=0;i<650;i++){
    if(i===350) a.root.position.x+=.1;
    frame(28.3+i/60);
    assert.ok(!smoke.visible);
  }
  // A viewer entering halfway through the exhale sees the same emission
  // count as clients which were present for the full animation.
  const counts=[];
  for (const fps of [20,60,120]) {
    frame(40);
    for (let i=0;i<=fps*4;i++) frame(41+i/fps,{syncedIdleAge:10+i/fps});
    counts.push(smoke.children[1].count);
  }
  frame(50,{syncedIdleAge:14});
  assert.ok(smoke.visible && counts.every(n=>n===smoke.children[1].count && n>20));
  frame(51,{syncedIdleAge:17});
  assert.ok(!smoke.visible);
  frame(52,{syncedIdleAge:30.4});
  assert.ok(smoke.visible);
  // Use the same underlying pose and compare look vectors in rig space.
  const look=(pitch,yaw=0)=>{
    for(let i=0;i<36;i++) frame(60+i/60,{lookPitch:pitch,lookYaw:a.root.rotation.y+yaw,syncedIdleAge:0});
    return head.getWorldDirection(vector()).applyQuaternion(a.root.quaternion.clone().invert());
  };
  const up=look(.45),down=look(-.75),left=look(0,.6),right=look(0,-.6);
  assert.ok(up.y-down.y>.58 && right.x-left.x>.65, id+' incorrect neck rotation');
  assert.ok(Math.abs(look(0).y)<.25, id+' neck accumulated rotation');
  console.log(id, 'OK, max hand step',maxStep.toFixed(3),'head to filter',closest.toFixed(3));
}
