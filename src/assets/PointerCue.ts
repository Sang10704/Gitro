import * as THREE from 'three';

import { count, packed } from './PointerHand.generated';

// One shared indexed mesh. Coordinates are in 10 µm units relative to the tip.
function loadHand() {
  const data = Uint8Array.from(atob(packed), c => c.charCodeAt(0));
  const view = new DataView(data.buffer);
  const position = new Float32Array(count*3);
  const normal = new Int8Array(count*3);
  const color = new Uint8Array(count*3);
  for (let i=0;i<count;i++) {
    for (let j=0;j<3;j++) {
      position[3*i+j] = view.getInt16(10*i+2*j,true)*.00001;
      normal[3*i+j] = view.getInt8(10*i+6+j);
      color[3*i+j] = data[10*i+9];
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position',new THREE.BufferAttribute(position,3));
  mesh.setAttribute('normal',new THREE.BufferAttribute(normal,3,true));
  mesh.setAttribute('color',new THREE.BufferAttribute(color,3,true));
  mesh.setIndex(new THREE.BufferAttribute(new Uint16Array(data.buffer,count*10),1));
  return mesh;
}

// Shifts (metres, toward the butt) of the four tubes and the hand when collapsed.
export const POINTER_RETRACTED_SHIFTS = [.318, .63, .942, 1.0755, 1.0755];

let cachedHand: THREE.BufferGeometry | undefined;

/** Playing tip at the origin; the butt extends along +Z to z = 1.4755 m. */
export function buildPointerCue(envMap?: THREE.Texture | null): THREE.Group {
  const root = new THREE.Group();
  root.name = 'PointerCue';
  const plastic = new THREE.MeshPhysicalMaterial({
    color: 0x80c9dc,
    vertexColors: true,
    roughness: 0.36,
    metalness: 0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.28,
    envMap: envMap ?? null,
    envMapIntensity: 0.8,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0xe1e7e9,
    metalness: 0.96,
    roughness: 0.13,
    envMap: envMap ?? null,
    envMapIntensity: 1.15,
  });

  // One sculpted mesh for fist, fingers, thumb and wrist rim.
  cachedHand ??= loadHand();
  const hand = new THREE.Mesh(cachedHand, plastic);
  hand.name = 'PointerHand';
  root.add(hand);

  const grip = new THREE.Group();
  grip.name = 'PointerHandle';
  root.add(grip);
  const matte = plastic.clone();
  matte.vertexColors = false;
  matte.roughness = .69;
  matte.clearcoat = .08;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.245, 40), matte);
  handle.rotation.x = Math.PI / 2;
  handle.position.z = 1.335;
  grip.add(handle);
  const butt = new THREE.Mesh(new THREE.SphereGeometry(0.018, 32, 20), matte);
  butt.position.z = 1.4575;
  grip.add(butt);
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.0172, 0.0018, 12, 40), matte);
  mouth.position.z = 1.218;
  grip.add(mouth);

  // Each tube is its own group so it can slide independently.
  const tubes = [
    [0.88, 1.23, 0.012],
    [0.56, 0.91, 0.0098],
    [0.24, 0.59, 0.0076],
    [0.093, 0.27, 0.0056],
  ];
  tubes.forEach(([start, end, radius], i) => {
    const segment = new THREE.Group();
    segment.name = `TelescopicSegment${i + 1}`;
    root.add(segment);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, end - start, 32), steel);
    tube.rotation.x = Math.PI / 2;
    tube.position.z = (start + end) / 2;
    tube.name = 'Sleeve';
    tube.userData.start = start;
    segment.add(tube);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.1, radius * 1.1, 0.007, 32), steel);
    collar.rotation.x = Math.PI / 2;
    collar.position.z = start + 0.0035;
    segment.add(collar);
  });
  return root;
}

/** extend = 1 is ready to play (1.4755 m); 0 is the collapsed pointer (0.40 m). */
export function setPointerExtension(cue: THREE.Object3D, extend: number) {
  const t = THREE.MathUtils.clamp(extend, 0, 1);
  if (cue.userData.pointerExtension === t) return;
  cue.userData.pointerExtension = t;
  const eased = t * t * (3 - 2 * t);
  const hand = cue.getObjectByName('PointerHand');
  if (hand) hand.position.z = POINTER_RETRACTED_SHIFTS[4] * (1 - eased);
  for (let i = 0; i < 4; i++) {
    const segment = cue.getObjectByName(`TelescopicSegment${i + 1}`);
    if (!segment) continue;
    segment.position.z = POINTER_RETRACTED_SHIFTS[i] * (1 - eased);
    // Only the exposed sleeve shortens. Collars keep their original thickness.
    const tube = segment.getObjectByName('Sleeve') as THREE.Mesh<THREE.CylinderGeometry>;
    const length = tube.geometry.parameters.height;
    const start: number = tube.userData.start;
    const visible = Math.min(length, 1.448 - segment.position.z - start);
    tube.scale.y = visible / length;
    tube.position.z = start + visible / 2;
  }
}
