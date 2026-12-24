import * as THREE from 'three';

type Cm = [number, number, number];
type Sdf = (x: number, y: number, z: number) => number;

// Hand sculpting uses centimetres: +X right, +Y palm/front, +Z toward the butt.
// The index fingertip surface is exactly at (0, 0, 0).
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
function segment(x: number, y: number, z: number, a: Cm, b: Cm, ra: number, rb = ra) {
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}
function roundBox(x: number, y: number, z: number, c: Cm, half: Cm, r: number) {
  const qx = Math.abs(x - c[0]) - (half[0] - r);
  const qy = Math.abs(y - c[1]) - (half[1] - r);
  const qz = Math.abs(z - c[2]) - (half[2] - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  return outside + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// Moulded cap. The contact hemisphere and the wrist socket share the shaft axis.
function handSdf(x: number, y: number, z: number) {
  const index = segment(x,y,z,[0,0,.82],[0,0,4.92],.82,.91);
  if (z < 3.4) return index;
  let d = roundBox(x,y,z,[-.67,-.31,6.53],[2.56,1.33,1.81],1.23);
  d = smin(d,segment(x,y,z,[-.62,-.12,7.18],[0,0,7.53],1.83,1.54),.43);
  d = smin(d,index,.39);
  // Three curled fingers, with rounded pads in front of the palm.
  for (let i=0;i<3;i++) {
    const u = -1.13*i-.98;
    const r = .735-i*.045;
    const h = 4.87+i*.24;
    const knuckle = segment(x,y,z,[u,.02,h],[u,.94,h+.27],r,r+.016);
    const pad = segment(x,y,z,[u,.94,h+.27],[u+.09,1.17,h+1.38-i*.16],r+.016,r-.01);
    d = smin(d,smin(knuckle,pad,.23),.17);
  }
  // Bent thumb rests against the folded fingers.
  const thumb = segment(x,y,z,[.31,1.04,7.31],[1.16,.96,6.22],.98,.8);
  d = smin(d,smin(thumb,segment(x,y,z,[1.16,.96,6.22],[.58,.94,5.32],.8,.76),.28),.22);
  // Round, solid cuff with a rolled lip.
  const radius = Math.hypot(x,y);
  d = smin(d, Math.hypot(radius-1.72,z-9.04)-.36,.13);
  const socket = Math.max(radius-1.62,Math.abs(z-8.56)-.79);
  return smin(d,socket,.16);
}

function sculpt(sdf: Sdf, min: Cm, max: Cm, cell: number): THREE.BufferGeometry {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz);
  let q = 0;
  for (let k = 0; k < nz; k++) {
    const z = min[2] + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = min[1] + j * cell;
      for (let i = 0; i < nx; i++) field[q++] = sdf(min[0] + i * cell, y, z);
    }
  }
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  type Vtx = [number, number, number, number, number, number, number];
  const cache = new Map<number, Vtx>();
  const eps = cell * 0.4;
  const vertex = (a: number, b: number, fa: number, fb: number): Vtx => {
    const key = a < b ? a * field.length + b : b * field.length + a;
    let out = cache.get(key);
    if (out) return out;
    const t = fa / (fa - fb);
    const decode = (g: number): Cm => {
      const i = g % nx, j = Math.floor(g / nx) % ny, k = Math.floor(g / (nx * ny));
      return [min[0] + i * cell, min[1] + j * cell, min[2] + k * cell];
    };
    const A = decode(a), B = decode(b);
    const x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t, z = A[2] + (B[2] - A[2]) * t;
    const gx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
    const gy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
    const gz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
    const len = Math.hypot(gx, gy, gz) || 1;
    const nX = gx / len, nY = gy / len, nZ = gz / len;
    // Baked cavity shading keeps moulded valleys and finger seams legible.
    let occ = 0;
    for (const [h, w] of [[0.2, 0.3], [0.46, 0.28], [0.85, 0.24], [1.35, 0.18]]) {
      occ += w * Math.min(1, Math.max(0, (h - sdf(x + nX * h, y + nY * h, z + nZ * h)) / h));
    }
    out = [x * 0.01, y * 0.01, z * 0.01, nX, nY, nZ, Math.max(0.4, 1 - occ * 1.1)];
    cache.set(key, out);
    return out;
  };
  const emit = (A: Vtx, B: Vtx, C: Vtx) => {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const flip = cx * (A[3] + B[3] + C[3]) + cy * (A[4] + B[4] + C[4]) + cz * (A[5] + B[5] + C[5]) < 0;
    for (const P of flip ? [A, C, B] : [A, B, C]) {
      positions.push(P[0], P[1], P[2]);
      normals.push(P[3], P[4], P[5]);
      colors.push(P[6], P[6], P[6]);
    }
  };
  const E = (a: number, b: number, fa: number, fb: number) => vertex(a, b, fa, fb);
  const corners: Cm[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const tets = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const ids: number[] = [], vals: number[] = [];
        for (const [dx, dy, dz] of corners) {
          const g = i + dx + nx * (j + dy + ny * (k + dz));
          ids.push(g);
          vals.push(field[g]);
        }
        for (const tet of tets) {
          const inside: number[] = [], outside: number[] = [];
          for (const c of tet) (vals[c] <= 0 ? inside : outside).push(c);
          const n = inside.length;
          if (n === 0 || n === 4) continue;
          if (n === 1 || n === 3) {
            const [a, b, c, d] = n === 1 ? [inside[0], outside[0], outside[1], outside[2]] : [outside[0], inside[0], inside[1], inside[2]];
            emit(E(ids[a], ids[b], vals[a], vals[b]), E(ids[a], ids[c], vals[a], vals[c]), E(ids[a], ids[d], vals[a], vals[d]));
          } else {
            const [a, b] = inside, [c, d] = outside;
            const ac = E(ids[a], ids[c], vals[a], vals[c]), ad = E(ids[a], ids[d], vals[a], vals[d]);
            const bd = E(ids[b], ids[d], vals[b], vals[d]), bc = E(ids[b], ids[c], vals[b], vals[c]);
            emit(ac, ad, bd);
            emit(ac, bd, bc);
          }
        }
      }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

export function sculptHand() {
  return sculpt(handSdf, [-4.32, -2.52, -.24], [2.64, 2.52, 10.44], .12);
}
