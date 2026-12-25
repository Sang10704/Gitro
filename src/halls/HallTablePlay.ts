import * as T from 'three';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import { updateCueEffects } from '../assets/ProceduralCueAndBalls';
import {
  FIXED_PHYSICS_DT,
  ShotRecorder,
  applyCueStrike,
  areBallsMoving,
  cloneBalls,
  computeAimPreview,
  createInitialBalls,
  createTableSpec,
  stepPhysicsSubstep,
} from '../physics/BilliardsPhysics';
import {
  INITIAL_CHALK_CHARGES,
  MAX_CHALK_CHARGES,
  applyChalkCubeUse,
  clampAndResolveCueBallSpot,
  createInitialMatchState,
  ensureTwoChalkSpots,
  evaluateShotRules,
  findSafeBallSpot,
  getActiveCueBallId,
  getLegalTargetBallIds,
  isChalkMechanismEnabled,
  rollShotChalkMiscue,
} from '../rules/GameRules';
import { cueTravel, orientCue, sampleStroke, poseTable, type WorldCueLine } from '../scene/CueStroke';
import type {
  BallState,
  ChalkSpot,
  ChampionId,
  CueId,
  GameMode,
  MatchState,
  ShotOutcome,
  ShotParams,
  TableSpec,
} from '../types/game';
import type { HallTableBallCompact, HallTableSummary } from '../types/hall';
import type { Hall } from './layout';

export interface HallPlaySounds {
  onCueStrike?: (power: number) => void;
  onBallHit?: (speed: number) => void;
  onCushionHit?: (speed: number) => void;
  onPocketDrop?: (speed: number) => void;
  onFoul?: () => void;
  onCombo?: (count: number) => void;
  onChalk?: () => void;
  onClockTick?: (secLeft: number) => void;
}

export interface HallTablePlayCallbacks {
  updateTableBalls: (
    tableIndex: number,
    balls: HallTableBallCompact[] | undefined,
    mode: GameMode,
    liveBalls?: BallState[]
  ) => void;
  onSendShot: (tableIndex: number, params: ShotParams, ballsBefore: BallState[]) => void;
  onSendSettled: (
    tableIndex: number,
    balls: HallTableBallCompact[],
    scores: number[],
    activePlayerIndex: number,
    matchState: MatchState,
    meta?: { shotSeq?: number; fallback?: boolean; isTimeout?: boolean }
  ) => void;
  onSendPlaceBall: (tableIndex: number, x: number, z: number, cueBallId: number) => void;
  onSendChalk?: (tableIndex: number, cubeIndex: number, nextSpot: ChalkSpot) => void;
  onSyncChalkSpots?: (tableIndex: number, isCarom: boolean, spots: ChalkSpot[] | null) => void;
  onStateChanged: () => void;
  onCombo?: (count: number) => void;
  onChalkFeedback?: (tableIndex: number, cubeIndex: number, fromSpot: ChalkSpot, nextSpot: ChalkSpot) => void;
  onClockUpdate?: (secLeft: number | null) => void;
  onAutoExitAim?: () => void;
  onAutoEnterTurn?: () => void;
  sounds?: HallPlaySounds;
}

interface ActiveSim {
  tableIndex: number;
  spec: TableSpec;
  balls: BallState[];
  prevBalls: BallState[];
  interpBalls: BallState[];
  ballsBefore: BallState[];
  recorder: ShotRecorder;
  accum: number;
  elapsed: number;
  isLocalShooter: boolean;
  mode: GameMode;
  shotDirWorld: { x: number; z: number };
  cueBallId: number;
  shotSeq: number;
}

interface RemoteStrikeAnim {
  tableIndex: number;
  mode: GameMode;
  params: ShotParams;
  ballsBefore: BallState[];
  timer: number;
  applied: boolean;
  shotSeq: number;
}

interface PendingRemoteSettle {
  tableIndex: number;
  shotSeq: number;
  balls: BallState[];
  ballsBefore: BallState[];
  outcome: ShotOutcome;
  waitSec: number;
}

const POOL_HALF_LEN = 1.27;
const CAROM_HALF_LEN = 1.42;
const CAROM_FIT_SCALE = POOL_HALF_LEN / CAROM_HALF_LEN;
const SHOT_CLOCK_MAX_SEC = 45;

export class HallTablePlay {
  private hall: Hall;
  private scene: T.Scene;
  private assets: LoadedGameAssets;
  private cb: HallTablePlayCallbacks;

  // Seated play state
  activeTableIndex = -1;
  localSeat = -1;
  matchState: MatchState | null = null;
  spec: TableSpec | null = null;
  balls: BallState[] = [];
  aimMode = false; // true = behind cue ball aiming; false = walking around table/hall

  // Aim, camera zoom, peek-up, ball-in-hand & charge controls (synced 1:1 with PlayerController)
  aimAngle = 0;
  elevationDeg = 5;
  cameraZoom = 1.0; // 0.55..1.55 dolly zoom
  placementTopView = false;
  peekUp = false;
  tipOffsetX = 0;
  tipOffsetY = 0;
  isCharging = false;
  chargePower = 0.05;
  liveComboCount = 0;
  shotClockRemaining: number | null = null;

  private liveComboShooterIdx = -1;
  private liveComboCaromTriggered = false;
  private liveComboCaromHitBalls = new Set<number>();
  private liveComboCaromCushions = 0;
  private liveComboMiscued = false;
  private liveComboPocketedThisShot = new Set<number>();

  private lastClockTickSec = -1;
  private lastClockUiPushAt = 0;
  private chalkCooldownUntilMs = 0;
  private chargeStartAt = 0;
  private chargeManual = false;
  private currentPullbackNorm = 0;
  private currentThrustNorm = 0;
  private lastWorldCue: WorldCueLine | null = null;
  private standaloneCueAllowed = true;
  private strikeAnim: {
    params: ShotParams;
    ballsBefore: BallState[];
    anchorBall: { pos: { x: number; y: number; z: number }; radius: number };
    timer: number;
    applied: boolean;
  } | null = null;
  private remoteStrikeAnims = new Map<number, RemoteStrikeAnim>();
  private lastSettledShotSeq = 0;
  private lastSyncedMatchKey = '';
  private pendingRemoteSettle: PendingRemoteSettle | null = null;

  // Active 240Hz physics simulations keyed by tableIndex (allows multi-table spectators!)
  private sims = new Map<number, ActiveSim>();
  private smoothFollowLook = new T.Vector3();
  private smoothFollowInit = false;
  private frozenShotStandPose: { x: number; z: number; yaw: number } | null = null;

  // 3D Aim Visuals (cue stick + ghost ball + cue/target/deflect lines + placement ring + headstring)
  private aimRoot: T.Group;
  private cueHolder: T.Group;
  private cueMesh: T.Object3D | null = null;
  private currentCueId: CueId = 'classic';
  private cueLineMat: T.LineBasicMaterial;
  private cueLineGeo: T.BufferGeometry;
  private cueLineMesh: T.Line;
  private targetLineMat: T.LineBasicMaterial;
  private targetLineGeo: T.BufferGeometry;
  private targetLineMesh: T.Line;
  private deflectLineMat: T.LineBasicMaterial;
  private deflectLineGeo: T.BufferGeometry;
  private deflectLineMesh: T.Line;
  private headStringMat: T.LineBasicMaterial;
  private headStringGeo: T.BufferGeometry;
  private headStringMesh: T.Line;
  private ghostGeo: T.SphereGeometry;
  private ghostMat: T.MeshBasicMaterial;
  private ghostMesh: T.Mesh;
  private ringGeo: T.RingGeometry;
  private ringMat: T.MeshBasicMaterial;
  private ringMesh: T.Mesh;
  private placeRingGeo: T.RingGeometry;
  private placeRingMat: T.MeshBasicMaterial;
  private placeRingMesh: T.Mesh;
  private zAxis = new T.Vector3(0, 0, 1);
  private lastAimPreviewSig = '';

  private makePreallocatedLineGeo(maxVerts = 32): T.BufferGeometry {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(maxVerts * 3), 3));
    geo.setDrawRange(0, 0);
    return geo;
  }

  private setLinePoints(geo: T.BufferGeometry, pts: T.Vector3[]) {
    const attr = geo.getAttribute('position') as T.BufferAttribute;
    const count = Math.min(attr.count, pts.length);
    for (let i = 0; i < count; i++) {
      attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    }
    attr.needsUpdate = true;
    geo.setDrawRange(0, count);
  }

  constructor(hall: Hall, scene: T.Scene, assets: LoadedGameAssets, cb: HallTablePlayCallbacks) {
    this.hall = hall;
    this.scene = scene;
    this.assets = assets;
    this.cb = cb;

    this.aimRoot = new T.Group();
    this.aimRoot.name = 'hall-table-aim-root';
    this.aimRoot.visible = false;

    this.cueHolder = new T.Group();
    this.aimRoot.add(this.cueHolder);

    this.cueLineGeo = this.makePreallocatedLineGeo(32);
    this.cueLineMat = new T.LineBasicMaterial({
      color: '#f8fafc',
      transparent: true,
      opacity: 0.88,
      depthTest: true,
    });
    this.cueLineMesh = new T.Line(this.cueLineGeo, this.cueLineMat);
    this.cueLineMesh.frustumCulled = false;

    this.targetLineGeo = this.makePreallocatedLineGeo(32);
    this.targetLineMat = new T.LineBasicMaterial({
      color: '#f4d395',
      transparent: true,
      opacity: 0.82,
      depthTest: true,
    });
    this.targetLineMesh = new T.Line(this.targetLineGeo, this.targetLineMat);
    this.targetLineMesh.frustumCulled = false;

    this.deflectLineGeo = this.makePreallocatedLineGeo(32);
    this.deflectLineMat = new T.LineBasicMaterial({
      color: '#93c5fd',
      transparent: true,
      opacity: 0.68,
      depthTest: true,
    });
    this.deflectLineMesh = new T.Line(this.deflectLineGeo, this.deflectLineMat);
    this.deflectLineMesh.frustumCulled = false;

    this.headStringGeo = this.makePreallocatedLineGeo(2);
    this.headStringMat = new T.LineBasicMaterial({
      color: '#f4d395',
      transparent: true,
      opacity: 0.55,
      depthTest: true,
    });
    this.headStringMesh = new T.Line(this.headStringGeo, this.headStringMat);
    this.headStringMesh.frustumCulled = false;
    this.headStringMesh.visible = false;

    this.ghostGeo = new T.SphereGeometry(0.0285, 20, 14);
    this.ghostMat = new T.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.ghostMesh = new T.Mesh(this.ghostGeo, this.ghostMat);

    this.ringGeo = new T.RingGeometry(0.024, 0.031, 24);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new T.MeshBasicMaterial({
      color: '#f4d395',
      transparent: true,
      opacity: 0.72,
      side: T.DoubleSide,
      depthWrite: false,
    });
    this.ringMesh = new T.Mesh(this.ringGeo, this.ringMat);

    this.placeRingGeo = new T.RingGeometry(0.032, 0.044, 28);
    this.placeRingGeo.rotateX(-Math.PI / 2);
    this.placeRingMat = new T.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.85,
      side: T.DoubleSide,
      depthWrite: false,
    });
    this.placeRingMesh = new T.Mesh(this.placeRingGeo, this.placeRingMat);
    this.placeRingMesh.visible = false;

    this.aimRoot.add(
      this.cueLineMesh,
      this.targetLineMesh,
      this.deflectLineMesh,
      this.headStringMesh,
      this.ghostMesh,
      this.ringMesh,
      this.placeRingMesh
    );
    this.scene.add(this.aimRoot);
  }

  setCueModel(cueId: CueId) {
    if (this.currentCueId === cueId && this.cueHolder.children.length > 0) return;
    this.currentCueId = cueId;
    this.cueHolder.clear();
    this.cueMesh = null;
    const tpl = this.assets.cueTemplates[cueId] ?? this.assets.cueTemplate;
    if (tpl) {
      const cloned = tpl.clone(true);
      this.cueMesh = cloned;
      this.cueHolder.add(cloned);
    }
  }

  setStandaloneCueVisible(visible: boolean) {
    this.standaloneCueAllowed = visible;
    if (this.cueMesh) this.cueMesh.visible = visible;
  }

  getWorldCueLine(): WorldCueLine | null {
    return this.lastWorldCue;
  }

  private isCaromMode(mode: GameMode): boolean {
    return mode === 'carom3c' || mode === 'libre';
  }

  private tableScale(mode: GameMode): number {
    return this.isCaromMode(mode) ? CAROM_FIT_SCALE : 1;
  }

  localToWorld(tableIndex: number, mode: GameMode, lx: number, ly: number, lz: number): T.Vector3 {
    const t = this.hall.tables[tableIndex];
    const s = this.tableScale(mode);
    const sx = lx * s;
    const sz = lz * s;
    const wx = t.x + (this.hall.alongZ ? sz : sx);
    const wz = t.z + (this.hall.alongZ ? -sx : sz);
    return new T.Vector3(wx, ly, wz);
  }

  dirLocalToWorld(aimAngle: number): { x: number; z: number } {
    const dx = Math.cos(aimAngle);
    const dz = Math.sin(aimAngle);
    return this.hall.alongZ ? { x: dz, z: -dx } : { x: dx, z: dz };
  }

  worldToLocal(tableIndex: number, mode: GameMode, wx: number, wz: number): { x: number; z: number } {
    const t = this.hall.tables[tableIndex];
    const s = this.tableScale(mode);
    const dx = wx - t.x;
    const dz = wz - t.z;
    if (this.hall.alongZ) {
      return { x: -dz / s, z: dx / s };
    }
    return { x: dx / s, z: dz / s };
  }

  private toCompactBalls(balls: BallState[]): HallTableBallCompact[] {
    return balls.map((b) => ({
      id: b.id,
      x: Math.round(b.pos.x * 1000) / 1000,
      y: Math.round(b.pos.y * 1000) / 1000,
      z: Math.round(b.pos.z * 1000) / 1000,
      pocketed: b.pocketed,
    }));
  }

  isSeated(): boolean {
    return this.activeTableIndex >= 0 && this.matchState !== null;
  }

  isSimulating(): boolean {
    return (
      this.strikeAnim !== null ||
      (this.activeTableIndex >= 0 &&
        (this.sims.has(this.activeTableIndex) || this.remoteStrikeAnims.has(this.activeTableIndex)))
    );
  }

  isSimulatingTable(tableIndex: number): boolean {
    return Boolean(
      this.sims.has(tableIndex) ||
        (this.strikeAnim && this.activeTableIndex === tableIndex) ||
        this.remoteStrikeAnims.has(tableIndex)
    );
  }

  hasBackgroundWork(): boolean {
    return (
      this.sims.size > 0 ||
      this.strikeAnim !== null ||
      this.remoteStrikeAnims.size > 0 ||
      this.pendingRemoteSettle !== null
    );
  }

  getCueBallBedPlaneY(): number {
    return (this.spec?.bedY ?? 0.78) + (this.spec?.ballRadius ?? 0.0285);
  }

  getTableCueBallPos(
    tableIndex: number,
    mode: GameMode,
    compactBalls?: HallTableBallCompact[],
    tblSummary?: HallTableSummary
  ): { pos: { x: number; y: number; z: number }; radius: number } | null {
    const spec = this.activeTableIndex === tableIndex && this.spec ? this.spec : createTableSpec(mode);
    let cueId = 0;
    if (this.activeTableIndex === tableIndex && this.matchState) {
      cueId = getActiveCueBallId(this.matchState);
    } else if (mode === 'carom3c' || mode === 'libre') {
      const turnNum = (tblSummary?.matchState as { turnNumber?: number } | undefined)?.turnNumber;
      if (typeof turnNum === 'number' && Number.isFinite(turnNum)) {
        cueId = turnNum % 2 ? 0 : 101;
      } else {
        cueId = ((tblSummary?.activePlayerIndex ?? 0) % 2) ? 0 : 101;
      }
    }
    if (this.activeTableIndex === tableIndex && this.balls.length > 0) {
      const cue = this.balls.find((b) => b.id === cueId && !b.pocketed) ?? this.balls[0];
      if (cue) return { pos: { x: cue.pos.x, y: cue.pos.y, z: cue.pos.z }, radius: cue.radius };
    }
    if (compactBalls && compactBalls.length > 0) {
      const cb = compactBalls.find((b) => b.id === cueId && !b.pocketed) ?? compactBalls[0];
      if (cb) {
        return {
          pos: { x: cb.x, y: Math.max(spec.bedY + spec.ballRadius, cb.y || spec.bedY + spec.ballRadius), z: cb.z },
          radius: spec.ballRadius,
        };
      }
    }
    const defaults = createInitialBalls(mode, spec);
    const defCue = defaults.find((b) => b.id === cueId) ?? defaults[0];
    return defCue ? { pos: { ...defCue.pos }, radius: defCue.radius } : null;
  }

  private resetBallToStatic(b: BallState, x: number, y: number, z: number, pocketed: boolean) {
    b.pos.x = x;
    b.pos.y = pocketed ? y : Math.max((this.spec?.bedY ?? 0.78) + b.radius, y || (this.spec?.bedY ?? 0.78) + b.radius);
    b.pos.z = z;
    b.pocketed = Boolean(pocketed);
    b.offTable = false;
    b.inAir = false;
    b.pocketIndex = -1;
    b.vel.x = b.vel.y = b.vel.z = 0;
    b.omega.x = b.omega.y = b.omega.z = 0;
  }

  private copyBallsInto(dst: BallState[], src: BallState[]) {
    for (let i = 0; i < src.length; i++) {
      const s = src[i];
      const d = dst[i];
      if (!d) continue;
      d.pos.x = s.pos.x;
      d.pos.y = s.pos.y;
      d.pos.z = s.pos.z;
      d.quat.x = s.quat.x;
      d.quat.y = s.quat.y;
      d.quat.z = s.quat.z;
      d.quat.w = s.quat.w;
      d.pocketed = s.pocketed;
      d.offTable = s.offTable;
      d.inAir = s.inAir;
      d.pocketIndex = s.pocketIndex;
    }
  }

  private interpolateBalls(prev: BallState[], curr: BallState[], out: BallState[], alpha: number) {
    const a = Math.max(0, Math.min(1, alpha));
    for (let i = 0; i < curr.length; i++) {
      const p = prev[i];
      const c = curr[i];
      const o = out[i];
      if (!p || !c || !o) continue;
      if (p.pocketed !== c.pocketed || p.offTable !== c.offTable) {
        o.pos.x = c.pos.x;
        o.pos.y = c.pos.y;
        o.pos.z = c.pos.z;
        o.quat.x = c.quat.x;
        o.quat.y = c.quat.y;
        o.quat.z = c.quat.z;
        o.quat.w = c.quat.w;
      } else {
        o.pos.x = p.pos.x + (c.pos.x - p.pos.x) * a;
        o.pos.y = p.pos.y + (c.pos.y - p.pos.y) * a;
        o.pos.z = p.pos.z + (c.pos.z - p.pos.z) * a;
        let dot = p.quat.x * c.quat.x + p.quat.y * c.quat.y + p.quat.z * c.quat.z + p.quat.w * c.quat.w;
        const sign = dot < 0 ? -1 : 1;
        const qx = p.quat.x + (c.quat.x * sign - p.quat.x) * a;
        const qy = p.quat.y + (c.quat.y * sign - p.quat.y) * a;
        const qz = p.quat.z + (c.quat.z * sign - p.quat.z) * a;
        const qw = p.quat.w + (c.quat.w * sign - p.quat.w) * a;
        const len = Math.hypot(qx, qy, qz, qw) || 1;
        o.quat.x = qx / len;
        o.quat.y = qy / len;
        o.quat.z = qz / len;
        o.quat.w = qw / len;
      }
      o.pocketed = c.pocketed;
      o.offTable = c.offTable;
      o.inAir = c.inAir;
      o.pocketIndex = c.pocketIndex;
    }
  }

  canLocalShoot(): boolean {
    if (!this.isSeated() || !this.matchState || this.matchState.gameOver) return false;
    if (this.isSimulating()) return false;
    if (this.matchState.matchMode === 'practice') return true;
    return this.matchState.activePlayerIndex === this.localSeat;
  }

  isChalkActive(): boolean {
    if (!this.matchState) return false;
    if (this.matchState.matchMode === 'practice') return !this.matchState.autoChalk;
    return isChalkMechanismEnabled(this.matchState);
  }

  getLocalChalkCharges(): number {
    if (!this.matchState || this.localSeat < 0) return INITIAL_CHALK_CHARGES;
    const pl = this.matchState.players[this.localSeat];
    return Math.max(0, Math.floor(pl?.chalkCharges ?? INITIAL_CHALK_CHARGES));
  }

  findNearestChalkCubeInRange(playerWorldX: number, playerWorldZ: number): number {
    if (
      !this.isSeated() ||
      !this.matchState ||
      this.matchState.gameOver ||
      this.localSeat < 0 ||
      !this.isChalkActive() ||
      this.aimMode ||
      this.isSimulating() ||
      performance.now() < this.chalkCooldownUntilMs
    ) {
      return -1;
    }
    const loc = this.worldToLocal(this.activeTableIndex, this.matchState.gameMode, playerWorldX, playerWorldZ);
    const spots = this.matchState.chalkSpots?.length
      ? this.matchState.chalkSpots
      : this.matchState.chalkSpot
      ? [this.matchState.chalkSpot]
      : [];
    let bestIdx = -1;
    let bestDist = 1.22;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      const d = Math.hypot(loc.x - s.x, loc.z - s.z);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  needsChalkPrompt(playerWorldX: number, playerWorldZ: number): boolean {
    return this.findNearestChalkCubeInRange(playerWorldX, playerWorldZ) >= 0;
  }

  chalkCue(playerWorldX: number, playerWorldZ: number): boolean {
    if (!this.isSeated() || !this.matchState || this.localSeat < 0) return false;
    const cubeIndex = this.findNearestChalkCubeInRange(playerWorldX, playerWorldZ);
    if (cubeIndex < 0) return false;
    this.chalkCooldownUntilMs = performance.now() + 920;
    const pl = this.matchState.players[this.localSeat];
    if (!pl) return false;
    pl.chalkCharges = MAX_CHALK_CHARGES;
    pl.noChalkStreak = 0;
    if (this.matchState.activePlayerIndex === this.localSeat) {
      this.matchState.chalkRemaining = MAX_CHALK_CHARGES;
    }
    const res = applyChalkCubeUse(this.matchState.gameMode, this.matchState.chalkSpots, cubeIndex);
    this.matchState.chalkSpots = res.nextSpots;
    this.matchState.chalkSpot = { ...res.nextSpots[0] };
    this.cb.sounds?.onChalk?.();
    this.cb.onChalkFeedback?.(this.activeTableIndex, res.usedIndex, res.fromSpot, res.nextSpot);
    this.cb.onSendChalk?.(this.activeTableIndex, res.usedIndex, res.nextSpot);
    this.cb.onStateChanged();
    return true;
  }

  applyRemoteChalk(
    tableIndex: number,
    seat: number,
    cubeIndex = 0,
    nextSpot?: ChalkSpot | null
  ): { cubeIndex: number; fromSpot: ChalkSpot; nextSpot: ChalkSpot } | null {
    if (tableIndex !== this.activeTableIndex || !this.matchState) return null;
    const pl = this.matchState.players[seat];
    if (pl) {
      pl.chalkCharges = MAX_CHALK_CHARGES;
      pl.noChalkStreak = 0;
    }
    if (this.matchState.activePlayerIndex === seat) {
      this.matchState.chalkRemaining = MAX_CHALK_CHARGES;
    }
    let result: { cubeIndex: number; fromSpot: ChalkSpot; nextSpot: ChalkSpot } | null = null;
    if (nextSpot) {
      const idx = cubeIndex === 1 ? 1 : 0;
      const spots = ensureTwoChalkSpots(this.matchState.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot);
      const fromSpot = { ...spots[idx] };
      spots[idx] = { ...nextSpot };
      this.matchState.chalkSpots = spots;
      this.matchState.chalkSpot = { ...spots[0] };
      result = { cubeIndex: idx, fromSpot, nextSpot: { ...nextSpot } };
    }
    this.cb.onStateChanged();
    return result;
  }

  private resetShotClock() {
    if (!this.matchState || this.matchState.matchMode === 'practice' || this.matchState.gameOver) {
      this.shotClockRemaining = null;
      this.lastClockTickSec = -1;
      this.cb.onClockUpdate?.(null);
      return;
    }
    this.shotClockRemaining = SHOT_CLOCK_MAX_SEC;
    this.lastClockTickSec = -1;
    this.cb.onClockUpdate?.(this.shotClockRemaining);
  }

  startOrSyncTable(tbl: HallTableSummary, seatIdx: number, localCue: CueId, forceFreshRack = false) {
    const matchKey = `${tbl.index}:${tbl.status}:${tbl.matchNum ?? 0}:${tbl.gameMode}:${tbl.assistLevel}:${tbl.targetScore}:${tbl.chalkEnabled ? 1 : 0}:${tbl.players.map((p) => p.cid || p.name).join(',')}`;
    // Idempotent guard: avoid double-reset when both hall_table_joined and hall_table_start arrive for the same match
    if (forceFreshRack && matchKey === this.lastSyncedMatchKey && this.activeTableIndex === tbl.index && this.matchState && !this.matchState.gameOver) {
      this.localSeat = seatIdx;
      this.setCueModel(localCue);
      return;
    }
    this.lastSyncedMatchKey = matchKey;

    if (this.activeTableIndex >= 0 && this.activeTableIndex !== tbl.index) {
      this.sims.delete(this.activeTableIndex);
      this.remoteStrikeAnims.delete(this.activeTableIndex);
    }
    this.activeTableIndex = tbl.index;
    this.localSeat = seatIdx;
    this.setCueModel(localCue);
    this.sims.delete(tbl.index);
    this.strikeAnim = null;
    this.remoteStrikeAnims.delete(tbl.index);
    this.pendingRemoteSettle = null;
    this.lastSettledShotSeq = 0;
    this.isCharging = false;
    this.chargePower = 0.05;
    this.currentPullbackNorm = 0;
    this.currentThrustNorm = 0;
    this.lastWorldCue = null;
    this.smoothFollowInit = false;
    this.frozenShotStandPose = null;
    this.lastAimPreviewSig = '';

    const isSolo = tbl.status === 'solo' || tbl.players.length <= 1;
    const spec = createTableSpec(tbl.gameMode);
    this.spec = spec;

    const p1 = tbl.players[0];
    const p2 = tbl.players[1];
    const existingMs =
      !forceFreshRack && tbl.matchState && typeof tbl.matchState === 'object'
        ? (tbl.matchState as MatchState)
        : null;

    if (existingMs && existingMs.gameMode === tbl.gameMode && !isSolo && tbl.balls && tbl.balls.length > 0) {
      this.matchState = JSON.parse(JSON.stringify(existingMs)) as MatchState;
      this.balls = createInitialBalls(tbl.gameMode, spec);
      for (const cb of tbl.balls) {
        const b = this.balls.find((x) => x.id === cb.id);
        if (b) {
          this.resetBallToStatic(b, cb.x, cb.y, cb.z, Boolean(cb.pocketed));
        }
      }
    } else {
      this.balls = createInitialBalls(tbl.gameMode, spec);
      this.matchState = createInitialMatchState({
        gameMode: tbl.gameMode,
        matchMode: isSolo ? 'practice' : 'online',
        aiDifficulty: 'medium',
        assistLevel: tbl.assistLevel,
        strokeStyle: 'pullRelease',
        autoChalk: !tbl.chalkEnabled,
        p1Champion: (p1?.champion || 'redflame') as ChampionId,
        p2Champion: (p2?.champion || 'streetman') as ChampionId,
        p1Name: p1?.name || 'Cơ thủ 1',
        p2Name: p2?.name || 'Cơ thủ 2',
        targetScore: tbl.targetScore,
      });
      // Honor the Hall table's explicit chalkEnabled toggle even in solo practice
      this.matchState.autoChalk = !tbl.chalkEnabled;
      if (!isSolo) {
        this.matchState.activePlayerIndex = tbl.activePlayerIndex || 0;
      }
    }

    this.aimAngle = 0;
    this.elevationDeg = 5;
    this.cameraZoom = 1.0;
    this.placementTopView = false;
    this.peekUp = false;
    this.tipOffsetX = 0;
    this.tipOffsetY = 0;
    this.resetLiveCombo();
    const isCaromMode = tbl.gameMode === 'carom3c' || tbl.gameMode === 'libre';
    if (this.isChalkActive()) {
      const spots = ensureTwoChalkSpots(tbl.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot);
      this.matchState.chalkSpots = spots;
      this.matchState.chalkSpot = { ...spots[0] };
      this.cb.onSyncChalkSpots?.(tbl.index, isCaromMode, spots);
    } else {
      this.matchState.chalkSpots = [];
      this.matchState.chalkSpot = null;
      this.cb.onSyncChalkSpots?.(tbl.index, isCaromMode, null);
    }
    this.pointAimAtNearestObjectBall();
    this.aimMode = this.canLocalShoot();
    this.resetShotClock();
    this.cb.updateTableBalls(tbl.index, this.toCompactBalls(this.balls), tbl.gameMode, this.balls);
    this.cb.onStateChanged();
  }

  leaveTable() {
    if (this.activeTableIndex >= 0) {
      this.sims.delete(this.activeTableIndex);
      this.remoteStrikeAnims.delete(this.activeTableIndex);
    }
    this.activeTableIndex = -1;
    this.localSeat = -1;
    this.matchState = null;
    this.spec = null;
    this.balls = [];
    this.aimMode = false;
    this.placementTopView = false;
    this.peekUp = false;
    this.cameraZoom = 1.0;
    this.resetLiveCombo();
    this.shotClockRemaining = null;
    this.cb.onClockUpdate?.(null);
    this.isCharging = false;
    this.chargePower = 0.05;
    this.currentPullbackNorm = 0;
    this.currentThrustNorm = 0;
    this.lastWorldCue = null;
    this.strikeAnim = null;
    this.pendingRemoteSettle = null;
    this.lastSettledShotSeq = 0;
    this.lastSyncedMatchKey = '';
    this.frozenShotStandPose = null;
    this.lastAimPreviewSig = '';
    this.aimRoot.visible = false;
    this.cb.onStateChanged();
  }

  private resetLiveCombo() {
    this.liveComboCount = 0;
    this.liveComboShooterIdx = -1;
    this.liveComboCaromTriggered = false;
    this.liveComboCaromHitBalls.clear();
    this.liveComboCaromCushions = 0;
    this.liveComboPocketedThisShot.clear();
    this.liveComboMiscued = false;
    this.cb.onCombo?.(0);
  }

  private initShotComboTracker(shooterIdx: number, miscued: boolean) {
    if (this.liveComboShooterIdx !== shooterIdx) {
      this.liveComboShooterIdx = shooterIdx;
      this.liveComboCount = this.matchState?.players[shooterIdx]?.currentRun ?? 0;
    }
    this.liveComboCaromTriggered = false;
    this.liveComboCaromHitBalls.clear();
    this.liveComboCaromCushions = 0;
    this.liveComboPocketedThisShot.clear();
    this.liveComboMiscued = miscued;
    if (miscued) {
      this.liveComboCount = 0;
      this.cb.onCombo?.(0);
    }
  }

  private isLegalComboPocketBall(ballId: number, balls: BallState[]): boolean {
    if (!this.matchState || ballId <= 0) return false;
    const gm = this.matchState.gameMode;
    if (gm === 'pool9') return ballId >= 1 && ballId <= 9;
    if (gm === 'pool8') {
      const pl = this.matchState.players[this.matchState.activePlayerIndex];
      const grp = pl?.poolGroup ?? 'none';
      if (ballId === 8) {
        if (grp === 'solid') {
          return !balls.some((b) => b.id >= 1 && b.id <= 7 && !b.pocketed);
        }
        if (grp === 'stripe') {
          return !balls.some((b) => b.id >= 9 && b.id <= 15 && !b.pocketed);
        }
        return false;
      }
      if (grp === 'solid') return ballId >= 1 && ballId <= 7;
      if (grp === 'stripe') return ballId >= 9 && ballId <= 15;
      return ballId >= 1 && ballId <= 15;
    }
    return false;
  }

  private triggerLiveComboStep(delta = 1) {
    this.liveComboCount += delta;
    this.cb.onCombo?.(this.liveComboCount);
    this.cb.sounds?.onCombo?.(this.liveComboCount);
  }

  private pointAimAtNearestObjectBall() {
    if (!this.matchState || !this.spec) return;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId && !b.pocketed);
    if (!cue) return;
    const legalIds = new Set(
      getLegalTargetBallIds(this.matchState, this.balls, this.matchState.activePlayerIndex)
    );
    let bestD = Infinity;
    let bestBall: BallState | null = null;
    for (const b of this.balls) {
      if (b.id === cueId || b.pocketed || b.offTable || !legalIds.has(b.id)) continue;
      const d = Math.hypot(b.pos.x - cue.pos.x, b.pos.z - cue.pos.z);
      if (d > 0.04 && d < bestD) {
        bestD = d;
        bestBall = b;
      }
    }
    if (!bestBall) {
      for (const b of this.balls) {
        if (b.id === cueId || b.pocketed || b.offTable) continue;
        const d = Math.hypot(b.pos.x - cue.pos.x, b.pos.z - cue.pos.z);
        if (d > 0.04 && d < bestD) {
          bestD = d;
          bestBall = b;
        }
      }
    }
    if (bestBall) {
      this.aimAngle = Math.atan2(bestBall.pos.z - cue.pos.z, bestBall.pos.x - cue.pos.x);
    }
  }

  rotateAim(deltaRad: number, deltaElevDeg = 0) {
    this.aimAngle += deltaRad;
    if (deltaElevDeg !== 0) {
      this.elevationDeg = Math.max(4, Math.min(65, this.elevationDeg + deltaElevDeg));
    }
  }

  adjustZoom(deltaOrFactor: number, isPinchRatio = false) {
    if (isPinchRatio) {
      this.cameraZoom = Math.max(0.55, Math.min(1.55, this.cameraZoom * Math.pow(deltaOrFactor, 0.92)));
    } else {
      this.cameraZoom = Math.max(0.55, Math.min(1.55, this.cameraZoom + deltaOrFactor));
    }
  }

  resetTipOffset() {
    this.tipOffsetX = 0;
    this.tipOffsetY = 0;
    this.elevationDeg = 5;
  }

  togglePlacementTopView() {
    if (!this.matchState?.ballInHand) return;
    this.placementTopView = !this.placementTopView;
    this.cb.onStateChanged();
  }

  setCueTip(nx: number, ny: number) {
    const mag = Math.hypot(nx, ny);
    const maxR = 0.85;
    const s = mag > maxR ? maxR / mag : 1;
    this.tipOffsetX = nx * s;
    this.tipOffsetY = ny * s;
  }

  /**
   * Matches PlayerController.hitTestCueBallGrab: checks if a world point on the table bed
   * is close enough to the active cue ball to grab and drag it (vs dragging outside to rotate camera).
   */
  hitTestCueBallWorld(wx: number, wz: number, isTouch: boolean): { offsetX: number; offsetZ: number } | null {
    if (!this.isSeated() || !this.matchState || !this.spec || !this.matchState.ballInHand) return null;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue) return null;
    const loc = this.worldToLocal(this.activeTableIndex, this.matchState.gameMode, wx, wz);
    const grabRadius = isTouch ? 0.16 : 0.105;
    if (Math.hypot(loc.x - cue.pos.x, loc.z - cue.pos.z) <= grabRadius) {
      return { offsetX: cue.pos.x - loc.x, offsetZ: cue.pos.z - loc.z };
    }
    return null;
  }

  moveCueBallWorld(wx: number, wz: number, offsetX = 0, offsetZ = 0, commitSync = true): boolean {
    if (!this.isSeated() || !this.matchState || !this.spec || !this.matchState.ballInHand) return false;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue) return false;
    const loc = this.worldToLocal(this.activeTableIndex, this.matchState.gameMode, wx, wz);
    const resolved = clampAndResolveCueBallSpot(
      loc.x + offsetX,
      loc.z + offsetZ,
      cueId,
      this.balls,
      this.spec,
      this.matchState.ballInHandBehindHeadString,
      { x: cue.pos.x, z: cue.pos.z }
    );
    cue.pocketed = false;
    cue.offTable = false;
    cue.pos.x = resolved.x;
    cue.pos.z = resolved.z;
    cue.pos.y = this.spec.bedY + cue.radius;
    this.cb.updateTableBalls(this.activeTableIndex, this.toCompactBalls(this.balls), this.matchState.gameMode, this.balls);
    if (commitSync) {
      this.cb.onSendPlaceBall(this.activeTableIndex, resolved.x, resolved.z, cueId);
    }
    return resolved.valid;
  }

  confirmBallInHand() {
    if (!this.matchState || !this.matchState.ballInHand) return;
    this.matchState.ballInHand = false;
    this.placementTopView = false;
    this.matchState.phase = 'aiming';
    this.pointAimAtNearestObjectBall();
    this.cb.onStateChanged();
  }

  /** Exact same charge curve as PlayerController.ts: 1.25s up, 0.20s peak hold, 1.25s down (0.05..1.00) */
  private computeWallChargePower(nowMs = performance.now()): number {
    const elapsedSec = Math.max(0, (nowMs - this.chargeStartAt) / 1000);
    const upDur = 1.25;
    const peakHold = 0.2;
    const downDur = 1.25;
    const cycle = upDur + peakHold + downDur;
    const t = elapsedSec % cycle;
    let norm = 0;
    if (t <= upDur) {
      norm = t / upDur;
    } else if (t <= upDur + peakHold) {
      norm = 1;
    } else {
      norm = 1 - (t - upDur - peakHold) / downDur;
    }
    return 0.05 + Math.max(0, Math.min(1, norm)) * 0.95;
  }

  startCharge() {
    if (!this.canLocalShoot()) return;
    if (this.matchState?.ballInHand) {
      this.confirmBallInHand();
    }
    this.isCharging = true;
    this.chargeManual = false;
    this.chargeStartAt = performance.now();
    this.chargePower = 0.05;
    this.currentPullbackNorm = 0.05 * 0.85;
  }

  setManualChargePower(p: number) {
    if (!this.isCharging) return;
    this.chargeManual = true;
    this.chargePower = Math.max(0.05, Math.min(1, p));
    this.currentPullbackNorm = this.chargePower * 0.85;
  }

  cancelCharge() {
    this.isCharging = false;
    this.chargeManual = false;
    this.chargePower = 0.05;
    this.currentPullbackNorm = 0;
  }

  releaseCharge(): boolean {
    if (!this.isCharging) return false;
    const p = this.chargeManual ? this.chargePower : this.computeWallChargePower();
    this.isCharging = false;
    this.chargeManual = false;
    this.chargePower = 0.05;
    if (p < 0.04 || !this.canLocalShoot() || !this.matchState || !this.spec) {
      this.currentPullbackNorm = 0;
      return false;
    }
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue || cue.pocketed) return false;

    const chalkEnabled = this.isChalkActive();
    const chalkRoll = rollShotChalkMiscue(
      this.matchState,
      this.matchState.activePlayerIndex,
      this.tipOffsetX,
      this.tipOffsetY
    );

    const params: ShotParams = {
      cueBallId: cueId,
      aimAngle: this.aimAngle,
      power: Math.max(0.05, Math.min(1, p)),
      tipOffsetX: this.tipOffsetX,
      tipOffsetY: this.tipOffsetY,
      elevationDeg: this.elevationDeg,
      chalked: chalkRoll.chalked,
      autoChalk: !chalkEnabled,
      miscued: chalkRoll.miscued,
      miscueYawDelta: chalkRoll.miscueYawDelta,
      miscuePowerScale: chalkRoll.miscuePowerScale,
    };
    const ballsBefore = cloneBalls(this.balls);
    this.frozenShotStandPose = this.computeCurrentStandingPose();
    this.strikeAnim = {
      params,
      ballsBefore,
      anchorBall: { pos: { ...cue.pos }, radius: cue.radius },
      timer: 0,
      applied: false,
    };
    this.smoothFollowInit = false;
    this.matchState.phase = 'simulating';
    this.cb.onSendShot(this.activeTableIndex, params, ballsBefore);
    this.cb.onStateChanged();
    return true;
  }

  applyRemoteShot(
    tableIndex: number,
    mode: GameMode,
    params: ShotParams,
    ballsBefore: BallState[],
    shotSeq = 0
  ) {
    const cloned = cloneBalls(ballsBefore);
    const cue = cloned.find((b) => b.id === params.cueBallId);
    if (!cue) return;
    // Sync pre-shot balls immediately and play the exact matching backswing -> impact timing
    // so the opponent's 3D arm/cue strike animation hits the cue ball at the exact same instant!
    if (tableIndex === this.activeTableIndex) {
      this.balls = cloned;
      if (this.matchState) this.matchState.phase = 'simulating';
      this.smoothFollowInit = false;
      this.aimMode = false;
      this.pendingRemoteSettle = null;
      this.cancelCharge();
    }
    this.sims.delete(tableIndex);
    this.remoteStrikeAnims.set(tableIndex, {
      tableIndex,
      mode,
      params,
      ballsBefore: cloneBalls(ballsBefore),
      timer: 0,
      applied: false,
      shotSeq,
    });
    this.cb.updateTableBalls(tableIndex, this.toCompactBalls(cloned), mode, cloned);
    this.cb.onStateChanged();
  }

  applyRemotePlaceBall(tableIndex: number, x: number, z: number, cueBallId: number) {
    if (tableIndex !== this.activeTableIndex || !this.spec || !this.matchState) return;
    const cue = this.balls.find((b) => b.id === cueBallId);
    if (!cue) return;
    this.resetBallToStatic(cue, x, this.spec.bedY + cue.radius, z, false);
    this.lastAimPreviewSig = '';
    this.cb.updateTableBalls(tableIndex, this.toCompactBalls(this.balls), this.matchState.gameMode, this.balls);
  }

  applyRemoteTableUpdate(
    tbl: HallTableSummary,
    localCid?: string,
    meta?: { settled?: boolean; settledByCid?: string; shotSeq?: number; configChanged?: boolean }
  ) {
    if (tbl.index !== this.activeTableIndex || !this.matchState || !this.spec) return;
    if (localCid) {
      const idx = tbl.players.findIndex((p) => p.cid === localCid);
      if (idx >= 0) this.localSeat = idx;
    }
    const soloCfgDiff =
      tbl.status === 'solo' &&
      (tbl.assistLevel !== this.matchState.assistLevel ||
        tbl.targetScore !== this.matchState.targetScore ||
        Boolean(tbl.chalkEnabled) !== !this.matchState.autoChalk);
    if (meta?.configChanged || soloCfgDiff || tbl.gameMode !== this.matchState.gameMode) {
      this.startOrSyncTable(tbl, Math.max(0, this.localSeat), this.currentCueId, true);
      return;
    }
    if (tbl.status === 'solo' && this.matchState.matchMode !== 'practice') {
      this.startOrSyncTable(tbl, Math.max(0, this.localSeat), this.currentCueId, true);
      return;
    }
    if (tbl.status === 'playing' && this.matchState.matchMode === 'practice') {
      this.startOrSyncTable(tbl, Math.max(0, this.localSeat), this.currentCueId, true);
      return;
    }
    // Never interrupt an active simulation or jump balls on non-settled updates (e.g. callouts, metadata)
    if (!meta?.settled) {
      return;
    }
    // Ignore stale/duplicate settled updates and ignore our own echoed settled payload
    if (typeof meta.shotSeq === 'number' && meta.shotSeq > 0) {
      if (meta.shotSeq < this.lastSettledShotSeq) return;
      this.lastSettledShotSeq = meta.shotSeq;
    }
    if (meta.settledByCid && localCid && meta.settledByCid === localCid) {
      this.pendingRemoteSettle = null;
      return;
    }
    const activeSim = this.sims.get(tbl.index);
    if (tbl.matchState && typeof tbl.matchState === 'object' && !activeSim?.isLocalShooter) {
      const wasMyTurn = this.canLocalShoot();
      this.sims.delete(tbl.index);
      this.remoteStrikeAnims.delete(tbl.index);
      this.pendingRemoteSettle = null;
      this.frozenShotStandPose = null;
      this.matchState = JSON.parse(JSON.stringify(tbl.matchState)) as MatchState;
      if (Array.isArray(tbl.balls) && tbl.balls.length > 0) {
        for (const cb of tbl.balls) {
          const b = this.balls.find((x) => x.id === cb.id);
          if (b) {
            this.resetBallToStatic(b, cb.x, cb.y, cb.z, Boolean(cb.pocketed));
          }
        }
        this.cb.updateTableBalls(tbl.index, tbl.balls, tbl.gameMode, this.balls);
      }
      const isCaromSynced = tbl.gameMode === 'carom3c' || tbl.gameMode === 'libre';
      if (this.isChalkActive()) {
        const spots = ensureTwoChalkSpots(tbl.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot);
        this.matchState.chalkSpots = spots;
        this.matchState.chalkSpot = { ...spots[0] };
        this.cb.onSyncChalkSpots?.(tbl.index, isCaromSynced, spots);
      } else {
        this.matchState.chalkSpots = [];
        this.matchState.chalkSpot = null;
        this.cb.onSyncChalkSpots?.(tbl.index, isCaromSynced, null);
      }
      this.resetTipOffset();
      this.resetShotClock();
      this.lastAimPreviewSig = '';
      this.liveComboShooterIdx = this.matchState.activePlayerIndex;
      this.liveComboCount = this.matchState.players[this.matchState.activePlayerIndex]?.currentRun ?? 0;
      if (this.liveComboCount <= 0) this.cb.onCombo?.(0);
      if (!this.canLocalShoot()) {
        if (this.aimMode) {
          this.aimMode = false;
          this.cancelCharge();
          this.cb.onAutoExitAim?.();
        }
      } else {
        this.pointAimAtNearestObjectBall();
        if (!wasMyTurn || !this.aimMode) {
          this.aimMode = true;
          this.cb.onAutoEnterTurn?.();
        }
      }
      this.cb.onStateChanged();
    }
  }

  /**
   * Camera pose when seated & aiming/simulating:
   * - Keeps & refines the beloved smooth cue-ball follow camera during shot simulation!
   * - Supports Bird's-Eye Top View (`B`), Peek-Up (`Q`), Pro 1P Sightline, and Over-Shoulder 3P Aim!
   */
  getAimCameraPose(thirdPerson = false): { pos: T.Vector3; lookAt: T.Vector3 } | null {
    if (!this.isSeated() || !this.matchState || !this.spec) return null;
    const t = this.hall.tables[this.activeTableIndex];
    const mode = this.matchState.gameMode;
    const zoom = this.cameraZoom;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId && !b.pocketed) ?? this.balls[0];
    if (!cue) return null;
    const cueWorld = this.localToWorld(this.activeTableIndex, mode, cue.pos.x, cue.pos.y, cue.pos.z);
    const wDir = this.dirLocalToWorld(this.aimAngle);

    // 1. Elevated clear shot-observation view looking at table center (exact 1:1 parity with BilliardsScene.ts:1751)
    if (this.isSimulating()) {
      const localSim = this.sims.get(this.activeTableIndex);
      const simDir = localSim ? localSim.shotDirWorld : wDir;
      const stand = this.getStandingPose();
      const baseX = stand ? stand.x : cueWorld.x - simDir.x * 0.92;
      const baseZ = stand ? stand.z : cueWorld.z - simDir.z * 0.92;
      const simDist = (thirdPerson ? 1.35 : 0.95) * zoom;
      return {
        pos: new T.Vector3(
          baseX - simDir.x * simDist,
          (thirdPerson ? 2.18 : 2.02) * (0.82 + zoom * 0.18),
          baseZ - simDir.z * simDist
        ),
        lookAt: new T.Vector3(t.x, this.spec.bedY + 0.03, t.z),
      };
    }

    // 2. Elevated bird's-eye view for ball-in-hand placement (B key / Góc trên)
    if (this.placementTopView && this.matchState.ballInHand) {
      const topZoom = Math.max(0.75, Math.min(1.22, zoom));
      const sideOffset = this.hall.alongZ ? { x: 1.15 * topZoom, z: 0 } : { x: 0, z: 1.15 * topZoom };
      return {
        pos: new T.Vector3(t.x + sideOffset.x, 2.26 * topZoom, t.z + sideOffset.z),
        lookAt: new T.Vector3(t.x, this.spec.bedY + 0.02, t.z),
      };
    }

    // 3. Third-person over-shoulder aiming camera (matches BilliardsScene.ts:1721)
    if (thirdPerson) {
      const elevNorm = Math.max(0, Math.min(1, (this.elevationDeg - 5) / 60));
      const rightX = -wDir.z;
      const rightZ = wDir.x;
      const stand = this.getStandingPose();
      const baseX = stand ? stand.x : cueWorld.x - wDir.x * 0.85;
      const baseZ = stand ? stand.z : cueWorld.z - wDir.z * 0.85;
      const peekBoost = this.peekUp ? 0.34 : 0;
      const camBack = (1.38 + (this.peekUp ? 0.28 : 0)) * zoom - elevNorm * 0.22;
      return {
        pos: new T.Vector3(
          baseX - wDir.x * camBack + rightX * 0.34,
          1.56 + elevNorm * 0.38 + peekBoost + (zoom - 1) * 0.16,
          baseZ - wDir.z * camBack + rightZ * 0.34
        ),
        lookAt: new T.Vector3(
          cueWorld.x + wDir.x * (0.55 - elevNorm * 0.25),
          cueWorld.y + 0.06 - elevNorm * 0.03,
          cueWorld.z + wDir.z * (0.55 - elevNorm * 0.25)
        ),
      };
    }

    // 4. First-person pro aiming camera (matches BilliardsScene.ts:1736 including Q peekUp!)
    const elevNorm = Math.max(0, Math.min(1, (this.elevationDeg - 5) / 60));
    const elevBoost = Math.max(0, (this.elevationDeg - 5) * 0.0115);
    const baseBack = (this.peekUp ? 1.28 : 0.98) * zoom;
    const backDist = baseBack * (1 - elevNorm * 0.26);
    const heightOffset = (this.peekUp ? 0.62 : 0.24) * (0.8 + zoom * 0.2);
    const lookDist = (this.peekUp ? 1.2 : 0.85) * (1 - elevNorm * 0.52);
    return {
      pos: new T.Vector3(
        cueWorld.x - wDir.x * backDist,
        cueWorld.y + heightOffset + elevBoost,
        cueWorld.z - wDir.z * backDist
      ),
      lookAt: new T.Vector3(
        cueWorld.x + wDir.x * lookDist,
        cueWorld.y + (this.peekUp ? -0.04 : 0.015 - elevNorm * 0.025),
        cueWorld.z + wDir.z * lookDist
      ),
    };
  }

  getPullbackNorm(): number {
    return this.currentPullbackNorm;
  }

  getStrikeThrustNorm(): number {
    return this.currentThrustNorm;
  }

  private computeCurrentStandingPose(): { x: number; z: number; yaw: number } | null {
    if (!this.isSeated() || !this.matchState || !this.spec) return null;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId && !b.pocketed) ?? this.balls[0];
    if (!cue) return null;
    const cueWorld = this.localToWorld(
      this.activeTableIndex,
      this.matchState.gameMode,
      cue.pos.x,
      cue.pos.y,
      cue.pos.z
    );
    const wDir = this.dirLocalToWorld(this.aimAngle);
    const t = this.hall.tables[this.activeTableIndex];
    let sx = cueWorld.x - wDir.x * 0.92;
    let sz = cueWorld.z - wDir.z * 0.92;
    const padX = t.rx + 0.48;
    const padZ = t.rz + 0.48;
    if (Math.abs(sx - t.x) < padX && Math.abs(sz - t.z) < padZ) {
      const dx = sx - t.x;
      const dz = sz - t.z;
      if (padX - Math.abs(dx) < padZ - Math.abs(dz)) {
        sx = t.x + (dx >= 0 ? padX : -padX);
      } else {
        sz = t.z + (dz >= 0 ? padZ : -padZ);
      }
    }
    const yaw = Math.atan2(-wDir.x, -wDir.z);
    return { x: sx, z: sz, yaw };
  }

  getStandingPose(): { x: number; z: number; yaw: number } | null {
    if (this.isSimulating() && this.frozenShotStandPose) {
      return this.frozenShotStandPose;
    }
    return this.computeCurrentStandingPose();
  }

  public buildWorldCueLineForTable(
    tableIndex: number,
    mode: GameMode,
    ballPos: { x: number; y: number; z: number },
    radius: number,
    aimAngle: number,
    elevationDeg: number,
    tipOffsetX: number,
    tipOffsetY: number,
    travel: number
  ): WorldCueLine {
    const scale = this.tableScale(mode);
    const rScaled = radius * scale;
    const specBedY = 0.78;
    const physRestY = specBedY + radius;
    const ballCenterY = specBedY + rScaled + (ballPos.y - physRestY) * scale;
    const ballCenter = this.localToWorld(tableIndex, mode, ballPos.x, ballCenterY, ballPos.z);
    const wDir = this.dirLocalToWorld(aimAngle);
    const tilt = T.MathUtils.degToRad(elevationDeg);
    const buttDirWorld = new T.Vector3(
      -wDir.x * Math.cos(tilt),
      Math.sin(tilt),
      -wDir.z * Math.cos(tilt)
    );
    const lateral = T.MathUtils.clamp(tipOffsetX, -0.85, 0.85) * rScaled * 0.72;
    const vertical = T.MathUtils.clamp(tipOffsetY, -0.85, 0.85) * rScaled * 0.72;
    const depth = Math.sqrt(Math.max(0.00001, rScaled ** 2 - lateral ** 2 - vertical ** 2));
    const contact = new T.Vector3(
      ballCenter.x - wDir.x * depth - wDir.z * lateral,
      ballCenter.y + vertical,
      ballCenter.z - wDir.z * depth + wDir.x * lateral
    );
    const table = this.hall.tables[tableIndex];
    const spec = this.activeTableIndex === tableIndex && this.spec ? this.spec : createTableSpec(mode);
    return {
      table: poseTable(spec,table.x,table.z,scale,this.hall.alongZ),
      ballCenter,
      contact,
      buttDirWorld,
      tipWorld: contact.clone().addScaledVector(buttDirWorld, travel),
    };
  }

  private buildWorldCueLine(
    ballPos: { x: number; y: number; z: number },
    radius: number,
    mode: GameMode,
    aimAngle: number,
    elevationDeg: number,
    tipOffsetX: number,
    tipOffsetY: number,
    travel: number
  ): WorldCueLine {
    return this.buildWorldCueLineForTable(
      this.activeTableIndex,
      mode,
      ballPos,
      radius,
      aimAngle,
      elevationDeg,
      tipOffsetX,
      tipOffsetY,
      travel
    );
  }

  update(dt: number, bgCatchup = false) {
    // 0. 45s Shot Clock countdown during 1v1 online table turns (with 5s red tick alert!)
    if (
      this.isSeated() &&
      this.matchState &&
      this.matchState.matchMode !== 'practice' &&
      !this.matchState.gameOver &&
      !this.isSimulating() &&
      this.shotClockRemaining !== null
    ) {
      this.shotClockRemaining = Math.max(0, this.shotClockRemaining - dt);
      const ceilSec = Math.ceil(this.shotClockRemaining);
      if (ceilSec > 0 && ceilSec <= 5 && ceilSec !== this.lastClockTickSec) {
        this.lastClockTickSec = ceilSec;
        this.cb.sounds?.onClockTick?.(ceilSec);
      }
      const nowMs = performance.now();
      if (nowMs - this.lastClockUiPushAt >= 120) {
        this.lastClockUiPushAt = nowMs;
        this.cb.onClockUpdate?.(this.shotClockRemaining);
      }
      // If local player times out completely in 1v1, gently pass turn as foul (consistent with main game)
      if (this.shotClockRemaining <= 0 && this.canLocalShoot()) {
        this.matchState.activePlayerIndex =
          (this.matchState.activePlayerIndex + 1) % Math.max(1, this.matchState.players.length);
        this.matchState.ballInHand = this.matchState.gameMode === 'pool8' || this.matchState.gameMode === 'pool9';
        this.matchState.statusBanner = 'Hết thời gian lượt đánh — Chuyển lượt!';
        this.cb.sounds?.onFoul?.();
        this.resetLiveCombo();
        const scores = this.matchState.players.map((p) => p.score || 0);
        this.cb.onSendSettled(
          this.activeTableIndex,
          this.toCompactBalls(this.balls),
          scores,
          this.matchState.activePlayerIndex,
          this.matchState,
          { isTimeout: true }
        );
        this.resetShotClock();
        if (this.aimMode) {
          this.aimMode = false;
          this.cancelCharge();
          this.cb.onAutoExitAim?.();
        }
        this.cb.onStateChanged();
      }
    }

    // 1. Hold-to-charge power oscillation (exact PlayerController wall-clock curve)
    if (this.isCharging) {
      if (!this.chargeManual) {
        this.chargePower = this.computeWallChargePower();
      }
      this.currentPullbackNorm = this.chargePower * 0.85;
      this.currentThrustNorm = 0;
    } else if (!this.strikeAnim) {
      this.currentPullbackNorm += (0 - this.currentPullbackNorm) * Math.min(1, 14 * dt);
      this.currentThrustNorm += (0 - this.currentThrustNorm) * Math.min(1, 14 * dt);
    }

    // 2. Native CueStroke sampleStroke() forward strike animation -> launches 240Hz physics on exact impact!
    if (this.strikeAnim && this.matchState && this.spec) {
      this.strikeAnim.timer += dt;
      const stroke = sampleStroke(this.strikeAnim.timer, this.strikeAnim.params.power);
      this.currentPullbackNorm = stroke.pullback;
      this.currentThrustNorm = stroke.thrust;
      if (stroke.hit && !this.strikeAnim.applied) {
        this.strikeAnim.applied = true;
        const { params, ballsBefore } = this.strikeAnim;
        const cue = this.balls.find((b) => b.id === params.cueBallId);
        if (cue) {
          const res = applyCueStrike(this.balls, this.spec, params);
          this.cb.sounds?.onCueStrike?.(params.power);
          this.initShotComboTracker(this.matchState.activePlayerIndex, res.miscued);
          this.sims.set(this.activeTableIndex, {
            tableIndex: this.activeTableIndex,
            spec: this.spec,
            balls: this.balls,
            prevBalls: cloneBalls(this.balls),
            interpBalls: cloneBalls(this.balls),
            ballsBefore,
            recorder: new ShotRecorder(params.cueBallId, res.miscued),
            accum: 0,
            elapsed: 0,
            isLocalShooter: true,
            mode: this.matchState.gameMode,
            shotDirWorld: this.dirLocalToWorld(params.aimAngle),
            cueBallId: params.cueBallId,
            shotSeq: 0,
          });
        }
      }
      if (stroke.done) {
        this.strikeAnim = null;
        this.currentPullbackNorm = 0;
        this.currentThrustNorm = 0;
      }
    }

    // 2b. Remote CueStroke forward animation per table -> launches synchronized 240Hz physics on exact impact!
    for (const [tIdx, anim] of [...this.remoteStrikeAnims.entries()]) {
      anim.timer += dt;
      const stroke = sampleStroke(anim.timer, anim.params.power);
      if (stroke.hit && !anim.applied) {
        anim.applied = true;
        const { tableIndex, mode, params, ballsBefore, shotSeq } = anim;
        const spec = createTableSpec(mode);
        const cloned = cloneBalls(ballsBefore);
        const res = applyCueStrike(cloned, spec, params);
        this.cb.sounds?.onCueStrike?.(params.power);
        if (tableIndex === this.activeTableIndex) {
          this.balls = cloned;
          if (this.matchState) {
            this.matchState.phase = 'simulating';
            this.initShotComboTracker(this.matchState.activePlayerIndex, res.miscued);
          }
          this.smoothFollowInit = false;
        }
        this.sims.set(tableIndex, {
          tableIndex,
          spec,
          balls: cloned,
          prevBalls: cloneBalls(cloned),
          interpBalls: cloneBalls(cloned),
          ballsBefore: cloneBalls(ballsBefore),
          recorder: new ShotRecorder(params.cueBallId, res.miscued),
          accum: 0,
          elapsed: 0,
          isLocalShooter: false,
          mode,
          shotDirWorld: this.dirLocalToWorld(params.aimAngle),
          cueBallId: params.cueBallId,
          shotSeq,
        });
      }
      if (stroke.done) {
        this.remoteStrikeAnims.delete(tIdx);
      }
    }

    // 3. Deterministic 240Hz Physics Step per table with 60–144Hz interpolated visual positions & quaternions!
    const maxSteps = bgCatchup ? 96 : 16;
    const stepDt = bgCatchup ? Math.min(0.4, dt) : Math.min(0.05, dt);
    for (const [tIdx, s] of [...this.sims.entries()]) {
      s.accum += stepDt;
      let steps = 0;
      while (s.accum >= FIXED_PHYSICS_DT && steps < maxSteps) {
        this.copyBallsInto(s.prevBalls, s.balls);
        stepPhysicsSubstep(s.balls, s.spec, s.recorder, {
          onBallHit: (a, b, spd) => {
            if (!bgCatchup && spd > 0.12) this.cb.sounds?.onBallHit?.(spd);
            if (
              !bgCatchup &&
              s.tableIndex === this.activeTableIndex &&
              this.matchState &&
              !this.liveComboMiscued &&
              !this.liveComboCaromTriggered &&
              (s.mode === 'carom3c' || s.mode === 'libre')
            ) {
              const cueId = s.cueBallId;
              if (a === cueId && b !== cueId) this.liveComboCaromHitBalls.add(b);
              else if (b === cueId && a !== cueId) this.liveComboCaromHitBalls.add(a);
              if (this.liveComboCaromHitBalls.size >= 2) {
                const validCarom =
                  s.mode === 'libre' ||
                  s.recorder.cushionsBeforeSecondBall >= 3 ||
                  this.liveComboCaromCushions >= 3;
                if (validCarom) {
                  this.liveComboCaromTriggered = true;
                  this.triggerLiveComboStep(1);
                }
              }
            }
          },
          onCushionHit: (ballId, _rail, spd) => {
            if (!bgCatchup && spd > 0.12) this.cb.sounds?.onCushionHit?.(spd);
            if (
              !bgCatchup &&
              s.tableIndex === this.activeTableIndex &&
              ballId === s.cueBallId &&
              this.liveComboCaromHitBalls.size < 2
            ) {
              this.liveComboCaromCushions += 1;
            }
          },
          onPocketDrop: (ballId, _p, spd) => {
            if (!bgCatchup && spd > 0.12) this.cb.sounds?.onPocketDrop?.(spd);
            if (
              !bgCatchup &&
              s.tableIndex === this.activeTableIndex &&
              this.matchState &&
              !this.liveComboMiscued &&
              (s.mode === 'pool8' || s.mode === 'pool9') &&
              !this.liveComboPocketedThisShot.has(ballId)
            ) {
              this.liveComboPocketedThisShot.add(ballId);
              if (ballId === 0) {
                this.liveComboCount = 0;
                this.cb.onCombo?.(0);
              } else if (this.isLegalComboPocketBall(ballId, s.balls)) {
                this.triggerLiveComboStep(1);
              }
            }
          },
        });
        s.accum -= FIXED_PHYSICS_DT;
        s.elapsed += FIXED_PHYSICS_DT;
        steps++;
      }
      if (!bgCatchup) {
        const interpAlpha = Math.min(1, s.accum / FIXED_PHYSICS_DT);
        this.interpolateBalls(s.prevBalls, s.balls, s.interpBalls, interpAlpha);
        this.cb.updateTableBalls(s.tableIndex, undefined, s.mode, s.interpBalls);
      }

      if (!areBallsMoving(s.balls) || s.elapsed > 14) {
        this.sims.delete(tIdx);
        this.strikeAnim = s.isLocalShooter ? null : this.strikeAnim;
        if (s.tableIndex === this.activeTableIndex) {
          this.smoothFollowInit = false;
          this.frozenShotStandPose = null;
        }
        if (s.isLocalShooter && this.matchState && this.spec && s.tableIndex === this.activeTableIndex) {
          const outcome = s.recorder.toOutcome();
          const shooterIdx = this.matchState.activePlayerIndex;
          const prevFouls = this.matchState.players[shooterIdx]?.fouls ?? 0;
          evaluateShotRules(this.matchState, s.balls, outcome, this.spec, s.ballsBefore);
          const afterFouls = this.matchState.players[shooterIdx]?.fouls ?? 0;
          const isFoul = outcome.cueScratched || outcome.cueJumpedOff || outcome.miscued || afterFouls > prevFouls;
          if (isFoul) {
            this.cb.sounds?.onFoul?.();
            this.liveComboCount = 0;
            this.cb.onCombo?.(0);
          } else {
            const shooterAfter = this.matchState.players[shooterIdx];
            if (!shooterAfter || shooterAfter.currentRun <= 0 || outcome.miscued) {
              this.liveComboCount = 0;
              this.cb.onCombo?.(0);
            } else {
              this.liveComboCount = shooterAfter.currentRun;
            }
          }
          // Solo Practice auto-respots scratched cue ball & auto re-racks when cleared
          if (this.matchState.matchMode === 'practice') {
            this.matchState.activePlayerIndex = 0;
            const cueId = getActiveCueBallId(this.matchState);
            const cue = s.balls.find((b) => b.id === cueId);
            if (cue && (cue.pocketed || cue.offTable)) {
              const safe = findSafeBallSpot(this.spec.headStringX, 0, cueId, s.balls, this.spec);
              cue.pocketed = false;
              cue.offTable = false;
              cue.pos.x = safe.x;
              cue.pos.z = safe.z;
              cue.pos.y = this.spec.bedY + cue.radius;
              this.matchState.ballInHand = false;
            }
            if (this.matchState.gameOver) {
              this.matchState.gameOver = false;
              this.matchState.phase = 'aiming';
              this.balls = createInitialBalls(this.matchState.gameMode, this.spec);
            }
          }
          const finalCompact = this.toCompactBalls(this.balls);
          this.cb.updateTableBalls(this.activeTableIndex, finalCompact, this.matchState.gameMode, this.balls);
          const scores = this.matchState.players.map((p) => p.score || 0);
          this.cb.onSendSettled(
            this.activeTableIndex,
            finalCompact,
            scores,
            this.matchState.activePlayerIndex,
            this.matchState
          );
          this.resetTipOffset();
          this.resetShotClock();
          if (this.canLocalShoot()) {
            this.pointAimAtNearestObjectBall();
          } else if (this.aimMode) {
            this.aimMode = false;
            this.cancelCharge();
            this.cb.onAutoExitAim?.();
          }
          this.cb.onStateChanged();
        } else if (!s.isLocalShooter && s.tableIndex === this.activeTableIndex && this.isSeated()) {
          // Arm fallback watchdog in case shooter lagged out or hall_table_settled packet was lost
          this.pendingRemoteSettle = {
            tableIndex: s.tableIndex,
            shotSeq: s.shotSeq,
            balls: cloneBalls(s.balls),
            ballsBefore: cloneBalls(s.ballsBefore),
            outcome: s.recorder.toOutcome(),
            waitSec: 0,
          };
        }
      }
    }

    // 3b. Watchdog: if opponent's hall_table_settled never arrived 2.8s after balls stopped, settle deterministically
    if (this.pendingRemoteSettle && this.matchState && this.spec && this.pendingRemoteSettle.tableIndex === this.activeTableIndex) {
      this.pendingRemoteSettle.waitSec += dt;
      if (this.pendingRemoteSettle.waitSec >= 2.8) {
        const pending = this.pendingRemoteSettle;
        this.pendingRemoteSettle = null;
        this.frozenShotStandPose = null;
        this.balls = cloneBalls(pending.balls);
        evaluateShotRules(this.matchState, this.balls, pending.outcome, this.spec, pending.ballsBefore);
        const finalCompact = this.toCompactBalls(this.balls);
        this.cb.updateTableBalls(this.activeTableIndex, finalCompact, this.matchState.gameMode, this.balls);
        const scores = this.matchState.players.map((p) => p.score || 0);
        this.cb.onSendSettled(
          this.activeTableIndex,
          finalCompact,
          scores,
          this.matchState.activePlayerIndex,
          this.matchState,
          { fallback: true, shotSeq: pending.shotSeq }
        );
        this.resetTipOffset();
        this.resetShotClock();
        this.lastAimPreviewSig = '';
        if (this.canLocalShoot()) {
          this.pointAimAtNearestObjectBall();
          if (!this.aimMode) {
            this.aimMode = true;
            this.cb.onAutoEnterTurn?.();
          }
        } else if (this.aimMode) {
          this.aimMode = false;
          this.cancelCharge();
          this.cb.onAutoExitAim?.();
        }
        this.cb.onStateChanged();
      }
    }

    if (bgCatchup) return;

    // 4. Update 3D Aim Cue Stick, WorldCueLine & Native BilliardsScene Aim Guides
    const showAim =
      this.isSeated() &&
      this.aimMode &&
      this.matchState !== null &&
      this.spec !== null &&
      !this.matchState.gameOver &&
      (this.canLocalShoot() || this.strikeAnim !== null);

    this.aimRoot.visible = showAim;
    if (!showAim || !this.matchState || !this.spec) {
      this.lastWorldCue = null;
      return;
    }

    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId && !b.pocketed);
    if (!cue) {
      this.aimRoot.visible = false;
      this.lastWorldCue = null;
      return;
    }

    const mode = this.matchState.gameMode;
    const travel = cueTravel(this.currentPullbackNorm, this.currentThrustNorm);
    const strokeAnchor = this.strikeAnim?.anchorBall ?? cue;
    const activeAimAngle = this.strikeAnim ? this.strikeAnim.params.aimAngle : this.aimAngle;
    const activeElev = this.strikeAnim ? this.strikeAnim.params.elevationDeg : this.elevationDeg;
    const activeTipX = this.strikeAnim ? this.strikeAnim.params.tipOffsetX : this.tipOffsetX;
    const activeTipY = this.strikeAnim ? this.strikeAnim.params.tipOffsetY : this.tipOffsetY;

    const worldLine = this.buildWorldCueLine(
      strokeAnchor.pos,
      strokeAnchor.radius,
      mode,
      activeAimAngle,
      activeElev,
      activeTipX,
      activeTipY,
      travel
    );
    this.lastWorldCue = worldLine;

    this.cueHolder.position.copy(worldLine.tipWorld);
    if (this.currentCueId === 'angler' || this.currentCueId === 'phonglon') {
      orientCue(this.cueHolder.quaternion, worldLine.buttDirWorld, this.currentCueId);
    } else {
      this.cueHolder.quaternion.setFromUnitVectors(this.zAxis, worldLine.buttDirWorld);
    }
    if (this.cueMesh) {
      this.cueMesh.visible = this.standaloneCueAllowed;
      if (this.cueMesh.visible) {
        updateCueEffects(
          this.cueMesh,
          this.currentCueId,
          performance.now(),
          false,
          this.currentPullbackNorm,
          this.currentThrustNorm
        );
      }
    }

    // Ball-in-hand placement ring & headstring guide (exact BilliardsScene.ts:1212-1228 parity!)
    const bedLineY = this.spec.bedY + 0.006;
    if (this.matchState.ballInHand && !this.strikeAnim) {
      const cw = this.localToWorld(this.activeTableIndex, mode, cue.pos.x, bedLineY, cue.pos.z);
      this.placeRingMesh.position.copy(cw);
      this.placeRingMesh.visible = true;
      if (this.matchState.ballInHandBehindHeadString) {
        this.setLinePoints(this.headStringGeo, [
          this.localToWorld(this.activeTableIndex, mode, this.spec.headStringX, bedLineY, -this.spec.halfWidth + 0.01),
          this.localToWorld(this.activeTableIndex, mode, this.spec.headStringX, bedLineY, this.spec.halfWidth - 0.01),
        ]);
        this.headStringMesh.visible = true;
      } else {
        this.headStringMesh.visible = false;
      }
    } else {
      this.placeRingMesh.visible = false;
      this.headStringMesh.visible = false;
    }

    // Aim Preview Lines & Ghost Ball (1:1 BilliardsScene.ts:1230-1286!)
    const assist = this.matchState.assistLevel;
    const showGuide = assist !== 'realistic' && !this.strikeAnim;
    if (!showGuide) {
      this.cueLineMesh.visible = false;
      this.targetLineMesh.visible = false;
      this.deflectLineMesh.visible = false;
      this.ghostMesh.visible = false;
      this.ringMesh.visible = false;
      return;
    }

    const previewPower = Math.max(0.25, this.chargePower || 0.45);
    const previewChalked = !this.isChalkActive() || this.getLocalChalkCharges() > 0;
    let ballSum = 0;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      ballSum += (b.id + 1) * (b.pocketed ? 1000 : b.pos.x * 31 + b.pos.z * 17);
    }
    const aimSig = `${this.activeTableIndex}|${mode}|${cueId}|${assist}|${previewChalked ? 1 : 0}|${this.aimAngle.toFixed(5)}|${this.elevationDeg.toFixed(2)}|${this.tipOffsetX.toFixed(3)}|${this.tipOffsetY.toFixed(3)}|${previewPower.toFixed(3)}|${ballSum.toFixed(4)}`;
    if (aimSig === this.lastAimPreviewSig) {
      return;
    }
    this.lastAimPreviewSig = aimSig;

    const preview = computeAimPreview(
      this.balls,
      this.spec,
      {
        cueBallId: cueId,
        aimAngle: this.aimAngle,
        power: previewPower,
        tipOffsetX: this.tipOffsetX,
        tipOffsetY: this.tipOffsetY,
        elevationDeg: this.elevationDeg,
        chalked: previewChalked,
        autoChalk: !this.isChalkActive(),
      },
      assist === 'full'
    );

    const lineY = this.spec.bedY + cue.radius * this.tableScale(mode);
    if (preview.cuePath.length >= 2) {
      const pts = preview.cuePath.map((p) => this.localToWorld(this.activeTableIndex, mode, p.x, lineY, p.z));
      if (assist === 'short' && pts.length >= 2) {
        const dx = pts[1].x - pts[0].x;
        const dz = pts[1].z - pts[0].z;
        const d = Math.hypot(dx, dz);
        if (d > 0.45) {
          const sc = 0.45 / d;
          pts[1] = new T.Vector3(pts[0].x + dx * sc, lineY, pts[0].z + dz * sc);
        }
        pts.length = 2;
      }
      this.setLinePoints(this.cueLineGeo, pts);
      this.cueLineMesh.visible = true;
    } else {
      this.cueLineMesh.visible = false;
    }

    if (assist === 'full' && preview.ghostPos) {
      const rScaled = cue.radius * this.tableScale(mode);
      const gw = this.localToWorld(this.activeTableIndex, mode, preview.ghostPos.x, this.spec.bedY + rScaled, preview.ghostPos.z);
      this.ghostMesh.position.copy(gw);
      this.ghostMesh.scale.setScalar(rScaled / 0.0285);
      this.ghostMesh.visible = true;
      this.ringMesh.position.set(gw.x, bedLineY, gw.z);
      this.ringMesh.visible = true;
    } else {
      this.ghostMesh.visible = false;
      this.ringMesh.visible = false;
    }

    if (assist === 'full' && preview.targetPath.length >= 2) {
      const tPts = preview.targetPath.map((p) => this.localToWorld(this.activeTableIndex, mode, p.x, lineY, p.z));
      this.setLinePoints(this.targetLineGeo, tPts);
      this.targetLineMesh.visible = true;
    } else {
      this.targetLineMesh.visible = false;
    }

    if (assist === 'full' && preview.cueDeflectPath.length >= 2) {
      const dPts = preview.cueDeflectPath.map((p) => this.localToWorld(this.activeTableIndex, mode, p.x, lineY, p.z));
      this.setLinePoints(this.deflectLineGeo, dPts);
      this.deflectLineMesh.visible = true;
    } else {
      this.deflectLineMesh.visible = false;
    }
  }

  dispose() {
    this.aimRoot.removeFromParent();
    this.cueLineGeo.dispose();
    this.cueLineMat.dispose();
    this.targetLineGeo.dispose();
    this.targetLineMat.dispose();
    this.deflectLineGeo.dispose();
    this.deflectLineMat.dispose();
    this.headStringGeo.dispose();
    this.headStringMat.dispose();
    this.ghostGeo.dispose();
    this.ghostMat.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.placeRingGeo.dispose();
    this.placeRingMat.dispose();
  }
}
