import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ChampionRig } from './AssetLoader';
import { wardrobeTip, palmOffset, solveTwoBoneXbotArmIK } from './MixamoRetargeter';

const smooth = T.MathUtils.smoothstep;
const V = T.Vector3,
  Q = T.Quaternion;
const mouthZ = 0.99,
  gripZ = 1.29;

// Local +Z goes from tip to butt. Each moving part shares one material
// and one draw call, including the chased brass and the coiled cord.
export function buildDongSon() {
  const root = new T.Group();
  const mat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.14,
    side: T.DoubleSide,
  });
  const pieces: T.BufferGeometry[] = [];
  function add(g: T.BufferGeometry, color: number) {
    const c = new T.Color(color),
      rgb = [];
    const wood = color === 0xc38a32 || color === 0xe1ac58 || color === 0xedc581;
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const angle = Math.atan2(pos.getY(i), pos.getX(i));
      const grain = wood
        ? 1 + 0.044 * Math.cos(13 * angle) + 0.028 * Math.sin(7 * angle + 0.3 * pos.getZ(i))
        : 1;
      rgb.push(c.r * grain, c.g * grain, c.b * grain);
    }
    g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
    pieces.push(g);
  }
  function finish(name: string) {
    const mesh = new T.Mesh(mergeGeometries(pieces), mat);
    mesh.name = name;
    pieces.length = 0;
    root.add(mesh);
    return mesh;
  }
  const brass = 0xda9843,
    light = 0xffd37b,
    umber = 0x603718;
  function lathe(rows: number[][], color: number) {
    add(
      new T.LatheGeometry(
        rows.map(([z, r]) => new T.Vector2(r, z)),
        32,
      ).rotateX(Math.PI / 2),
      color,
    );
  }
  function band(z: number, len: number, r: number, color: number) {
    lathe(
      [
        [z, r - 0.001],
        [z + 0.001, r],
        [z + len - 0.001, r],
        [z + len, r - 0.001],
      ],
      color,
    );
  }
  lathe(
    [
      [0.99, 0.012],
      [0.99, 0.018],
      [1.005, 0.019],
      [1.17, 0.0205],
      [1.42, 0.022],
      [1.46, 0.021],
    ],
    0xc38a32,
  );
  lathe(
    [
      [0.99, 0.012],
      [1.03, 0.012],
      [1.03, 0],
    ],
    0x211516,
  );
  for (const z of [1.105, 1.244]) {
    const r = z < 1.2 ? 0.0205 : 0.0216;
    band(z - 0.005, 0.01, r + 0.001, 0x896022);
    band(z - 0.003, 0.003, r + 0.0016, 0xeeb559);
    band(z, 0.002, r + 0.0013, umber);
  }
  for (const [z, len, r] of [
    [0.99, 0.035, 0.0205],
    [1.364, 0.076, 0.023],
  ]) {
    band(z, len, r, brass);
    for (const t of [0.08, 0.21, 0.79, 0.92]) band(z + t * len, 0.002, r + 0.0005, t > 0.5 ? light : umber);
    for (let i = 0; i < 28; i++) {
      const a = (i * Math.PI) / 14;
      add(
        new T.BoxGeometry(0.002, 0.001, len * 0.36)
          .rotateY(i % 2 ? 0.27 : -0.27)
          .translate(0, r, z + len * 0.5)
          .rotateZ(a),
        umber,
      );
    }
  }
  for (let i = 0; i < 8; i++)
    add(
      new T.TorusGeometry(0.0218, 0.0024, 6, 28).translate(0, 0, 1.327 + 0.0048 * i),
      i % 2 ? 0xa9321c : 0x842317,
    );
  lathe(
    [
      [1.434, 0.021],
      [1.44, 0.023],
      [1.465, 0.023],
      [1.47, 0.018],
      [1.47, 0],
    ],
    0x251e21,
  );
  for (const sign of [-1, 1]) {
    add(
      new T.CylinderGeometry(0.018, 0.018, 0.003, 32).rotateZ(Math.PI / 2).translate(sign * 0.022, 0, 1.402),
      umber,
    );
    add(
      new T.TorusGeometry(0.017, 0.001, 6, 24).rotateY(Math.PI / 2).translate(sign * 0.024, 0, 1.402),
      light,
    );
    for (let i = 0; i < 16; i++)
      add(
        new T.ConeGeometry(0.002, 0.014, 4)
          .translate(0, 0.008, 0)
          .rotateX((i * Math.PI) / 8)
          .translate(sign * 0.024, 0, 1.402),
        light,
      );
  }
  finish('DongSon');
  for (let i = 0; i < 3; i++) {
    const a = i * 0.33,
      r = 0.006 + i * 0.002;
    const start = i ? a : 0.024;
    lathe(
      [
        [start, r],
        [a + 0.33, r + 0.002],
      ],
      i === 2 ? 0xe1ac58 : 0xedc581,
    );
    if (!i) {
      lathe(
        [
          [0, 0],
          [0, 0.005],
          [0.005, 0.006],
        ],
        0x2686b8,
      );
      band(0.005, 0.019, 0.0064, 0xffe9c7);
    } else band(start, 0.004, r + 0.00045, umber);
    finish('Telescopic' + i);
  }
  add(new T.CylinderGeometry(0.009, 0.006, 0.021, 16).translate(0, 0.009, 0), brass);
  add(new T.CylinderGeometry(0.015, 0.008, 0.012, 24).translate(0, 0.023, 0), light);
  add(new T.CylinderGeometry(0.012, 0.012, 0.001, 20).translate(0, 0.029, 0), 0x451d12);
  const bowl = finish('PipeBowl');
  bowl.position.set(0, 0.017, 1.402);
  bowl.scale.setScalar(0.001);
  bowl.visible = false;
  return root;
}

export function retractPipe(cue: T.Object3D, t: number) {
  let shift = 0;
  for (let i = 2; i >= 0; i--) {
    const part = cue.getObjectByName('Telescopic' + i)!;
    shift += 0.33 * smooth(t, i * 0.25, i * 0.25 + 0.5);
    part.position.z = shift;
    part.visible = part.position.z + i * 0.33 < mouthZ - 0.0001;
  }
  const bowl = cue.getObjectByName('PipeBowl')!;
  const open = smooth(t, 0.72, 1);
  bowl.visible = open > 0;
  bowl.rotation.x = (1 - open) * 1.45;
  bowl.scale.setScalar(Math.max(0.001, open));
  return bowl;
}

export function pipePose(
  rig: ChampionRig,
  t: number,
  mouth: T.Vector3,
  rootQ: T.Quaternion,
  save: (b: T.Object3D) => T.Quaternion,
  wardrobe: boolean,
) {
  const { root, bones, cueAnchor } = rig;
  const cue = rig.cueSlot.children[0];
  const fold = smooth(t, 0, 0.85) * (1 - smooth(t, 3.75, 4.6));
  const lift = smooth(t, 0.62, 1.55) * (1 - smooth(t, 2.3, 3.72));
  const bowl = retractPipe(cue, fold);
  const carry = wardrobe ? wardrobeTip.clone().negate() : new V(-0.08, -0.97, 0.22).normalize();
  const axis = new V(0.31, -0.61, -0.73).normalize();
  const right = bones.rHand!;
  const inv = rootQ.clone().invert();
  const palm = (hand: T.Object3D) =>
    root
      .worldToLocal(hand.getWorldPosition(new V()))
      .add(palmOffset(hand, false).applyQuaternion(inv.clone().multiply(hand.getWorldQuaternion(new Q()))));
  for (const left of [false, true]) {
    const [upper, elbow, hand] = left
      ? [bones.lShoulder, bones.lElbow, bones.lHand]
      : [bones.rShoulder, bones.rElbow, right];
    if (!upper || !elbow || !hand) continue;
    const x = axis.clone().multiplyScalar(left ? 1 : -1);
    const y = new V(0, 1, 0)
      .cross(x)
      .normalize()
      .multiplyScalar(left ? 1 : -1);
    const z = x.clone().cross(y);
    const q = new Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
    const target = mouth
      .clone()
      .addScaledVector(axis, left ? 0.125 : gripZ - mouthZ)
      .sub(palmOffset(hand, false).applyQuaternion(q));
    const a = save(upper),
      b = save(elbow),
      c = save(hand);
    solveTwoBoneXbotArmIK(
      upper,
      elbow,
      hand,
      root.localToWorld(target),
      new V(left ? -0.72 : 0.72, -1, -0.28).applyQuaternion(rootQ),
    );
    hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rootQ).multiply(q);
    for (const [bone, base] of [
      [upper, a],
      [elbow, b],
      [hand, c],
    ] as const)
      bone.quaternion.slerp(base, 1 - lift);
    for (const joint of hand.children) {
      if (!/(Index|Middle|Ring|Pinky)1$/.test(joint.name)) continue;
      let finger: T.Object3D | undefined = joint;
      for (const curl of [0.67, 0.92, 0.51]) {
        if (!finger) break;
        save(finger);
        finger.rotation.x += lift * (curl - finger.rotation.x);
        finger = finger.children[0];
      }
    }
    upper.updateMatrixWorld(true);
  }
  const dir = carry.lerp(axis, lift).normalize();
  const up = new V(0, 1, 0);
  const across = up.clone().cross(dir).normalize();
  cueAnchor.quaternion
    .setFromUnitVectors(new V(0, 0, 1), dir)
    .slerp(
      new Q().setFromRotationMatrix(new T.Matrix4().makeBasis(across, dir.clone().cross(across), dir)),
      lift,
    );
  cueAnchor.position
    .copy(palm(right))
    .addScaledVector(dir, -T.MathUtils.lerp(0.9, gripZ, fold))
    .lerp(mouth.clone().addScaledVector(dir, -mouthZ), lift);
  rig.extension.visible = false;
  root.updateMatrixWorld(true);
  return root.worldToLocal(bowl.localToWorld(new V(0, 0.029, 0)));
}
