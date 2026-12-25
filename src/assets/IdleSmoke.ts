import {bladeAction,clearCut} from './BladeAction';
import {clearProps,playCueAction,type IdleSound} from './IdleProps';
import {pipePose,retractPipe} from './DongSon';
import * as T from 'three';
import type { ChampionRig } from './AssetLoader';
import { POINTER_RETRACTED_SHIFTS, setPointerExtension } from './PointerCue';
import { restDigits, wardrobeTip, palmOffset, solveTwoBoneXbotArmIK } from './MixamoRetargeter';

const smooth = T.MathUtils.smoothstep;
const V = T.Vector3, Q = T.Quaternion;
const wait = 10, duration = 6.4;
export const CUE_FLEX_DURATION = duration;
// Height and forward distance from the head joint in metres, including masks.
const lips: Record<ChampionRig['info']['id'], [number, number]> = {
  redflame: [-.007, .051], streetman: [-.009, .085],
  stallion: [-.017, .214], nguuma: [-.014, .195], mandan: [-.007, .075], mactuoc: [-.007, .075],
};

// One draw for all the wisps. Each billboard retains its own emission point
// as the hand drops. No texture download, light source or shadow pass.
const plane = new T.PlaneGeometry();
const mist = new T.ShaderMaterial({
  transparent: true, depthWrite: false, toneMapped: false,
  vertexShader: `
    varying vec2 p;
    varying float opacity;
    varying float seed;
    void main() {
      float size = instanceMatrix[0].x;
      opacity = instanceMatrix[1].y;
      seed = instanceMatrix[2].z;
      vec4 view = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.);
      view.xy += position.xy * size;
      p = uv * 2. - 1.;
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: `
    varying vec2 p;
    varying float opacity;
    varying float seed;
    float hash(vec2 x) {
      vec3 a = fract(x.xyx * vec3(.1031,.1030,.0973));
      a += dot(a, a.yzx + 33.33);
      return fract((a.x + a.y) * a.z);
    }
    float noise(vec2 x) {
      vec2 i=floor(x), f=fract(x);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                 mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
    }
    void main() {
      vec2 q=p*2.4+vec2(seed,-seed*.35);
      float n=noise(q)*.62+noise(q*2.2)*.26+noise(q*4.7)*.12;
      float a=(1.-smoothstep(.02,1.,dot(p,p))) * n * opacity;
      gl_FragColor=vec4(.74,.81,.88,a);
      #include <colorspace_fragment>
    }`,
});
const cylinder = new T.CylinderGeometry(1,1,1,12);
const paper = new T.MeshStandardMaterial({color:0xf3eee1,emissive:0x70695e});
const filter = new T.MeshStandardMaterial({color:0xbc8044});
const ash = new T.MeshStandardMaterial({color:0x686059});
const glow = new T.MeshBasicMaterial({color:0xff5d16, toneMapped:false});

function makeEffect(root: T.Group) {
  const group = new T.Group(), stick = new T.Group();
  group.name = 'IdleSmoke';
  stick.name = 'Cigarette';
  const section = (start:number, length:number, radius:number, material:T.Material) => {
    const part = new T.Mesh(cylinder,material);
    part.position.y = start + length/2;
    part.scale.set(radius,length,radius);
    stick.add(part);
    return part;
  };
  section(0,.024,.0046,filter);
  section(.024,.061,.0046,paper);
  const ember = section(.085,.005,.0047,glow);
  section(.09,.005,.0044,ash);
  const cloud = new T.InstancedMesh(plane,mist,80);
  cloud.frustumCulled = false;
  cloud.instanceMatrix.setUsage(T.DynamicDrawUsage);
  group.add(stick,cloud);
  root.add(group);
  return {group,stick,ember,cloud, particles:Array.from({length:80}, () => ({
    origin:new V(), direction:new V(), born:-10, breath:false,
  })), next:0, lastTip:-1, lastBreath:-1};
}

type Effect = ReturnType<typeof makeEffect>;
interface State {
  stillSince:number;
  last:number;
  origin:T.Vector3;
  base:Map<T.Object3D,T.Quaternion>;
  raised:Map<T.Object3D,T.Quaternion>;
  release:number;
  hipShift?:T.Vector3;
  effect?:Effect;
}
const states = new WeakMap<ChampionRig,State>();

// The mixer can skip writing an unchanged track. Restore the pose we read
// before it evaluates the next frame, including on interruption by a shot.
export function restoreSmokePose(rig:ChampionRig) {
  states.get(rig)?.base.forEach((q,b)=>b.quaternion.copy(q));
}

export function resetIdleSmoke(rig:ChampionRig, dispose=false) {
  if (rig.cueId==='pointer' && rig.cueSlot.children[0]) setPointerExtension(rig.cueSlot.children[0],1);
  clearCut(rig,dispose);
  clearProps(rig,dispose);
  const state = states.get(rig);
  if (!state) return;
  restoreSmokePose(rig);
  state.base.clear();
  state.raised.clear();
  state.release=0;
  state.hipShift=undefined;
  state.last = -Infinity;
  if (state.effect) {
    if(rig.cueId==='dongson' && rig.cueSlot.children[0]?.getObjectByName('PipeBowl')) retractPipe(rig.cueSlot.children[0],0);
    state.effect.group.visible = false;
    if (dispose) {
      state.effect.cloud.dispose();
      state.effect.group.removeFromParent();
      states.delete(rig);
    }
  }
}

function plume(fx:Effect, t:number, mouth:T.Vector3, forward:T.Vector3, tip:T.Vector3) {
  const emit = (breath:boolean, born:number) => {
    const particle = fx.particles[fx.next++ % fx.particles.length];
    particle.origin.copy(breath ? mouth : tip);
    particle.direction.copy(forward);
    particle.born = born;
    particle.breath = breath;
  };
  // Fixed emission times keep density independent of FPS. Reconstruct the
  // existing cloud immediately for a spectator joining during the exhale.
  while (fx.lastTip+.075 <= Math.min(t,4.45)) emit(false,fx.lastTip+=.075);
  while (fx.lastBreath+.025 <= Math.min(t,4.04)) emit(true,fx.lastBreath+=.025);
  const m = new T.Matrix4();
  let count = 0;
  fx.particles.forEach(({born,origin,direction,breath},i) => {
    const age=t-born, u=age/(breath ? 2.25 : 1.45);
    if (u<0 || u>=1) return;
    const jet=breath ? .48*(1-Math.exp(-age*2.35)) : 0;
    const wobble=(breath ? .115 : .025)*u;
    const x=origin.x + direction.x*jet - .07*age + wobble*(Math.sin(4*age+i*1.9)+Math.sin(6*age));
    const y=origin.y + direction.y*jet + (breath ? .105*age*age : .21*age) + wobble*Math.cos(i*2.3);
    const z=origin.z + direction.z*jet + wobble*Math.cos(3*age+i);
    const size=breath ? .045+.42*u : .014+.115*u;
    const opacity=(breath ? .205 : .2)*smooth(u,0,.055)*(1-smooth(u,.08,1));
    m.makeScale(size,opacity,i*1.71+age*.55).setPosition(x,y,z);
    fx.cloud.setMatrixAt(count++,m);
  });
  fx.cloud.count=count;
  fx.cloud.instanceMatrix.needsUpdate=true;
}

// Retract while upright, turn the wrist, then make three short strokes.
// Work in rig space so the gesture follows the avatar at any world heading.
function scratchBelly(rig: ChampionRig, t: number, save: (bone:T.Object3D)=>T.Quaternion) {
  const { root, bones, cueAnchor } = rig;
  const { rShoulder: shoulder, rElbow: elbow, rHand: hand, spine1, head } = bones;
  const cue = rig.cueSlot.children[0];
  if (!cue || !shoulder || !elbow || !hand || !spine1) return;
  const fold = smooth(t,0,.88)*(1-smooth(t,5.34,6.38));
  const lift = smooth(t,.88,1.92)*(1-smooth(t,4.48,5.34));
  const phase = Math.min(1,Math.max(0,(t-1.92)/2.56));
  const wave = Math.sin(phase*6*Math.PI)*smooth(phase,0,.08)*(1-smooth(phase,.92,1));
  setPointerExtension(cue,1-fold);
  if (head) {
    save(head);
    head.rotateX(lift*(.19+.028*wave));
  }
  root.updateMatrixWorld(true);
  const rootQ = root.getWorldQuaternion(new Q());
  const local = (b:T.Object3D)=>root.worldToLocal(b.getWorldPosition(new V()));
  const depth = { redflame: .152, streetman: .152, stallion: .24, nguuma: .22, mandan: .152, mactuoc: .152 }[rig.info.id];
  const target = local(spine1).add(new V(.025+.057*wave,-.045+.036*wave,-depth));
  const axis = new V(.85,.12-.28*wave,-.53).normalize();
  const grip = 1.313;
  const wristX = axis.clone().negate();
  const wristY = new V(0,1,0).cross(axis).normalize();
  const wristQ = new Q().setFromRotationMatrix(new T.Matrix4().makeBasis(
    wristX,wristY,wristX.clone().cross(wristY)));
  const wrist = target.addScaledVector(axis,grip-POINTER_RETRACTED_SHIFTS[4])
    .sub(palmOffset(hand,false).applyQuaternion(wristQ));
  const a=save(shoulder), b=save(elbow), c=save(hand);
  solveTwoBoneXbotArmIK(shoulder,elbow,hand,root.localToWorld(wrist),
    new V(.84,-1,.16).applyQuaternion(rootQ));
  hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rootQ).multiply(wristQ);
  shoulder.quaternion.slerp(a,1-lift);
  elbow.quaternion.slerp(b,1-lift);
  hand.quaternion.slerp(c,1-lift);
  shoulder.updateWorldMatrix(true,true);
  const palm = local(hand).add(palmOffset(hand,false)
    .applyQuaternion(rootQ.invert().multiply(hand.getWorldQuaternion(new Q()))));
  const z = new V(0,0,1);
  const carry = wardrobeTip.clone().negate();
  cueAnchor.quaternion.setFromUnitVectors(z,carry)
    .premultiply(new Q().identity().slerp(new Q().setFromUnitVectors(carry,axis),lift));
  cueAnchor.position.copy(palm).addScaledVector(z.applyQuaternion(cueAnchor.quaternion),-grip);
  rig.extension.visible=false;
  return true;
}

export function updateIdleSmoke(
  rig:ChampionRig,
  now?:number,
  releaseDt?:number,
  syncedAge?:number,
  wardrobe=false,
  sound?:IdleSound,
  forcedTime?:number,
  seated=false
) {
  const {head,lShoulder:upper,lElbow:elbow,lHand:hand} = rig.bones;
  const {root} = rig;
  const pointer=!seated && rig.cueId==='pointer' && rig.cueSlot.children[0];
  const pipe=!seated && rig.cueId==='dongson' && rig.cueSlot.children[0]?.getObjectByName('PipeBowl') && rig.bones.rHand;
  if(pipe && states.get(rig)?.effect?.group.visible) retractPipe(rig.cueSlot.children[0],0);
  clearCut(rig);
  let state=states.get(rig);
  const hasForced = forcedTime !== undefined && Number.isFinite(forcedTime) && forcedTime >= 0;
  if ((now === undefined && !hasForced) || !head || !upper || !elbow || !hand) {
    if (pointer) setPointerExtension(pointer,1);
    if (state) {
      clearProps(rig);
      state.last=-Infinity;
      if (state.effect) state.effect.group.visible=false;
      // Release the raised wrist into locomotion. Aim and emotes take over
      // immediately, with their own pose blending and hand constraints.
      state.release = releaseDt === undefined ? 0 : Math.max(0,state.release-releaseDt/.24);
      if (state.release>0) {
        if(state.hipShift)rig.modelHolder.position.lerp(state.hipShift,smooth(state.release,0,1));
        for (const [bone,raised] of state.raised) {
          state.base.get(bone)!.copy(bone.quaternion);
          bone.quaternion.slerp(raised,smooth(state.release,0,1));
        }
      } else {
        state.base.clear();
        state.raised.clear();
      }
    }
    return;
  }
  const effNow = now ?? performance.now() / 1000;
  if (!state) {
    state={stillSince:effNow,last:effNow,origin:root.position.clone(),base:new Map(),raised:new Map(),release:0};
    states.set(rig,state);
  }
  if (!hasForced && (effNow-state.last>1.5 || effNow<state.last || root.position.distanceToSquared(state.origin)>.015**2)) {
    state.origin.copy(root.position);
    state.stillSince=effNow;
  }
  state.last=effNow;
  const age = syncedAge ?? effNow-state.stillSince;
  const t = hasForced ? forcedTime! : (age<wait ? -1 : (age-wait)%wait);
  if (t<0 || t>=duration) {
    if (pointer) setPointerExtension(pointer,1);
    clearProps(rig);
    state.base.clear();
    state.release=0;
    state.raised.clear();
    if (state.effect) state.effect.group.visible=false;
    return;
  }
  const save = (b:T.Object3D) => {
    const q=state.base.get(b) ?? new Q();
    state.base.set(b,q.copy(b.quaternion));
    return q;
  };
  const rememberPose=()=>{
    state.release=1;
    for(const bone of state.base.keys()){
      const q=state.raised.get(bone) ?? new Q();
      state.raised.set(bone,q.copy(bone.quaternion));
    }
  };
  if (pointer) {
    clearProps(rig);
    if(state.effect)state.effect.group.visible=false;
    if (scratchBelly(rig,t,save)) {
      rememberPose();
      return true;
    }
    return;
  }
  const blade=rig.cueId==='katana'||rig.cueId==='phonglon';
  if (!seated && (blade||rig.cueId==='angler'||rig.cueId==='recon') && rig.bones.rHand) {
    if(state.effect) state.effect.group.visible=false;
    if(blade)bladeAction(rig,t,save,wardrobe);
    else playCueAction(rig,t,save,sound);
    (state.hipShift ??=new V()).copy(rig.modelHolder.position);
    rememberPose();
    return true;
  }
  clearProps(rig);
  const fx=state.effect ??= makeEffect(root);
  if (!fx.group.visible || fx.lastTip>t || fx.lastTip<0) {
    fx.lastTip=.25-.075;
    fx.lastBreath=2.8-.025;
    fx.next=0;
    fx.particles.forEach(p=>p.born=-10);
  }
  fx.group.visible=true;
  const lift=smooth(t,0,1.14)*(1-smooth(t,2.27,3.95));
  const draw=smooth(t,1.08,1.54)*(1-smooth(t,2.02,2.43));
  const blow=smooth(t,2.36,2.97)*(1-smooth(t,4.02,4.94));
  save(head);
  head.rotateX(.105*lift-.12*blow);
  head.rotateY(.095*lift+.32*blow);
  root.updateMatrixWorld(true);
  const rootQ=root.getWorldQuaternion(new Q());
  const headQ=rootQ.clone().invert().multiply(head.getWorldQuaternion(new Q()));
  const [height,depth]=lips[rig.info.id];
  const mouth=root.worldToLocal(head.getWorldPosition(new V()))
    .add(new V(.004,height,depth).applyQuaternion(headQ));
  const forward=new V(0,0,1).applyQuaternion(headQ);
  fx.stick.visible=!pipe;
  if(pipe) {
    if(t<4.6){
      const tip=pipePose(rig,t,mouth,rootQ,save,wardrobe);
      fx.lastTip=Math.max(fx.lastTip,1.33);
      plume(fx,t,mouth,forward,tip);
      rememberPose();
      return true;
    }
    for(const bone of state.base.keys())if(bone!==head){state.base.delete(bone);state.raised.delete(bone);}
    plume(fx,t,mouth,forward,mouth);
    rememberPose();
    return;
  }
  const axis=new V(-.39,-.27+.10*draw,-1).normalize();
  const wristQ=new Q().setFromAxisAngle(new V(0,0,1),-.85);
  const index=hand.children.find(c=>/Index1$/i.test(c.name));
  const middle=hand.children.find(c=>/Middle1$/i.test(c.name));
  // Pinch the paper between the proximal phalanges, not an estimated
  // distance above the wrist. Pose the fingers before solving the wrist.
  restDigits(hand,save,lift,true);
  const section = (digit:T.Object3D) => {
    const next = digit.children[0];
    const p = digit.getWorldPosition(new V());
    return next ? p.lerp(next.getWorldPosition(new V()),.76) : p;
  };
  const between = () => section(index!).lerp(section(middle!),.5);
  const grip=index && middle ? between().sub(hand.getWorldPosition(new V()))
    .applyQuaternion(hand.getWorldQuaternion(new Q()).invert()) : new V(0,.13,0);
  const target=mouth.clone().addScaledVector(axis,.035).sub(grip.clone().applyQuaternion(wristQ));
  const a=save(upper), b=save(elbow), c=save(hand);
  solveTwoBoneXbotArmIK(upper,elbow,hand,root.localToWorld(target),new V(-.6,-1,-.55).applyQuaternion(rootQ));
  hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rootQ).multiply(wristQ);
  for (const [bone,base] of [[upper,a],[elbow,b],[hand,c]] as const)
    bone.quaternion.slerp(base,1-lift);
  upper.updateMatrixWorld(true);
  rememberPose();
  const liveQ=rootQ.clone().invert().multiply(hand.getWorldQuaternion(new Q()));
  const pinch=index && middle ? root.worldToLocal(between()) :
    root.worldToLocal(hand.getWorldPosition(new V())).add(grip.applyQuaternion(liveQ));
  axis.applyQuaternion(wristQ.invert()).applyQuaternion(liveQ);
  const scale=smooth(t,.02,.3)*(1-smooth(t,3.87,4.45));
  fx.stick.position.copy(pinch).addScaledVector(axis,-.035*scale);
  fx.stick.quaternion.setFromUnitVectors(new V(0,1,0),axis);
  fx.stick.scale.setScalar(scale);
  fx.ember.scale.set(.0047+.001*draw,.005+.006*draw,.0047+.001*draw);
  plume(fx,t,mouth,forward,fx.stick.position.clone().addScaledVector(axis,.093));
}
