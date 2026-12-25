import { cueTravel, type WorldCueLine } from '../scene/CueStroke';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { EmoteId } from '../types/game';

export interface ActiveEmotePose {
  id: EmoteId;
  progress: number; // 0..1
  time: number;
}

export interface MixamoManifest {
  champions: Record<string, string>;
  anims: Record<string, string>;
  animsBundle?: string;
}

export type SharedAnimKey = 'idle' | 'walk' | 'aim' | 'shoot' | EmoteId;

export interface LoadedSourceClip {
  sourceGroup: THREE.Group;
  clip: THREE.AnimationClip;
}

export interface MixamoAssetData {
  manifest: MixamoManifest;
  pendingEmotes: Set<EmoteId>;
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
    cue_flex?: LoadedSourceClip;
  };
  /** Cached per championId so p1/p2/preview reuse already-baked clips at zero extra CPU cost */
  bakedClipCache: Map<string, Partial<Record<SharedAnimKey, THREE.AnimationClip>>>;
  /** Tracks which emote clips have upgraded from built-in xbot fallback to external Mixamo FBX */
  bakedClipSources: Map<string, Partial<Record<SharedAnimKey, LoadedSourceClip>>>;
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
  gripAt?: number;
}
export interface NativeMixamoAnimator {
  championId: string;
  emoteSkeleton: THREE.Group;
  mixamoData: MixamoAssetData;
  targetTPoseClip: THREE.AnimationClip | null;
  actionSources: Partial<Record<EmoteId, LoadedSourceClip>>;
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
    cue_flex?: THREE.AnimationAction;
  };
  currentAction: SharedAnimKey;
  walkRate?: number;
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
 * This completely eliminates cross-character bind-pose twist differences
 * across Mixamo-compatible GLB rigs at load time, producing a clean native AnimationClip.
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
export function solveTwoBoneXbotArmIK(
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
  const minReach = Math.abs(L1 - L2) + 0.004;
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
 * All champions share these exact Mixamo-baked clips via bakeWorldRetargetedClip!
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

    // Open the hips while keeping the rear foot planted.
    hips.position.y = baseHipsY - torsoDrop * 100;
    hips.quaternion.setFromEuler(new THREE.Euler(0.12, -0.48, 0.02, 'YXZ'));

    // Front left leg stepped forward toward table, knee bent; right leg braced straight behind
    lUpLeg.quaternion.setFromEuler(new THREE.Euler(-0.57, 0.25, 0.37, 'XYZ'));
    lLeg.quaternion.setFromEuler(new THREE.Euler(0.62, 0, 0, 'XYZ'));
    lFoot.quaternion.setFromEuler(new THREE.Euler(-0.14, 0, 0, 'XYZ'));

    rUpLeg.quaternion.setFromEuler(new THREE.Euler(0.13, -0.14, -0.35, 'XYZ'));
    rLeg.quaternion.setFromEuler(new THREE.Euler(0.18, 0, 0, 'XYZ'));
    rFoot.quaternion.setFromEuler(new THREE.Euler(-0.42, 0, 0, 'XYZ'));

    // Spread the bend over the spine and let the left shoulder lead.
    spine.quaternion.setFromEuler(new THREE.Euler(0.32, -0.1, 0.08, 'XYZ'));
    spine1.quaternion.setFromEuler(new THREE.Euler(0.34, 0.0, 0, 'XYZ'));
    spine2.quaternion.setFromEuler(new THREE.Euler(0.24, 0.0, 0, 'XYZ'));
    // Counter the torso rotation to look along the shaft.
    neck.quaternion.setFromEuler(new THREE.Euler(-0.39, 0.24, 0, 'XYZ'));
    head.quaternion.setFromEuler(new THREE.Euler(-0.47, 0.30, 0, 'XYZ'));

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

let mixamoManifestPromise: Promise<MixamoManifest> | null = null;

export function loadMixamoManifest(): Promise<MixamoManifest> {
  if (mixamoManifestPromise) return mixamoManifestPromise;
  mixamoManifestPromise = (async () => {
    try {
      const res = await fetch('./assets/mixamo-champions/manifest.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`manifest ${res.status}`);
      const data = await res.json();
      return {
        champions: data?.champions && typeof data.champions === 'object' ? data.champions : {},
        anims: data?.anims && typeof data.anims === 'object' ? data.anims : {},
        animsBundle: typeof data?.animsBundle === 'string' && data.animsBundle ? data.animsBundle : undefined,
      };
    } catch {
      // Allow a retry on a later call if the first fetch failed transiently.
      mixamoManifestPromise = null;
      return { champions: {}, anims: {} };
    }
  })();
  return mixamoManifestPromise;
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
    gltfLoader.setMeshoptDecoder(MeshoptDecoder);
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
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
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

  // Fast-boot: load single compressed Meshopt animation bundle (`gitro_anims.glb`) if available.
  const bundleClips = new Map<string, LoadedSourceClip>();
  if (manifest.animsBundle) {
    try {
      const bGltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
        (resolve, reject) => {
          gltfLoader.load(manifest.animsBundle!, resolve, undefined, reject);
        }
      );
      for (const clip of bGltf.animations) {
        bundleClips.set(clip.name.toLowerCase(), { sourceGroup: bGltf.scene, clip });
      }
    } catch (err) {
      console.warn('[Mixamo] Failed to load animsBundle, falling back to individual clips:', err);
    }
  }

  const resolveClip = (key: string): Promise<LoadedSourceClip | null> => {
    const bundled = bundleClips.get(key.toLowerCase());
    if (bundled) return Promise.resolve(bundled);
    return manifest.anims[key] ? loadExternalSourceClip(manifest.anims[key]) : Promise.resolve(null);
  };

  const [extIdle, extWalk, extAim, extShoot] = await Promise.all([
    resolveClip('idle'),
    resolveClip('walk'),
    resolveClip('aim'),
    resolveClip('shoot'),
  ]);

  const idle = extIdle || byName.get('idle') || { sourceGroup: xbotGltf.scene, clip: xbotGltf.animations[0] };
  const walk = extWalk || byName.get('walk') || idle;
  const run = byName.get('run') || walk;

  const mixamoData: MixamoAssetData = {
    manifest,
    pendingEmotes: new Set(),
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
      laugh: bundleClips.get('laugh') || byName.get('agree'),
      clap: bundleClips.get('clap') || byName.get('agree'),
      jump: bundleClips.get('jump') || byName.get('run'),
      wave: bundleClips.get('wave') || byName.get('agree'),
      flex: bundleClips.get('flex') || byName.get('agree'),
      shrug: bundleClips.get('shrug') || byName.get('headshake'),
    },
    bakedClipCache: new Map(),
    bakedClipSources: new Map(),
    hasCustomAimClip: Boolean(extAim),
  };

  // Only stream individual FBX fallbacks for any emote missing from the bundle.
  const emoteKeys: EmoteId[] = ['laugh', 'clap', 'jump', 'wave', 'flex', 'shrug'];
  for (const key of emoteKeys) {
    if (bundleClips.has(key)) continue;
    const url = manifest.anims[key];
    if (!url) continue;
    mixamoData.pendingEmotes.add(key);
    void loadExternalSourceClip(url).then(clip => {
      if (clip) mixamoData.clips[key] = clip;
    }).finally(() => mixamoData.pendingEmotes.delete(key));
  }

  return mixamoData;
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
  let sourceMap = mixamoData.bakedClipSources.get(championId);
  if (!bakedMap || !sourceMap) {
    bakedMap = {};
    sourceMap = {};
    const bakeCoreEntry = (
      key: 'idle' | 'walk' | 'aim' | 'shoot',
      src: LoadedSourceClip | undefined
    ) => {
      if (!src) return;
      bakedMap![key] = bakeWorldRetargetedClip({
        sourceGroup: src.sourceGroup,
        sourceClip: src.clip,
        targetModelHolder: modelHolder,
        targetTPoseClip,
        clipName: `${championId}_${key}`,
        stripHorizontalRootMotion: true,
      });
      sourceMap![key] = src;
    };

    // Only bake the 4 core gameplay clips upfront (cuts startup main-thread baking by 60%).
    // Emote clips are baked on-demand on first trigger and cached per championId.
    bakeCoreEntry('idle', mixamoData.clips.idle);
    bakeCoreEntry('walk', mixamoData.clips.walk);
    bakeCoreEntry('aim', mixamoData.clips.aim);
    bakeCoreEntry('shoot', mixamoData.clips.shoot);

    mixamoData.bakedClipCache.set(championId, bakedMap);
    mixamoData.bakedClipSources.set(championId, sourceMap);
  }

  // Lazy emote baking uses world-space deltas. Never include the live avatar's
  // yaw, current hip height, or cue IK in the shared per-champion tracks.
  const emoteSkeleton = new THREE.Group();
  function copyRestTree(src: THREE.Object3D, dst: THREE.Object3D) {
    dst.name = src.name;
    dst.position.copy(src.position);
    dst.quaternion.copy(src.quaternion);
    dst.scale.copy(src.scale);
    for (const child of src.children) {
      const node = child instanceof THREE.Bone ? new THREE.Bone() : new THREE.Object3D();
      copyRestTree(child, node);
      dst.add(node);
    }
  }
  copyRestTree(modelHolder, emoteSkeleton);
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
    championId,
    emoteSkeleton,
    mixamoData,
    targetTPoseClip: targetTPoseClip ?? null,
    actionSources: {},
    mixer,
    actions: {
      idle: idleAct,
      walk: walkAct,
      aim: aimAct,
      shoot: shootAct,
    },
    currentAction: 'idle',
    hasCustomAimClip: mixamoData.hasCustomAimClip,
    aimDuration: bakedMap.aim?.duration || 1.0,
  };
}

function ensureEmoteAction(
  anim: NativeMixamoAnimator,
  modelHolder: THREE.Group,
  emoteId: EmoteId
): THREE.AnimationAction | undefined {
  if (anim.mixamoData.pendingEmotes?.has(emoteId)) return undefined;
  const src = anim.mixamoData.clips[emoteId];
  if (!src) return anim.actions[emoteId];

  const existingAct = anim.actions[emoteId];
  if (existingAct && anim.actionSources[emoteId] === src) {
    return existingAct;
  }

  let bakedMap = anim.mixamoData.bakedClipCache.get(anim.championId);
  if (!bakedMap) {
    bakedMap = {};
    anim.mixamoData.bakedClipCache.set(anim.championId, bakedMap);
  }
  let sourceMap = anim.mixamoData.bakedClipSources.get(anim.championId);
  if (!sourceMap) {
    sourceMap = {};
    anim.mixamoData.bakedClipSources.set(anim.championId, sourceMap);
  }

  let bakedClip = bakedMap[emoteId];
  if (!bakedClip || sourceMap[emoteId] !== src) {
    bakedClip = bakeWorldRetargetedClip({
      sourceGroup: src.sourceGroup,
      sourceClip: src.clip,
      targetModelHolder: anim.emoteSkeleton,
      targetTPoseClip: anim.targetTPoseClip,
      clipName: `${anim.championId}_${emoteId}`,
      stripHorizontalRootMotion: true,
    });
    bakedMap[emoteId] = bakedClip;
    sourceMap[emoteId] = src;
  }

  if (existingAct) {
    existingAct.stop();
    anim.mixer.uncacheAction(existingAct.getClip(), modelHolder);
  }
  const nextAct = anim.mixer.clipAction(bakedClip);
  if (emoteId !== 'clap') {
    nextAct.setLoop(THREE.LoopOnce, 1);
    nextAct.clampWhenFinished = true;
  }
  anim.actions[emoteId] = nextAct;
  anim.actionSources[emoteId] = src;
  return nextAct;
}

const _cueTip = new THREE.Vector3();
const _cueButt = new THREE.Vector3();

// Mixamo +Y points from wrist to knuckles, +Z into the palm. Some exports
// only have Index1. Never use children[0], which may be the thumb.
export function palmOffset(hand: THREE.Object3D, bridge: boolean) {
  const knuckle = hand.children.find(b => /Middle1$/i.test(b.name))
    ?? hand.children.find(b => /Index1$/i.test(b.name));
  const scale = hand.getWorldScale(new THREE.Vector3()).y;
  const length = THREE.MathUtils.clamp((knuckle?.position.length() ?? 0) * scale, 0.065, 0.125);
  return bridge
    ? new THREE.Vector3(-0.044, length * 0.78, -0.017)
    : new THREE.Vector3(0, length * 0.78, 0.026);
}

// Keep the mixer's unmodified pose. Three skips writing an unchanged track,
// so reading back last frame's IK as the source pose would accumulate twist.
interface AimPose {
  base: Map<THREE.Object3D, THREE.Quaternion>;
  solved: Map<THREE.Object3D, THREE.Quaternion>;
  offset: THREE.Vector3;
  steps?: AimSteps;
}

interface AimSteps {
  centre: THREE.Vector3;
  yaw: number;
  feet: THREE.Vector3[];
  velocity: THREE.Vector3;
  moving: number;
  progress: number;
  start: THREE.Vector3;
}

// The viewer has no pointer events. Measure the same orbit in world space
// on both clients and keep the supporting shoe planted between steps.
function aimFootwork(state: AimPose, root: THREE.Group, dt: number, weight: number) {
  const centre = root.getWorldPosition(new THREE.Vector3());
  const facing = root.getWorldQuaternion(new THREE.Quaternion());
  const yaw = new THREE.Euler().setFromQuaternion(facing,'YXZ').y;
  const homes = [new THREE.Vector3(-.145,0,-.055),new THREE.Vector3(.155,0,.205)];
  for (const home of homes) home.applyQuaternion(facing).add(centre);
  let steps = state.steps;
  if (!steps || dt <= 0 || dt > .25 || weight < .95 ||
      steps.centre.distanceTo(centre) > Math.max(.55,dt*9)) {
    state.steps = {centre,yaw,feet:homes,velocity:new THREE.Vector3(),
      moving:-1,progress:0,start:new THREE.Vector3()};
    return homes;
  }
  const turn = Math.atan2(Math.sin(yaw-steps.yaw), Math.cos(yaw-steps.yaw));
  const delta = centre.clone().sub(steps.centre).setY(0);
  steps.velocity.lerp(delta.multiplyScalar(1/dt),1-Math.exp(-20*dt));
  steps.centre.copy(centre);
  steps.yaw = yaw;
  const speed = Math.max(steps.velocity.length(),.28*Math.abs(turn)/dt);
  if (steps.moving < 0) {
    const left = homes[0].distanceTo(steps.feet[0]);
    const right = homes[1].distanceTo(steps.feet[1]);
    if (Math.max(left,right) < (speed < .03 ? .009 : .035)) return steps.feet;
    const lateral = steps.velocity.dot(new THREE.Vector3(1,0,0).applyQuaternion(facing));
    steps.moving = Math.abs(left-right)<.02 && speed>.03 ? Number(lateral>0) : Number(right>left);
    steps.start.copy(steps.feet[steps.moving]);
    steps.progress = 0;
  }
  const i = steps.moving;
  const cadence = THREE.MathUtils.clamp(1.95+speed*3.4,2,9);
  steps.progress = Math.min(1,steps.progress+dt*cadence);
  const landing = homes[i].clone().add(steps.velocity.clone().multiplyScalar(.65/cadence).clampLength(0,.105));
  steps.feet[i].lerpVectors(steps.start,landing,THREE.MathUtils.smoothstep(steps.progress,0,1));
  const lift = Math.sin(Math.PI*steps.progress)*Math.min(.063,.027+speed*.014);
  // Bound the separation on fast mouse flicks and network corrections.
  for (let k=0;k<2;k++) {
    steps.feet[k].sub(homes[k]).clampLength(0,.095).add(homes[k]);
    steps.feet[k].y = centre.y + (i===k ? lift : 0);
  }
  if (steps.progress === 1) steps.moving = -1;
  return steps.feet;
}
const carryPoses = new WeakMap<THREE.Object3D, Map<THREE.Object3D, THREE.Quaternion>>();
const aimPoses = new WeakMap<THREE.Object3D, AimPose>();

// These rigs have curvature baked into each phalanx's translation.
// Apply small joint angles and mirror the thumb at the first knuckle.
export function restDigits(hand: THREE.Object3D, remember: (bone: THREE.Object3D) => void,
  weight=1, pinch=false) {
  const side = /left/i.test(hand.name) ? 1 : -1;
  for (const digit of hand.children) {
    if (!/(Thumb|Index|Middle|Ring|Pinky)1$/i.test(digit.name)) continue;
    const thumb = /Thumb/i.test(digit.name);
    const folded = /(Ring|Pinky)/i.test(digit.name);
    const spread = thumb ? side*.24 : pinch ? /Index/i.test(digit.name) ? .045 :
      /Middle/i.test(digit.name) ? -.045 : 0 : 0;
    const bends = thumb ? [-.39,-.08,.07] :
      pinch ? folded ? [.43,.38,.08] : [-.17,-.21,-.16] :
      [folded ? .035 : -.07,-.075,-.12];
    let joint: THREE.Object3D | undefined = digit;
    for (let k=0; joint && k<3; k++) {
      remember(joint);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(bends[k],0,k===0 ? spread : 0));
      joint.quaternion.slerp(q,weight);
      joint = joint.children[0];
    }
  }
}

function curlFingers(
  hand: THREE.Object3D, bridge: boolean, remember: (bone: THREE.Object3D) => void, weight=1
) {
  const isLeft = /left/i.test(hand.name);
  for (const finger of hand.children) {
    if (/Thumb1$/i.test(finger.name)) {
      if (bridge) {
        remember(finger);
        finger.quaternion.setFromEuler(new THREE.Euler(-.76,0,.38));
      } else {
        remember(finger);
        const t1Q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0.55, 0, isLeft ? -0.42 : 0.42, 'XYZ')
        );
        if (weight === 1) finger.quaternion.copy(t1Q);
        else finger.quaternion.slerp(t1Q, weight);
        let tJoint: THREE.Object3D | undefined = finger.children[0];
        for (const tAng of [0.52, 0.42]) {
          if (!tJoint) break;
          remember(tJoint);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tAng);
          if (weight === 1) tJoint.quaternion.copy(q);
          else tJoint.quaternion.slerp(q, weight);
          tJoint = tJoint.children[0];
        }
      }
      continue;
    }
    if (!/(Index|Middle|Ring|Pinky)1$/i.test(finger.name)) continue;
    let joint: THREE.Object3D | undefined = finger;
    for (const angle of !bridge ? [1.24, 1.42, 0.8] : [0.22, 0.23, 0.1]) {
      if (!joint) break;
      remember(joint);
      if(weight===1)joint.rotation.set(angle, 0, 0);
      else joint.quaternion.slerp(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),angle),weight);
      joint = joint.children[0];
    }
  }
}

// Local tip direction shared by the preview wrist and the cue anchor.
export const wardrobeTip = new THREE.Vector3(.19, 1, -.14).normalize();

export interface MatchCarry {
  sword:boolean;
  tip: THREE.Vector3;
  grounded: number;
  across: number;
  weight: number;
}

function holdMatchCue(root: THREE.Group, bones: HumanoidBones, metrics: ArmMetrics,
  pose: MatchCarry, remember: (bone: THREE.Object3D) => void) {
  const {rShoulder, rElbow, rHand, lShoulder, lElbow, lHand}=bones;
  if(!rShoulder || !rElbow || !rHand)return;
  root.updateMatrixWorld(true);
  const V=THREE.Vector3,Q=THREE.Quaternion;
  const rotation=root.getWorldQuaternion(new Q());
  const {tip,grounded,across,weight}=pose;
  const right=root.worldToLocal(rShoulder.getWorldPosition(new V()));
  const length=metrics.rUpperLen+metrics.rForeLen;
  // Keep the shaft forward of the chest even as the shoulders breathe.
  const wrist=right.clone();
  wrist.x+=.095+.065*grounded-.105*across;
  wrist.y-=length*(.52+.235*grounded+.06*across);
  wrist.z=Math.min(right.z-length*(.59-.14*grounded+.085*across),-.26+.045*grounded);
  const normal=new V().crossVectors(tip,new V(0,0,-1)).normalize();
  const forward=new V().crossVectors(normal,tip);

  function place(upper:THREE.Object3D,elbow:THREE.Object3D,hand:THREE.Object3D,
    target:THREE.Vector3,q:THREE.Quaternion,left:boolean,amount:number){
    for(const bone of [upper,elbow,hand])remember(bone);
    const a=upper.quaternion.clone(),b=elbow.quaternion.clone(),c=hand.quaternion.clone();
    solveTwoBoneXbotArmIK(upper,elbow,hand,root.localToWorld(target),
      new V(left?-.68:.62,-.75,.9).applyQuaternion(rotation));
    hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rotation).multiply(q);
    upper.quaternion.slerp(a,1-amount);
    elbow.quaternion.slerp(b,1-amount);
    hand.quaternion.slerp(c,1-amount);
    upper.updateWorldMatrix(true,true);
  }
  const grip=new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tip,forward,normal));
  if(pose.sword){
    const restingPalm=new V(right.x+.09,1.202*.972+.016,-.32);
    wrist.lerp(restingPalm.sub(palmOffset(rHand,false).applyQuaternion(grip)),grounded);
    wrist.x-=.095*across;
  }
  const support=THREE.MathUtils.smoothstep(across,.34,.96)*weight;
  if(!support||!lShoulder||!lElbow||!lHand){
    place(rShoulder,rElbow,rHand,wrist,grip,false,weight);
    return;
  }
  const leftQ=new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tip.clone().negate(),forward,normal.clone().negate()));
  const left=root.worldToLocal(lShoulder.getWorldPosition(new V()));
  const rightOffset=palmOffset(rHand,false).applyQuaternion(grip);
  const leftOffset=palmOffset(lHand,false).applyQuaternion(leftQ);
  const guide=left.clone().sub(wrist).sub(rightOffset).add(leftOffset);
  const span=pose.sword?.202:THREE.MathUtils.clamp(guide.dot(tip),.27,.48);
  // Bring the whole grip back inside the shorter arm's reach before
  // solving either elbow. Keep the second palm on the shaft.
  const fromLeft=guide.negate().addScaledVector(tip,span);
  const limit=(metrics.lUpperLen+metrics.lForeLen)*.971;
  if(fromLeft.length()>limit)wrist.addScaledVector(fromLeft,support*(limit/fromLeft.length()-1));
  place(rShoulder,rElbow,rHand,wrist,grip,false,weight);
  const palm=root.worldToLocal(rHand.getWorldPosition(new V())).add(
    palmOffset(rHand,false).applyQuaternion(rotation.clone().invert().multiply(rHand.getWorldQuaternion(new Q()))));
  const contact=palm.addScaledVector(tip,span).sub(leftOffset);
  place(lShoulder,lElbow,lHand,contact,leftQ,true,support);
  curlFingers(lHand,false,remember,support);
}

function holdWardrobeCue(root: THREE.Group, bones: HumanoidBones, metrics: ArmMetrics,
  remember: (bone: THREE.Object3D) => void) {
  const { rShoulder, rElbow, rHand } = bones;
  if (!rShoulder || !rElbow || !rHand) return;
  for (const bone of [rShoulder, rElbow, rHand]) remember(bone);
  root.updateMatrixWorld(true);
  const rotation = root.getWorldQuaternion(new THREE.Quaternion());
  const length = metrics.rUpperLen + metrics.rForeLen;
  // The wrist follows the breathing shoulder. Bend the elbow back and
  // slightly out, leaving room for the butt beside the hip.
  const wrist = new THREE.Vector3(.13, -.62 * length, -.48 * length)
    .applyQuaternion(rotation).add(rShoulder.getWorldPosition(new THREE.Vector3()));
  solveTwoBoneXbotArmIK(rShoulder, rElbow, rHand, wrist,
    new THREE.Vector3(.42, -.7, 1).applyQuaternion(rotation));
  const inward = new THREE.Vector3().crossVectors(wardrobeTip, new THREE.Vector3(0,0,-1)).normalize();
  const forward = new THREE.Vector3().crossVectors(inward, wardrobeTip);
  const grip = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(wardrobeTip, forward, inward));
  rHand.quaternion.copy(rElbow.getWorldQuaternion(new THREE.Quaternion()).invert())
    .multiply(rotation).multiply(grip);
}

function alignHands(
  root: THREE.Group, holder: THREE.Group, bones: HumanoidBones, metrics: ArmMetrics,
  line: WorldCueLine, weight: number, dt: number
) {
  const { lShoulder, lElbow, lHand, rShoulder, rElbow, rHand } = bones;
  if (!lShoulder || !lElbow || !lHand || !rShoulder || !rElbow || !rHand) return;
  const state: AimPose = aimPoses.get(root) ?? {
    base: new Map(), solved: new Map(), offset: new THREE.Vector3(),
  };
  aimPoses.set(root, state);
  const pose = state.base;
  function remember(bone: THREE.Object3D) {
    const q = pose.get(bone) ?? new THREE.Quaternion();
    pose.set(bone, q.copy(bone.quaternion));
  }
  for (const bone of [lShoulder, lElbow, lHand, rShoulder, rElbow, rHand]) remember(bone);

  root.updateMatrixWorld(true);
  const { table, contact, tipWorld, buttDirWorld: axis } = line;
  const right = new THREE.Vector3(axis.z, 0, -axis.x).normalize();
  const up = new THREE.Vector3().crossVectors(axis, right);
  // Step into a long reach and straighten the back for a raised butt.
  const distance = root.worldToLocal(contact.clone()).z * -1;
  const shortReach = 1 - THREE.MathUtils.smoothstep(metrics.rUpperLen, 0.15, 0.24);
  const raised = THREE.MathUtils.smoothstep(axis.y * distance + shortReach * 0.18, 0.14, 0.46);
  const jump = THREE.MathUtils.smoothstep(axis.y,.24,.72);
  const steep = THREE.MathUtils.smoothstep(axis.y,.58,.91);
  if (bones.spine1 && bones.neck) {
    remember(bones.spine1);
    remember(bones.neck);
    // Hinge forward over the cushion from the waist, with a counter
    // rotation at the neck so the eyes stay on the ball.
    bones.spine1.rotateX(-raised * .52 + jump*.2 + steep*.085);
    bones.neck.rotateX(raised * .38 - jump*.24);
  }
  holder.position.z = -weight * Math.min(0.15, Math.max(0, distance - 1.35) + raised * 0.1);
  const left = lShoulder.getWorldPosition(new THREE.Vector3());
  const rear = rShoulder.getWorldPosition(new THREE.Vector3());
  // Centre the stance by shoulder width while leaving room for the shaft.
  const centre = left.clone().lerp(rear, 0.5);
  holder.position.z -= weight*(jump*.035 + steep*.187);
  if (steep) {
    const q = root.getWorldQuaternion(new THREE.Quaternion());
    rotateBoneAroundRigAxis(q,bones.spine2,0,1,0,.49*steep,remember);
    // The pitch pass already saved the original neck rotation. Saving
    // again here would accumulate pitch on every paused mixer frame.
    rotateBoneAroundRigAxis(q,bones.neck,0,1,0,-.4*steep,() => {});
    rotateBoneAroundRigAxis(q,bones.rClavicle,0,1,0,.57*steep,remember);
  }
  const offset = THREE.MathUtils.clamp(contact.clone().sub(centre).dot(right) -
    (.105 + .12*THREE.MathUtils.smoothstep(axis.y,.12,.34) + .13*Math.sin(Math.PI*THREE.MathUtils.smoothstep(axis.y,.12,.49))), -.16, .21);
  holder.position.x = offset * weight;
  // Keep the pelvis outside the wooden rail even when aiming diagonally.
  // Project only the part of the step that would consume body clearance.
  if (table) {
    const position = root.localToWorld(holder.position.clone());
    const dx = position.x-table.x, dz = position.z-table.z;
    const gapX = Math.abs(dx)-table.rx, gapZ = Math.abs(dz)-table.rz;
    const clearance = .20;
    if (Math.max(gapX,gapZ)<clearance) {
      if (gapX>gapZ) position.x = table.x+Math.sign(dx)*(table.rx+clearance);
      else position.z = table.z+Math.sign(dz)*(table.rz+clearance);
      holder.position.copy(root.worldToLocal(position));
    }
  }
  holder.updateMatrixWorld(true);
  if (table || jump) {
    const rigQ = root.getWorldQuaternion(new THREE.Quaternion());
    const steps = aimFootwork(state,root,dt,weight);
    // Move the front foot back under the knee instead of through the rail.
    for (const [hip,knee,foot,side] of [
      [bones.lHip,bones.lKnee,bones.lFoot,-1],[bones.rHip,bones.rKnee,bones.rFoot,1],
    ] as const) {
      if (!hip || !knee || !foot) continue;
      for (const joint of [hip,knee,foot]) remember(joint);
      const shoe = foot.getWorldQuaternion(new THREE.Quaternion());
      const target = root.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
      const footTarget = root.worldToLocal(steps[side===-1 ? 0 : 1].clone());
      footTarget.y += .092;
      target.lerp(footTarget,table ? 1 : jump);
      solveTwoBoneXbotArmIK(hip,knee,foot,root.localToWorld(target),
        new THREE.Vector3(side*.34,0,-.94).applyQuaternion(rigQ));
      foot.quaternion.copy(knee.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(shoe);
    }
  }
  lShoulder.getWorldPosition(left);
  rShoulder.getWorldPosition(rear);

  const gripQ = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(axis.clone().negate(), up.clone().negate(), right.clone().negate())
  );
  const vertical = new THREE.Vector3(0,1,0);
  const forward = axis.clone().setY(0).normalize().negate();
  const bridgeQ = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(right.clone().negate(), forward, vertical.clone().negate())
  );
  // Roll the wrist under the cue as it rises above the shoulder.
  const rise = contact.y + axis.y * distance - rear.y;
  gripQ.premultiply(new THREE.Quaternion().setFromAxisAngle(axis,
    -Math.PI * THREE.MathUtils.smoothstep(rise, -.26, .50)));
  const grip = palmOffset(rHand, false).applyQuaternion(gripQ);
  // Keep the fingertips just above the cloth independently of shaft elevation.
  // A steep jump shot passes above the support hand during the draw.
  const bed = table?.bed ?? line.ballCenter.y - line.ballCenter.distanceTo(contact);
  const pitch = THREE.MathUtils.lerp(-.035,-.38,THREE.MathUtils.smoothstep(axis.y,0,.14));
  bridgeQ.premultiply(new THREE.Quaternion().setFromAxisAngle(right,pitch))
    .premultiply(new THREE.Quaternion().setFromAxisAngle(vertical,-.48));
  const bridge = palmOffset(lHand,true).applyQuaternion(bridgeQ);
  curlFingers(lHand,true,remember);
  const inverseHand = lHand.getWorldQuaternion(new THREE.Quaternion()).invert();
  const origin = lHand.getWorldPosition(new THREE.Vector3());
  let bottom = 0;
  for (const digit of lHand.children) {
    if (!/(Index|Middle|Ring|Pinky)1$/i.test(digit.name)) continue;
    const end = digit.children[0]?.children[0]?.children[0];
    if (!end) continue;
    const v = end.getWorldPosition(new THREE.Vector3()).sub(origin).applyQuaternion(inverseHand);
    bottom = Math.min(bottom,v.applyQuaternion(bridgeQ).y);
  }
  // Allow a small game-style hover, lifting over the cushion if the
  // finger span straddles the boundary of the cloth.
  function supportAt(height: number) {
    const wristY = height + .019 - bottom;
    const armReach = (metrics.lUpperLen+metrics.lForeLen)*.974;
    const horizontal = Math.sqrt(Math.max(0,armReach**2-(wristY-left.y)**2));
    // Leave room beside the index finger when the shaft is below the thumb.
    const clearance = .048*(1-THREE.MathUtils.smoothstep(axis.y,.08,.20));
    const across = THREE.MathUtils.clamp(contact.clone().sub(bridge).sub(left).dot(right)-clearance,
      -horizontal*.77,horizontal*.77);
    const toward = Math.min(Math.sqrt(Math.max(0,horizontal**2-across**2)),
      Math.max(0,contact.clone().sub(bridge).sub(left).dot(forward)-.24));
    return left.clone().addScaledVector(right,across).addScaledVector(forward,toward).setY(wristY);
  }
  let support = supportAt(bed);
  if (table) {
    const inset = Math.min(table.clothX-Math.abs(support.x-table.x),
      table.clothZ-Math.abs(support.z-table.z));
    support = supportAt(THREE.MathUtils.lerp(table.rail,bed,THREE.MathUtils.smoothstep(inset,.02,.13)));
  }

  // Intersect each wrist's reach sphere with its line parallel to the cue.
  // Reserve space for the entire stroke before choosing a fixed wrap point.
  function reach(shoulder: THREE.Vector3, palm: THREE.Vector3, length: number) {
    const delta = shoulder.clone().add(palm).sub(contact);
    const centre = delta.dot(axis);
    const half = Math.sqrt(Math.max(0, (length * 0.97) ** 2 - delta.lengthSq() + centre ** 2));
    return { centre, half, perpendicular: Math.sqrt(Math.max(0, delta.lengthSq() - centre ** 2)) };
  }
  const r = reach(rear, grip, metrics.rUpperLen + metrics.rForeLen);
  const bridgeAt = support.clone().add(bridge).sub(contact).dot(axis);
  const reserved = cueTravel(1, 0);
  const bias = THREE.MathUtils.lerp(.055, -.062, THREE.MathUtils.smoothstep(axis.y,.04,.26));
  const preferred = r.centre + THREE.MathUtils.clamp(r.half - reserved, -0.065, bias);
  // Avoid folding the elbow through itself when the shaft passes near the shoulder.
  const inner = Math.abs(metrics.rUpperLen - metrics.rForeLen) + 0.01;
  const clearance = 1 - THREE.MathUtils.smoothstep(r.perpendicular, inner, inner + 0.045);
  const elbowLimit = r.centre + inner - cueTravel(0, 1);
  const wrap = Math.min(1.39, preferred);
  const gripAt = Math.max(
    THREE.MathUtils.lerp(wrap, Math.max(wrap, elbowLimit), clearance),
    bridgeAt + 0.16, r.centre - r.half - cueTravel(0, 1)
  );

  function place(upper: THREE.Object3D, elbow: THREE.Object3D, hand: THREE.Object3D,
    target: THREE.Vector3, pole: THREE.Vector3, orientation: THREE.Quaternion) {
    solveTwoBoneXbotArmIK(upper, elbow, hand, target, pole);
    hand.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(orientation);
  }
  place(lShoulder, lElbow, lHand, support,
    right.clone().negate().addScaledVector(up, -0.35), bridgeQ);
  const handle = tipWorld.clone().addScaledVector(axis,gripAt);
  // The elbow bends outwards on the shooting side. The wrist rolls
  // around the cue independently so it cannot drag the elbow behind the head.
  const high = THREE.MathUtils.smoothstep(rise,-.25,.025);
  const swing = Math.sin(Math.PI*high);
  const pole = right.clone().multiplyScalar(1.35*(1-.82*swing)).addScaledVector(axis,.5+.72*swing)
    .addScaledVector(up,1.15-2.25*high);
  // Solve to the palm first, including the length from wrist to grip.
  // Starting directly at the wrist can flip the bend plane on a short reach.
  const direction = handle.clone().sub(rear);
  const reachToGrip = Math.max(.001,direction.length());
  direction.divideScalar(reachToGrip);
  const upper = metrics.rUpperLen;
  const lower = metrics.rForeLen + grip.length();
  const centreAlong = THREE.MathUtils.clamp(
    (upper*upper + reachToGrip*reachToGrip - lower*lower)/(2*reachToGrip),-upper,upper);
  const bend = pole.clone().projectOnPlane(direction).normalize();
  const elbow = rear.clone().addScaledVector(direction,centreAlong)
    .addScaledVector(bend,Math.sqrt(Math.max(0,upper*upper-centreAlong*centreAlong)));
  const fingers = handle.clone().sub(elbow).projectOnPlane(axis);
  if (fingers.lengthSq()>.0001) {
    fingers.normalize();
    const shaftX = axis.clone().negate();
    gripQ.setFromRotationMatrix(new THREE.Matrix4().makeBasis(shaftX,fingers,shaftX.clone().cross(fingers)));
    grip.copy(palmOffset(rHand,false)).applyQuaternion(gripQ);
  }
  place(rShoulder,rElbow,rHand,handle.sub(grip),elbow.sub(rear),gripQ);

  curlFingers(rHand, false, remember);
  state.offset.copy(holder.position);
  for (const [bone, original] of pose) {
    bone.quaternion.slerp(original, 1 - weight);
    const solved = state.solved.get(bone) ?? new THREE.Quaternion();
    state.solved.set(bone, solved.copy(bone.quaternion));
  }
  return gripAt;
}

// Keep stride phase from the authored walk. Redirect ankle travel in the
// avatar frame, independently of camera yaw and the upper-body cue pose.
interface Gait {
  last: THREE.Vector3;
  lateral: number;
  forward: number;
  seated: number;
  carryWeight: number;
  saved: Map<THREE.Object3D, THREE.Quaternion>;
}
const gaits = new WeakMap<THREE.Group, Gait>();
const _sitRootQ = new THREE.Quaternion();
const _sitParentInvQ = new THREE.Quaternion();
const _sitAxis = new THREE.Vector3();
const _sitDeltaQ = new THREE.Quaternion();

function updateGait(root: THREE.Group, walk: boolean, sitting: boolean, carry: boolean, dt: number) {
  let state = gaits.get(root);
  if (!state) {
    state = { last: root.position.clone(), lateral: 0, forward: 1,
      seated: sitting ? 1 : 0, carryWeight: carry ? 1 : 0, saved: new Map() };
    gaits.set(root, state);
  }
  state.saved.forEach((q, bone) => bone.quaternion.copy(q));
  state.saved.clear();
  state.carryWeight = THREE.MathUtils.damp(state.carryWeight, carry ? 1 : 0, 14, dt);
  const dx = root.position.x - state.last.x, dz = root.position.z - state.last.z;
  state.last.copy(root.position);
  const len = Math.hypot(dx, dz);
  if (walk && len > .0001 && len < Math.max(.15, 5 * dt)) {
    const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y);
    state.lateral = THREE.MathUtils.damp(state.lateral, (dx*c-dz*s)/len, 15, dt);
    state.forward = THREE.MathUtils.damp(state.forward, -(dz*c+dx*s)/len, 15, dt);
  } else {
    state.lateral = THREE.MathUtils.damp(state.lateral, 0, 12, dt);
    state.forward = THREE.MathUtils.damp(state.forward, 1, 12, dt);
  }
  state.seated = THREE.MathUtils.clamp(state.seated + dt * (sitting ? 2.6 : -3.4), 0, 1);
  return state;
}

function steerSteps(root: THREE.Group, bones: HumanoidBones, gait: Gait, weight: number) {
  const { lateral, forward, saved } = gait;
  if (weight <= 0) return;
  const q = root.getWorldQuaternion(new THREE.Quaternion());
  const dirSign = forward < -.25 ? -1 : 1;
  const turnAngle = -dirSign * THREE.MathUtils.clamp(
    Math.atan2(lateral, Math.max(.26, Math.abs(forward))) * .78,
    -.82,
    .82
  ) * weight;
  const rememberBone = (bone: THREE.Object3D) => {
    if (!saved.has(bone)) saved.set(bone, bone.quaternion.clone());
  };
  rotateBoneAroundRigAxis(q, bones.pelvis, 0, 1, 0, turnAngle, rememberBone);
  rotateBoneAroundRigAxis(q, bones.spine1, 0, 1, 0, -turnAngle * .42, rememberBone);
  rotateBoneAroundRigAxis(q, bones.neck, 0, 1, 0, -turnAngle * .24, rememberBone);
  const qTurn = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turnAngle));
  const inverse = qTurn.clone().invert();
  const strideDrive = Math.hypot(forward, lateral * .75) * (forward < -.25 ? -.82 : 1);
  for (const [hip,knee,foot,sign] of [
    [bones.lHip,bones.lKnee,bones.lFoot,-1], [bones.rHip,bones.rKnee,bones.rFoot,1],
  ] as const) {
    if (!hip || !knee || !foot) continue;
    for (const bone of [hip,knee,foot]) rememberBone(bone);
    const start = hip.getWorldPosition(new THREE.Vector3());
    const stride = foot.getWorldPosition(new THREE.Vector3()).sub(start).applyQuaternion(inverse);
    const footQ = foot.getWorldQuaternion(new THREE.Quaternion());
    // Keep feet cleanly separated in the turned hip frame so legs never cross or crab-shuffle.
    const hipX = start.clone().sub(root.getWorldPosition(new THREE.Vector3())).applyQuaternion(inverse).x;
    const minSep = .085;
    stride.x = sign * Math.max(minSep, sign * (hipX + stride.x)) - hipX;
    stride.z *= strideDrive;
    const target = stride.applyQuaternion(qTurn).add(start);
    solveTwoBoneXbotArmIK(hip,knee,foot,target,
      new THREE.Vector3(sign*.22,0,-1).applyQuaternion(qTurn));
    foot.quaternion.copy(knee.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(footQ);
    for (const bone of [hip,knee,foot]) bone.quaternion.slerp(saved.get(bone)!,1-weight);
  }
}

function rotateBoneAroundRigAxis(
  rootWorldQ: THREE.Quaternion,
  bone: THREE.Object3D | undefined,
  rigAxisX: number,
  rigAxisY: number,
  rigAxisZ: number,
  angleRad: number,
  remember: (b: THREE.Object3D) => void
) {
  if (!bone || !bone.parent) return;
  remember(bone);
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_sitParentInvQ).invert();
  _sitAxis.set(rigAxisX, rigAxisY, rigAxisZ).applyQuaternion(rootWorldQ).applyQuaternion(_sitParentInvQ).normalize();
  _sitDeltaQ.setFromAxisAngle(_sitAxis, angleRad);
  bone.quaternion.premultiply(_sitDeltaQ);
  bone.updateMatrixWorld(false);
}

// Linear skinning loses volume where thigh and pelvis weights mix at a
// right angle. Build one relative corrective per source mesh (both LODs).
// Only the influence belongs to an individual avatar.
const lapShapes = new WeakMap<THREE.BufferGeometry,THREE.BufferGeometry>();
const lapMeshes = new WeakMap<THREE.Group,THREE.SkinnedMesh[]>();
export function prepareLapShape(holder: THREE.Group,bones: HumanoidBones) {
  if (!bones.lHip || !bones.rHip) return;
  const centre = bones.lHip.getWorldPosition(new THREE.Vector3())
    .lerp(bones.rHip.getWorldPosition(new THREE.Vector3()),.5);
  const meshes: THREE.SkinnedMesh[] = [];
  holder.traverse(mesh => {
    if (!(mesh instanceof THREE.SkinnedMesh) || mesh.geometry.morphAttributes.position) return;
    const original: THREE.BufferGeometry = mesh.geometry;
    let shape = lapShapes.get(original);
    if (!shape) {
      const {position,skinIndex,skinWeight} = original.attributes;
      const left = mesh.skeleton.bones.indexOf(bones.lHip as THREE.Bone);
      const right = mesh.skeleton.bones.indexOf(bones.rHip as THREE.Bone);
      if (left < 0 || right < 0 || !skinWeight) return;
      const delta = new THREE.BufferAttribute(new Float32Array(position.count*3),3);
      const v = new THREE.Vector3(), offset = new THREE.Vector3();
      const inverse = new THREE.Matrix3().setFromMatrix4(mesh.matrixWorld).invert();
      const smooth = THREE.MathUtils.smoothstep;
      for (let i=0; i<position.count; i++) {
        v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld).sub(centre);
        if (Math.abs(v.y)>.21 || Math.abs(v.x)>.235 || Math.abs(v.z)>.21) continue;
        let thigh = 0;
        for (let k=0; k<4; k++) {
          const joint = skinIndex.getComponent(i,k);
          if (joint===left || joint===right) thigh += skinWeight.getComponent(i,k);
        }
        const falloff = (1-smooth(Math.abs(v.y),.065,.21))*(1-smooth(Math.abs(v.x),.14,.235));
        const radial = .24 * 4*thigh*(1-thigh)*falloff;
        const front = smooth(-v.z,.01,.085)*(1-smooth(Math.abs(v.x),.02,.125))*falloff;
        offset.set(0,v.y*radial,v.z*radial-.028*front).applyMatrix3(inverse);
        delta.setXYZ(i,offset.x,offset.y,offset.z);
      }
      shape = original.clone();
      shape.morphTargetsRelative = true;
      delta.name = 'Seated';
      shape.morphAttributes.position = [delta];
      lapShapes.set(original,shape);
    }
    mesh.geometry = shape;
    mesh.updateMorphTargets();
    meshes.push(mesh);
  });
  lapMeshes.set(holder,meshes);
}

function applySittingPose(root: THREE.Group, holder: THREE.Group, bones: HumanoidBones, gait: Gait) {
  const {lHip, rHip} = bones;
  if (!lHip || !rHip) return;
  const weight = THREE.MathUtils.smoothstep(gait.seated,0,1);
  const saved = new Map<THREE.Object3D, THREE.Quaternion>();
  const remember = (bone: THREE.Object3D) => {
    if (!saved.has(bone)) saved.set(bone,bone.quaternion.clone());
    if (!gait.saved.has(bone)) gait.saved.set(bone,bone.quaternion.clone());
  };
  root.updateWorldMatrix(true,true);
  const rotation = root.getWorldQuaternion(_sitRootQ);
  const local = (bone: THREE.Object3D) => root.worldToLocal(bone.getWorldPosition(new THREE.Vector3()));
  const drop = .53 - (local(lHip).y + local(rHip).y)*.5;
  holder.position.y = drop;
  holder.updateMatrixWorld(true);
  // Share hip flexion with the pelvis instead of folding the entire
  // trouser seam around a stationary hip joint.
  rotateBoneAroundRigAxis(rotation,bones.pelvis,1,0,0,.24,remember);
  rotateBoneAroundRigAxis(rotation,bones.spine1,1,0,0,-.13,remember);
  for (const [hip,knee,foot,upper,elbow,hand,sign] of [
    [lHip,bones.lKnee,bones.lFoot,bones.lShoulder,bones.lElbow,bones.lHand,-1],
    [rHip,bones.rKnee,bones.rFoot,bones.rShoulder,bones.rElbow,bones.rHand,1],
  ] as const) {
    if (!knee || !foot || !upper || !elbow || !hand) continue;
    for (const bone of [hip,knee,foot,upper,elbow,hand]) remember(bone);
    const origin = local(hip);
    const thigh = origin.distanceTo(local(knee));
    const shoe = foot.getWorldQuaternion(new THREE.Quaternion());
    const ankle = new THREE.Vector3(sign*.235,.105,origin.z-thigh-.045);
    solveTwoBoneXbotArmIK(hip,knee,foot,root.localToWorld(ankle),
      new THREE.Vector3(sign*.22,0,-1).applyQuaternion(rotation));
    foot.quaternion.copy(knee.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(shoe);
    // Separate lap targets follow the solved thigh, including short and long rigs.
    const wrist = origin.lerp(local(knee),.63);
    wrist.y += .116;
    wrist.x += sign*.024;
    solveTwoBoneXbotArmIK(upper,elbow,hand,root.localToWorld(wrist),
      new THREE.Vector3(sign*.64,-.68,1).applyQuaternion(rotation));
    hand.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert())
      .multiply(rotation).multiply(new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-1.67,sign*.12,0,'YXZ')));
    hand.rotateY(Math.PI);
    restDigits(hand,remember);
  }
  holder.position.y *= weight;
  for (const [bone,base] of saved) bone.quaternion.slerp(base,1-weight);
}

/**
 * Updates a Mixamo-rigged champion via native THREE.AnimationMixer + world-baked clips.
 * Advances cross-fade blending even when scrubbing the billiards `aim` clip (`timeScale = 0, paused = false`).
 */
function flareIdleArmOutward(
  root: THREE.Group,
  clavicle: THREE.Object3D | undefined,
  upperArm: THREE.Object3D | undefined,
  hand: THREE.Object3D | undefined,
  degTotal: number,
  remember: (bone: THREE.Object3D) => void
) {
  if (!upperArm || !hand || degTotal === 0) return;
  root.updateMatrixWorld(true);
  const rootQ = root.getWorldQuaternion(new THREE.Quaternion());
  const upWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(rootQ).normalize();
  const rootPos = root.getWorldPosition(new THREE.Vector3());
  const shPos = upperArm.getWorldPosition(new THREE.Vector3());
  const hdPos = hand.getWorldPosition(new THREE.Vector3());
  const armDir = hdPos.sub(shPos);
  if (armDir.lengthSq() < 1e-6) return;
  armDir.normalize();
  // Only adjust arms that are hanging downward.
  if (armDir.dot(upWorld) > -0.55) return;

  const outDir = shPos.sub(rootPos);
  outDir.addScaledVector(upWorld, -outDir.dot(upWorld));
  if (outDir.lengthSq() < 1e-6) return;
  outDir.normalize();

  const swingAxisWorld = new THREE.Vector3().crossVectors(outDir, upWorld);
  if (swingAxisWorld.lengthSq() < 1e-6) return;
  swingAxisWorld.normalize();

  const totalRad = THREE.MathUtils.degToRad(degTotal);
  const rotateWorld = (bone: THREE.Object3D, rad: number) => {
    remember(bone);
    const parentQ = bone.parent
      ? bone.parent.getWorldQuaternion(new THREE.Quaternion())
      : new THREE.Quaternion();
    const worldQ = bone.getWorldQuaternion(new THREE.Quaternion());
    const deltaQ = new THREE.Quaternion().setFromAxisAngle(swingAxisWorld, rad);
    bone.quaternion.copy(parentQ.invert().multiply(deltaQ.multiply(worldQ)));
    bone.updateWorldMatrix(true, true);
  };

  // Scapulohumeral rhythm: 22% clavicle + 78% upper arm keeps the deltoid round with no crease.
  if (clavicle) {
    rotateWorld(clavicle, totalRad * 0.22);
    rotateWorld(upperArm, totalRad * 0.78);
  } else {
    rotateWorld(upperArm, totalRad);
  }
}

export function updateNativeMixamoRig(opts: {
  root: THREE.Group;
  modelHolder: THREE.Group;
  anim: NativeMixamoAnimator;
  bones: HumanoidBones;
  armMetrics: ArmMetrics;
  restFrames: Map<THREE.Object3D, BoneRestFrame>;
  wardrobe?: boolean;
  showCue?: boolean;
  matchCarry?: MatchCarry;
  mode: 'idle' | 'walk' | 'aim' | 'sit';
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

  const gait = updateGait(
    root,
    mode === 'walk',
    mode === 'sit',
    mode !== 'aim' && mode !== 'sit' && !emote,
    Math.max(0, dt)
  );
  for (const mesh of lapMeshes.get(modelHolder) ?? []) {
    mesh.morphTargetInfluences![0] = THREE.MathUtils.smoothstep(gait.seated,0,1);
  }
  const carry = carryPoses.get(root);
  carry?.forEach((q, bone) => bone.quaternion.copy(q));
  carry?.clear();
  if (carry && gait.carryWeight <= 0.005) carryPoses.delete(root);
  const previous = aimPoses.get(root);
  previous?.base.forEach((q, bone) => bone.quaternion.copy(q));
  const animBaseMode: SharedAnimKey = mode === 'sit' ? 'idle' : mode;
  let desiredKey: SharedAnimKey = animBaseMode;
  if (!worldCue && mode === 'aim' && anim.hasCustomAimClip && strikeThrust > 0.08 && anim.actions.shoot) {
    desiredKey = 'shoot';
  } else if (emote && mode !== 'aim' && mode !== 'sit') {
    const emoteAct = ensureEmoteAction(anim, modelHolder, emote.id);
    if (emoteAct) desiredKey = emote.id;
  }

  if (anim.currentAction !== desiredKey) {
    const prev = anim.actions[anim.currentAction];
    const next = anim.actions[desiredKey] || anim.actions.idle;
    if (prev && prev !== next) {
      const stride = desiredKey === 'walk' && next.isScheduled() ? next.time : 0;
      next.reset();
      next.time = stride;
      next.enabled = true;
      next.setEffectiveWeight(1);
      next.play();
      // Always fade out from current weight so interrupting an emote by walking never pops.
      prev.setEffectiveWeight(prev.getEffectiveWeight());
      const locomotion = (desiredKey === 'walk' && anim.currentAction === 'idle') ||
        (desiredKey === 'idle' && anim.currentAction === 'walk');
      prev.crossFadeTo(next, desiredKey === 'shoot' ? 0.06 : locomotion ? .21 : .16, false);
    } else if (!prev) {
      next.reset().play();
    }
    anim.currentAction = desiredKey;
  }

  const stepDt = Math.min(0.05, Math.max(0.001, dt));
  const activeAct = anim.actions[anim.currentAction] || anim.actions.idle;
  if (anim.currentAction === 'walk') {
    activeAct.paused = false;
    const rate = THREE.MathUtils.clamp(walkSpeed / 1.65,.24,1.65);
    anim.walkRate = THREE.MathUtils.damp(anim.walkRate ?? rate,rate,18,stepDt);
    activeAct.timeScale = anim.walkRate;
    anim.mixer.update(stepDt);
  } else if (anim.currentAction === 'aim' && !anim.hasCustomAimClip) {
    // Hold the address stance during live IK so the bridge stays planted.
    activeAct.paused = false;
    activeAct.timeScale = 0;
    activeAct.time = worldCue ? 0 : Math.min(0.999, pullback) * anim.aimDuration;
    anim.mixer.update(stepDt);
  } else {
    activeAct.paused = false;
    activeAct.timeScale = 1.0;
    anim.mixer.update(stepDt);
  }

  modelHolder.position.set(0, 0, 0);
  modelHolder.rotation.set(0, 0, 0);
  modelHolder.scale.set(1, 1, 1);

  if (mode !== 'aim' || !worldCue) {
    const fade = anim.actions.aim.getEffectiveWeight();
    const aimActive = Boolean(previous && fade > 0 && anim.actions.aim.enabled);
    if (aimActive) {
      modelHolder.position.copy(previous!.offset).multiplyScalar(fade);
      for (const [bone, solved] of previous!.solved) {
        previous!.base.get(bone)!.copy(bone.quaternion);
        bone.quaternion.slerp(solved, fade);
      }
    } else {
      aimPoses.delete(root);
    }
    const aimFade = aimActive ? fade : 0;
    if (!emote && anim.actions.walk.isScheduled() && anim.actions.walk.enabled) {
      steerSteps(root, bones, gait, anim.actions.walk.getEffectiveWeight() * (1 - aimFade));
    }
    if (mode === 'sit') {
      applySittingPose(root, modelHolder, bones, gait);
      return null;
    }
    if (mode !== 'aim') {
      const effectiveCarry = gait.carryWeight * (1 - aimFade);
      if (effectiveCarry > 0.005) {
        const base = carry ?? new Map<THREE.Object3D, THREE.Quaternion>();
        carryPoses.set(root, base);
        const remember = (bone: THREE.Object3D) => {
          if (!base.has(bone)) base.set(bone, bone.quaternion.clone());
        };
        if (bones.rHand) {
          if (opts.matchCarry) holdMatchCue(root, bones, opts.armMetrics, opts.matchCarry, remember);
          else if (opts.wardrobe) holdWardrobeCue(root, bones, opts.armMetrics, remember);
          curlFingers(bones.rHand, false, remember);
        }
        const flareDeg = mode === 'idle' ? 9.5 : 5.0;
        const leftBusy = Boolean(opts.matchCarry && opts.matchCarry.across > 0.2);
        const rightBusy = Boolean(opts.matchCarry || opts.wardrobe || opts.showCue);
        if (!leftBusy) {
          flareIdleArmOutward(root, bones.lClavicle, bones.lShoulder, bones.lHand, flareDeg, remember);
        }
        if (!rightBusy) {
          flareIdleArmOutward(root, bones.rClavicle, bones.rShoulder, bones.rHand, flareDeg, remember);
        }
        if (effectiveCarry < 0.999) {
          const solved = new THREE.Quaternion();
          for (const [bone, orig] of base) {
            solved.copy(bone.quaternion);
            bone.quaternion.copy(orig).slerp(solved, effectiveCarry);
          }
        }
      }
      if (gait.seated > 0) applySittingPose(root,modelHolder,bones,gait);
      return null;
    }
  }

  if (worldCue) {
    // A steep shaft can pass above the entire avatar on a long shot.
    // Limit only the third-person mesh, preserving the contact, azimuth
    // and stroke travel. The simulation still uses the original shot.
    const {contact, buttDirWorld, tipWorld} = worldCue;
    const distance = -root.worldToLocal(contact.clone()).z;
    const maxTilt = Math.atan2(.63, Math.max(.01,distance-.52));
    let visual = worldCue;
    if (buttDirWorld.y > Math.sin(maxTilt)) {
      const travel = tipWorld.clone().sub(contact).dot(buttDirWorld);
      const direction = buttDirWorld.clone().setY(0).setLength(Math.cos(maxTilt)).setY(Math.sin(maxTilt));
      visual = {...worldCue, buttDirWorld:direction, tipWorld:contact.clone().addScaledVector(direction,travel)};
    }
    const gripAt = alignHands(root, modelHolder, bones, opts.armMetrics, visual, activeAct.getEffectiveWeight(), dt);
    return {
      gripAt,
      tipPosRig: root.worldToLocal(_cueTip.copy(visual.tipWorld)),
      buttDirRig: _cueButt.copy(visual.buttDirWorld).transformDirection(root.matrixWorld.clone().invert()),
    };
  }

  const elevRad = THREE.MathUtils.degToRad(elevationDeg);
  const strokeShift = cueTravel(pullback, strikeThrust);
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
  mode: 'idle' | 'walk' | 'aim' | 'sit';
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

  if (mode === 'sit') {
    modelHolder.position.y = -0.20;
    modelHolder.scale.y = 1 + Math.sin(time * 1.9) * 0.006;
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
