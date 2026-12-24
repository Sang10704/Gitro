export type Point = { x: number; z: number };
export type Block = Point & { rx: number; rz: number };
export type ScoreboardSpot = { tableIndex: number; x: number; z: number; yaw: number };
export const capacity = 12;
export const radius = 0.48;

function plan(
  id: string,
  name: string,
  width: number,
  depth: number,
  alongZ: boolean,
  centres: number[][],
  entrance: number[],
  accent: string,
  cloth: string,
) {
  const tables = centres.map(([x, z]) => ({ x, z, rx: alongZ ? 0.81 : 1.42, rz: alongZ ? 1.42 : 0.81 }));
  const slots: Point[] = [];
  for (const { x, z } of tables) {
    const dx = alongZ ? 1.98 : 0,
      dz = alongZ ? 0 : 1.68;
    slots.push(
      { x: x - dx, z: z - dz },
      { x: x + dx, z: z + dz },
      alongZ ? { x, z: z + 2.46 } : { x: x + 2.54, z },
    );
  }
  slots.push({ x: entrance[0], z: entrance[1] }, { x: 0, z: -depth / 2 + 3.9 });
  const walls: Block[] = [];
  const seats: Point[] = [];
  if (id === 'hongvan') {
    for (const side of [-1, 1])
      for (const { z } of tables) {
        seats.push({ x: side * (width / 2 - 0.39), z });
        walls.push({ x: side * (width / 2 - 0.46), z, rx: 0.46, rz: 1.63 });
      }
  } else {
    for (const side of [-1, 1])
      for (const { x } of tables.slice(0, id === 'lamdien' ? 4 : 2)) {
        if (side < 0 && (id === 'moccang' || Math.abs(x) < 5)) continue;
        seats.push({ x, z: side * (depth / 2 - 0.39) });
        walls.push({ x, z: side * (depth / 2 - 0.46), rx: 1.72, rz: 0.46 });
      }
  }
  const bar = { x: 0, z: -depth / 2 + 1, rx: 3.64, rz: 1 };
  const stools = [-2.64, -1.32, 0, 1.32, 2.64].map((x) => ({ x, z: -depth / 2 + 2.76, rx: 0.26, rz: 0.26 }));
  walls.push(bar, ...stools);
  if (id === 'moccang') {
    for (const side of [-1, 1])
      for (const z of [-3, 4]) {
        seats.push({ x: side * (width / 2 - 0.39), z });
        walls.push({ x: side * (width / 2 - 0.46), z, rx: 0.46, rz: 1.63 });
      }
  }
  const blocks = [...tables, ...walls];
  // Freestanding physical scoreboard stand tucked neatly beside each table's sofa along the wall
  // (keeps the walkway around every billiard table 100% open and unobstructed).
  const scoreboards: ScoreboardSpot[] = tables.map((t, tableIndex) => {
    if (id === 'hongvan') {
      // Right wall sofa bay: side table spans t.z + [1.16..1.64], next cue rack starts at t.z + 2.90.
      // Place stand flush beside the sofa at x = width/2 - 0.50, z = t.z + 2.02 facing inward (-X) & slightly toward entrance.
      const sx = width / 2 - 0.5;
      const sz = t.z + 2.02;
      return { tableIndex, x: sx, z: sz, yaw: -Math.PI * 0.42 };
    }
    if (id === 'lamdien') {
      // Back wall sofa bay (z = depth/2 - 0.39): side table spans t.x - [1.16..1.64].
      // Place stand beside each table's sofa facing -Z toward the table.
      const sx = t.x - 2.05;
      const sz = depth / 2 - 0.5;
      return { tableIndex, x: sx, z: sz, yaw: Math.PI - 0.14 };
    }
    // moccang (2x2 layout): place beside each table's matching side-wall sofa (z = -3 or +4) facing inward toward table.
    const isLeft = t.x < 0;
    const sofaZ = tableIndex < 2 ? -3 : 4;
    const sx = (isLeft ? -1 : 1) * (width / 2 - 0.5);
    const sz = isLeft ? sofaZ - 2.02 : sofaZ + 2.02;
    return { tableIndex, x: sx, z: sz, yaw: isLeft ? Math.PI * 0.44 : -Math.PI * 0.44 };
  });
  for (const sb of scoreboards) {
    blocks.push({ x: sb.x, z: sb.z, rx: 0.24, rz: 0.24 });
  }
  return {
    id,
    name,
    width,
    depth,
    alongZ,
    tables,
    scoreboards,
    blocks,
    bar,
    stools,
    seats,
    slots,
    accent,
    cloth,
    yaw: entrance[2],
  };
}

export const halls = [
  plan(
    'hongvan',
    'Hồng Vân',
    9.6,
    24,
    false,
    [
      [0, -5.4],
      [0, -0.8],
      [0, 3.8],
      [0, 8.4],
    ],
    [2.25, 10.74, 0.38],
    '#ff5e47',
    '#b72d40',
  ),
  plan(
    'lamdien',
    'Lam Điện',
    22,
    14.4,
    true,
    [
      [-7.5, 1.5],
      [-2.5, 1.5],
      [2.5, 1.5],
      [7.5, 1.5],
    ],
    [9.46, 5.42, 1.04],
    '#ffa536',
    '#1c62d4',
  ),
  plan(
    'moccang',
    'Mộc Cảng',
    16,
    17,
    true,
    [
      [-3.55, -2.3],
      [3.55, -2.3],
      [-3.55, 4],
      [3.55, 4],
    ],
    [0.84, 7.45, 0.32],
    '#67ecff',
    '#0a85a2',
  ),
];
export type Hall = (typeof halls)[number];

export function move(h: Hall, p: Point, dx: number, dz: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.16));
  for (let i = 0; i < steps; i++) {
    const limitX = h.width / 2 - radius - 0.19,
      limitZ = h.depth / 2 - radius - 0.19;
    p.x = Math.max(-limitX, Math.min(limitX, p.x + dx / steps));
    p.z = Math.max(-limitZ, Math.min(limitZ, p.z + dz / steps));
    for (const b of h.blocks) {
      const x = p.x - Math.max(b.x - b.rx, Math.min(b.x + b.rx, p.x));
      const z = p.z - Math.max(b.z - b.rz, Math.min(b.z + b.rz, p.z));
      const d = Math.hypot(x, z);
      if (d > 0 && d < radius) {
        p.x += x * (radius / d - 1);
        p.z += z * (radius / d - 1);
      }
    }
  }
  return p;
}

export function rackAt(h: Hall, { x, z }: Point) {
  const yaw = Math.abs(x) > h.width / 2 - 1 ? (-Math.sign(x) * Math.PI) / 2 : z > 0 ? Math.PI : 0;
  const nx = Math.sin(yaw),
    nz = Math.cos(yaw);
  return { x: x - 1.41 * nz - 0.04 * nx, z: z + 1.41 * nx - 0.04 * nz, yaw, nx, nz };
}
export type Rack = ReturnType<typeof rackAt>;

export function rackApproach(rack: Rack) {
  return { x: rack.x + rack.nx * 1.54, z: rack.z + rack.nz * 1.54 };
}
