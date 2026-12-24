import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Millimetres, tip at z=0. Mount all hardware on the outside (+X)
// so the reel never hangs below the aiming axis onto the rail.
export function buildAnglerCue(envMap: T.Texture) {
  const root = new T.Group();
  root.name = 'Angler';
  const V = T.Vector3;
  const ink = 0x182532,
    sea = 0x086866,
    gold = 0xecaa50,
    chrome = 0xb6c9c9,
    line = 0x88e2ce;
  const parts: T.BufferGeometry[] = [];
  function add(g: T.BufferGeometry, tint: number, grain = false) {
    const pos = g.attributes.position;
    const color = new T.Color(tint),
      rgb = [];
    for (let i = 0; i < pos.count; i++) {
      const phi = Math.atan2(pos.getX(i), pos.getY(i));
      const noise = Math.sin(17 * phi + pos.getZ(i) * 47) * 173.7;
      const v = grain ? 0.83 + 0.28 * (noise - Math.floor(noise)) : 1;
      rgb.push(color.r * v, color.g * v, color.b * v);
    }
    g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
    parts.push(g);
  }
  function finish(name: string, metalness: number, roughness: number) {
    const geometry = mergeGeometries(parts).scale(0.001, 0.001, 0.001);
    const mesh = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({
        vertexColors: true,
        envMap,
        envMapIntensity: 0.75,
        metalness,
        roughness,
        side: T.DoubleSide,
      }),
    );
    mesh.name = name;
    root.add(mesh);
    parts.length = 0;
  }
  function turn(rows: number[][], tint: number, x = 0, grain = false) {
    add(
      new T.LatheGeometry(
        rows.map(([z, r]) => new T.Vector2(r, z)),
        32,
      )
        .rotateX(Math.PI / 2)
        .translate(x, 0, 0),
      tint,
      grain,
    );
  }
  function ring(z: number, r: number, width: number, tint: number, x = 0) {
    turn(
      [
        [z, r - 1],
        [z + 0.45, r],
        [z + width - 0.45, r],
        [z + width, r - 1],
      ],
      tint,
      x,
    );
  }
  function wire(points: number[][], radius: number, tint: number) {
    const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => new V(x, y, z)));
    add(new T.TubeGeometry(path, points.length === 2 ? 1 : points.length * 3, radius, 6, false), tint);
  }
  function oval(x: number, y: number, z: number, a: number, b: number, c: number, tint: number) {
    add(new T.SphereGeometry(1, 20, 12).scale(a, b, c).translate(x, y, z), tint);
  }

  // Split cork handle and a slightly flared rubber fighting butt.
  for (const [start, end, r] of [
    [659, 731, 14],
    [845, 1110, 15],
    [1352, 1442, 17],
  ]) {
    const rows = [
      [start, 10],
      [start + 4, r - 1],
    ];
    for (let z = start + 6; z < end - 5; z += 4) rows.push([z, r + 0.6 * Math.cos((z - start) * 0.065)]);
    rows.push([end - 4, r], [end, 11]);
    turn(rows, 0xd39854, 0, true);
    for (let z = start + 17; z < end - 8; z += 23) ring(z, r + 0.55, 1.2, 0x915830);
  }
  turn(
    [
      [1442, 13],
      [1447, 18],
      [1460, 18],
      [1467, 15],
      [1468, 0],
    ],
    ink,
  );
  finish('Cork', 0.02, 0.76);

  turn(
    [
      [29, 6.4],
      ...Array.from({length:24},(_,i)=>[29+621*(i+1)/24,6.4+4.6*(i+1)/24]),
      [660, 12],
      [731, 11],
      [738, 13],
      [840, 13],
      [847, 11],
      [1110, 12],
      [1346, 13],
      [1354, 15],
      [1445, 16],
    ],
    sea,
  );
  for (const z of [652, 733, 837, 1111, 1343, 1442]) {
    const r = z >= 1343 ? 17 : 14;
    ring(z - 3, r, 8, ink);
    ring(z - 2, r + 0.3, 2, gold);
    ring(z + 2, r + 0.3, 1.5, gold);
  }
  for (let i = 0; i < 9; i++) ring(807 + i * 3, 14, 2, ink);
  for (const z of [1140, 1146, 1311, 1317]) ring(z, 13.3, 2, gold);
  finish('AnglerShaft', 0.38, 0.25);

  // Flush guide feet and a taut line terminate well behind the ferrule.
  const path: number[][] = [[7, 0, 79]];
  for (const [z, rise, size] of [
    [86, 12, 3],
    [164, 14, 3.5],
    [268, 17, 4],
    [396, 22, 5],
    [540, 32, 7],
    [623, 45, 10],
  ]) {
    const r = 6.4 + (z - 29) * 0.0075;
    ring(z - 5, r + 0.65, 12, ink);
    ring(z - 4, r + 0.8, 2, gold);
    ring(z + 4, r + 0.8, 1.5, gold);
    for (const sign of [-1, 1]) {
      wire(
        [
          [r, 0, z + sign * 5],
          [rise - size, 0, z],
        ],
        0.95,
        chrome,
      );
    }
    add(new T.TorusGeometry(size, 1.15, 6, 20).translate(rise, 0, z), chrome);
    add(new T.TorusGeometry(size - 1, 0.55, 5, 16).translate(rise, 0, z), ink);
    path.push([rise, 0, z]);
  }
  path.push([87, 0, 694]);
  wire(path, 0.64, line);

  // Spinning reel. Cast stem, enclosed gearbox, bright spool and bail.
  wire(
    [
      [13, 0, 763],
      [33, 0, 774],
      [51, 0, 815],
      [71, 0, 818],
    ],
    6,
    ink,
  );
  wire(
    [
      [17, 5, 763],
      [34, 5, 777],
      [52, 5, 815],
      [68, 5, 818],
    ],
    1.4,
    gold,
  );
  oval(74, 0, 811, 24, 19, 41, ink);
  oval(77, 0, 809, 18, 21, 18, sea);
  turn(
    [
      [702, 0],
      [704, 13],
      [711, 17],
      [713, 28],
      [718, 28],
      [720, 23],
      [746, 23],
      [749, 30],
      [761, 31],
      [772, 27],
      [786, 16],
      [798, 14],
    ],
    ink,
    74,
  );
  for (const z of [714, 743, 751, 768]) ring(z, z === 714 ? 29 : 31, 3, gold, 74);
  for (let i = 0; i < 12; i++) ring(719 + 2 * i, 25, 2, i % 3 ? line : 0x47b3a7, 74);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    oval(74 + 30 * Math.cos(a), 30 * Math.sin(a), 761, 3, 3, 4, 0x070f19);
  }
  wire(
    [
      [74, -28, 759],
      [84, -34, 731],
      [89, -28, 706],
      [87, 0, 694],
      [83, 29, 704],
      [74, 34, 733],
      [74, 28, 759],
    ],
    2,
    chrome,
  );
  for (const side of [-1, 1]) {
    oval(74, side * 29, 753, 9, 6, 17, ink);
    oval(74, side * 34, 753, 5, 2, 5, gold);
    oval(77, side * 19, 809, 15, 5, 15, gold);
    oval(77, side * 23, 809, 12, 4, 12, ink);
    oval(77, side * 27, 809, 6, 2, 6, chrome);
  }
  wire(
    [
      [77, 25, 809],
      [77, 35, 809],
      [111, 37, 831],
      [114, 44, 832],
    ],
    3.4,
    chrome,
  );
  oval(114, 50, 832, 8, 17, 10, ink);
  oval(114, 65, 832, 5, 3, 6, gold);
  ring(707, 16, 3, gold, 74);
  finish('SpinningReel', 0.48, 0.28);
  return root;
}

// One shared bend target. Each avatar controls only its own morph weight.
// The blank follows a circular arc, keeping the guides and ferrule attached.
export function bendPoint(p:T.Vector3) {
  const length=Math.max(0,.65-p.z);
  const angle=length*1.8;
  const radial=1/1.8-p.x;
  p.x+=radial*(1-Math.cos(angle));
  p.z+=length-radial*Math.sin(angle);
  return p;
}

export function prepareRodBend(cue:T.Group) {
  cue.traverse(child=>{
    if(!(child instanceof T.Mesh))return;
    const geometry=child.geometry;
    const pos=geometry.attributes.position;
    geometry.computeBoundingBox();
    if(geometry.boundingBox.min.z>=.65)return;
    const bent=pos.clone();
    const v=new T.Vector3();
    for(let i=0;i<pos.count;i++){
      bendPoint(v.fromBufferAttribute(pos,i));
      bent.setXYZ(i,v.x,v.y,v.z);
    }
    geometry.morphAttributes.position=[bent];
    child.updateMorphTargets();
  });
}
