import * as T from 'three';
import type { ChampionRig } from './AssetLoader';
import { palmOffset, solveTwoBoneXbotArmIK, wardrobeTip } from './MixamoRetargeter';

const V = T.Vector3,
  Q = T.Quaternion,
  smooth = T.MathUtils.smoothstep;
const zAxis = new V(0, 0, 1);

// Time, yaw, elevation, hand across the chest, hand height, reach, torso yaw.
// A short draw, two opposing diagonals and a vertical finish. The hand
// leads the blade slightly, with a brief braking phase at each reversal.
const cuts = [
  [0, 0.62, 0.65, 0.24, 0.64, 0.31, -0.16],
  [0.46, 1.06, 0.85, 0.38, 0.77, 0.21, -0.42],
  [0.6, 1.12, 0.92, 0.4, 0.78, 0.19, -0.46],
  [0.76, -1.02, -0.31, -0.15, 0.57, 0.49, 0.43],
  [0.81, -1.12, -0.24, -0.17, 0.59, 0.44, 0.46],
  [0.96, 1.04, 0.48, 0.39, 0.74, 0.36, -0.38],
  [1.01, 1.12, 0.61, 0.41, 0.77, 0.29, -0.43],
  [1.14, 0.23, 1.29, 0.21, 0.89, 0.23, -0.18],
  [1.29, -0.21, -0.42, 0.08, 0.54, 0.54, 0.23],
  [1.41, -0.26, -0.47, 0.06, 0.52, 0.49, 0.27],
  [1.74, -0.27, -0.45, 0.06, 0.53, 0.47, 0.25],
  [2.24, 0.29, 0.18, 0.29, 0.63, 0.36, -0.08],
];
function cutAt(t: number) {
  let i = 1;
  while (i < cuts.length - 1 && cuts[i][0] < t) i++;
  const a = cuts[i - 1],
    b = cuts[i],
    k = smooth(t, a[0], b[0]);
  const lead = smooth(t + 0.022, a[0], b[0]);
  return b.map((v, j) => T.MathUtils.lerp(a[j], v, j >= 3 ? lead : k));
}
function thrustAt(t: number) {
  const drive = (start: number, power: number) =>
    power * smooth(t, start, start + 0.225) * (1 - smooth(t, start + 0.28, start + 0.69));
  const push = drive(1.02, 0.8) + drive(1.96, 0.9) + drive(3.24, 1);
  const lift = smooth(t, 1.59, 1.92) - smooth(t, 2.67, 3.12);
  const aim = -0.31 + 0.14 * lift + 0.165 * smooth(t, 2.72, 3.15);
  return [
    t,
    aim,
    0.015 + 0.19 * lift - 0.09 * push,
    0.17 - 0.145 * push,
    0.57 + 0.095 * push + 0.05 * lift,
    0.155 + 0.265 * push,
    -0.38 + 0.35 * push,
  ];
}

export function bladeAction(
  rig: ChampionRig,
  t: number,
  save: (joint: T.Object3D) => T.Quaternion,
  raised: boolean,
) {
  const { root, bones, cueAnchor } = rig;
  const sword = rig.cueId === 'katana';
  const weight = sword
    ? smooth(t, 0, 0.48) * (1 - smooth(t, 2.13, 2.81))
    : smooth(t, 0, 0.81) * (1 - smooth(t, 4.22, 5.49));
  const [, yaw, pitch, x, y, reach, twist] = sword ? cutAt(t) : thrustAt(t);
  const rootQ = root.getWorldQuaternion(new Q());
  const localQ = rootQ.clone().invert();
  const h = rig.info.heightMeters;
  const tip = new V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  const tangent = new V(Math.sin(yaw) * Math.sin(pitch), -Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch));
  const grip = new V(x, y * h, -reach);
  const lean = sword ? -0.065 + 0.15 * Math.max(0, 0.71 - y) : -0.075 - 0.45 * (reach - 0.155);
  for (const [joint, portion] of [
    [bones.spine1, 0.45],
    [bones.spine2, 0.34],
    [bones.spine3, 0.21],
    [bones.head, -0.66],
  ] as const) {
    if (!joint?.parent) continue;
    save(joint);
    const basis = joint.parent.getWorldQuaternion(new Q()).invert().multiply(rootQ);
    const delta = new Q().setFromEuler(
      new T.Euler(lean * weight * portion, twist * weight * portion, 0, 'YXZ'),
    );
    joint.quaternion.premultiply(basis.clone().multiply(delta).multiply(basis.invert()));
    joint.updateWorldMatrix(false, true);
  }
  const spanLength = 0.335 - 0.58 * (reach - 0.155);
  if (!sword && bones.lShoulder && bones.lElbow && bones.lHand) {
    // Limit the rear grip to keep the sliding guide hand within its reach.
    const sh = root.worldToLocal(bones.lShoulder.getWorldPosition(new V()));
    const elbow = root.worldToLocal(bones.lElbow.getWorldPosition(new V()));
    const hand = root.worldToLocal(bones.lHand.getWorldPosition(new V()));
    const arm = 0.97 * (sh.distanceTo(elbow) + elbow.distanceTo(hand));
    const guideQ = new Q().setFromRotationMatrix(
      new T.Matrix4().makeBasis(tip.clone().negate(), tangent, tangent.clone().cross(tip)),
    );
    const origin = sh
      .add(palmOffset(bones.lHand, false).applyQuaternion(guideQ))
      .addScaledVector(tip, -spanLength);
    grip.sub(origin).clampLength(0, arm).add(origin);
  }
  // Anchor at the solved palm, even on rigs with shorter forearms.
  const center = (hand: T.Object3D) =>
    root
      .worldToLocal(hand.getWorldPosition(new V()))
      .add(
        palmOffset(hand, false).applyQuaternion(localQ.clone().multiply(hand.getWorldQuaternion(new Q()))),
      );
  for (const left of [false, true]) {
    const [shoulder, elbow, hand] = left
      ? [bones.lShoulder, bones.lElbow, bones.lHand]
      : [bones.rShoulder, bones.rElbow, bones.rHand];
    if (!shoulder || !elbow || !hand) continue;
    const a = save(shoulder),
      b = save(elbow),
      c = save(hand);
    const along = tip.clone().multiplyScalar(left ? -1 : 1);
    const q = new Q().setFromRotationMatrix(
      new T.Matrix4().makeBasis(along, tangent, along.clone().cross(tangent)),
    );
    const counter = left && sword;
    const wrist = counter
      ? new V(-0.36 + 0.14 * twist, h * 0.54, -0.145 + 0.23 * twist)
      : grip
          .clone()
          .addScaledVector(tip, left ? spanLength : 0)
          .sub(palmOffset(hand, false).applyQuaternion(q));
    solveTwoBoneXbotArmIK(
      shoulder,
      elbow,
      hand,
      root.localToWorld(wrist),
      new V(left ? -0.88 : 0.88, -1, 0.18).applyQuaternion(rootQ),
    );
    if (!counter)
      hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rootQ).multiply(q);
    shoulder.quaternion.slerp(a, 1 - weight);
    elbow.quaternion.slerp(b, 1 - weight);
    hand.quaternion.slerp(c, 1 - weight);
    if (left && !sword) {
      for (const digit of hand.children) {
        if (!/(Index|Middle|Ring|Pinky)1$/.test(digit.name)) continue;
        let phalanx: T.Object3D | undefined = digit;
        for (const curl of [0.74, 1.04, 0.64]) {
          if (!phalanx) break;
          save(phalanx);
          phalanx.rotation.x = T.MathUtils.lerp(phalanx.rotation.x, curl, weight);
          phalanx = phalanx.children[0];
        }
      }
    }
    shoulder.updateWorldMatrix(true, true);
    if (!left) grip.copy(center(hand));
    if (left && !sword) {
      const span = center(hand).sub(grip);
      if (span.length() > 0.01)
        tip
          .lerp(
            span.normalize(),
            smooth(weight, 0.84, 1) * Math.min(1, 0.13 / Math.max(0.001, tip.angleTo(span))),
          )
          .normalize();
    }
  }
  const rest = raised ? wardrobeTip : new V(0.08, 0.97, -0.22).normalize();
  cueAnchor.quaternion.setFromUnitVectors(zAxis, rest.clone().negate());
  if (sword) cueAnchor.rotateZ(1.25);
  const back = tip.clone().negate();
  const edge = tangent.clone().projectOnPlane(back).normalize();
  const target = new Q().setFromRotationMatrix(
    new T.Matrix4().makeBasis(edge, back.clone().cross(edge), back),
  );
  cueAnchor.quaternion.slerp(target, weight);
  cueAnchor.position
    .copy(grip)
    .addScaledVector(
      zAxis.clone().applyQuaternion(cueAnchor.quaternion),
      sword ? -1.202 : -1.025 - 0.61 * (reach - 0.155) * weight,
    );
  if (sword) traceCut(rig, t, grip, x, y * h, reach);
  rig.extension.visible = false;
}

// Reconstruct the last 54 ms of the blade path rather than joining frame
// positions with straight lines. The leading edge stays on the solved grip.
const rows = 10;
function makeTrace() {
  const geo = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array(rows * 4 * 3), 3).setUsage(T.DynamicDrawUsage);
  const colours: number[] = [],
    indices: number[] = [];
  for (let i = 0; i < rows; i++) {
    const fade = (1 - i / (rows - 1)) ** 2;
    colours.push(
      1,
      0.02,
      0.01,
      0,
      1,
      0.035,
      0.015,
      0.32 * fade,
      1,
      0.62,
      0.46,
      0.83 * fade,
      1,
      0.18,
      0.05,
      0,
    );
    for (let j = 0; j < 3 && i > 0; j++) {
      const n = i * 4 + j;
      indices.push(n - 4, n, n + 1, n - 4, n + 1, n - 3);
    }
  }
  geo.setAttribute('position', positions);
  geo.setAttribute('color', new T.Float32BufferAttribute(colours, 4));
  geo.setIndex(indices);
  const mesh = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
    }),
  );
  mesh.frustumCulled = false;
  mesh.name = 'KatanaSweep';
  return mesh;
}
const traces = new WeakMap<ChampionRig, ReturnType<typeof makeTrace>>();
export function clearCut(rig: ChampionRig, dispose = false) {
  const mesh = traces.get(rig);
  if (!mesh) return;
  mesh.visible = false;
  if (dispose) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    traces.delete(rig);
  }
}
function traceCut(rig: ChampionRig, t: number, palm: T.Vector3, x: number, y: number, reach: number) {
  const start = t < 0.81 ? 0.6 : t < 1.14 ? 0.81 : 1.14;
  const end = start === 0.6 ? 0.76 : start === 0.81 ? 0.96 : 1.29;
  if (t <= start || t >= end + 0.054) {
    clearCut(rig);
    return;
  }
  let mesh = traces.get(rig);
  if (!mesh) {
    mesh = makeTrace();
    traces.set(rig, mesh);
    rig.root.add(mesh);
  }
  mesh.visible = true;
  mesh.material.opacity = 1 - smooth(t, end, end + 0.054);
  const pos = mesh.geometry.attributes.position;
  for (let i = 0; i < rows; i++) {
    const [, yaw, pitch, hx, hy, r] = cutAt(Math.max(start, t - (0.054 * i) / (rows - 1)));
    const c = Math.cos(pitch);
    for (const [j, length] of [0.39, 1.03, 1.164, 1.197].entries()) {
      pos.setXYZ(
        i * 4 + j,
        palm.x + hx - x + length * Math.sin(yaw) * c,
        palm.y + hy * rig.info.heightMeters - y + length * Math.sin(pitch),
        palm.z + reach - r - length * Math.cos(yaw) * c,
      );
    }
  }
  pos.needsUpdate = true;
}
