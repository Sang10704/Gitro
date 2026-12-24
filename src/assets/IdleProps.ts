import * as T from 'three';
import type { ChampionRig } from './AssetLoader';
import { bendPoint } from './AnglerCue';
import { palmOffset, solveTwoBoneXbotArmIK, wardrobeTip } from './MixamoRetargeter';

const V = T.Vector3,
  Q = T.Quaternion,
  smooth = T.MathUtils.smoothstep;
const up = new V(0, 1, 0),
  axis = new V(0, 0, 1);
const beat = (t: number, start: number, peak: number, end: number) =>
  smooth(t, start, peak) * (1 - smooth(t, peak, end));
const shots = [1.35, 1.65, 1.95, 2.69, 2.99];
const catches = [3.25];
export type IdleSound = (kind: 'recon' | 'angler') => void;

// A single view-facing sheet follows the projected barrel axis. Noise
// breaks up the hot core and drifts upward after the light goes out.
const flashPlane = new T.PlaneGeometry(0.32, 0.41);
function muzzle() {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: T.DoubleSide,
    uniforms: { age: { value: 0 }, seed: { value: 0 } },
    vertexShader: `
     varying vec2 p;
     void main(){
       vec4 base=modelViewMatrix*vec4(0.,0.,0.,1.);
       vec2 dir=modelViewMatrix[2].xy;
       dir=normalize(dir+vec2(0.,.0001));
       p=vec2(position.x,position.y+.125);
       base.xy+=dir*p.y+vec2(dir.y,-dir.x)*p.x;
       gl_Position=projectionMatrix*base;
     }`,
    fragmentShader: `
     varying vec2 p;
     uniform float age,seed;
     float hash(vec2 q){return fract(sin(dot(q,vec2(41.13,73.71)))*4375.127);}
     float noise(vec2 q){
       vec2 k=floor(q),f=fract(q);
       f=f*f*(3.-2.*f);
       return mix(mix(hash(k),hash(k+vec2(1,0)),f.x),mix(hash(k+vec2(0,1)),hash(k+vec2(1)),f.x),f.y);
     }
     void main(){
       vec2 st=vec2(p.x,p.y-age*.46)*25.+seed;
       float n=noise(st)*.55+noise(st*2.4)*.3+noise(st*6.8)*.15;
       float y=p.y;
       float x=p.x+(n-.5)*(.016+max(y,0.)*.29);
       float d=length(vec2(x*1.4,y-.018));
       float flare=exp(-d*26.)*.8;
       float w=.014+max(y,0.)*.5;
       float jet=(1.-smoothstep(.12,1.,abs(x)/w))*smoothstep(-.003,.01,y);
       float f=jet*(1.-smoothstep(.038,.18,y+(n-.5)*.19))*(.4+n);
       float core=exp(-abs(x)*105.)*(1.-smoothstep(.012,.102,y))*smoothstep(-.006,.012,y);
       float hot=(1.-smoothstep(.012,.092,age))*(flare+f+core);
       float smokeDist=length(vec2(p.x+.024*sin(age*9.)+(n-.5)*.074,(y-.058-age*.31)*.69));
       float smoke=(1.-smoothstep(.0,.043+age*.13,smokeDist))*smoothstep(.24,.75,n)
          *smoothstep(.015,.08,age)*(1.-smoothstep(.11,.55,age))*.51;
       vec3 fire=mix(vec3(1.,.22,.025),vec3(1.,.94,.7),smoothstep(.33,1.25,hot));
       float fade=smoothstep(-.079,-.023,y)*(1.-smoothstep(.23,.328,y))
                    *(1.-smoothstep(.10,.159,abs(p.x)));
       gl_FragColor=vec4(mix(vec3(.49,.54,.59),fire,min(hot*4.,1.)),fade*min(smoke+hot,1.));
       #include <colorspace_fragment>
     }`,
  });
  const mesh = new T.Mesh(flashPlane, material);
  mesh.frustumCulled = false;
  return mesh;
}

function scales() {
  const data = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const row = Math.floor(y / 16);
      const u = (((x + (row % 2) * 8) % 16) - 8) / 8;
      const v = (y % 16) / 16;
      const arc = v + 0.4 * u * u;
      const value = row < 4 || row > 13 ? 248 : arc > 0.92 && arc < 1.03 ? 172 : Math.floor(210 + 40 * v);
      data.set([value, value, value, 255], (y * 256 + x) * 4);
    }
  const map = new T.DataTexture(data, 256, 256);
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}
const sphere = new T.SphereGeometry(1, 14, 10);
const tube = new T.CylinderGeometry(1, 1, 1, 6);

const fire = new T.MeshBasicMaterial({
  color: 0xff9028,
  transparent: true,
  opacity: 0.65,
  blending: T.AdditiveBlending,
  depthWrite: false,
});
const water = new T.MeshBasicMaterial({
  color: 0xa5efff,
  transparent: true,
  opacity: 0.73,
  depthWrite: false,
});
const wire = new T.MeshBasicMaterial({ color: 0x87cbbf });
const silver = new T.MeshStandardMaterial({ color: 0xe2b05b, roughness: 0.36, metalness: 0.28 });
const black = new T.MeshBasicMaterial({ color: 0x141d23 });
const fin = new T.MeshStandardMaterial({ color: 0xd46c2a, side: T.DoubleSide });
function oval(
  parent: T.Object3D,
  material: T.Material,
  x: number,
  y: number,
  z: number,
  a: number,
  b: number,
  c: number,
) {
  const part = new T.Mesh(sphere, material);
  part.position.set(x, y, z);
  part.scale.set(a, b, c);
  parent.add(part);
  return part;
}
function finShape(coords: number[][]) {
  const shape = new T.Shape(coords.map(([x, y]) => new T.Vector2(x, y)));
  return new T.ShapeGeometry(shape);
}
// A hanging carp with a bronze dorsal surface, cream belly and forked tail.
function carp() {
  const fish = new T.Group();
  fish.name = 'Carp';
  const rings = [
    [0, 0.013],
    [-0.044, 0.042],
    [-0.1, 0.071],
    [-0.19, 0.09],
    [-0.28, 0.082],
    [-0.39, 0.045],
    [-0.45, 0.021],
  ];
  const geo = new T.LatheGeometry(
    rings.map(([y, r]) => new T.Vector2(r, y)),
    24,
  ).scale(1, 1, 0.64);
  const colors = [],
    pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const color = new T.Color(0xffe1aa)
      .lerp(new T.Color(0xc68437), smooth(pos.getX(i), -0.06, 0.005))
      .lerp(new T.Color(0x314743), smooth(pos.getX(i), 0.01, 0.085));
    colors.push(color.r, color.g, color.b);
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  fish.add(
    new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        map: scales(),
        vertexColors: true,
        side: T.DoubleSide,
        roughness: 0.42,
        metalness: 0.24,
      }),
    ),
  );
  oval(fish, silver, 0, 0, 0, 0.017, 0.009, 0.015);
  const tail = new T.Mesh(
    finShape([
      [-0.022, 0],
      [-0.095, -0.128],
      [0, -0.081],
      [0.095, -0.128],
      [0.022, 0],
    ]),
    fin,
  );
  tail.name = 'Tail';
  tail.position.y = -0.445;
  fish.add(tail);
  fish.add(
    new T.Mesh(
      finShape([
        [0.068, -0.132],
        [0.134, -0.197],
        [0.065, -0.33],
        [0.048, -0.3],
      ]),
      fin,
    ),
  );
  for (const s of [-1, 1]) {
    oval(fish, silver, 0.012, -0.061, s * 0.034, 0.016, 0.016, 0.008);
    oval(fish, black, 0.012, -0.061, s * 0.041, 0.009, 0.009, 0.004);
    const flipper = new T.Mesh(
      finShape([
        [0, 0],
        [-0.043, -0.09],
        [-0.054, -0.036],
      ]),
      fin,
    );
    flipper.position.set(-0.011, -0.122, s * 0.046);
    flipper.rotation.y = s * 0.72;
    fish.add(flipper);
  }
  return fish;
}
let fishTemplate: T.Group | undefined;
function makeProps(rod: boolean) {
  const group = new T.Group();
  group.name = rod ? 'AnglerAction' : 'ReconAction';
  const effect = new T.Group();
  group.add(effect);
  const line = new T.Mesh(tube, wire);
  line.visible = rod;
  group.add(line);
  let tail: T.Object3D | undefined;
  const flash = rod ? undefined : muzzle();
  if (rod) {
    const fish = (fishTemplate ??= carp()).clone();
    tail = fish.getObjectByName('Tail');
    effect.add(fish);
  } else {
    effect.add(flash!);
  }
  const drops = Array.from({ length: rod ? 12 : 6 }, () =>
    oval(group, rod ? water : fire, 0, 0, 0, 0.004, 0.009, 0.004),
  );
  return { group, effect, tail, drops, line, rod, flash, previous: -1 };
}
type Props = ReturnType<typeof makeProps>;
const cache = new WeakMap<ChampionRig, Props>();
function bend(rig: ChampionRig, weight: number) {
  rig.cueSlot.children[0]?.traverse((child) => {
    if (child instanceof T.Mesh && child.morphTargetInfluences) child.morphTargetInfluences[0] = weight;
  });
}
export function clearProps(rig: ChampionRig, dispose = false) {
  const fx = cache.get(rig);
  if (!fx) return;
  if (fx.rod && fx.group.visible) bend(rig, 0);
  fx.group.visible = false;
  fx.previous = -1;
  if (dispose) {
    fx.flash?.material.dispose();
    fx.group.removeFromParent();
    cache.delete(rig);
  }
}

export function playCueAction(
  rig: ChampionRig,
  t: number,
  save: (joint: T.Object3D) => T.Quaternion,
  sound?: IdleSound,
) {
  const { root, bones, cueAnchor } = rig;
  const rod = rig.cueId === 'angler';
  let fx = cache.get(rig);
  if (!fx || fx.rod !== rod) {
    clearProps(rig, true);
    fx = makeProps(rod);
    cache.set(rig, fx);
    root.add(fx.group);
  }
  fx.group.visible = true;
  const weight = smooth(t, 0, 0.87) * (1 - smooth(t, rod ? 5.02 : 3.52, rod ? 6.25 : 4.65));
  let elapsed = 9;
  for (const at of rod ? catches : shots) {
    if (t < at) break;
    elapsed = t - at;
    if (fx.previous < at && elapsed < 0.15) sound?.(rod ? 'angler' : 'recon');
  }
  fx.previous = t;
  const kick = beat(elapsed, 0, 0.038, 0.24);
  const pull =
    beat(t, 0.92, 1.49, 2.16) +
    beat(t, 2.09, 2.76, 3.25) * 0.74 +
    smooth(t, 3.13, 3.77) * (1 - smooth(t, 4.86, 5.55));
  const tension =
    beat(t, 0.69, 1.28, 2.16) * 0.73 + beat(t, 2, 2.55, 3.26) * 0.94 + beat(t, 3.03, 3.46, 4.16) * 0.75;
  const swing = rod ? Math.sin(t * 11) * 0.035 * tension : 0;
  const h = rig.info.heightMeters;
  const load = rod ? weight * (0.12 + 0.88 * pull) : 0;
  const strain = rod ? weight * (0.82 * pull + 0.18 * tension) : 0;
  const tipDir = rod
    ? new V(0.34 + swing, 0.21 + 0.77 * pull, -0.82 + 0.47 * pull).normalize()
    : new V(0.2, 0.94 + kick * 0.09, -0.37 + kick * 0.14).normalize();
  const grip = rod
    ? new V(0.058, h * (0.494 + pull * 0.104), -0.445 + 0.163 * strain)
    : new V(0.079, h * 0.6 - kick * 0.043, -0.335 + kick * 0.032);
  const dir = tipDir.clone().negate();
  const target = new Q().setFromUnitVectors(axis, dir);
  if (rod) {
    // Bend toward the water, in the plane of the cast.
    const x = new V(0, -1, 0).projectOnPlane(dir).normalize();
    target.setFromRotationMatrix(new T.Matrix4().makeBasis(x, dir.clone().cross(x), dir));
  } else target.multiply(new Q().setFromAxisAngle(axis, 0.9));
  const rest = new Q().setFromUnitVectors(axis, wardrobeTip.clone().negate());
  if (!rod) rest.multiply(new Q().setFromAxisAngle(axis, 1.25));
  cueAnchor.quaternion.copy(rest).slerp(target, weight);
  const rootQ = root.getWorldQuaternion(new Q());
  const inv = rootQ.clone().invert();
  const head = bones.head!;
  save(head);
  head.rotateX(weight * (rod ? 0.19 + 0.22 * strain - 0.20 * beat(t, 3.22, 3.97, 5.28) : -0.55 - 0.05 * kick));
  head.rotateY(weight * (rod ? -0.32 : -0.2));
  if (rod && load > 0) {
    // Capture planted feet before shifting the hips. Solve the knees
    // toward the toes and restore each ankle's world orientation.
    const legs = [
      [bones.lHip, bones.lKnee, bones.lFoot, -1],
      [bones.rHip, bones.rKnee, bones.rFoot, 1],
    ] as const;
    root.updateMatrixWorld(true);
    const anchors = legs.map(
      ([, , foot]) => foot && ([foot.getWorldPosition(new V()), foot.getWorldQuaternion(new Q())] as const),
    );
    rig.modelHolder.position.y -= h * (0.035 * weight + 0.046 * load);
    rig.modelHolder.position.z += h * (0.047 * weight - 0.051 * load);
    rig.modelHolder.updateMatrixWorld(true);
    legs.forEach(([hip, knee, foot, side], i) => {
      const anchor = anchors[i];
      if (!hip || !knee || !foot || !anchor) return;
      const a = save(hip),
        b = save(knee),
        c = save(foot);
      solveTwoBoneXbotArmIK(hip, knee, foot, anchor[0], new V(side * 0.38, 0, -1).applyQuaternion(rootQ));
      foot.quaternion.copy(knee.getWorldQuaternion(new Q()).invert()).multiply(anchor[1]);
      const blend = smooth(weight, 0, 0.45);
      hip.quaternion.slerp(a, 1 - blend);
      knee.quaternion.slerp(b, 1 - blend);
      foot.quaternion.slerp(c, 1 - blend);
    });
    const angle = weight * (-0.14 + 0.71 * strain + 0.025 * tension * Math.sin(16 * t));
    for (const [spine, ratio] of [
      [bones.spine1, 0.58],
      [bones.spine2, 0.3],
      [bones.spine3, 0.12],
    ] as const) {
      if (!spine?.parent) continue;
      save(spine);
      const localAxis = new V(1, 0, 0)
        .applyQuaternion(rootQ)
        .applyQuaternion(spine.parent.getWorldQuaternion(new Q()).invert());
      spine.quaternion.premultiply(new Q().setFromAxisAngle(localAxis, angle * ratio));
      spine.updateMatrixWorld(true);
    }
  } else if (!rod && bones.spine2) {
    const back = bones.spine2;
    save(back);
    back.rotateX(weight * (-0.12 - kick * 0.046));
    back.rotateY(weight * 0.09);
    back.updateWorldMatrix(true, true);
  }
  for (const left of [false, true]) {
    const [shoulder, elbow, hand] = left
      ? [bones.lShoulder, bones.lElbow, bones.lHand]
      : [bones.rShoulder, bones.rElbow, bones.rHand];
    if (!shoulder || !elbow || !hand) continue;
    const x = tipDir.clone().multiplyScalar(left ? -1 : 1);
    const y = new V(0, 0, -1)
      .cross(x)
      .normalize()
      .multiplyScalar(left ? -1 : 1);
    const q = new Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, x.clone().cross(y)));
    const wrist = grip
      .clone()
      .addScaledVector(tipDir, left ? (rod ? 0.257 : 0.233) : 0)
      .sub(palmOffset(hand, false).applyQuaternion(q));
    const a = save(shoulder),
      b = save(elbow),
      c = save(hand);
    solveTwoBoneXbotArmIK(
      shoulder,
      elbow,
      hand,
      root.localToWorld(wrist),
      new V(left ? -0.9 : 0.9, -1, 0.15).applyQuaternion(rootQ),
    );
    hand.quaternion.copy(elbow.getWorldQuaternion(new Q()).invert()).multiply(rootQ).multiply(q);
    for (const [joint, base] of [
      [shoulder, a],
      [elbow, b],
      [hand, c],
    ] as const)
      joint.quaternion.slerp(base, 1 - weight);
    if (left)
      for (const digit of hand.children) {
        if (!/(Index|Middle|Ring|Pinky)1$/.test(digit.name)) continue;
        let finger: T.Object3D | undefined = digit;
        for (const curl of [0.68, 0.96, 0.53]) {
          if (!finger) break;
          save(finger);
          finger.rotation.x += (curl - finger.rotation.x) * weight;
          finger = finger.children[0];
        }
      }
    shoulder.updateMatrixWorld(true);
  }
  const handCenter = (hand: T.Object3D) =>
    root
      .worldToLocal(hand.getWorldPosition(new V()))
      .add(palmOffset(hand, false).applyQuaternion(inv.clone().multiply(hand.getWorldQuaternion(new Q()))));
  const palm = handCenter(bones.rHand!);
  // Adapt to different arm spans without moving the rear hand or twisting the reel.
  if (weight > 0.8 && bones.lHand) {
    const span = handCenter(bones.lHand).sub(palm).normalize();
    const correction = new Q().setFromUnitVectors(tipDir, span);
    const strength = smooth(weight, 0.8, 1) * Math.min(1, 0.22 / Math.max(0.001, tipDir.angleTo(span)));
    const adjust = new Q().slerp(correction, strength);
    cueAnchor.quaternion.premultiply(adjust);
    tipDir.applyQuaternion(adjust);
  }
  cueAnchor.position
    .copy(palm)
    .addScaledVector(
      axis.clone().applyQuaternion(cueAnchor.quaternion),
      -(0.975 + (rod ? 0.172 * weight : 0)),
    );
  rig.extension.visible = false;
  if (rod) {
    bend(rig, tension);
    const guide = new V(0.012, 0, 0.086);
    guide
      .lerp(bendPoint(guide.clone()), tension)
      .applyQuaternion(cueAnchor.quaternion)
      .add(cueAnchor.position);
    const catchLift = smooth(t, 3.05, 3.78) * (1 - smooth(t, 4.86, 5.5));
    const end = guide
      .clone()
      .add(
        new V(
          0.12 * catchLift + 0.068 * Math.sin(6 * t),
          -0.49 - 1.21 * (1 - catchLift),
          -0.07 + 0.078 * Math.sin(t * 5),
        ),
      );
    end.y = Math.max(0.04, end.y);
    const lineWeight = smooth(t, 0.58, 1) * (1 - smooth(t, 5.5, 5.98));
    end.lerp(guide, 1 - lineWeight);
    fx.line.visible = lineWeight > 0;
    fx.line.position.lerpVectors(guide, end, 0.5);
    fx.line.scale.set(0.00125, guide.distanceTo(end), 0.00125);
    fx.line.quaternion.setFromUnitVectors(up, end.clone().sub(guide).normalize());
    fx.effect.visible = catchLift > 0;
    fx.effect.position.copy(end);
    fx.effect.scale.setScalar(smooth(catchLift, 0, 0.52));
    fx.effect.rotation.set(
      0.13 * Math.cos(14 * t),
      0.28 + 0.41 * Math.sin(t * 6),
      0.32 * Math.sin(t * 9) + 0.14,
    );
    fx.tail!.rotation.set(0.92 * Math.sin(19 * t), 0, 0.53 * Math.sin(13 * t));
    fx.drops.forEach((p, i) => {
      const age = t - 3.23 - i * 0.049;
      p.visible = age >= 0 && age < 0.69;
      p.position.set(
        end.x + 0.39 * age * Math.sin(i * 7),
        0.33 + age * (1.36 + i * 0.07) - 4.6 * age * age,
        end.z + 0.5 * age * Math.cos(i * 7),
      );
      p.visible = p.visible && p.position.y > 0;
    });
  } else {
    const origin = cueAnchor.position;
    fx.effect.visible = elapsed < 0.55;
    fx.flash!.material.uniforms.age.value = elapsed;
    fx.flash!.material.uniforms.seed.value = Math.floor((t - elapsed) * 100);
    fx.effect.position.copy(origin);
    fx.effect.scale.setScalar(0.97 + 0.16 * Math.cos(Math.round((t - elapsed) * 100)));
    fx.effect.quaternion.setFromUnitVectors(axis, tipDir);

    fx.drops.forEach((p, i) => {
      p.visible = elapsed < 0.19;
      p.position.copy(origin).addScaledVector(tipDir, elapsed * (0.66 + 0.13 * i));
      p.position.x += elapsed * 0.54 * Math.sin(i * 5);
      p.position.z += elapsed * 0.54 * Math.cos(i * 5);
      p.scale.set(0.0013, 0.009, 0.0013).multiplyScalar(1 - smooth(elapsed, 0, 0.15));
      p.quaternion.setFromUnitVectors(up, p.position.clone().sub(origin).normalize());
    });
  }
}
