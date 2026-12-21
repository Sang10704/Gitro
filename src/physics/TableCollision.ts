import type { TableSpec } from '../types/game';
import type { ObstacleBox2D } from '../scene/MapConfig';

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

let activeRoomHalfX = 4.85;
let activeRoomHalfZ = 3.55;
let activeObstacles: ObstacleBox2D[] = [
  { minX: -1.38, maxX: 1.38, minZ: -3.55, maxZ: -2.30 },
];

/**
 * Updates the active walkable room bounds & solid 2D obstacles (e.g. long sofa)
 * whenever the game switches maps so players never clip through walls or furniture.
 */
export function setActiveMapCollision(
  roomHalfX: number,
  roomHalfZ: number,
  obstacles: ObstacleBox2D[] = []
) {
  activeRoomHalfX = Math.max(3.2, Number.isFinite(roomHalfX) ? roomHalfX : 4.85);
  activeRoomHalfZ = Math.max(2.6, Number.isFinite(roomHalfZ) ? roomHalfZ : 3.55);
  activeObstacles = obstacles.slice();
}

/** Rail footprint shared by the models and avatar clearance checks. */
export function getTableOuterBounds(spec: TableSpec): TableOuterBounds {
  return {
    outerHalfX: spec.isCarom ? 1.59 : 1.42,
    outerHalfZ: spec.isCarom ? 0.88 : 0.81,
    roomHalfX: activeRoomHalfX,
    roomHalfZ: activeRoomHalfZ,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact 2D Circle-vs-AABB resolution against the solid wooden table footprint,
 * room walls, map furniture obstacles (e.g. long sofa), and optional other player cylinder.
 * Guarantees smooth rounded-corner sliding and ZERO sticking/clipping into edges.
 */
export function clampAvatarPosition(
  x: number,
  z: number,
  spec: TableSpec,
  opts?: {
    clearance?: number;
    otherPos?: { x: number; z: number } | null;
    ignoreObstacles?: boolean;
  }
): { x: number; z: number } {
  const b = getTableOuterBounds(spec);
  const R = opts?.clearance ?? PLAYER_BODY_RADIUS;

  let nx = clampVal(x, -b.roomHalfX, b.roomHalfX);
  let nz = clampVal(z, -b.roomHalfZ, b.roomHalfZ);

  const resolveBox = (minX: number, maxX: number, minZ: number, maxZ: number, radius: number) => {
    const cx = clampVal(nx, minX, maxX);
    const cz = clampVal(nz, minZ, maxZ);
    const dx = nx - cx;
    const dz = nz - cz;
    const dist = Math.hypot(dx, dz);

    if (dist > 1e-5 && dist < radius) {
      const inv = radius / dist;
      nx = cx + dx * inv;
      nz = cz + dz * inv;
    } else if (dist <= 1e-5) {
      const dLeft = Math.abs(nx - minX);
      const dRight = Math.abs(maxX - nx);
      const dBack = Math.abs(nz - minZ);
      const dFront = Math.abs(maxZ - nz);
      const m = Math.min(dLeft, dRight, dBack, dFront);
      if (m === dFront) nz = maxZ + radius;
      else if (m === dBack) nz = minZ - radius;
      else if (m === dRight) nx = maxX + radius;
      else nx = minX - radius;
    }
  };

  const resolveTableAndObstacles = () => {
    resolveBox(-b.outerHalfX, b.outerHalfX, -b.outerHalfZ, b.outerHalfZ, R);
    if (!opts?.ignoreObstacles && activeObstacles.length > 0) {
      const obsR = Math.min(R, 0.34);
      for (const box of activeObstacles) {
        resolveBox(box.minX, box.maxX, box.minZ, box.maxZ, obsR);
      }
    }
  };

  resolveTableAndObstacles();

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
      resolveTableAndObstacles();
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

type Point = { x: number; z: number };

function segmentDistance(a: Point, b: Point, p: Point) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const u = clampVal(((p.x - a.x) * dx + (p.z - a.z) * dz) /
    Math.max(1e-12, dx * dx + dz * dz), 0, 1);
  return Math.hypot(p.x - a.x - u * dx, p.z - a.z - u * dz);
}

/** Shortest visible path around the rail and the spectator. Both endpoints
 * use walking clearance. Only the final step into stance may cross it. */
export function computeTableSafeWalkWaypoints(
  start: Point, goal: Point, spec: TableSpec, spectator?: Point
): Point[] {
  const { outerHalfX: x, outerHalfZ: z, roomHalfX, roomHalfZ } = getTableOuterBounds(spec);
  const end = clampAvatarPosition(goal.x, goal.z, spec);
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
  const corners = [{x,z}, {x:-x,z}, {x:-x,z:-z}, {x,z:-z}];
  // Match clampAvatarPosition's rounded perimeter: two strips and four discs.
  const r = PLAYER_BODY_RADIUS - 1e-6;
  // A spectator can move onto the shot mark. Keep the mark fixed on the cue
  // axis and use as much separation as the endpoints actually allow.
  const gap = spectator ? Math.min(MIN_PLAYER_SEPARATION,
    distance(start, spectator), distance(end, spectator)) - 1e-6 : 0;
  const furniture = activeObstacles.map(box => ({
    cx:(box.minX+box.maxX)/2, cz:(box.minZ+box.maxZ)/2,
    hx:(box.maxX-box.minX)/2, hz:(box.maxZ-box.minZ)/2,
    corners:[{x:box.maxX,z:box.maxZ},{x:box.minX,z:box.maxZ},
             {x:box.minX,z:box.minZ},{x:box.maxX,z:box.minZ}],
  }));
  const padding = Math.min(.34,PLAYER_BODY_RADIUS)-1e-6;
  function visible(a: Point, b: Point) {
    return !segmentIntersectsRect(a.x, a.z, b.x, b.z, x + r, z) &&
      !segmentIntersectsRect(a.x, a.z, b.x, b.z, x, z + r) &&
      corners.every(c => segmentDistance(a, b, c) >= r) &&
      (!spectator || segmentDistance(a, b, spectator) >= gap) &&
      furniture.every(({cx,cz,hx,hz,corners}) =>
        !segmentIntersectsRect(a.x-cx,a.z-cz,b.x-cx,b.z-cz,hx+padding,hz) &&
        !segmentIntersectsRect(a.x-cx,a.z-cz,b.x-cx,b.z-cz,hx,hz+padding) &&
        corners.every(c=>segmentDistance(a,b,c)>=padding));
  }
  if (visible(start, end)) return [end];

  const nodes = [start, end];
  for (const box of furniture) {
    for (const c of box.corners) {
      const px = c.x + Math.sign(c.x-box.cx)*(padding+.04);
      const pz = c.z + Math.sign(c.z-box.cz)*(padding+.04);
      if (Math.abs(px)<=roomHalfX && Math.abs(pz)<=roomHalfZ) nodes.push({x:px,z:pz});
    }
  }
  // Slightly oversize the arcs so chords between adjacent points clear the rail.
  corners.forEach((c, i) => {
    for (let j = 0; j <= 4; j++) {
      const angle = (i + j / 4) * Math.PI / 2;
      nodes.push({ x: c.x + Math.cos(angle) * (r + .045),
                   z: c.z + Math.sin(angle) * (r + .045) });
    }
  });
  if (spectator) {
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      const px = spectator.x + Math.cos(angle) * (gap + .065);
      const pz = spectator.z + Math.sin(angle) * (gap + .065);
      if (Math.abs(px) <= roomHalfX && Math.abs(pz) <= roomHalfZ)
        nodes.push({x: px, z: pz});
    }
  }

  const cost = nodes.map(() => Infinity);
  const prev = nodes.map(() => -1);
  const done = new Set<number>();
  cost[0] = 0;
  while (true) {
    let i = -1;
    for (let j = 0; j < nodes.length; j++) {
      if (!done.has(j) && cost[j] < (i < 0 ? Infinity : cost[i])) i = j;
    }
    if (i < 0 || i === 1) break;
    done.add(i);
    for (let j = 1; j < nodes.length; j++) {
      if (done.has(j)) continue;
      const next = cost[i] + distance(nodes[i], nodes[j]);
      if (next < cost[j] && visible(nodes[i], nodes[j])) {
        cost[j] = next;
        prev[j] = i;
      }
    }
  }
  if (prev[1] < 0 && spectator) return computeTableSafeWalkWaypoints(start, goal, spec);
  const route: Point[] = [];
  for (let j = 1; j > 0; j = prev[j]) route.unshift(nodes[j]);
  return route;
}

export interface AIWalk {
  route: Point[];
  spectator: Point;
  stand: Point & { yaw: number };
}

/** Follow each segment without skipping corners, then take the short step
 * from walking clearance to the actual cue stance. */
export function advanceAIWalk(
  walk: AIWalk, actor: Point & {yaw: number; speed: number; mode: 'idle' | 'walk' | 'aim' | 'sit'},
  spectator: Point | null, spec: TableSpec, dt: number, speedScale = 1
): boolean {
  if (dt <= 0) return false;
  if (spectator && walk.route.length && Math.hypot(spectator.x - walk.spectator.x,
      spectator.z - walk.spectator.z) > .25) {
    walk.route = computeTableSafeWalkWaypoints(actor, walk.stand, spec, spectator);
    walk.spectator = spectator;
  }
  const fromX = actor.x, fromZ = actor.z;
  let time = dt;
  const routeSpeed = 2.05 * speedScale;
  const settleSpeed = 0.95 * Math.max(1, speedScale * 0.85);
  while (time > 0) {
    const target = walk.route[0] ?? walk.stand;
    const dx = target.x - actor.x, dz = target.z - actor.z;
    const dist = Math.hypot(dx, dz);
    const remaining = Math.hypot(actor.x-walk.stand.x,actor.z-walk.stand.z);
    const braking = Math.sqrt(2 * 5.5 * remaining);
    const speed = Math.min(walk.route.length ? routeSpeed : settleSpeed,
      actor.speed + 10*dt, Math.max(.15,braking));
    const step = Math.min(dist, speed * time);
    if (dist > 0) {
      actor.x += dx * (step / dist);
      actor.z += dz * (step / dist);
    }
    if (step < dist || !walk.route.length) break;
    time -= step / speed;
    walk.route.shift();
  }
  const dx = actor.x - fromX, dz = actor.z - fromZ;
  actor.speed = Math.hypot(dx, dz) / dt;
  actor.mode = actor.speed > .08 ? 'walk' : 'idle';
  const remaining = Math.hypot(actor.x - walk.stand.x, actor.z - walk.stand.z);
  const turnRate = 9 * Math.max(1, speedScale * 0.9);
  // Start looking around a corner before the feet reach the waypoint.
  const corner = walk.route[0], next = walk.route[1];
  let yaw = Math.atan2(-dx, -dz);
  if (corner && next) {
    const ahead = Math.max(0,1-Math.hypot(corner.x-actor.x,corner.z-actor.z)/.42);
    const change = Math.atan2(corner.x-next.x,corner.z-next.z)-yaw;
    yaw += Math.atan2(Math.sin(change),Math.cos(change))*ahead*.65;
  }
  if (remaining < .65) {
    const change = walk.stand.yaw-yaw;
    yaw += Math.atan2(Math.sin(change),Math.cos(change))*Math.min(1,(.65-remaining)/.42);
  }
  const delta = Math.atan2(Math.sin(yaw - actor.yaw), Math.cos(yaw - actor.yaw));
  actor.yaw += clampVal(delta, -turnRate * dt, turnRate * dt);
  return !walk.route.length && remaining < 1e-6 && Math.abs(delta) <= turnRate * dt;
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
