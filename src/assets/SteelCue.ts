import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// All profiles use the same local axis as the cue rig. Separate finishes
// keep the polished bevel readable against the brushed face when rolled.
export function buildSteelCue(envMap: T.Texture) {
  const cue = new T.Group();
  cue.name = 'Ngân Thương';
  const pieces: T.BufferGeometry[] = [];
  const silver = 0xc0ccd6,
    bright = 0xf1f6ff,
    gunmetal = 0x667685,
    dark = 0x394551;
  function add(g: T.BufferGeometry, tint: number) {
    const mesh = g.index ? g.toNonIndexed() : g;
    const color = new T.Color(tint);
    const rgb = new Float32Array(mesh.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    mesh.setAttribute('color', new T.BufferAttribute(rgb, 3));
    pieces.push(mesh);
  }
  function finish(name: string, roughness: number, metalness: number) {
    const surface = new T.MeshStandardMaterial({
      envMap,
      envMapIntensity: 1.2,
      vertexColors: true,
      roughness,
      metalness,
      side: T.DoubleSide,
    });
    const mesh = new T.Mesh(mergeGeometries(pieces).scale(0.001, 0.001, 0.001), surface);
    mesh.name = name;
    cue.add(mesh);
    pieces.length = 0;
  }
  function spin(profile: number[][], tint: number) {
    add(
      new T.LatheGeometry(
        profile.map(([z, r]) => new T.Vector2(r, z)),
        32,
      ).rotateX(Math.PI / 2),
      tint,
    );
  }
  function band(z: number, r: number, w: number, tint: number) {
    spin(
      [
        [z, r - 1],
        [z + 0.6, r],
        [z + w - 0.6, r],
        [z + w, r - 1],
      ],
      tint,
    );
  }
  // Uninterrupted silver pole, with a darkened transition into the blade.
  spin(
    [
      [211, 0],
      [211, 9],
      [236, 10.8],
      [270, 10.4],
      [1050, 12.4],
      [1465, 13.1],
      [1470, 12],
      [1470, 0],
    ],
    silver,
  );
  spin(
    [
      [201, 0],
      [204, 9],
      [214, 12.1],
      [229, 12],
      [246, 10.5],
    ],
    gunmetal,
  );
  band(1458, 13.6, 7, dark);
  finish('Brushed steel', 0.37, 0.76);

  // Keep the contact point on the Z axis. A nearly straight spine and
  // a swept belly meet a rounded heel on just one side of the shaft.
  const stations = [
    [7, -3, 3, 2.1],
    [22, -4, 13, 2.6],
    [47, -4, 27, 3],
    [78, -4.5, 40, 3.6],
    [110, -5, 49, 4],
    [142, -5.5, 55, 4.2],
    [165, -6, 56, 4.3],
    [178, -6, 54, 4.3],
    [186, -6, 49, 4.3],
    [192, -6, 41, 4.4],
    [196, -6, 30, 4.6],
    [198, -6, 18, 5],
    [201, -6, 11, 5.5],
    [214, -8, 9, 6],
  ];
  const face = [
    [0, 0.73],
    [0.036, 1],
    [0.47, 0.96],
    [0.81, 0.78],
    [0.94, 0.44],
    [1, 0.04],
  ];
  const tints = [0x929391, 0x565350, 0x44413c, 0x89847b, bright];
  function point(i: number, j: number, side: number) {
    const [z, x0, x1, h] = stations[i];
    const [f, d] = face[j];
    return [x0 + (x1 - x0) * f, h * d * side, z];
  }
  function quad(a: number[], b: number[], c: number[], d: number[], tint: number) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
    g.setAttribute(
      'uv',
      new T.Float32BufferAttribute(
        [a, b, c, a, c, d].flatMap(([x, , z]) => [z / 220, (x + 10) / 70]),
        2,
      ),
    );
    g.computeVertexNormals();
    add(g, tint);
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (const side of [1, -1]) {
      for (let j = 0; j < face.length - 1; j++) {
        const a = point(i, j, side),
          b = point(i + 1, j, side),
          c = point(i + 1, j + 1, side),
          d = point(i, j + 1, side);
        if (side === 1) quad(a, b, c, d, tints[j]);
        else quad(d, c, b, a, tints[j]);
      }
    }
    for (const j of [0, face.length - 1])
      quad(point(i, j, 1), point(i, j, -1), point(i + 1, j, -1), point(i + 1, j, 1), silver);
  }
  finish('Forged blade', 0.49, 0.68);
  // Seeded patina, shared by the two faces and all instances.
  const pixels = new Uint8Array(256 * 96 * 4);
  let seed = 1223;
  for (let i = 0; i < 256 * 96; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = i % 256,
      y = Math.floor(i / 256),
      noise = (seed >>> 24) / 255;
    const wear =
      Math.sin(0.12 * x + 0.7 * Math.sin(0.13 * y)) * Math.cos(0.19 * y) +
      Math.sin(0.29 * x + 0.4 * y) * 0.25;
    const v = Math.min(255, 180 + noise * 62 + wear * 24);
    pixels.set([v, v * (noise < 0.09 ? 0.68 : 0.96), v * (noise < 0.09 ? 0.43 : 0.9), 255], 4 * i);
  }
  const patina = new T.DataTexture(pixels, 256, 96);
  patina.generateMipmaps = true;
  patina.minFilter = T.LinearMipmapLinearFilter;
  patina.magFilter = T.LinearFilter;
  patina.needsUpdate = true;
  (cue.children[1] as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>).material.map = patina;
  band(212, 12.7, 3, 0x918578);
  band(219, 12.5, 2, 0x787776);
  spin(
    [
      [5, 5.9],
      [7, 6.4],
      [12, 6.4],
      [14, 5],
      [14, 0],
    ],
    bright,
  );
  finish('Polished fittings', 0.17, 0.88);
  spin(
    [
      [0, 0],
      [1, 4.2],
      [3, 5.7],
      [5.4, 6.05],
    ],
    0x42627d,
  );
  finish('Contact', 0.7, 0.08);
  return cue;
}
