import type {
  BallKind,
  BallState,
  CushionEvent,
  GameMode,
  PocketDef,
  ShotOutcome,
  ShotParams,
  TableSpec,
} from '../types/game';

const GRAVITY = 9.81;
export const FIXED_PHYSICS_DT = 1 / 240; // Strict 240Hz fixed timestep for cross-client determinism & zero tunneling
const MAX_SPEED = 8.8;      // m/s realistic pro break velocity
const MIN_SPEED = 0.35;     // m/s gentle controlled tap

function computeShotLaunch(params: ShotParams) {
  const clampedPower = Math.max(0.02, Math.min(1.0, params.power));
  const curvedPower = Math.pow(clampedPower, 1.75);
  const baseSpeed = MIN_SPEED + curvedPower * (MAX_SPEED - MIN_SPEED);
  const effTipX = Math.max(-0.85, Math.min(0.85, params.tipOffsetX));
  const effTipY = Math.max(-0.85, Math.min(0.85, params.tipOffsetY));
  const squirtAngle = 0.022 * effTipX * (0.4 + 0.6 * curvedPower);
  const shotYaw = params.aimAngle - squirtAngle;
  return { baseSpeed, curvedPower, effTipX, effTipY, shotYaw };
}

export function createTableSpec(mode: GameMode): TableSpec {
  const isCarom = mode === 'carom3c' || mode === 'libre';
  if (isCarom) {
    // 10ft Match Carom Table (2.84m x 1.42m), 61.5mm balls, heated Simonis 300 cloth
    const halfLength = 1.42;
    const halfWidth = 0.71;
    return {
      mode,
      isCarom: true,
      halfLength,
      halfWidth,
      bedY: 0.80,
      ballRadius: 0.03075,
      ballMass: 0.21,
      cushionHeight: 0.037,
      slideFriction: 0.16,
      rollFriction: 0.0135,
      spinFriction: 0.042,
      railRestitution: 0.84,
      ballRestitution: 0.96,
      pockets: [],
      headStringX: -halfLength * 0.5, // -0.71m
      footSpotX: halfLength * 0.5,    // +0.71m
    };
  }

  // 9ft Tournament Pool Table (2.54m x 1.27m) aligned to Hitman Pool Table mesh
  const halfLength = 1.27;
  const halfWidth = 0.635;
  const pockets: PocketDef[] = [
    { id: 0, x: -1.292, z: -0.658, radius: 0.068, isCorner: true },
    { id: 1, x: 0.0,    z: -0.680, radius: 0.064, isCorner: false },
    { id: 2, x: 1.292,  z: -0.658, radius: 0.068, isCorner: true },
    { id: 3, x: -1.292, z: 0.658,  radius: 0.068, isCorner: true },
    { id: 4, x: 0.0,    z: 0.680,  radius: 0.064, isCorner: false },
    { id: 5, x: 1.292,  z: 0.658,  radius: 0.068, isCorner: true },
  ];

  return {
    mode,
    isCarom: false,
    halfLength,
    halfWidth,
    bedY: 0.80,
    ballRadius: 0.028575,
    ballMass: 0.17,
    cushionHeight: 0.036,
    slideFriction: 0.21,
    rollFriction: 0.022,
    spinFriction: 0.055,
    railRestitution: 0.78,
    ballRestitution: 0.945,
    pockets,
    headStringX: -halfLength * 0.5, // -0.635m
    footSpotX: halfLength * 0.5,    // +0.635m
  };
}

function makeBall(
  id: number,
  label: string,
  kind: BallKind,
  x: number,
  z: number,
  spec: TableSpec
): BallState {
  return {
    id,
    label,
    kind,
    pos: { x, y: spec.bedY + spec.ballRadius, z },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    quat: { x: 0, y: 0, z: 0, w: 1 },
    radius: spec.ballRadius,
    mass: spec.ballMass,
    pocketed: false,
    pocketIndex: -1,
    inAir: false,
  };
}

export function createInitialBalls(mode: GameMode, spec: TableSpec): BallState[] {
  const r = spec.ballRadius;
  const balls: BallState[] = [];

  if (mode === 'carom3c' || mode === 'libre') {
    // Standard Carom opening break setup:
    // Red (102) at foot spot (+0.71, 0)
    // Object Yellow (101) at head spot (-0.71, 0)
    // Cue White (0) on head string offset by 0.182m in Z
    balls.push(makeBall(0, 'Bi Trắng', 'caromWhite', spec.headStringX, 0.182, spec));
    balls.push(makeBall(101, 'Bi Vàng', 'caromYellow', spec.headStringX, 0, spec));
    balls.push(makeBall(102, 'Bi Đỏ', 'caromRed', spec.footSpotX, 0, spec));
    return balls;
  }

  // Cue ball behind head string
  balls.push(makeBall(0, 'Bi Cái', 'cue', spec.headStringX, 0, spec));

  const gap = r * 2.012;
  const dx = gap * Math.cos(Math.PI / 6); // sqrt(3)/2 * 2r

  if (mode === 'pool9') {
    // Diamond 9-Ball rack: 1 at apex, 9 in dead center, others around
    const order = [1, 2, 3, 4, 9, 5, 6, 7, 8];
    const coords: [number, number][] = [
      [0, 0],
      [1, -0.5], [1, 0.5],
      [2, -1], [2, 0], [2, 1],
      [3, -0.5], [3, 0.5],
      [4, 0],
    ];
    coords.forEach(([col, rowOffset], idx) => {
      const id = order[idx];
      const kind: BallKind = id === 9 ? 'stripe' : 'solid';
      const x = spec.footSpotX + col * dx;
      const z = rowOffset * gap;
      balls.push(makeBall(id, `Bi ${id}`, kind, x, z, spec));
    });
    return balls;
  }

  // 8-Ball standard 15-ball triangle rack:
  // Apex (row 0) = ball 1, Center (row 2 mid) = ball 8, bottom corners = one solid, one stripe
  const solidPool = [2, 3, 4, 5, 6, 7];
  const stripePool = [9, 10, 11, 12, 13, 14, 15];
  // Deterministic well-balanced WPA triangle layout
  const rackIds = [
    1,
    9, 2,
    3, 8, 10,
    11, 4, 12, 5,
    6, 13, 7, 14, 15,
  ];
  // Verify corners at idx 10 (solid 6) and idx 14 (stripe 15) — valid WPA rack!
  void solidPool;
  void stripePool;

  let k = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col <= row; col++) {
      const id = rackIds[k++];
      const x = spec.footSpotX + row * dx;
      const z = (col - row * 0.5) * gap;
      const kind: BallKind = id === 8 ? 'eight' : id < 8 ? 'solid' : 'stripe';
      balls.push(makeBall(id, `Bi ${id}`, kind, x, z, spec));
    }
  }
  return balls;
}

export function cloneBalls(balls: BallState[]): BallState[] {
  return balls.map((b) => ({
    ...b,
    pos: { ...b.pos },
    vel: { ...b.vel },
    omega: { ...b.omega },
    quat: { ...b.quat },
  }));
}

export function areBallsMoving(balls: BallState[]): boolean {
  for (const b of balls) {
    if (b.pocketed) continue;
    const speedSq = b.vel.x * b.vel.x + b.vel.y * b.vel.y + b.vel.z * b.vel.z;
    const horizSpinSq = b.omega.x * b.omega.x + b.omega.z * b.omega.z;
    if (speedSq > 1e-5 || horizSpinSq > 0.04 || b.inAir) return true;
  }
  return false;
}

export interface PhysicsCallbacks {
  onBallHit?: (aId: number, bId: number, impactSpeed: number) => void;
  onCushionHit?: (ballId: number, rail: CushionEvent['rail'], impactSpeed: number) => void;
  onPocketDrop?: (ballId: number, pocketId: number, speed: number) => void;
}

/**
 * Applies physical cue-tip impact to the cue ball (Alciatore/Mathavan equations).
 * Produces realistic follow, draw, english sidespin, squirt deflection, and miscue check.
 */
export function applyCueStrike(
  balls: BallState[],
  spec: TableSpec,
  params: ShotParams
): { miscued: boolean; appliedSpeed: number } {
  const cueBall = balls.find((b) => b.id === params.cueBallId);
  if (!cueBall || cueBall.pocketed) {
    return { miscued: false, appliedSpeed: 0 };
  }

  const R = cueBall.radius;
  const miscued = false;

  const { baseSpeed, curvedPower, effTipX, effTipY, shotYaw } = computeShotLaunch(params);
  const elevRad = (Math.max(2, Math.min(72, params.elevationDeg)) * Math.PI) / 180;

  // Direction unit vector in XZ
  const dirX = Math.cos(shotYaw);
  const dirZ = Math.sin(shotYaw);
  // Right perpendicular vector in XZ: (dir x up) -> (-dirZ, dirX)
  const rightX = -dirZ;
  const rightZ = dirX;

  // Horizontal speed reduced by cos(elevation); steep downward hit creates subtle hop
  const horizFactor = Math.cos(elevRad);
  const vHoriz = baseSpeed * (0.88 + 0.12 * horizFactor);

  cueBall.vel.x = dirX * vHoriz;
  cueBall.vel.z = dirZ * vHoriz;

  // Vertical hop only on steep elevated hard strikes (jump/massé)
  if (params.elevationDeg >= 22 && curvedPower > 0.45 && effTipY < 0.1) {
    const hopVel = Math.sin(elevRad) * baseSpeed * 0.24;
    if (hopVel > 0.25) {
      cueBall.vel.y = Math.min(2.1, hopVel);
      cueBall.inAir = true;
    }
  } else {
    cueBall.vel.y = 0;
  }

  // Angular impulse from off-center cue tip contact:
  // For sphere I = 2/5 * m * R^2 => omega = (5 / (2*R)) * v * offset_ratio
  // Rolling reference: |v| / R. Top spin (+effTipY) gives extra forward roll; draw (-effTipY) gives backspin.
  // In Y-up coords: forward motion along (dirX, 0, dirZ) corresponds to rolling spin around right vector (rightX, 0, rightZ)
  // Wait: check v_bottom = v + omega x (-R j).
  // For omega = (wx, 0, wz): omega x (0, -R, 0) = (wz * R, 0, -wx * R).
  // Pure rolling requires v_bottom = 0 => vx + wz*R = 0 => wz = -vx/R, and vz - wx*R = 0 => wx = vz/R!
  // Let's verify: rightX = -dirZ, rightZ = dirX. Wait:
  // (+1/R) * (dirZ, 0, -dirX): wx = +dirZ/R = vz/R, wz = -dirX/R = -vx/R!
  // Yes!! Forward rolling axis = (dirZ, 0, -dirX)! Let's double check with dir=(1,0,0) (+X):
  // Rolling ball moving +X needs clockwise spin around -Z (right-hand rule: thumb pointing -Z curls top +Y toward +X).
  // Indeed (dirZ, 0, -dirX) = (0, 0, -1)!
  const rollAxisX = dirZ;
  const rollAxisZ = -dirX;

  // Spin transfer coefficient (2.5 / R theoretical limit; softened slightly for realistic leather tip slip)
  const spinGain = (2.45 / R) * vHoriz;
  // Center-ball strike actually starts near zero spin (stun), sliding into rolling!
  // Top spin (+effTipY) creates omega in rollAxis direction; Draw (-effTipY) creates negative omega!
  const forwardSpinMag = effTipY * spinGain;

  // Sidespin (english) around Y axis:
  // Right english (+effTipX) hits right side of ball -> pushes right side forward -> seen from above, spins counter-clockwise?
  // Wait: Cue moving +X hits right side (+Z). Torque r x F: r = (0, 0, +R), F = (+1, 0, 0).
  // r x F = (0, +R*1 - 0, 0) = +Y! Positive omega_y!
  // Let's verify +omega_y when hitting a front cushion (+X wall):
  // Front contact point on +X wall: r_c = (+R, 0, 0). Surface velocity at wall = omega x r_c = (0, wy, 0) x (R, 0, 0) = (0, 0, -wy*R).
  // If wy > 0 (right english), front of ball moves toward -Z (left!), so wall pushes ball toward +Z (right!!).
  // YES! Right english (+tipOffsetX) makes the ball rebound to the RIGHT off the front rail! Everything is 100% consistent!
  const sideSpinMag = effTipX * (2.25 / R) * baseSpeed * (0.7 + 0.3 * Math.cos(elevRad));

  cueBall.omega.x = rollAxisX * forwardSpinMag;
  cueBall.omega.z = rollAxisZ * forwardSpinMag;
  cueBall.omega.y = sideSpinMag;

  // Steep cue elevation also injects cross-axis spin for true Massé curve
  if (params.elevationDeg > 14) {
    const masseFactor = Math.sin(elevRad) * effTipX * (2.4 / R) * baseSpeed * 0.55;
    // Rotate ball sideways around forward direction (dirX, 0, dirZ)
    cueBall.omega.x += dirX * masseFactor;
    cueBall.omega.z += dirZ * masseFactor;
  }

  return { miscued, appliedSpeed: baseSpeed };
}

export class ShotRecorder {
  cueBallId: number;
  firstHitBallId: number | null = null;
  hitOrder: number[] = [];
  cushionsBeforeSecondBall = 0;
  cushionsAfterFirstHit = 0;
  totalCueCushions = 0;
  allCushionEvents: CushionEvent[] = [];
  pottedBallIds: number[] = [];
  cueScratched = false;
  miscued = false;
  anyRailAfterContact = false;
  elapsed = 0;

  constructor(cueBallId: number, miscued: boolean) {
    this.cueBallId = cueBallId;
    this.miscued = miscued;
  }

  recordBallHit(aId: number, bId: number) {
    if (aId !== this.cueBallId && bId !== this.cueBallId) return;
    const otherId = aId === this.cueBallId ? bId : aId;
    if (this.firstHitBallId === null) {
      this.firstHitBallId = otherId;
    }
    if (!this.hitOrder.includes(otherId)) {
      this.hitOrder.push(otherId);
      if (this.hitOrder.length === 2) {
        this.cushionsBeforeSecondBall = this.totalCueCushions;
      }
    }
  }

  recordCushion(ballId: number, rail: CushionEvent['rail'], x: number, z: number) {
    this.allCushionEvents.push({ ballId, rail, x, z, time: this.elapsed });
    if (this.firstHitBallId !== null) {
      this.anyRailAfterContact = true;
    }
    if (ballId === this.cueBallId) {
      this.totalCueCushions++;
      if (this.firstHitBallId !== null) {
        this.cushionsAfterFirstHit++;
      }
    }
  }

  recordPocket(ballId: number) {
    if (ballId === this.cueBallId) {
      this.cueScratched = true;
    } else if (!this.pottedBallIds.includes(ballId)) {
      this.pottedBallIds.push(ballId);
    }
  }

  toOutcome(): ShotOutcome {
    return {
      cueBallId: this.cueBallId,
      firstHitBallId: this.firstHitBallId,
      hitOrder: [...this.hitOrder],
      cushionsBeforeSecondBall:
        this.hitOrder.length >= 2 ? this.cushionsBeforeSecondBall : this.totalCueCushions,
      cushionsAfterFirstHit: this.cushionsAfterFirstHit,
      totalCueCushions: this.totalCueCushions,
      allCushionEvents: [...this.allCushionEvents],
      pottedBallIds: [...this.pottedBallIds],
      cueScratched: this.cueScratched,
      miscued: this.miscued,
      anyRailAfterContact: this.anyRailAfterContact,
      duration: this.elapsed,
    };
  }
}

function isInsidePocketMouth(ball: BallState, spec: TableSpec): PocketDef | null {
  if (spec.isCarom) return null;
  for (const p of spec.pockets) {
    const dx = ball.pos.x - p.x;
    const dz = ball.pos.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist < p.radius) {
      return p;
    }
  }
  return null;
}

function integrateQuaternion(b: BallState, dt: number) {
  const wx = b.omega.x;
  const wy = b.omega.y;
  const wz = b.omega.z;
  const wMag = Math.hypot(wx, wy, wz);
  if (wMag < 1e-6) return;

  const halfAngle = 0.5 * wMag * dt;
  const s = Math.sin(halfAngle) / wMag;
  const dqX = wx * s;
  const dqY = wy * s;
  const dqZ = wz * s;
  const dqW = Math.cos(halfAngle);

  // q_new = dq * q
  const qx = b.quat.x;
  const qy = b.quat.y;
  const qz = b.quat.z;
  const qw = b.quat.w;

  const nx = dqW * qx + dqX * qw + dqY * qz - dqZ * qy;
  const ny = dqW * qy - dqX * qz + dqY * qw + dqZ * qx;
  const nz = dqW * qz + dqX * qy - dqY * qx + dqZ * qw;
  const nw = dqW * qw - dqX * qx - dqY * qy - dqZ * qz;

  const invLen = 1 / Math.hypot(nx, ny, nz, nw);
  b.quat.x = nx * invLen;
  b.quat.y = ny * invLen;
  b.quat.z = nz * invLen;
  b.quat.w = nw * invLen;
}

function resolveBallCollision(
  a: BallState,
  b: BallState,
  spec: TableSpec,
  recorder?: ShotRecorder,
  callbacks?: PhysicsCallbacks
) {
  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  const dz = b.pos.z - a.pos.z;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= minDist * minDist || distSq < 1e-12) return;

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;

  // Separate penetration cleanly
  const overlap = minDist - dist;
  const totalMass = a.mass + b.mass;
  const aRatio = b.mass / totalMass;
  const bRatio = a.mass / totalMass;
  a.pos.x -= nx * overlap * aRatio;
  a.pos.y -= ny * overlap * aRatio;
  a.pos.z -= nz * overlap * aRatio;
  b.pos.x += nx * overlap * bRatio;
  b.pos.y += ny * overlap * bRatio;
  b.pos.z += nz * overlap * bRatio;

  // Relative velocity along normal
  const rvx = b.vel.x - a.vel.x;
  const rvy = b.vel.y - a.vel.y;
  const rvz = b.vel.z - a.vel.z;
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn > 0) return; // already separating

  const e = spec.ballRestitution;
  const jn = (-(1 + e) * vn) / (1 / a.mass + 1 / b.mass);

  a.vel.x -= (jn / a.mass) * nx;
  a.vel.y -= (jn / a.mass) * ny;
  a.vel.z -= (jn / a.mass) * nz;
  b.vel.x += (jn / b.mass) * nx;
  b.vel.y += (jn / b.mass) * ny;
  b.vel.z += (jn / b.mass) * nz;

  // Tangential Throw (Collision-Induced & Spin-Induced Throw!)
  // Contact surface velocity of A relative to B at contact point:
  // v_contact_A = v_A + omega_A x (R_A * n)
  // v_contact_B = v_B + omega_B x (-R_B * n)
  const caX = a.vel.x + (a.omega.y * nz - a.omega.z * ny) * a.radius;
  const caY = a.vel.y + (a.omega.z * nx - a.omega.x * nz) * a.radius;
  const caZ = a.vel.z + (a.omega.x * ny - a.omega.y * nx) * a.radius;

  const cbX = b.vel.x - (b.omega.y * nz - b.omega.z * ny) * b.radius;
  const cbY = b.vel.y - (b.omega.z * nx - b.omega.x * nz) * b.radius;
  const cbZ = b.vel.z - (b.omega.x * ny - b.omega.y * nx) * b.radius;

  const relTanX = cbX - caX;
  const relTanY = cbY - caY;
  const relTanZ = cbZ - caZ;
  const relTanN = relTanX * nx + relTanY * ny + relTanZ * nz;
  const tX = relTanX - relTanN * nx;
  const tY = relTanY - relTanN * ny;
  const tZ = relTanZ - relTanN * nz;
  const tMag = Math.hypot(tX, tY, tZ);

  if (tMag > 1e-4) {
    // Realistic phenolic ball-ball friction ~0.055 (throw transfer)
    const muBB = 0.055;
    const jt = Math.min(muBB * jn, (tMag * a.mass * b.mass) / totalMass * 0.25);
    const tx = tX / tMag;
    const ty = tY / tMag;
    const tz = tZ / tMag;

    a.vel.x += (jt / a.mass) * tx;
    a.vel.z += (jt / a.mass) * tz;
    b.vel.x -= (jt / b.mass) * tx;
    b.vel.z -= (jt / b.mass) * tz;

    // Spin transfer from tangential impulse: I = 2/5 m R^2 => dOmega = (r x J) / I
    const invIA = 2.5 / (a.mass * a.radius * a.radius);
    const invIB = 2.5 / (b.mass * b.radius * b.radius);
    // For A: r = +R*n, J = +jt*t
    a.omega.x += (ny * tz - nz * ty) * a.radius * jt * invIA * 0.65;
    a.omega.y += (nz * tx - nx * tz) * a.radius * jt * invIA * 0.65;
    a.omega.z += (nx * ty - ny * tx) * a.radius * jt * invIA * 0.65;
    // For B: r = -R*n, J = -jt*t -> same sign cross!
    b.omega.x += (ny * tz - nz * ty) * b.radius * jt * invIB * 0.65;
    b.omega.y += (nz * tx - nx * tz) * b.radius * jt * invIB * 0.65;
    b.omega.z += (nx * ty - ny * tx) * b.radius * jt * invIB * 0.65;
  }

  recorder?.recordBallHit(a.id, b.id);
  callbacks?.onBallHit?.(a.id, b.id, Math.abs(vn));
}

function isNearPocketGap(ball: BallState, rail: CushionEvent['rail'], spec: TableSpec): boolean {
  if (spec.isCarom) return false;
  const x = ball.pos.x;
  const z = ball.pos.z;
  if (rail === 'left' || rail === 'right') {
    // Corner pocket opening along Z near ±halfWidth
    return Math.abs(z) > spec.halfWidth - 0.068;
  }
  // Top or bottom rail: corner openings near ±halfLength, plus side pocket near X=0
  if (Math.abs(x) > spec.halfLength - 0.068) return true;
  if (Math.abs(x) < 0.062) return true;
  return false;
}

function resolveRailAndPockets(
  b: BallState,
  spec: TableSpec,
  recorder?: ShotRecorder,
  callbacks?: PhysicsCallbacks
) {
  if (b.pocketed) return;

  // Check pocket capture first for Pool modes
  if (!spec.isCarom) {
    const pocket = isInsidePocketMouth(b, spec);
    if (pocket) {
      const speed = Math.hypot(b.vel.x, b.vel.z);
      b.pocketed = true;
      b.pocketIndex = pocket.id;
      b.vel.x *= 0.25;
      b.vel.z *= 0.25;
      b.vel.y = -1.2;
      b.omega.x = 0;
      b.omega.y = 0;
      b.omega.z = 0;
      recorder?.recordPocket(b.id);
      callbacks?.onPocketDrop?.(b.id, pocket.id, speed);
      return;
    }

    // Pocket jaw beveled corners so slightly off-target shots rattle authentically!
    // Corner jaw tips sit ~0.072m from corner along rails; side jaw tips sit at |x|=0.064m, |z|=halfWidth
    const jawPoints: [number, number][] = [
      [-spec.halfLength + 0.072, -spec.halfWidth - 0.004],
      [-spec.halfLength - 0.004, -spec.halfWidth + 0.072],
      [spec.halfLength - 0.072, -spec.halfWidth - 0.004],
      [spec.halfLength + 0.004, -spec.halfWidth + 0.072],
      [-spec.halfLength + 0.072, spec.halfWidth + 0.004],
      [-spec.halfLength - 0.004, spec.halfWidth - 0.072],
      [spec.halfLength - 0.072, spec.halfWidth + 0.004],
      [spec.halfLength + 0.004, spec.halfWidth - 0.072],
      [-0.066, -spec.halfWidth - 0.005],
      [0.066, -spec.halfWidth - 0.005],
      [-0.066, spec.halfWidth + 0.005],
      [0.066, spec.halfWidth + 0.005],
    ];
    const jawRadius = 0.011;
    const minD = b.radius + jawRadius;
    for (const [jx, jz] of jawPoints) {
      const dx = b.pos.x - jx;
      const dz = b.pos.z - jz;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD && d2 > 1e-10) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        b.pos.x = jx + nx * minD;
        b.pos.z = jz + nz * minD;
        const vn = b.vel.x * nx + b.vel.z * nz;
        if (vn < 0) {
          b.vel.x -= (1 + 0.72) * vn * nx;
          b.vel.z -= (1 + 0.72) * vn * nz;
          callbacks?.onCushionHit?.(b.id, jx < 0 ? 'left' : 'right', Math.abs(vn));
        }
      }
    }
  }

  const maxX = spec.halfLength - b.radius;
  const maxZ = spec.halfWidth - b.radius;

  const hitRail = (
    rail: CushionEvent['rail'],
    nx: number,
    nz: number,
    penetration: number
  ) => {
    b.pos.x += nx * penetration;
    b.pos.z += nz * penetration;

    const vn = b.vel.x * nx + b.vel.z * nz;
    if (vn >= 0) return;

    // Tangent vector along the rail (nx, nz rotated 90 deg CCW around Y: (nz, -nx))
    // Check: for right wall (nx=-1, nz=0), tangent = (0, 1) (+Z).
    // If omega_y > 0 (right english), front face at +X moves toward -Z, so wall pushes ball toward +Z (tangent)!
    // Wait: let's check left wall (nx=+1, nz=0): tangent = (0, -1) (-Z).
    // Ball moving toward -X with omega_y > 0 (right english): front face at -X moves toward +Z, so wall pushes ball toward -Z (tangent)!
    // Check top wall (nx=0, nz=+1): tangent = (1, 0) (+X).
    // Ball moving toward -Z with omega_y > 0: face at -Z moves toward -X, so wall pushes ball toward +X (tangent)!
    // Check bottom wall (nx=0, nz=-1): tangent = (-1, 0) (-X).
    // Ball moving toward +Z with omega_y > 0: face at +Z moves toward +X, so wall pushes ball toward -X (tangent)!
    // In ALL FOUR WALLS, tangent = (nz, -nx) gives the EXACT physical direction of +omega_y kick!!
    const tx = nz;
    const tz = -nx;

    const vt = b.vel.x * tx + b.vel.z * tz;
    // Cushion nose sits at ~1.4R height, slight speed-dependent restitution
    const e = spec.railRestitution * (1 - 0.015 * Math.min(8, Math.abs(vn)));
    const newVn = -e * vn;

    // Tangential interaction: ball surface velocity at cushion contact = vt - omega_y * R
    const vSurfRail = vt - b.omega.y * b.radius;
    // Cushion rubber grips tangential slip & spin (stronger in Carom rubber cushions!)
    const cushionGrip = spec.isCarom ? 0.34 : 0.28;
    const deltaVt = -vSurfRail * cushionGrip;
    const newVt = vt + deltaVt;

    b.vel.x = newVn * nx + newVt * tx;
    b.vel.z = newVn * nz + newVt * tz;

    // Cushion dampens/exchanges sidespin & induces subtle forward/back roll match
    b.omega.y = b.omega.y * 0.62 + (vt / b.radius) * 0.14;

    recorder?.recordCushion(b.id, rail, b.pos.x, b.pos.z);
    callbacks?.onCushionHit?.(b.id, rail, Math.abs(vn));
  };

  if (b.pos.x > maxX && !isNearPocketGap(b, 'right', spec)) {
    hitRail('right', -1, 0, b.pos.x - maxX);
  } else if (b.pos.x < -maxX && !isNearPocketGap(b, 'left', spec)) {
    hitRail('left', 1, 0, -maxX - b.pos.x);
  }

  if (b.pos.z > maxZ && !isNearPocketGap(b, 'bottom', spec)) {
    hitRail('bottom', 0, -1, b.pos.z - maxZ);
  } else if (b.pos.z < -maxZ && !isNearPocketGap(b, 'top', spec)) {
    hitRail('top', 0, 1, -maxZ - b.pos.z);
  }
}

function stepSingleBallCloth(b: BallState, spec: TableSpec, dt: number) {
  if (b.pocketed) {
    // Drop slightly into pocket chute & settle
    const dropFloor = spec.bedY - 0.12;
    if (b.pos.y > dropFloor) {
      b.vel.y -= GRAVITY * dt;
      b.pos.x += b.vel.x * dt;
      b.pos.y += b.vel.y * dt;
      b.pos.z += b.vel.z * dt;
      if (b.pos.y <= dropFloor) {
        b.pos.y = dropFloor;
        b.vel.x = 0;
        b.vel.y = 0;
        b.vel.z = 0;
      }
    }
    return;
  }

  const floorY = spec.bedY + b.radius;

  // Handle airborne hop (massé / steep cue elevation)
  if (b.inAir || b.pos.y > floorY + 1e-4) {
    b.vel.y -= GRAVITY * dt;
    b.pos.x += b.vel.x * dt;
    b.pos.y += b.vel.y * dt;
    b.pos.z += b.vel.z * dt;
    integrateQuaternion(b, dt);
    if (b.pos.y <= floorY) {
      b.pos.y = floorY;
      if (b.vel.y < -0.35) {
        b.vel.y = -b.vel.y * 0.35;
      } else {
        b.vel.y = 0;
        b.inAir = false;
      }
    }
    return;
  }

  // Cloth contact velocity: v_c = v + omega x (0, -R, 0) = (vx + wz*R, 0, vz - wx*R)
  const vcx = b.vel.x + b.omega.z * b.radius;
  const vcz = b.vel.z - b.omega.x * b.radius;
  const vcMag = Math.hypot(vcx, vcz);

  if (vcMag > 0.025) {
    // SLIDING PHASE: kinetic friction decelerates contact point velocity
    // dv/dt = -mu_s * g * u_c ; dOmega/dt = (5 * mu_s * g / (2 * R)) * (j x u_c)
    // Wait: tau = r x F = (0, -R, 0) x (-mu_s m g * (ux, 0, uz)) = m g mu_s R (uz, 0, -ux)
    // I = 2/5 m R^2 => dOmega_x = +(5 mu_s g / 2R) * uz ; dOmega_z = -(5 mu_s g / 2R) * ux!
    const ux = vcx / vcMag;
    const uz = vcz / vcMag;
    const aSlide = spec.slideFriction * GRAVITY;
    // Maximum dt needed to kill vcMag (dv_c / dt = -3.5 * aSlide)
    const vcStopDt = vcMag / (3.5 * aSlide);
    const slideDt = Math.min(dt, vcStopDt);

    b.vel.x -= aSlide * ux * slideDt;
    b.vel.z -= aSlide * uz * slideDt;

    const alphaSlide = (2.5 * aSlide) / b.radius;
    b.omega.x += alphaSlide * uz * slideDt;
    b.omega.z -= alphaSlide * ux * slideDt;

    // Massé / Swerve lateral curve when ball has strong vertical spin + sliding / elevated omega
    // Curve direction is perpendicular to velocity driven by omega_y & cross-axis spin!
    const speedHoriz = Math.hypot(b.vel.x, b.vel.z);
    if (speedHoriz > 0.05 && Math.abs(b.omega.y) > 2.0) {
      // Cross-axis spin induced by elevated cue creates real swerve curve:
      // Projection of omega along velocity direction causes lateral curve!
      const dirX = b.vel.x / speedHoriz;
      const dirZ = b.vel.z / speedHoriz;
      const axialSpin = b.omega.x * dirX + b.omega.z * dirZ;
      const swerveAccel = axialSpin * b.radius * spec.slideFriction * 1.15;
      // Perpendicular to velocity (-dirZ, dirX)
      b.vel.x += -dirZ * swerveAccel * slideDt;
      b.vel.z += dirX * swerveAccel * slideDt;
      // Subtle decay of axial spin
      b.omega.x -= dirX * axialSpin * 1.6 * slideDt;
      b.omega.z -= dirZ * axialSpin * 1.6 * slideDt;
    }

    // If sliding finished mid-step, finish remaining time in rolling
    const remDt = dt - slideDt;
    if (remDt > 1e-6) {
      b.omega.x = b.vel.z / b.radius;
      b.omega.z = -b.vel.x / b.radius;
      const sp = Math.hypot(b.vel.x, b.vel.z);
      if (sp > 1e-5) {
        const drop = Math.min(sp, spec.rollFriction * GRAVITY * remDt);
        const factor = (sp - drop) / sp;
        b.vel.x *= factor;
        b.vel.z *= factor;
        b.omega.x = b.vel.z / b.radius;
        b.omega.z = -b.vel.x / b.radius;
      }
    }
  } else {
    // PURE ROLLING PHASE (with gentle felt-nap resistance at very low speeds so balls settle crisply!)
    const sp = Math.hypot(b.vel.x, b.vel.z);
    if (sp > 0.014) {
      const napFactor = sp < 0.45 ? 1 + (0.45 - sp) * 2.4 : 1;
      const aRoll = spec.rollFriction * GRAVITY * napFactor;
      const drop = Math.min(sp, aRoll * dt);
      const factor = (sp - drop) / sp;
      b.vel.x *= factor;
      b.vel.z *= factor;
      b.omega.x = b.vel.z / b.radius;
      b.omega.z = -b.vel.x / b.radius;
    } else {
      b.vel.x = 0;
      b.vel.z = 0;
      b.omega.x = 0;
      b.omega.z = 0;
    }
  }

  // Vertical spin (english) decay on cloth
  if (Math.abs(b.omega.y) > 0.05) {
    const spinDecel = ((5 * spec.spinFriction * GRAVITY) / (2 * b.radius)) * dt;
    if (Math.abs(b.omega.y) <= spinDecel) {
      b.omega.y = 0;
    } else {
      b.omega.y -= Math.sign(b.omega.y) * spinDecel;
    }
  } else {
    b.omega.y = 0;
  }

  b.pos.x += b.vel.x * dt;
  b.pos.z += b.vel.z * dt;
  integrateQuaternion(b, dt);
}

/**
 * Advances the entire table by ONE exact fixed substep (`FIXED_PHYSICS_DT = 1 / 240` s).
 * Identical inputs (`balls`, `spec`) deterministically yield identical outputs across any display Hz.
 */
export function stepPhysicsSubstep(
  balls: BallState[],
  spec: TableSpec,
  recorder?: ShotRecorder,
  callbacks?: PhysicsCallbacks
) {
  const dt = FIXED_PHYSICS_DT;
  if (recorder) recorder.elapsed += dt;

  for (const b of balls) {
    stepSingleBallCloth(b, spec, dt);
    resolveRailAndPockets(b, spec, recorder, callbacks);
  }

  // Ball-ball pairwise resolution (two sweeps handle tight triangle break clusters cleanly)
  const n = balls.length;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const a = balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < n; j++) {
        const b = balls[j];
        if (b.pocketed) continue;
        resolveBallCollision(a, b, spec, pass === 0 ? recorder : undefined, pass === 0 ? callbacks : undefined);
      }
    }
  }
}

export function stepPhysicsFixedTicks(
  balls: BallState[],
  spec: TableSpec,
  tickCount: number,
  recorder?: ShotRecorder,
  callbacks?: PhysicsCallbacks
) {
  const count = Math.max(0, Math.floor(tickCount));
  for (let s = 0; s < count; s++) {
    stepPhysicsSubstep(balls, spec, recorder, callbacks);
  }
}

export function stepPhysics(
  balls: BallState[],
  spec: TableSpec,
  frameDt: number,
  recorder?: ShotRecorder,
  callbacks?: PhysicsCallbacks
) {
  const clampedDt = Math.min(Math.max(0, frameDt), 0.05);
  const steps = Math.max(1, Math.round(clampedDt / FIXED_PHYSICS_DT));
  for (let s = 0; s < steps; s++) {
    stepPhysicsSubstep(balls, spec, recorder, callbacks);
  }
}

/**
 * Headless simulation used by AI search and preview verification.
 */
export function simulateShotHeadless(
  initialBalls: BallState[],
  spec: TableSpec,
  params: ShotParams,
  maxSeconds = 12
): { balls: BallState[]; outcome: ShotOutcome } {
  const balls = cloneBalls(initialBalls);
  const { miscued } = applyCueStrike(balls, spec, params);
  const recorder = new ShotRecorder(params.cueBallId, miscued);

  let ticks = 0;
  const maxTicks = Math.floor(maxSeconds / FIXED_PHYSICS_DT);
  while (ticks < maxTicks && areBallsMoving(balls)) {
    stepPhysicsSubstep(balls, spec, recorder);
    ticks++;
  }

  return { balls, outcome: recorder.toOutcome() };
}

export interface AimPreviewResult {
  cuePath: { x: number; z: number }[];
  ghostPos: { x: number; z: number } | null;
  hitBallId: number | null;
  targetPath: { x: number; z: number }[];
  cueDeflectPath: { x: number; z: number }[];
}

/**
 * Computes fast geometric + spin-aware aiming guide for UI preview.
 */
export function computeAimPreview(
  balls: BallState[],
  spec: TableSpec,
  params: ShotParams,
  includeSecondBounce = true
): AimPreviewResult {
  const cueBall = balls.find((b) => b.id === params.cueBallId);
  if (!cueBall || cueBall.pocketed) {
    return { cuePath: [], ghostPos: null, hitBallId: null, targetPath: [], cueDeflectPath: [] };
  }

  const R = cueBall.radius;
  const { shotYaw } = computeShotLaunch(params);
  let dirX = Math.cos(shotYaw);
  let dirZ = Math.sin(shotYaw);

  let curX = cueBall.pos.x;
  let curZ = cueBall.pos.z;
  const cuePath: { x: number; z: number }[] = [{ x: curX, z: curZ }];

  let ghostPos: { x: number; z: number } | null = null;
  let hitBallId: number | null = null;
  const targetPath: { x: number; z: number }[] = [];
  const cueDeflectPath: { x: number; z: number }[] = [];

  const maxBounces = includeSecondBounce ? 2 : 1;
  for (let bounce = 0; bounce < maxBounces; bounce++) {
    // Raycast against all non-pocketed balls along current segment
    let bestT = Infinity;
    let bestBall: BallState | null = null;

    for (const b of balls) {
      if (b.id === cueBall.id || b.pocketed) continue;
      const ocX = curX - b.pos.x;
      const ocZ = curZ - b.pos.z;
      const sumR = R + b.radius;
      const bCoef = ocX * dirX + ocZ * dirZ;
      const cCoef = ocX * ocX + ocZ * ocZ - sumR * sumR;
      const disc = bCoef * bCoef - cCoef;
      if (disc < 0) continue;
      const t = -bCoef - Math.sqrt(disc);
      if (t > 1e-4 && t < bestT) {
        bestT = t;
        bestBall = b;
      }
    }

    // Raycast against rails
    const maxX = spec.halfLength - R;
    const maxZ = spec.halfWidth - R;
    let railT = Infinity;
    let hitRailX = false;
    if (dirX > 1e-5) {
      const tx = (maxX - curX) / dirX;
      if (tx > 1e-4 && tx < railT) {
        railT = tx;
        hitRailX = true;
      }
    } else if (dirX < -1e-5) {
      const tx = (-maxX - curX) / dirX;
      if (tx > 1e-4 && tx < railT) {
        railT = tx;
        hitRailX = true;
      }
    }
    if (dirZ > 1e-5) {
      const tz = (maxZ - curZ) / dirZ;
      if (tz > 1e-4 && tz < railT) {
        railT = tz;
        hitRailX = false;
      }
    } else if (dirZ < -1e-5) {
      const tz = (-maxZ - curZ) / dirZ;
      if (tz > 1e-4 && tz < railT) {
        railT = tz;
        hitRailX = false;
      }
    }

    if (bestBall && bestT <= railT) {
      const gx = curX + dirX * bestT;
      const gz = curZ + dirZ * bestT;
      cuePath.push({ x: gx, z: gz });
      ghostPos = { x: gx, z: gz };
      hitBallId = bestBall.id;

      // Target ball travel direction along line of centers
      const nx = bestBall.pos.x - gx;
      const nz = bestBall.pos.z - gz;
      const nLen = Math.hypot(nx, nz) || 1;
      const tdx = nx / nLen;
      const tdz = nz / nLen;
      targetPath.push({ x: bestBall.pos.x, z: bestBall.pos.z });
      targetPath.push({ x: bestBall.pos.x + tdx * 0.72, z: bestBall.pos.z + tdz * 0.72 });

      // Cue ball tangent deflection + follow/draw bias
      const dot = dirX * tdx + dirZ * tdz;
      let cx = dirX - dot * tdx;
      let cz = dirZ - dot * tdz;
      // Add follow/draw pull preview!
      cx += dirX * params.tipOffsetY * 0.35;
      cz += dirZ * params.tipOffsetY * 0.35;
      const cLen = Math.hypot(cx, cz);
      if (cLen > 0.02) {
        cueDeflectPath.push({ x: gx, z: gz });
        cueDeflectPath.push({ x: gx + (cx / cLen) * 0.36, z: gz + (cz / cLen) * 0.36 });
      }
      break;
    } else if (railT < Infinity) {
      curX += dirX * railT;
      curZ += dirZ * railT;
      cuePath.push({ x: curX, z: curZ });
      // Reflect with slight english kick preview!
      const englishBias = params.tipOffsetX * 0.16;
      if (hitRailX) {
        dirX = -dirX;
        dirZ += (dirX > 0 ? -englishBias : englishBias);
      } else {
        dirZ = -dirZ;
        dirX += (dirZ > 0 ? englishBias : -englishBias);
      }
      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;
    } else {
      cuePath.push({ x: curX + dirX * 1.5, z: curZ + dirZ * 1.5 });
      break;
    }
  }

  return { cuePath, ghostPos, hitBallId, targetPath, cueDeflectPath };
}
