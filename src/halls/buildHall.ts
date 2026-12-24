import * as T from 'three';
import { cushion, planks } from './furniture';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import { createInitialBalls, createTableSpec } from '../physics/BilliardsPhysics';
import type { BallState, GameMode } from '../types/game';
import type { HallTableBallCompact, HallTableSummary } from '../types/hall';
import type { Hall } from './layout';
import { createHallScoreboard, type HallScoreboardHandle } from './HallScoreboard';
import {
  floor,
  wall,
  ceiling,
  identity,
  tableNumber,
  poolLight,
  stoneMap,
  backBar,
  brushedMetal,
} from './finishes';

export function buildHall(
  h: Hall,
  assets: LoadedGameAssets,
  invalidate?: () => void,
  opts?: { dynamicBalls?: boolean; sharpBoards?: boolean }
) {
  const dynamicBalls = Boolean(opts?.dynamicBalls);
  const scene = new T.Scene();
  const red = h.id === 'hongvan',
    blue = h.id === 'lamdien',
    wood = h.id === 'moccang';
  const X = h.width / 2,
    Z = h.depth / 2,
    H = red ? 3.85 : 4.35;
  const black = '#13141a',
    brass = red ? '#c58a54' : blue ? '#ef862a' : '#bc8352',
    timber = wood ? '#76442b' : '#332825';
  scene.background = new T.Color('#141822');
  scene.fog = new T.FogExp2(red ? '#27191e' : '#121d30', 0.023);
  const sky = new T.HemisphereLight(wood ? 0xfff3e2 : 0xf1f5ff, 0x95847e, 1.42);
  const key = new T.DirectionalLight(0xfff6e5, 1.92);
  key.position.set(-3, 7, 2);
  const rim = new T.DirectionalLight(red ? 0xff5242 : 0x8abbff, 0.73);
  rim.position.set(4, 2, -3);
  scene.add(sky, key, rim);
  const materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>(),
    maps = new Set<T.Texture>();
  function own<M extends T.Material>(m: M) {
    materials.add(m);
    return m;
  }
  function ownGeo<G extends T.BufferGeometry>(g: G) {
    geometries.add(g);
    return g;
  }
  const plane = ownGeo(new T.PlaneGeometry());
  function panel(
    mat: T.MeshBasicMaterial,
    x: number,
    y: number,
    z: number,
    w: number,
    height: number,
    turn = 0,
    pitch = 0,
  ) {
    own(mat);
    if (mat.map) maps.add(mat.map);
    const mesh = new T.Mesh(plane, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(pitch, turn, 0);
    mesh.scale.set(w, height, 1);
    scene.add(mesh);
    return mesh;
  }
  panel(floor(h), 0, 0, 0, h.width, h.depth, 0, -Math.PI / 2);
  panel(ceiling(h), 0, H, 0, h.width, h.depth, 0, Math.PI / 2);
  const paint = wall(h);
  const art = identity(h);
  let disposed = false;
  const atlas = new T.TextureLoader().load(new URL('./prints.webp', import.meta.url).href, () => {
    if (!disposed) invalidate?.();
  });
  atlas.colorSpace = T.SRGBColorSpace;
  atlas.anisotropy = 4;
  maps.add(atlas);
  const print = own(
    new T.MeshBasicMaterial({ map: atlas, color: wood ? '#f5daba' : red ? '#ffede5' : '#edf2ff' }),
  );
  // Each row of the atlas belongs to a venue. Inset UVs prevent colour bleed.
  const prints = Array.from({ length: 4 }, (_, i) => {
    const geo = ownGeo(new T.PlaneGeometry());
    const uv = geo.getAttribute('uv');
    for (let v = 0; v < uv.count; v++) {
      uv.setXY(
        v,
        (i + 0.015 + uv.getX(v) * 0.97) / 4,
        ((red ? 2 : blue ? 1 : 0) + 0.015 + uv.getY(v) * 0.97) / 3,
      );
    }
    return geo;
  });
  const pool = poolLight();
  const boxGeo = ownGeo(new T.BoxGeometry());
  const soft = ownGeo(new RoundedBoxGeometry(1, 1, 1, 1, 0.1));
  const cylinder = ownGeo(new T.CylinderGeometry(0.5, 0.5, 1, 10));
  const globe = ownGeo(new T.IcosahedronGeometry(0.5, 0));
  const shade = ownGeo(
    new T.LatheGeometry(
      [
        [0.34, 0],
        [0.342, 0.027],
        [0.326, 0.045],
        [0.25, 0.115],
        [0.17, 0.157],
        [0.088, 0.173],
        [0.088, 0.211],
        [0.057, 0.219],
      ].map((p) => new T.Vector2(...p)),
      32,
    ),
  );
  const matte = own(new T.MeshStandardMaterial({ roughness: 0.74, side: T.DoubleSide }));
  function finish(url: string) {
    const map = new T.TextureLoader().load(url, () => {
      if (!disposed) invalidate?.();
    });
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    maps.add(map);
    return map;
  }
  const hide = finish(new URL('./leather.webp', import.meta.url).href);
  const grain = finish(new URL('./walnut.webp', import.meta.url).href);
  const upholstery = own(
    new T.MeshStandardMaterial({ map: hide, bumpMap: hide, bumpScale: 0.00065, roughness: 0.81 }),
  );
  const padded = own(upholstery.clone());
  padded.vertexColors = true;
  const walnut = own(
    new T.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.0014, roughness: 0.78 }),
  );
  const slat = ownGeo(planks());
  const slatUV = slat.getAttribute('uv');
  for (let i = 0; i < slatUV.count; i++) slatUV.setX(i, 0.52 + 0.083 * slatUV.getX(i));
  const boards = ownGeo(planks()),
    moulding = ownGeo(planks(true));
  const back = ownGeo(cushion(true)),
    base = ownGeo(cushion(false));
  const stoneGrain = stoneMap();
  maps.add(stoneGrain);
  const matcap = brushedMetal();
  maps.add(matcap);
  const metal = own(new T.MeshMatcapMaterial({ matcap, side: T.DoubleSide }));
  const lit = own(new T.MeshBasicMaterial({ toneMapped: false }));
  const batches = new Map<T.Material, Map<T.BufferGeometry, { m: T.Matrix4; c: T.Color }[]>>();
  const object = new T.Object3D();
  function add(
    geo: T.BufferGeometry,
    mat: T.Material,
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    b: number,
    ry = 0,
    rx = 0,
    rz = 0,
  ) {
    const kinds = batches.get(mat) ?? new Map();
    batches.set(mat, kinds);
    const batch = kinds.get(geo) ?? [];
    kinds.set(geo, batch);
    object.position.set(x, y, z);
    object.rotation.set(rx, ry, rz, 'YXZ');
    object.scale.set(w, d, b);
    object.updateMatrix();
    batch.push({ m: object.matrix.clone(), c: new T.Color(color) });
  }
  function box(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    b: number,
    rot = 0,
    glow = false,
  ) {
    add(boxGeo, glow ? lit : matte, color, x, y, z, w, d, b, rot);
  }
  function pole(color: string, x: number, y: number, z: number, r: number, len: number) {
    add(cylinder, matte, color, x, y, z, r, len, r);
  }
  // Wall modules share a light wash, skirting, acoustic panels and inset strips.
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2,
      len = k % 2 ? h.depth : h.width,
      offset = k % 2 ? X : Z;
    const sx = Math.sin(a),
      sz = Math.cos(a);
    const local = (u: number, n: number) =>
      [u * sz + (n - offset) * sx, -u * sx + (n - offset) * sz] as const;
    function rail(
      color: string,
      u: number,
      y: number,
      n: number,
      w: number,
      d: number,
      b: number,
      emissive = false,
    ) {
      const [x, z] = local(u, n);
      box(color, x, y, z, w, d, b, a, emissive);
    }
    function picture(index: number, u: number, y: number, height: number) {
      const w = height * 0.75,
        trim = wood ? 0.12 : blue ? 0.035 : 0.075;
      rail('#0d0c10', u, y - 0.026, 0.055, w + trim + 0.074, height + trim + 0.074, 0.094);
      rail(wood ? '#522a17' : black, u, y, 0.12, w + trim + 0.052, height + trim + 0.052, 0.064);
      rail(wood ? '#d7ac66' : blue ? '#eb8224' : '#baaaa0', u, y, 0.155, w + trim, height + trim, 0.009);
      const [x, z] = local(u, 0.161);
      const mesh = new T.Mesh(prints[index], print);
      mesh.position.set(x, y, z);
      mesh.rotation.y = a;
      mesh.scale.set(w, height, 1);
      scene.add(mesh);
      if (wood && height > 1) {
        const top = y + height / 2 + 0.21;
        rail(brass, u, top, 0.18, 0.044, 0.045, 0.32);
        rail('#37261b', u, top, 0.32, w * 0.69, 0.068, 0.096);
        rail('#ffe0a0', u, top - 0.035, 0.32, w * 0.62, 0.01, 0.072, true);
      }
    }
    const count = red && k === 2 ? 2 : Math.round(len / 3.7);
    for (let j = 0; j < count; j++) {
      const w = len / count,
        u = -len / 2 + w * (j + 0.5);
      const [x, z] = local(u, 0);
      panel(paint, x, H / 2, z, w + 0.003, H, a);
      rail(black, u - w / 2, H * 0.5, 0.055, 0.105, H, 0.11);
      if (wood) {
        for (let m = 0; m < 3; m++) {
          const [px, pz] = local(u + (w * (m - 1)) / 3, 0.054);
          const tone = ['#ead7bf', '#fff3e7', '#e0c9b8'][(m + j + k) % 3];
          add(boards, walnut, tone, px, 0.59, pz, w / 3 - 0.006, 1.16, 0.094, a, 0, ((m + j) % 2) * Math.PI);
        }
        rail('#2e1911', u, 1.05, 0.108, w, 0.032, 0.032);
        const [tx, tz] = local(u, 0.084);
        add(moulding, walnut, '#f6d6b8', tx, 1.12, tz, w, 0.087, 0.15, a);
        rail('#be865b', u, 1.147, 0.16, w, 0.006, 0.005);
      }
      const lamp = u - w / 2 + 0.02;
      if (red && k % 2 && j % 2 === (k === 1 ? 0 : 1)) {
        const n = (Math.floor(j / 2) + (k === 1 ? 2 : 0)) % 4;
        picture(n, u - 0.47, 2.85, 1.12);
        picture((n + 1) % 4, u + 0.55, 3.22, 0.49);
        picture((n + 2) % 4, u + 0.59, 2.52, 0.51);
      }
      if (wood && k % 2 && (j === 1 || j === 3)) {
        const n = ((j - 1) / 2 + (k === 1 ? 0 : 2)) % 4;
        picture(n, u - 0.58, 2.92, 1.14);
        picture((n + (k === 1 ? 2 : 1)) % 4, u + 0.58, 2.92, 1.14);
      }
      if (blue && k === 2 && (j < 2 || j >= count - 2)) picture(j < 2 ? j : j - count + 4, u, 3.01, 1.5);
      if (
        (red && k === 2 && Math.abs(lamp) < 2.3) ||
        (k === 0 && Math.abs(lamp) < 3.9) ||
        (blue && k % 2 && Math.abs(lamp) < 4.8)
      )
        continue;
      rail(black, lamp, 2.87, 0.123, 0.24, 0.31, 0.12);
      rail('#fff0c8', lamp, 2.85, 0.199, 0.063, 0.39, 0.038, true);
      if (blue) rail('#dd7621', lamp, 1.6, 0.125, 0.029, 1.87, 0.016, true);
    }
    rail(black, 0, 0.09, 0.08, len, 0.18, 0.16);
    if (!wood) rail(timber, 0, 1.12, 0.06, len, 0.07, 0.13);
    rail(black, 0, H - 0.086, 0.09, len, 0.18, 0.24);
    rail(h.accent, 0, H - 0.15, 0.22, len, 0.033, 0.016, true);
    if (wood && k === 2) {
      for (let i = 0; i < 4; i++) picture(i, (i - 1.5) * 1.96, 3.0, 1.29);
    }
    if (red && k === 2) {
      picture(1, 0, 2.51, 1.78);
      picture(0, -1.44, 2.53, 1.35);
      picture(3, 1.44, 2.53, 1.35);
      for (const side of [-1, 1])
        for (let i = 0; i < 17; i++) {
          const u = side * (2.42 + i * 0.145);
          rail(i % 2 ? '#221e25' : '#312730', u, 1.83, 0.09, 0.15, 3.65, 0.14);
          const [x, z] = local(u, 0.16);
          pole('#211922', x, 1.82, z, 0.122, 3.6);
        }
    }
    if (blue && k % 2) {
      // Broad diagonal orange stripes and racing medallions at the end walls.
      for (const side of [-1, 1])
        for (let i = 0; i < 4; i++) {
          const [x, z] = local(side * (2.2 + i * 0.55), 0.145);
          add(boxGeo, matte, i === 0 ? '#fe8f22' : '#a94c16', x, 2, z, 0.245, 3.65, 0.05, a, 0, -0.41);
        }
      picture(k === 1 ? 3 : 2, 0, 2.24, 2.93);
    }
  }
  // Banquettes with recessed bases, individual bolsters, tables and wall cue racks.
  for (const { x, z } of h.seats) {
    const side = Math.abs(x) > X - 1;
    const rot = side ? (-Math.sign(x) * Math.PI) / 2 : z > 0 ? Math.PI : 0;
    function seat(
      geo: T.BufferGeometry,
      color: string,
      u: number,
      y: number,
      n: number,
      w: number,
      d: number,
      b: number,
    ) {
      add(
        geo,
        geo === back || geo === base
          ? padded
          : geo === soft
            ? upholstery
            : geo === boards || geo === moulding
              ? walnut
              : color === brass
                ? metal
                : matte,
        color,
        x + u * Math.cos(rot) + n * Math.sin(rot),
        y,
        z - u * Math.sin(rot) + n * Math.cos(rot),
        w,
        d,
        b,
        rot,
      );
    }
    const leather = red ? '#b35b51' : blue ? '#586f90' : '#ac7352';
    seat(moulding, '#937456', 0, 0.16, 0, 2.07, 0.31, 0.64);
    seat(boxGeo, black, 0, 0.296, 0.015, 2.14, 0.057, 0.685);
    seat(boxGeo, brass, 0, 0.273, 0.36, 2.12, 0.013, 0.016);
    for (let s = -1; s <= 1; s++) {
      const tint = s === 0 ? (red ? '#c06655' : blue ? '#607793' : '#b87c5a') : leather;
      seat(base, tint, s * 0.675, 0.409, 0.053, 1, 1, 1);
      seat(soft, tint, s * 0.675, 0.458, 0.389, 0.61, 0.009, 0.011);
      seat(back, tint, s * 0.675, 0.79, -0.196, 1, 1, 1);
      for (let col = -1; col <= 1; col++)
        for (const dy of [-0.64 / 6, 0.64 / 6])
          seat(
            globe,
            red ? '#6e372e' : blue ? '#354359' : '#654132',
            s * 0.675 + (col * 0.67) / 3,
            0.79 + dy,
            -0.129 - dy * 0.104,
            0.031,
            0.031,
            0.019,
          );
    }
    for (const sign of [-1, 1]) seat(soft, leather, sign * 1.058, 0.517, 0.017, 0.132, 0.415, 0.687);
    seat(boards, '#976e54', 1.398, 0.27, 0.04, 0.39, 0.54, 0.44);
    seat(moulding, '#eed2b2', 1.398, 0.56, 0.04, 0.48, 0.05, 0.5);
    // A recessed felt lining, a heel shelf and three individual cue clips.
    seat(boards, '#b99f86', -1.41, 1.29, -0.173, 0.58, 1.66, 0.07);
    seat(soft, blue ? '#8191a8' : red ? '#aa7962' : '#799188', -1.41, 1.29, -0.128, 0.53, 1.57, 0.027);
    for (const y of [0.51, 2.09]) {
      seat(moulding, '#ffe3c4', -1.41, y, -0.071, 0.589, 0.06, 0.22);
      seat(boxGeo, brass, -1.41, y - 0.014, 0.041, 0.58, 0.006, 0.008);
    }
    seat(boxGeo, '#ffe4af', -1.41, 2.055, -0.03, 0.46, 0.012, 0.036);
    for (const col of [-1, 0, 1]) {
      const u = -1.41 + col * 0.177;
      seat(cylinder, brass, u, 0.543, col ? -0.04 : -0.002, 0.081, 0.011, 0.081);
      seat(boxGeo, brass, u, 1.76, -0.073, 0.048, 0.021, col ? 0.08 : 0.148);
    }
  }
  {
    // Brass-backed bar with staggered bottle silhouettes, fluted walnut front.
    box('#211d20', 0, 1.84, -Z + 0.17, 7.28, 3.68, 0.31);
    panel(backBar(h), 0, 2.27, -Z + 0.33, 7.06, 2.81);
    for (const x of [-3.53, -2.17, -0.87, 0.87, 2.17, 3.53])
      box(blue ? '#384861' : brass, x, 1.95, -Z + 0.44, 0.042, 2.85, 0.28);
    const bottle = ownGeo(
      new T.LatheGeometry(
        [
          [0, 0],
          [0.85, 0],
          [1, 0.022],
          [1, 0.59],
          [0.94, 0.635],
          [0.52, 0.697],
          [0.4, 0.73],
          [0.4, 0.946],
          [0.46, 0.95],
          [0.46, 0.99],
          [0, 1],
        ].map((p) => new T.Vector2(...p)),
        12,
      ),
    );
    const glass = own(new T.MeshStandardMaterial({ roughness: 0.19, metalness: 0.14 }));
    const stone = own(new T.MeshStandardMaterial({ map: stoneGrain, roughness: 0.34, metalness: 0.23 }));
    for (const y of [1.04, 1.66, 2.28]) {
      add(moulding, walnut, wood ? '#ffcf9d' : '#98765e', 0, y, -Z + 0.4, 7.1, 0.064, 0.46);
      box('#ffc575', 0, y + 0.04, -Z + 0.365, 7, 0.029, 0.035, 0, true);
      for (let i = 0; i < 27; i++) {
        if (Math.cos(i * 5 + y * 3 + X) > 0.68) continue;
        const x = (i - 13) * 0.245 + 0.038 * Math.sin(i * y + X),
          ht = 0.16 + 0.139 * (0.5 + Math.cos(i * y * 9) * 0.5);
        if (Math.abs(Math.abs(x) - 0.87) < 0.084 || Math.abs(Math.abs(x) - 2.17) < 0.084) continue;
        const color = ['#164a3c', '#682d12', '#986332', '#521a20', '#13333a'][Math.floor(i * y * 2) % 5];
        const base = y + 0.034,
          r = 0.046 + 0.009 * Math.sin(i * 3.8 + y),
          height = ht + 0.106;
        add(bottle, glass, color, x, base, -Z + 0.48, r, height, r);
        pole(i % 3 ? '#d4bd91' : '#1f1d20', x, base + height * 0.36, -Z + 0.48, r * 2.06, height * 0.27);
        pole(i % 3 ? '#81341d' : '#e4a951', x, base + height * 0.435, -Z + 0.48, r * 2.09, 0.008);
        pole(i % 2 ? '#cea367' : '#222633', x, base + height * 0.97, -Z + 0.48, r * 0.99, 0.031);
      }
    }
    box(wood ? '#3c2118' : black, 0, 0.545, -Z + 1.5, 7.1, 1.09, 0.71);
    const stoolColor = wood ? '#c37a54' : red ? '#c55048' : '#556f94';
    for (let i = 0; i < 72; i++) {
      const x = (i - 35.5) * 0.097;
      if (blue)
        add(
          boxGeo,
          metal,
          i % 9 === 0 ? brass : '#344057',
          x,
          0.54,
          -Z + 1.88,
          0.074,
          0.86,
          0.048,
          0,
          0,
          -0.29,
        );
      else
        add(
          wood ? slat : boxGeo,
          wood ? walnut : metal,
          wood ? '#ffe4c2' : i % 8 === 0 ? brass : '#792c25',
          x,
          0.54,
          -Z + 1.88,
          0.068,
          0.94,
          0.05,
        );
    }
    box(blue ? h.accent : '#ffc681', 0, 1.03, -Z + 1.914, 7, 0.024, 0.02, 0, true);
    add(
      boxGeo,
      stone,
      red ? '#473237' : blue ? '#252c39' : '#392e28',
      0,
      1.126,
      -Z + 1.51,
      7.25,
      0.095,
      0.94,
    );
    for (const x of [-2.64, -1.32, 0, 1.32, 2.64]) {
      box('#171719', x, 1.179, -Z + 1.71, 0.69, 0.009, 0.365);
      pole('#855731', x + 0.2, 1.188, -Z + 1.71, 0.135, 0.01);
    }
    for (const side of [-1, 1]) {
      const x = side * 1.92;
      pole(black, x, 1.19, -Z + 1.25, 0.24, 0.03);
      pole(brass, x, 1.38, -Z + 1.25, 0.108, 0.4);
      add(cylinder, metal, brass, x, 1.53, -Z + 1.25, 0.096, 0.42, 0.096, 0, 0, Math.PI / 2);
      for (const dx of [-0.15, 0.15]) {
        add(cylinder, metal, brass, x + dx, 1.53, -Z + 1.35, 0.045, 0.18, 0.045, 0, Math.PI / 2);
        pole(black, x + dx, 1.597, -Z + 1.41, 0.037, 0.126);
        pole(brass, x + dx, 1.49, -Z + 1.41, 0.027, 0.083);
      }
    }
    box(brass, 0, 1.108, -Z + 1.985, 7.24, 0.013, 0.009);
    panel(art, 0, 3.13, -Z + 0.61, 2.82, 0.94);
    if (wood)
      for (const x of [-6, -4.7, 4.7, 6])
        add(boxGeo, lit, h.accent, x, 2.15, -Z + 0.175, 0.057, 3.2, 0.035, 0, 0, x > 0 ? 0.29 : -0.29);
    if (red) {
      const arch = ownGeo(new T.TorusGeometry(0.68, 0.027, 6, 36, Math.PI));
      for (const x of [-2.85, -1.52, 1.52, 2.85]) {
        add(arch, metal, brass, x, 2.69, -Z + 0.63, 1, 1, 1);
        for (const dir of [-1, 1]) pole(brass, x + dir * 0.68, 1.85, -Z + 0.63, 0.04, 1.68);
      }
    }
    if (blue) {
      for (const x of [-2.42, 2.42]) {
        box('#222936', x, 2.42, -Z + 1.47, 1.95, 0.083, 0.32);
        box('#c2e2ff', x, 2.375, -Z + 1.47, 1.88, 0.014, 0.274, 0, true);
        for (const side of [-1, 1]) pole(black, x + 0.83 * side, (H + 2.46) / 2, -Z + 1.47, 0.02, H - 2.46);
      }
    }
    if (!blue)
      for (const x of [-2.86, -1.95, 1.95, 2.86]) {
        pole(black, x, (H + 2.34) / 2, -Z + 1.53, 0.014, H - 2.34);
        add(shade, metal, red ? '#c84830' : brass, x, 2.22, -Z + 1.53, 0.61, 1, 0.61);
        add(cylinder, lit, '#fff4cc', x, 2.23, -Z + 1.53, 0.39, 0.012, 0.39);
      }
    const disc = ownGeo(new T.CylinderGeometry(0.5, 0.5, 1, 32));
    const hoop = ownGeo(new T.TorusGeometry(0.202, 0.012, 6, 32).rotateX(Math.PI / 2));
    for (const { x, z } of h.stools) {
      add(disc, metal, '#34333a', x, 0.025, z, 0.5, 0.05, 0.5);
      add(disc, metal, brass, x, 0.053, z, 0.432, 0.012, 0.432);
      add(disc, metal, black, x, 0.336, z, 0.084, 0.564, 0.084);
      add(disc, metal, brass, x, 0.186, z, 0.1, 0.214, 0.1);
      add(hoop, metal, brass, x, 0.243, z, 1, 1, 1);
      box(black, x, 0.243, z, 0.4, 0.023, 0.024);
      add(disc, metal, black, x, 0.58, z, 0.46, 0.065, 0.46);
      add(disc, upholstery, stoolColor, x, 0.654, z, 0.48, 0.104, 0.48);
      add(hoop, metal, brass, x, 0.623, z, 1.16, 0.65, 1.16);
    }
  }
  const spec = createTableSpec('pool8');
  const caromSpec = createTableSpec('carom3c');
  const tableAngle = h.alongZ ? Math.PI / 2 : 0;
  const body = assets.poolTable;
  const caromBody = assets.caromTable;
  const caromFitScale = spec.halfLength / caromSpec.halfLength; // ~0.8944 so Carom fits Hall table bays cleanly
  const lampHeight = red ? 2.36 : 2.53;
  const ballGeo = assets.ballGeometry;
  const fallbackBallMat = own(new T.MeshStandardMaterial({ color: '#fffdf5', roughness: 0.14, metalness: 0.05 }));
  const getTournamentBallMat = (ballId: number, isCarom: boolean): T.MeshStandardMaterial => {
    const key = isCarom
      ? ballId === 0 || ballId === 100
        ? 100
        : ballId === 101 || ballId === 1
        ? 101
        : 102
      : ballId;
    return assets.ballMaterials.get(key) ?? assets.ballMaterials.get(0) ?? fallbackBallMat;
  };
  const tableAngleQuat = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), tableAngle);
  const tmpBallQuat = new T.Quaternion();
  const balls = createInitialBalls('pool8', spec);
  const shadow = ownGeo(new T.CircleGeometry(1, 14).rotateX(-Math.PI / 2));
  const ballShadowMat = own(new T.MeshBasicMaterial({ color: '#131621', transparent: true, opacity: 0.55 }));
  const dynamicBallPools: Array<{
    group: T.Group;
    slots: Array<{ mesh: T.Mesh; shad: T.Mesh }>;
    tx: number;
    tz: number;
  }> = [];
  const dynamicTableBodies: Array<{
    poolGroup: T.Group;
    caromGroup: T.Group;
    isCarom: boolean;
    chalkBaseY: number;
    chalkSlots: Array<{
      poolMesh: T.Object3D;
      caromMesh: T.Object3D;
      spot: { x: number; z: number; yaw: number };
      pendingSpot: { x: number; z: number; yaw: number } | null;
      spinTimer: number;
    }>;
  }> = [];

  const getHallTableSurface = (item: T.Mesh, keySuffix = '') => {
    const tint =
      item.name === 'cloth' || item.name === 'cushions'
        ? h.cloth
        : wood && item.name === 'rails'
          ? '#75462d'
          : '#ffffff';
    const mat = item.material as T.MeshStandardMaterial;
    if (tint === '#ffffff') return { surface: mat, tint };
    const matKey = 'hall-' + item.name + keySuffix;
    const existing = Array.from(materials).find((m) => m.name === matKey);
    if (existing) return { surface: existing as T.MeshStandardMaterial, tint };
    const cloned = own(mat.clone());
    cloned.name = matKey;
    cloned.color.set(tint);
    if (item.name === 'cushions') cloned.color.multiplyScalar(0.74);
    return { surface: cloned, tint };
  };

  for (const [index, t] of h.tables.entries()) {
    const { x, z } = t;
    if (!dynamicBalls) {
      for (const item of body.children) {
        if (!(item instanceof T.Mesh) || item.name === 'cloth-logo' || item.name === 'engraving') continue;
        const tint =
          item.name === 'cloth' || item.name === 'cushions'
            ? h.cloth
            : wood && item.name === 'rails'
              ? '#75462d'
              : '#ffffff';
        const mat = item.material as T.MeshStandardMaterial;
        let surface = mat;
        if (tint !== '#ffffff') {
          const key = Array.from(materials).find((m) => m.name === 'hall-' + item.name);
          if (key) surface = key as T.MeshStandardMaterial;
          else {
            surface = own(mat.clone());
            surface.name = 'hall-' + item.name;
            surface.color.setScalar(item.name === 'cushions' ? 0.74 : 1);
          }
        }
        add(item.geometry, surface, tint, x, 0, z, 1, 1, 1, tableAngle);
      }
      for (const p of spec.pockets) {
        const px = x + (h.alongZ ? p.z : p.x),
          pz = z + (h.alongZ ? -p.x : p.z);
        add(shadow, matte, '#050506', px, spec.bedY + 0.005, pz, p.radius, 1, p.radius);
      }
      for (const ball of balls) {
        const a = ball.pos.x,
          b = ball.pos.z,
          r = ball.radius;
        const bx = x + (h.alongZ ? b : a),
          bz = z + (h.alongZ ? -a : b);
        const bm = new T.Mesh(ballGeo, getTournamentBallMat(ball.id, false));
        bm.position.set(bx, ball.pos.y, bz);
        bm.scale.setScalar(r);
        bm.quaternion.copy(tableAngleQuat);
        scene.add(bm);
        add(shadow, matte, '#131621', bx, spec.bedY + 0.001, bz, r * 0.86, 1, r * 0.86);
      }
    } else {
      // Dynamic per-table 3D body: instant 0ms visibility toggle between 6-pocket Pool & pocketless Carom!
      const pocketMat = own(new T.MeshBasicMaterial({ color: '#050506' }));
      const poolGroup = new T.Group();
      poolGroup.name = `hall-pool-table-${index + 1}`;
      poolGroup.position.set(x, 0, z);
      poolGroup.rotation.y = tableAngle;
      for (const item of body.children) {
        if (!(item instanceof T.Mesh) || item.name === 'cloth-logo' || item.name === 'engraving') continue;
        const { surface } = getHallTableSurface(item, '-dyn');
        const m = new T.Mesh(item.geometry, surface);
        m.position.copy(item.position);
        m.rotation.copy(item.rotation);
        m.scale.copy(item.scale);
        poolGroup.add(m);
      }
      for (const p of spec.pockets) {
        const pMesh = new T.Mesh(shadow, pocketMat);
        pMesh.position.set(p.x, spec.bedY + 0.005, p.z);
        pMesh.scale.set(p.radius, 1, p.radius);
        poolGroup.add(pMesh);
      }

      const caromGroup = new T.Group();
      caromGroup.name = `hall-carom-table-${index + 1}`;
      caromGroup.position.set(x, 0, z);
      caromGroup.rotation.y = tableAngle;
      caromGroup.scale.set(caromFitScale, 1, caromFitScale);
      for (const item of caromBody.children) {
        if (!(item instanceof T.Mesh) || item.name === 'cloth-logo' || item.name === 'engraving') continue;
        const { surface } = getHallTableSurface(item, '-dyn');
        const m = new T.Mesh(item.geometry, surface);
        m.position.copy(item.position);
        m.rotation.copy(item.rotation);
        m.scale.copy(item.scale);
        caromGroup.add(m);
      }
      caromGroup.visible = false;
      // Mount 2 Gitro "G" concave chalk cubes onto the table's rails (identical to main game!)
      const chalkBaseY = spec.bedY + 0.044;
      const chalkSlots: Array<{
        poolMesh: T.Object3D;
        caromMesh: T.Object3D;
        spot: { x: number; z: number; yaw: number };
        pendingSpot: { x: number; z: number; yaw: number } | null;
        spinTimer: number;
      }> = [];
      const chalkCoords: Array<[number, number, number]> = [
        [-0.58, spec.halfWidth + 0.095, 0.35],
        [0.58, -(spec.halfWidth + 0.095), -0.42],
      ];
      for (const [cx, cz, cyaw] of chalkCoords) {
        const pChalk = assets.chalkTemplate.clone(true);
        pChalk.position.set(cx, chalkBaseY, cz);
        pChalk.rotation.y = cyaw;
        poolGroup.add(pChalk);

        const cChalk = assets.chalkTemplate.clone(true);
        cChalk.position.set(cx / caromFitScale, chalkBaseY, cz / caromFitScale);
        cChalk.rotation.y = cyaw;
        caromGroup.add(cChalk);

        chalkSlots.push({
          poolMesh: pChalk,
          caromMesh: cChalk,
          spot: { x: cx, z: cz, yaw: cyaw },
          pendingSpot: null,
          spinTimer: 0,
        });
      }
      scene.add(poolGroup, caromGroup);
      dynamicTableBodies.push({ poolGroup, caromGroup, isCarom: false, chalkBaseY, chalkSlots });

      const poolBallGroup = new T.Group();
      poolBallGroup.name = `hall-table-balls-${index + 1}`;
      const slots: Array<{ mesh: T.Mesh; shad: T.Mesh }> = [];
      for (let bi = 0; bi < 16; bi++) {
        const mesh = new T.Mesh(ballGeo, getTournamentBallMat(bi, false));
        const shad = new T.Mesh(shadow, ballShadowMat);
        mesh.visible = false;
        shad.visible = false;
        poolBallGroup.add(mesh, shad);
        slots.push({ mesh, shad });
      }
      scene.add(poolBallGroup);
      dynamicBallPools.push({ group: poolBallGroup, slots, tx: x, tz: z });
    }
    const halo = panel(pool, x, spec.bedY + 0.0017, z, 2.52, 1.25, 0, -Math.PI / 2);
    halo.rotateZ(tableAngle);
    const sign = tableNumber(index + 1, h);
    for (const dir of [-1, 1]) {
      const nx = x + (h.alongZ ? 0 : dir * 1.412),
        nz = z + (h.alongZ ? dir * 1.412 : 0);
      panel(sign, nx, 0.69, nz, 0.268, 0.134, h.alongZ ? (dir === 1 ? 0 : Math.PI) : (dir * Math.PI) / 2);
    }
    const lamp = (offset: number, y: number, w: number, ht: number, d: number, col: string, glow = false) =>
      box(col, x + (h.alongZ ? 0 : offset), y, z + (h.alongZ ? -offset : 0), w, ht, d, tableAngle, glow);
    if (red) {
      lamp(0, 3.21, 2.16, 0.044, 0.05, brass);
      for (const dx of [-0.81, 0, 0.81]) {
        pole(black, x + dx, (H + lampHeight + 0.17) / 2, z, 0.018, H - lampHeight - 0.17);
        add(shade, metal, '#ed5939', x + dx, lampHeight, z, 1, 1, 1);
        add(cylinder, lit, '#fff3d4', x + dx, lampHeight + 0.009, z, 0.65, 0.013, 0.65);
        pole(brass, x + dx, lampHeight + 0.237, z, 0.09, 0.076);
      }
    } else {
      for (const dx of [-0.89, 0.89]) pole('#363841', x, (lampHeight + H) / 2, z + dx, 0.017, H - lampHeight);
      lamp(0, lampHeight, 2.46, 0.14, 0.84, black);
      lamp(0, lampHeight - 0.074, 2.34, 0.014, 0.732, '#fff8ec', true);
      for (const dx of [-0.77, 0, 0.77]) lamp(dx, lampHeight - 0.087, 0.016, 0.019, 0.757, black);
      lamp(0, lampHeight + 0.033, 2.47, 0.022, 0.845, h.accent, true);
    }
  }
  for (const [material, kinds] of batches)
    for (const [geo, instances] of kinds) {
      const mesh = new T.InstancedMesh(geo, material, instances.length);
      instances.forEach(({ m, c }, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c);
      });
      mesh.name = material.name || 'Interior';
      scene.add(mesh);
    }
  // Mount 4 freestanding physical scoreboards beside each table
  const sbFrameMat = own(new T.MeshStandardMaterial({ color: wood ? '#3d2217' : '#181d22', roughness: 0.56, metalness: 0.25 }));
  const sbBrassMat = own(new T.MeshStandardMaterial({ color: brass, roughness: 0.32, metalness: 0.78 }));
  const scoreboards: HallScoreboardHandle[] = [];
  for (const spot of h.scoreboards) {
    const sb = createHallScoreboard(spot, { box: boxGeo, cyl: cylinder }, { frame: sbFrameMat, brass: sbBrassMat }, opts?.sharpBoards);
    scene.add(sb.group);
    scoreboards.push(sb);
  }

  const setTableBodyMode = (tableIndex: number, mode: GameMode) => {
    const entry = dynamicTableBodies[tableIndex];
    if (!entry) return;
    const nextCarom = mode === 'carom3c' || mode === 'libre';
    if (entry.isCarom === nextCarom) return;
    entry.isCarom = nextCarom;
    entry.poolGroup.visible = !nextCarom;
    entry.caromGroup.visible = nextCarom;
  };

  const updateTableBalls = (
    tableIndex: number,
    compactBalls: HallTableBallCompact[] | undefined,
    mode: GameMode,
    liveBalls?: BallState[]
  ) => {
    setTableBodyMode(tableIndex, mode);
    const poolObj = dynamicBallPools[tableIndex];
    if (!poolObj) return;
    const isCarom = mode === 'carom3c' || mode === 'libre';
    const r = isCarom ? 0.03075 * caromFitScale : spec.ballRadius;
    const scaleX = isCarom ? caromFitScale : 1;
    const scaleZ = isCarom ? caromFitScale : 1;

    if (liveBalls && liveBalls.length > 0) {
      for (let i = 0; i < poolObj.slots.length; i++) {
        const slot = poolObj.slots[i];
        const b = liveBalls[i];
        if (!b) {
          slot.mesh.visible = false;
          slot.shad.visible = false;
          continue;
        }
        const lx = b.pos.x * scaleX;
        const lz = b.pos.z * scaleZ;
        const wx = poolObj.tx + (h.alongZ ? lz : lx);
        const wz = poolObj.tz + (h.alongZ ? -lx : lz);
        const physRestY = spec.bedY + b.radius;
        const liftY = (b.pos.y - physRestY) * scaleX;
        const wy = spec.bedY + r + liftY;
        const isVisible = b.pocketed
          ? b.pos.y > spec.bedY - 0.085
          : b.offTable
          ? wy >= r - 0.02
          : true;
        if (!isVisible) {
          slot.mesh.visible = false;
          slot.shad.visible = false;
          continue;
        }
        const mat = getTournamentBallMat(b.id, isCarom);
        if (slot.mesh.material !== mat) slot.mesh.material = mat;
        slot.mesh.scale.setScalar(r);
        slot.mesh.position.set(wx, wy, wz);
        // Apply real 3D physics roll/spin quaternion aligned to the table's world rotation!
        tmpBallQuat.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
        slot.mesh.quaternion.copy(tableAngleQuat).multiply(tmpBallQuat);
        slot.mesh.visible = true;
        const showShadow = !b.pocketed && !b.offTable && wy <= spec.bedY + r + 0.14;
        if (showShadow) {
          const heightDiff = Math.max(0, wy - (spec.bedY + r));
          const shadScale = r * 0.86 * Math.max(0.45, 1 - heightDiff * 2.2);
          slot.shad.scale.set(shadScale, 1, shadScale);
          slot.shad.position.set(wx, spec.bedY + 0.0014, wz);
          slot.shad.visible = true;
        } else {
          slot.shad.visible = false;
        }
      }
      return;
    }

    const list: HallTableBallCompact[] =
      compactBalls && compactBalls.length > 0
        ? compactBalls
        : createInitialBalls(mode, createTableSpec(mode)).map((b) => ({
            id: b.id,
            x: b.pos.x,
            y: b.pos.y,
            z: b.pos.z,
            pocketed: b.pocketed,
          }));
    const physR = isCarom ? 0.03075 : spec.ballRadius;
    for (let i = 0; i < poolObj.slots.length; i++) {
      const slot = poolObj.slots[i];
      const b = list[i];
      if (!b || b.pocketed) {
        slot.mesh.visible = false;
        slot.shad.visible = false;
        continue;
      }
      const lx = b.x * scaleX;
      const lz = b.z * scaleZ;
      const wx = poolObj.tx + (h.alongZ ? lz : lx);
      const wz = poolObj.tz + (h.alongZ ? -lx : lz);
      const wy = spec.bedY + r + Math.max(0, (b.y || spec.bedY + physR) - (spec.bedY + physR)) * scaleX;
      const mat = getTournamentBallMat(b.id, isCarom);
      if (slot.mesh.material !== mat) slot.mesh.material = mat;
      slot.mesh.scale.setScalar(r);
      slot.mesh.position.set(wx, wy, wz);
      slot.mesh.quaternion.copy(tableAngleQuat);
      slot.mesh.visible = true;
      slot.shad.scale.set(r * 0.86, 1, r * 0.86);
      slot.shad.position.set(wx, spec.bedY + 0.0014, wz);
      slot.shad.visible = true;
    }
  };

  const setTableChalkSpots = (
    tableIndex: number,
    isCarom: boolean,
    spots: Array<{ x: number; z: number; yaw: number }> | null
  ) => {
    const entry = dynamicTableBodies[tableIndex];
    if (!entry) return;
    const show = Boolean(spots && spots.length > 0);
    for (let i = 0; i < entry.chalkSlots.length; i++) {
      const slot = entry.chalkSlots[i];
      const sp = spots?.[i];
      slot.poolMesh.visible = show && Boolean(sp);
      slot.caromMesh.visible = show && Boolean(sp);
      if (!sp) continue;
      slot.spot = { x: sp.x, z: sp.z, yaw: sp.yaw };
      slot.pendingSpot = null;
      if (slot.spinTimer <= 0) {
        slot.poolMesh.position.set(sp.x, entry.chalkBaseY, sp.z);
        slot.poolMesh.rotation.set(0, sp.yaw, 0);
        const cx = isCarom ? sp.x : sp.x / caromFitScale;
        const cz = isCarom ? sp.z : sp.z / caromFitScale;
        slot.caromMesh.position.set(cx, entry.chalkBaseY, cz);
        slot.caromMesh.rotation.set(0, sp.yaw, 0);
      }
    }
  };

  const triggerTableChalkSpin = (
    tableIndex: number,
    cubeIndex = 0,
    fromSpot?: { x: number; z: number; yaw: number },
    nextSpot?: { x: number; z: number; yaw: number }
  ) => {
    const entry = dynamicTableBodies[tableIndex];
    if (!entry) return;
    const slot = entry.chalkSlots[cubeIndex === 1 ? 1 : 0];
    if (!slot) return;
    if (fromSpot) slot.spot = { x: fromSpot.x, z: fromSpot.z, yaw: fromSpot.yaw };
    slot.pendingSpot = nextSpot ? { x: nextSpot.x, z: nextSpot.z, yaw: nextSpot.yaw } : null;
    slot.spinTimer = 0.72;
  };

  const updateTableChalk = (dt: number) => {
    for (const entry of dynamicTableBodies) {
      for (const slot of entry.chalkSlots) {
        if (slot.spinTimer <= 0) continue;
        slot.spinTimer = Math.max(0, slot.spinTimer - dt);
        if (slot.spinTimer <= 0) {
          const dest = slot.pendingSpot ?? slot.spot;
          slot.pendingSpot = null;
          slot.spot = dest;
          slot.poolMesh.position.set(dest.x, entry.chalkBaseY, dest.z);
          slot.poolMesh.rotation.set(0, dest.yaw, 0);
          const cx = entry.isCarom ? dest.x : dest.x / caromFitScale;
          const cz = entry.isCarom ? dest.z : dest.z / caromFitScale;
          slot.caromMesh.position.set(cx, entry.chalkBaseY, cz);
          slot.caromMesh.rotation.set(0, dest.yaw, 0);
        } else {
          const u = 1 - slot.spinTimer / 0.72;
          const lift = Math.sin(u * Math.PI) * 0.095;
          const spin = u * Math.PI * 5;
          slot.poolMesh.position.set(slot.spot.x, entry.chalkBaseY + lift, slot.spot.z);
          slot.poolMesh.rotation.set(0, slot.spot.yaw + spin, 0);
          const cx = entry.isCarom ? slot.spot.x : slot.spot.x / caromFitScale;
          const cz = entry.isCarom ? slot.spot.z : slot.spot.z / caromFitScale;
          slot.caromMesh.position.set(cx, entry.chalkBaseY + lift, cz);
          slot.caromMesh.rotation.set(0, slot.spot.yaw + spin, 0);
        }
      }
    }
  };

  if (dynamicBalls) {
    const defaults: GameMode[] = ['pool8', 'pool9', 'libre', 'carom3c'];
    for (let i = 0; i < dynamicBallPools.length; i++) {
      updateTableBalls(i, undefined, defaults[i] || 'pool8');
    }
  }

  return {
    scene,
    scoreboards,
    updateScoreboard(idx: number, summary: HallTableSummary, nowMs?: number) {
      setTableBodyMode(idx, summary.gameMode);
      scoreboards[idx]?.update(summary, nowMs);
    },
    updateTableBalls,
    setTableChalkSpots,
    triggerTableChalkSpin,
    updateTableChalk,
    dispose() {
      disposed = true;
      for (const sb of scoreboards) sb.dispose();
      scene.traverse((obj) => {
        if (obj instanceof T.InstancedMesh) obj.dispose();
      });
      for (const resource of [...materials, ...geometries, ...maps]) resource.dispose();
      scene.clear();
    },
  };
}
