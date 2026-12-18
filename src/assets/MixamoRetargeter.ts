import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { EmoteId } from '../types/game';

export interface ActiveEmotePose {
  id: EmoteId;
  progress: number; // 0..1
  time: number;
}

export interface MixamoManifest {
  champions: Record<string, string>;
  anims: Record<string, string>;
}

export type SharedAnimKey = 'idle' | 'walk' | 'aim' | 'shoot' | EmoteId;

export interface LoadedSourceClip {
  sourceGroup: THREE.Group;
  clip: THREE.AnimationClip;
}

export interface MixamoAssetData {
  manifest: MixamoManifest;
  xbotScene: THREE.Group;
  clips: {
    idle: LoadedSourceClip;
    walk: LoadedSourceClip;
    run: LoadedSourceClip;
    agree?: LoadedSourceClip;
    headShake?: LoadedSourceClip;
    sadPose?: LoadedSourceClip;
    aim: LoadedSourceClip;
    shoot: LoadedSourceClip;
    laugh?: LoadedSourceClip;
    clap?: LoadedSourceClip;
    jump?: LoadedSourceClip;
    wave?: LoadedSourceClip;
    flex?: LoadedSourceClip;
    shrug?: LoadedSourceClip;
  };
  /** Cached per championId so p1/p2/preview reuse already-baked clips at zero extra CPU cost */
  bakedClipCache: Map<string, Partial<Record<SharedAnimKey, THREE.AnimationClip>>>;
  hasCustomAimClip: boolean;
}

export interface HumanoidBones {
  root?: THREE.Object3D;
  pelvis?: THREE.Object3D;
  spine1?: THREE.Object3D;
  spine2?: THREE.Object3D;
  spine3?: THREE.Object3D;
  neck?: THREE.Object3D;
  head?: THREE.Object3D;
  lClavicle?: THREE.Object3D;
  lShoulder?: THREE.Object3D;
  lElbow?: THREE.Object3D;
  lHand?: THREE.Object3D;
  lIndex?: THREE.Object3D;
  lPinky?: THREE.Object3D;
  rClavicle?: THREE.Object3D;
  rShoulder?: THREE.Object3D;
  rElbow?: THREE.Object3D;
  rHand?: THREE.Object3D;
  rIndex?: THREE.Object3D;
  rPinky?: THREE.Object3D;
  lHip?: THREE.Object3D;
  lKnee?: THREE.Object3D;
  lFoot?: THREE.Object3D;
  lToe?: THREE.Object3D;
  rHip?: THREE.Object3D;
  rKnee?: THREE.Object3D;
  rFoot?: THREE.Object3D;
  rToe?: THREE.Object3D;
}

export interface BoneRestFrame {
  restQ: THREE.Quaternion;
  restPInParent: THREE.Vector3;
  restSInParent: THREE.Vector3;
}

export interface ArmMetrics {
  lUpperLen: number;
  lForeLen: number;
  rUpperLen: number;
  rForeLen: number;
}

export interface AimCuePlacement {
  tipPosRig: THREE.Vector3;
  buttDirRig: THREE.Vector3;
}

export interface NativeMixamoAnimator {
  mixer: THREE.AnimationMixer;
  actions: {
    idle: THREE.AnimationAction;
    walk: THREE.AnimationAction;
    aim: THREE.AnimationAction;
    shoot?: THREE.AnimationAction;
    laugh?: THREE.AnimationAction;
    clap?: THREE.AnimationAction;
    jump?: THREE.AnimationAction;
    wave?: THREE.AnimationAction;
    flex?: THREE.AnimationAction;
    shrug?: THREE.AnimationAction;
  };
  currentAction: SharedAnimKey;
  hasCustomAimClip: boolean;
  aimDuration: number;
}

const CANONICAL_BONE_ALIASES: Record<string, string> = {
  ccbasehip: 'hips',
  hip: 'hips',
  pelvis: 'hips',
  ccbasewaist: 'spine',
  waist: 'spine',
  ccbasespine01: 'spine1',
  spine01: 'spine1',
  ccbasespine02: 'spine2',
  spine02: 'spine2',
  ccbasenecktwist01: 'neck',
  ccbasehead: 'head',
  ccbaselclavicle: 'leftshoulder',
  lclavicle: 'leftshoulder',
  ccbaselupperarm: 'leftarm',
  lupperarm: 'leftarm',
  ccbaselforearm: 'leftforearm',
  lforearm: 'leftforearm',
  ccbaselhand: 'lefthand',
  lhand: 'lefthand',
  ccbaserclavicle: 'rightshoulder',
  rclavicle: 'rightshoulder',
  ccbaserupperarm: 'rightarm',
  rupperarm: 'rightarm',
  ccbaserforearm: 'rightforearm',
  rforearm: 'rightforearm',
  ccbaserhand: 'righthand',
  rhand: 'righthand',
  ccbaselthigh: 'leftupleg',
  lthigh: 'leftupleg',
  ccbaselcalf: 'leftleg',
  lcalf: 'leftleg',
  ccbaselfoot: 'leftfoot',
  lfoot: 'leftfoot',
  ccbaseltoebase: 'lefttoebase',
  ltoebase: 'lefttoebase',
  ccbaserthigh: 'rightupleg',
  rthigh: 'rightupleg',
  ccbasercalf: 'rightleg',
  rcalf: 'rightleg',
  ccbaserfoot: 'rightfoot',
  rfoot: 'rightfoot',
  ccbasertoebase: 'righttoebase',
  rtoebase: 'righttoebase',
};

export function canonicalMixamoKey(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/^mixamorig\d*:?/, '')
    .replace(/[^a-z0-9]/g, '');
  return CANONICAL_BONE_ALIASES[cleaned] || cleaned;
}

function collectHierarchyBones(root: THREE.Object3D): Array<{ key: string; obj: THREE.Object3D }> {
  const list: Array<{ key: string; obj: THREE.Object3D }> = [];
  const seen = new Set<string>();
  const walk = (node: THREE.Object3D) => {
    if (node instanceof THREE.Bone || (node.name && /mixamorig|hips|spine|neck|head|arm|hand|leg|foot|toe|shoulder/i.test(node.name))) {
      const key = canonicalMixamoKey(node.name);
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push({ key, obj: node });
      }
    }
    for (const ch of node.children) walk(ch);
  };
  walk(root);
  return list;
}

function snapshotTransforms(root: THREE.Object3D) {
  const snap = new Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>();
  root.traverse((o) => {
    snap.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
  });
  return snap;
}

function restoreTransforms(snap: Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>) {
  for (const [o, tr] of snap.entries()) {
    o.position.copy(tr.p);
    o.quaternion.copy(tr.q);
    o.scale.copy(tr.s);
  }
}

/**
 * Bakes any Mixamo/glTF/FBX animation clip from its source skeleton onto ANY target
 * Mixamo-compatible skeleton using exact T-Pose World-Space Rotation Deltas.
 *
 * This completely eliminates cross-character bind-pose twist differences (e.g., Nasus FBX
 * vs Ekko FBX vs Braum FBX vs xbot GLB) at load time, producing a clean native AnimationClip.
 */
export function bakeWorldRetargetedClip(opts: {
  sourceGroup: THREE.Group;
  sourceClip: THREE.AnimationClip;
  targetModelHolder: THREE.Group;
  targetTPoseClip?: THREE.AnimationClip | null;
  clipName: string;
  stripHorizontalRootMotion?: boolean;
}): THREE.AnimationClip {
  const {
    sourceGroup,
    sourceClip,
    targetModelHolder,
    targetTPoseClip = null,
    clipName,
    stripHorizontalRootMotion = true,
  } = opts;

  const srcSnap = snapshotTransforms(sourceGroup);
  const tgtSnap = snapshotTransforms(targetModelHolder);

  // Align BOTH sourceGroup and target's facing root (Hips' ancestor wrapper) to face +Z during baking.
  // Must reset full quaternion (not just .rotation.y = 0, since Math.PI decomposes to Euler(-PI, 0, -PI)!).
  sourceGroup.position.set(0, 0, 0);
  sourceGroup.quaternion.identity();
  sourceGroup.updateMatrixWorld(true);

  const tgtBonesForFacing = collectHierarchyBones(targetModelHolder);
  const tgtHipsAncestor = tgtBonesForFacing.find((b) => b.key === 'hips')?.obj.parent ?? null;
  const savedFacingQ = tgtHipsAncestor ? tgtHipsAncestor.quaternion.clone() : null;
  if (tgtHipsAncestor) tgtHipsAncestor.quaternion.identity();
  targetModelHolder.updateMatrixWorld(true);

  // 1. Collect source skeleton T-pose world quaternions
  const srcBones = collectHierarchyBones(sourceGroup);
  const srcTPoseWorldQ = new Map<string, THREE.Quaternion>();
  let srcHipsTPoseY = 1.0;
  for (const { key, obj } of srcBones) {
    const wq = new THREE.Quaternion();
    obj.getWorldQuaternion(wq);
    srcTPoseWorldQ.set(key, wq);
    if (key === 'hips') {
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      if (wp.y > 0.05) srcHipsTPoseY = wp.y;
    }
  }

  // Track which canonical bones the source clip actually animates
  const animatedKeys = new Set<string>();
  for (const tr of sourceClip.tracks) {
    const dot = tr.name.lastIndexOf('.');
    if (dot > 0) animatedKeys.add(canonicalMixamoKey(tr.name.slice(0, dot)));
  }

  // 2. Put Target skeleton into its own canonical Mixamo T-Pose (from its embedded frame-0 T-pose clip if present)
  // NOTE: Do NOT call tMixer.stopAllAction() before reading world quaternions, because Three.js
  // stopAllAction() restores the pre-animation bind/A-pose and wipes out the T-pose!
  const tgtBones = collectHierarchyBones(targetModelHolder);
  const tgtByKey = new Map(tgtBones.map((b) => [b.key, b.obj]));
  let tMixer: THREE.AnimationMixer | null = null;
  if (targetTPoseClip) {
    const remapTPose = targetTPoseClip.clone();
    remapTPose.tracks = remapTPose.tracks
      .map((tr) => {
        const dot = tr.name.lastIndexOf('.');
        if (dot <= 0) return null;
        const prop = tr.name.slice(dot);
        if (prop !== '.quaternion') return null;
        const k = canonicalMixamoKey(tr.name.slice(0, dot));
        const obj = tgtByKey.get(k);
        if (!obj) return null;
        const c = tr.clone();
        c.name = `${obj.name}.quaternion`;
        return c;
      })
      .filter((t): t is THREE.KeyframeTrack => t !== null);
    tMixer = new THREE.AnimationMixer(targetModelHolder);
    const tAct = tMixer.clipAction(remapTPose);
    tAct.play();
    tMixer.update(0);
  }
  targetModelHolder.updateMatrixWorld(true);

  const tgtTPoseWorldQ = new Map<string, THREE.Quaternion>();
  const tgtTPoseHipsWorldPos = new THREE.Vector3();
  const tgtTPoseHipsLocalPos = new THREE.Vector3();
  for (const { key, obj } of tgtBones) {
    const wq = new THREE.Quaternion();
    obj.getWorldQuaternion(wq);
    tgtTPoseWorldQ.set(key, wq);
    if (key === 'hips') {
      obj.getWorldPosition(tgtTPoseHipsWorldPos);
      tgtTPoseHipsLocalPos.copy(obj.position);
    }
  }
  if (tMixer) {
    tMixer.stopAllAction();
  }
  const tgtHipsTPoseY = tgtTPoseHipsWorldPos.y > 0.05 ? tgtTPoseHipsWorldPos.y : 1.0;

  // 3. Sample source clip across uniform frames and bake target local tracks
  const duration = Math.max(0.033, sourceClip.duration);
  const fps = 24;
  const frameCount = Math.max(2, Math.min(180, Math.round(duration * fps) + 1));
  const times: number[] = [];
  const quatBuffers = new Map<string, number[]>();
  for (const { key } of tgtBones) {
    if (animatedKeys.has(key)) quatBuffers.set(key, []);
  }
  const hipsPosValues: number[] = [];
  const tgtHipsObj = tgtByKey.get('hips');

  const srcMixer = new THREE.AnimationMixer(sourceGroup);
  const srcAct = srcMixer.clipAction(sourceClip);
  srcAct.play();

  const _srcWQ = new THREE.Quaternion();
  const _deltaW = new THREE.Quaternion();
  const _tgtDesiredW = new THREE.Quaternion();
  const _tgtParentW = new THREE.Quaternion();
  const _tgtLocalQ = new THREE.Quaternion();
  const _srcHipsWP = new THREE.Vector3();
  const _tgtHipsDesiredWP = new THREE.Vector3();

  for (let f = 0; f < frameCount; f++) {
    const t = frameCount === 1 ? 0 : (f / (frameCount - 1)) * duration;
    times.push(t);
    srcMixer.setTime(t);
    sourceGroup.updateMatrixWorld(true);

    // Compute world-space rotation deltas from source T-Pose
    const deltas = new Map<string, THREE.Quaternion>();
    for (const { key, obj } of srcBones) {
      if (!animatedKeys.has(key)) continue;
      const tposeQ = srcTPoseWorldQ.get(key);
      if (!tposeQ) continue;
      obj.getWorldQuaternion(_srcWQ);
      _deltaW.copy(_srcWQ).multiply(tposeQ.clone().invert());
      deltas.set(key, _deltaW.clone());
      if (key === 'hips') {
        obj.getWorldPosition(_srcHipsWP);
      }
    }

    // Apply proportional vertical hips translation cleanly (plus optional root XZ)
    if (tgtHipsObj) {
      const ratio = tgtHipsTPoseY / srcHipsTPoseY;
      const dx = stripHorizontalRootMotion ? 0 : _srcHipsWP.x * ratio;
      const dy = (_srcHipsWP.y - srcHipsTPoseY) * ratio;
      const dz = stripHorizontalRootMotion ? 0 : _srcHipsWP.z * ratio;
      _tgtHipsDesiredWP.set(
        tgtTPoseHipsWorldPos.x + dx,
        tgtTPoseHipsWorldPos.y + dy,
        tgtTPoseHipsWorldPos.z + dz
      );
      if (tgtHipsObj.parent) {
        tgtHipsObj.parent.updateMatrixWorld(true);
        tgtHipsObj.parent.worldToLocal(_tgtHipsDesiredWP);
        hipsPosValues.push(_tgtHipsDesiredWP.x, _tgtHipsDesiredWP.y, _tgtHipsDesiredWP.z);
      } else {
        hipsPosValues.push(
          tgtTPoseHipsLocalPos.x + dx,
          tgtTPoseHipsLocalPos.y + dy,
          tgtTPoseHipsLocalPos.z + dz
        );
      }
    }

    // Solve target bones top-down so parent matrices always reflect frame f
    for (const { key, obj } of tgtBones) {
      const buf = quatBuffers.get(key);
      if (!buf) continue;
      const delta = deltas.get(key);
      const tgtTPoseQ = tgtTPoseWorldQ.get(key);
      if (!delta || !tgtTPoseQ) {
        buf.push(obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w);
        continue;
      }

      _tgtDesiredW.copy(delta).multiply(tgtTPoseQ);
      if (obj.parent) {
        obj.parent.getWorldQuaternion(_tgtParentW);
        _tgtLocalQ.copy(_tgtParentW).invert().multiply(_tgtDesiredW).normalize();
      } else {
        _tgtLocalQ.copy(_tgtDesiredW).normalize();
      }
      obj.quaternion.copy(_tgtLocalQ);
      obj.updateMatrix();
      if (obj.parent) {
        obj.matrixWorld.multiplyMatrices(obj.parent.matrixWorld, obj.matrix);
      } else {
        obj.matrixWorld.copy(obj.matrix);
      }
      buf.push(_tgtLocalQ.x, _tgtLocalQ.y, _tgtLocalQ.z, _tgtLocalQ.w);
    }
  }

  srcMixer.stopAllAction();
  restoreTransforms(srcSnap);
  restoreTransforms(tgtSnap);
  if (tgtHipsAncestor && savedFacingQ) tgtHipsAncestor.quaternion.copy(savedFacingQ);
  sourceGroup.updateMatrixWorld(true);
  targetModelHolder.updateMatrixWorld(true);

  const tracks: THREE.KeyframeTrack[] = [];
  if (tgtHipsObj && hipsPosValues.length === times.length * 3) {
    tracks.push(new THREE.VectorKeyframeTrack(`${tgtHipsObj.name}.position`, times, hipsPosValues));
  }
  for (const { key, obj } of tgtBones) {
    const buf = quatBuffers.get(key);
    if (buf && buf.length === times.length * 4) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${obj.name}.quaternion`, times, buf));
    }
  }

  return new THREE.AnimationClip(clipName, duration, tracks);
}

/**
 * Exact 2-bone analytical IK solved directly in xbotScene world space (+Z forward, +Y up, -X right).
 */
function solveTwoBoneXbotArmIK(
  upperBone: THREE.Object3D,
  foreBone: THREE.Object3D,
  handBone: THREE.Object3D,
  targetWorldPos: THREE.Vector3,
  poleWorldDir: THREE.Vector3
) {
  upperBone.parent?.updateMatrixWorld(true);
  const shPos = new THREE.Vector3();
  const elPos = new THREE.Vector3();
  const haPos = new THREE.Vector3();
  upperBone.getWorldPosition(shPos);
  foreBone.getWorldPosition(elPos);
  handBone.getWorldPosition(haPos);

  const L1 = Math.max(0.05, shPos.distanceTo(elPos));
  const L2 = Math.max(0.05, elPos.distanceTo(haPos));

  const toTarget = new THREE.Vector3().subVectors(targetWorldPos, shPos);
  const rawDist = toTarget.length();
  const maxReach = (L1 + L2) * 0.985;
  const minReach = Math.abs(L1 - L2) + 0.04;
  const d = Math.max(minReach, Math.min(maxReach, rawDist));
  const targetDir = rawDist > 1e-5 ? toTarget.clone().divideScalar(rawDist) : new THREE.Vector3(0, 0, 1);

  // Bend plane perpendicular to pole
  const orthoPole = poleWorldDir
    .clone()
    .addScaledVector(targetDir, -poleWorldDir.dot(targetDir));
  if (orthoPole.lengthSq() < 1e-5) orthoPole.set(0, 1, 0);
  orthoPole.normalize();

  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const elbowWorld = shPos
    .clone()
    .addScaledVector(targetDir, L1 * cosA)
    .addScaledVector(orthoPole, L1 * sinA);

  // Aim upperBone local bone-axis toward elbowWorld
  const upperDirDesired = new THREE.Vector3().subVectors(elbowWorld, shPos).normalize();
  const currentUpperDir = new THREE.Vector3().subVectors(elPos, shPos).normalize();
  const upperParentQ = new THREE.Quaternion();
  upperBone.parent?.getWorldQuaternion(upperParentQ);
  const upperWorldQ = new THREE.Quaternion();
  upperBone.getWorldQuaternion(upperWorldQ);
  const deltaUpper = new THREE.Quaternion().setFromUnitVectors(currentUpperDir, upperDirDesired);
  const newUpperWorldQ = deltaUpper.multiply(upperWorldQ);
  upperBone.quaternion.copy(upperParentQ.clone().invert().multiply(newUpperWorldQ).normalize());
  upperBone.updateMatrixWorld(true);

  // Re-measure foreBone -> handBone and aim toward targetWorldPos
  foreBone.getWorldPosition(elPos);
  handBone.getWorldPosition(haPos);
  const currentForeDir = new THREE.Vector3().subVectors(haPos, elPos).normalize();
  const foreDirDesired = new THREE.Vector3().subVectors(targetWorldPos, elPos).normalize();
  const foreParentQ = new THREE.Quaternion();
  foreBone.parent?.getWorldQuaternion(foreParentQ);
  const foreWorldQ = new THREE.Quaternion();
  foreBone.getWorldQuaternion(foreWorldQ);
  const deltaFore = new THREE.Quaternion().setFromUnitVectors(currentForeDir, foreDirDesired);
  const newForeWorldQ = deltaFore.multiply(foreWorldQ);
  foreBone.quaternion.copy(foreParentQ.clone().invert().multiply(newForeWorldQ).normalize());
  foreBone.updateMatrixWorld(true);
}

/**
 * Generates realistic pro billiards stance (`aim`: frame 0 address -> frame 1 full pullback)
 * and cue stroke (`shoot`: rapid forward punch & follow-through) directly on xbotScene.
 *
 * All champions (Braum, Ekko, Master Yi, Nasus, and future champions) share these exact
 * Mixamo-baked clips via bakeWorldRetargetedClip!
 */
export function buildBilliardsClipsOnXbot(xbotScene: THREE.Group): {
  aim: LoadedSourceClip;
  shoot: LoadedSourceClip;
} {
  const snap = snapshotTransforms(xbotScene);
  xbotScene.position.set(0, 0, 0);
  xbotScene.rotation.set(0, 0, 0);
  xbotScene.updateMatrixWorld(true);

  const xbotByKey = new Map(collectHierarchyBones(xbotScene).map((b) => [b.key, b.obj]));
  const getB = (canonicalKey: string) => xbotByKey.get(canonicalKey)!;
  const hips = getB('hips');
  const spine = getB('spine');
  const spine1 = getB('spine1');
  const spine2 = getB('spine2');
  const neck = getB('neck');
  const head = getB('head');
  const lClav = getB('leftshoulder');
  const lArm = getB('leftarm');
  const lFore = getB('leftforearm');
  const lHand = getB('lefthand');
  const rClav = getB('rightshoulder');
  const rArm = getB('rightarm');
  const rFore = getB('rightforearm');
  const rHand = getB('righthand');
  const lUpLeg = getB('leftupleg');
  const lLeg = getB('leftleg');
  const lFoot = getB('leftfoot');
  const rUpLeg = getB('rightupleg');
  const rLeg = getB('rightleg');
  const rFoot = getB('rightfoot');

  const lThumb1 = xbotByKey.get('lefthandthumb1');
  const lIndex1 = xbotByKey.get('lefthandindex1');
  const lIndex2 = xbotByKey.get('lefthandindex2');
  const lMid1 = xbotByKey.get('lefthandmiddle1');
  const lMid2 = xbotByKey.get('lefthandmiddle2');
  const lRing1 = xbotByKey.get('lefthandring1');
  const lRing2 = xbotByKey.get('lefthandring2');
  const lPink1 = xbotByKey.get('lefthandpinky1');
  const lPink2 = xbotByKey.get('lefthandpinky2');

  const rThumb1 = xbotByKey.get('righthandthumb1');
  const rIndex1 = xbotByKey.get('righthandindex1');
  const rIndex2 = xbotByKey.get('righthandindex2');
  const rMid1 = xbotByKey.get('righthandmiddle1');
  const rMid2 = xbotByKey.get('righthandmiddle2');
  const rRing1 = xbotByKey.get('righthandring1');
  const rRing2 = xbotByKey.get('righthandring2');
  const rPink1 = xbotByKey.get('righthandpinky1');
  const rPink2 = xbotByKey.get('righthandpinky2');

  const trackedBones = [
    hips, spine, spine1, spine2, neck, head,
    lClav, lArm, lFore, lHand,
    lThumb1, lIndex1, lIndex2, lMid1, lMid2, lRing1, lRing2, lPink1, lPink2,
    rClav, rArm, rFore, rHand,
    rThumb1, rIndex1, rIndex2, rMid1, rMid2, rRing1, rRing2, rPink1, rPink2,
    lUpLeg, lLeg, lFoot,
    rUpLeg, rLeg, rFoot,
  ].filter((b): b is THREE.Object3D => Boolean(b));

  const baseHipsY = hips.position.y;
  const poseAtRightGripZ = (gripZ: number, gripY: number, torsoDrop: number) => {
    restoreTransforms(snap);
    xbotScene.position.set(0, 0, 0);
    xbotScene.rotation.set(0, 0, 0);

    // Athletic pro pool stance: hips rotated ~36deg open to right (-0.62 Y) so left shoulder leads cleanly
    hips.position.y = baseHipsY - torsoDrop * 100;
    hips.quaternion.setFromEuler(new THREE.Euler(0.16, -0.62, 0.02, 'YXZ'));

    // Front left leg stepped forward toward table, knee bent; right leg braced straight behind
    lUpLeg.quaternion.setFromEuler(new THREE.Euler(-0.52, 0.25, 0.14, 'XYZ'));
    lLeg.quaternion.setFromEuler(new THREE.Euler(0.62, 0, 0, 'XYZ'));
    lFoot.quaternion.setFromEuler(new THREE.Euler(-0.14, 0, 0, 'XYZ'));

    rUpLeg.quaternion.setFromEuler(new THREE.Euler(0.26, -0.14, -0.14, 'XYZ'));
    rLeg.quaternion.setFromEuler(new THREE.Euler(0.18, 0, 0, 'XYZ'));
    rFoot.quaternion.setFromEuler(new THREE.Euler(-0.12, 0, 0, 'XYZ'));

    // Pure forward bend over table (ZERO counter-yaw on spine so L_Shoulder stays ahead of R_Shoulder!)
    spine.quaternion.setFromEuler(new THREE.Euler(0.26, 0.0, -0.02, 'XYZ'));
    spine1.quaternion.setFromEuler(new THREE.Euler(0.26, 0.0, 0, 'XYZ'));
    spine2.quaternion.setFromEuler(new THREE.Euler(0.18, 0.0, 0, 'XYZ'));
    // Neck & head turn back left (+0.52 Y) & pitch up (-0.44 X) so eyes sight straight down cue (+Z)
    neck.quaternion.setFromEuler(new THREE.Euler(-0.34, 0.24, 0, 'XYZ'));
    head.quaternion.setFromEuler(new THREE.Euler(-0.42, 0.30, 0, 'XYZ'));

    // Clavicles relaxed forward
    lClav.quaternion.setFromEuler(new THREE.Euler(0, 0.16, -0.10, 'XYZ'));
    rClav.quaternion.setFromEuler(new THREE.Euler(0, -0.10, 0.08, 'XYZ'));
    xbotScene.updateMatrixWorld(true);

    // Solve two-bone IK on LeftArm (bridge hand forward on cue line) & RightArm (grip along cue line!)
    solveTwoBoneXbotArmIK(
      lArm,
      lFore,
      lHand,
      new THREE.Vector3(-0.20, 0.89, 0.56),
      new THREE.Vector3(0.45, -0.65, 0.05)
    );
    solveTwoBoneXbotArmIK(
      rArm,
      rFore,
      rHand,
      new THREE.Vector3(-0.22, gripY + 0.045, gripZ),
      new THREE.Vector3(-0.28, 1.0, -0.12)
    );

    // Orient bridge hand palm-down over shaft & right grip hand curled around cue butt
    lHand.quaternion.setFromEuler(new THREE.Euler(0.25, 0.15, -0.35, 'XYZ'));
    rHand.quaternion.setFromEuler(new THREE.Euler(0.08, -0.15, 0.25, 'XYZ'));

    // Curl Left bridge fingers into an arched cue-bridge loop (-Z)
    if (lThumb1) lThumb1.quaternion.setFromEuler(new THREE.Euler(0.2, 0.35, -0.45, 'XYZ'));
    for (const f of [lIndex1, lMid1, lRing1, lPink1]) f?.quaternion.setFromEuler(new THREE.Euler(0, 0, -0.45, 'XYZ'));
    for (const f of [lIndex2, lMid2, lRing2, lPink2]) f?.quaternion.setFromEuler(new THREE.Euler(0, 0, -0.65, 'XYZ'));

    // Curl Right grip fingers tightly around cue wrap (+Z)
    if (rThumb1) rThumb1.quaternion.setFromEuler(new THREE.Euler(0.25, -0.45, 0.55, 'XYZ'));
    for (const f of [rIndex1, rMid1, rRing1, rPink1]) f?.quaternion.setFromEuler(new THREE.Euler(0, 0, 0.95, 'XYZ'));
    for (const f of [rIndex2, rMid2, rRing2, rPink2]) f?.quaternion.setFromEuler(new THREE.Euler(0, 0, 1.05, 'XYZ'));
  };

  const makeClipFromKeyframes = (
    name: string,
    frames: Array<{ t: number; gripZ: number; gripY: number; drop: number }>
  ) => {
    const times = frames.map((f) => f.t);
    const qMap = new Map<THREE.Object3D, number[]>();
    for (const b of trackedBones) qMap.set(b, []);
    const hPos: number[] = [];

    for (const f of frames) {
      poseAtRightGripZ(f.gripZ, f.gripY, f.drop);
      hPos.push(hips.position.x, hips.position.y, hips.position.z);
      for (const b of trackedBones) {
        qMap.get(b)!.push(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      }
    }

    const tracks: THREE.KeyframeTrack[] = [
      new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, hPos),
    ];
    for (const b of trackedBones) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, qMap.get(b)!));
    }
    const dur = frames[frames.length - 1].t;
    return new THREE.AnimationClip(name, dur, tracks);
  };

  // aim clip: t=0 address (grip Z=-0.06), t=1 full pullback (grip Z=-0.30)
  const aimClip = makeClipFromKeyframes('billiards_aim', [
    { t: 0.0, gripZ: -0.06, gripY: 0.90, drop: 0.08 },
    { t: 0.5, gripZ: -0.18, gripY: 0.915, drop: 0.085 },
    { t: 1.0, gripZ: -0.30, gripY: 0.93, drop: 0.09 },
  ]);

  // shoot clip: pullback -> rapid punch forward -> calm follow-through hold
  const shootClip = makeClipFromKeyframes('billiards_shoot', [
    { t: 0.0, gripZ: -0.28, gripY: 0.925, drop: 0.09 },
    { t: 0.14, gripZ: 0.10, gripY: 0.88, drop: 0.08 },
    { t: 0.34, gripZ: 0.12, gripY: 0.88, drop: 0.08 },
    { t: 0.60, gripZ: -0.04, gripY: 0.895, drop: 0.08 },
  ]);

  restoreTransforms(snap);
  xbotScene.updateMatrixWorld(true);

  return {
    aim: { sourceGroup: xbotScene, clip: aimClip },
    shoot: { sourceGroup: xbotScene, clip: shootClip },
  };
}

export async function loadMixamoManifest(): Promise<MixamoManifest> {
  try {
    const res = await fetch('./assets/mixamo-champions/manifest.json', { cache: 'no-store' });
    if (!res.ok) return { champions: {}, anims: {} };
    const data = await res.json();
    return {
      champions: data?.champions && typeof data.champions === 'object' ? data.champions : {},
      anims: data?.anims && typeof data.anims === 'object' ? data.anims : {},
    };
  } catch {
    return { champions: {}, anims: {} };
  }
}

async function loadExternalSourceClip(url: string): Promise<LoadedSourceClip | null> {
  try {
    if (url.toLowerCase().endsWith('.fbx')) {
      const fbxLoader = new FBXLoader();
      const obj = await new Promise<THREE.Group>((resolve, reject) => {
        fbxLoader.load(url, resolve, undefined, reject);
      });
      if (obj.animations && obj.animations.length > 0) {
        return { sourceGroup: obj, clip: obj.animations[0] };
      }
      return null;
    }
    const gltfLoader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
      (resolve, reject) => {
        gltfLoader.load(url, resolve, undefined, reject);
      }
    );
    if (gltf.animations && gltf.animations.length > 0) {
      return { sourceGroup: gltf.scene, clip: gltf.animations[0] };
    }
    return null;
  } catch (err) {
    console.warn(`[Mixamo] Failed to load custom clip ${url}:`, err);
    return null;
  }
}

export async function loadMixamoAssets(): Promise<MixamoAssetData> {
  const manifest = await loadMixamoManifest();
  const gltfLoader = new GLTFLoader();
  const xbotGltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
    (resolve, reject) => {
      gltfLoader.load('./assets/mixamo/xbot_mixamo.glb', resolve, undefined, reject);
    }
  );

  const byName = new Map<string, LoadedSourceClip>();
  for (const clip of xbotGltf.animations) {
    byName.set(clip.name.toLowerCase(), { sourceGroup: xbotGltf.scene, clip });
  }

  const billiards = buildBilliardsClipsOnXbot(xbotGltf.scene);

  const [
    extIdle,
    extWalk,
    extAim,
    extShoot,
    extLaugh,
    extClap,
    extJump,
    extWave,
    extFlex,
    extShrug,
  ] = await Promise.all([
    manifest.anims.idle ? loadExternalSourceClip(manifest.anims.idle) : Promise.resolve(null),
    manifest.anims.walk ? loadExternalSourceClip(manifest.anims.walk) : Promise.resolve(null),
    manifest.anims.aim ? loadExternalSourceClip(manifest.anims.aim) : Promise.resolve(null),
    manifest.anims.shoot ? loadExternalSourceClip(manifest.anims.shoot) : Promise.resolve(null),
    manifest.anims.laugh ? loadExternalSourceClip(manifest.anims.laugh) : Promise.resolve(null),
    manifest.anims.clap ? loadExternalSourceClip(manifest.anims.clap) : Promise.resolve(null),
    manifest.anims.jump ? loadExternalSourceClip(manifest.anims.jump) : Promise.resolve(null),
    manifest.anims.wave ? loadExternalSourceClip(manifest.anims.wave) : Promise.resolve(null),
    manifest.anims.flex ? loadExternalSourceClip(manifest.anims.flex) : Promise.resolve(null),
    manifest.anims.shrug ? loadExternalSourceClip(manifest.anims.shrug) : Promise.resolve(null),
  ]);

  const idle = extIdle || byName.get('idle') || { sourceGroup: xbotGltf.scene, clip: xbotGltf.animations[0] };
  const walk = extWalk || byName.get('walk') || idle;
  const run = byName.get('run') || walk;

  return {
    manifest,
    xbotScene: xbotGltf.scene,
    clips: {
      idle,
      walk,
      run,
      agree: byName.get('agree'),
      headShake: byName.get('headshake'),
      sadPose: byName.get('sad_pose'),
      aim: extAim || billiards.aim,
      shoot: extShoot || billiards.shoot,
      laugh: extLaugh || byName.get('agree'),
      clap: extClap || byName.get('agree'),
      jump: extJump || byName.get('run'),
      wave: extWave || byName.get('agree'),
      flex: extFlex || byName.get('agree'),
      shrug: extShrug || byName.get('headshake'),
    },
    bakedClipCache: new Map(),
    hasCustomAimClip: Boolean(extAim),
  };
}

export function captureRestBoneAxes(
  _rigRoot: THREE.Object3D,
  bones: HumanoidBones
): Map<THREE.Object3D, BoneRestFrame> {
  const frames = new Map<THREE.Object3D, BoneRestFrame>();
  const list = Object.values(bones).filter((b): b is THREE.Object3D => Boolean(b));
  for (const b of list) {
    if (frames.has(b)) continue;
    frames.set(b, {
      restQ: b.quaternion.clone(),
      restPInParent: b.position.clone(),
      restSInParent: b.scale.clone(),
    });
  }
  return frames;
}

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();

export function captureArmMetrics(rigRoot: THREE.Object3D, bones: HumanoidBones): ArmMetrics {
  const rootInv = new THREE.Matrix4().copy(rigRoot.matrixWorld).invert();
  const distRig = (a?: THREE.Object3D, b?: THREE.Object3D, fallback = 0.25) => {
    if (!a || !b) return fallback;
    a.getWorldPosition(_pA).applyMatrix4(rootInv);
    b.getWorldPosition(_pB).applyMatrix4(rootInv);
    const d = _pA.distanceTo(_pB);
    return d > 0.04 ? d : fallback;
  };
  return {
    lUpperLen: distRig(bones.lShoulder, bones.lElbow, 0.26),
    lForeLen: distRig(bones.lElbow, bones.lHand, 0.24),
    rUpperLen: distRig(bones.rShoulder, bones.rElbow, 0.26),
    rForeLen: distRig(bones.rElbow, bones.rHand, 0.24),
  };
}

/**
 * Bakes and attaches all shared Mixamo animation clips onto a target champion's skeleton,
 * using cached baked clips per championId so subsequent instances start instantaneously.
 */
export function createNativeMixamoAnimator(
  championId: string,
  modelHolder: THREE.Group,
  mixamoData: MixamoAssetData,
  targetTPoseClip?: THREE.AnimationClip | null
): NativeMixamoAnimator {
  let bakedMap = mixamoData.bakedClipCache.get(championId);
  if (!bakedMap) {
    bakedMap = {};
    const bakeEntry = (
      key: SharedAnimKey,
      src: LoadedSourceClip | undefined,
      stripXZ = true
    ) => {
      if (!src) return;
      bakedMap![key] = bakeWorldRetargetedClip({
        sourceGroup: src.sourceGroup,
        sourceClip: src.clip,
        targetModelHolder: modelHolder,
        targetTPoseClip,
        clipName: `${championId}_${key}`,
        stripHorizontalRootMotion: stripXZ,
      });
    };

    bakeEntry('idle', mixamoData.clips.idle, true);
    bakeEntry('walk', mixamoData.clips.walk, true);
    bakeEntry('aim', mixamoData.clips.aim, true);
    bakeEntry('shoot', mixamoData.clips.shoot, true);
    bakeEntry('laugh', mixamoData.clips.laugh, true);
    bakeEntry('clap', mixamoData.clips.clap, true);
    bakeEntry('jump', mixamoData.clips.jump, false);
    bakeEntry('wave', mixamoData.clips.wave, true);
    bakeEntry('flex', mixamoData.clips.flex, true);
    bakeEntry('shrug', mixamoData.clips.shrug, true);

    mixamoData.bakedClipCache.set(championId, bakedMap);
  }

  const mixer = new THREE.AnimationMixer(modelHolder);
  const mkAction = (clip: THREE.AnimationClip | undefined, loopOnce = false) => {
    if (!clip) return undefined;
    const act = mixer.clipAction(clip);
    if (loopOnce) {
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
    }
    return act;
  };

  const idleAct = mkAction(bakedMap.idle)!;
  const walkAct = mkAction(bakedMap.walk) || idleAct;
  const aimAct = mkAction(bakedMap.aim) || idleAct;
  const shootAct = mkAction(bakedMap.shoot, true);

  idleAct.play();

  return {
    mixer,
    actions: {
      idle: idleAct,
      walk: walkAct,
      aim: aimAct,
      shoot: shootAct,
      laugh: mkAction(bakedMap.laugh),
      clap: mkAction(bakedMap.clap),
      jump: mkAction(bakedMap.jump),
      wave: mkAction(bakedMap.wave),
      flex: mkAction(bakedMap.flex),
      shrug: mkAction(bakedMap.shrug),
    },
    currentAction: 'idle',
    hasCustomAimClip: mixamoData.hasCustomAimClip,
    aimDuration: bakedMap.aim?.duration || 1.0,
  };
}

export interface WorldCueLine {
  tipWorld: THREE.Vector3;
  buttDirWorld: THREE.Vector3;
}

const _handPos = new THREE.Vector3();
const _bridgePos = new THREE.Vector3();
const _cueTip = new THREE.Vector3();
const _cueButt = new THREE.Vector3();
const _shLPos = new THREE.Vector3();
const _shRPos = new THREE.Vector3();
const _elTmp = new THREE.Vector3();
const _haTmp = new THREE.Vector3();
const _poleLWorld = new THREE.Vector3();
const _poleRWorld = new THREE.Vector3();
const _targetBridgeW = new THREE.Vector3();
const _targetGripW = new THREE.Vector3();
const _toSh = new THREE.Vector3();

const _tipRestW = new THREE.Vector3();
const _palmVec = new THREE.Vector3();
const _palmChildW = new THREE.Vector3();
const _bridgeCuePt = new THREE.Vector3();
const _gripCuePt = new THREE.Vector3();

/**
 * Computes exact 2-bone analytical IK for both Mixamo hands onto the live 3D cue ray:
 * - Left bridge hand stays STILL on the felt/bridge while the cue slides through it.
 * - Right grip hand stays GLUED to the cue wrap moving in lockstep with `pullback` & `strikeThrust`.
 * - Offsets each target by the champion's palm-center vector (`Wrist -> Index1`) so the
 *   cue stick passes straight through the closed palm/fingers of every champion.
 */
function snapMixamoHandsToWorldCue(
  root: THREE.Group,
  bones: HumanoidBones,
  worldCue: WorldCueLine,
  pullback: number,
  strikeThrust: number
) {
  const { lShoulder, lElbow, lHand, rShoulder, rElbow, rHand } = bones;
  if (!lShoulder || !lElbow || !lHand || !rShoulder || !rElbow || !rHand) return;

  root.updateMatrixWorld(true);
  const { tipWorld, buttDirWorld } = worldCue;

  // Exact match for `cueVisualOffset = pullback * 0.34 - strikeThrust * 0.16` in main.ts
  const cueShift = pullback * 0.34 - strikeThrust * 0.16;
  _tipRestW.copy(tipWorld).addScaledVector(buttDirWorld, -cueShift);

  // Measure real arm lengths in world space
  lShoulder.getWorldPosition(_shLPos);
  lElbow.getWorldPosition(_elTmp);
  lHand.getWorldPosition(_haTmp);
  const lMax = _shLPos.distanceTo(_elTmp) + _elTmp.distanceTo(_haTmp);

  rShoulder.getWorldPosition(_shRPos);
  rElbow.getWorldPosition(_elTmp);
  rHand.getWorldPosition(_haTmp);
  const rMax = _shRPos.distanceTo(_elTmp) + _elTmp.distanceTo(_haTmp);

  // Project shoulders onto rest cue line (tipRestW + s * buttDirWorld)
  _toSh.subVectors(_shLPos, _tipRestW);
  const sClosestL = _toSh.dot(buttDirWorld);
  _toSh.subVectors(_shRPos, _tipRestW);
  const sClosestR = _toSh.dot(buttDirWorld);

  // Bridge sits still at [0.16..1.12] along rest cue line within left arm reach
  let sBridgeRest = Math.max(0.16, Math.min(1.06, sClosestL - Math.min(0.42, lMax * 0.62)));
  _bridgeCuePt.copy(_tipRestW).addScaledVector(buttDirWorld, sBridgeRest);
  for (let i = 0; i < 18; i++) {
    if (_bridgeCuePt.distanceTo(_shLPos) <= lMax * 0.90 || sBridgeRest >= sClosestL - 0.08) break;
    sBridgeRest = Math.min(1.12, sBridgeRest + 0.025);
    _bridgeCuePt.copy(_tipRestW).addScaledVector(buttDirWorld, sBridgeRest);
  }

  // Right grip stays locked to the cue wrap (moves backward/forward with tipWorld!)
  let sGripCue = Math.max(sBridgeRest + 0.34, Math.min(1.36, sClosestR + 0.04));
  _gripCuePt.copy(tipWorld).addScaledVector(buttDirWorld, sGripCue);
  for (let i = 0; i < 18; i++) {
    if (_gripCuePt.distanceTo(_shRPos) <= rMax * 0.93 || sGripCue <= sBridgeRest + 0.24) break;
    sGripCue = Math.max(sBridgeRest + 0.22, sGripCue - 0.025);
    _gripCuePt.copy(tipWorld).addScaledVector(buttDirWorld, sGripCue);
  }

  _poleLWorld.set(-0.55, -0.58, -0.05).applyQuaternion(root.quaternion).normalize();
  _poleRWorld.set(0.32, 1.0, 0.10).applyQuaternion(root.quaternion).normalize();

  // Pass 1: align arms coarsely so palm vectors are oriented along the cue
  _targetBridgeW.copy(_bridgeCuePt);
  _targetBridgeW.y += 0.03;
  _targetGripW.copy(_gripCuePt);
  _targetGripW.y += 0.04;
  solveTwoBoneXbotArmIK(lShoulder, lElbow, lHand, _targetBridgeW, _poleLWorld);
  solveTwoBoneXbotArmIK(rShoulder, rElbow, rHand, _targetGripW, _poleRWorld);

  // Pass 2: offset each wrist by half the champion's own palm vector (Wrist -> Index1)
  // so the exact center of the palm/fist closes AROUND the cue stick!
  const lFinger = lHand.children[0];
  if (lFinger) {
    lHand.getWorldPosition(_haTmp);
    lFinger.getWorldPosition(_palmChildW);
    _palmVec.subVectors(_palmChildW, _haTmp);
    const pLen = _palmVec.length();
    if (pLen > 0.02) {
      if (pLen > 0.09) _palmVec.multiplyScalar(0.09 / pLen);
      _targetBridgeW.copy(_bridgeCuePt).addScaledVector(_palmVec, -0.45);
      _targetBridgeW.y += 0.015;
      solveTwoBoneXbotArmIK(lShoulder, lElbow, lHand, _targetBridgeW, _poleLWorld);
    }
  }

  const rFinger = rHand.children[0];
  if (rFinger) {
    rHand.getWorldPosition(_haTmp);
    rFinger.getWorldPosition(_palmChildW);
    _palmVec.subVectors(_palmChildW, _haTmp);
    const pLen = _palmVec.length();
    if (pLen > 0.02) {
      if (pLen > 0.09) _palmVec.multiplyScalar(0.09 / pLen);
      _targetGripW.copy(_gripCuePt).addScaledVector(_palmVec, -0.55);
      solveTwoBoneXbotArmIK(rShoulder, rElbow, rHand, _targetGripW, _poleRWorld);
    }
  }
}

/**
 * Updates a Mixamo-rigged champion via native THREE.AnimationMixer + world-baked clips.
 * Advances cross-fade blending even when scrubbing the billiards `aim` clip (`timeScale = 0, paused = false`).
 */
export function updateNativeMixamoRig(opts: {
  root: THREE.Group;
  modelHolder: THREE.Group;
  anim: NativeMixamoAnimator;
  bones: HumanoidBones;
  armMetrics: ArmMetrics;
  restFrames: Map<THREE.Object3D, BoneRestFrame>;
  mode: 'idle' | 'walk' | 'aim';
  walkSpeed: number;
  pullback: number;
  strikeThrust: number;
  elevationDeg: number;
  dt: number;
  emote?: ActiveEmotePose | null;
  worldCue?: WorldCueLine | null;
}): AimCuePlacement | null {
  const {
    root,
    modelHolder,
    anim,
    bones,
    mode,
    walkSpeed,
    pullback,
    strikeThrust,
    elevationDeg,
    dt,
    emote,
    worldCue = null,
  } = opts;

  let desiredKey: SharedAnimKey = mode;
  if (mode === 'aim' && strikeThrust > 0.08 && anim.actions.shoot) {
    desiredKey = 'shoot';
  } else if (emote && mode !== 'aim' && anim.actions[emote.id]) {
    desiredKey = emote.id;
  }

  if (anim.currentAction !== desiredKey) {
    const prev = anim.actions[anim.currentAction];
    const next = anim.actions[desiredKey] || anim.actions.idle;
    if (prev && prev !== next) {
      next.reset();
      next.enabled = true;
      next.setEffectiveWeight(1);
      next.play();
      prev.crossFadeTo(next, desiredKey === 'shoot' ? 0.06 : 0.16, true);
    } else if (!prev) {
      next.reset().play();
    }
    anim.currentAction = desiredKey;
  }

  const stepDt = Math.min(0.05, Math.max(0.001, dt));
  const activeAct = anim.actions[anim.currentAction] || anim.actions.idle;
  if (anim.currentAction === 'walk') {
    activeAct.paused = false;
    activeAct.timeScale = Math.max(0.75, Math.min(1.65, walkSpeed / 1.65));
    anim.mixer.update(stepDt);
  } else if (anim.currentAction === 'aim' && !anim.hasCustomAimClip) {
    // Keep paused = false & timeScale = 0 so Three.js crossFadeTo blends weight 0->1 cleanly while time locks to pullback!
    activeAct.paused = false;
    activeAct.timeScale = 0;
    activeAct.time = Math.max(0, Math.min(1, pullback)) * anim.aimDuration;
    anim.mixer.update(stepDt);
  } else if (anim.currentAction === 'shoot' && !anim.hasCustomAimClip) {
    activeAct.paused = false;
    activeAct.timeScale = 1.25;
    anim.mixer.update(stepDt);
  } else {
    activeAct.paused = false;
    activeAct.timeScale = 1.0;
    anim.mixer.update(stepDt);
  }

  modelHolder.position.set(0, 0, 0);
  modelHolder.rotation.set(0, 0, 0);
  modelHolder.scale.set(1, 1, 1);

  if (mode !== 'aim') {
    return null;
  }

  if (worldCue) {
    snapMixamoHandsToWorldCue(root, bones, worldCue, pullback, strikeThrust);
    return null;
  }

  root.updateMatrixWorld(true);
  const elevRad = (Math.max(3, Math.min(45, elevationDeg)) * Math.PI) / 180;
  const strokeShift = pullback * 0.22 - strikeThrust * 0.17;

  if (bones.rHand && bones.lHand) {
    bones.rHand.getWorldPosition(_handPos);
    root.worldToLocal(_handPos);
    bones.lHand.getWorldPosition(_bridgePos);
    root.worldToLocal(_bridgePos);

    _cueButt.subVectors(_handPos, _bridgePos);
    if (_cueButt.lengthSq() > 1e-4) {
      _cueButt.normalize();
      _cueButt.y = Math.max(_cueButt.y, Math.sin(elevRad) * 0.35);
      _cueButt.normalize();
      _cueTip.copy(_bridgePos).addScaledVector(_cueButt, -0.42 - strokeShift * 0.08);
      return {
        tipPosRig: _cueTip,
        buttDirRig: _cueButt,
      };
    }
  }

  _cueButt.set(0, Math.sin(elevRad), Math.cos(elevRad)).normalize();
  _cueTip.set(0.18, 0.88, -0.82 + strokeShift);
  return {
    tipPosRig: _cueTip,
    buttDirRig: _cueButt,
  };
}

/**
 * Clean, zero-twist fallback for any unconverted Riot .dae champion.
 */
export function updateSafeLegacyRig(opts: {
  root: THREE.Group;
  modelHolder: THREE.Group;
  restFrames: Map<THREE.Object3D, BoneRestFrame>;
  mode: 'idle' | 'walk' | 'aim';
  walkSpeed: number;
  time: number;
  pullback: number;
  strikeThrust: number;
  elevationDeg: number;
  emote?: ActiveEmotePose | null;
}): AimCuePlacement | null {
  const {
    modelHolder,
    restFrames,
    mode,
    walkSpeed,
    time,
    pullback,
    strikeThrust,
    elevationDeg,
    emote,
  } = opts;

  for (const [bone, frame] of restFrames.entries()) {
    bone.quaternion.copy(frame.restQ);
    bone.position.copy(frame.restPInParent);
    bone.scale.copy(frame.restSInParent);
  }

  modelHolder.position.set(0, 0, 0);
  modelHolder.rotation.set(0, 0, 0);
  modelHolder.scale.set(1, 1, 1);

  if (mode === 'aim') {
    const strokeShift = pullback * 0.16 - strikeThrust * 0.13;
    const elevRad = (Math.max(3, Math.min(45, elevationDeg)) * Math.PI) / 180;
    modelHolder.rotation.x = -0.18;
    modelHolder.position.y = -0.04;
    modelHolder.position.z = 0.04;
    _cueButt.set(0, Math.sin(elevRad), Math.cos(elevRad)).normalize();
    _cueTip.set(0.16, 0.88, -0.84 + strokeShift);
    return {
      tipPosRig: _cueTip,
      buttDirRig: _cueButt,
    };
  }

  if (emote) {
    const t = emote.time;
    const env = Math.sin(Math.min(1, emote.progress) * Math.PI);
    modelHolder.position.y = Math.abs(Math.sin(t * 7.5)) * 0.14 * env;
    return null;
  }

  if (mode === 'walk') {
    const amp = Math.min(1, walkSpeed / 1.8);
    modelHolder.position.y = Math.abs(Math.sin(time * 8.2)) * 0.045 * amp;
  } else {
    modelHolder.scale.y = 1 + Math.sin(time * 2.1) * 0.008;
  }

  return null;
}
