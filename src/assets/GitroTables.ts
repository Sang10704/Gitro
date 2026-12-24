import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CLOTHS, DEFAULT_CLOTH_ID, normalizeClothId, type ClothId, type TableSpec } from '../types/game';
import { getTableOuterBounds } from '../physics/TableCollision';
import { CORNER_GAP, SIDE_GAP, CAROM_OFFSET, railTopY } from '../physics/TableDimensions';

const tau = Math.PI * 2;
const signs = [-1, 1];
type Point = [number, number];
type Geo = T.BufferGeometry;

function rounded(x: number, z: number, r: number) {
  const shape = new T.Shape();
  shape.moveTo(-x + r, -z);
  shape.lineTo(x - r, -z);
  shape.absarc(x - r, -z + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x, z - r);
  shape.absarc(x - r, z - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-x + r, z);
  shape.absarc(-x + r, z - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-x, -z + r);
  shape.absarc(-x + r, -z + r, r, Math.PI, 1.5 * Math.PI, false);
  return shape;
}

// A plan in X/Z, extruded downwards from the specified finished height.
function slab(plan: T.Shape, y: number, depth: number, bevel = 0) {
  return new T.ExtrudeGeometry(plan, {
    depth: depth - 2 * bevel,
    curveSegments: 16,
    bevelEnabled: !!bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  })
    .rotateX(Math.PI / 2)
    .translate(0, y - bevel, 0);
}

function ring(x: number, z: number, r: number, y: number, h: number, width: number, bevel = 0) {
  const plan = rounded(x - bevel, z - bevel, r - bevel);
  plan.holes.push(rounded(x - width + bevel, z - width + bevel, Math.max(0.002, r - width + bevel)));
  return slab(plan, y, h, bevel);
}

// Keep static details in one draw per finish, including the inlays and hardware.
class Parts {
  private batches = new Map<T.Material, Geo[]>();
  add(material: T.Material, geometry: Geo) {
    const list = this.batches.get(material) ?? [];
    list.push(geometry.index ? geometry.toNonIndexed() : geometry);
    this.batches.set(material, list);
  }
  finish(root: T.Group) {
    for (const [mat, list] of this.batches) {
      const mesh = new T.Mesh(list.length === 1 ? list[0] : mergeGeometries(list), mat);
      mesh.name = mat.name;
      mesh.receiveShadow = ['cloth', 'cushions', 'rails'].includes(mat.name);
      root.add(mesh);
    }
  }
}

function finish(name: string, color: string, roughness: number, metalness = 0) {
  const m = new T.MeshStandardMaterial({ color, roughness, metalness });
  m.name = name;
  return m;
}

// Seeded surface maps cached across Pool & Carom tables. Never consume the game's random stream.
const surfaceCache = new Map<'cloth' | 'satin', T.DataTexture>();
function surface(kind: 'cloth' | 'satin') {
  const cached = surfaceCache.get(kind);
  if (cached) return cached;
  let seed = 173;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296;
  const width = 512,
    height = 256;
  const pixels = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++) {
    const streak = random() - 0.5;
    for (let i = 0; i < width; i++) {
      const noise = random() - 0.5;
      let value = 228 + noise * 13 + streak * 6;
      if (kind === 'cloth') {
        value = 230 + noise * 36 + ((i + j) % 2 ? 5 : -5);
      }
      const k = 4 * (i + j * width);
      pixels[k] = pixels[k + 1] = pixels[k + 2] = T.MathUtils.clamp(value, 0, 255);
      pixels[k + 3] = 255;
    }
  }
  const map = new T.DataTexture(pixels, width, height);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.colorSpace = T.SRGBColorSpace;
  map.needsUpdate = true;
  surfaceCache.set(kind, map);
  return map;
}

// Map in metres so grain size stays consistent between the two tables.
function planar(g: Geo, scale: number, alongZ = false) {
  const { position: p, normal: n, uv } = g.attributes;
  for (let i = 0; i < p.count; i++) {
    const side = Math.abs(n.getX(i)) > 0.65;
    const top = Math.abs(n.getY(i)) > 0.65;
    const turn = side || (top && alongZ);
    uv.setXY(
      i,
      (turn ? p.getZ(i) : p.getX(i)) * scale,
      (top ? (turn ? p.getX(i) : p.getZ(i)) : p.getY(i)) * scale * 2,
    );
  }
  return g;
}

// Sweep the cushion cross-section from jaw to jaw. The actual cloth nose,
// not the back of the rubber, defines the playable rectangle.
function cushion(
  spec: TableSpec,
  alongX: boolean,
  sign: number,
  from: number,
  to: number,
  bevelStart: number,
  bevelEnd: number,
  rear: number,
) {
  const h = spec.cushionHeight;
  const edge = alongX ? spec.halfWidth : spec.halfLength;
  const top = railTopY(spec.isCarom) - spec.bedY;
  const profile: Point[] = [
    [0.018, 0],
    [0.0018, h - 0.005],
    [0, h],
    [0.001, h + 0.002],
    [0.008, h + 0.005],
    [rear - 0.004, top - 0.001],
    [rear, top - 0.001],
    [rear, 0],
  ];
  const points: number[] = [];
  const push = (index: number, end: boolean) => {
    const [d, y] = profile[index];
    const u = end ? to + (bevelEnd * d) / rear : from - (bevelStart * d) / rear;
    const v = sign * (edge + d);
    points.push(alongX ? u : v, spec.bedY + y, alongX ? v : u);
  };
  for (let i = 0; i < profile.length; i++) {
    const j = (i + 1) % profile.length;
    push(i, false);
    push(j, false);
    push(j, true);
    push(i, false);
    push(j, true);
    push(i, true);
  }
  for (const end of [true, false])
    for (let i = 1; i < profile.length - 1; i++) {
      push(0, end);
      push(i, end);
      push(i + 1, end);
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array((points.length / 3) * 2), 2));
  geo.computeVertexNormals();
  return planar(geo, 2.5, !alongX);
}

function buildRails(parts: Parts, s: TableSpec, rail: T.Material, cloth: T.Material, leather: T.Material) {
  const { halfLength: l, halfWidth: w, isCarom, bedY } = s;
  const { outerHalfX: x, outerHalfZ: z } = getTableOuterBounds(s);
  const y = railTopY(isCarom),
    back = 0.048;
  const outline = rounded(x - 0.00025, z - 0.00025, 0.106);
  if (isCarom) {
    outline.holes.push(rounded(l + back, w + back, 0.0005));
    for (const k of signs) {
      parts.add(cloth, cushion(s, true, k, -l, l, back, back, back));
      parts.add(cloth, cushion(s, false, k, -w, w, back, back, back));
    }
  } else {
    // The rail cutouts and the cushion end faces meet on the same pocket circles.
    const corner = s.pockets.find((p) => p.x > 0 && p.z > 0)!;
    const middle = s.pockets.find((p) => p.x === 0 && p.z > 0)!;
    const joinX = corner.x - Math.sqrt(corner.radius ** 2 - (w + back - corner.z) ** 2);
    const joinZ = corner.z - Math.sqrt(corner.radius ** 2 - (l + back - corner.x) ** 2);
    const midX = Math.sqrt(middle.radius ** 2 - (w + back - middle.z) ** 2);
    const opening = new T.Path();
    opening.moveTo(-midX, w + back);
    const arc = (cx: number, cz: number, r: number, start: number, end: number) => {
      opening.absarc(cx, cz, r, start, end, true);
      // Rolled leather along the exposed pocket rim with a recessed inner face.
      const lip = new T.Shape();
      lip.absarc(cx, cz, r, start, end, true);
      lip.absarc(cx, cz, r + 0.014, end, start, false);
      lip.closePath();
      parts.add(leather, slab(lip, y + 0.002, 0.004, 0.00025));
    };
    const a = Math.asin((w + back - middle.z) / middle.radius);
    const b = Math.asin((w + back - corner.z) / corner.radius);
    const c = Math.acos((l + back - corner.x) / corner.radius);
    arc(0, middle.z, middle.radius, Math.PI - a, a);
    opening.lineTo(joinX, w + back);
    arc(corner.x, corner.z, corner.radius, Math.PI - b, -c);
    opening.lineTo(l + back, -joinZ);
    arc(corner.x, -corner.z, corner.radius, c, -Math.PI + b);
    opening.lineTo(midX, -w - back);
    arc(0, -middle.z, middle.radius, -a, -Math.PI + a);
    opening.lineTo(-joinX, -w - back);
    arc(-corner.x, -corner.z, corner.radius, -b, -Math.PI - c);
    opening.lineTo(-l - back, joinZ);
    arc(-corner.x, corner.z, corner.radius, -Math.PI + c, -tau + b);
    opening.closePath();
    outline.holes.push(opening);
    const end = joinX - (l - CORNER_GAP),
      side = SIDE_GAP - midX;
    for (const k of signs) {
      parts.add(cloth, cushion(s, true, k, -l + CORNER_GAP, -SIDE_GAP, end, side, back));
      parts.add(cloth, cushion(s, true, k, SIDE_GAP, l - CORNER_GAP, side, end, back));
      parts.add(
        cloth,
        cushion(
          s,
          false,
          k,
          -w + CORNER_GAP,
          w - CORNER_GAP,
          joinZ - w + CORNER_GAP,
          joinZ - w + CORNER_GAP,
          back,
        ),
      );
    }
  }
  parts.add(rail, planar(slab(outline, y, y - bedY + 0.014, 0.00025), 0.68));
}

// A seamless bed with six actual holes for Pool. Tapered cups continue down
// into the cabinet so an overhead or low camera never sees a painted black disk.
function buildBed(parts: Parts, s: TableSpec, felt: T.Material) {
  const { halfLength: l, halfWidth: w, bedY: y } = s;
  const cloth = rounded(l + 0.12, w + 0.12, 0.065);
  const liner = new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: T.DoubleSide });
  liner.name = 'pocket lining';
  for (const p of s.pockets) {
    const cut = new T.Path();
    cut.absarc(p.x, -p.z, p.radius, 0, tau, false);
    cloth.holes.push(cut);
    const path = [
      [p.radius, 0],
      [p.radius, -0.018],
      [p.radius - 0.004, -0.046],
      [0.053, -0.112],
      [0.042, -0.158],
      [0.029, -0.17],
      [0, -0.174],
    ];
    const well = new T.LatheGeometry(
      path.map(([r, h]) => new T.Vector2(r, h)),
      64,
    );
    const values = [];
    const pos = well.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const light = 0.012 * Math.exp(pos.getY(i) * 45);
      values.push(light, light, light * 1.1);
    }
    well.setAttribute('color', new T.Float32BufferAttribute(values, 3));
    parts.add(liner, well.translate(p.x, y, p.z));
  }
  const bed = new T.ShapeGeometry(cloth, 32).rotateX(-Math.PI / 2).translate(0, y, 0);
  parts.add(felt, planar(bed, 1.9));
}

function brand(metal: T.Material) {
  if (typeof document === 'undefined') return metal;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return metal;
  ctx.fillStyle = '#10171e';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#d9e0e5';
  ctx.font = 'bold 104px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('G I T R O', 402, 103);
  ctx.fillRect(688, 48, 3, 96);
  ctx.font = 'bold 44px Arial, sans-serif';
  ctx.fillText('P R O', 845, 99);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  const m = finish('engraving', '#ffffff', 0.33, 0.32);
  m.map = texture;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
  return m;
}

function chassis(
  parts: Parts,
  s: TableSpec,
  body: T.Material,
  metal: T.Material,
  dark: T.Material,
  rubber: T.Material,
) {
  const { outerHalfX: x, outerHalfZ: z } = getTableOuterBounds(s);
  const { bedY: y } = s;
  const r = 0.106;
  const box = (
    m: T.Material,
    a: number,
    b: number,
    c: number,
    w: number,
    h: number,
    d: number,
    bv = 0.002,
  ) => {
    parts.add(m, planar(new RoundedBoxGeometry(w, h, d, 1, bv).translate(a, b, c), 0.78));
  };
  const band = (m: T.Material, inset: number, top: number, height: number, width = 0.035) => {
    parts.add(
      m,
      planar(
        ring(
          x - inset,
          z - inset,
          Math.max(0.02, r - inset),
          top,
          height,
          width,
          Math.min(height * 0.22, 0.002),
        ),
        0.75,
      ),
    );
  };
  // Recessed seams and a projecting metal reveal, flush with the rail footprint.
  // An independent inlay leaves the rest of the metal trim unlit.
  const inlay = finish('rail-inlay', '#afb7bd', .23, .77);
  band(inlay, 0.002, y - 0.014, 0.006);
  band(dark, 0.009, y - 0.02, 0.012);
  band(body, 0.014, y - 0.032, 0.161, 0.026);
  band(metal, 0.015, y - 0.188, 0.006);
  band(dark, 0.029, y - 0.194, 0.02, 0.062);
  box(dark, 0, y - 0.197, 0, 2 * x - 0.12, 0.038, 2 * z - 0.12, 0.009);
  const badge = brand(metal);
  for (const k of signs) {
    // Flush enamel maker's plate and two countersunk fasteners.
    box(metal, 0, y - 0.11, k * (z - 0.012), 0.382, 0.069, 0.006, 0.003);
    parts.add(
      badge,
      new T.PlaneGeometry(0.35, 0.064).rotateY(k < 0 ? Math.PI : 0).translate(0, y - 0.11, k * (z - 0.0082)),
    );
    for (const dir of signs) {
      parts.add(
        dark,
        new T.CylinderGeometry(0.003, 0.003, 0.001, 10)
          .rotateX(Math.PI / 2)
          .translate(dir * 0.182, y - 0.11, k * (z - 0.0088)),
      );
      {
        for (let i = 0; i < 5; i++) {
          parts.add(
            dark,
            new T.BoxGeometry(0.015, 0.073, 0.002)
              .rotateZ(dir * -0.32)
              .translate(dir * (x - 0.4 + i * 0.033), y - 0.11, k * (z - 0.014)),
          );
        }
      }
    }
  }
  // Static soft contact shadows work even when real-time shadows are disabled.
  const shadow = new T.MeshBasicMaterial({
    color: 0x080604,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  shadow.name = 'contact';
  const shade = (cx: number, cz: number, width: number, depth: number, opacity: number, spread: number) => {
    const plane = new T.PlaneGeometry(width, depth, 20, 16);
    const pos = plane.getAttribute('position'),
      rgba = [];
    for (let i = 0; i < pos.count; i++) {
      const r = Math.max(
        0,
        1 - ((2 * pos.getX(i)) / width) ** spread - ((2 * pos.getY(i)) / depth) ** spread,
      );
      rgba.push(1, 1, 1, opacity * r * r);
    }
    plane.setAttribute('color', new T.Float32BufferAttribute(rgba, 4));
    parts.add(shadow, plane.rotateX(-Math.PI / 2).translate(cx, 0.003, cz));
  };
  shade(0, 0, 2 * x, 2 * z, 0.51, 4);
  const foot = (a: number, b: number) => {
    shade(a, b, 0.49, 0.49, 0.76, 2);
    for (const [m, rad, bottom, h] of [
      [rubber, 0.082, 0, 0.018],
      [metal, 0.078, 0.018, 0.022],
      [dark, 0.045, 0.04, 0.039],
    ] as const) {
      parts.add(m, new T.CylinderGeometry(rad * 0.96, rad, h, 32).translate(a, bottom + h / 2, b));
    }
  };
  {
    // Two splayed satin trestles. The lower boots sit on four levellers.
    for (const sx of signs) {
      const a = sx * (x - 0.48);
      box(dark, a, 0.554, 0, 0.35, 0.081, 2 * z - 0.395, 0.016);
      box(metal, a, 0.512, 0, 0.34, 0.009, 2 * z - 0.42);
      for (const sz of signs) {
        const b = sz * (z - 0.31);
        foot(a, b);
        box(body, a, 0.105, b, 0.29, 0.086, 0.285, 0.016);
        box(metal, a, 0.148, b, 0.273, 0.01, 0.272, 0.004);
        for (const [m, dx, width, depth] of [
          [body, 0, 0.26, 0.23],
          [dark, sx * 0.13, 0.004, 0.146],
          [metal, sx * 0.133, 0.003, 0.009],
        ] as const) {
          parts.add(
            m,
            planar(
              new RoundedBoxGeometry(width, 0.417, depth, 1, 0.01)
                .rotateX(-sz * 0.39)
                .translate(a + dx, 0.33, b - sz * 0.071),
              1.1,
            ),
          );
        }
      }
      box(dark, a, 0.283, 0, 0.145, 0.105, 2 * z - 0.83, 0.009);
    }
    box(dark, 0, 0.475, 0, 2 * (x - 0.48) + 0.05, 0.153, 0.242, 0.016);
  }
}

function addSightMarks(parts: Parts, s: TableSpec, pearl: T.Material, metal: T.Material) {
  const top = railTopY(s.isCarom);
  for (const k of signs)
    for (const long of [true, false]) {
      const count = long ? 8 : 4;
      const span = long ? s.halfLength : s.halfWidth;
      for (let i = 1; i < count; i++) {
        if (long && !s.isCarom && i === 4) continue;
        const u = span * ((i * 2) / count - 1);
        const v = k * (long ? s.halfWidth + 0.103 : s.halfLength + 0.091);
        for (const [m, size, h] of [
          [metal, 0.015, 0.00016],
          [pearl, 0.011, 0.00032],
        ] as const) {
          const diamond = new T.BoxGeometry(size, 0.0002, size).rotateY(Math.PI / 4);
          diamond.scale(long ? 0.78 : 1.23, 1, long ? 1.23 : 0.78);
          parts.add(m, diamond.translate(long ? u : v, top + h, long ? v : u));
        }
      }
    }
}

const clothLogoCache = new Map<'silver' | 'gold', T.Texture>();
function makeClothLogoTexture(style: 'silver' | 'gold'): T.Texture {
  const cached = clothLogoCache.get(style);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const px = style === 'gold' ? new Uint8Array([238, 204, 136, 255]) : new Uint8Array([228, 240, 252, 255]);
    const fallback = new T.DataTexture(px, 1, 1);
    fallback.colorSpace = T.SRGBColorSpace;
    fallback.needsUpdate = true;
    clothLogoCache.set(style, fallback);
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 340;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const fallback = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    fallback.needsUpdate = true;
    return fallback;
  }

  ctx.clearRect(0, 0, 1024, 340);
  const ink = style === 'gold' ? '#f5d48f' : '#e6f1fa';
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;

  // Hairline editorial frame with diamond corner accents
  ctx.lineWidth = 2.4;
  ctx.strokeRect(44, 32, 936, 276);
  ctx.lineWidth = 1.2;
  ctx.strokeRect(56, 44, 912, 252);

  for (const [dx, dy] of [
    [44, 32],
    [980, 32],
    [44, 308],
    [980, 308],
  ]) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
  }

  // Center diamond crest above wordmark
  ctx.save();
  ctx.translate(512, 82);
  ctx.rotate(Math.PI / 4);
  ctx.lineWidth = 2.2;
  ctx.strokeRect(-11, -11, 22, 22);
  ctx.fillRect(-4.5, -4.5, 9, 9);
  ctx.restore();

  // Main tracked GITRO wordmark
  ctx.font = '600 96px Georgia, "Noto Serif Variable", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('G  I  T  R  O', 512, 166);

  // Subtle horizontal divider rules & club subtitle
  ctx.fillRect(230, 222, 150, 1.8);
  ctx.fillRect(644, 222, 150, 1.8);
  ctx.save();
  ctx.translate(512, 223);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-3.5, -3.5, 7, 7);
  ctx.restore();

  ctx.font = '600 24px "Inter", Arial, sans-serif';
  ctx.fillText('B I L L I A R D S   C L U B', 512, 254);

  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  clothLogoCache.set(style, tex);
  return tex;
}

const clothThumbCache = new Map<ClothId, string>();
export function getClothCardThumbnailDataUrl(rawId: ClothId): string {
  const id = normalizeClothId(rawId);
  const hit = clothThumbCache.get(id);
  if (hit) return hit;
  const info = CLOTHS[id];
  const hasLogo = info.logoStyle !== 'none';
  const crestInk = info.logoStyle === 'gold' ? '#f4d395' : '#e2eef8';
  const crestAlpha = hasLogo ? '0.42' : '0';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 112">
    <defs>
      <linearGradient id="rail" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#313b45"/>
        <stop offset="100%" stop-color="#192027"/>
      </linearGradient>
      <radialGradient id="felt" cx="50%" cy="44%" r="68%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.13"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.24"/>
      </radialGradient>
    </defs>
    <rect width="180" height="112" rx="10" fill="url(#rail)"/>
    <rect x="6" y="6" width="168" height="100" rx="7" fill="none" stroke="#9aa4ad" stroke-opacity="0.32" stroke-width="1"/>
    <polygon points="90,11 93.5,14.5 90,18 86.5,14.5" fill="#fff3d4" fill-opacity="0.88"/>
    <polygon points="46,11 49.5,14.5 46,18 42.5,14.5" fill="#fff3d4" fill-opacity="0.72"/>
    <polygon points="134,11 137.5,14.5 134,18 130.5,14.5" fill="#fff3d4" fill-opacity="0.72"/>
    <rect x="18" y="22" width="144" height="72" rx="4" fill="${info.color}"/>
    <rect x="18" y="22" width="144" height="72" rx="4" fill="url(#felt)"/>
    <rect x="18" y="22" width="144" height="4.5" fill="#000000" fill-opacity="0.22"/>
    <rect x="18" y="22" width="4.5" height="72" fill="#000000" fill-opacity="0.16"/>
    <circle cx="20" cy="24" r="9" fill="#0f1317"/>
    <circle cx="160" cy="24" r="9" fill="#0f1317"/>
    <circle cx="20" cy="92" r="9" fill="#0f1317"/>
    <circle cx="160" cy="92" r="9" fill="#0f1317"/>
    <circle cx="132" cy="58" r="2.2" fill="${info.spotColor}" fill-opacity="0.8"/>
    ${
      hasLogo
        ? `<g opacity="${crestAlpha}" fill="${crestInk}" stroke="${crestInk}">
             <rect x="52" y="42" width="76" height="32" fill="none" stroke-width="1"/>
             <text x="90" y="60" font-family="Georgia,serif" font-size="13" font-weight="600" letter-spacing="3.5" text-anchor="middle" stroke="none">GITRO</text>
           </g>`
        : ''
    }
  </svg>`;
  const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  clothThumbCache.set(id, url);
  return url;
}

export function applyTableCloth(tableRoot: T.Object3D | null | undefined, rawClothId?: ClothId | string | null) {
  if (!tableRoot) return;
  const clothId = normalizeClothId(rawClothId);
  const info = CLOTHS[clothId] ?? CLOTHS[DEFAULT_CLOTH_ID];

  const clothMesh = tableRoot.getObjectByName('cloth') as T.Mesh | undefined;
  if (clothMesh && clothMesh.material instanceof T.MeshStandardMaterial) {
    clothMesh.material.color.set(info.color);
  }
  const cushionMesh = tableRoot.getObjectByName('cushions') as T.Mesh | undefined;
  if (cushionMesh && cushionMesh.material instanceof T.MeshStandardMaterial) {
    cushionMesh.material.color.set(info.color).multiplyScalar(0.85);
  }
  const spotsMesh = tableRoot.getObjectByName('carom-spots') as T.Mesh | undefined;
  if (spotsMesh && spotsMesh.material instanceof T.MeshBasicMaterial) {
    spotsMesh.material.color.set(info.spotColor);
  }
  const logoMesh = tableRoot.getObjectByName('cloth-logo') as T.Mesh | undefined;
  if (logoMesh && logoMesh.material instanceof T.MeshStandardMaterial) {
    if (info.logoStyle === 'none') {
      logoMesh.visible = false;
    } else {
      const nextTex = makeClothLogoTexture(info.logoStyle);
      if (logoMesh.material.map !== nextTex) {
        logoMesh.material.map = nextTex;
        logoMesh.material.needsUpdate = true;
      }
      logoMesh.material.opacity = info.logoOpacity;
      logoMesh.visible = true;
    }
  }
}

export function buildGitroTable(s: TableSpec, initialClothId: ClothId = DEFAULT_CLOTH_ID) {
  const root = new T.Group(),
    parts = new Parts();
  const isCarom = s.isCarom;
  root.name = 'Gitro Pro';
  const body = finish('cabinet', '#232b33', 0.38, 0.32);
  body.map = surface('satin');
  body.bumpMap = body.map;
  body.bumpScale = 0.00028;
  const rail = body.clone();
  rail.name = 'rails';
  rail.roughness = 0.235;
  rail.envMapIntensity = 1.18;
  rail.bumpScale = .00016;
  const metal = finish('trim', '#afb7bd', 0.28, 0.77);
  const pearl = finish('mother-of-pearl', '#fff3d4', 0.2, 0.22);
  const dark = finish('recesses', '#101419', 0.5, 0.22);
  const rubber = finish('rubber', '#151315', 0.88);
  const leather = finish('leather', '#18161a', 0.59);
  leather.side = T.DoubleSide;
  const felt = finish('cloth', '#12639b', 0.89);
  felt.map = surface('cloth');
  felt.bumpMap = felt.map;
  felt.bumpScale = 0.00018;
  felt.envMapIntensity = 0.36;
  const cushions = felt.clone();
  cushions.name = 'cushions';
  cushions.side = T.DoubleSide;
  cushions.color.multiplyScalar(0.85);
  buildBed(parts, s, felt);
  buildRails(parts, s, rail, cushions, leather);
  chassis(parts, s, body, metal, dark, rubber);
  addSightMarks(parts, s, pearl, metal);
  if (isCarom) {
    // Printed cloth spots, including both opening positions on the head string.
    const ink = new T.MeshBasicMaterial({
      color: '#103854',
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    ink.name = 'carom-spots';
    for (const [x, z] of [
      [s.headStringX, -CAROM_OFFSET],
      [s.headStringX, 0],
      [s.headStringX, CAROM_OFFSET],
      [0, 0],
      [s.footSpotX, 0],
    ]) {
      parts.add(ink, new T.CircleGeometry(0.006, 24).rotateX(-Math.PI / 2).translate(x, s.bedY + 0.0001, z));
    }
  }
  parts.finish(root);

  // Subtle woven Gitro center crest decal (hidden on plain tournament cloths, O(1) toggleable without mesh rebuild)
  const logoMat = new T.MeshStandardMaterial({
    color: '#ffffff',
    map: makeClothLogoTexture('silver'),
    roughness: 0.96,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  logoMat.name = 'cloth-logo-mat';
  const logoW = isCarom ? 1.24 : 1.12;
  const logoH = logoW * (340 / 1024);
  const logoGeo = new T.PlaneGeometry(logoW, logoH).rotateX(-Math.PI / 2).translate(0, s.bedY + 0.00018, 0);
  const logoMesh = new T.Mesh(logoGeo, logoMat);
  logoMesh.name = 'cloth-logo';
  logoMesh.receiveShadow = true;
  logoMesh.visible = false;
  root.add(logoMesh);

  applyTableCloth(root, initialClothId);
  return root;
}
