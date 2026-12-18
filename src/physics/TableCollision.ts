import type { TableSpec } from '../types/game';

export interface TableOuterBounds {
  outerHalfX: number;
  outerHalfZ: number;
  roomHalfX: number;
  roomHalfZ: number;
}

/** Solid physical body clearance from the outer wooden table rail while walking (meters). */
export const PLAYER_BODY_RADIUS = 0.48;

/** Minimum standing-foot clearance outside the outer wooden rail while aiming/cueing (meters). */
export const PLAYER_AIM_CLEARANCE = 0.28;

/** Minimum center-to-center distance between the two players (meters). */
export const MIN_PLAYER_SEPARATION = 0.92;

/**
 * Exact physical outer wooden rail footprint of the scaled 3D table meshes:
 * - Hitman 9ft Pool Table scaled OBJ bounds: X in [-1.396, +1.396], Z in [-0.798, +0.798]
 * - 10ft Carom Table built wood rail bounds: X in [-1.575, +1.575], Z in [-0.865, +0.865]
 */
export function getTableOuterBounds(spec: TableSpec): TableOuterBounds {
  return {
    outerHalfX: spec.isCarom ? 1.59 : 1.42,
    outerHalfZ: spec.isCarom ? 0.88 : 0.81,
    roomHalfX: 4.85,
    roomHalfZ: 3.55,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact 2D Circle-vs-AABB resolution against the solid wooden table footprint,
 * room walls, and optional other player cylinder.
 * Guarantees smooth rounded-corner sliding and ZERO sticking/clipping into the table edge.
 */
export function clampAvatarPosition(
  x: number,
  z: number,
  spec: TableSpec,
  opts?: {
    clearance?: number;
    otherPos?: { x: number; z: number } | null;
  }
): { x: number; z: number } {
  const b = getTableOuterBounds(spec);
  const R = opts?.clearance ?? PLAYER_BODY_RADIUS;

  let nx = clampVal(x, -b.roomHalfX, b.roomHalfX);
  let nz = clampVal(z, -b.roomHalfZ, b.roomHalfZ);

  const resolveTable = () => {
    const cx = clampVal(nx, -b.outerHalfX, b.outerHalfX);
    const cz = clampVal(nz, -b.outerHalfZ, b.outerHalfZ);
    const dx = nx - cx;
    const dz = nz - cz;
    const dist = Math.hypot(dx, dz);

    if (dist > 1e-5 && dist < R) {
      // Outside the solid wood box but within clearance radius -> push along smooth radial normal
      const inv = R / dist;
      nx = cx + dx * inv;
      nz = cz + dz * inv;
    } else if (dist <= 1e-5) {
      // Center fell inside the solid wooden table -> push out along shortest escape axis
      const penX = b.outerHalfX - Math.abs(nx);
      const penZ = b.outerHalfZ - Math.abs(nz);
      if (penX < penZ) {
        nx = (nx >= 0 ? 1 : -1) * (b.outerHalfX + R);
      } else {
        nz = (nz >= 0 ? 1 : -1) * (b.outerHalfZ + R);
      }
    }
  };

  resolveTable();

  // Separate from other player if overlapping
  const other = opts?.otherPos;
  if (other) {
    const pdx = nx - other.x;
    const pdz = nz - other.z;
    const pd = Math.hypot(pdx, pdz);
    if (pd < MIN_PLAYER_SEPARATION) {
      const ux = pd > 1e-4 ? pdx / pd : 1;
      const uz = pd > 1e-4 ? pdz / pd : 0;
      nx = other.x + ux * MIN_PLAYER_SEPARATION;
      nz = other.z + uz * MIN_PLAYER_SEPARATION;
      resolveTable();
    }
  }

  nx = clampVal(nx, -b.roomHalfX, b.roomHalfX);
  nz = clampVal(nz, -b.roomHalfZ, b.roomHalfZ);
  return { x: nx, z: nz };
}

/**
 * Computes the exact physically valid standing foot position behind the cue ball along
 * the opposite of `aimAngle`. Casts a ray backward to exit the expanded wooden table
 * clearance box so the player's body ALWAYS stays cleanly outside the wooden rail,
 * even when shooting a ball near the center of the table.
 */
export function computeStandingPosBehindCueBall(
  cuePos: { x: number; z: number },
  aimAngle: number,
  spec: TableSpec,
  otherPos?: { x: number; z: number } | null
): { x: number; z: number; yaw: number; distFromCue: number } {
  const b = getTableOuterBounds(spec);
  const ex = b.outerHalfX + PLAYER_AIM_CLEARANCE;
  const ez = b.outerHalfZ + PLAYER_AIM_CLEARANCE;

  const dirX = Math.cos(aimAngle);
  const dirZ = Math.sin(aimAngle);
  const bx = -dirX;
  const bz = -dirZ;

  // Slab ray exit from expanded table clearance rectangle [-ex, +ex] x [-ez, +ez]
  let tx = Infinity;
  if (Math.abs(bx) > 1e-6) {
    const edgeX = bx > 0 ? ex : -ex;
    const cand = (edgeX - cuePos.x) / bx;
    if (cand >= 0) tx = cand;
  }
  let tz = Infinity;
  if (Math.abs(bz) > 1e-6) {
    const edgeZ = bz > 0 ? ez : -ez;
    const cand = (edgeZ - cuePos.z) / bz;
    if (cand >= 0) tz = cand;
  }

  const tExit = Math.min(tx, tz);
  const dist = Number.isFinite(tExit) ? Math.max(0.92, tExit) : 1.02;

  // Offset shooter slightly LEFT of the cue axis (-0.22m along right vector) so the cue
  // glides right below the shooter's chin/right shoulder with zero torso clipping.
  const rightX = -dirZ;
  const rightZ = dirX;
  const rawX = cuePos.x + bx * dist - rightX * 0.22;
  const rawZ = cuePos.z + bz * dist - rightZ * 0.22;
  const clamped = clampAvatarPosition(rawX, rawZ, spec, {
    clearance: PLAYER_AIM_CLEARANCE,
    otherPos: otherPos ?? null,
  });

  // Character faces -Z locally -> yaw to face (dirX, dirZ) is atan2(-dirX, -dirZ)
  const yaw = Math.atan2(-dirX, -dirZ);
  const distFromCue = Math.hypot(clamped.x - cuePos.x, clamped.z - cuePos.z);
  return { x: clamped.x, z: clamped.z, yaw, distFromCue };
}

/**
 * Checks whether a 2D line segment intersects an axis-aligned rectangle [-hx, hx] x [-hz, hz].
 */
function segmentIntersectsRect(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  hx: number,
  hz: number
): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = x1 - x0;
  const dz = z1 - z0;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-8) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > tMax) return false;
      if (r > tMin) tMin = r;
    } else {
      if (r < tMin) return false;
      if (r < tMax) tMax = r;
    }
    return true;
  };

  return (
    clip(-dx, x0 + hx) &&
    clip(dx, hx - x0) &&
    clip(-dz, z0 + hz) &&
    clip(dz, hz - z0)
  );
}

/**
 * Generates clean collision-free perimeter waypoints around the billiards table
 * so AI champions walk gracefully around the outside instead of scraping/clipping the rails.
 */
export function computeTableSafeWalkWaypoints(
  start: { x: number; z: number },
  goal: { x: number; z: number },
  spec: TableSpec
): Array<{ x: number; z: number }> {
  const b = getTableOuterBounds(spec);
  const blockX = b.outerHalfX + PLAYER_BODY_RADIUS - 0.04;
  const blockZ = b.outerHalfZ + PLAYER_BODY_RADIUS - 0.04;

  if (!segmentIntersectsRect(start.x, start.z, goal.x, goal.z, blockX, blockZ)) {
    return [goal];
  }

  // 4 outer corners in counter-clockwise order (well outside wooden rail!)
  const wx = b.outerHalfX + 0.68;
  const wz = b.outerHalfZ + 0.68;
  const corners = [
    { x: wx, z: wz },
    { x: -wx, z: wz },
    { x: -wx, z: -wz },
    { x: wx, z: -wz },
  ];

  // Pick shortest collision-free route via 1 or 2 corners around the perimeter
  let bestPath: Array<{ x: number; z: number }> | null = null;
  let bestLen = Infinity;

  const evalPath = (pts: Array<{ x: number; z: number }>) => {
    let prev = start;
    let total = 0;
    for (const p of pts) {
      if (segmentIntersectsRect(prev.x, prev.z, p.x, p.z, blockX, blockZ)) return;
      total += Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = p;
    }
    if (total < bestLen) {
      bestLen = total;
      bestPath = pts;
    }
  };

  // Try single-corner routes
  for (let i = 0; i < 4; i++) {
    evalPath([corners[i], goal]);
  }
  // Try two-corner routes (both CW and CCW)
  for (let i = 0; i < 4; i++) {
    evalPath([corners[i], corners[(i + 1) % 4], goal]);
    evalPath([corners[i], corners[(i + 3) % 4], goal]);
  }
  // Fallback three-corner routes if opposite corners
  if (!bestPath) {
    for (let i = 0; i < 4; i++) {
      evalPath([corners[i], corners[(i + 1) % 4], corners[(i + 2) % 4], goal]);
      evalPath([corners[i], corners[(i + 3) % 4], corners[(i + 2) % 4], goal]);
    }
  }

  return bestPath ?? [goal];
}

/**
 * Comfortable physical starting positions for P1 & P2 well clear of the wooden table rails.
 */
export function getDefaultSpawnPositions(spec: TableSpec): {
  p1: { x: number; z: number; yaw: number };
  p2: { x: number; z: number; yaw: number };
} {
  const b = getTableOuterBounds(spec);
  const p1x = -(b.outerHalfX + 0.72);
  const p1z = b.outerHalfZ + 0.54;
  const p2x = b.outerHalfX + 0.72;
  const p2z = -(b.outerHalfZ + 0.54);

  return {
    p1: { x: p1x, z: p1z, yaw: Math.atan2(p1x, p1z) },
    p2: { x: p2x, z: p2z, yaw: Math.atan2(p2x, p2z) },
  };
}
