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
const { AssetLoader, poseChampionAvatar, setChampionRigCue } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
const { CHAMPIONS } = await vite.ssrLoadModule('/src/types/game.ts');
const { buildBilliardsClipsOnXbot,palmOffset } = await vite.ssrLoadModule('/src/assets/MixamoRetargeter.ts');
const { buildDongSon } = await vite.ssrLoadModule('/src/assets/DongSon.ts');
const { buildAnglerCue, prepareRodBend } = await vite.ssrLoadModule('/src/assets/AnglerCue.ts');
const { buildPointerCue } = await vite.ssrLoadModule('/src/assets/PointerCue.ts');
await vite.close();
const templates={classic:new THREE.Group(),katana:new THREE.Group(),phonglon:new THREE.Group(),angler:buildAnglerCue(new THREE.Texture()),recon:new THREE.Group()};
prepareRodBend(templates.angler);
templates.pointer=buildPointerCue();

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
  const path=JSON.parse(fs.readFileSync('public/assets/mixamo-champions/manifest.json')).champions[id].replace('./assets/','').split('?')[0];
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
  for(let i=1001;i<1300;i++) frame(i/60);
  assert.ok(smoke.visible);
  const raised=local(lHand);
  frame(21.7,{mode:'walk',walkSpeed:1});
  assert.ok(raised.distanceTo(local(lHand))<.065, id+' wrist snapped on walk');
  assert.ok(!smoke.visible);
  for(let i=0;i<650;i++){
    if(i===350) a.root.position.x+=.1;
    frame(21.8+i/60);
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
  const pipe=buildDongSon();
  a.cueSlot.clear();
  a.cueSlot.add(pipe);
  a.cueId='dongson';
  frame(80,{syncedIdleAge:11.8});
  assert.equal(smoke.getObjectByName('Cigarette').visible,false);
  assert.ok(pipe.getObjectByName('PipeBowl').visible && !pipe.getObjectByName('Telescopic0').visible);
  a.root.updateMatrixWorld(true);
  const lip=a.root.worldToLocal(pipe.localToWorld(vector().set(0,0,.99)));
  assert.ok(lip.distanceTo(local(head))<.27,id+' pipe too far from mouth');
  frame(81,{mode:'walk',walkSpeed:1});
  assert.ok(pipe.getObjectByName('Telescopic0').visible && !pipe.getObjectByName('PipeBowl').visible);
  for(let i=0;i<50;i++)frame(82+i/60,{mode:'sit'});
  assert.equal(a.cueAnchor.visible,false);
  if(id==='gentleman'||id==='banhkha') {
    const hip=local(a.bones.pelvis ?? a.bones.root).y;
    assert.ok(Math.abs(hip-.54)<.015,'Seated pelvis '+hip);
  }
  {
    setChampionRigCue(a,'pointer',templates);
    const tip=a.cueSlot.getObjectByName('PointerHand');
    const grip=a.cueSlot.children[0];
    const samples=[];
    for(let k=0;k<=192;k++){
      const time=k/30;
      frame(80+time,{syncedIdleAge:10+time});
      assert.ok(!smoke.visible);
      if(time>1.92&&time<4.48){
        assert.ok(Math.abs(tip.position.z-1.0755)<1e-5,id+' folded');
        const belly=local(a.bones.spine1);
        const offset=local(tip).sub(belly);
        samples.push(offset.x);
        const palm=rHand.getWorldPosition(vector()).add(palmOffset(rHand,false).applyQuaternion(rHand.getWorldQuaternion(new THREE.Quaternion())));
        assert.ok(grip.localToWorld(vector().setZ(1.313)).distanceTo(palm)<.001,id+' pointer grip');
      }
    }
    assert.equal(tip.position.z,0);
    assert.equal(samples.filter((x,i)=>i>0&&x>.025&&samples[i-1]<=.025).length,2,id+' three cycles');
    frame(87,{emote:{id:'cue_flex',time:2.6,progress:.4}});
    assert.ok(tip.position.z>1);
    frame(87.1,{mode:'walk',walkSpeed:1});
    assert.equal(tip.position.z,0);
  }
  for(const cue of ['angler','recon']){
    setChampionRigCue(a,cue,templates);
    const sound=[];
    const tick=age=>frame(90+age,{syncedIdleAge:age,onIdleSound:kind=>sound.push(kind)});
    const prop=()=>a.root.getObjectByName(cue==='angler'?'AnglerAction':'ReconAction');
    tick(9.99);
    const feet=[a.bones.lFoot,a.bones.rFoot].map(b=>local(b));
    const startHead=local(head);
    assert.ok(!prop()?.visible);
    for(let k=0;k<200;k++){
      tick(10+k/30);
      assert.ok(!smoke.visible);
      if(k===41||k===124) {
        assert.ok(prop()?.visible && a.cueAnchor.visible);
        const dir=a.cueAnchor.getWorldDirection(vector());
        if(cue==='recon')assert.ok(dir.y<-.7,id+' muzzle direction '+dir.y);
        if(cue==='angler'&&k===124){
          assert.ok(prop().getObjectByName('Carp').parent.visible);
          assert.ok(local(head).z>startHead.z+.09, id+' should lean back');
          for(const [i,b] of [a.bones.lFoot,a.bones.rFoot].entries())
            assert.ok(local(b).distanceTo(feet[i])<.05,id+' foot drift');
        }
      }
    }
    assert.equal(sound.length,cue==='angler'?1:5);
    assert.ok(!prop().visible);
    tick(21.4);
    assert.ok(prop().visible);
    const shaft=a.cueSlot.getObjectByName('Blank and spinning reel');
    if(shaft)assert.ok(shaft.morphTargetInfluences[0]>.4);
    frame(112,{mode:'walk',walkSpeed:1});
    assert.ok(!prop().visible);
    if(shaft)assert.equal(shaft.morphTargetInfluences[0],0);
  }
  for(const cue of ['katana','phonglon']){
    setChampionRigCue(a,cue,templates);
    const sample=t=>{
      frame(130+t,{syncedIdleAge:10+t});
      a.root.updateMatrixWorld(true);
      assert.ok(!smoke.visible && a.cueAnchor.visible);
      return a.cueAnchor.position.clone();
    };
    let previous=sample(0);
    let peak=0;
    const rate=cue==='katana'?180:60;
    for(let k=1;k<=6.4*rate;k++){
      const tip=sample(k/rate);
      peak=Math.max(peak,tip.distanceTo(previous));previous=tip;
    }
    assert.ok(peak<.29,id+' '+cue+' discontinuity '+peak);
    if(cue==='katana'){
      const points=[.60,.76,.96,1.14,1.29].map(sample);
      for(const t of [.68,.88,1.22]){
        sample(t);
        assert.ok(a.root.getObjectByName('KatanaSweep')?.visible);
      }
      frame(132,{mode:'walk',walkSpeed:1});
      assert.equal(a.root.getObjectByName('KatanaSweep').visible,false);
      assert.ok(points[0].x-points[1].x>1.1 && points[2].x-points[1].x>1.1 && points[3].y-points[4].y>1.2,id+' slash arcs');
    }else{
      for(const t of [1.02,1.96,3.24]){
        const rest=sample(t),extended=sample(t+.25),recovery=sample(t+.72);
        assert.ok(extended.z<Math.min(rest.z,recovery.z)-.18,id+' thrust '+[rest.z,extended.z,recovery.z]);
      }
    }
    const timed=sample(1.4);
    frame(140,{syncedIdleAge:0,emote:{id:'cue_flex',time:1.4}});
    assert.ok(timed.distanceTo(a.cueAnchor.position)<.08,id+' manual action');
    frame(141,{showCue:false,syncedIdleAge:11.4});
    assert.ok(!a.cueAnchor.visible && !smoke.visible);
  }
  // Inspect both ends in rig space so tests also cover rotated players.
  for(const cue of ['classic','katana']){
    setChampionRigCue(a,cue,templates);
    let lastTip,lastButt,minFloor=99,maxStep=0,minClear=99;
    const palm=hand=>a.root.worldToLocal(hand.getWorldPosition(vector()).add(palmOffset(hand,false).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))));
    for(let k=0;k<=300;k++){
      const age=k/30;
      frame(150+age,{matchCarry:true,syncedIdleAge:age});
      const tip=a.cueAnchor.position.clone();
      const butt=vector().set(0,0,1.47).applyQuaternion(a.cueAnchor.quaternion).add(tip);
      const line=new THREE.Line3(tip,butt);
      const gap=p=>line.closestPointToPoint(p,true,vector()).distanceTo(p);
      minFloor=Math.min(minFloor,tip.y,butt.y);
      minClear=Math.min(minClear,...[a.bones.spine2,head,a.bones.rHip,a.bones.rKnee].filter(Boolean).map(b=>gap(local(b))));
      assert.ok(gap(palm(rHand))<.002,id+' rear grip');
      if(lastTip)maxStep=Math.max(maxStep,lastTip.distanceTo(tip),lastButt.distanceTo(butt));
      lastTip=tip;lastButt=butt;
      if(k<=77)assert.ok(Math.min(tip.y,butt.y)>.15,id+' upright rest');
      if(k>=113&&k<=165)assert.ok(Math.min(tip.y,butt.y)<.025,id+' floor pose');
      if(k>=230&&k<=262)assert.ok(gap(palm(lHand))<.005,id+' '+cue+' support '+gap(palm(lHand)));
    }
    assert.ok(minFloor>=0,id+' below floor');
    assert.ok(maxStep<.15,id+' jump between holds '+maxStep);
    assert.ok(minClear>.19,id+' shaft too close '+minClear);
  }
  console.log(id, 'OK, max hand step',maxStep.toFixed(3),'head to filter',closest.toFixed(3));
}
