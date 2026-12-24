import { buildPointerCue } from './PointerCue';
import { buildSteelCue } from './SteelCue';
import { buildAnglerCue, prepareRodBend } from './AnglerCue';
import { buildDongSon } from './DongSon';
import {buildBlade,buildFlux,buildRecon} from './SignatureCues';
import { drawStroke } from './StrokeInk';
import * as THREE from 'three';
import type { CueId } from '../types/game';

/**
 * High-contrast Aramith Tournament TV color palette so every ball (especially
 * 1 Yellow vs 5 Orange, 3 Red vs 7 Maroon, 2 Blue vs 4 Purple vs 8 Black)
 * is unmistakably distinct under any room lighting and on mobile screens.
 */
export const TOURNAMENT_POOL_BALL_COLORS: Record<number, string> = {
  1: '#f5c400', // Vivid Canary Yellow
  2: '#1652e0', // Royal Cobalt Blue
  3: '#e81e25', // Bright Vermilion Red
  4: '#7e22ce', // Rich Tournament Violet
  5: '#ff6d00', // Vivid Tangerine Orange
  6: '#11823b', // Emerald Tournament Green
  7: '#631915', // Deep Chestnut Burgundy
  8: '#101216', // Jet Phenolic Black
  9: '#f5c400',
  10: '#1652e0',
  11: '#e81e25',
  12: '#7e22ce',
  13: '#ff6d00',
  14: '#11823b',
  15: '#631915',
};

const IVORY_BASE = '#fbfaf3';

function tryCreateCanvas2D(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx || typeof ctx.fillRect !== 'function' || typeof ctx.createLinearGradient !== 'function') return null;
  return { canvas, ctx };
}

function makeFallbackDataTexture(r = 220, g = 205, b = 175): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Draws a true-circle dot on an equirectangular (2:1) spherical texture,
 * compensating horizontal radius by 1/cos(latitude) so dots never stretch.
 */
function drawEquirectSphereDot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  uNorm: number,
  vNorm: number,
  angularRadiusRad: number,
  fill: string
) {
  const cx = uNorm * w;
  const cy = vNorm * h;
  const lat = (0.5 - vNorm) * Math.PI;
  const cosLat = Math.max(0.28, Math.cos(lat));
  const ry = (angularRadiusRad / Math.PI) * h;
  const rx = ry / cosLat;

  for (const wrapOffset of [-w, 0, w]) {
    const x = cx + wrapOffset;
    if (x + rx < 0 || x - rx > w) continue;
    ctx.beginPath();
    ctx.ellipse(x, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function makeCueMeaslesTexture(): THREE.Texture {
  const w = 512;
  const h = 256;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(250, 248, 240);
  const { canvas, ctx } = surface;

  ctx.fillStyle = IVORY_BASE;
  ctx.fillRect(0, 0, w, h);

  // 6 Aramith Pro-Cup red measles spots so spin/roll is immediately readable
  const spots: Array<[number, number]> = [
    [0.125, 0.5],
    [0.375, 0.5],
    [0.625, 0.5],
    [0.875, 0.5],
    [0.25, 0.22],
    [0.75, 0.78],
  ];
  for (const [u, v] of spots) {
    drawEquirectSphereDot(ctx, w, h, u, v, 0.105, '#d62424');
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeNumberedPoolBallTexture(ballNumber: number): THREE.Texture {
  const w = 512;
  const h = 256;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(230, 60, 40);
  const { canvas, ctx } = surface;

  const mainColor = TOURNAMENT_POOL_BALL_COLORS[ballNumber] || '#e81e25';
  const isStripe = ballNumber >= 9 && ballNumber <= 15;

  if (isStripe) {
    ctx.fillStyle = IVORY_BASE;
    ctx.fillRect(0, 0, w, h);

    const bandTop = Math.round(h * 0.235);
    const bandHeight = Math.round(h * 0.53);
    ctx.fillStyle = mainColor;
    ctx.fillRect(0, bandTop, w, bandHeight);

    // Crisp micro hairline along stripe borders for high-contrast definition
    ctx.fillStyle = 'rgba(15, 18, 22, 0.22)';
    ctx.fillRect(0, bandTop - 1, w, 2);
    ctx.fillRect(0, bandTop + bandHeight - 1, w, 2);
  } else {
    ctx.fillStyle = mainColor;
    ctx.fillRect(0, 0, w, h);
  }

  // Opposite equatorial medallions (at equator cos(lat)=1, 2:1 texture has isotropic pixels!)
  const centers = [w * 0.25, w * 0.75];
  const cy = h * 0.5;
  const medallionR = isStripe ? 34 : 35;

  for (const cx of centers) {
    ctx.beginPath();
    ctx.arc(cx, cy, medallionR, 0, Math.PI * 2);
    ctx.fillStyle = IVORY_BASE;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, medallionR - 1.5, 0, Math.PI * 2);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(15, 18, 24, 0.24)';
    ctx.stroke();

    const label = String(ballNumber);
    ctx.fillStyle = '#0c0e12';
    ctx.font = ballNumber >= 10 ? '800 31px Inter, system-ui, sans-serif' : '800 36px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 1);

    // Underline 6 and 9 so orientation is unambiguous
    if (ballNumber === 6 || ballNumber === 9) {
      ctx.fillRect(cx - 10, cy + 18, 20, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeCaromProTexture(baseHex: string, spotHex: string): THREE.Texture {
  const w = 512;
  const h = 256;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(240, 200, 40);
  const { canvas, ctx } = surface;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  const spots: Array<[number, number]> = [
    [0.125, 0.5],
    [0.375, 0.5],
    [0.625, 0.5],
    [0.875, 0.5],
    [0.25, 0.22],
    [0.75, 0.78],
  ];
  for (const [u, v] of spots) {
    drawEquirectSphereDot(ctx, w, h, u, v, 0.125, spotHex);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

export function buildGitroChalkCube(envTexture?: THREE.Texture): THREE.Group {
  const size = 0.025;
  const g = new THREE.Group();
  g.name = 'gitro-chalk-cube';

  // Side paper wrap texture: deep Gitro navy with thin champagne-gold border & bold serif "G"
  const sideSurface = tryCreateCanvas2D(512, 512);
  let sideTex: THREE.Texture;
  if (sideSurface) {
    const { canvas, ctx } = sideSurface;
    ctx.fillStyle = '#0b1c2c';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle matte paper fiber grain
    for (let i = 0; i < 650; i++) {
      const gx = (i * 73) % 512;
      const gy = (i * 197) % 512;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(gx, gy, 3, 18);
    }

    // Crisp champagne-gold double-corner border
    ctx.strokeStyle = '#f4d395';
    ctx.lineWidth = 10;
    ctx.strokeRect(28, 36, 456, 440);
    ctx.strokeStyle = 'rgba(244, 211, 149, 0.38)';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 56, 416, 400);

    // Small top bar accent
    ctx.fillStyle = '#1d5fb8';
    ctx.fillRect(28, 0, 456, 22);

    // Centered bold serif "G"
    ctx.fillStyle = '#f4d395';
    ctx.font = '700 286px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('G', 256, 240);

    // Subtle GITRO micro-label
    ctx.fillStyle = 'rgba(244, 211, 149, 0.85)';
    ctx.font = '600 34px Inter, system-ui, sans-serif';
    ctx.fillText('G I T R O', 256, 408);

    sideTex = new THREE.CanvasTexture(canvas);
    sideTex.colorSpace = THREE.SRGBColorSpace;
    sideTex.anisotropy = 8;
  } else {
    sideTex = makeFallbackDataTexture(11, 28, 44);
  }

  const sideMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    roughness: 0.72,
    metalness: 0.08,
    envMap: envTexture ?? null,
    envMapIntensity: 0.45,
    side: THREE.DoubleSide,
  });
  const bottomMat = new THREE.MeshStandardMaterial({
    color: '#081521',
    roughness: 0.85,
    metalness: 0.04,
  });
  const lipMat = new THREE.MeshStandardMaterial({
    color: '#0b1c2c',
    roughness: 0.76,
    metalness: 0.08,
    envMap: envTexture ?? null,
    envMapIntensity: 0.35,
  });

  const half = size * 0.5;
  const wallGeo = new THREE.PlaneGeometry(size, size);

  const makeWall = (x: number, y: number, z: number, ry: number) => {
    const w = new THREE.Mesh(wallGeo, sideMat);
    w.position.set(x, y, z);
    w.rotation.y = ry;
    w.castShadow = true;
    w.receiveShadow = true;
    return w;
  };

  // Open-top outer paper wrap (4 vertical G-monogram walls + bottom face)
  g.add(makeWall(0, half, half, 0));
  g.add(makeWall(0, half, -half, Math.PI));
  g.add(makeWall(half, half, 0, Math.PI / 2));
  g.add(makeWall(-half, half, 0, -Math.PI / 2));

  const bottomFace = new THREE.Mesh(wallGeo, bottomMat);
  bottomFace.rotation.x = Math.PI / 2;
  bottomFace.position.y = 0;
  bottomFace.receiveShadow = true;
  g.add(bottomFace);

  // Subtle top paper wrap fold rim around the 4 outer edges
  const lipT = 0.0012;
  const lipH = 0.0005;
  const lipGeoX = new THREE.BoxGeometry(size, lipH, lipT);
  const lipGeoZ = new THREE.BoxGeometry(lipT, lipH, size - lipT * 2);
  const lipY = size + lipH * 0.5 - 0.0002;

  const lipFront = new THREE.Mesh(lipGeoX, lipMat);
  lipFront.position.set(0, lipY, half - lipT * 0.5);
  const lipBack = new THREE.Mesh(lipGeoX, lipMat);
  lipBack.position.set(0, lipY, -(half - lipT * 0.5));
  const lipRight = new THREE.Mesh(lipGeoZ, lipMat);
  lipRight.position.set(half - lipT * 0.5, lipY, 0);
  const lipLeft = new THREE.Mesh(lipGeoZ, lipMat);
  lipLeft.position.set(-(half - lipT * 0.5), lipY, 0);
  for (const lip of [lipFront, lipBack, lipRight, lipLeft]) {
    lip.castShadow = true;
    lip.receiveShadow = true;
    g.add(lip);
  }

  // Real 3D sculpted concave blue chalk crater
  const innerSize = size - 0.0004;
  const topGeo = new THREE.PlaneGeometry(innerSize, innerSize, 36, 36);
  topGeo.rotateX(-Math.PI / 2);

  const posAttr = topGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const colCenter = new THREE.Color('#08224f');
  const colRim = new THREE.Color('#387ae0');
  const colTemp = new THREE.Color();

  const craterRadius = size * 0.41;
  const craterDepth = 0.0068;
  const rimY = size - 0.00025;

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const r = Math.hypot(vx, vz);

    const hash = Math.sin(vx * 12451.7 + vz * 8731.3) * 43758.5453;
    const grain = (hash - Math.floor(hash)) - 0.5;

    let vy = rimY;
    let colorMix = 1.0;

    if (r < craterRadius) {
      const t = r / craterRadius;
      const bowl = Math.pow(1 - t * t, 1.15);
      vy = rimY - craterDepth * bowl + grain * 0.00012;
      colorMix = Math.pow(t, 0.88);
    } else {
      vy = rimY + grain * 0.00014;
      colorMix = 0.94 + grain * 0.1;
    }

    posAttr.setY(i, vy);
    colTemp.copy(colCenter).lerp(colRim, Math.min(1, Math.max(0, colorMix)));
    const shade = 1 + grain * 0.05;
    colors[i * 3] = Math.min(1, Math.max(0, colTemp.r * shade));
    colors[i * 3 + 1] = Math.min(1, Math.max(0, colTemp.g * shade));
    colors[i * 3 + 2] = Math.min(1, Math.max(0, colTemp.b * shade));
  }

  topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  topGeo.computeVertexNormals();

  const topMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const chalkTop = new THREE.Mesh(topGeo, topMat);
  chalkTop.castShadow = true;
  chalkTop.receiveShadow = true;
  g.add(chalkTop);

  return g;
}

export function buildTournamentBalls(envTexture: THREE.Texture): {
  ballGeometry: THREE.BufferGeometry;
  ballMaterials: Map<number, THREE.MeshStandardMaterial>;
} {
  const ballGeometry = new THREE.SphereGeometry(1, 36, 26);
  const ballMaterials = new Map<number, THREE.MeshStandardMaterial>();

  const makePhenolicMat = (tex: THREE.Texture) =>
    new THREE.MeshPhysicalMaterial({
      map: tex,
      roughness: 0.08,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      reflectivity: 0.9,
      envMap: envTexture,
      envMapIntensity: 1.25,
    });

  ballMaterials.set(0, makePhenolicMat(makeCueMeaslesTexture()));
  for (let id = 1; id <= 15; id++) {
    ballMaterials.set(id, makePhenolicMat(makeNumberedPoolBallTexture(id)));
  }

  // Carom 3-Cushion & Libre spotted phenolic balls (100 White, 101 Yellow, 102 Red)
  ballMaterials.set(100, makePhenolicMat(makeCaromProTexture(IVORY_BASE, '#dc2626')));
  ballMaterials.set(101, makePhenolicMat(makeCaromProTexture('#f5b400', '#dc2626')));
  ballMaterials.set(102, makePhenolicMat(makeCaromProTexture('#d91e24', '#fbfaf3')));

  return { ballGeometry, ballMaterials };
}

/**
 * Builds a lathe segment aligned along the +Z cue axis (z = 0 is cue tip, z = 1.47 is butt cap).
 * `profile` is an array of `[zMeters, radiusMeters]` points.
 */
function makeCueLatheSegment(
  profile: Array<[number, number]>,
  material: THREE.Material,
  radialSegments = 48
): THREE.Mesh {
  const pts = profile.map(([z, r]) => new THREE.Vector2(Math.max(0.0001, r), z));
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  // Rotate +Y lathe axis onto +Z cue axis
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

function makeStandardTipAndFerrule(
  envTexture: THREE.Texture,
  opts?: { ferruleLen?: number; ferruleColor?: string; tipChalkColor?: string; layeredTip?: boolean }
): THREE.Group {
  const g = new THREE.Group();
  const ferruleLen = opts?.ferruleLen ?? 0.018;
  const chalkMat = new THREE.MeshStandardMaterial({
    color: opts?.tipChalkColor ?? '#1e78b4',
    roughness: 0.88,
    metalness: 0.02,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: opts?.layeredTip ? '#3b1214' : '#3d281c',
    roughness: 0.65,
    metalness: 0.05,
  });
  const ferruleMat = new THREE.MeshPhysicalMaterial({
    color: opts?.ferruleColor ?? '#f5f1e4',
    roughness: 0.2,
    metalness: 0.02,
    clearcoat: 0.5,
    envMap: envTexture,
    envMapIntensity: 0.6,
  });

  // Domed chalked crown z = 0.000 .. 0.0055
  g.add(
    makeCueLatheSegment(
      [
        [0.0, 0.0002],
        [0.0014, 0.0036],
        [0.0034, 0.0055],
        [0.0055, 0.0062],
      ],
      chalkMat,
      36
    )
  );
  // Leather tip body z = 0.0055 .. 0.011
  g.add(
    makeCueLatheSegment(
      [
        [0.0055, 0.0062],
        [0.011, 0.00625],
      ],
      leatherMat,
      36
    )
  );
  // Ferrule z = 0.011 .. 0.011 + ferruleLen
  g.add(
    makeCueLatheSegment(
      [
        [0.011, 0.00625],
        [0.011 + ferruleLen, 0.0064],
      ],
      ferruleMat,
      36
    )
  );
  return g;
}

function makeMapleWoodTexture(): THREE.Texture {
  const w = 512;
  const h = 256;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(234, 211, 171);
  const { canvas: c, ctx } = surface;
  ctx.fillStyle = '#ead3ab';
  ctx.fillRect(0, 0, w, h);

  // Subtle longitudinal maple fibers
  for (let i = 0; i < 220; i++) {
    const x = (i / 220) * w;
    const alpha = 0.03 + (i % 7) * 0.008;
    ctx.fillStyle = i % 2 === 0 ? `rgba(168, 122, 68, ${alpha})` : `rgba(255, 245, 224, ${alpha})`;
    ctx.fillRect(x, 0, 1.5, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function makeClassicSpliceButtTexture(): THREE.Texture {
  const w = 512;
  const h = 1024;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(74, 31, 20);
  const { canvas: c, ctx } = surface;

  // Forearm maple top (v: 0..0.45), rosewood sleeve bottom (v: 0.45..1)
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#e5caa0');
  bg.addColorStop(0.36, '#dfb986');
  bg.addColorStop(0.37, '#4a1f14');
  bg.addColorStop(0.88, '#38150d');
  bg.addColorStop(0.89, '#f2ead9');
  bg.addColorStop(0.92, '#f2ead9');
  bg.addColorStop(0.925, '#26100a');
  bg.addColorStop(1, '#26100a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Wood grain streaks
  for (let i = 0; i < 180; i++) {
    const x = ((i * 37) % w);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(20, 8, 4, 0.09)' : 'rgba(255, 220, 175, 0.05)';
    ctx.fillRect(x, 0, 2, h);
  }

  // 4 classic tournament spliced points with crimson + ebony veneers pointing toward tip (v -> 0.04)
  const numPoints = 4;
  const segW = w / numPoints;
  for (let p = 0; p < numPoints; p++) {
    const cx = (p + 0.5) * segW;
    const baseY = h * 0.38;
    const tipY = h * 0.045;

    // Outer ebony veneer
    ctx.beginPath();
    ctx.moveTo(cx - segW * 0.44, baseY);
    ctx.lineTo(cx, tipY);
    ctx.lineTo(cx + segW * 0.44, baseY);
    ctx.closePath();
    ctx.fillStyle = '#1b110e';
    ctx.fill();

    // Middle crimson veneer
    ctx.beginPath();
    ctx.moveTo(cx - segW * 0.35, baseY);
    ctx.lineTo(cx, tipY + 26);
    ctx.lineTo(cx + segW * 0.35, baseY);
    ctx.closePath();
    ctx.fillStyle = '#9e231b';
    ctx.fill();

    // Inner rosewood core point
    ctx.beginPath();
    ctx.moveTo(cx - segW * 0.26, baseY);
    ctx.lineTo(cx, tipY + 52);
    ctx.lineTo(cx + segW * 0.26, baseY);
    ctx.closePath();
    ctx.fillStyle = '#4a1f14';
    ctx.fill();

    // Diamond ivory inlay inside butt sleeve
    const dy = h * 0.68;
    ctx.beginPath();
    ctx.moveTo(cx, dy - 26);
    ctx.lineTo(cx + 14, dy);
    ctx.lineTo(cx, dy + 26);
    ctx.lineTo(cx - 14, dy);
    ctx.closePath();
    ctx.fillStyle = '#f5ecd8';
    ctx.fill();
  }

  // Subtle Irish-linen black/brown speckled wrap zone (v: 0.41..0.78)
  ctx.fillStyle = '#191412';
  ctx.fillRect(0, h * 0.40, w, h * 0.36);
  for (let y = Math.floor(h * 0.40); y < Math.floor(h * 0.76); y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(255, 240, 220, 0.12)' : 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, y, w, 1.4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 1. Classic House / Tournament Maple & 4-Point Rosewood Cue
 */
function buildClassicWoodCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  cue.add(makeStandardTipAndFerrule(envTexture, { ferruleLen: 0.019 }));

  const mapleMat = new THREE.MeshPhysicalMaterial({
    map: makeMapleWoodTexture(),
    roughness: 0.28,
    metalness: 0.02,
    clearcoat: 0.48,
    clearcoatRoughness: 0.18,
    envMap: envTexture,
    envMapIntensity: 0.65,
  });
  cue.add(
    makeCueLatheSegment(
      [
        [0.030, 0.0064],
        [0.360, 0.0081],
        [0.735, 0.0105],
      ],
      mapleMat
    )
  );

  // Brass joint collar + black phenolic rings (0.735 .. 0.764)
  const blackRingMat = new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.3, metalness: 0.1 });
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#dfb256',
    roughness: 0.18,
    metalness: 0.92,
    envMap: envTexture,
    envMapIntensity: 1.1,
  });
  cue.add(makeCueLatheSegment([[0.735, 0.0105], [0.741, 0.0106]], blackRingMat));
  cue.add(makeCueLatheSegment([[0.741, 0.01065], [0.758, 0.0108]], brassMat));
  cue.add(makeCueLatheSegment([[0.758, 0.0108], [0.764, 0.0109]], blackRingMat));

  // Spliced 4-point rosewood butt with 2K clearcoat gloss (0.764 .. 1.446)
  const buttMat = new THREE.MeshPhysicalMaterial({
    map: makeClassicSpliceButtTexture(),
    roughness: 0.22,
    metalness: 0.04,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    envMap: envTexture,
    envMapIntensity: 0.85,
  });
  cue.add(
    makeCueLatheSegment(
      [
        [0.764, 0.0109],
        [1.10, 0.0135],
        [1.446, 0.0158],
      ],
      buttMat
    )
  );

  // Black rubber bumper (1.446 .. 1.470)
  const rubberMat = new THREE.MeshStandardMaterial({ color: '#151518', roughness: 0.85, metalness: 0.02 });
  cue.add(
    makeCueLatheSegment(
      [
        [1.446, 0.0158],
        [1.452, 0.0152],
        [1.464, 0.0144],
        [1.470, 0.0003],
      ],
      rubberMat,
      36
    )
  );
  return cue;
}

function makeCarbonWeaveTextures(): { map: THREE.Texture; bump: THREE.Texture } {
  const size = 256;
  const s1 = tryCreateCanvas2D(size, size);
  const s2 = tryCreateCanvas2D(size, size);
  if (!s1 || !s2) {
    return { map: makeFallbackDataTexture(24, 28, 34), bump: makeFallbackDataTexture(128, 128, 128) };
  }
  const { canvas: c, ctx } = s1;
  const { canvas: b, ctx: bctx } = s2;

  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // 2x2 Twill 3K carbon weave tile
  const cell = 8;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const step = ((x / cell) + (y / cell)) % 4;
      const bright = step < 2;
      ctx.fillStyle = bright ? '#262b34' : '#0f1216';
      ctx.fillRect(x, y, cell - 1, cell - 1);
      ctx.fillStyle = bright ? 'rgba(148, 163, 184, 0.14)' : 'rgba(0, 0, 0, 0.3)';
      ctx.fillRect(x + 1, y + 1, cell - 3, 2);

      bctx.fillStyle = bright ? '#b8b8b8' : '#4a4a4a';
      bctx.fillRect(x, y, cell - 1, cell - 1);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 26);
  map.anisotropy = 8;

  const bump = new THREE.CanvasTexture(b);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(3, 26);
  return { map, bump };
}

function makeSportLeatherGripBump(): THREE.Texture {
  const s = 128;
  const surface = tryCreateCanvas2D(s, s);
  if (!surface) return makeFallbackDataTexture(160, 160, 160);
  const { canvas: c, ctx } = surface;
  ctx.fillStyle = '#b0b0b0';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#242424';
  for (let y = 4; y < s; y += 16) {
    for (let x = (y % 32 === 4 ? 4 : 12); x < s; x += 16) {
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 16);
  return tex;
}

/**
 * 2. Pro Carbon Fiber Cue (3K Twill Carbon Shaft + Titanium Uni-Loc + Perforated Sport Grip)
 */
function buildProCarbonCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.0075, // Short low-deflection vault plate
      ferruleColor: '#f8fafc',
      tipChalkColor: '#0284c7',
      layeredTip: true,
    })
  );

  const weave = makeCarbonWeaveTextures();
  const carbonShaftMat = new THREE.MeshPhysicalMaterial({
    map: weave.map,
    bumpMap: weave.bump,
    bumpScale: 0.00045,
    roughness: 0.25,
    metalness: 0.2,
    clearcoat: 0.36,
    clearcoatRoughness: 0.24,
    envMap: envTexture,
    envMapIntensity: 0.9,
  });
  cue.add(
    makeCueLatheSegment(
      [
        [0.0185, 0.0063],
        [0.40, 0.0079],
        [0.740, 0.0106],
      ],
      carbonShaftMat
    )
  );

  // Brushed Titanium Joint + Cyan Anodized Trim Rings (0.740 .. 0.772)
  const tiMat = new THREE.MeshStandardMaterial({
    color: '#d8e0e8',
    roughness: 0.17,
    metalness: 0.95,
    envMap: envTexture,
    envMapIntensity: 1.2,
  });
  const cyanRingMat = new THREE.MeshStandardMaterial({
    color: '#06b6d4',
    emissive: new THREE.Color('#083344'),
    emissiveIntensity: 0.35,
    roughness: 0.2,
    metalness: 0.85,
    envMap: envTexture,
  });
  cue.add(makeCueLatheSegment([[0.740, 0.01065], [0.744, 0.0107]], cyanRingMat));
  cue.add(makeCueLatheSegment([[0.744, 0.0107], [0.768, 0.0109]], tiMat));
  cue.add(makeCueLatheSegment([[0.768, 0.0109], [0.772, 0.01095]], cyanRingMat));

  // Gloss Carbon Forearm (0.772 .. 0.945)
  const glossCarbonMat = new THREE.MeshPhysicalMaterial({
    map: weave.map,
    bumpMap: weave.bump,
    bumpScale: 0.0003,
    roughness: 0.14,
    metalness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMap: envTexture,
    envMapIntensity: 1.1,
  });
  cue.add(makeCueLatheSegment([[0.772, 0.01095], [0.940, 0.0124]], glossCarbonMat));
  cue.add(makeCueLatheSegment([[0.940, 0.01245], [0.946, 0.0125]], tiMat));

  // Perforated Matte Sport Leather Wrap (0.946 .. 1.320)
  const gripBump = makeSportLeatherGripBump();
  const leatherGripMat = new THREE.MeshStandardMaterial({
    color: '#121418',
    bumpMap: gripBump,
    bumpScale: 0.0012,
    roughness: 0.72,
    metalness: 0.06,
  });
  cue.add(makeCueLatheSegment([[0.946, 0.0124], [1.320, 0.0148]], leatherGripMat));

  // Rear Titanium Trim + Gloss Carbon Butt Sleeve + Sculpted Bumper (1.320 .. 1.470)
  cue.add(makeCueLatheSegment([[1.320, 0.0149], [1.326, 0.01495]], cyanRingMat));
  cue.add(makeCueLatheSegment([[1.326, 0.01495], [1.438, 0.0157]], glossCarbonMat));
  cue.add(makeCueLatheSegment([[1.438, 0.01575], [1.446, 0.01575]], tiMat));

  const bumperMat = new THREE.MeshStandardMaterial({ color: '#0e1014', roughness: 0.78 });
  cue.add(
    makeCueLatheSegment(
      [
        [1.446, 0.0157],
        [1.454, 0.0148],
        [1.466, 0.0138],
        [1.470, 0.0003],
      ],
      bumperMat,
      36
    )
  );
  return cue;
}

function makePvcPipeTexture(): THREE.Texture {
  const w = 512;
  const h = 1024;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(92, 129, 155);
  const { canvas: c, ctx } = surface;

  // Classic Vietnamese Bình Minh blue-grey uPVC pipe color
  ctx.fillStyle = '#5c819b';
  ctx.fillRect(0, 0, w, h);

  // Extrusion longitudinal sheen streaks & subtle scuff marks
  for (let i = 0; i < 90; i++) {
    const x = (i * 29) % w;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(15,28,38,0.045)';
    ctx.fillRect(x, 0, 2, h);
  }

  // Authentic blue PVC solvent-weld glue smear rings right next to the mid-pipe coupling
  ctx.fillStyle = 'rgba(14, 116, 184, 0.42)';
  ctx.fillRect(0, h * 0.47, w, 12);
  ctx.fillRect(0, h * 0.57, w, 10);

  // Factory dot-matrix ink print running lengthwise along the pipe!
  ctx.save();
  ctx.translate(w * 0.52, h * 0.04);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = 'rgba(17, 29, 39, 0.78)';
  ctx.font = '700 18px ui-monospace, Consolas, monospace';
  ctx.fillText('ONG NHUA uPVC Ø27x2.3mm  PN12.5  ISO 1452  --  CLB BIDA GITRO  --  LOT 2026', 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * 3. PVC Water Pipe Cue ("Cơ Ống Nước Nhựa PVC" — Bình Minh grey-blue pipe + coupling + tape + ribbed end-cap)
 */
function buildPvcPipeCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();

  const chalkMat = new THREE.MeshStandardMaterial({ color: '#1d76b3', roughness: 0.9 });
  const tapeMat = new THREE.MeshPhysicalMaterial({
    color: '#17181c',
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.35,
  });
  const pvcPipeMat = new THREE.MeshPhysicalMaterial({
    map: makePvcPipeTexture(),
    roughness: 0.22,
    metalness: 0.02,
    clearcoat: 0.78,
    clearcoatRoughness: 0.14,
    envMap: envTexture,
    envMapIntensity: 0.85,
  });
  const pvcFittingMat = new THREE.MeshPhysicalMaterial({
    color: '#527791',
    roughness: 0.24,
    metalness: 0.02,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
    envMap: envTexture,
    envMapIntensity: 0.85,
  });

  // Chalk pad glued to improvised tip (0.000 .. 0.011)
  cue.add(
    makeCueLatheSegment(
      [
        [0.0, 0.0003],
        [0.002, 0.0044],
        [0.005, 0.0064],
        [0.011, 0.0065],
      ],
      chalkMat,
      36
    )
  );

  // Black electrical tape spiraled over stepped PVC reducer nozzle (0.011 .. 0.082)
  // Keeps front shaft slim (~7-10.5mm radius) so 1st-person aiming view is crystal clear!
  cue.add(
    makeCueLatheSegment(
      [
        [0.011, 0.0066],
        [0.022, 0.0070],
        [0.024, 0.0075],
        [0.036, 0.0076],
        [0.038, 0.0083],
        [0.054, 0.0085],
        [0.062, 0.0108],
        [0.082, 0.0109],
      ],
      tapeMat,
      40
    )
  );

  // Front uPVC pipe section + 3D raised PVC Coupling ("măng sông nối ống") + Rear uPVC pipe barrel
  cue.add(
    makeCueLatheSegment(
      [
        [0.082, 0.0106],
        [0.705, 0.0124],
        // Stepped PVC Coupling collar (0.705 .. 0.825)
        [0.708, 0.0152],
        [0.760, 0.0153],
        [0.763, 0.0158], // Center molding seam of PVC coupling
        [0.767, 0.0158],
        [0.770, 0.0153],
        [0.822, 0.0152],
        [0.825, 0.0130],
        // Rear pipe barrel (0.825 .. 1.418)
        [1.418, 0.0136],
      ],
      pvcPipeMat,
      48
    )
  );

  // Molded PVC End-Cap ("nắp bịt ống nước") at butt (1.418 .. 1.470) with 6 raised vertical grip ribs!
  cue.add(
    makeCueLatheSegment(
      [
        [1.418, 0.0136],
        [1.421, 0.0166],
        [1.462, 0.0166],
        [1.467, 0.0154],
        [1.470, 0.0004],
      ],
      pvcFittingMat,
      44
    )
  );

  const ribGeo = new THREE.BoxGeometry(0.0024, 0.0032, 0.038);
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const rib = new THREE.Mesh(ribGeo, pvcFittingMat);
    rib.position.set(Math.cos(ang) * 0.0168, Math.sin(ang) * 0.0168, 1.442);
    rib.rotation.z = ang;
    cue.add(rib);
  }

  return cue;
}

function makeBambooSkinTexture(nodeZs: number[]): THREE.Texture {
  const w = 512;
  const h = 1024;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(175, 165, 75);
  const { canvas: c, ctx } = surface;

  // Natural golden-green Vietnamese bamboo gradient (greener toward tip, mature woody gold toward root)
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#9eb04b');
  grad.addColorStop(0.35, '#b6a84c');
  grad.addColorStop(0.75, '#bfa048');
  grad.addColorStop(1.0, '#8f6c32');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Fine longitudinal bamboo vascular fibers
  for (let i = 0; i < 280; i++) {
    const x = (i / 280) * w;
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(72, 58, 22, 0.13)'
        : i % 2 === 0
        ? 'rgba(244, 236, 178, 0.12)'
        : 'rgba(92, 112, 34, 0.09)';
    ctx.fillRect(x, 0, 1.4, h);
  }

  // Organic speckles & culm age spots
  for (let i = 0; i < 160; i++) {
    const sx = (i * 73) % w;
    const sy = (i * 139) % h;
    ctx.fillStyle = 'rgba(68, 46, 18, 0.18)';
    ctx.beginPath();
    ctx.ellipse(sx, sy, 1.8, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark woody septum line + pale powdery wax ring at every bamboo node!
  // Note: LatheGeometry maps V along point index; since our points span z=0.05..1.47 nearly linearly,
  // mapping y = ((z - 0.05) / 1.42) * h aligns node rings cleanly with the 3D bulges!
  for (const nz of nodeZs) {
    const v = Math.max(0, Math.min(1, (nz - 0.05) / 1.42));
    const y = v * h;

    // Pale whitish bamboo wax band below node
    const wax = ctx.createLinearGradient(0, y - 14, 0, y + 22);
    wax.addColorStop(0, 'rgba(255,255,255,0)');
    wax.addColorStop(0.35, 'rgba(58, 40, 16, 0.72)');
    wax.addColorStop(0.5, 'rgba(38, 24, 9, 0.88)');
    wax.addColorStop(0.68, 'rgba(238, 240, 218, 0.42)');
    wax.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = wax;
    ctx.fillRect(0, y - 14, w, 36);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * 4. Vietnamese Bamboo Pole Cue ("Cơ Cây Tre Việt Nam" — 7 sculpted 3D bamboo nodes + hemp twine wrap + root nubs)
 */
function buildBambooPoleCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();

  const chalkMat = new THREE.MeshStandardMaterial({ color: '#1d76b3', roughness: 0.9 });
  const twineMat = new THREE.MeshStandardMaterial({ color: '#9c7848', roughness: 0.92, metalness: 0.0 });

  // Chalk tip (0.000 .. 0.011) + Braided hemp twine collar whipping (0.011 .. 0.050)
  cue.add(
    makeCueLatheSegment(
      [
        [0.0, 0.0003],
        [0.002, 0.0042],
        [0.005, 0.0062],
        [0.011, 0.0063],
      ],
      chalkMat,
      36
    )
  );
  const twineProfile: Array<[number, number]> = [];
  for (let i = 0; i <= 14; i++) {
    const z = 0.011 + (i / 14) * 0.039;
    const ridge = i % 2 === 0 ? 0.00045 : 0.0;
    twineProfile.push([z, 0.0065 + (i / 14) * 0.0007 + ridge]);
  }
  cue.add(makeCueLatheSegment(twineProfile, twineMat, 36));

  // 7 realistic 3D protruding bamboo nodes ("đốt tre") along 0.050 .. 1.468
  const nodeZs = [0.20, 0.39, 0.60, 0.82, 1.04, 1.25, 1.43];
  const bambooMat = new THREE.MeshPhysicalMaterial({
    map: makeBambooSkinTexture(nodeZs),
    roughness: 0.34,
    metalness: 0.02,
    clearcoat: 0.52,
    clearcoatRoughness: 0.22,
    envMap: envTexture,
    envMapIntensity: 0.75,
  });

  const samples = 170;
  const culmProfile: Array<[number, number]> = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const z = 0.050 + u * (1.465 - 0.050);
    // Base organic bamboo taper (slim 7.0mm near tip -> sturdy 16.5mm root)
    let r = 0.0070 + Math.pow(u, 0.92) * 0.0095;

    // Add authentic double-ridge bamboo node bulge + narrow septum notch at each node!
    for (const nz of nodeZs) {
      const dz = z - nz;
      if (Math.abs(dz) < 0.028) {
        const outerFlare = Math.exp(-(dz * dz) / (2 * 0.0085 * 0.0085)) * (0.0015 + u * 0.0011);
        const centerNotch = Math.exp(-(dz * dz) / (2 * 0.0022 * 0.0022)) * 0.00075;
        r += outerFlare - centerNotch;
      }
    }
    culmProfile.push([z, r]);
  }
  culmProfile.push([1.468, 0.0155]);
  culmProfile.push([1.470, 0.0045]); // Hollow bamboo core rim at butt!
  cue.add(makeCueLatheSegment(culmProfile, bambooMat, 48));

  // Dark hollow inner bamboo cavity disk at z = 1.470 + trimmed woody root nubs around the base node
  const cavityMat = new THREE.MeshStandardMaterial({ color: '#2b1d0e', roughness: 0.95 });
  cue.add(makeCueLatheSegment([[1.463, 0.0045], [1.470, 0.0002]], cavityMat, 24));

  const nubMat = new THREE.MeshStandardMaterial({ color: '#5c411f', roughness: 0.85 });
  const nubGeo = new THREE.SphereGeometry(0.0024, 10, 8);
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + 0.2;
    const nub = new THREE.Mesh(nubGeo, nubMat);
    nub.position.set(Math.cos(ang) * 0.0172, Math.sin(ang) * 0.0172, 1.432 + (i % 2) * 0.006);
    nub.scale.set(1.2, 1.2, 0.75);
    cue.add(nub);
  }

  return cue;
}

/**
 * 5. Spin-Mop Handle Cue ("Cơ Cây Lau Nhà" — Mop head removed so aiming is unobstructed;
 * features threaded teal plastic screw tip, ribbed mop clamp collar, mirror stainless-steel tube,
 * mid-shaft telescopic twist-lock, contoured EVA foam grip, and rear plastic hanging eyelet!)
 */
function buildMopHandleCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();

  const chalkMat = new THREE.MeshStandardMaterial({ color: '#1d76b3', roughness: 0.9 });
  const tealPlasticMat = new THREE.MeshPhysicalMaterial({
    color: '#0d9488', // Iconic Vietnamese 360-spin mop turquoise-teal polypropylene plastic
    roughness: 0.3,
    metalness: 0.03,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
    envMap: envTexture,
    envMapIntensity: 0.75,
  });
  const darkTealFoamMat = new THREE.MeshStandardMaterial({
    color: '#134e4a', // Soft matte EVA foam hand grip
    roughness: 0.88,
    metalness: 0.0,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.16,
    metalness: 0.93,
    envMap: envTexture,
    envMapIntensity: 1.25,
  });

  // 1. Blue chalk tip fitted onto the mop's front screw post (0.000 .. 0.011)
  cue.add(
    makeCueLatheSegment(
      [
        [0.0, 0.0003],
        [0.002, 0.0044],
        [0.005, 0.0063],
        [0.011, 0.0064],
      ],
      chalkMat,
      36
    )
  );

  // 2. Exposed plastic ACME screw threads where the mop head normally screws on (0.011 .. 0.052)
  const threadProfile: Array<[number, number]> = [[0.011, 0.0065]];
  for (let i = 0; i < 7; i++) {
    const z0 = 0.013 + i * 0.0052;
    threadProfile.push([z0, 0.0068]);
    threadProfile.push([z0 + 0.0026, 0.0080]);
  }
  threadProfile.push([0.052, 0.0078]);
  cue.add(makeCueLatheSegment(threadProfile, tealPlasticMat, 36));

  // 3. Ribbed Plastic Mop Chuck / Clamp Collar ("ngàm kẹp khóa đầu bông lau", 0.052 .. 0.125)
  // Radius kept compact (<= 13.2mm) so 1st-person aiming sightline over the cue ball is never blocked!
  cue.add(
    makeCueLatheSegment(
      [
        [0.052, 0.0082],
        [0.058, 0.0124],
        [0.096, 0.0128],
        [0.104, 0.0114],
        [0.125, 0.0110],
      ],
      tealPlasticMat,
      40
    )
  );
  const chuckFinGeo = new THREE.BoxGeometry(0.0018, 0.0024, 0.034);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const fin = new THREE.Mesh(chuckFinGeo, tealPlasticMat);
    fin.position.set(Math.cos(ang) * 0.0128, Math.sin(ang) * 0.0128, 0.077);
    fin.rotation.z = ang;
    cue.add(fin);
  }

  // 4. Upper mirror-polished stainless-steel mop tube (0.125 .. 0.655)
  cue.add(
    makeCueLatheSegment(
      [
        [0.125, 0.0096],
        [0.655, 0.0098],
      ],
      stainlessMat,
      40
    )
  );

  // 5. Mid-shaft Plastic Telescopic Twist-Lock ("khớp khóa vặn tăng đưa cây lau nhà", 0.655 .. 0.765)
  cue.add(
    makeCueLatheSegment(
      [
        [0.655, 0.0099],
        [0.664, 0.0138],
        [0.708, 0.0144],
        [0.714, 0.0132],
        [0.756, 0.0142],
        [0.765, 0.0112],
      ],
      tealPlasticMat,
      44
    )
  );
  const lockRibGeo = new THREE.BoxGeometry(0.0018, 0.0022, 0.038);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const rib = new THREE.Mesh(lockRibGeo, tealPlasticMat);
    rib.position.set(Math.cos(ang) * 0.0144, Math.sin(ang) * 0.0144, 0.686);
    rib.rotation.z = ang;
    cue.add(rib);
  }

  // 6. Lower thicker stainless-steel mop tube (0.765 .. 1.385)
  cue.add(
    makeCueLatheSegment(
      [
        [0.765, 0.0112],
        [1.385, 0.0114],
      ],
      stainlessMat,
      40
    )
  );

  // 7. Soft EVA Foam Hand-Grip Sleeve ("ống mút xốp cầm tay", 0.960 .. 1.240) with 4 finger waves
  const foamProfile: Array<[number, number]> = [
    [0.955, 0.0115],
    [0.965, 0.0148],
  ];
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    const z = 0.968 + u * 0.264;
    const wave = Math.sin(u * Math.PI * 4) * 0.0007;
    foamProfile.push([z, 0.0148 + wave]);
  }
  foamProfile.push([1.235, 0.0148]);
  foamProfile.push([1.245, 0.0115]);
  cue.add(makeCueLatheSegment(foamProfile, darkTealFoamMat, 40));

  // 8. Rear Molded Teal Plastic Cap + Open Wall-Hanging Loop ("chuôi móc treo cây lau nhà", 1.385 .. 1.470)
  cue.add(
    makeCueLatheSegment(
      [
        [1.385, 0.0115],
        [1.392, 0.0138],
        [1.434, 0.0136],
        [1.442, 0.0092],
        [1.446, 0.0003],
      ],
      tealPlasticMat,
      36
    )
  );

  // Open plastic hanging eyelet ring spanning z = 1.440 .. 1.470
  const loopGeo = new THREE.TorusGeometry(0.0115, 0.0032, 12, 28);
  const loopMesh = new THREE.Mesh(loopGeo, tealPlasticMat);
  // Torus lies in XY plane by default; rotate so the hole faces sideways and extends to z = 1.470
  loopMesh.rotation.y = Math.PI / 2;
  loopMesh.scale.set(1.15, 0.85, 0.85);
  loopMesh.position.set(0, 0, 1.454);
  cue.add(loopMesh);

  return cue;
}

function makeFluorescentTubeTexture(): { map: THREE.Texture; emissiveMap: THREE.Texture } {
  const w = 512;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) {
    const fb = makeFallbackDataTexture(240, 248, 255);
    return { map: fb, emissiveMap: fb };
  }
  const { canvas, ctx } = surface;

  // Slightly warm-cold frosted phosphor white glass with faint cathode darkening near ends
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, '#c8d2dc');
  baseGrad.addColorStop(0.045, '#eef5fc');
  baseGrad.addColorStop(0.5, '#f6faff');
  baseGrad.addColorStop(0.955, '#eef5fc');
  baseGrad.addColorStop(1, '#c4ced8');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle longitudinal phosphor striations
  for (let i = 0; i < 42; i++) {
    const x = (i / 42) * w;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(210, 232, 255, 0.09)' : 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(x, 0, w / 84, h);
  }

  // Printed factory stamp near cap end
  ctx.save();
  ctx.fillStyle = 'rgba(42, 68, 92, 0.56)';
  ctx.font = '700 13px monospace';
  ctx.fillText('T8 36W  6500K  DAYLIGHT', 32, 46);
  ctx.restore();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 8;

  // Separate emissive intensity mask so ends stay slightly dimmer (old tube realism)
  const emSurface = tryCreateCanvas2D(256, 256);
  let emissiveMap: THREE.Texture = map;
  if (emSurface) {
    const { canvas: emC, ctx: emCtx } = emSurface;
    const emGrad = emCtx.createLinearGradient(0, 0, 0, 256);
    emGrad.addColorStop(0, '#3e4d5e');
    emGrad.addColorStop(0.06, '#e2f4ff');
    emGrad.addColorStop(0.5, '#ffffff');
    emGrad.addColorStop(0.94, '#e2f4ff');
    emGrad.addColorStop(1, '#394656');
    emCtx.fillStyle = emGrad;
    emCtx.fillRect(0, 0, 256, 256);
    emissiveMap = new THREE.CanvasTexture(emC);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
  }
  return { map, emissiveMap };
}

function makeAgedAluminumTexture(): THREE.Texture {
  const w = 256;
  const h = 128;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(175, 182, 190);
  const { canvas, ctx } = surface;
  ctx.fillStyle = '#aeb6bf';
  ctx.fillRect(0, 0, w, h);

  // Horizontal brushed aluminum grain & slight oxidation
  for (let y = 0; y < h; y += 2) {
    const tone = 152 + Math.round(Math.sin(y * 0.7) * 18 + Math.cos(y * 1.9) * 12);
    ctx.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 9})`;
    ctx.fillRect(0, y, w, 1.5);
  }
  for (let i = 0; i < 18; i++) {
    const x = ((i * 53) % w);
    const y = ((i * 29) % h);
    ctx.fillStyle = 'rgba(72, 78, 84, 0.22)';
    ctx.fillRect(x, y, 22, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildFluorescentTubeCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const { map: glassMap, emissiveMap: glassEmissive } = makeFluorescentTubeTexture();
  const aluMap = makeAgedAluminumTexture();

  const tubeGlassMat = new THREE.MeshPhysicalMaterial({
    map: glassMap,
    color: '#f3f9ff',
    emissive: '#ccebff',
    emissiveMap: glassEmissive,
    emissiveIntensity: 0.76,
    roughness: 0.34,
    metalness: 0.04,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    envMap: envTexture,
    envMapIntensity: 0.75,
  });

  const aluCapMat = new THREE.MeshStandardMaterial({
    map: aluMap,
    color: '#bcc4ce',
    roughness: 0.42,
    metalness: 0.78,
    envMap: envTexture,
    envMapIntensity: 0.9,
  });

  const darkGasketMat = new THREE.MeshStandardMaterial({
    color: '#20242b',
    roughness: 0.82,
    metalness: 0.08,
  });

  const brassPinMat = new THREE.MeshStandardMaterial({
    color: '#d9ae52',
    roughness: 0.28,
    metalness: 0.9,
    envMap: envTexture,
    envMapIntensity: 1.0,
  });

  // Compact chalk tip & rubber adapter cap (z = 0.000 .. 0.042)
  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.012,
      ferruleColor: '#363b42',
      tipChalkColor: '#1e78b4',
    })
  );
  cue.add(
    makeCueLatheSegment(
      [
        [0.022, 0.0064],
        [0.036, 0.0118],
        [0.044, 0.0144],
      ],
      darkGasketMat,
      36
    )
  );

  // Front worn brushed aluminum end-cap (0.044 .. 0.082)
  cue.add(
    makeCueLatheSegment(
      [
        [0.044, 0.0146],
        [0.052, 0.0149],
        [0.078, 0.0147],
        [0.083, 0.0134],
      ],
      aluCapMat,
      40
    )
  );

  // Main frosted T8 white glass barrel (0.082 .. 1.404)
  const glassMesh = makeCueLatheSegment(
    [
      [0.082, 0.0132],
      [1.404, 0.0132],
    ],
    tubeGlassMat,
    40
  );
  glassMesh.name = 'tubeGlowGlass';
  cue.add(glassMesh);

  // Rear aged aluminum end-cap & dark phenolic insulator cap (1.403 .. 1.452)
  cue.add(
    makeCueLatheSegment(
      [
        [1.403, 0.0134],
        [1.408, 0.0147],
        [1.438, 0.0149],
        [1.448, 0.0143],
      ],
      aluCapMat,
      40
    )
  );
  cue.add(
    makeCueLatheSegment(
      [
        [1.448, 0.014],
        [1.453, 0.0134],
        [1.454, 0.0003],
      ],
      darkGasketMat,
      36
    )
  );

  // Symmetric twin brass G13 starter contact pins at butt end (1.452 .. 1.470)
  const pinGeo = new THREE.CylinderGeometry(0.0014, 0.0014, 0.018, 12);
  pinGeo.rotateX(Math.PI / 2);
  for (const px of [-0.0056, 0.0056]) {
    const pin = new THREE.Mesh(pinGeo, brassPinMat);
    pin.position.set(px, 0, 1.461);
    cue.add(pin);
  }

  return cue;
}

// Share the animated glass across clones without changing the static template.
const tubeGlassVariants = new WeakMap<THREE.MeshPhysicalMaterial, {
  steady: THREE.MeshPhysicalMaterial;
  animated: THREE.MeshPhysicalMaterial;
}>();

// Only the glass changes brightness. Keep the scene lighting constant.
export function applyTubeCueFlicker(cueRoot: THREE.Object3D, active: boolean, nowMs: number) {
  const glass = cueRoot.getObjectByName('tubeGlowGlass') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial> | undefined;
  if (!glass) return;
  let variants = tubeGlassVariants.get(glass.material);
  if (!variants) {
    variants = { steady: glass.material, animated: glass.material.clone() };
    tubeGlassVariants.set(variants.steady, variants);
    tubeGlassVariants.set(variants.animated, variants);
  }
  glass.material = active ? variants.animated : variants.steady;
  if (!active) return;
  const mat = glass.material;
  const t = nowMs * .001;
  const phase = (t + .24*Math.sin(t*.91) + .1*Math.sin(t*1.77)) % 3.8;
  const dip = .19 * pulse(phase, .09, .095) + .12 * pulse(phase, .29, .075)
    + .09 * pulse(phase, 2.08, .10);
  // Also dim the diffuse layer so the dip survives bright room lighting.
  mat.color.set('#f3f9ff').multiplyScalar(1 - dip * .8);
  mat.emissiveIntensity = (1.18 + .025 * Math.sin(t * 6)) * (1 - dip);
  return dip;
}

function pulse(time: number, center: number, width: number) {
  return 1 - THREE.MathUtils.smoothstep(Math.abs(time - center), 0, width);
}

export function updateCueEffects(cue: THREE.Object3D | undefined, id: CueId, nowMs: number, reduced = false, pull = 0, thrust = 0) {
  if (!cue) return;
  const dip = id === 'tube' ? applyTubeCueFlicker(cue, !reduced, nowMs) : 0;
  drawStroke(cue,id,nowMs,reduced,pull,thrust,dip ?? 0);
}

function makeTeacherRulerFaceTexture(): THREE.Texture {
  const w = 256;
  const h = 2048;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(234, 205, 144);
  const { canvas, ctx } = surface;

  // Warm pale classroom maple/pine wood
  ctx.fillStyle = '#ead092';
  ctx.fillRect(0, 0, w, h);

  // Fine straight wood grain along length
  for (let i = 0; i < 64; i++) {
    const x = (i / 64) * w;
    const tone = i % 3 === 0 ? 'rgba(182, 134, 58, 0.12)' : 'rgba(248, 228, 174, 0.16)';
    ctx.fillStyle = tone;
    ctx.fillRect(x, 0, 2 + (i % 3), h);
  }

  // Soft board-chalk dust & usage patina along ruler body
  for (let i = 0; i < 36; i++) {
    const x = ((i * 67) % w);
    const y = ((i * 197) % h);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 252, 240, 0.16)' : 'rgba(116, 82, 32, 0.14)';
    ctx.fillRect(x - 10, y, 22, 14);
  }

  // Crisp black centimeter + millimeter ticks from tip end (bottom UV v=0 -> tip, top UV v=1 -> butt)
  const padTop = 36;
  const padBot = 36;
  const usableH = h - padTop - padBot;
  const totalCm = 100;

  ctx.fillStyle = '#181410';
  ctx.strokeStyle = '#181410';
  for (let mm = 0; mm <= totalCm * 5; mm++) {
    // Invert along Y so 0cm starts near tip end (z=0.04) and rises toward butt
    const y = h - padBot - (mm / (totalCm * 5)) * usableH;
    const isCm = mm % 5 === 0;
    const is5Cm = mm % 25 === 0;
    const is10Cm = mm % 50 === 0;
    const tickLen = is10Cm ? 64 : is5Cm ? 52 : isCm ? 40 : 22;
    const tickW = is10Cm ? 3.5 : isCm ? 2.4 : 1.3;

    // Graduations along both edges so it reads cleanly from any camera side
    ctx.fillRect(0, y - tickW * 0.5, tickLen, tickW);
    ctx.fillRect(w - tickLen * 0.55, y - tickW * 0.5, tickLen * 0.55, tickW);

    if (is5Cm && mm > 0 && mm < totalCm * 5) {
      const labelNum = String(mm / 5);
      ctx.save();
      ctx.translate(82, y);
      ctx.rotate(-Math.PI / 2);
      ctx.font = is10Cm ? '800 22px "Georgia", serif' : '700 17px "Georgia", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = is10Cm ? '#7c1d13' : '#1b1610';
      ctx.fillText(labelNum, 0, 0);
      ctx.restore();
    }
  }

  // Faint diagonal classroom scuff scratches across numbers
  ctx.strokeStyle = 'rgba(248, 232, 192, 0.42)';
  ctx.lineWidth = 2.2;
  for (let s = 0; s < 14; s++) {
    const sy = 140 + s * 135;
    ctx.beginPath();
    ctx.moveTo(12, sy);
    ctx.lineTo(w - 18, sy + 28);
    ctx.stroke();
  }

  // Center stamped "100cm  GITRO" wood seal near mid-butt
  ctx.save();
  ctx.translate(w * 0.56, h * 0.16);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(92, 54, 18, 0.65)';
  ctx.font = '700 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CHUẨN MILIMET · 100cm', 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildTeacherRulerCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const faceMap = makeTeacherRulerFaceTexture();
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceMap,
    color: '#fff6e0',
    roughness: 0.62,
    metalness: 0.04,
    envMap: envTexture,
    envMapIntensity: 0.35,
  });
  const edgeMat = new THREE.MeshStandardMaterial({
    color: '#d4b16a',
    roughness: 0.68,
    metalness: 0.03,
    envMap: envTexture,
    envMapIntensity: 0.25,
  });
  const brassBracketMat = new THREE.MeshStandardMaterial({
    color: '#c89b3c',
    roughness: 0.36,
    metalness: 0.82,
    envMap: envTexture,
    envMapIntensity: 0.85,
  });

  // Compact leather tip & tapered neck transitioning cleanly into flat wooden blade (0.000 .. 0.052)
  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.015,
      ferruleColor: '#d9b56c',
      tipChalkColor: '#1e78b4',
    })
  );
  const adapterGeo = new THREE.BoxGeometry(0.016, 0.0085, 0.024);
  const adapterMesh = new THREE.Mesh(adapterGeo, brassBracketMat);
  adapterMesh.position.set(0, 0, 0.036);
  cue.add(adapterMesh);

  // Main long rectangular classroom wood ruler bar (z = 0.046 .. 1.470), strictly centered on X=0, Y=0
  const bladeLen = 1.424;
  const bladeGeo = new THREE.BoxGeometry(0.025, 0.0084, bladeLen);
  // BoxGeometry material slots: +X, -X, +Y (top), -Y (bottom), +Z (butt), -Z (front)
  const bladeMesh = new THREE.Mesh(bladeGeo, [
    edgeMat,
    edgeMat,
    faceMat,
    faceMat,
    edgeMat,
    edgeMat,
  ]);
  bladeMesh.position.set(0, 0, 0.046 + bladeLen * 0.5);
  cue.add(bladeMesh);

  // Brass hanging eyelet ferrule grommet near rear butt (z = 1.438)
  const grommetGeo = new THREE.CylinderGeometry(0.0046, 0.0046, 0.0094, 18);
  const grommetMesh = new THREE.Mesh(grommetGeo, brassBracketMat);
  grommetMesh.position.set(0, 0, 1.438);
  cue.add(grommetMesh);

  return cue;
}

function makeKatanaTsukaTexture(): { map: THREE.Texture; bumpMap: THREE.Texture } {
  const w = 512;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  const bumpSurface = tryCreateCanvas2D(w, h);
  if (!surface || !bumpSurface) {
    const fb = makeFallbackDataTexture(32, 24, 28);
    return { map: fb, bumpMap: fb };
  }
  const { canvas, ctx } = surface;
  const { canvas: bCan, ctx: bCtx } = bumpSurface;

  // Exposed white-cream ray-skin samegawa base inside diamond cutouts
  ctx.fillStyle = '#ddd6c7';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#7a7a7a';
  bCtx.fillRect(0, 0, w, h);

  // Pebbled samegawa nodules
  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 8) {
      const ox = (y % 16 === 0 ? 0 : 4) + x;
      ctx.fillStyle = 'rgba(130, 118, 98, 0.35)';
      ctx.beginPath();
      ctx.arc(ox, y, 2.3, 0, Math.PI * 2);
      ctx.fill();
      bCtx.fillStyle = '#b4b4b4';
      bCtx.beginPath();
      bCtx.arc(ox, y, 2.2, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Deep crimson & charcoal alternating tsuka-ito cloth bands forming clean diamond windows
  const bands = 14;
  const bandStep = h / bands;
  ctx.lineWidth = 17;
  bCtx.lineWidth = 17;
  for (let i = -bands; i <= bands * 2; i++) {
    const y0 = i * bandStep;
    const isCrimson = Math.abs(i) % 2 === 0;
    ctx.strokeStyle = isCrimson ? '#7f1622' : '#1b1d22';
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(w, y0 + bandStep * 1.45);
    ctx.stroke();

    ctx.strokeStyle = isCrimson ? '#6c121d' : '#17191e';
    ctx.beginPath();
    ctx.moveTo(w, y0);
    ctx.lineTo(0, y0 + bandStep * 1.45);
    ctx.stroke();

    bCtx.strokeStyle = '#ececec';
    bCtx.beginPath();
    bCtx.moveTo(0, y0);
    bCtx.lineTo(w, y0 + bandStep * 1.45);
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(w, y0);
    bCtx.lineTo(0, y0 + bandStep * 1.45);
    bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function buildKatanaCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const { map: tsukaMap, bumpMap: tsukaBump } = makeKatanaTsukaTexture();

  const lacquerBlackSayaMat = new THREE.MeshPhysicalMaterial({
    color: '#111115',
    roughness: 0.14,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMap: envTexture,
    envMapIntensity: 1.15,
  });

  const forgedBronzeMat = new THREE.MeshStandardMaterial({
    color: '#caa049',
    roughness: 0.3,
    metalness: 0.86,
    envMap: envTexture,
    envMapIntensity: 1.0,
  });

  const tsukaMat = new THREE.MeshStandardMaterial({
    map: tsukaMap,
    bumpMap: tsukaBump,
    bumpScale: 0.0028,
    roughness: 0.72,
    metalness: 0.04,
    envMap: envTexture,
    envMapIntensity: 0.3,
  });

  cue.add(makeStandardTipAndFerrule(envTexture,{ferruleLen:.007,ferruleColor:'#a8bac9'}));
  cue.add(buildBlade(envTexture));
  const collar=makeCueLatheSegment([[1.031,.018],[1.059,.021],[1.064,.022]],forgedBronzeMat);
  collar.scale.set(.49,1.13,1);
  cue.add(collar);
  for(const [z,r,h,mat] of [
    [1.065,.032,.003,forgedBronzeMat],
    [1.070,.043,.008,lacquerBlackSayaMat],
    [1.070,.044,.003,forgedBronzeMat],
    [1.075,.029,.003,forgedBronzeMat],
  ] as const){
    const guard=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,48).rotateX(Math.PI/2),mat);
    guard.scale.x=.81;
    guard.position.z=z;
    cue.add(guard);
  }
  // Fuchi hilt collar (1.076 .. 1.094) + cross-wrapped cloth tsuka hilt (1.094 .. 1.452)
  const fuchiMesh = makeCueLatheSegment(
    [
      [1.076, 0.0132],
      [1.094, 0.0135],
    ],
    forgedBronzeMat,
    36
  );
  fuchiMesh.scale.set(0.86, 1.14, 1);
  cue.add(fuchiMesh);

  const tsukaMesh = makeCueLatheSegment(
    [
      [1.094, 0.0136],
      [1.452, 0.0142],
    ],
    tsukaMat,
    36
  );
  tsukaMesh.scale.set(0.86, 1.14, 1);
  cue.add(tsukaMesh);

  // Kashira forged bronze pommel finishing precisely at z = 1.470
  const kashiraMesh = makeCueLatheSegment(
    [
      [1.452, 0.0138],
      [1.466, 0.0128],
      [1.47, 0.0003],
    ],
    forgedBronzeMat,
    36
  );
  kashiraMesh.scale.set(0.86, 1.14, 1);
  cue.add(kashiraMesh);

  return cue;
}

function makeGoldPearlInlayTexture(): { map: THREE.Texture; roughMap: THREE.Texture } {
  const w = 1024;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  const roughSurface = tryCreateCanvas2D(w, h);
  if (!surface || !roughSurface) {
    const fb = makeFallbackDataTexture(22, 18, 20);
    return { map: fb, roughMap: fb };
  }
  const { canvas, ctx } = surface;
  const { canvas: rCan, ctx: rCtx } = roughSurface;

  // Jet-black ebony wood base
  ctx.fillStyle = '#0e0c11';
  ctx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 0, w, h);

  // Faint deep ebony grain streaks
  for (let i = 0; i < 120; i++) {
    const x = (i / 120) * w;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(28, 24, 34, 0.45)' : 'rgba(6, 5, 8, 0.55)';
    ctx.fillRect(x, 0, 4, h);
  }

  // Iridescent mother-of-pearl ("xà cừ") swirling cloud & dragon-scale filigree inlay
  for (let row = 0; row < 4; row++) {
    const cx = w * (0.125 + row * 0.25);

    // Ornate golden-bronze dragon spine curve spanning sleeve
    const goldGrad = ctx.createLinearGradient(cx - 56, 0, cx + 56, h);
    goldGrad.addColorStop(0, '#c8912e');
    goldGrad.addColorStop(0.5, '#f6d67a');
    goldGrad.addColorStop(1, '#b67d22');
    ctx.strokeStyle = goldGrad;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    for (let s = 0; s <= 40; s++) {
      const t = s / 40;
      const py = 24 + t * (h - 48);
      const px = cx + Math.sin(t * Math.PI * 5 + row * 0.7) * 32;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Specular gold mark on roughness map
    rCtx.strokeStyle = '#1f1f1f';
    rCtx.lineWidth = 4.2;
    rCtx.stroke();

    // Secondary delicate bronze cloud scrolls
    ctx.lineWidth = 2.1;
    ctx.strokeStyle = '#d4a141';
    for (let k = 0; k < 6; k++) {
      const sy = 56 + k * 74;
      const sx = cx + (k % 2 === 0 ? -24 : 24);
      ctx.beginPath();
      ctx.arc(sx, sy, 14, 0, Math.PI * 1.45);
      ctx.stroke();
    }

    // Iridescent mother-of-pearl diamond/petal inlay medallions
    for (let m = 0; m < 7; m++) {
      const my = 40 + m * 68;
      const mx = cx + Math.sin(m * 1.3 + row) * 20;
      const pearlG = ctx.createLinearGradient(mx - 14, my - 18, mx + 14, my + 18);
      pearlG.addColorStop(0, '#7dd3fc');
      pearlG.addColorStop(0.35, '#a7f3d0');
      pearlG.addColorStop(0.68, '#f5d0fe');
      pearlG.addColorStop(1, '#fef08a');
      ctx.fillStyle = pearlG;
      ctx.beginPath();
      ctx.moveTo(mx, my - 15);
      ctx.lineTo(mx + 11, my);
      ctx.lineTo(mx, my + 15);
      ctx.lineTo(mx - 11, my);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#eab348';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      rCtx.fillStyle = '#141414';
      rCtx.beginPath();
      rCtx.moveTo(mx, my - 15);
      rCtx.lineTo(mx + 11, my);
      rCtx.lineTo(mx, my + 15);
      rCtx.lineTo(mx - 11, my);
      rCtx.closePath();
      rCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const roughMap = new THREE.CanvasTexture(rCan);
  roughMap.wrapS = THREE.RepeatWrapping;
  roughMap.wrapT = THREE.RepeatWrapping;
  return { map, roughMap };
}

function makeWineLeatherGripTexture(): { map: THREE.Texture; bumpMap: THREE.Texture } {
  const w = 256;
  const h = 256;
  const surface = tryCreateCanvas2D(w, h);
  const bSurf = tryCreateCanvas2D(w, h);
  if (!surface || !bSurf) {
    const fb = makeFallbackDataTexture(95, 16, 28);
    return { map: fb, bumpMap: fb };
  }
  const { canvas, ctx } = surface;
  const { canvas: bCan, ctx: bCtx } = bSurf;

  // Deep burgundy wine-red full-grain leather
  ctx.fillStyle = '#5e111f';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#7c7c7c';
  bCtx.fillRect(0, 0, w, h);

  // Subtle stitched/pebbled leather texture
  for (let y = 0; y < h; y += 6) {
    for (let x = 0; x < w; x += 6) {
      const jitter = ((x * 13 + y * 29) % 7) - 3;
      ctx.fillStyle = jitter > 0 ? 'rgba(132, 24, 44, 0.32)' : 'rgba(42, 6, 13, 0.34)';
      ctx.fillRect(x, y, 4, 4);
      bCtx.fillStyle = jitter > 0 ? '#a8a8a8' : '#585858';
      bCtx.fillRect(x, y, 4, 4);
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 5);
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bCan);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 5);
  return { map, bumpMap };
}

function buildGoldPearlRankCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const { map: dragonPearlMap, roughMap: dragonPearlRough } = makeGoldPearlInlayTexture();
  const { map: wineMap, bumpMap: wineBump } = makeWineLeatherGripTexture();

  const ebonyShaftMat = new THREE.MeshPhysicalMaterial({
    color: '#121016',
    roughness: 0.14,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMap: envTexture,
    envMapIntensity: 1.15,
  });

  const ebonyInlaidMat = new THREE.MeshPhysicalMaterial({
    map: dragonPearlMap,
    roughnessMap: dragonPearlRough,
    roughness: 0.18,
    metalness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    iridescence: 0.85,
    iridescenceIOR: 1.45,
    envMap: envTexture,
    envMapIntensity: 1.35,
  });

  const forgedGoldMat = new THREE.MeshStandardMaterial({
    color: '#e8b948',
    roughness: 0.22,
    metalness: 0.92,
    envMap: envTexture,
    envMapIntensity: 1.3,
  });

  const pearlRingMat = new THREE.MeshPhysicalMaterial({
    color: '#e8f5ff',
    roughness: 0.16,
    metalness: 0.15,
    clearcoat: 1.0,
    iridescence: 1.0,
    iridescenceIOR: 1.35,
    envMap: envTexture,
    envMapIntensity: 1.1,
  });

  const wineLeatherMat = new THREE.MeshStandardMaterial({
    map: wineMap,
    bumpMap: wineBump,
    bumpScale: 0.0018,
    roughness: 0.68,
    metalness: 0.04,
    envMap: envTexture,
    envMapIntensity: 0.35,
  });

  // Layered burgundy tip & crisp ivory-pearl ferrule (0.000 .. 0.030)
  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.019,
      ferruleColor: '#fcf8ee',
      tipChalkColor: '#1e78b4',
      layeredTip: true,
    })
  );

  // Jet-black obsidian ebony shaft with fine gold collar accent (0.030 .. 0.540)
  cue.add(
    makeCueLatheSegment(
      [
        [0.03, 0.0064],
        [0.54, 0.0102],
      ],
      ebonyShaftMat,
      44
    )
  );

  // Joint collar assembly: Gold + Iridescent Mother-of-Pearl + Gold (0.540 .. 0.568)
  cue.add(
    makeCueLatheSegment(
      [
        [0.54, 0.0103],
        [0.547, 0.0105],
      ],
      forgedGoldMat,
      44
    )
  );
  cue.add(
    makeCueLatheSegment(
      [
        [0.547, 0.0105],
        [0.56, 0.0106],
      ],
      pearlRingMat,
      44
    )
  );
  cue.add(
    makeCueLatheSegment(
      [
        [0.56, 0.0106],
        [0.568, 0.0107],
      ],
      forgedGoldMat,
      44
    )
  );

  // Dragon-gold & iridescent xà cừ inlaid ebony forearm (0.568 .. 0.920)
  cue.add(
    makeCueLatheSegment(
      [
        [0.568, 0.0107],
        [0.92, 0.0133],
      ],
      ebonyInlaidMat,
      48
    )
  );

  // Gold bezel trim before leather wrap (0.920 .. 0.928)
  cue.add(
    makeCueLatheSegment(
      [
        [0.92, 0.0134],
        [0.928, 0.0135],
      ],
      forgedGoldMat,
      44
    )
  );

  // Wine-red / burgundy full-grain leather grip wrap (0.928 .. 1.258)
  cue.add(
    makeCueLatheSegment(
      [
        [0.928, 0.0135],
        [1.258, 0.0144],
      ],
      wineLeatherMat,
      44
    )
  );

  // Rear gold + pearl bezel rings (1.258 .. 1.274)
  cue.add(
    makeCueLatheSegment(
      [
        [1.258, 0.0144],
        [1.265, 0.0145],
      ],
      forgedGoldMat,
      44
    )
  );
  cue.add(
    makeCueLatheSegment(
      [
        [1.265, 0.0145],
        [1.274, 0.0145],
      ],
      pearlRingMat,
      44
    )
  );

  // Lower inlaid ebony butt sleeve (1.274 .. 1.440)
  cue.add(
    makeCueLatheSegment(
      [
        [1.274, 0.0145],
        [1.44, 0.0149],
      ],
      ebonyInlaidMat,
      48
    )
  );

  // Forged antique-gold butt cap & ebony bumper finishing at z = 1.470
  cue.add(
    makeCueLatheSegment(
      [
        [1.44, 0.0149],
        [1.464, 0.0148],
      ],
      forgedGoldMat,
      44
    )
  );
  cue.add(
    makeCueLatheSegment(
      [
        [1.464, 0.0146],
        [1.469, 0.012],
        [1.47, 0.0003],
      ],
      ebonyShaftMat,
      36
    )
  );

  return cue;
}

function makeSilverBrushedTexture(): THREE.Texture {
  const w = 512;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(203, 213, 225);
  const { canvas, ctx } = surface;

  ctx.fillStyle = '#bcc7d4';
  ctx.fillRect(0, 0, w, h);

  // Clean brushed titanium/sterling silver streaks
  for (let i = 0; i < 96; i++) {
    const x = (i / 96) * w;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(241, 245, 249, 0.28)' : 'rgba(71, 85, 105, 0.16)';
    ctx.fillRect(x, 0, 3, h);
  }

  // Minimalist chevron arrow bands
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  for (let row = 0; row < 4; row++) {
    const cx = w * (0.125 + row * 0.25);
    for (let k = 0; k < 5; k++) {
      const y = 76 + k * 90;
      ctx.beginPath();
      ctx.moveTo(cx - 24, y + 18);
      ctx.lineTo(cx, y);
      ctx.lineTo(cx + 24, y + 18);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildSilverBoltCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const brushedMap = makeSilverBrushedTexture();

  const ashShaftMat = new THREE.MeshPhysicalMaterial({
    color: '#dfe5ec',
    roughness: 0.2,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMap: envTexture,
    envMapIntensity: 0.85,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.18,
    metalness: 0.92,
    envMap: envTexture,
    envMapIntensity: 1.25,
  });

  const brushedSleeveMat = new THREE.MeshPhysicalMaterial({
    map: brushedMap,
    color: '#d4dde7',
    roughness: 0.24,
    metalness: 0.72,
    clearcoat: 0.85,
    envMap: envTexture,
    envMapIntensity: 1.15,
  });

  const slateGripMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.76,
    metalness: 0.06,
  });

  const rubberButtMat = new THREE.MeshStandardMaterial({
    color: '#18202c',
    roughness: 0.82,
    metalness: 0.05,
  });

  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.019,
      ferruleColor: '#f1f5f9',
      tipChalkColor: '#0284c7',
    })
  );

  // Smoked pale ash shaft (0.030 .. 0.548)
  cue.add(
    makeCueLatheSegment(
      [
        [0.03, 0.0064],
        [0.548, 0.0102],
      ],
      ashShaftMat,
      44
    )
  );

  // Chrome double joint rings (0.548 .. 0.576)
  cue.add(makeCueLatheSegment([[0.548, 0.0103], [0.556, 0.0105]], chromeMat, 44));
  cue.add(makeCueLatheSegment([[0.556, 0.0105], [0.568, 0.0106]], slateGripMat, 44));
  cue.add(makeCueLatheSegment([[0.568, 0.0106], [0.576, 0.0107]], chromeMat, 44));

  // Brushed silver forearm sleeve (0.576 .. 0.928)
  cue.add(makeCueLatheSegment([[0.576, 0.0107], [0.928, 0.0133]], brushedSleeveMat, 44));

  // Charcoal suede grip wrapped in chrome collars (0.928 .. 1.258)
  cue.add(makeCueLatheSegment([[0.924, 0.0134], [0.93, 0.0135]], chromeMat, 44));
  cue.add(makeCueLatheSegment([[0.93, 0.0135], [1.258, 0.0143]], slateGripMat, 44));
  cue.add(makeCueLatheSegment([[1.258, 0.0144], [1.266, 0.0144]], chromeMat, 44));

  // Lower silver butt sleeve + polished chrome tail & cap (1.266 .. 1.470)
  cue.add(makeCueLatheSegment([[1.266, 0.0144], [1.442, 0.0148]], brushedSleeveMat, 44));
  cue.add(makeCueLatheSegment([[1.442, 0.0148], [1.462, 0.0146]], chromeMat, 44));
  cue.add(
    makeCueLatheSegment(
      [
        [1.462, 0.0144],
        [1.469, 0.012],
        [1.47, 0.0003],
      ],
      rubberButtMat,
      36
    )
  );
  return cue;
}

function makePlatinumLatticeTexture(): THREE.Texture {
  const w = 512;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(165, 180, 252);
  const { canvas, ctx } = surface;

  // Deep royal indigo lacquer base
  ctx.fillStyle = '#17153b';
  ctx.fillRect(0, 0, w, h);

  // Geometric platinum crystal lattice & periwinkle facets
  const step = 64;
  for (let y = 0; y <= h; y += step) {
    for (let x = 0; x <= w; x += step) {
      const cx = x + ((y / step) % 2 === 0 ? 0 : step * 0.5);
      ctx.strokeStyle = '#e0e7ff';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, y - 22);
      ctx.lineTo(cx + 22, y);
      ctx.lineTo(cx, y + 22);
      ctx.lineTo(cx - 22, y);
      ctx.closePath();
      ctx.stroke();

      const g = ctx.createLinearGradient(cx - 12, y - 12, cx + 12, y + 12);
      g.addColorStop(0, '#c7d2fe');
      g.addColorStop(1, '#818cf8');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx, y - 11);
      ctx.lineTo(cx + 11, y);
      ctx.lineTo(cx, y + 11);
      ctx.lineTo(cx - 11, y);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildPlatinumCrystalCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const latticeMap = makePlatinumLatticeTexture();

  const porcelainShaftMat = new THREE.MeshPhysicalMaterial({
    color: '#eef2ff',
    roughness: 0.14,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMap: envTexture,
    envMapIntensity: 1.15,
  });

  const platinumMetalMat = new THREE.MeshStandardMaterial({
    color: '#e0e7ff',
    roughness: 0.18,
    metalness: 0.9,
    envMap: envTexture,
    envMapIntensity: 1.3,
  });

  const crystalSleeveMat = new THREE.MeshPhysicalMaterial({
    map: latticeMap,
    roughness: 0.18,
    metalness: 0.25,
    clearcoat: 1.0,
    iridescence: 0.72,
    iridescenceIOR: 1.4,
    envMap: envTexture,
    envMapIntensity: 1.3,
  });

  const navyLeatherMat = new THREE.MeshStandardMaterial({
    color: '#1e1b4b',
    roughness: 0.7,
    metalness: 0.08,
  });

  const violetTrimMat = new THREE.MeshStandardMaterial({
    color: '#a5b4fc',
    emissive: '#6366f1',
    emissiveIntensity: 0.22,
    roughness: 0.22,
    metalness: 0.65,
  });

  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.019,
      ferruleColor: '#f5f3ff',
      tipChalkColor: '#4f46e5',
      layeredTip: true,
    })
  );

  // Porcelain white pearl shaft (0.030 .. 0.544)
  cue.add(makeCueLatheSegment([[0.03, 0.0064], [0.544, 0.0102]], porcelainShaftMat, 44));

  // Platinum + crystal indigo joint assembly (0.544 .. 0.574)
  cue.add(makeCueLatheSegment([[0.544, 0.0103], [0.552, 0.0105]], platinumMetalMat, 44));
  cue.add(makeCueLatheSegment([[0.552, 0.0105], [0.566, 0.0106]], violetTrimMat, 44));
  cue.add(makeCueLatheSegment([[0.566, 0.0106], [0.574, 0.0107]], platinumMetalMat, 44));

  // Platinum crystal lattice forearm (0.574 .. 0.924)
  cue.add(makeCueLatheSegment([[0.574, 0.0107], [0.924, 0.0133]], crystalSleeveMat, 44));

  // Midnight indigo wrap with platinum trim rings (0.924 .. 1.256)
  cue.add(makeCueLatheSegment([[0.92, 0.0134], [0.928, 0.0135]], platinumMetalMat, 44));
  cue.add(makeCueLatheSegment([[0.928, 0.0135], [1.256, 0.0144]], navyLeatherMat, 44));
  cue.add(makeCueLatheSegment([[1.256, 0.0144], [1.264, 0.0145]], platinumMetalMat, 44));
  cue.add(makeCueLatheSegment([[1.264, 0.0145], [1.272, 0.0145]], violetTrimMat, 44));

  // Lower lattice sleeve + platinum crown butt cap finishing at z = 1.470
  cue.add(makeCueLatheSegment([[1.272, 0.0145], [1.442, 0.0149]], crystalSleeveMat, 44));
  cue.add(makeCueLatheSegment([[1.442, 0.0149], [1.464, 0.0147]], platinumMetalMat, 44));
  cue.add(
    makeCueLatheSegment(
      [
        [1.464, 0.0145],
        [1.469, 0.0118],
        [1.47, 0.0003],
      ],
      navyLeatherMat,
      36
    )
  );
  return cue;
}

function makeDiamondShardTexture(): THREE.Texture {
  const w = 512;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(56, 189, 248);
  const { canvas, ctx } = surface;

  // Deep abyssal glacier-navy lacquer base
  ctx.fillStyle = '#061a2b';
  ctx.fillRect(0, 0, w, h);

  // Overlapping crystalline ice diamond facets
  for (let i = 0; i < 48; i++) {
    const x = ((i * 79) % w);
    const y = ((i * 113) % h);
    const g = ctx.createLinearGradient(x - 24, y - 32, x + 24, y + 32);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(186, 230, 253, 0.88)' : 'rgba(56, 189, 248, 0.82)');
    g.addColorStop(1, 'rgba(14, 165, 233, 0.2)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x, y - 28);
    ctx.lineTo(x + 18, y);
    ctx.lineTo(x, y + 28);
    ctx.lineTo(x - 18, y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildDiamondIceCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const shardMap = makeDiamondShardTexture();

  const iceShaftMat = new THREE.MeshPhysicalMaterial({
    color: '#d8f1ff',
    roughness: 0.14,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMap: envTexture,
    envMapIntensity: 1.25,
  });

  // Faceted glowing ice-crystal diamond collars (8-sided radial symmetry -> zero center offset!)
  const diamondCrystalMat = new THREE.MeshPhysicalMaterial({
    color: '#bae6fd',
    emissive: '#0284c7',
    emissiveIntensity: 0.34,
    roughness: 0.1,
    metalness: 0.3,
    clearcoat: 1.0,
    iridescence: 1.0,
    iridescenceIOR: 1.5,
    flatShading: true,
    envMap: envTexture,
    envMapIntensity: 1.45,
  });

  const abyssalInlayMat = new THREE.MeshPhysicalMaterial({
    map: shardMap,
    roughness: 0.16,
    metalness: 0.2,
    clearcoat: 1.0,
    envMap: envTexture,
    envMapIntensity: 1.3,
  });

  const deepSapphireGripMat = new THREE.MeshStandardMaterial({
    color: '#0c2940',
    roughness: 0.68,
    metalness: 0.1,
  });

  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.019,
      ferruleColor: '#dff6ff',
      tipChalkColor: '#0ea5e9',
      layeredTip: true,
    })
  );

  // Ice-frosted pale blue shaft (0.030 .. 0.540)
  cue.add(makeCueLatheSegment([[0.03, 0.0064], [0.54, 0.0102]], iceShaftMat, 44));

  // Octagonal diamond-cut crystal joint (radialSegments = 8, symmetric about Z axis)
  cue.add(makeCueLatheSegment([[0.54, 0.0103], [0.556, 0.0112], [0.572, 0.0107]], diamondCrystalMat, 8));

  // Faceted diamond-shard forearm (0.572 .. 0.922)
  cue.add(makeCueLatheSegment([[0.572, 0.0107], [0.922, 0.0133]], abyssalInlayMat, 44));

  // Sapphire ice grip bracketed by faceted crystal bezels (0.922 .. 1.258)
  cue.add(makeCueLatheSegment([[0.918, 0.0134], [0.928, 0.0138]], diamondCrystalMat, 8));
  cue.add(makeCueLatheSegment([[0.928, 0.0135], [1.256, 0.0144]], deepSapphireGripMat, 44));
  cue.add(makeCueLatheSegment([[1.256, 0.0145], [1.27, 0.0148]], diamondCrystalMat, 8));

  // Lower inlaid butt sleeve & octagonal crystal diamond pommel finishing at z = 1.470
  cue.add(makeCueLatheSegment([[1.27, 0.0145], [1.438, 0.0149]], abyssalInlayMat, 44));
  cue.add(
    makeCueLatheSegment(
      [
        [1.438, 0.0151],
        [1.458, 0.0148],
        [1.47, 0.0003],
      ],
      diamondCrystalMat,
      8
    )
  );
  return cue;
}

function makeMasterCrimsonTexture(): THREE.Texture {
  const w = 1024;
  const h = 512;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return makeFallbackDataTexture(251, 113, 133);
  const { canvas, ctx } = surface;

  // Obsidian volcanic crimson-black lacquer base
  ctx.fillStyle = '#14080d';
  ctx.fillRect(0, 0, w, h);

  // Rose-gold & crimson phoenix/flame wave scrollwork
  for (let lane = 0; lane < 4; lane++) {
    const cx = w * (0.125 + lane * 0.25);
    const waveGrad = ctx.createLinearGradient(cx - 48, 0, cx + 48, h);
    waveGrad.addColorStop(0, '#fb7185');
    waveGrad.addColorStop(0.45, '#f59e0b');
    waveGrad.addColorStop(1, '#e11d48');

    ctx.strokeStyle = waveGrad;
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    for (let s = 0; s <= 44; s++) {
      const t = s / 44;
      const py = 18 + t * (h - 36);
      const px = cx + Math.sin(t * Math.PI * 6 + lane * 0.9) * 34;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Glowing ruby diamond scales along wave
    for (let k = 0; k < 8; k++) {
      const ky = 36 + k * 62;
      const kx = cx + Math.cos(k * 1.4 + lane) * 22;
      ctx.fillStyle = k % 2 === 0 ? '#fda4af' : '#fbbf24';
      ctx.beginPath();
      ctx.moveTo(kx, ky - 11);
      ctx.lineTo(kx + 8, ky);
      ctx.lineTo(kx, ky + 11);
      ctx.lineTo(kx - 8, ky);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildMasterCrimsonCue(envTexture: THREE.Texture): THREE.Group {
  const cue = new THREE.Group();
  const phoenixMap = makeMasterCrimsonTexture();

  const obsidianCrimsonMat = new THREE.MeshPhysicalMaterial({
    color: '#1b0d14',
    roughness: 0.14,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMap: envTexture,
    envMapIntensity: 1.2,
  });

  const roseGoldMat = new THREE.MeshStandardMaterial({
    color: '#f2b880',
    roughness: 0.2,
    metalness: 0.92,
    envMap: envTexture,
    envMapIntensity: 1.35,
  });

  const rubyGlowMat = new THREE.MeshStandardMaterial({
    color: '#fb7185',
    emissive: '#e11d48',
    emissiveIntensity: 0.65,
    roughness: 0.2,
    metalness: 0.45,
  });

  const phoenixInlayMat = new THREE.MeshPhysicalMaterial({
    map: phoenixMap,
    roughness: 0.16,
    metalness: 0.24,
    clearcoat: 1.0,
    envMap: envTexture,
    envMapIntensity: 1.35,
  });

  const darkCrimsonGripMat = new THREE.MeshStandardMaterial({
    color: '#16090e',
    roughness: 0.66,
    metalness: 0.06,
  });

  cue.add(
    makeStandardTipAndFerrule(envTexture, {
      ferruleLen: 0.019,
      ferruleColor: '#fff1f2',
      tipChalkColor: '#be123c',
      layeredTip: true,
    })
  );

  // Obsidian-crimson carbon shaft (0.030 .. 0.538)
  cue.add(makeCueLatheSegment([[0.03, 0.0064], [0.538, 0.0102]], obsidianCrimsonMat, 44));

  // Royal crown joint: Rose Gold + Glowing Ruby Band + Rose Gold (0.538 .. 0.570)
  cue.add(makeCueLatheSegment([[0.538, 0.0103], [0.546, 0.0106]], roseGoldMat, 44));
  cue.add(makeCueLatheSegment([[0.546, 0.0106], [0.562, 0.0107]], rubyGlowMat, 44));
  cue.add(makeCueLatheSegment([[0.562, 0.0107], [0.57, 0.0108]], roseGoldMat, 44));

  // Phoenix crimson-gold inlaid forearm (0.570 .. 0.922)
  cue.add(makeCueLatheSegment([[0.57, 0.0108], [0.922, 0.0133]], phoenixInlayMat, 48));

  // Pitch leather grip bracketed by rose gold + ruby bezels (0.922 .. 1.274)
  cue.add(makeCueLatheSegment([[0.918, 0.0134], [0.928, 0.0135]], roseGoldMat, 44));
  cue.add(makeCueLatheSegment([[0.928, 0.0135], [1.256, 0.0144]], darkCrimsonGripMat, 44));
  cue.add(makeCueLatheSegment([[1.256, 0.0144], [1.264, 0.0145]], roseGoldMat, 44));
  cue.add(makeCueLatheSegment([[1.264, 0.0145], [1.274, 0.0145]], rubyGlowMat, 44));

  // Lower inlaid butt sleeve (1.274 .. 1.436)
  cue.add(makeCueLatheSegment([[1.274, 0.0145], [1.436, 0.0149]], phoenixInlayMat, 48));

  // 6-pointed symmetric royal crown butt cap finishing strictly at z = 1.470
  cue.add(makeCueLatheSegment([[1.436, 0.0149], [1.454, 0.0151], [1.464, 0.0146]], roseGoldMat, 44));
  cue.add(
    makeCueLatheSegment(
      [
        [1.462, 0.0146],
        [1.47, 0.0003],
      ],
      rubyGlowMat,
      6
    )
  );
  return cue;
}

export function buildProceduralCueTemplates(
  envTexture: THREE.Texture
): Record<CueId, THREE.Group> {
  const cues = {
    classic: buildClassicWoodCue(envTexture),
    carbon: buildProCarbonCue(envTexture),
    pvc: buildPvcPipeCue(envTexture),
    bamboo: buildBambooPoleCue(envTexture),
    mop: buildMopHandleCue(envTexture),
    tube: buildFluorescentTubeCue(envTexture),
    ruler: buildTeacherRulerCue(envTexture),
    katana: buildKatanaCue(envTexture),
    phonglon: buildSteelCue(envTexture),
    pointer: buildPointerCue(envTexture),
    angler: buildAnglerCue(envTexture).add(makeStandardTipAndFerrule(envTexture)),
    dongson: buildDongSon(),
    recon: buildRecon(envTexture).add(makeStandardTipAndFerrule(envTexture,{ferruleLen:.027})),
    flux: buildFlux(envTexture).add(makeStandardTipAndFerrule(envTexture,{ferruleLen:.005,tipChalkColor:'#008ddd'})),
    silverbolt: buildSilverBoltCue(envTexture),
    goldpearl: buildGoldPearlRankCue(envTexture),
    platcrystal: buildPlatinumCrystalCue(envTexture),
    diamondice: buildDiamondIceCue(envTexture),
    mastercrimson: buildMasterCrimsonCue(envTexture),
  };
  prepareRodBend(cues.angler);
  return cues;
}

const cueThumbCache = new Map<CueId, string>();

/**
 * Generates a crisp high-DPI angled thumbnail DataURL of each cue for the Wardrobe cards.
 */
export function getCueCardThumbnailDataUrl(id: CueId): string {
  const cached = cueThumbCache.get(id);
  if (cached) return cached;

  const w = 320;
  const h = 180;
  const surface = tryCreateCanvas2D(w, h);
  if (!surface) return '';
  const { canvas: c, ctx } = surface;

  // Subtle dark radial vignette backdrop matching champion portrait cards
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.52, 10, w * 0.5, h * 0.52, w * 0.56);
  const glowMap: Record<CueId, string> = {
    classic: 'rgba(217, 155, 78, 0.22)',
    carbon: 'rgba(6, 182, 212, 0.24)',
    pvc: 'rgba(92, 129, 155, 0.28)',
    bamboo: 'rgba(163, 177, 68, 0.26)',
    mop: 'rgba(20, 184, 166, 0.26)',
    tube: 'rgba(191, 230, 255, 0.3)',
    ruler: 'rgba(234, 179, 8, 0.26)',
    phonglon: 'rgba(163,191,217,.24)',
    pointer: 'rgba(126,205,225,.26)',
    angler: 'rgba(42,190,170,.28)',
    dongson: 'rgba(225,157,62,.25)',
    recon: 'rgba(157,154,97,.26)',
    flux: 'rgba(30,217,255,.27)',
    katana: 'rgba(225, 29, 72, 0.26)',
    silverbolt: 'rgba(203, 213, 225, 0.28)',
    goldpearl: 'rgba(245, 158, 11, 0.32)',
    platcrystal: 'rgba(165, 180, 252, 0.32)',
    diamondice: 'rgba(56, 189, 248, 0.34)',
    mastercrimson: 'rgba(251, 113, 133, 0.36)',
  };
  bg.addColorStop(0, glowMap[id]);
  bg.addColorStop(1, 'rgba(8, 18, 21, 0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w * 0.5, h * 0.52);
  ctx.rotate(-0.42); // Crisp diagonal showcase angle (tip top-right, butt bottom-left)

  // Draw cue from x = -132 (butt) to x = +132 (tip)
  const drawTaper = (x0: number, x1: number, r0: number, r1: number, fill: string | CanvasGradient) => {
    ctx.beginPath();
    ctx.moveTo(x0, -r0);
    ctx.lineTo(x1, -r1);
    ctx.lineTo(x1, r1);
    ctx.lineTo(x0, r0);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  // Soft drop shadow beneath cue
  ctx.save();
  ctx.translate(0, 7);
  drawTaper(-130, 130, 9, 4.5, 'rgba(0,0,0,0.45)');
  ctx.restore();

  if (id === 'pointer') {
    const silver = ctx.createLinearGradient(0,-5,0,5);
    ['#596471','#f8ffff','#8695a0','#dceaf0','#61727e'].forEach((c,i)=>silver.addColorStop(i/4,c));
    for(let i=0;i<4;i++) drawTaper(-84+i*46,-38+i*46,5-i*.65,5-i*.65,silver);
    const pastel = (x:number,y:number,w:number,h:number,r:number) => {
      ctx.beginPath();
      ctx.roundRect(x,y,w,h,r);
      ctx.fillStyle='#98d5e2';
      ctx.fill();
      ctx.strokeStyle='#5795a8';
      ctx.lineWidth=.85;
      ctx.stroke();
    };
    pastel(-132,-9,52,18,8);
    pastel(98,-10,21,25,8);
    pastel(96,-10,5,20,2);
    pastel(113,-4,21,8,4);
    for(let i=0;i<3;i++)pastel(108-i,-1+i*5,11,6,3);
    pastel(102,-8,8,13,4);
  } else if (id === 'classic') {
    drawTaper(-130, -121, 9.2, 9.2, '#151518');
    drawTaper(-121, -8, 9.2, 6.6, '#4a1f14');
    drawTaper(-96, -34, 8.6, 7.2, '#191412');
    // 4-point crimson/maple splice accent
    ctx.beginPath();
    ctx.moveTo(-34, -5.2);
    ctx.lineTo(-9, 0);
    ctx.lineTo(-34, 5.2);
    ctx.closePath();
    ctx.fillStyle = '#b92b22';
    ctx.fill();
    drawTaper(-8, 2, 6.6, 6.4, '#e0b354');
    drawTaper(2, 118, 6.4, 4.2, '#ead3ab');
    drawTaper(118, 125, 4.2, 4.1, '#f8f5ea');
    drawTaper(125, 130, 4.1, 3.6, '#1e78b4');
  } else if (id === 'carbon') {
    drawTaper(-130, -122, 9.2, 9.0, '#0f1216');
    drawTaper(-122, -118, 9.1, 9.1, '#d8e0e8');
    drawTaper(-118, -88, 9.0, 8.4, '#1b2028');
    drawTaper(-88, -85, 8.5, 8.5, '#06b6d4');
    drawTaper(-85, -24, 8.4, 7.0, '#101215');
    drawTaper(-24, -4, 7.0, 6.5, '#1e242d');
    drawTaper(-4, 6, 6.6, 6.5, '#e2e8f0');
    drawTaper(-5, -3, 6.7, 6.7, '#06b6d4');
    drawTaper(6, 8, 6.6, 6.6, '#06b6d4');
    drawTaper(8, 122, 6.4, 4.1, '#1d222b');
    drawTaper(122, 126, 4.1, 4.1, '#f8fafc');
    drawTaper(126, 130, 4.1, 3.6, '#0284c7');
  } else if (id === 'pvc') {
    // End cap + barrel + raised PVC coupling + black electrical tape + chalk tip
    drawTaper(-132, -114, 11.2, 11.2, '#4c718b');
    drawTaper(-114, -18, 8.8, 8.2, '#5d839e');
    // Coupling
    drawTaper(-18, 14, 10.6, 10.6, '#4f758f');
    ctx.fillStyle = 'rgba(14, 116, 184, 0.7)';
    ctx.fillRect(-21, -8.4, 3, 16.8);
    ctx.fillRect(14, -8.2, 3, 16.4);
    drawTaper(14, 104, 8.0, 6.8, '#5d839e');
    // Black electrical tape reducer
    drawTaper(104, 125, 7.0, 4.5, '#17181c');
    drawTaper(125, 130, 4.4, 3.8, '#1e78b4');
  } else if (id === 'phonglon') {
    const metal=ctx.createLinearGradient(0,-5,0,5);
    for(const [stop,color] of [[0,'#6e8498'],[.28,'#eff7ff'],[.57,'#95a9bc'],[.84,'#4d6276'],[1,'#c0d1e2']] as const)
      metal.addColorStop(stop,color);
    drawTaper(-131,96,3.6,2.6,metal);
    drawTaper(88,97,3.4,3.4,'#666563');
    ctx.fillStyle='#665e53';ctx.beginPath();ctx.moveTo(94,1);
    ctx.bezierCurveTo(96,-14,115,-10,131,0);ctx.lineTo(131,1);ctx.closePath();ctx.fill();
    ctx.strokeStyle='#c9c5bb';ctx.lineWidth=1.25;ctx.stroke();
  } else if (id === 'angler') {
    drawTaper(-132,125,5,2,'#12857e');
    for(const [x,end] of [[-126,-111],[-68,-22],[1,14]]){
      drawTaper(x,end,7,6,'#dda461');
      for(let i=x+3;i<end;i+=5)drawTaper(i,i+1,6,6,'#925d36');
      drawTaper(end,end+2,7,7,'#fed383');
    }
    drawTaper(-132,-126,7,7,'#202e39');
    ctx.lineWidth=1.3;ctx.strokeStyle='#b7dfdc';ctx.beginPath();
    ctx.moveTo(109,5);ctx.lineTo(36,9);ctx.lineTo(7,17);ctx.stroke();
    for(const x of [109,94,76,55,36,21])ctx.strokeRect(x,3,2,x<30?10:x<50?7:4);
    ctx.fillStyle='#253b46';ctx.fillRect(-19,1,5,16);ctx.fillRect(-22,11,30,13);
    ctx.fillStyle='#7cdecf';ctx.fillRect(-2,11,8,13);
    ctx.fillStyle='#efb459';ctx.fillRect(-5,10,3,15);ctx.fillRect(6,10,2,15);
    ctx.beginPath();ctx.arc(-16,17,5,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.moveTo(-16,17);ctx.lineTo(-25,24);ctx.stroke();
    drawTaper(124,129,2,2,'#f9eed5');drawTaper(129,132,2,2,'#328aca');
  } else if (id === 'dongson') {
    drawTaper(-130,-124,9,9,'#271d1b');
    drawTaper(-124,-44,9,7,'#c2892d');
    drawTaper(-44,123,6,3.3,'#efc982');
    for(const x of [-121,-116,-89,-67,-49])drawTaper(x,x+3,9,9,'#80551b');
    drawTaper(-111,-104,9.3,9.3,'#a72d17');
    drawTaper(-49,-43,8,8,'#ecb454');
    drawTaper(123,128,3.5,3.5,'#f6e5c8');
    drawTaper(128,130,3.5,3.5,'#3089ad');
  } else if (id === 'bamboo') {
    const segG = ctx.createLinearGradient(-130, 0, 130, 0);
    segG.addColorStop(0, '#8d6b32');
    segG.addColorStop(0.5, '#bca449');
    segG.addColorStop(1, '#9ab04a');
    drawTaper(-128, 112, 9.6, 4.6, segG);
    // Protruding bamboo nodes
    for (const nx of [-118, -80, -40, 0, 40, 78]) {
      const nr = 7.4 - ((nx + 120) / 240) * 2.3;
      ctx.fillStyle = '#d6c878';
      ctx.fillRect(nx - 3, -nr - 1.5, 6, (nr + 1.5) * 2);
      ctx.fillStyle = '#3b260e';
      ctx.fillRect(nx - 0.8, -nr - 1.5, 1.6, (nr + 1.5) * 2);
    }
    // Hemp twine collar + chalk tip
    drawTaper(112, 125, 4.8, 4.3, '#9c7848');
    drawTaper(125, 130, 4.2, 3.7, '#1e78b4');
  } else if (id === 'mop') {
    // Hanging loop at butt
    ctx.beginPath();
    ctx.arc(-128, 0, 6.5, 0, Math.PI * 2);
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = '#0d9488';
    ctx.stroke();
    // Rear cap + stainless tube + foam grip + twist lock + front stainless + mop clamp chuck + tip
    drawTaper(-122, -110, 8.2, 8.0, '#0d9488');
    drawTaper(-110, -82, 6.8, 6.8, '#dce4ec');
    drawTaper(-82, -34, 9.2, 9.0, '#134e4a');
    drawTaper(-34, -8, 6.8, 6.8, '#dce4ec');
    drawTaper(-8, 16, 9.0, 8.6, '#0d9488');
    drawTaper(16, 96, 5.8, 5.6, '#e2e8f0');
    drawTaper(96, 114, 8.4, 7.6, '#0d9488');
    drawTaper(114, 125, 4.8, 4.4, '#14b8a6');
    drawTaper(125, 130, 4.3, 3.7, '#1e78b4');
  } else if (id === 'tube') {
    // Aged fluorescent T8 glass tube with brushed aluminum caps & twin starter pins
    const glassG = ctx.createLinearGradient(0, -8, 0, 8);
    glassG.addColorStop(0, '#d8eeff');
    glassG.addColorStop(0.45, '#ffffff');
    glassG.addColorStop(1, '#c3d9ee');
    drawTaper(-116, 108, 8.2, 8.2, glassG);
    drawTaper(-126, -116, 8.8, 8.8, '#adb7c2');
    ctx.fillStyle = '#d9ae52';
    ctx.fillRect(-133, -4.5, 7, 2.2);
    ctx.fillRect(-133, 2.3, 7, 2.2);
    drawTaper(108, 118, 8.8, 8.8, '#adb7c2');
    drawTaper(118, 125, 7.2, 4.4, '#242930');
    drawTaper(125, 130, 4.2, 3.7, '#1e78b4');
  } else if (id === 'ruler') {
    // Warm maple wooden teacher ruler with scuffed cm graduations
    drawTaper(-130, 116, 8.8, 8.6, '#ead092');
    ctx.fillStyle = '#1d1812';
    for (let tx = -124; tx <= 110; tx += 9) {
      const major = ((tx + 124) % 27) === 0;
      ctx.fillRect(tx, -8.7, major ? 1.8 : 1.1, major ? 5.6 : 3.4);
    }
    ctx.beginPath();
    ctx.arc(-118, 0, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#c89b3c';
    ctx.fill();
    drawTaper(116, 125, 6.2, 4.3, '#d9b56c');
    drawTaper(125, 130, 4.2, 3.7, '#1e78b4');
  } else if (id === 'recon') {
    drawTaper(-129,126,6,2,'#73745b');
    drawTaper(-43,57,6,4,'#424951');
    ctx.fillStyle='#10151a';ctx.fillRect(-102,-4,51,5);ctx.fillRect(-23,-2,77,2);
    ctx.fillRect(-41,-6,28,12);ctx.fillRect(3,-13,9,9);ctx.fillRect(-5,-16,27,6);
    ctx.fillStyle='#727569';ctx.fillRect(16,-18,10,10);ctx.fillRect(-121,3,5,13);
    ctx.fillRect(-120,13,18,4);ctx.fillRect(-104,4,4,12);ctx.fillRect(-79,4,14,12);
    ctx.fillStyle='#31373b';ctx.fillRect(-91,5,6,14);
    ctx.fillStyle='#f9edcf';ctx.fillRect(123,-2,6,4);ctx.fillStyle='#218cce';ctx.fillRect(129,-2,2,4);
  } else if (id === 'flux') {
    drawTaper(-132,-50,8,9,'#495767');drawTaper(-120,-90,8,8,'#10161f');
    drawTaper(-87,-62,8,9,'#a2adb9');
    ctx.shadowBlur=10;ctx.shadowColor='#25dbff';
    drawTaper(-50,126,6,3,'#34dff8');drawTaper(-50,126,2.6,1.5,'#ccffff');
    ctx.fillStyle='#72ffff';ctx.fillRect(-124,-9,2,18);ctx.shadowBlur=0;
    drawTaper(125,131,3,3,'#829db1');
  } else if (id === 'katana') {
    drawTaper(-132,-56,6,6,'#781d2c');
    ctx.fillStyle='#fff1ce';
    for(let x=-125;x<-60;x+=10){ctx.save();ctx.translate(x,0);ctx.rotate(Math.PI/4);ctx.fillRect(-2,-2,4,4);ctx.restore();}
    ctx.fillStyle='#c79a49';ctx.fillRect(-59,-15,4,30);ctx.fillRect(-55,-7,6,14);
    ctx.beginPath();ctx.moveTo(-49,-6);ctx.quadraticCurveTo(44,1,130,-2);
    ctx.lineTo(119,5);ctx.quadraticCurveTo(43,10,-49,6);ctx.fillStyle='#a4b4c6';ctx.fill();
    ctx.strokeStyle='#f2fbff';ctx.lineWidth=1.6;ctx.stroke();
  } else if (id === 'goldpearl') {
    // Obsidian ebony + iridescent dragon-pearl inlays + wine-red leather wrap + forged gold rings
    drawTaper(-130, -121, 9.4, 9.3, '#e8b948');
    drawTaper(-121, -86, 9.3, 8.9, '#121016');
    drawTaper(-86, -24, 8.8, 7.6, '#5e111f');
    drawTaper(-24, 12, 7.6, 6.8, '#121016');
    drawTaper(12, 18, 6.8, 6.7, '#e8b948');
    drawTaper(18, 120, 6.6, 4.2, '#16131c');
    // Iridescent mother-of-pearl diamond & gold filigree accents
    const pearlColors = ['#7dd3fc', '#a7f3d0', '#f5d0fe', '#fde047'];
    for (let i = 0; i < 4; i++) {
      const px = -104 + i * 28;
      ctx.fillStyle = pearlColors[i % pearlColors.length];
      ctx.fillRect(px, -3.5, 6.5, 7);
    }
    ctx.fillStyle = '#e8b948';
    ctx.fillRect(-86, -8.8, 3, 17.6);
    ctx.fillRect(-25, -7.6, 3, 15.2);
    drawTaper(120, 126, 4.2, 4.1, '#fcf8ee');
    drawTaper(126, 130, 4.1, 3.6, '#1e78b4');
  } else if (id === 'silverbolt') {
    // Smoked ash + brushed silver sleeve + chrome collars + slate suede wrap
    drawTaper(-130, -121, 9.2, 9.2, '#e2e8f0');
    drawTaper(-121, -86, 9.2, 8.8, '#cbd5e1');
    drawTaper(-86, -24, 8.8, 7.6, '#334155');
    drawTaper(-24, 12, 7.6, 6.8, '#cbd5e1');
    drawTaper(12, 18, 6.8, 6.7, '#e2e8f0');
    drawTaper(18, 120, 6.6, 4.2, '#dfe5ec');
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(-86, -8.8, 3, 17.6);
    ctx.fillRect(-25, -7.6, 3, 15.2);
    drawTaper(120, 126, 4.2, 4.1, '#f1f5f9');
    drawTaper(126, 130, 4.1, 3.6, '#0284c7');
  } else if (id === 'platcrystal') {
    // Indigo crystal lattice + platinum trim + porcelain white shaft
    drawTaper(-130, -121, 9.3, 9.2, '#e0e7ff');
    drawTaper(-121, -86, 9.2, 8.8, '#17153b');
    drawTaper(-86, -24, 8.8, 7.6, '#1e1b4b');
    drawTaper(-24, 12, 7.6, 6.8, '#17153b');
    drawTaper(12, 18, 6.8, 6.7, '#a5b4fc');
    drawTaper(18, 120, 6.6, 4.2, '#eef2ff');
    ctx.fillStyle = '#c7d2fe';
    for (let px = -112; px <= 0; px += 22) {
      if (px > -84 && px < -26) continue;
      ctx.fillRect(px, -3.5, 6, 7);
    }
    drawTaper(120, 126, 4.2, 4.1, '#f5f3ff');
    drawTaper(126, 130, 4.1, 3.6, '#4f46e5');
  } else if (id === 'diamondice') {
    // Abyssal navy diamond-shard inlay + glowing ice-crystal faceted joint + frosted shaft
    drawTaper(-130, -120, 9.4, 9.3, '#bae6fd');
    drawTaper(-120, -86, 9.3, 8.8, '#061a2b');
    drawTaper(-86, -24, 8.8, 7.6, '#0c2940');
    drawTaper(-24, 12, 7.6, 6.8, '#061a2b');
    drawTaper(12, 18, 7.1, 7.1, '#7dd3fc');
    drawTaper(18, 120, 6.6, 4.2, '#d8f1ff');
    ctx.fillStyle = '#38bdf8';
    for (let dx = -112; dx <= 0; dx += 20) {
      if (dx > -84 && dx < -26) continue;
      ctx.fillRect(dx, -4.2, 6, 8.4);
    }
    drawTaper(120, 126, 4.2, 4.1, '#dff6ff');
    drawTaper(126, 130, 4.1, 3.6, '#0ea5e9');
  } else if (id === 'mastercrimson') {
    // Volcanic crimson-obsidian phoenix gold inlay + ruby glowing rings
    drawTaper(-130, -121, 9.5, 9.3, '#fb7185');
    drawTaper(-121, -86, 9.3, 8.9, '#14080d');
    drawTaper(-86, -24, 8.8, 7.6, '#16090e');
    drawTaper(-24, 12, 7.6, 6.8, '#14080d');
    drawTaper(12, 18, 6.9, 6.8, '#f43f5e');
    drawTaper(18, 120, 6.6, 4.2, '#1b0d14');
    ctx.fillStyle = '#f2b880';
    ctx.fillRect(-86, -8.8, 3.2, 17.6);
    ctx.fillRect(-25, -7.6, 3.2, 15.2);
    ctx.fillStyle = '#fb7185';
    for (let mx = -112; mx <= 0; mx += 22) {
      if (mx > -84 && mx < -26) continue;
      ctx.fillRect(mx, -3.5, 6.5, 7);
    }
    drawTaper(120, 126, 4.2, 4.1, '#fff1f2');
    drawTaper(126, 130, 4.1, 3.6, '#be123c');
  }

  // Top specular highlight streak along cue length
  const spec = ctx.createLinearGradient(0, -6, 0, 2);
  spec.addColorStop(0, 'rgba(255,255,255,0.32)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  drawTaper(-120, 124, 3.2, 1.5, spec);

  ctx.restore();
  const url = c.toDataURL('image/png');
  cueThumbCache.set(id, url);
  return url;
}
