import {
  simulateShotHeadless,
} from '../physics/BilliardsPhysics';
import {
  findSafeBallSpot,
  getActiveCueBallId,
  getLegalTargetBallIds,
} from '../rules/GameRules';
import type {
  AIDifficulty,
  BallState,
  MatchState,
  ShotParams,
  TableSpec,
} from '../types/game';

function jitterForDifficulty(diff: AIDifficulty): { angleRad: number; powerJitter: number } {
  if (diff === 'easy') return { angleRad: 0.042, powerJitter: 0.14 };
  if (diff === 'medium') return { angleRad: 0.016, powerJitter: 0.07 };
  return { angleRad: 0.004, powerJitter: 0.025 };
}

function segmentClear(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  balls: BallState[],
  ignoreIds: number[],
  clearanceRadius: number
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return true;

  for (const b of balls) {
    if (b.pocketed || ignoreIds.includes(b.id)) continue;
    const t = Math.max(0, Math.min(1, ((b.pos.x - x1) * dx + (b.pos.z - z1) * dz) / lenSq));
    const px = x1 + t * dx;
    const pz = z1 + t * dz;
    if (Math.hypot(b.pos.x - px, b.pos.z - pz) < b.radius + clearanceRadius * 0.94) {
      return false;
    }
  }
  return true;
}

export function chooseAIBallPlacement(
  state: MatchState,
  balls: BallState[],
  spec: TableSpec
): { x: number; z: number } {
  const cueId = getActiveCueBallId(state);
  const targets = getLegalTargetBallIds(state, balls, state.activePlayerIndex);
  const preferred = targets.length > 0 ? balls.find((b) => b.id === targets[0]) : null;
  const px = preferred
    ? Math.max(-spec.halfLength * 0.7, Math.min(state.ballInHandBehindHeadString ? spec.headStringX : spec.halfLength * 0.7, preferred.pos.x - 0.35))
    : spec.headStringX;
  const pz = preferred ? preferred.pos.z * 0.5 : 0;
  return findSafeBallSpot(px, pz, cueId, balls, spec, state.ballInHandBehindHeadString);
}

export function computeAIShot(
  state: MatchState,
  balls: BallState[],
  spec: TableSpec
): ShotParams {
  const cueId = getActiveCueBallId(state);
  const cueBall = balls.find((b) => b.id === cueId) ?? balls[0];
  const diff = state.aiDifficulty;
  const { angleRad, powerJitter } = jitterForDifficulty(diff);

  const makeFinal = (base: ShotParams): ShotParams => ({
    ...base,
    aimAngle: base.aimAngle + (Math.random() * 2 - 1) * angleRad,
    power: Math.max(0.14, Math.min(0.98, base.power + (Math.random() * 2 - 1) * powerJitter)),
    chalked: true,
    autoChalk: true,
  });

  // Break shot in Pool
  if (state.isBreakShot && !spec.isCarom) {
    return makeFinal({
      cueBallId: cueId,
      aimAngle: (Math.random() - 0.5) * 0.04,
      elevationDeg: 5,
      tipOffsetX: 0,
      tipOffsetY: 0.15,
      power: diff === 'easy' ? 0.72 : 0.94,
      chalked: true,
      autoChalk: true,
    });
  }

  // CAROM 3-CUSHION & LIBRE AI
  if (state.gameMode === 'carom3c' || state.gameMode === 'libre') {
    const others = balls.filter((b) => b.id !== cueId && !b.pocketed);
    let bestParams: ShotParams | null = null;
    let bestScore = -1e9;

    // 1. Direct cut angles toward each object ball with multiple english/powers
    const candidateAngles: { angle: number; power: number; tx: number; ty: number }[] = [];
    for (const target of others) {
      const baseAngle = Math.atan2(target.pos.z - cueBall.pos.z, target.pos.x - cueBall.pos.x);
      const dist = Math.hypot(target.pos.x - cueBall.pos.x, target.pos.z - cueBall.pos.z);
      const maxCut = Math.atan2(target.radius * 1.9, Math.max(0.1, dist));
      const offsets = [-0.85, -0.55, -0.3, 0, 0.3, 0.55, 0.85];
      for (const f of offsets) {
        const ang = baseAngle + f * maxCut;
        for (const tx of state.gameMode === 'carom3c' ? [-0.65, 0, 0.65] : [0, 0.35, -0.35]) {
          candidateAngles.push({
            angle: ang,
            power: state.gameMode === 'carom3c' ? 0.68 : 0.44,
            tx,
            ty: state.gameMode === 'carom3c' ? 0.25 : -0.1,
          });
        }
      }
    }

    // 2. For 3-cushion, also sample rail-first angles
    if (state.gameMode === 'carom3c') {
      const steps = diff === 'pro' ? 36 : 24;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        for (const tx of [-0.6, 0.6]) {
          candidateAngles.push({ angle: ang, power: 0.72, tx, ty: 0.2 });
        }
      }
    }

    const limit = diff === 'easy' ? 28 : diff === 'medium' ? 55 : candidateAngles.length;
    for (let i = 0; i < Math.min(limit, candidateAngles.length); i++) {
      const cand = candidateAngles[i];
      const trial: ShotParams = {
        cueBallId: cueId,
        aimAngle: cand.angle,
        elevationDeg: 5,
        tipOffsetX: cand.tx,
        tipOffsetY: cand.ty,
        power: cand.power,
        chalked: true,
        autoChalk: true,
      };
      const { outcome } = simulateShotHeadless(balls, spec, trial, 7);
      let score = 0;
      if (state.gameMode === 'carom3c') {
        const valid3c = outcome.hitOrder.length >= 2 && outcome.cushionsBeforeSecondBall >= 3;
        if (valid3c) score += 1000 - outcome.cushionsBeforeSecondBall * 10;
        else if (outcome.hitOrder.length >= 2) score += 120 + outcome.cushionsBeforeSecondBall * 40;
        else if (outcome.hitOrder.length === 1) score += 30 + outcome.totalCueCushions * 12;
      } else {
        if (outcome.hitOrder.length >= 2) score += 1000;
        else if (outcome.hitOrder.length === 1) score += 120;
      }
      if (score > bestScore) {
        bestScore = score;
        bestParams = trial;
        if (score >= 950) break;
      }
    }

    if (bestParams) return makeFinal(bestParams);
    const fallbackTarget = others[0];
    return makeFinal({
      cueBallId: cueId,
      aimAngle: fallbackTarget
        ? Math.atan2(fallbackTarget.pos.z - cueBall.pos.z, fallbackTarget.pos.x - cueBall.pos.x)
        : 0,
      elevationDeg: 5,
      tipOffsetX: 0,
      tipOffsetY: 0,
      power: 0.55,
      chalked: true,
      autoChalk: true,
    });
  }

  // POOL 8-BALL & 9-BALL AI
  const targetIds = getLegalTargetBallIds(state, balls, state.activePlayerIndex);
  const candidates: { params: ShotParams; score: number }[] = [];

  for (const tid of targetIds) {
    const tBall = balls.find((b) => b.id === tid);
    if (!tBall || tBall.pocketed) continue;

    for (const pocket of spec.pockets) {
      const toPocketX = pocket.x - tBall.pos.x;
      const toPocketZ = pocket.z - tBall.pos.z;
      const dTP = Math.hypot(toPocketX, toPocketZ);
      if (dTP < 0.05) continue;
      const dirTPx = toPocketX / dTP;
      const dirTPz = toPocketZ / dTP;

      // Ghost ball spot behind target ball
      const distSum = cueBall.radius + tBall.radius;
      const gx = tBall.pos.x - dirTPx * distSum;
      const gz = tBall.pos.z - dirTPz * distSum;

      const toGhostX = gx - cueBall.pos.x;
      const toGhostZ = gz - cueBall.pos.z;
      const dCG = Math.hypot(toGhostX, toGhostZ);
      if (dCG < 0.03) continue;
      const dirCGx = toGhostX / dCG;
      const dirCGz = toGhostZ / dCG;

      // Cut alignment dot product (> 0.18 means realistic cut angle < ~80 deg)
      const alignment = dirCGx * dirTPx + dirCGz * dirTPz;
      if (alignment < 0.18) continue;

      const clearCue = segmentClear(
        cueBall.pos.x,
        cueBall.pos.z,
        gx,
        gz,
        balls,
        [cueId, tid],
        cueBall.radius
      );
      const clearTarget = segmentClear(
        tBall.pos.x,
        tBall.pos.z,
        pocket.x,
        pocket.z,
        balls,
        [cueId, tid],
        tBall.radius
      );

      if (!clearCue || !clearTarget) continue;

      const aimAngle = Math.atan2(dirCGz, dirCGx);
      const power = Math.max(0.28, Math.min(0.78, 0.25 + (dCG + dTP) * 0.19 + (1 - alignment) * 0.2));
      const geometricScore = alignment * 100 - (dCG + dTP) * 18;
      candidates.push({
        params: {
          cueBallId: cueId,
          aimAngle,
          elevationDeg: 4,
          tipOffsetX: 0,
          tipOffsetY: alignment > 0.85 ? -0.15 : 0.15,
          power,
          chalked: true,
          autoChalk: true,
        },
        score: geometricScore,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Verify top candidates via real physics so AI avoids scratching!
  for (let i = 0; i < Math.min(10, candidates.length); i++) {
    const c = candidates[i];
    const { outcome } = simulateShotHeadless(balls, spec, c.params, 8);
    if (!outcome.cueScratched && outcome.pottedBallIds.length > 0 && !outcome.pottedBallIds.includes(8)) {
      return makeFinal(c.params);
    }
    if (!outcome.cueScratched && outcome.pottedBallIds.includes(8) && targetIds.length === 1 && targetIds[0] === 8) {
      return makeFinal(c.params);
    }
  }

  if (candidates.length > 0) {
    return makeFinal(candidates[0].params);
  }

  // Fallback: hit any unobstructed legal ball directly (or bank off cushion)
  for (const tid of targetIds) {
    const tBall = balls.find((b) => b.id === tid);
    if (!tBall) continue;
    if (segmentClear(cueBall.pos.x, cueBall.pos.z, tBall.pos.x, tBall.pos.z, balls, [cueId, tid], cueBall.radius)) {
      return makeFinal({
        cueBallId: cueId,
        aimAngle: Math.atan2(tBall.pos.z - cueBall.pos.z, tBall.pos.x - cueBall.pos.x),
        elevationDeg: 4,
        tipOffsetX: 0,
        tipOffsetY: 0,
        power: 0.45,
        chalked: true,
        autoChalk: true,
      });
    }
  }

  // Cushion kick fallback
  const fallback = balls.find((b) => targetIds.includes(b.id) && !b.pocketed);
  return makeFinal({
    cueBallId: cueId,
    aimAngle: fallback
      ? Math.atan2(-spec.halfWidth - cueBall.pos.z, (fallback.pos.x + cueBall.pos.x) * 0.5 - cueBall.pos.x)
      : 0,
    elevationDeg: 4,
    tipOffsetX: 0,
    tipOffsetY: 0,
    power: 0.55,
    chalked: true,
    autoChalk: true,
  });
}
