import * as T from 'three';
import type { Hall } from './layout';

type C = CanvasRenderingContext2D;
function texture(w: number, h: number, paint: (c: C) => void, grain = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  paint(c);
  if (grain) {
    const pixels = c.getImageData(0, 0, w, h);
    let seed = 109;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = ((seed >>> 24) / 256 - 0.5) * grain;
      for (let j = 0; j < 3; j++) pixels.data[i + j] += n;
    }
    c.putImageData(pixels, 0, 0);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshBasicMaterial({ map });
}
function wash(c: C, x: number, y: number, w: number, h: number, tint: string) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, tint);
  g.addColorStop(1, tint.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}
export function floor(h: Hall) {
  const wood = h.id === 'moccang',
    red = h.id === 'hongvan';
  const W = h.width > 13 ? 2048 : 1024,
    H = h.depth > 13 ? 2048 : 1024;
  return texture(
    W,
    H,
    (c) => {
      c.scale(W / h.width, H / h.depth);
      for (let i = 0; i < h.width / (wood ? 0.22 : 0.66); i++) {
        const w = wood ? 0.22 : 0.66,
          len = wood ? 2.6 : w;
        for (let j = -1; j < h.depth / len; j++) {
          const x = i * w,
            y = j * len + (wood ? (i * 1.03) % len : 0);
          c.fillStyle = wood ? '#231e1c' : '#21232a';
          c.fillRect(x, y, w, len);
          c.fillStyle = wood ? '#594239' : red ? '#40373c' : '#353b47';
          c.fillRect(x + 0.006, y + 0.006, w - 0.01, len - 0.01);
          c.fillStyle = 'rgba(0,0,0,' + (0.1 + 0.08 * Math.sin(32 * i + 13 * j)) + ')';
          c.fillRect(x, y, w, len);
          if (wood)
            for (let k = 0; k < 12; k++) {
              c.fillStyle = 'rgba(18,10,5,.09)';
              c.fillRect(x + (w * k) / 12, y, 0.008, len);
            }
        }
      }
      c.translate(h.width / 2, h.depth / 2);
      for (const { x, z, rx, rz } of h.tables) {
        wash(c, x, z, rx + 2.4, rz + 2.4, wood ? '#ffd9ad66' : red ? '#ff908054' : '#80bfff58');
        if (!wood) {
          c.strokeStyle = red ? '#db554953' : '#eb9f414a';
          c.lineWidth = 0.023;
          for (const sx of [-1, 1])
            for (const sz of [-1, 1]) {
              c.save();
              c.translate(x + sx * (rx + 0.79), z + sz * (rz + 0.79));
              c.scale(-sx, -sz);
              c.beginPath();
              c.moveTo(0, 0.4);
              c.lineTo(0, 0);
              c.lineTo(0.4, 0);
              c.stroke();
              c.restore();
            }
        }
        wash(c, x, z, rx + 0.76, rz + 0.68, '#02040bfc');
        wash(c, x, z, rx + 0.53, rz + 0.38, '#01030bfa');
        for (const s of [-1, 1])
          wash(c, x + (h.alongZ ? 0 : s * 0.88), z + (h.alongZ ? s * 0.88 : 0), 0.76, 0.72, '#000000fc');
      }
      wash(c, 0, h.bar.z + 1.62, 5, 2.6, red ? '#ff56285c' : wood ? '#ffbc7366' : '#457bff6b');
      for (let i = -3.4; i <= 3.4; i += 0.48) wash(c, i, h.bar.z + 0.75, 1, 0.62, '#040303cf');
      for (const p of h.stools) {
        wash(c, p.x, p.z, 0.69, 0.55, '#020207eb');
        wash(c, p.x, p.z, 0.34, 0.34, '#000000fe');
      }
      for (const seat of h.seats) wash(c, seat.x, seat.z, 2, 2, '#000000e8');
      for (const s of [-1, 1]) {
        wash(c, 0, (s * h.depth) / 2, h.width, 1.4, '#060609db');
        wash(c, (s * h.width) / 2, 0, 1.15, h.depth, '#060609db');
      }
    },
    wood ? 10 : 16,
  );
}

// Bake pigment variation, chipped edges and raking light once per room.
export function wall(h: Hall) {
  const brick = h.id === 'moccang',
    red = h.id === 'hongvan';
  let seed = 81049;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  return texture(
    1024,
    1024,
    (c) => {
      c.fillStyle = brick ? '#958477' : red ? '#71262a' : '#29364d';
      c.fillRect(0, 0, 1024, 1024);
      if (brick) {
        const colours = ['#814732', '#844e39', '#693522', '#905039', '#62382f', '#955a40', '#673c36'];
        for (let row = 0; row < 32; row++)
          for (let col = -1; col < 10; col++) {
            const x = (col + (row % 2) * 0.5) * 102.4 + rand() * 3,
              y = row * 32 + rand() * 2;
            const w = 98 + rand() * 2,
              d = 27 + rand() * 1.5;
            c.shadowColor = '#160b09c9';
            c.shadowBlur = 3;
            c.shadowOffsetY = 3;
            c.beginPath();
            c.roundRect(x, y, w, d, 1 + rand() * 4);
            c.fillStyle = colours[Math.floor(rand() * colours.length)];
            c.fill();
            c.shadowColor = 'transparent';
            c.save();
            c.clip();
            const g = c.createLinearGradient(0, y, 0, y + d);
            g.addColorStop(0, '#ffdd968a');
            g.addColorStop(0.12, '#ffd69400');
            g.addColorStop(0.79, '#23141100');
            g.addColorStop(1, '#1d0c09b8');
            c.fillStyle = g;
            c.fillRect(x, y, w, d);
            for (let n = 0; n < 14; n++)
              wash(
                c,
                x + rand() * w,
                y + rand() * d,
                rand() * 19 + 1,
                rand() * 8 + 1,
                n % 3 ? '#290f0d51' : '#f1bc7663',
              );
            c.restore();
          }
      } else if (!red) {
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++) {
            const x = (i * 1024) / 3,
              y = (j * 1024) / 3;
            c.strokeStyle = '#090c1480';
            c.lineWidth = 3;
            c.strokeRect(x, y, 341, 341);
            c.strokeStyle = '#73819367';
            c.lineWidth = 1;
            c.strokeRect(x + 2, y + 2, 338, 338);
            for (const dx of [36, 305])
              for (const dy of [36, 305]) {
                c.fillStyle = '#8291a470';
                c.beginPath();
                c.arc(x + dx, y + dy + 1.6, 5, 0, Math.PI * 2);
                c.fill();
                c.fillStyle = '#101525';
                c.beginPath();
                c.arc(x + dx, y + dy, 5, 0, Math.PI * 2);
                c.fill();
              }
          }
      }
      // Layer fine grit over larger patches of uneven plaster and worn brick.
      const patch = document.createElement('canvas');
      for (const size of [9, 32, 128, 512]) {
        patch.width = patch.height = size;
        const ctx = patch.getContext('2d')!,
          data = ctx.createImageData(size, size);
        for (let i = 0; i < data.data.length; i += 4) {
          const v = rand() * 255;
          data.data[i] = data.data[i + 1] = data.data[i + 2] = v;
          data.data[i + 3] = 255;
        }
        ctx.putImageData(data, 0, 0);
        c.globalCompositeOperation = 'overlay';
        c.globalAlpha = brick ? 0.24 : red ? 0.17 : 0.16;
        c.drawImage(patch, 0, 0, 1024, 1024);
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 4200; i++) {
        const x = rand() * 1024,
          y = rand() * 1024,
          w = rand() * 3;
        c.fillStyle = '#f8ddba3b';
        c.fillRect(x, y + 1, w, 1.4);
        c.fillStyle = '#1309096e';
        c.fillRect(x, y, w, 1.3);
      }
      wash(c, 512, 280, 490, 540, red ? '#ffb1774a' : brick ? '#ffdd9951' : '#759dff52');
      const g = c.createLinearGradient(0, 0, 0, 1024);
      g.addColorStop(0, red ? '#ed2a2266' : '#030613da');
      g.addColorStop(0.23, '#0908101c');
      g.addColorStop(0.52, '#08071039');
      g.addColorStop(1, '#060409f4');
      c.fillStyle = g;
      c.fillRect(0, 0, 1024, 1024);
      for (const x of [0, 1024]) wash(c, x, 512, 116, 1000, '#07041095');
    },
    brick ? 39 : red ? 28 : 22,
  );
}
export function identity(h: Hall) {
  const red = h.id === 'hongvan',
    blue = h.id === 'lamdien';
  const mat = texture(1536, 512, (c) => {
    const light = blue ? '#ffb249' : red ? '#ff715b' : '#68edff';
    c.translate(768, 232);
    c.strokeStyle = light;
    c.lineWidth = 9;
    c.lineCap = 'round';
    c.shadowColor = light;
    c.shadowBlur = 7;
    // Split orbit / cue-ball mark. Each venue has a different rail motif.
    for (const sign of [-1, 1]) {
      c.save();
      c.scale(sign, 1);
      for (let j = 0; j < 3; j++) {
        c.beginPath();
        if (red) {
          c.moveTo(417, 12 + j * 23);
          c.bezierCurveTo(490, 36 + j * 23, 563, -100 + j * 23, 727 - j * 40, -51 + j * 23);
        } else if (blue) {
          c.moveTo(420 + j * 67, 82);
          c.lineTo(520 + j * 67, -76);
          c.lineTo(555 + j * 67, -76);
          c.lineTo(455 + j * 67, 82);
          c.closePath();
        } else {
          c.moveTo(434, j * 26);
          c.bezierCurveTo(490, -97 + j * 28, 607, 84 + j * 26, 710, -5 + j * 26);
        }
        c.stroke();
      }
      c.restore();
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = blue ? '#ffb345' : '#fff4de';
    c.font = '900 215px Arial';
    c.fillText('GITRO', 0, 8, 780);
    c.fillStyle = light;
    c.font = 'bold 58px Arial';
    c.fillText(h.name.toUpperCase().split('').join(' '), 0, 184);
    for (const side of [-1, 1]) {
      c.beginPath();
      c.moveTo(side * 306, 184);
      c.lineTo(side * 476, 184);
      c.stroke();
    }
    c.translate(0, -155);
    c.beginPath();
    c.arc(0, 0, 44, 0.16, 5.72);
    c.stroke();
    c.beginPath();
    c.moveTo(9, 0);
    c.lineTo(48, 0);
    c.moveTo(-45, 0);
    c.lineTo(-132, 0);
    c.stroke();
    c.beginPath();
    c.arc(100, 0, 13, 0, Math.PI * 2);
    c.fill();
  });
  mat.transparent = true;
  mat.depthWrite = false;
  return mat;
}
export function tableNumber(n: number, h: Hall) {
  return texture(256, 128, (c) => {
    c.fillStyle = '#11151b';
    c.fillRect(0, 0, 256, 128);
    c.fillStyle = h.accent;
    c.font = 'bold 92px Arial';
    c.textAlign = 'center';
    c.fillText('0' + n, 128, 97);
  });
}
export function ceiling(h: Hall) {
  return texture(
    512,
    512,
    (c) => {
      c.fillStyle = '#13151c';
      c.fillRect(0, 0, 512, 512);
      for (const t of h.tables) {
        wash(
          c,
          256 + (t.x / h.width) * 512,
          256 - (t.z / h.depth) * 512,
          (2.8 / h.width) * 512,
          (2.8 / h.depth) * 512,
          h.id === 'hongvan' ? '#f42d2359' : '#83d6ff2f',
        );
      }
      for (let k = 0; k < 4; k++) {
        c.fillStyle = h.accent;
        c.shadowColor = h.accent;
        c.shadowBlur = 26;
        c.fillRect(24, 22, 464, 2);
        c.translate(512, 0);
        c.rotate(Math.PI / 2);
      }
    },
    5,
  );
}

export function poolLight() {
  const mat = texture(256, 128, (c) => {
    wash(c, 128, 64, 126, 64, '#fff5dd52');
  });
  mat.transparent = true;
  mat.depthWrite = false;
  mat.blending = T.AdditiveBlending;
  return mat;
}

export function stoneMap() {
  return texture(
    256,
    256,
    (c) => {
      c.fillStyle = '#e4ded9';
      c.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 256; x += 64) for (let y = 0; y < 256; y += 64) wash(c, x, y, 57, 57, '#40282229');
    },
    52,
  ).map!;
}

export function backBar(h: Hall) {
  return texture(
    1024,
    512,
    (c) => {
      c.fillStyle = '#131318';
      c.fillRect(0, 0, 1024, 512);
      const col = h.id === 'lamdien' ? '#5586ff' : h.id === 'hongvan' ? '#ff713a' : '#ffbc63';
      for (const y of [140, 253, 366]) {
        const g = c.createLinearGradient(0, y, 0, y + 108);
        for (const [p, alpha] of [
          [0, '96'],
          [0.1, '5a'],
          [0.63, '12'],
          [1, '44'],
        ] as const)
          g.addColorStop(p, col + alpha);
        c.fillStyle = g;
        c.fillRect(0, y, 1024, 108);
        for (const x of [98, 300, 512, 724, 926]) wash(c, x, y + 20, 146, 103, col + '4a');
      }
      wash(c, 512, 65, 392, 104, col + '46');
    },
    13,
  );
}

// Softbox reflections on curved steel and brass without an environment capture.
export function brushedMetal() {
  return texture(
    256,
    256,
    (c) => {
      const g = c.createLinearGradient(0, 0, 12, 256);
      for (const [stop, col] of [
        [0, '#676675'],
        [0.21, '#eeece7'],
        [0.31, '#b4bcc8'],
        [0.46, '#494756'],
        [0.51, '#383438'],
        [0.55, '#857974'],
        [0.7, '#ead5c6'],
        [1, '#474049'],
      ] as const)
        g.addColorStop(stop, col);
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
      for (const x of [46, 153, 211]) wash(c, x, 126, 18, 195, '#ffffffeb');
      wash(c, 93, 112, 26, 136, '#0e0c19bc');
    },
    7,
  ).map!;
}
