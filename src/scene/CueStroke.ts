import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { getTableOuterBounds } from '../physics/TableCollision';
import { railTopY } from '../physics/TableDimensions';
import type { BallState, CueId, MatchState, ShotParams, TableSpec } from '../types/game';

export function captureStroke(ball: Pick<BallState, 'pos' | 'radius'>, params: ShotParams) {
  return { anchor: { pos: { ...ball.pos }, radius: ball.radius }, params: { ...params } };
}

// An avatar snapshot can lag behind take_shot. Only a live aiming turn
// can attach a cue to the current ball. The stroke uses its own anchor.
export function canShowOnlineAim(match: MatchState, seat: number, striking: boolean) {
  return !striking && !match.gameOver && seat === match.activePlayerIndex &&
    (match.phase === 'aiming' || match.phase === 'ballPlacement');
}

const gap = 0.022;
const drawTime = 0.28;
const drawLength = 0.21;
const followLength = 0.105;

export function cueTravel(pullback: number, thrust: number) {
  return gap + drawLength * pullback - (gap + followLength) * thrust;
}

export function strokeImpactTime(power: number) {
  return drawTime + (0.16 - 0.05 * power);
}

// The forward stroke accelerates through contact. Match its final velocity
// with a decelerating follow-through, then hold briefly before recovering.
export function sampleStroke(time: number, power: number) {
  const impact = strokeImpactTime(power);
  const forward = impact - drawTime;
  const amplitude = 0.28 + 0.72 * power;
  const distance = gap + drawLength * amplitude;
  const follow = followLength * amplitude;
  const brake = 2 * follow * forward / (1.5 * distance);
  const elapsed = time - impact;
  const hit = elapsed >= 0;
  const done = elapsed >= 0.38;
  let pullback = 0;
  let thrust = 0;
  if (time < drawTime) {
    pullback = amplitude * MathUtils.smoothstep(time, 0, drawTime - 0.035);
  } else if (!hit) {
    const u = (time - drawTime) / forward;
    const progress = u * u * (1.5 - 0.5 * u);
    pullback = amplitude * (1 - progress);
    thrust = progress * gap / (gap + followLength);
  } else {
    const u = Math.min(1, elapsed / brake);
    thrust = (gap + follow * u * (2 - u)) / (gap + followLength);
    thrust *= 1 - MathUtils.smoothstep(elapsed, 0.21, 0.38);
  }
  return { pullback, thrust, hit, done };
}

export function poseTable(spec: TableSpec, x=0, z=0, scale=1, alongZ=false) {
  const bounds = getTableOuterBounds(spec);
  return {
    x,z, bed:spec.bedY, rail:railTopY(spec.isCarom),
    rx:scale*(alongZ ? bounds.outerHalfZ : bounds.outerHalfX),
    rz:scale*(alongZ ? bounds.outerHalfX : bounds.outerHalfZ),
    clothX:scale*(alongZ ? spec.halfWidth : spec.halfLength),
    clothZ:scale*(alongZ ? spec.halfLength : spec.halfWidth),
  };
}

export interface WorldCueLine {
  table?: ReturnType<typeof poseTable>;
  ballCenter: Vector3;
  contact: Vector3;
  tipWorld: Vector3;
  buttDirWorld: Vector3;
}

export function cueLine(
  ball: Pick<BallState, 'pos' | 'radius'>,
  shot: Pick<ShotParams, 'aimAngle' | 'elevationDeg' | 'tipOffsetX' | 'tipOffsetY'>,
  travel: number
): WorldCueLine {
  const dx = Math.cos(shot.aimAngle);
  const dz = Math.sin(shot.aimAngle);
  const tilt = MathUtils.degToRad(shot.elevationDeg);
  const buttDirWorld = new Vector3(-dx * Math.cos(tilt), Math.sin(tilt), -dz * Math.cos(tilt));
  const lateral = MathUtils.clamp(shot.tipOffsetX, -0.85, 0.85) * ball.radius * 0.72;
  const vertical = MathUtils.clamp(shot.tipOffsetY, -0.85, 0.85) * ball.radius * 0.72;
  const depth = Math.sqrt(ball.radius ** 2 - lateral ** 2 - vertical ** 2);
  const contact = new Vector3(
    ball.pos.x - dx * depth - dz * lateral,
    ball.pos.y + vertical,
    ball.pos.z - dz * depth + dx * lateral
  );
  return {
    ballCenter: new Vector3().copy(ball.pos),
    contact,
    buttDirWorld,
    tipWorld: contact.clone().addScaledVector(buttDirWorld, travel),
  };
}

// Yaw and pitch independently so the blade stays flat and the fishing
// reel stays above the cloth, including when aiming back along -Z.
const aimEuler = new Euler(0, 0, 0, 'YXZ');
export function orientCue(target: Quaternion, axis: Vector3, cue: CueId) {
  const pitch = -Math.atan2(axis.y, Math.hypot(axis.x, axis.z));
  const roll = cue === 'angler' ? .43 : 0;
  target.setFromEuler(aimEuler.set(pitch, Math.atan2(axis.x, axis.z), roll, 'YXZ'));
}
