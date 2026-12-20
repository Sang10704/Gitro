import {
  CHAMPIONS,
  type BallState,
  type GameMode,
  type MatchConfig,
  type MatchState,
  type ShotOutcome,
  type TableSpec,
} from '../types/game';

export function getActiveCueBallId(state: MatchState): number {
  if (state.gameMode === 'carom3c' || state.gameMode === 'libre') {
    return state.turnNumber % 2 ? 0 : 101;
  }
  return 0;
}

export function createInitialMatchState(config: MatchConfig): MatchState {
  const p1Champ = CHAMPIONS[config.p1Champion];
  const p2Champ = CHAMPIONS[config.p2Champion];
  const isPractice = config.matchMode === 'practice';
  const p2Name =
    config.matchMode === 'ai'
      ? `${p2Champ.name} (AI)`
      : config.p2Name || p2Champ.name;

  const modeLabel =
    config.gameMode === 'pool8'
      ? 'Bida 6 Lỗ (8-Ball)'
      : config.gameMode === 'pool9'
      ? 'Bida 6 Lỗ (9-Ball)'
      : config.gameMode === 'carom3c'
      ? 'Bida 3 Băng (3-Cushion)'
      : 'Bida Phăng / Líp (Libre)';

  return {
    gameMode: config.gameMode,
    matchMode: config.matchMode,
    aiDifficulty: config.aiDifficulty,
    assistLevel: config.assistLevel,
    strokeStyle: config.strokeStyle,
    autoChalk: config.autoChalk,
    targetScore: config.targetScore,
    isRanked: Boolean(config.isRanked),
    teamSize: config.teamSize === 2 ? 2 : 1,
    players: config.matchMode === 'online' && config.seats?.length
      ? config.seats.map(({ name, champion, rankPoints, teamIndex, isAdmin }, index) => ({
          name,
          champion,
          index,
          isRemote: index !== 0,
          isAI: false,
          score: 0,
          highRun: 0,
          currentRun: 0,
          poolGroup: 'none',
          fouls: 0,
          pottedBalls: [],
          rankPoints,
          teamIndex: config.teamSize === 2 ? (teamIndex ?? ((index % 2) as 0 | 1)) : undefined,
          isAdmin: Boolean(isAdmin),
        }))
      : [
      {
        index: 0,
        name: config.p1Name || p1Champ.name,
        champion: config.p1Champion,
        isAI: false,
        isRemote: false,
        score: 0,
        highRun: 0,
        currentRun: 0,
        poolGroup: 'none',
        fouls: 0,
        pottedBalls: [],
        rankPoints: config.p1RankPoints,
        isAdmin: Boolean(config.p1IsAdmin),
      },
      {
        index: 1,
        name: isPractice ? `${p1Champ.name} (Tập luyện)` : p2Name,
        champion: config.p2Champion,
        isAI: config.matchMode === 'ai',
        isRemote: config.matchMode === 'online',
        score: 0,
        highRun: 0,
        currentRun: 0,
        poolGroup: 'none',
        fouls: 0,
        pottedBalls: [],
      },
    ],
    activePlayerIndex: 0,
    turnNumber: 1,
    shotCount: 0,
    isBreakShot: true,
    ballInHand: false,
    ballInHandBehindHeadString: false,
    gameOver: false,
    winnerIndex: null,
    winReason: '',
    statusBanner: `${modeLabel} — ${config.p1Name || p1Champ.name} khai cuộc!`,
    lastOutcome: null,
    liveCueCushions: 0,
    liveHitBalls: [],
    chalkRemaining: 10,
    balkline: { zoneId: null, consecutiveShotsInZone: 0 },
    phase: 'aiming',
  };
}

export function isValidBallPlacement(
  x: number,
  z: number,
  cueBallId: number,
  balls: BallState[],
  spec: TableSpec,
  behindHeadString: boolean
): boolean {
  const margin = spec.ballRadius + 0.004;
  if (x < -spec.halfLength + margin || x > spec.halfLength - margin) return false;
  if (z < -spec.halfWidth + margin || z > spec.halfWidth - margin) return false;
  if (behindHeadString && x > spec.headStringX) return false;

  for (const b of balls) {
    if (b.id === cueBallId || b.pocketed) continue;
    const minDist = b.radius * 2 + 0.004;
    if (Math.hypot(b.pos.x - x, b.pos.z - z) < minDist) {
      return false;
    }
  }
  return true;
}

export function findSafeBallSpot(
  preferredX: number,
  preferredZ: number,
  cueBallId: number,
  balls: BallState[],
  spec: TableSpec,
  behindHeadString = false
): { x: number; z: number } {
  if (isValidBallPlacement(preferredX, preferredZ, cueBallId, balls, spec, behindHeadString)) {
    return { x: preferredX, z: preferredZ };
  }
  const r = spec.ballRadius;
  for (let rad = r * 2.2; rad < 1.2; rad += r * 1.2) {
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const cx = preferredX + Math.cos(ang) * rad;
      const cz = preferredZ + Math.sin(ang) * rad;
      if (isValidBallPlacement(cx, cz, cueBallId, balls, spec, behindHeadString)) {
        return { x: cx, z: cz };
      }
    }
  }
  return { x: spec.headStringX, z: 0 };
}

export function clampAndResolveCueBallSpot(
  rawX: number,
  rawZ: number,
  cueBallId: number,
  balls: BallState[],
  spec: TableSpec,
  behindHeadString: boolean,
  prevPos?: { x: number; z: number } | null
): { x: number; z: number; valid: boolean } {
  const margin = spec.ballRadius + 0.004;
  const minX = -spec.halfLength + margin;
  const maxX = behindHeadString ? spec.headStringX : spec.halfLength - margin;
  const minZ = -spec.halfWidth + margin;
  const maxZ = spec.halfWidth - margin;

  const cx = Math.max(minX, Math.min(maxX, rawX));
  const cz = Math.max(minZ, Math.min(maxZ, rawZ));

  if (isValidBallPlacement(cx, cz, cueBallId, balls, spec, behindHeadString)) {
    return { x: cx, z: cz, valid: true };
  }

  // Magnetic collision slide: glide cleanly to nearest non-overlapping point around obstacles
  const r = spec.ballRadius;
  let best: { x: number; z: number; score: number } | null = null;
  for (let rad = r * 0.35; rad <= r * 5.2; rad += r * 0.35) {
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      const sx = Math.max(minX, Math.min(maxX, cx + Math.cos(ang) * rad));
      const sz = Math.max(minZ, Math.min(maxZ, cz + Math.sin(ang) * rad));
      if (!isValidBallPlacement(sx, sz, cueBallId, balls, spec, behindHeadString)) continue;
      const distCursor = Math.hypot(sx - cx, sz - cz);
      const distPrev = prevPos ? Math.hypot(sx - prevPos.x, sz - prevPos.z) * 0.08 : 0;
      const score = distCursor + distPrev;
      if (!best || score < best.score) {
        best = { x: sx, z: sz, score };
      }
    }
    if (best) {
      return { x: best.x, z: best.z, valid: true };
    }
  }

  if (prevPos && isValidBallPlacement(prevPos.x, prevPos.z, cueBallId, balls, spec, behindHeadString)) {
    return { x: prevPos.x, z: prevPos.z, valid: true };
  }
  return { x: cx, z: cz, valid: false };
}

export function respotBall(
  ball: BallState,
  preferredX: number,
  preferredZ: number,
  balls: BallState[],
  spec: TableSpec
) {
  const spot = findSafeBallSpot(preferredX, preferredZ, ball.id, balls, spec, false);
  ball.pocketed = false;
  ball.pocketIndex = -1;
  ball.inAir = false;
  ball.offTable = false;
  ball.pos.x = spot.x;
  ball.pos.y = spec.bedY + ball.radius;
  ball.pos.z = spot.z;
  ball.vel.x = 0;
  ball.vel.y = 0;
  ball.vel.z = 0;
  ball.omega.x = 0;
  ball.omega.y = 0;
  ball.omega.z = 0;
}

export function getLowestRemainingBallId(balls: BallState[], excludeIds: number[] = [0]): number | null {
  let minId = Infinity;
  for (const b of balls) {
    if (b.pocketed || excludeIds.includes(b.id)) continue;
    if (b.id < minId) minId = b.id;
  }
  return minId === Infinity ? null : minId;
}

export function getCornerZoneId(x: number, z: number, spec: TableSpec): string | null {
  // Authentic Libre / Balkline corner triangle zones (~0.35m from corners)
  const cornerSize = 0.35;
  const dx = spec.halfLength - Math.abs(x);
  const dz = spec.halfWidth - Math.abs(z);
  if (dx <= cornerSize && dz <= cornerSize) {
    const lr = x < 0 ? 'L' : 'R';
    const tb = z < 0 ? 'T' : 'B';
    return `${tb}${lr}`;
  }
  return null;
}

export function getLegalTargetBallIds(
  state: MatchState,
  balls: BallState[],
  playerIndex: number = state.activePlayerIndex
): number[] {
  const cueId = getActiveCueBallId(state);
  if (state.gameMode === 'carom3c' || state.gameMode === 'libre') {
    return balls.filter((b) => !b.pocketed && b.id !== cueId).map((b) => b.id);
  }

  if (state.gameMode === 'pool9') {
    const low = getLowestRemainingBallId(balls, [0]);
    return low !== null ? [low] : [];
  }

  // pool8
  const p = state.players[playerIndex];
  const remaining = balls.filter((b) => !b.pocketed && b.id !== 0);
  if (p.poolGroup === 'none') {
    // Open table: any non-8 ball is legal first target
    const nonEight = remaining.filter((b) => b.id !== 8).map((b) => b.id);
    return nonEight.length > 0 ? nonEight : [8];
  }
  const groupBalls = remaining.filter((b) =>
    p.poolGroup === 'solid' ? b.id >= 1 && b.id <= 7 : b.id >= 9 && b.id <= 15
  );
  if (groupBalls.length === 0) {
    return remaining.some((b) => b.id === 8) ? [8] : [];
  }
  return groupBalls.map((b) => b.id);
}

/**
 * Evaluates shot outcome against official Pool 8-Ball, 9-Ball, 3-Cushion, or Libre rules.
 */
export function evaluateShotRules(
  state: MatchState,
  balls: BallState[],
  outcome: ShotOutcome,
  spec: TableSpec,
  ballsBefore: BallState[]
): void {
  const active = state.players[state.activePlayerIndex];
  const opponentIndex = (state.activePlayerIndex + 1) % state.players.length;
  const opponent = state.players[opponentIndex];
  const isPractice = state.matchMode === 'practice';

  const syncPlayerPottedBalls = () => {
    if (state.gameMode !== 'pool9' && state.gameMode !== 'pool8') return;
    active.pottedBalls ??= [];
    for (const id of outcome.pottedBallIds) {
      if (id < 1 || id > 15) continue;
      if (balls.some((b) => b.id === id && b.pocketed) && !active.pottedBalls.includes(id)) {
        active.pottedBalls.push(id);
      }
    }
    for (const pl of state.players) {
      if (pl.pottedBalls?.length) {
        pl.pottedBalls = pl.pottedBalls.filter((id) =>
          balls.some((b) => b.id === id && b.pocketed)
        );
      }
    }
  };

  try {
  state.lastOutcome = outcome;
  state.shotCount++;

  if (!state.autoChalk) {
    state.chalkRemaining = Math.max(0, state.chalkRemaining - 1);
  }

  const switchTurn = (nextBallInHand: boolean, behindHead: boolean, banner: string) => {
    active.currentRun = 0;
    if (!isPractice) {
      state.activePlayerIndex = opponentIndex;
      state.turnNumber++;
    }
    state.ballInHand = nextBallInHand;
    state.ballInHandBehindHeadString = behindHead;
    state.statusBanner = banner;
    state.phase = nextBallInHand ? 'ballPlacement' : 'aiming';
  };

  const activeCueId = getActiveCueBallId(state);
  const cueJumpedOff =
    Boolean(outcome.cueJumpedOff) ||
    Boolean(balls.find((b) => b.id === activeCueId && !b.pocketed)?.offTable);
  const jumpedOffSet = new Set<number>(outcome.jumpedOffBallIds ?? []);
  for (const b of balls) {
    if (!b.pocketed && b.offTable && b.id !== activeCueId) {
      jumpedOffSet.add(b.id);
    }
  }
  const jumpedOffIds = [...jumpedOffSet];

  // ======================== CAROM 3-CUSHION & LIBRE ========================
  if (state.gameMode === 'carom3c' || state.gameMode === 'libre') {
    const cueId = activeCueId;
    if (cueJumpedOff || jumpedOffIds.length > 0) {
      for (const b of balls) {
        if (b.offTable || b.pocketed || (b.id === cueId && cueJumpedOff) || jumpedOffSet.has(b.id)) {
          const prefX = b.id === 102 ? spec.footSpotX : spec.headStringX;
          const prefZ = b.id === 0 ? 0.182 : 0;
          respotBall(b, prefX, prefZ, balls, spec);
        }
      }
      active.fouls++;
      state.balkline.zoneId = null;
      state.balkline.consecutiveShotsInZone = 0;
      switchTurn(
        true,
        false,
        `Lỗi (Bi văng khỏi bàn) — ${isPractice ? 'Đặt lại bi cái' : `${opponent.name} đặt bi tự do`}`
      );
      return;
    }

    const otherBalls = balls.filter((b) => b.id !== cueId);
    const hitBoth = outcome.hitOrder.length >= 2;

    if (state.gameMode === 'carom3c') {
      const valid3C = hitBoth && outcome.cushionsBeforeSecondBall >= 3;
      if (valid3C) {
        active.score++;
        active.currentRun++;
        if (active.currentRun > active.highRun) active.highRun = active.currentRun;
        if (active.score >= state.targetScore && !isPractice) {
          state.gameOver = true;
          state.winnerIndex = active.index;
          state.winReason = `Đạt ${state.targetScore} điểm Carom 3 Băng!`;
          state.statusBanner = `${active.name} chiến thắng (${active.score} điểm)!`;
          state.phase = 'gameOver';
          return;
        }
        state.ballInHand = false;
        state.phase = 'aiming';
        state.statusBanner = `+1 điểm 3 Băng (${outcome.cushionsBeforeSecondBall} băng)! Cơ liên tiếp: ${active.currentRun}`;
      } else {
        const reason = !hitBoth
          ? outcome.hitOrder.length === 0
            ? 'Trượt bi mục tiêu'
            : `Mới chạm 1 bi (${outcome.totalCueCushions} băng)`
          : `Chạm đủ 2 bi nhưng mới qua ${outcome.cushionsBeforeSecondBall}/3 băng`;
        switchTurn(false, false, `${reason} — Tới lượt ${isPractice ? active.name : opponent.name}`);
      }
      return;
    }

    // Libre (Phăng / Líp) with Corner Balkline check
    const objA = otherBalls[0];
    const objB = otherBalls[1];
    const zoneA = objA ? getCornerZoneId(objA.pos.x, objA.pos.z, spec) : null;
    const zoneB = objB ? getCornerZoneId(objB.pos.x, objB.pos.z, spec) : null;
    const bothInSameCorner = zoneA !== null && zoneA === zoneB;

    let balklineFoul = false;
    if (hitBoth && state.balkline.zoneId && state.balkline.consecutiveShotsInZone >= 1 && bothInSameCorner && zoneA === state.balkline.zoneId) {
      // Must drive at least one object ball out of the corner zone on the 2nd consecutive shot!
      balklineFoul = true;
    }

    if (bothInSameCorner) {
      if (state.balkline.zoneId === zoneA) {
        state.balkline.consecutiveShotsInZone += hitBoth ? 1 : 0;
      } else {
        state.balkline.zoneId = zoneA;
        state.balkline.consecutiveShotsInZone = 1;
      }
    } else {
      state.balkline.zoneId = null;
      state.balkline.consecutiveShotsInZone = 0;
    }

    if (hitBoth && !balklineFoul) {
      active.score++;
      active.currentRun++;
      if (active.currentRun > active.highRun) active.highRun = active.currentRun;
      if (active.score >= state.targetScore && !isPractice) {
        state.gameOver = true;
        state.winnerIndex = active.index;
        state.winReason = `Đạt ${state.targetScore} điểm Bida Líp!`;
        state.statusBanner = `${active.name} chiến thắng (${active.score} điểm)!`;
        state.phase = 'gameOver';
        return;
      }
      state.ballInHand = false;
      state.phase = 'aiming';
      const cornerNote = bothInSameCorner ? ' [Cảnh báo Vùng Góc: lượt sau phải đưa bi ra ngoài!]' : '';
      state.statusBanner = `+1 điểm Líp! Chuỗi: ${active.currentRun}${cornerNote}`;
    } else if (balklineFoul) {
      state.balkline.zoneId = null;
      state.balkline.consecutiveShotsInZone = 0;
      switchTurn(false, false, `Phạm luật Vùng Góc (không đưa bi ra ngoài) — Đổi lượt!`);
    } else {
      const msg = outcome.hitOrder.length === 0 ? 'Trượt bi' : 'Chưa chạm đủ 2 bi mục tiêu';
      switchTurn(false, false, `${msg} — Tới lượt ${isPractice ? active.name : opponent.name}`);
    }
    return;
  }

  // ======================== 9-BALL POOL ========================
  if (state.gameMode === 'pool9') {
    const cueBall = balls.find((b) => b.id === 0)!;
    const nineBall = balls.find((b) => b.id === 9)!;
    const lowestBefore = getLowestRemainingBallId(ballsBefore, [0]);

    const hitWrongFirst =
      outcome.firstHitBallId === null ||
      (lowestBefore !== null && outcome.firstHitBallId !== lowestBefore);
    const noRailOrPot =
      !state.isBreakShot &&
      outcome.pottedBallIds.length === 0 &&
      !outcome.anyRailAfterContact;
    const anyJumpedOff9 = cueJumpedOff || jumpedOffIds.length > 0;
    const foul = outcome.cueScratched || anyJumpedOff9 || hitWrongFirst || noRailOrPot;

    if (outcome.cueScratched || cueJumpedOff) {
      respotBall(cueBall, spec.headStringX, 0, balls, spec);
    }
    for (const jId of jumpedOffIds) {
      const jb = balls.find((b) => b.id === jId);
      if (jb && !jb.pocketed) {
        respotBall(jb, spec.footSpotX, 0, balls, spec);
      }
    }

    const ninePotted = outcome.pottedBallIds.includes(9);
    if (ninePotted) {
      if (foul) {
        // Respot 9-ball on foot spot and give ball in hand
        respotBall(nineBall, spec.footSpotX, 0, balls, spec);
        active.fouls++;
        switchTurn(true, false, `Lỗi khi bi 9 rơi lỗ — Đặt lại bi 9, ${opponent.name} được đặt bi cái!`);
        state.isBreakShot = false;
        return;
      } else {
        active.score++;
        if (isPractice) {
          state.statusBanner = 'Xuất sắc! Bi 9 đã vào lỗ — Bấm Xếp lại để đánh ván mới.';
          state.phase = 'aiming';
          state.gameOver = true;
          state.winnerIndex = active.index;
          state.winReason = 'Đưa bi 9 vào lỗ hợp lệ!';
        } else {
          state.gameOver = true;
          state.winnerIndex = active.index;
          state.winReason = 'Đưa bi số 9 vào lỗ hợp lệ!';
          state.statusBanner = `${active.name} thắng ván 9-Ball!`;
          state.phase = 'gameOver';
        }
        state.isBreakShot = false;
        return;
      }
    }

    state.isBreakShot = false;
    if (foul) {
      active.fouls++;
      const reason = anyJumpedOff9
        ? 'Bi văng khỏi bàn'
        : outcome.cueScratched
        ? 'Bi cái rơi lỗ'
        : outcome.firstHitBallId === null
        ? 'Đánh trượt bi'
        : hitWrongFirst
        ? `Chạm sai bi thấp nhất (phải đánh bi ${lowestBefore})`
        : 'Không có bi chạm băng/vào lỗ';
      switchTurn(true, false, `Lỗi (${reason}) — ${isPractice ? 'Đặt lại bi cái' : `${opponent.name} đặt bi tự do`}`);
      return;
    }

    if (outcome.pottedBallIds.length > 0) {
      active.score += outcome.pottedBallIds.length;
      active.currentRun += outcome.pottedBallIds.length;
      if (active.currentRun > active.highRun) active.highRun = active.currentRun;
      state.ballInHand = false;
      state.phase = 'aiming';
      state.statusBanner = `${active.name} ăn bi ${outcome.pottedBallIds.join(', ')} — Tiếp tục lượt!`;
    } else {
      switchTurn(false, false, `Không có bi rơi lỗ — Tới lượt ${isPractice ? active.name : opponent.name}`);
    }
    return;
  }

  // ======================== 8-BALL POOL ========================
  const cueBall = balls.find((b) => b.id === 0)!;
  const eightPotted = outcome.pottedBallIds.includes(8);
  const legalTargetsBefore = getLegalTargetBallIds(state, ballsBefore, state.activePlayerIndex);

  const hitWrongFirst =
    outcome.firstHitBallId === null ||
    !legalTargetsBefore.includes(outcome.firstHitBallId);
  const noRailOrPot =
    !state.isBreakShot &&
    outcome.pottedBallIds.length === 0 &&
    !outcome.anyRailAfterContact;
  const eightJumpedOff = jumpedOffSet.has(8);
  const anyJumpedOff8 = cueJumpedOff || jumpedOffIds.length > 0;
  const foul = outcome.cueScratched || anyJumpedOff8 || hitWrongFirst || noRailOrPot;

  if (outcome.cueScratched || cueJumpedOff) {
    respotBall(cueBall, spec.headStringX, 0, balls, spec);
  }
  for (const jId of jumpedOffIds) {
    if (jId === 8) continue;
    const jb = balls.find((b) => b.id === jId);
    if (jb && !jb.pocketed) {
      respotBall(jb, spec.footSpotX, 0, balls, spec);
    }
  }

  const isTeam2v2 = state.teamSize === 2 && state.players.length === 4;
  const activeTeam = (active.teamIndex ?? (active.index % 2)) as 0 | 1;
  const oppTeam = (activeTeam === 0 ? 1 : 0) as 0 | 1;
  const activeTeamLabel = activeTeam === 0 ? 'Đội A' : 'Đội B';
  const oppTeamLabel = oppTeam === 0 ? 'Đội A' : 'Đội B';

  if (eightJumpedOff) {
    const eightBall = balls.find((b) => b.id === 8)!;
    if (isPractice || state.isBreakShot || (state.players.length > 2 && !isTeam2v2)) {
      respotBall(eightBall, spec.footSpotX, 0, balls, spec);
      active.fouls++;
      state.isBreakShot = false;
      switchTurn(
        true,
        false,
        `Lỗi (Bi 8 văng khỏi bàn) — Đã đặt lại bi 8, ${isPractice ? 'Đặt lại bi cái' : `${opponent.name} đặt bi tự do`}`
      );
      return;
    }
    respotBall(eightBall, spec.footSpotX, 0, balls, spec);
    state.gameOver = true;
    state.winnerIndex = opponentIndex;
    state.winReason = `${active.name} đánh bi số 8 văng khỏi bàn!`;
    state.statusBanner = `${isTeam2v2 ? oppTeamLabel : opponent.name} thắng! (${state.winReason})`;
    state.phase = 'gameOver';
    state.isBreakShot = false;
    return;
  }

  // Open multiplayer FFA (3-4 solo players): no groups. An early or fouled 8 is respotted.
  if (state.players.length > 2 && !isTeam2v2 && eightPotted && (foul || legalTargetsBefore[0] !== 8)) {
    respotBall(balls.find(b => b.id === 8)!, spec.footSpotX, 0, balls, spec);
    active.fouls++;
    state.isBreakShot = false;
    switchTurn(true, false, 'Bi 8 chưa hợp lệ · ' + opponent.name + ' đặt bi cái');
    return;
  }

  // Check 8-ball potted
  if (eightPotted) {
    const wasShootingForEight =
      legalTargetsBefore.length === 1 && legalTargetsBefore[0] === 8;

    if (state.isBreakShot && !outcome.cueScratched) {
      // Friendly rule: respot 8-ball if sunk on break without scratch
      const eightBall = balls.find((b) => b.id === 8)!;
      respotBall(eightBall, spec.footSpotX, 0, balls, spec);
    } else if (foul || !wasShootingForEight) {
      // Loss on 8-ball foul / early 8-ball!
      if (isPractice) {
        const eightBall = balls.find((b) => b.id === 8)!;
        respotBall(eightBall, spec.footSpotX, 0, balls, spec);
        switchTurn(true, false, 'Bi 8 vào lỗ sớm trong chế độ tập — Đã đặt lại bi 8.');
      } else {
        state.gameOver = true;
        state.winnerIndex = opponentIndex;
        state.winReason = !wasShootingForEight
          ? `${active.name} đánh bi 8 vào lỗ khi chưa hết nhóm bi!`
          : `${active.name} phạm lỗi khi đánh bi 8!`;
        state.statusBanner = `${isTeam2v2 ? oppTeamLabel : opponent.name} thắng! (${state.winReason})`;
        state.phase = 'gameOver';
      }
      state.isBreakShot = false;
      return;
    } else {
      // Clean legal 8-ball win!
      active.score++;
      state.gameOver = true;
      state.winnerIndex = active.index;
      state.winReason = 'Đưa bi số 8 vào lỗ hợp lệ!';
      state.statusBanner = `${isTeam2v2 ? activeTeamLabel : active.name} chiến thắng ván 8-Ball!`;
      state.phase = 'gameOver';
      state.isBreakShot = false;
      return;
    }
  }

  const wasBreak = state.isBreakShot;
  state.isBreakShot = false;

  if (foul) {
    active.fouls++;
    const reason = anyJumpedOff8
      ? 'Bi văng khỏi bàn'
      : outcome.cueScratched
      ? 'Bi cái rơi lỗ'
      : outcome.firstHitBallId === null
      ? 'Đánh trượt bi'
      : hitWrongFirst
      ? 'Chạm sai nhóm bi đầu tiên'
      : 'Không chạm băng sau va chạm';
    switchTurn(
      true,
      wasBreak && !anyJumpedOff8,
      `Lỗi (${reason}) — ${isPractice ? 'Đặt lại bi cái' : `${opponent.name} đặt bi tự do`}`
    );
    return;
  }

  // Group assignment (Open table -> Solids / Stripes after first legal post-break pot)
  const nonEightPotted = outcome.pottedBallIds.filter((id) => id !== 8);
  if ((state.players.length === 2 || isTeam2v2) && !wasBreak && active.poolGroup === 'none' && nonEightPotted.length > 0) {
    const firstPot = nonEightPotted[0];
    const myGroup = firstPot >= 1 && firstPot <= 7 ? 'solid' : firstPot >= 9 && firstPot <= 15 ? 'stripe' : 'none';
    if (myGroup !== 'none') {
      const oppGroup = myGroup === 'solid' ? 'stripe' : 'solid';
      if (isTeam2v2) {
        for (const pl of state.players) {
          const t = pl.teamIndex ?? (pl.index % 2);
          pl.poolGroup = t === activeTeam ? myGroup : oppGroup;
        }
      } else {
        active.poolGroup = myGroup;
        opponent.poolGroup = oppGroup;
      }
    }
  }

  // Check if player potted at least one of their own group (or any non-8 on break / open)
  const pottedOwn = nonEightPotted.some((id) => {
    if (wasBreak || active.poolGroup === 'none') return true;
    return active.poolGroup === 'solid' ? id >= 1 && id <= 7 : id >= 9 && id <= 15;
  });

  if (pottedOwn && nonEightPotted.length > 0) {
    active.score += nonEightPotted.length;
    active.currentRun += nonEightPotted.length;
    if (active.currentRun > active.highRun) active.highRun = active.currentRun;
    state.ballInHand = false;
    state.phase = 'aiming';
    const grpTxt =
      active.poolGroup === 'solid'
        ? ' [Bi Trơn 1–7]'
        : active.poolGroup === 'stripe'
        ? ' [Bi Sọc 9–15]'
        : '';
    state.statusBanner = `${active.name} ăn bi ${nonEightPotted.join(', ')}${grpTxt} — Tiếp tục đánh!`;
  } else {
    switchTurn(false, false, `Đổi lượt — Tới ${isPractice ? active.name : opponent.name}`);
  }
  } finally {
    syncPlayerPottedBalls();
  }
}
