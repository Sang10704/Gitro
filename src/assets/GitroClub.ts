import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getMapDefinition } from '../scene/MapConfig';

type Brush = CanvasRenderingContext2D;
function texture(w: number, h: number, paint: (c: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  paint(c);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Original billiard studies. Use one painted atlas per wall, with physical frames.
function study(c: Brush, index: number) {
  const circle = (x: number, y: number, r: number, fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  };
  const ball = (x: number, y: number, r: number, n: number) => {
    c.save();
    c.translate(x, y);
    c.scale(r, r);
    const shadow = c.createRadialGradient(0, 0.82, 0, 0, 0.82, 1.45);
    shadow.addColorStop(0, '#000');
    shadow.addColorStop(1, '#0000');
    circle(0, 0.82, 1.45, shadow);
    c.rotate(((n % 5) - 2) * 0.24);
    const colors = [
      '#fff2d4',
      '#ffbb22',
      '#225882',
      '#dc4030',
      '#532651',
      '#ee6e21',
      '#297564',
      '#83272a',
      '#21232a',
    ];
    circle(0, 0, 1, n > 8 ? '#ffeac6' : colors[n]);
    c.clip();
    if (n > 8) {
      c.fillStyle = colors[n - 8];
      c.fillRect(-1, -0.56, 2, 1.12);
    }
    if (n) {
      circle(-0.09, -0.07, 0.35, '#fff3d9');
      c.fillStyle = '#131318';
      c.font = 'bold .49px Arial';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(n), -0.09, -0.04);
    }
    const gloss = c.createRadialGradient(-0.28, -0.48, 0.02, 0, 0, 1);
    for (const [at, col] of [
      [0, '#fff7'],
      [0.34, '#fff0'],
      [0.76, '#01071260'],
      [0.93, '#050910cd'],
      [1, '#ffdda534'],
    ] as const)
      gloss.addColorStop(at, col);
    circle(0, 0, 1, gloss);
    c.fillStyle = '#fff9';
    c.fillRect(-0.49, -0.68, 0.42, 0.065);
    c.fillRect(-0.01, -0.68, 0.16, 0.065);
    c.restore();
  };
  const bg = c.createLinearGradient(0, 0, 0, 150);
  bg.addColorStop(0, '#080e12');
  bg.addColorStop(0.51, index % 2 ? '#ae572e' : '#14695e');
  bg.addColorStop(1, '#071a1c');
  c.fillStyle = bg;
  c.fillRect(0, 0, 100, 150);
  if (index === 0) {
    c.fillStyle = '#090e13';
    c.fillRect(0, 0, 100, 45);
    c.fillStyle = '#ffd47b';
    c.fillRect(16, 20, 68, 1);
    const light = c.createLinearGradient(0, 21, 0, 70);
    light.addColorStop(0, '#ffd58380');
    light.addColorStop(1, '#ffdb8800');
    c.fillStyle = light;
    c.beginPath();
    c.moveTo(16, 21);
    c.lineTo(84, 21);
    c.lineTo(133, 71);
    c.lineTo(-33, 71);
    c.fill();
    ball(50, 53, 3, 0);
    const rack = [2, 11, 3, 14, 8, 4, 6, 10, 5, 15, 13, 7, 12, 9, 1];
    for (let row = 0; row < 5; row++)
      for (let i = 0; i <= row; i++) ball(50 + (i - row / 2) * 17.6, 68 + row * 11, 8.65, rack.shift()!);
  } else if (index === 1 || index === 2) {
    c.strokeStyle = '#edce88';
    c.lineWidth = 0.45;
    for (let i = 0; i < 12; i++) {
      c.beginPath();
      c.arc(index === 1 ? 23 : 77, 71, 40 + i * 3.2, 0, Math.PI * 2);
      c.stroke();
    }
    ball(index === 1 ? 29 : 71, 78, 44, index === 1 ? 8 : 9);
  } else {
    c.save();
    c.translate(50, 75);
    c.rotate(index % 2 ? 0.58 : -0.58);
    c.fillStyle = '#edc888';
    c.fillRect(-2, -110, 4, 96);
    c.fillStyle = '#252625';
    c.fillRect(-2, -14, 4, 2);
    ball(0, 12, 21, index === 3 ? 0 : 3);
    ball(-26, 60, 26, index === 3 ? 6 : 11);
    c.restore();
  }
}

export function buildGitroClub() {
  const room = new T.Group();
  room.name = 'Gitro Gallery';
  const { roomHalfX, roomHalfZ } = getMapDefinition('club');
  // Keep the near plane clear of wall fittings even at the camera limits.
  const x = roomHalfX + 0.1,
    z = roomHalfZ + 0.1;
  const H = 3.4;
  let seed = 712;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  const add = (m: T.Material, g: T.BufferGeometry, angle = 0) => {
    g.rotateY(angle);
    if (!batches.has(m)) batches.set(m, []);
    batches.get(m)!.push(g.index ? g.toNonIndexed() : g);
  };
  const finish = (color: string, metalness = 0, roughness = 0.65) =>
    new T.MeshStandardMaterial({ color, metalness, roughness });
  const brass = finish('#d9a35b', 0.68, 0.32),
    wood = finish('#794733', 0, .43),
    black = finish('#201d1a'),
    green = finish('#143b35');
  const lit = new T.MeshBasicMaterial({ color: new T.Color(5.6, 4.85, 3.7) });
  const floor = texture(2048, 1536, (c) => {
    c.fillStyle = '#30201b';
    c.fillRect(0, 0, 2048, 1536);
    for (let y = 0; y < 1536; y += 48) {
      for (let u = -rand() * 380; u < 2048; u += 384) {
        c.fillStyle = 'hsl(27 31% ' + (31 + rand() * 8) + '%)';
        c.fillRect(u, y, 383, 47);
        for (let j = 0; j < 140; j++) {
          c.fillStyle = rand() > 0.5 ? '#341e120e' : '#ffcc880c';
          const a = rand() * 380;
          c.fillRect(u + a, y + rand() * 46, rand() * (382 - a), rand() * 1.3);
        }
      }
    }
    for (const [w, h] of [
      [2048, 1536],
      [1536, 2048],
    ]) {
      const fade = c.createLinearGradient(0, 0, w, 0);
      for (const t of [0, 1]) {
        fade.addColorStop(t, '#100805ac');
        fade.addColorStop(t ? 0.93 : 0.07, '#10080500');
      }
      c.fillStyle = fade;
      c.fillRect(0, 0, w, h);
      c.translate(w, 0);
      c.rotate(Math.PI / 2);
    }
  });
  add(
    new T.MeshStandardMaterial({ map: floor, color: 0xb9b4ae, roughness: 0.49 }),
    new T.PlaneGeometry(x * 2, z * 2).rotateX(-Math.PI / 2),
  );
  add(finish('#998879'), new T.PlaneGeometry(x * 2, z * 2).rotateX(Math.PI / 2).translate(0, H, 0));
  for (let side = 0; side < 4; side++) {
    const angle = (side * Math.PI) / 2,
      L = side % 2 ? z : x,
      D = side % 2 ? x : z;
    function box(m: T.Material, u: number, y: number, d: number, w: number, h: number, b: number) {
      add(m, new T.BoxGeometry(w, h, b).translate(u, y, -D + d), angle);
    }
    const frames =
      side === 0
        ? [
            [0, 1.12, 1.68, 0],
            [-1.075, 0.84, 1.28, 3],
            [1.075, 0.84, 1.28, 4],
            [-1.95, 0.72, 1.08, 1],
            [1.95, 0.72, 1.08, 2],
          ]
        : [];
    const wall = texture(side % 2 ? 768 : 3072, side % 2 ? 384 : 1024, (c) => {
      c.scale(c.canvas.width / (2 * L), c.canvas.height / H);
      c.translate(L, 0);
      const g = c.createLinearGradient(0, 0, 0, H);
      for (const [t, col] of [
        [0, '#79634c'],
        [0.1, '#dbc59e'],
        [0.58, '#b2a38c'],
        [0.77, '#867462'],
        [1, '#463832'],
      ] as const)
        g.addColorStop(t, col);
      c.fillStyle = g;
      c.fillRect(-L, 0, L * 2, H);
      for (let a = -3; a <= 3; a += 1.5) {
        const glow = c.createRadialGradient(a, 0.38, 0, a, 0.38, 1.58);
        glow.addColorStop(0, '#fff5d69a');
        glow.addColorStop(1, '#fff6d900');
        c.fillStyle = glow;
        c.fillRect(a - 1.6, 0, 3.2, 2);
      }
      for (const [u, w, h, i] of frames) {
        const v = H - 1.87 - h / 2;
        c.save();
        c.shadowColor = '#231804cc';
        c.shadowBlur = 16;
        c.shadowOffsetY = 10;
        c.fillStyle = 'black';
        c.fillRect(u - w / 2, v, w, h);
        c.restore();
        c.save();
        c.translate(u - w / 2, v);
        c.scale(w / 100, h / 150);
        c.beginPath();
        c.rect(0, 0, 100, 150);
        c.clip();
        study(c, i);
        c.restore();
        for (const k of [-1, 1]) {
          box(black, u + (k * w) / 2, 1.87, 0.022, 0.019, h + 0.02, 0.044);
          box(black, u, 1.87 + (k * h) / 2, 0.022, w, 0.019, 0.044);
        }
      }
      if (side === 2) {
        c.textAlign = 'center';
        c.fillStyle = '#39271a';
        c.font = 'bold 0.48px Georgia';
        c.fillText('G I T R O', 0, 1.56);
        c.font = '0.115px Arial';
        c.fillText('B I L L I A R D S     C L U B', 0, 1.88);
      }
    });
    add(
      new T.MeshBasicMaterial({ map: wall, color: 0xdedbd7 }),
      new T.PlaneGeometry(2 * L, H).translate(0, H / 2, -D),
      angle,
    );
    box(green, 0, 0.39, 0.017, L * 2, 0.78, 0.032);
    box(black, 0, 0.064, 0.037, L * 2, 0.126, 0.03);
    box(brass, 0, 0.787, 0.034, L * 2, 0.014, 0.044);
    box(wood, 0, 0.758, 0.034, L * 2, 0.042, 0.05);
    box(black, 0, H - 0.105, 0.042, L * 2, 0.21, 0.082);
    box(lit, 0, H - 0.195, 0.086, L * 2, 0.013, 0.006);
    for (let j = -5; j <= 5; j++) box(black, (j * L) / 6, 0.44, 0.036, 0.015, 0.6, 0.012);
    for (const k of [-1, 1]) {
      const u = k * (L - 1.06);
      box(black, u, 1.595, 0.033, 1.22, 3.19, 0.065);
      for (let j = -10; j <= 10; j++) box(wood, u + j * 0.057, 1.595, 0.076, 0.038, 3.19, 0.028);
      box(brass, u - k * 0.615, 1.595, 0.076, 0.012, 3.19, 0.014);
      box(brass, u, 1.88, 0.099, 0.108, 0.86, 0.025);
      box(lit, u, 1.88, 0.118, 0.047, 0.75, 0.018);
    }
    if (side % 2) {
      box(black, 0, 1.34, 0.023, 1.72, 2.68, 0.044);
      box(green, 0, 1.34, 0.047, 1.64, 2.6, 0.024);
      if (side === 1) {
        for (let i = -4; i <= 4; i++) {
          for (const [y, h, r, m] of [
            [0.91, 0.72, 0.016, wood],
            [1.65, 0.76, 0.011, brass],
          ] as const)
            add(m, new T.CylinderGeometry(r * 0.69, r, h, 10).translate(i * 0.155, y, -D + 0.078), angle);
        }
        for (const y of [0.55, 1.84]) box(wood, 0, y, 0.086, 1.58, 0.062, 0.065);
      } else {
        box(black, 0, 1.33, 0.064, 0.016, 2.6, 0.01);
        for (const k of [-1, 1]) box(brass, k * 0.086, 1.22, 0.081, 0.018, 0.42, 0.044);
      }
    }
  }
  // Suspended brass drums above the table, clear of the placement camera.
  add(brass, new T.BoxGeometry(2.6, 0.046, 0.048).translate(0, 2.84, 0));
  for (const a of [-0.9, 0.9])
    add(black, new T.CylinderGeometry(0.009, 0.009, 0.56, 10).translate(a, 3.12, 0));
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.51;
    add(brass, new T.CylinderGeometry(0.019, 0.019, 0.2, 16).translate(a, 2.75, 0));
    add(brass, new T.CylinderGeometry(0.192, 0.192, 0.175, 48).translate(a, 2.6, 0));
    add(lit, new T.CylinderGeometry(0.178, 0.178, 0.006, 48).translate(a, 2.51, 0));
  }
  for (const [mat, list] of batches)
    room.add(new T.Mesh(list.length === 1 ? list[0] : mergeGeometries(list), mat));
  return room;
}
