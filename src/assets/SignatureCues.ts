import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

type Point = [number, number];

// Profiles in metres, measured back from the playing tip. Batch static trim by finish.
class Detail {
  parts = new Map<T.Material, T.BufferGeometry[]>();
  constructor(readonly env: T.Texture) {}
  metal(color: string, roughness = 0.34, metalness = 0.62) {
    return new T.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      envMap: this.env,
      envMapIntensity: 1.12,
    });
  }
  add(m: T.Material, g: T.BufferGeometry) {
    if (!this.parts.has(m)) this.parts.set(m, []);
    this.parts.get(m)!.push(g.index ? g.toNonIndexed() : g);
  }
  turn(m: T.Material, profile: Point[], y = 0, x = 0) {
    const pts = profile.map(([z, r]) => new T.Vector2(r, z));
    pts.unshift(new T.Vector2(0, profile[0][0]));
    pts.push(new T.Vector2(0, profile[profile.length - 1][0]));
    this.add(m, new T.LatheGeometry(pts, 32).rotateX(Math.PI / 2).translate(x, y, 0));
  }
  box(
    m: T.Material,
    z: number,
    y: number,
    length: number,
    height: number,
    width: number,
    x = 0,
    bevel = 0.001,
  ) {
    this.add(m, new RoundedBoxGeometry(width, height, length, 1, bevel).translate(x, y, z));
  }
  plate(m: T.Material, path: Point[], width: number, x = 0) {
    const shape = new T.Shape(path.map(([z, y]) => new T.Vector2(-z, y)));
    const geo = new T.ExtrudeGeometry(shape, {
      depth: width - 0.002,
      bevelThickness: 0.001,
      bevelSize: 0.001,
      bevelSegments: 1,
    });
    this.add(m, geo.rotateY(Math.PI / 2).translate(x - width / 2 + 0.001, 0, 0));
  }
  finish(name: string) {
    const group = new T.Group();
    group.name = name;
    for (const [material, list] of this.parts) {
      const mesh = new T.Mesh(mergeGeometries(list), material);
      mesh.name = material.name;
      group.add(mesh);
    }
    return group;
  }
}

export function buildRecon(env: T.Texture) {
  const d = new Detail(env);
  const olive = d.metal('#686a4e', 0.56, 0.24),
    armor = d.metal('#42493c', 0.46, 0.4),
    steel = d.metal('#53606a'),
    black = d.metal('#171e24', 0.54, 0.28),
    rubber = d.metal('#202322', 0.84, 0.04),
    brass = d.metal('#ce8c44'),
    glass = d.metal('#18556a', 0.13);
  // Slim ferrule, fluted sleeve and faceted olive foregrip.
  d.turn(olive, [
    [0.038, 0.0064],
    [0.047, 0.009],
    [0.418, 0.014],
  ]);
  d.turn(steel, [
    [0.415, 0.014],
    [0.418, 0.016],
    [0.738, 0.019],
    [0.749, 0.021],
    [0.874, 0.021],
  ]);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    d.add(
      black,
      new RoundedBoxGeometry(0.006, 0.003, 0.29, 2, 0.0014)
        .rotateX(-0.009)
        .translate(0, 0.017, 0.602)
        .rotateZ(a),
    );
  }
  d.turn(black, [
    [0.868, 0.022],
    [0.882, 0.022],
    [0.886, 0.025],
    [0.9, 0.025],
    [0.91, 0.019],
    [1.039, 0.019],
    [1.057, 0.025],
    [1.065, 0.024],
  ]);
  d.turn(armor, [
    [0.883, 0.025],
    [0.893, 0.026],
    [0.915, 0.021],
    [1.026, 0.021],
    [1.048, 0.025],
    [1.058, 0.025],
  ]);
  for (let i = 0; i < 7; i++)
    d.turn(rubber, [
      [0.916 + i * 0.016, 0.021],
      [0.918 + i * 0.016, 0.022],
      [0.929 + i * 0.016, 0.022],
      [0.93 + i * 0.016, 0.021],
    ]);
  d.box(olive, 0.968, 0, 0.16, 0.009, 0.046);
  // A vented, open-frame silhouette at the butt.
  d.plate(
    olive,
    [
      [1.061, 0.022],
      [1.2, 0.022],
      [1.24, 0.016],
      [1.388, 0.021],
      [1.396, -0.016],
      [1.184, -0.016],
      [1.17, -0.029],
      [1.078, -0.03],
      [1.061, -0.017],
    ],
    0.035,
  );
  d.box(black, 1.26, -0.015, 0.245, 0.008, 0.036);
  d.plate(
    armor,
    [
      [1.376, 0.018],
      [1.394, 0.02],
      [1.394, -0.055],
      [1.298, -0.05],
      [1.297, -0.04],
      [1.374, -0.041],
    ],
    0.033,
  );
  d.plate(
    armor,
    [
      [1.292, -0.016],
      [1.305, -0.016],
      [1.322, -0.047],
      [1.308, -0.05],
    ],
    0.028,
  );
  d.box(rubber, 1.396, -0.017, 0.011, 0.079, 0.037, 0, 0.003);
  d.turn(steel, [
    [1.398, 0.017],
    [1.414, 0.017],
    [1.42, 0.015],
    [1.464, 0.015],
    [1.47, 0.013],
  ]);
  for (let j = 0; j < 4; j++)
    d.turn(black, [
      [1.413 + j * 0.013, 0.017],
      [1.421 + j * 0.013, 0.017],
    ]);
  d.plate(
    black,
    [
      [1.206, -0.017],
      [1.23, -0.017],
      [1.254, -0.056],
      [1.228, -0.061],
      [1.219, -0.044],
    ],
    0.023,
  );
  d.plate(
    steel,
    [
      [1.102, -0.026],
      [1.164, -0.025],
      [1.16, -0.058],
      [1.104, -0.052],
    ],
    0.027,
  );
  for (const k of [-1, 1]) {
    d.plate(
      armor,
      [
        [1.084, -0.012],
        [1.166, -0.012],
        [1.17, -0.04],
        [1.093, -0.028],
      ],
      0.004,
      k * 0.019,
    );
    d.box(black, 1.16, 0.004, 0.13, 0.013, 0.003, k * 0.018);
    d.box(steel, 1.137, 0.006, 0.067, 0.004, 0.003, k * 0.02);
    d.box(brass, 1.352, -0.004, 0.023, 0.003, 0.003, k * 0.019);
    d.box(rubber, 1.306, 0.017, 0.085, 0.014, 0.006, k * 0.017, 0.002);
    for (let j = 0; j < 3; j++) d.box(black, 1.118 + j * 0.014, -0.043, 0.003, 0.018, 0.003, k * 0.014);
    d.plate(
      olive,
      [
        [1.213, -0.02],
        [1.227, -0.021],
        [1.246, -0.053],
        [1.231, -0.056],
      ],
      0.003,
      k * 0.012,
    );
    for (let j = 0; j < 4; j++)
      d.box(rubber, 1.226 + j * 0.003, -0.029 - j * 0.006, 0.012, 0.002, 0.003, k * 0.014);
    for (let j = 0; j < 3; j++)
      d.add(
        black,
        new T.CylinderGeometry(0.0023, 0.0023, 0.003, 10)
          .rotateZ(Math.PI / 2)
          .translate(k * 0.017, -0.047, 1.329 + 0.016 * j),
      );
    d.box(steel, 1.155, 0.013, 0.11, 0.002, 0.003, k * 0.018);
    d.box(armor, 1.275, 0.002, 0.036, 0.014, 0.003, k * 0.018);
    for (const z of [1.078, 1.21, 1.375])
      d.add(
        steel,
        new T.CylinderGeometry(0.003, 0.003, 0.003, 12).rotateZ(Math.PI / 2).translate(k * 0.018, -0.006, z),
      );
  }
  d.box(black, 1.15, 0.025, 0.142, 0.006, 0.02);
  for (let i = 0; i < 13; i++) d.box(steel, 1.086 + i * 0.01, 0.03, 0.006, 0.005, 0.018);
  // Decorative optic with stepped rims and recessed blue lenses.
  d.box(black, 0.82, 0.023, 0.064, 0.009, 0.029);
  d.box(steel, 0.82, 0.033, 0.039, 0.015, 0.021);
  d.turn(
    black,
    [
      [0.743, 0.014],
      [0.763, 0.014],
      [0.793, 0.007],
      [0.853, 0.007],
      [0.86, 0.01],
      [0.89, 0.01],
    ],
    0.046,
  );
  for (const [z, r] of [
    [0.745, 0.015],
    [0.766, 0.014],
    [0.801, 0.009],
    [0.84, 0.009],
    [0.88, 0.011],
  ])
    d.turn(
      steel,
      [
        [z, r],
        [z + 0.006, r],
      ],
      0.046,
    );
  d.turn(
    glass,
    [
      [0.742, 0.011],
      [0.743, 0.011],
    ],
    0.046,
  );
  for (const k of [-1, 1])
    d.add(
      steel,
      new T.CylinderGeometry(0.008, 0.008, 0.006, 18).rotateZ(Math.PI / 2).translate(k * 0.012, 0.046, 0.82),
    );
  d.box(steel, 0.82, 0.046, 0.018, 0.02, 0.022);
  d.add(black, new T.CylinderGeometry(0.009, 0.009, 0.006, 16).translate(0, 0.059, 0.82));
  return d.finish('Recon');
}

export function buildFlux(env: T.Texture) {
  const d = new Detail(env);
  const chrome = d.metal('#9daab6', 0.24, 0.71),
    steel = d.metal('#434e59'),
    black = d.metal('#19202a', 0.65, 0.27),
    copper = d.metal('#ca7747', 0.36, 0.62);
  const ice = new T.MeshBasicMaterial({ color: '#90f8ff', toneMapped: false });
  d.turn(steel, [
    [0.011, 0.0063],
    [0.019, 0.0115],
    [0.056, 0.012],
  ]);
  d.turn(chrome, [
    [0.018, 0.0116],
    [0.043, 0.0123],
  ]);
  d.turn(ice, [
    [0.047, 0.0125],
    [0.052, 0.0125],
  ]);
  // Radial colour gradient, cyan edges and a frosted white core.
  const shaft = new T.ShaderMaterial({
    vertexShader: `varying vec3 n;varying vec3 eye;varying float z;
 void main(){vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;n=normalMatrix*normal;z=position.z;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 n;varying vec3 eye;varying float z;
 void main(){float f=abs(dot(normalize(n),normalize(eye)));
 vec3 c=mix(vec3(.01,.57,.85),vec3(.39,.99,1.),pow(f,4.));
 c+=vec3(.13,.06,.05)*pow(f,18.)*(.55+.45*sin(z*20.));
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
 }`,
  });
  d.turn(shaft, [
    [0.052, 0.011],
    [0.46, 0.014],
    [1.037, 0.021],
  ]);
  d.turn(steel, [
    [1.032, 0.025],
    [1.066, 0.029],
    [1.073, 0.035],
    [1.092, 0.035],
    [1.112, 0.021],
    [1.14, 0.021],
    [1.148, 0.028],
    [1.245, 0.028],
    [1.251, 0.025],
    [1.432, 0.025],
    [1.445, 0.03],
    [1.463, 0.03],
    [1.47, 0.024],
  ]);
  d.turn(chrome, [
    [1.07, 0.035],
    [1.073, 0.037],
    [1.092, 0.037],
    [1.104, 0.026],
  ]);
  d.turn(chrome, [
    [1.142, 0.026],
    [1.149, 0.029],
    [1.235, 0.029],
    [1.24, 0.026],
  ]);
  d.turn(black, [
    [1.247, 0.026],
    [1.304, 0.026],
    [1.31, 0.028],
    [1.395, 0.028],
    [1.401, 0.026],
  ]);
  for (const z of [1.248, 1.261, 1.274, 1.287, 1.4, 1.433])
    d.turn(black, [
      [z, 0.028],
      [z + 0.003, 0.03],
      [z + 0.008, 0.03],
      [z + 0.009, 0.028],
    ]);
  d.turn(ice, [
    [1.424, 0.031],
    [1.429, 0.031],
  ]);
  for (let j = 0; j < 10; j++) {
    d.add(
      black,
      new T.BoxGeometry(0.004, 0.003, 0.033)
        .rotateX(-0.11)
        .translate(0, 0.027, 1.051)
        .rotateZ((j * Math.PI) / 5),
    );
    d.add(
      black,
      new RoundedBoxGeometry(0.007, 0.004, 0.019, 1, 0.001)
        .translate(0, 0.03, 1.455)
        .rotateZ((j * Math.PI) / 5),
    );
  }
  for (const k of [-1, 1]) {
    d.box(black, 1.198, 0, 0.046, 0.016, 0.005, k * 0.029, 0.002);
    d.add(
      steel,
      new T.CylinderGeometry(0.006, 0.006, 0.005, 18).rotateZ(Math.PI / 2).translate(k * 0.032, 0, 1.19),
    );
    for (const a of [0, Math.PI / 2]) {
      const path = new T.CatmullRomCurve3([
        new T.Vector3(k * 0.019, 0, 1.106),
        new T.Vector3(k * 0.033, 0, 1.122),
        new T.Vector3(k * 0.033, 0, 1.162),
        new T.Vector3(k * 0.026, 0, 1.171),
      ]);
      d.add(copper, new T.TubeGeometry(path, 14, 0.0024, 7, false).rotateZ(a));
    }
  }
  return d.finish('Flux');
}

export function bladeSection(u: number) {
  const
    z = 0.018 + u * 1.04,
    curve = -0.012 * Math.sin(u * Math.PI);
  const top = curve + 0.006 + 0.011 * u + 0.004 * Math.min(1, u * 18);
  const bottom = curve - 0.004 - (0.011 + 0.006 * u) * Math.min(1, u * 12);
  return { z, top, bottom };
}

// Shallow sori keeps the tip and grip on the cue axis. The folded ridge,
// polished bevel and wavy temper line are separate strips on both faces.
export function buildBlade(env: T.Texture) {
  const d = new Detail(env);
  const spine = d.metal('#434f62', 0.32, 0.46),
    flat = d.metal('#9daec4', 0.25, 0.54),
    edge = d.metal('#edf6ff', 0.19, 0.34),
    groove = d.metal('#243142'),
    hamon = d.metal('#ccddee', 0.3, 0.33);
  edge.emissive.set('#657782');
  hamon.emissive.set('#4a5666');
  const faces = [spine, flat, groove, flat, hamon, edge, edge];
  const buffers = faces.map(() => [] as number[]);
  for (const k of [-1, 1]) {
    let prev: number[][] = [];
    for (let i = 0; i <= 112; i++) {
      const u = i / 112;
      const { z, top, bottom } = bladeSection(u);
      const wave = bottom + 0.0053 + 0.00095 * Math.sin(u * 124) + 0.00045 * Math.sin(u * 48);
      const row = [
        [0, top],
        [0.004, top - 0.002],
        [0.0045, top - 0.005],
        [0.0045, top - 0.007],
        [0.005, wave + 0.0017],
        [0.0045, wave],
        [0.001, bottom + 0.0016],
        [0, bottom],
      ].map(([x, y]) => [k * x, y, z]);
      if (i)
        for (let j = 0; j < faces.length; j++)
          buffers[j].push(...prev[j], ...prev[j + 1], ...row[j], ...row[j], ...prev[j + 1], ...row[j + 1]);
      prev = row;
    }
  }
  faces.forEach((m, i) => {
    m.side = T.DoubleSide;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(buffers[i], 3));
    g.computeVertexNormals();
    d.add(m, g);
  });
  return d.finish('Tempered blade');
}
