import { AvatarTracks, avatarInterval } from './network/AvatarTracks';
import { CAROM_OFFSET } from './physics/TableDimensions';
import { canShowOnlineAim, captureStroke, cueLine, cueTravel, sampleStroke, strokeImpactTime } from './scene/CueStroke';
import './styles.css';
import { installGameViewport } from './ui/GameViewport';
import { chooseAIBallPlacement, computeAIShot } from './ai/BilliardsAI';
import { SoundEngine } from './audio/SoundEngine';
import { PlayerController } from './controls/PlayerController';
import { MultiplayerManager } from './network/MultiplayerManager';
import { ProfileManager } from './network/ProfileManager';
import { VoiceManager } from './network/VoiceManager';
import {
  FIXED_PHYSICS_DT,
  ShotRecorder,
  applyCueStrike,
  areBallsMoving,
  cloneBalls,
  createInitialBalls,
  createTableSpec,
   type PhysicsCallbacks,
  stepPhysics,
  stepPhysicsSubstep,
} from './physics/BilliardsPhysics';
import {
  clampAvatarPosition,
  computeStandingPosBehindCueBall,
  computeTableSafeWalkWaypoints,
  advanceAIWalk,
  type AIWalk,
  getDefaultSpawnPositions,
} from './physics/TableCollision';
import {
  MAX_CHALK_CHARGES,
  applyChalkCubeUse,
  createInitialMatchState,
  ensureTwoChalkSpots,
  evaluateShotRules,
  findSafeBallSpot,
  getActiveCueBallId,
  getLegalTargetBallIds,
  isChalkMechanismEnabled,
  isValidBallPlacement,
  pickInitialChalkRailSpots,
  respotBall,
  rollShotChalkMiscue,
} from './rules/GameRules';
import { BilliardsScene } from './scene/BilliardsScene';
import { distanceToSofa, getSofaSeatPose, pickNearestFreeSofaSeat } from './scene/MapConfig';
import type { ActiveEmotePose } from './assets/MixamoRetargeter';
import {
  CHAMPIONS,
  normalizeMapId,
  type BallState,
  type ChampionId,
  type EmoteId,
  type LiveBallTuple,
  type MapId,
  type MatchConfig,
  type MatchState,
  type NetPacket,
  type RemoteAvatarState,
  type ShotParams,
  type SpectatorProfile,
  type TableSpec,
} from './types/game';
import { GameHUD } from './ui/GameHUD';
import { MenuOverlay } from './ui/MenuOverlay';
import { applyGraphicsSettings } from './perf/GraphicsSettings';
import { initI18n } from './i18n';

function angleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

interface TickBallSnap {
  id: number;
  x: number;
  y: number;
  z: number;
  pocketed: boolean;
}

const SHOT_CLOCK_SECONDS = 45;
const SHOT_CLOCK_EXTENSION_SECONDS = 15;

interface ReplayRecord {
  ballsBefore: BallState[];
  params: ShotParams;
}

interface ActiveReplaySession {
  savedLiveBalls: BallState[];
  balls: BallState[];
  prevBalls: BallState[];
  accumulator: number;
  speed: 0.5 | 1;
  holdTimer: number;
}

class BilliardsGameApp {
  private canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private hudRoot = document.getElementById('hud-root') as HTMLElement;
  private menuRoot = document.getElementById('menu-root') as HTMLElement;

  private sound = new SoundEngine();
  private scene3d = new BilliardsScene(this.canvas);
  private ctrl!: PlayerController;
  private hud!: GameHUD;
  private menu!: MenuOverlay;
  private net!: MultiplayerManager;
  private voice!: VoiceManager;
  private profileMgr = new ProfileManager();
  private currentMatchId = '';
  private currentMatchRecorded = false;

  private spec: TableSpec = createTableSpec('pool8');
  private balls: BallState[] = [];
  private ballsBeforeShot: BallState[] = [];
  private matchState!: MatchState;
  private undoStack: Array<{ balls: BallState[]; match: MatchState }> = [];

  // Competitive HUD state: 45s Shot Clock (+15s once/rack), Quick-Chat throttle & 240Hz Instant Replay
  private shotClockRemaining = SHOT_CLOCK_SECONDS;
  private shotClockTurnKey = '';
  private lastShotClockTickSec = -1;
  private liveComboCount = 0;
  private liveComboShooterIdx = -1;
  private liveComboCaromTriggered = false;
  private liveComboCaromHitBalls = new Set<number>();
  private liveComboCaromCushions = 0;
  private liveComboMiscued = false;
  private liveComboPocketedThisShot = new Set<number>();
  private clockExtensionsUsed = new Set<number>();
  private lastQuickChatAt = 0;
  private aiChatReplyTimer: number | null = null;
  private lastPlaceSyncAt = 0;
  private dragCamAnchorPos: { x: number; y: number; z: number } | null = null;
  private lastTelemetrySyncAt = 0;
  private lastShotRecord: ReplayRecord | null = null;
  private activeReplay: ActiveReplaySession | null = null;

  private shotRecorder: ShotRecorder | null = null;
  private simulatingElapsed = 0;
  private guestPostStopElapsed = 0;
  private lastResyncReqAt = 0;
  private resyncApplying = false;
  private inMenu = true;
  private staticMenuBgKey = '';
  private mapPreviewSeq = 0;
  private mapOrbitBoost = 0;
  private mapTransitionVeil = document.getElementById('map-transition-veil');
  private orbit = .6;
  private localPlayerIndex = 0;
  private isSpectator = false;
  private localSpectatorId = '';
  private spectatorProfiles: SpectatorProfile[] = [];
  private spectatorPoses = new Map<string, RemoteAvatarState>();
  private spectatorEmotes = new Map<string, { id: EmoteId; timer: number; duration: number }>();
  private seatEmotes = new Map<number, { id: EmoteId; timer: number; duration: number }>();
  private remotePoses = new Map<number, RemoteAvatarState>();
  private showGuides = true;

  // Full 3-phase Cue Stroke Animation: backswing -> forward thrust -> follow-through
  private strikeAnim: {
    active: boolean;
    shotId: number;
    shooterIsLocal: boolean;
    params: ShotParams;
    timer: number;
    timeScale: number;
    catchupTicks: number;
    anchor: Pick<BallState, 'pos' | 'radius'>;
    applied: boolean;
  } | null = null;

  private localStrikeThrust = 0;

  // Deterministic 240Hz fixed-timestep accumulator + same-tick reconciliation ring buffer
  private physAccumulator = 0;
  private prevSimBalls: BallState[] | null = null;
  private shotSeq = 0;
  private activeShotId = 0;
  private currentShotTick = 0;
  private shotTickHistory = new Map<number, TickBallSnap[]>();
  private ballVisualOffsets = new Map<number, { x: number; z: number }>();

  // Frozen pre-shot cue ball anchor so camera & cue stick NEVER fly after the moving cue ball
  private shotAnchorPos: { x: number; y: number; z: number } | null = null;
  private shotAnchorAngle = 0;

  // Opponent (AI or Remote) visual champion state (always outside wooden table rails!)
  private oppVisual = {
    x: 2.14,
    z: -1.35,
    yaw: Math.atan2(2.14, -1.35),
    speed: 0,
    mode: 'idle' as 'idle' | 'walk' | 'aim' | 'sit',
    pullback: 0,
    strikeThrust: 0,
    elevationDeg: 5,
    aimAngle: Math.PI,
  };

  private remoteTip = { tipOffsetX: 0, tipOffsetY: 0 };
  private readonly playerTracks = new AvatarTracks<number>();
  private readonly viewerTracks = new AvatarTracks<string>();
  private lastSentWalkDirection: number | null = null;

  private avatarSendSeq = 0;
  private lastSentAvatarState = {
    pitch: 0,
    lookYaw: 0,
    x: 0,
    z: 0,
    yaw: 0,
    aimAngle: 0,
    tipX: 0,
    tipY: 0,
    elevationDeg: 5,
    pullback: 0,
  };

  // AI turn timeline with collision-free perimeter waypoints around the table
  private aiTimeline: {
    stage: 'walking' | 'aiming';
    timer: number;
    walk: AIWalk;
    plannedShot: ShotParams;
  } | null = null;

  // Human turn auto-walk approach around the table rails (skippable instantly on any aim input)
  private localApproach: {
    walk: AIWalk;
    actor: { x: number; z: number; yaw: number; speed: number; mode: 'idle' | 'walk' | 'aim' };
    speedScale: number;
    elapsed: number;
  } | null = null;

  private lastNetSyncTime = 0;
  private idleSinceMs = 0;
  private lastLiveBallsSentAt = 0;
  private liveBallSeq = 0;
  private lastLiveBallsRecvSeq = 0;
  private lastSentAvatarMode: 'idle' | 'walk' | 'aim' | 'sit' = 'idle';
  private avatarSettledIdle = false;
  private postShotHoldTimer = 0;
  private localEmote: { id: EmoteId; timer: number; duration: number } | null = null;
  private oppEmote: { id: EmoteId; timer: number; duration: number } | null = null;
  private lastFrameTime = performance.now();
  private totalTime = 0;
  private paused = false;
  private departedSeats = new Set<number>();
  private perfFrameCount = 0;
  private perfWindowStart = performance.now();
  private displayFps = 60;
  private lastStuckClockResyncAt = 0;
  private bgSimTimer: number | null = null;
  private lastBgTickAt = 0;
  private rematchRequestedSeats = new Set<number>();

  private installMobileZoomGuard() {
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', prevent, { passive: false });
    document.addEventListener('gesturechange', prevent, { passive: false });
    document.addEventListener('gestureend', prevent, { passive: false });

    document.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );

    let lastTouchEnd = 0;
    document.addEventListener(
      'touchend',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (
          target?.closest('#cue-ball-face') ||
          target?.closest('a[href]') ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement
        ) {
          lastTouchEnd = Date.now();
          return;
        }
        const now = Date.now();
        if (now - lastTouchEnd <= 320) {
          e.preventDefault();
        }
        lastTouchEnd = now;
      },
      { passive: false }
    );

    document.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
      },
      { passive: false }
    );
  }

  private performAppRefresh() {
    this.net?.disconnect();
    window.location.reload();
  }

  private performAppExit() {
    this.net?.disconnect();
    this.ctrl?.exitPointerLock();
    try {
      window.close();
    } catch {
      // ignore
    }
    window.setTimeout(() => {
      if (window.history.length > 1 && document.referrer) {
        window.history.back();
        return;
      }
      this.menu?.showExitNotice(
        'Đã ngắt kết nối an toàn. Bạn có thể vuốt đóng ứng dụng hoặc đóng tab này.'
      );
    }, 180);
  }

  async boot() {
    this.installMobileZoomGuard();
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const loaderEl = document.createElement('div');
    loaderEl.className = 'loading-screen';
    loaderEl.innerHTML = `
      <h1 class="brand-title">GITRO</h1>
      <p id="load-label" style="color:var(--text-muted);margin:0;font-size:0.84rem;">Đang nạp...</p>
      <div class="progress-track"><div class="progress-bar" id="load-bar"></div></div>
    `;
    document.body.appendChild(loaderEl);

    const barEl = loaderEl.querySelector('#load-bar') as HTMLElement;
    const labelEl = loaderEl.querySelector('#load-label') as HTMLElement;

    const sessionInitPromise = this.profileMgr.initSession();

    let initialChamp: ChampionId = this.profileMgr.getProfile().selectedChampion || 'redflame';
    try {
      const saved = localStorage.getItem('bida3d_champ') as ChampionId | null;
      if (saved && saved in CHAMPIONS) initialChamp = saved;
    } catch {
      // ignore
    }

    const assets = await this.scene3d.init((pct, label) => {
      barEl.style.width = `${pct}%`;
      labelEl.textContent = label;
    }, initialChamp);
    loaderEl.remove();

    this.ctrl = new PlayerController(this.canvas, this.scene3d, this.sound, {
      getBalls: () => this.balls,
      getSpec: () => this.spec,
      getActiveCueBallId: () => getActiveCueBallId(this.matchState),
      getOtherPlayerPos: () =>
        this.matchState?.matchMode === 'practice'
          ? null
          : { x: this.oppVisual.x, z: this.oppVisual.z },
      canLocalAct: () => this.canLocalAct(),
      isBallInHand: () => this.matchState?.ballInHand ?? false,
      isBehindHeadString: () => this.matchState?.ballInHandBehindHeadString ?? false,
      isInMatch: () => !this.inMenu && !this.matchState?.gameOver,
      isOverlayBlockingCamera: () =>
        Boolean(
          this.hud?.isSettingsOpen() ||
            this.hud?.isChatOpen() ||
            this.hud?.isNetModalOpen() ||
            this.isOnlineDisrupted() ||
            this.matchState?.gameOver
        ),
      onPlaceCueBall: (x, z, commitSync = true) => this.moveCueBallInHand(x, z, commitSync),
      onToggleLookAround: () => this.toggleLookAroundInTurn(),
      onChalkShortcut: () => this.chalkCue(),
      onQuickShoot: () => this.triggerLocalShot(this.ctrl.selectedPower),
      onToggleEscapeMenu: () => {
        if (this.hud?.isChatOpen()) {
          this.hud.closeChat(true);
          return;
        }
        this.hud?.toggleSettings();
      },
      onOpenEscapeMenu: () => this.hud?.openSettings(),
      onQuickEmote: (emoteId) => this.triggerLocalEmote(emoteId),
      onOpenChat: () => {
        if (!this.inMenu && this.matchState && this.matchState.matchMode !== 'practice' && !this.matchState.gameOver) {
          this.hud?.openChat();
        }
      },
      onToggleSit: () => this.toggleLocalSofaSit(),
      onWalkInteract: () => {
        if (this.canLocalChalkAtRail()) {
          this.chalkCue();
        } else {
          this.toggleLocalSofaSit();
        }
      },
      onAutoStandUp: () => this.standUpFromSofa(true),
      onConfirmBallPlacement: () => this.confirmBallPlacement(true),
      onAimInput: () => this.finishLocalApproachImmediate(),
      onHudDirty: () => this.refreshHUD(),
    });

    this.hudRoot.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (
        this.localApproach &&
        target?.closest('#cue-ball-face, #hud-power-slider, #hud-elev, #hud-crouch, #hud-fine, #hud-shoot-btn')
      ) {
        this.finishLocalApproachImmediate();
      }
    });

    this.hud = new GameHUD(this.hudRoot, this.ctrl, {
      onShoot: (power) => this.triggerLocalShot(power),
      onChalk: () => this.chalkCue(),
      onToggleLookAround: () => this.toggleLookAroundInTurn(),
      onToggleThirdPerson: () => {
        this.ctrl.thirdPerson = !this.ctrl.thirdPerson;
        this.refreshHUD();
      },
      onToggleGuides: () => {
        this.showGuides = !this.showGuides;
        this.hud.setShowGuides(this.showGuides);
        this.refreshHUD();
      },
      onToggleMuted: () => {
        this.sound.setMuted(!this.sound.isMuted());
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
        this.refreshHUD();
      },
      onSetVolume: (vol01) => {
        this.sound.setSfxVolume(vol01);
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
      },
      onSetBgmVolume: (vol01) => {
        this.sound.setBgmVolume(vol01);
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
      },
      onSetSfxVolume: (vol01) => {
        this.sound.setSfxVolume(vol01);
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
      },
      onToggleBgmMute: () => {
        const next = this.sound.toggleBgmMute();
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
        return next;
      },
      onToggleSfxMute: () => {
        const next = this.sound.toggleSfxMute();
        this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
        return next;
      },
      onUiClick: (variant) => {
        this.sound.unlock();
        this.sound.playUiClick(variant);
      },
      onUndo: () => this.undoLastShot(),
      onResetRack: () => this.startMatchFromConfig(this.menu.config),
      onOpenMenu: () => {
        this.ctrl.exitPointerLock();
        this.ctrl.cancelPowerCharge();
        this.hud.setNetModal(null);
        if (this.net.getRole() !== 'offline') {
          this.exitOnlineMatchToLobby();
        } else {
          this.inMenu = true;
          this.net.setPresenceIdentity({ inMatch: false, activity: { kind: 'menu', detail: 'Sảnh chính', lastAction: 'Về sảnh chính', since: Date.now() } });
          this.menu.show();
        }
      },
      onRefreshApp: () => this.performAppRefresh(),
      onEmote: (emoteId) => this.triggerLocalEmote(emoteId),
      onQuickChat: (text) => this.sendQuickChat(text),
      onConfirmBallPlacement: () => this.confirmBallPlacement(true),
      onExtendShotClock: () => this.extendShotClock(),
      onToggleReplay: () => this.toggleInstantReplay(),
      onSetReplaySpeed: (speed) => this.setInstantReplaySpeed(speed),
      onToggleSit: () => this.toggleLocalSofaSit(),
      onRematch: () => {
        if (this.isSpectator || this.matchState.isRanked) return;
        const openingSeat = this.matchState.gameOver ? this.matchState.winnerIndex ?? 0 : 0;
        if (this.matchState.matchMode === 'online') {
          if (this.net.getRole() === 'host') {
            const nextCfg: MatchConfig = {
              ...this.menu.config,
              openingSeat,
              autoChalk: this.menu.roomAutoChalk,
            };
            const rematchSpots = !nextCfg.autoChalk
              ? pickInitialChalkRailSpots(nextCfg.gameMode)
              : [];
            nextCfg.initialChalkSpots = rematchSpots;
            nextCfg.initialChalkSpot = rematchSpots[0] ?? null;
            const balls = createInitialBalls(nextCfg.gameMode, this.spec);
            this.rematchRequestedSeats.clear();
            this.net.send({ type: 'rematch', config: nextCfg, balls });
            if (!this.menu.managed) void this.applyStartedMatch(nextCfg, balls, 0);
          } else if (this.matchState.gameOver && this.net.isConnected()) {
            this.net.send({ type: 'rematch_request' });
            this.hud.showNoticeToast('Đã gửi yêu cầu đấu ván mới tới chủ bàn');
          }
          return;
        }
        this.startMatchFromConfig(this.menu.config, openingSeat);
      },
      onToggleMic: () => {
        void this.voice?.toggleMic();
      },
      onSetVoicePeerVolume: (seatIndex, volume01) => {
        this.voice?.setPeerVolume(seatIndex, volume01);
      },
      onToggleVoicePeerMuted: (seatIndex) => {
        this.voice?.togglePeerMuted(seatIndex);
      },
      onUnlockVoiceAudio: () => {
        this.voice?.unlockAudioPlayback();
      },
      onQuickAddFriend: (targetUid) => this.profileMgr.friendAction(targetUid, 'request'),
      onKickAfkPlayer: (seatIdx) => {
        if (this.net.getRole() === 'host' && this.matchState?.matchMode === 'online' && !this.matchState.isRanked) {
          this.net.kickSeat(seatIdx);
        }
      },
    });
    this.hud.setLocalUserId(this.profileMgr.isAuthenticated() ? this.profileMgr.getProfile().id : '');
    this.profileMgr.subscribe((u, authed) => {
      this.hud?.setLocalUserId(authed && u.authProvider !== 'guest' ? u.id : '');
    });

    this.net = new MultiplayerManager({
      onStatusChange: (status, connected) => {
        const netRole = this.net.getRole();
        if (connected && !this.inMenu) this.lastNetSyncTime = -Infinity;
        this.menu.status(connected);
        if (connected && netRole === 'host' && !this.inMenu && !this.resyncApplying && this.matchState?.matchMode === 'online') {
          this.net.send({
            type: 'match_resync',
            config: this.menu.config,
            balls: cloneBalls(this.balls),
            match: structuredClone(this.matchState),
            turn: this.matchState.activePlayerIndex,
            shotClockSec: Math.round(this.shotClockRemaining * 10) / 10,
          });
        } else if (
          connected &&
          (netRole === 'guest' || netRole === 'spectator') &&
          !this.inMenu &&
          this.matchState?.matchMode === 'online'
        ) {
          if (netRole === 'spectator') this.net.send({ type: 'guest_join', ...this.menu.profile });
          this.net.send({ type: 'request_resync' });
        } else if (connected && netRole === 'guest' && this.inMenu) {
          this.net.send({ type: 'guest_join', ...this.menu.profile });
        } else if (connected && netRole === 'spectator') {
          this.net.send({ type: 'guest_join', ...this.menu.profile });
        }
        if (!this.inMenu && this.matchState?.matchMode === 'online') {
          this.hud.setNetWarning(connected ? '' : status);
          this.syncNetModalFromHealth();
          this.refreshHUD();
        } else {
          this.hud.setNetWarning('');
          this.hud.setNetModal(null);
        }
      },
      onHealthChange: () => {
        this.syncNetModalFromHealth();
        if (!this.inMenu && this.matchState?.matchMode === 'online') {
          this.refreshHUD();
        }
      },
      onPacket: (pkt) => this.handleNetPacket(pkt),
      onSeatLeft: (seatIdx, departedName, activePlayers, reason) => {
        if (seatIdx >= 0) {
          this.departedSeats.add(seatIdx);
          if (this.matchState?.players[seatIdx]) {
            this.matchState.players[seatIdx].eliminated = true;
          }
        }
        if (!this.inMenu) {
          this.hud.showNoticeToast(
            reason || `${departedName} đã rời bàn (${activePlayers} người chơi còn lại)`
          );
          this.skipDepartedActiveTurnIfHost();
          this.refreshHUD();
        }
      },
      onHostTransferred: (_newHostSeat, newHostName, youAreHost) => {
        this.hud.setRoomHost(youAreHost);
        // Sync any departed seats from live seats snapshot so an AFK-kicked previous host is skipped cleanly
        const liveSeats = this.menu?.getRoomSeats();
        if (Array.isArray(liveSeats)) {
          liveSeats.forEach((s, idx) => {
            if ((s as { left?: boolean })?.left) {
              this.departedSeats.add(idx);
              if (this.matchState?.players[idx]) {
                this.matchState.players[idx].eliminated = true;
              }
            }
          });
        }
        const msg = youAreHost
          ? 'Bạn đã trở thành chủ phòng.'
          : `Quyền chủ phòng đã chuyển cho ${newHostName}.`;
        if (!this.inMenu) {
          this.hud.showNoticeToast(msg, 3200);
          if (youAreHost) {
            this.skipDepartedActiveTurnIfHost(true);
          }
          this.refreshHUD();
        } else {
          this.menu?.showExitNotice(msg);
        }
      },
      onMatchForfeitWin: ({ winnerSeat, departedSeat, reason }) => {
        if (this.inMenu || !this.matchState) {
          this.exitOnlineMatchToLobby(reason);
          return;
        }
        if (departedSeat >= 0) {
          this.departedSeats.add(departedSeat);
          if (this.matchState.players[departedSeat]) {
            this.matchState.players[departedSeat].eliminated = true;
          }
        }
        this.stopInstantReplay(true);
        this.shotRecorder = null;
        this.resetShotSimulationBuffers();
        this.matchState.gameOver = true;
        this.matchState.winnerIndex = Math.max(0, Math.min(this.matchState.players.length - 1, winnerSeat));
        this.matchState.phase = 'gameOver';
        this.matchState.winReason = reason;
        this.matchState.statusBanner = reason;
        this.hud.clearCombo();
        this.sound.playCombo(7);
        this.recordCompletedMatchIfAny();
        this.refreshHUD();
      },
      onPeerClosed: (role, reason, roomClosed) => {
        if (!this.inMenu && this.matchState?.gameOver) {
          return;
        }
        if (role === 'host' || roomClosed || !this.inMenu) {
          const msg =
            reason ||
            (role === 'host'
              ? 'Chủ phòng đã rời bàn.'
              : 'Đối thủ đã rời phòng — Bàn đấu kết thúc.');
          this.exitOnlineMatchToLobby(msg);
        }
      },
      onLobbyUpdated: () => {
        void this.menu?.refreshRooms();
      },
      onLobbyRoomsPush: (rooms, backendOnline) => {
        this.menu?.applyPushedRooms(rooms, backendOnline);
      },
      onHallsPush: (halls) => {
        this.menu?.applyHalls(halls);
      },
      onPresencePush: (stats) => {
        this.menu?.setPresence(stats);
      },
      onWorldChatHistory: (messages, hasMore) => {
        this.menu?.setWorldChatHistory(messages, hasMore);
      },
      onWorldChatMessage: (message, isSelf) => {
        this.menu?.appendWorldChatMessage(message, isSelf);
      },
      onWorldMegaphone: (message, isSelf) => {
        if (this.inMenu) {
          this.menu?.triggerMegaphoneBanner(message, isSelf);
          this.sound.playMegaphone();
        }
      },
      onAccountRevoked: (reason) => {
        if (!this.inMenu) {
          this.exitOnlineMatchToLobby(reason);
        } else {
          this.net.disconnect();
        }
        this.profileMgr.handleRemoteRevoke();
        this.menu?.showExitNotice(reason);
      },
      onWorldNotice: (error) => {
        this.menu?.setWorldChatNotice(error);
      },
      onShopCatalogUpdate: (catalog) => {
        this.profileMgr.applyShopCatalog(catalog, true);
      },
      onRankQueueState: (state) => {
        this.menu?.handleRankQueueState(state);
      },
      onRankMatchFound: (payload) => {
        void this.menu?.handleRankMatchFound(payload);
      },
      onRankPartyState: (party) => {
        this.menu?.handleRankPartyState(party);
        if (this.net.getRole() === 'offline') {
          if (party && party.members.length > 0) {
            const myUid = this.profileMgr.getProfile().id;
            const mySlot = Math.max(0, party.members.findIndex((m) => m.uid === myUid));
            this.voice?.setContext({
              kind: 'party',
              localSeat: mySlot,
              isSpectator: false,
              seatNames: party.members.map((m) => m.displayName),
              sessionKey: party.code,
            });
          } else {
            this.voice?.setContext({ kind: 'none', localSeat: -1, isSpectator: false, seatNames: [] });
          }
        }
      },
      onRankPartyEmote: (slot, emote, since) => {
        this.menu?.handleRankPartyEmote(slot, emote, since);
      },
      onRankPartyVoice: (sig) => {
        this.voice?.handlePartySignal(sig);
      },
      onRoomVoice: (sig) => {
        this.voice?.handleRoomSignal(sig);
      },
      onRankNotice: (error) => {
        this.menu?.handleRankNotice(error);
      },
      onPendingFriendCount: (count) => {
        this.menu?.setPendingFriendCount(count);
      },
      onFriendEvent: (ev) => {
        this.menu?.handleFriendEvent(ev);
      },
      onFriendInvite: (inv) => {
        if (this.inMenu) {
          this.menu?.handleFriendInvite(inv);
        } else {
          this.hud?.showNoticeToast(`${inv.fromName} vừa gửi lời mời bạn bè`);
        }
      },
      onFriendInviteAck: (res) => {
        this.menu?.handleFriendInviteAck(res);
      },
    });
    this.net.setWsTicketProvider(() => this.profileMgr.fetchWsTicket());
    this.net.setAuthHeaderProvider(() => this.profileMgr.getAuthHeaders());

    this.voice = new VoiceManager({
      sendRoomVoice: (packet) => this.net.sendRoomVoice(packet),
      sendPartyVoice: (packet) => this.net.sendRankPartyVoice(packet),
    });

    const urlRoom = new URLSearchParams(window.location.search).get('room') || '';
    this.menu = new MenuOverlay(
      this.menuRoot,
      assets,
      {
        serverNow: () => this.net.getServerNow(),
        onStartMatch: (cfg) => this.startMatchFromConfig(cfg),
        onPreviewMap: (mapId: MapId) => {
          void this.previewMapSmooth(mapId);
        },
        onPreviewCloth: (clothId) => {
          this.scene3d.setTableCloth(clothId);
          this.staticMenuBgKey = '';
        },
        onFetchPublicRooms: (modeFilter) => this.net.listPublicRooms(modeFilter),
        onFetchRoomInfo: (code) => this.net.fetchRoomInfo(code),
        onCreateOnlineRoom: (opts) => this.net.createRoom(opts),
        onJoinOnlineRoom: (code, password, spectate, claimInviteGrant) =>
          this.net.joinRoom(code, password, spectate, claimInviteGrant),
        onSendFriendInvite: (params) => this.net.sendFriendInvite(params),
        onLeaveOnlineRoom: () => {
          this.isSpectator = false;
          this.localSpectatorId = '';
          this.spectatorProfiles = [];
          this.hud.setSpectatorMode(false, 0);
          this.voice.setContext({ kind: 'none', localSeat: -1, isSpectator: false, seatNames: [] });
          this.net.disconnect();
        },
        onSetLobbyWatch: (active) => this.net.setLobbyWatchActive(active),
        isLobbyStreamLive: () => this.net.isLobbyStreamLive(),
        onPresenceStateChange: (patch) => this.net.setPresenceIdentity(patch),
        onSendWorldChat: (sender, text) => this.net.sendWorldChat(sender, text),
        onFetchOlderWorldChat: () => this.net.fetchOlderWorldChat(),
        onSendWorldMegaphone: (sender, text, rankPoints) =>
          this.net.sendWorldMegaphone(sender, text, rankPoints),
        getMegaphoneCooldownMs: () => this.net.getMegaphoneCooldownMs(),
        onSendWorldInvite: (opts) => this.net.sendWorldInvite(opts),
        onJoinRankQueue: (mode) => this.net.joinRankQueue(mode, this.profileMgr.getProfile().id),
        onLeaveRankQueue: () => this.net.leaveRankQueue(),
        onCreateRankParty: () => this.net.createRankParty(this.profileMgr.getProfile().id),
        onJoinRankParty: (code) => this.net.joinRankParty(code, this.profileMgr.getProfile().id),
        onLeaveRankParty: () => {
          this.net.leaveRankParty();
          if (this.net.getRole() === 'offline') {
            this.voice.setContext({ kind: 'none', localSeat: -1, isSpectator: false, seatNames: [] });
          }
        },
        onKickRankPartyMember: (uid) => this.net.kickRankPartyMember(uid),
        onKickRoomSeat: (seatIdx) => {
          this.net.kickSeat(seatIdx);
        },
        onPartyCue:visible=>this.net.sendPartyCue(visible),
        onSendRankPartyEmote: (emote) => this.net.sendRankPartyEmote(emote),
        onConnectMatchedRank: (payload) => this.net.connectMatchedRankRoom(payload),
        onToggleMic: () => {
          void this.voice.toggleMic();
        },
        onSetVoicePeerVolume: (seatIndex, volume01) => {
          this.voice.setPeerVolume(seatIndex, volume01);
        },
        onToggleVoicePeerMuted: (seatIndex) => {
          this.voice.togglePeerMuted(seatIndex);
        },
        onUnlockVoiceAudio: () => {
          this.voice.unlockAudioPlayback();
        },
        send: packet => this.net.send(packet),
        getEquippedMusic: () => this.sound.getEquippedMusic(),
        getCurrentMusic: () => this.sound.getCurrentMusic(),
        getPreviewMusic: () => this.sound.getPreviewMusic(),
        isMusicShuffle: () => this.sound.isMusicShuffle(),
        toggleMusicShuffle: () => this.sound.toggleMusicShuffle(),
        previewMusic: id => this.sound.previewMusic(id),
        stopMusicPreview: () => this.sound.stopMusicPreview(),
        equipMusic: id => this.sound.equipMusic(id),
        getBgmVolume: () => this.sound.getBgmVolume(),
        setBgmVolume: (value) => {
          this.sound.setBgmVolume(value);
          this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
        },
        toggleBgmMute: () => {
          const next = this.sound.toggleBgmMute();
          this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
          return next;
        },
        getSfxVolume: () => this.sound.getSfxVolume(),
        setSfxVolume: (value) => {
          this.sound.setSfxVolume(value);
          this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
        },
        toggleSfxMute: () => {
          const next = this.sound.toggleSfxMute();
          this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
          return next;
        },
        getClientId: () => this.net.getClientId(),
        getWsTicket: () => this.profileMgr.fetchWsTicket(),
        onHallEmoteSound: (id) => {
          this.sound.unlock();
          this.sound.playEmote(id);
        },
        onHallIdleSound: (kind) => {
          this.sound.unlock();
          this.sound.playIdleCue(kind);
        },
        hallPlaySounds: {
          onCueStrike: (power) => {
            this.sound.unlock();
            this.sound.playCueStrike(power);
          },
          onBallHit: (speed) => this.sound.playBallHit(speed),
          onCushionHit: (speed) => this.sound.playCushionHit(speed),
          onPocketDrop: (speed) => this.sound.playPocketDrop(speed),
          onFoul: () => this.sound.playUiClick('back'),
          onCombo: (count) => this.sound.playCombo(count),
          onChalk: () => {
            this.sound.unlock();
            this.sound.playChalk();
          },
          onClockTick: (secLeft) => this.sound.playClockTick(secLeft),
        },
        onUiClick: (variant) => {
          this.sound.unlock();
          this.sound.playUiClick(variant);
        },
        onHallActiveChange: (active) => {
          if (active) this.scene3d.suspendGpuTargets();
          else this.scene3d.resumeGpuTargets();
        },
      },
      urlRoom,
      this.profileMgr
    );
    this.hud.setAudioVolumes(this.sound.getBgmVolume(), this.sound.getSfxVolume());
    this.voice.subscribe((snap) => {
      this.menu?.setVoiceState(snap);
      this.hud?.setVoiceState(snap);
    });
    const cachedPresence = this.net.getLatestPresence();
    if (cachedPresence) {
      this.menu.setPresence(cachedPresence);
    }
    const cachedWorldChat = this.net.getWorldChatHistory();
    if (cachedWorldChat.length > 0) {
      this.menu.setWorldChatHistory(cachedWorldChat, this.net.hasMoreWorldChatHistory());
    }
    void sessionInitPromise;

    this.matchState = createInitialMatchState(this.menu.config);
    this.spec = createTableSpec(this.menu.config.gameMode);
    this.balls = createInitialBalls(this.menu.config.gameMode, this.spec);
    this.scene3d.syncBalls(this.balls, this.spec);


    window.addEventListener('resize', () => this.scene3d.resize());
    const portraitGuard = window.matchMedia('(orientation: portrait), (max-aspect-ratio: 112/100)');
    const onPortraitGuardChange = () => {
      if (portraitGuard.matches) {
        this.ctrl?.exitPointerLock();
        this.ctrl?.clearMovementInputs();
      } else {
        requestAnimationFrame(() => this.scene3d.resize());
        window.setTimeout(() => this.scene3d.resize(), 120);
      }
    };
    portraitGuard.addEventListener?.('change', onPortraitGuardChange);
    onPortraitGuardChange();
    const unlockAudio = () => {
      this.sound.unlock();
      this.voice?.unlockAudioPlayback();
    };
    window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
    window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
    window.addEventListener('touchend', unlockAudio, { capture: true, passive: true });
    window.addEventListener('mousedown', unlockAudio, { capture: true, passive: true });
    window.addEventListener('click', unlockAudio, { capture: true, passive: true });
    window.addEventListener('keydown', unlockAudio, { capture: true, passive: true });
    window.addEventListener(
      'pointerdown',
      () => {
        const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
        orient?.lock?.('landscape')?.catch(() => {});
      },
      { once: true, passive: true }
    );
    document.addEventListener('visibilitychange', () => {
      this.paused = document.hidden;
      if (this.paused) {
        this.startBackgroundOnlineTicker();
      } else {
        this.sound.handleAppResume();
        this.voice?.unlockAudioPlayback();
        const now = performance.now();
        const catchupDt =
          this.lastBgTickAt > 0
            ? Math.min(2.5, Math.max(0, (now - this.lastBgTickAt) / 1000))
            : 0;
        this.stopBackgroundOnlineTicker();
        this.lastFrameTime = now;
        if (catchupDt > 0.01 && !this.inMenu && this.matchState?.matchMode === 'online') {
          this.totalTime += catchupDt;
          this.updateLocalApproach(catchupDt);
          this.updateShotClock(catchupDt);
          this.tickBackgroundOnlineSimulation(catchupDt);
        }
      }
    });

    this.loop();

    await sessionInitPromise;

    // Optional visual verification hook (?showcase=1 or programmatic debug)
    const params = new URLSearchParams(window.location.search);
    if (params.get('showcase') === '1') {
      const champ = (params.get('champ') || 'redflame') as ChampionId;
      const validChamp = champ in CHAMPIONS ? champ : 'redflame';
      const isFourPlayers = params.get('players') === '4';
      await this.startMatchFromConfig({
        ...this.menu.config,
        matchMode: isFourPlayers ? 'online' : 'practice',
        p1Name: isFourPlayers ? 'Cần Thơ' : this.menu.config.p1Name,
        p1Champion: validChamp,
        p2Champion: validChamp,
        seats: isFourPlayers
          ? [
              { name: 'Cần Thơ', champion: validChamp, ready: true, rankPoints: 2100 },
              { name: 'Nguyễn Trần Hoàng Bảo Khang 2026', champion: 'streetman', ready: true, rankPoints: 1850 },
              { name: 'Taonemay_SieuDaiTenKhoDoc', champion: 'redflame', ready: true, rankPoints: 1620 },
              { name: 'ajmanas', champion: 'streetman', ready: true, rankPoints: 1450 },
            ]
          : undefined,
      });
      this.ctrl.thirdPerson = true;
      const pose = params.get('pose') || 'idle';
      if (pose === 'walk') {
        this.enterFreeWalk();
        this.ctrl.walkSpeed = 1.9;
        this.scene3d.snapCamera();
      } else if (pose === 'aim') {
        this.enterAimAtCueBall(true);
      } else if (pose === 'ballinhand') {
        this.ctrl.thirdPerson = params.get('tp') === '1';
        this.matchState.ballInHand = true;
        this.matchState.ballInHandBehindHeadString = params.get('head') === '1';
        this.matchState.phase = 'ballPlacement';
        this.beginLocalApproachToCueBall(true);
        this.scene3d.snapCamera();
      } else if (['laugh', 'clap', 'jump', 'wave', 'flex', 'shrug'].includes(pose)) {
        this.enterFreeWalk();
        this.scene3d.snapCamera();
        this.triggerLocalEmote(pose as EmoteId, 6.0);
      } else {
        this.enterFreeWalk();
        this.scene3d.snapCamera();
      }
      this.refreshHUD();
    } else if (!urlRoom && this.profileMgr.isAuthenticated() && this.net.getSavedSession()) {
      void this.tryAutoResumeOnlineSession();
    }
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__bidaApp = this;
    }
  }

  private async tryAutoResumeOnlineSession() {
    const res = await this.net.resumeSavedSession();
    if (!res.ok) return;
    this.menu.status(this.net.isConnected());
  }

  private startBackgroundOnlineTicker() {
    if (this.bgSimTimer !== null) return;
    if (this.inMenu || this.matchState?.matchMode !== 'online') return;
    this.lastBgTickAt = performance.now();
    this.bgSimTimer = window.setInterval(() => {
      if (!this.paused || this.inMenu || this.matchState?.matchMode !== 'online') {
        this.stopBackgroundOnlineTicker();
        return;
      }
      const now = performance.now();
      // Background tabs throttle setInterval to >=1000ms; step up to 1.5s per tick so Host finishes physics in 1:1 real-time!
      const dt = Math.min(1.5, Math.max(0.004, (now - this.lastBgTickAt) / 1000));
      this.lastBgTickAt = now;
      this.totalTime += dt;
      this.updateLocalApproach(dt);
      this.updateShotClock(dt);
      this.tickBackgroundOnlineSimulation(dt);
    }, 33);
  }

  private stopBackgroundOnlineTicker() {
    if (this.bgSimTimer !== null) {
      window.clearInterval(this.bgSimTimer);
      this.bgSimTimer = null;
    }
  }

  private tickBackgroundOnlineSimulation(dt: number) {
    if (this.strikeAnim && this.strikeAnim.active) {
      const sa = this.strikeAnim;
      sa.timer += dt * sa.timeScale;
      const stroke = sampleStroke(sa.timer, sa.params.power);
      if (stroke.hit && !sa.applied) {
        this.applyShotImpactOnce(sa);
      }
      if (stroke.done) {
        sa.active = false;
      }
    }

    if (this.matchState?.phase !== 'simulating' || !this.shotRecorder) return;
    const isOnlineGuest =
      this.matchState.matchMode === 'online' && this.net.getRole() !== 'host';

    this.simulatingElapsed += dt;
    this.physAccumulator = Math.min(1.5, this.physAccumulator + dt);
    while (this.physAccumulator >= FIXED_PHYSICS_DT) {
      this.physAccumulator -= FIXED_PHYSICS_DT;
      this.syncPrevSimBallsInPlace();
      stepPhysicsSubstep(
        this.balls,
        this.spec,
        isOnlineGuest ? undefined : this.shotRecorder
      );
      this.currentShotTick += 1;
      this.recordShotTickSnapshot(this.currentShotTick);
      if (!isOnlineGuest && ((!areBallsMoving(this.balls) && !this.hasFallingPocketedBalls()) || this.currentShotTick >= 2760)) {
        this.physAccumulator = 0;
        break;
      }
    }

    const liveBallsIntervalBg = this.net.isP2pFastPathActive() ? 0.08 : 0.18;
    if (
      !isOnlineGuest &&
      this.net.getRole() === 'host' &&
      this.net.isConnected() &&
      this.currentShotTick > 0 &&
      (this.lastLiveBallsSentAt === 0 || this.totalTime - this.lastLiveBallsSentAt >= liveBallsIntervalBg)
    ) {
      this.lastLiveBallsSentAt = this.totalTime;
      const r5 = (v: number) => Math.round(v * 100000) / 100000;
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      const compact: LiveBallTuple[] = this.balls.map((b) => [
        b.id,
        r5(b.pos.x),
        r5(b.pos.y),
        r5(b.pos.z),
        r5(b.vel.x),
        r5(b.vel.y),
        r5(b.vel.z),
        r3(b.omega.x),
        r3(b.omega.y),
        r3(b.omega.z),
        r5(b.quat.x),
        r5(b.quat.y),
        r5(b.quat.z),
        r5(b.quat.w),
        (b.pocketed ? 1 : 0) |
          (b.inAir ? 2 : 0) |
          (((Math.max(-1, b.pocketIndex) + 1) & 7) << 2) |
          (b.offTable ? 32 : 0),
      ]);
      this.net.send({
        type: 'live_balls',
        shotId: this.activeShotId,
        tick: this.currentShotTick,
        seq: ++this.liveBallSeq,
        balls: compact,
        liveCueCushions: this.matchState.liveCueCushions,
        liveHitBalls: this.matchState.liveHitBalls,
      });
    }

    const forceSettleBg =
      !isOnlineGuest && (this.simulatingElapsed >= 11.5 || this.currentShotTick >= 2760);
    if (!isOnlineGuest && ((!areBallsMoving(this.balls) && !this.hasFallingPocketedBalls()) || forceSettleBg)) {
      this.zeroResidualBallMotion();
      const outcome = this.shotRecorder.toOutcome();
      const totalTicks = this.currentShotTick;
      this.shotRecorder = null;
      this.resetShotSimulationBuffers();
      if (this.strikeAnim) {
        this.strikeAnim.active = false;
        this.strikeAnim.applied = true;
      }
      evaluateShotRules(this.matchState, this.balls, outcome, this.spec, this.ballsBeforeShot);
      this.recordCompletedMatchIfAny();
      this.scene3d.syncBalls(this.balls, this.spec);
      if (this.net.getRole() === 'host') {
        this.skipDepartedActiveTurnIfHost(false);
        this.net.send({
          type: 'sync_after_shot',
          shotId: this.activeShotId,
          totalTicks,
          balls: cloneBalls(this.balls),
          match: this.matchState,
          shotClockSec: Math.round(this.shotClockRemaining * 10) / 10,
        });
      }
      this.postShotHoldTimer = 0;
      this.finishPostShotTransition();
    }
  }

  private handleNetPacket(pkt: NetPacket) {
    if (pkt.type === 'rank_settled') {
      const myId = this.profileMgr.getProfile().id;
      const mine = pkt.results.find(
        (r) => (myId && r.userId === myId) || (!this.isSpectator && r.seat === this.localPlayerIndex)
      );
      if (mine) {
        const summary = this.profileMgr.applyRankedSettlement(mine);
        this.hud.setMatchRewards(summary);
        if (!this.inMenu && this.matchState) {
          this.refreshHUD();
        }
        if (mine.won && mine.rankDelta > 0) {
          const msg = summary.promoted
            ? `Thăng hạng ${summary.newTier.name}! +${mine.rankDelta} RP · +${mine.coinsDelta} Xu`
            : `Thắng Rank! +${mine.rankDelta} RP · +${mine.coinsDelta} Xu`;
          this.menu?.showExitNotice(msg);
        }
      }
      return;
    }
    if (pkt.type === 'casual_settled') {
      const myId = this.profileMgr.getProfile().id;
      const mine = pkt.results.find(
        (r) => (myId && r.userId === myId) || (!this.isSpectator && r.seat === this.localPlayerIndex)
      );
      if (mine) {
        const summary = this.profileMgr.applyCasualSettlement(mine);
        this.hud.setMatchRewards(summary);
        if (!this.inMenu && this.matchState) {
          this.refreshHUD();
        }
        if (mine.won && mine.coinsDelta > 0) {
          this.menu?.showExitNotice(`Thắng bàn online! +${mine.coinsDelta} Xu`);
        }
      }
      return;
    }
    if (pkt.type === 'lobby_emote') {
      if (this.inMenu && pkt.senderSeat !== undefined) {
        this.menu.playGesture(pkt.senderSeat, pkt.emoteId, pkt.idleSinceMs);
      } else if (this.inMenu && !pkt.spectatorId) {
        this.menu.playGesture(this.menu.seat ? 0 : 1, pkt.emoteId);
      }
      return;
    }
    if (pkt.type === 'table_state') {
      // New viewers and reconnects need our current phase before the long
      // stationary heartbeat. Preserve the original epoch on every resend.
      if (pkt.room.status === 'playing' && (pkt.spectators ?? []).some(
          peer => !this.spectatorProfiles.some(previous => previous.id === peer.id))) {
        this.lastNetSyncTime = -Infinity;
      }
      this.menu.setTable(pkt);
      this.isSpectator = Boolean(pkt.spectator || pkt.seat < 0 || this.net.getRole() === 'spectator');
      this.localSpectatorId = pkt.spectatorId || '';
      this.spectatorProfiles = pkt.spectators ?? [];
      const activeIds = new Set(this.spectatorProfiles.map((s) => s.id));
      for (const id of this.spectatorPoses.keys()) {
        if (!activeIds.has(id)) {
          this.viewerTracks.delete(id);
          this.spectatorPoses.delete(id);
          this.spectatorEmotes.delete(id);
        }
      }
      void this.scene3d.syncSpectators(this.spectatorProfiles, this.localSpectatorId);
      this.voice?.setContext({
        kind: 'room',
        localSeat: this.isSpectator ? -1 : pkt.seat,
        isSpectator: this.isSpectator,
        seatNames: pkt.seats.map((s) => s.name),
        spectatorIds: this.spectatorProfiles.map((s) => s.id),
        sessionKey: pkt.room.code,
      });
      if (!this.inMenu && this.matchState?.matchMode === 'online') {
        if (this.isSpectator) {
          this.localPlayerIndex = -1;
        } else if (typeof pkt.seat === 'number' && pkt.seat >= 0) {
          this.localPlayerIndex = pkt.seat;
        }
        this.hud.setSpectatorMode(this.isSpectator, this.spectatorProfiles.length, this.localPlayerIndex);
        this.refreshHUD();
      }
    } else if (pkt.type === 'return_table') {
      this.inMenu=true;
      this.ctrl.exitPointerLock();
      this.menu.show();
    } else if (pkt.type==='room_rejected') {
      this.menu.showExitNotice(pkt.reason);
    } else if (pkt.type === 'guest_join' || pkt.type === 'guest_pick') {
      this.menu.legacyGuest({name:pkt.name,champion:pkt.champion,cue:pkt.cue,ready:pkt.type==='guest_pick' && pkt.ready});
    } else if (pkt.type === 'chat_ping') {
      const isAdminSender = pkt.isAdmin === true;
      const isCoAdminSender = !isAdminSender && pkt.isCoAdmin === true;
      const isVerifiedSender = pkt.isVerified === true;
      if (this.inMenu) {
        this.menu.appendChat(pkt.sender || 'Đối thủ', pkt.text, false, isAdminSender);
      } else if (this.matchState && this.matchState.matchMode !== 'practice') {
        const rawSender = pkt.sender || 'Đối thủ';
        const isSpec = rawSender.endsWith(' (Xem)');
        const cleanSender = isSpec ? rawSender.slice(0, -6) : rawSender;
        this.hud.pushChatMessage(cleanSender, pkt.text, {
          isSelf: false,
          isSpectator: isSpec,
          isAdmin: isAdminSender,
          isCoAdmin: isCoAdminSender,
          isVerified: isVerifiedSender,
        });
        if (!this.hud.isChatMuted()) {
          try {
            this.sound.playChatPop();
          } catch {
            // ignore
          }
        }
      }
    } else if (pkt.type === 'rematch_request') {
      if (!this.inMenu && this.matchState?.gameOver) {
        const seat = pkt.senderSeat ?? 1;
        this.rematchRequestedSeats.add(seat);
        const name = this.matchState.players[seat]?.name || 'Đối thủ';
        this.hud.showNoticeToast(`${name} muốn đấu ván mới`);
      }
    } else if (pkt.type === 'shot_clock_extend') {
      const seat = pkt.seat ?? this.matchState?.activePlayerIndex ?? 0;
      if (!this.inMenu && this.matchState && !this.clockExtensionsUsed.has(seat)) {
        this.clockExtensionsUsed.add(seat);
        this.shotClockRemaining = Math.min(90, this.shotClockRemaining + SHOT_CLOCK_EXTENSION_SECONDS);
        const pName = this.matchState.players[seat]?.name || 'Cơ thủ';
        this.hud.showNoticeToast(`${pName} dùng +15s suy nghĩ`);
        this.pushHudTelemetry();
      }
    } else if (pkt.type === 'start_match' || pkt.type === 'rematch') {
      this.stopInstantReplay(false);
      this.rematchRequestedSeats.clear();
      this.menu.config=pkt.config;
      const localSeat =
        this.net.getRole() === 'spectator' || this.menu.spectator || this.menu.seat < 0
          ? -1
          : this.menu.seat;
      void this.applyStartedMatch(pkt.config, pkt.balls, localSeat);
    } else if (pkt.type === 'avatar_state') {
      const now = performance.now() / 1000;
      if (pkt.spectatorId) {
        if (this.viewerTracks.push(pkt.spectatorId,pkt.state,now,.25)) {
          this.spectatorPoses.set(pkt.spectatorId,pkt.state);
        }
        return;
      }
      if (!this.matchState || !pkt.state) return;
      const seat = pkt.senderSeat ?? this.focusSeat();
      if (seat < 0 || seat >= this.matchState.players.length) return;
      if (pkt.state.mode === 'aim' &&
          !canShowOnlineAim(this.matchState,seat,!!this.strikeAnim?.active)) return;
      const cadence = this.net.isP2pFastPathActive() ? .048 : .095;
      if (this.playerTracks.push(seat,pkt.state,now,cadence)) this.remotePoses.set(seat,pkt.state);
    } else if (pkt.type === 'match_resync') {
      this.stopInstantReplay(false);
      void this.applyMatchResync(pkt.config, pkt.balls, pkt.match, pkt.turn, pkt.shotClockSec);
    } else if (pkt.type === 'place_cue_ball') {
      this.stopInstantReplay(true);
      const cueId = typeof pkt.cueBallId === 'number' ? pkt.cueBallId : getActiveCueBallId(this.matchState);
      const cue = this.balls.find((b) => b.id === cueId);
      if (cue) {
        cue.pocketed = false;
        cue.offTable = false;
        cue.pocketIndex = -1;
        cue.pos.x = pkt.x;
        cue.pos.z = pkt.z;
        cue.pos.y = this.spec.bedY + cue.radius;
        cue.vel.x = cue.vel.y = cue.vel.z = 0;
        cue.omega.x = cue.omega.y = cue.omega.z = 0;
        if (pkt.keepBallInHand !== true) {
          this.matchState.ballInHand = false;
          this.matchState.ballInHandBehindHeadString = false;
          this.matchState.phase = 'aiming';
        }
        this.scene3d.syncBalls(this.balls, this.spec);
        this.refreshHUD();
      }
    } else if (pkt.type === 'shot_rejected') {
      if (this.inMenu || !this.matchState) return;
      this.shotRecorder = null;
      this.resetShotSimulationBuffers();
      if (this.strikeAnim) {
        this.strikeAnim.active = false;
        this.strikeAnim.applied = true;
      }
      this.localStrikeThrust = 0;
      if (this.ballsBeforeShot.length === this.balls.length) {
        this.balls = cloneBalls(this.ballsBeforeShot);
        this.zeroResidualBallMotion();
        this.scene3d.syncBalls(this.balls, this.spec);
      }
      if (typeof pkt.turn === 'number' && !this.matchState.gameOver) {
        this.matchState.activePlayerIndex = pkt.turn;
      }
      if (this.matchState.phase === 'simulating') {
        this.matchState.phase = this.matchState.ballInHand ? 'ballPlacement' : 'aiming';
      }
      this.postShotHoldTimer = 0;
      this.finishPostShotTransition();
      if (!pkt.busy && this.net.getRole() === 'guest') {
        this.net.send({ type: 'request_resync' });
      }
    } else if (pkt.type === 'request_resync') {
      if (this.inMenu || !this.matchState || this.net.getRole() !== 'host') return;
      if (this.matchState.phase === 'simulating' || this.strikeAnim?.active) {
        const now = performance.now();
        const ref = this.paused && this.lastBgTickAt > 0 ? this.lastBgTickAt : this.lastFrameTime;
        const catchup = Math.min(2.0, Math.max(0, (now - ref) / 1000));
        if (catchup > 0.01) {
          this.lastBgTickAt = now;
          this.tickBackgroundOnlineSimulation(catchup);
        }
      }
      if (this.matchState.phase !== 'simulating' && !this.strikeAnim?.active) {
        this.net.send({
          type: 'sync_after_shot',
          shotId: this.activeShotId || ++this.shotSeq,
          totalTicks: 0,
          balls: cloneBalls(this.balls),
          match: this.matchState,
          shotClockSec: Math.round(this.shotClockRemaining * 10) / 10,
        });
      }
    } else if (pkt.type === 'take_shot') {
      this.stopInstantReplay(true);
      if (pkt.shotId && pkt.shotId === this.activeShotId) return;
      const incomingId = pkt.shotId || ++this.shotSeq;
      this.shotSeq = Math.max(this.shotSeq, incomingId);
      this.lastLiveBallsRecvSeq = 0;
      this.balls = cloneBalls(pkt.ballsBefore);
      this.resetShotSimulationBuffers();
      this.scene3d.syncBalls(this.balls, this.spec);

      // Lock opponent visual aim & tip to the exact shot parameters before stroke
      this.oppVisual.aimAngle = pkt.params.aimAngle;
      this.oppVisual.elevationDeg = pkt.params.elevationDeg;
      this.remoteTip.tipOffsetX = pkt.params.tipOffsetX;
      this.remoteTip.tipOffsetY = pkt.params.tipOffsetY;

      const nominalImpactSec = strokeImpactTime(pkt.params.power);
      let timeScale = 1.0;
      let catchupTicks = 0;
      if (typeof pkt.strikeAtMs === 'number' && pkt.strikeAtMs > 0) {
        const remainSec = (pkt.strikeAtMs - this.net.getServerNow()) / 1000;
        if (remainSec >= 0.085) {
          const clampedRemain = Math.min(nominalImpactSec * 1.18, remainSec);
          timeScale = nominalImpactSec / clampedRemain;
        } else if (remainSec >= -0.02) {
          timeScale = nominalImpactSec / 0.085;
        } else {
          // Packet arrived after cue impact already occurred on shooter -> fast-forward impact + ticks
          timeScale = 1.35;
          catchupTicks = Math.min(72, Math.max(1, Math.round(-remainSec / FIXED_PHYSICS_DT)));
        }
      }
      this.beginShotAnimation(pkt.params, false, incomingId, timeScale, catchupTicks);
    } else if (pkt.type === 'live_balls') {
      const netRole = this.net.getRole();
      if ((netRole !== 'guest' && netRole !== 'spectator') || this.inMenu) return;
      if (pkt.shotId && this.activeShotId && pkt.shotId !== this.activeShotId) return;
      if (pkt.seq <= this.lastLiveBallsRecvSeq) return;
      this.lastLiveBallsRecvSeq = pkt.seq;

      if (this.matchState) {
        this.matchState.liveCueCushions = pkt.liveCueCushions;
        this.matchState.liveHitBalls = pkt.liveHitBalls;
      }

      // If Host already hit the cue ball slightly before Guest's stroke reached impact,
      // trigger impact ONCE from clean ballsBefore so Guest NEVER double-strikes later.
      if (this.strikeAnim && this.strikeAnim.active && !this.strikeAnim.applied) {
        this.applyShotImpactOnce(this.strikeAnim);
      }

      // Mid-shot join (spectator or reconnecting guest): activate local 120Hz simulation immediately
      // so balls roll smoothly instead of freezing until sync_after_shot arrives.
      if (this.matchState && !this.matchState.gameOver && this.matchState.phase !== 'simulating') {
        this.matchState.phase = 'simulating';
        if (pkt.shotId) this.activeShotId = pkt.shotId;
        this.applyLiveBallTuplesToState(pkt.balls);
        this.currentShotTick = pkt.tick ?? 0;
        this.physAccumulator = 0;
        this.simulatingElapsed = 0;
        this.syncPrevSimBallsInPlace();
        this.recordShotTickSnapshot(this.currentShotTick);
        this.scene3d.syncBalls(this.balls, this.spec);
        return;
      }

      this.reconcileGuestLiveBalls(pkt.tick ?? 0, pkt.balls);
    } else if (pkt.type === 'emote') {
      if (this.inMenu) return;
      const dur =
        pkt.emoteId === 'cue_flex'
          ? 6.4
          : pkt.emoteId === 'laugh' || pkt.emoteId === 'flex' || pkt.emoteId === 'jump'
          ? 3.5
          : 2.4;
      if (pkt.spectatorId) {
        const cur = this.spectatorEmotes.get(pkt.spectatorId);
        if (cur?.id === pkt.emoteId && cur.timer < 0.2) return;
        this.sound.playEmote(pkt.emoteId);
        this.spectatorEmotes.set(pkt.spectatorId, { id: pkt.emoteId, timer: 0, duration: dur });
        const specName =
          pkt.senderName ||
          this.spectatorProfiles.find((s) => s.id === pkt.spectatorId)?.name ||
          'Khán giả';
        this.hud.showEmoteToast(`${specName} (Xem)`, pkt.emoteId);
        return;
      }
      const seatIdx = pkt.senderSeat ?? this.focusSeat();
      if (seatIdx === this.focusSeat()) {
        if (this.oppEmote?.id === pkt.emoteId) return;
        this.sound.playEmote(pkt.emoteId);
        this.oppEmote = { id: pkt.emoteId, timer: 0, duration: dur };
      } else {
        const cur = this.seatEmotes.get(seatIdx);
        if (cur?.id === pkt.emoteId && cur.timer < 0.2) return;
        this.sound.playEmote(pkt.emoteId);
        this.seatEmotes.set(seatIdx, { id: pkt.emoteId, timer: 0, duration: dur });
      }
      this.hud.showEmoteToast(this.matchState?.players[seatIdx]?.name || 'Cơ thủ', pkt.emoteId);
    } else if (pkt.type === 'chalk_cue') {
      if (this.inMenu || !this.matchState || !isChalkMechanismEnabled(this.matchState)) return;
      const pl = this.matchState.players[pkt.seat];
      if (pl) {
        pl.chalkCharges = MAX_CHALK_CHARGES;
        pl.noChalkStreak = 0;
      }
      if (this.matchState.activePlayerIndex === pkt.seat) {
        this.matchState.chalkRemaining = MAX_CHALK_CHARGES;
      }
      const cubeIndex = pkt.cubeIndex === 1 ? 1 : 0;
      const spots = ensureTwoChalkSpots(this.matchState.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot);
      const prevSpot = { ...spots[cubeIndex] };
      spots[cubeIndex] = { ...pkt.nextSpot };
      this.matchState.chalkSpots = spots;
      this.matchState.chalkSpot = { ...spots[0] };
      this.sound.playChalk();
      this.scene3d.playChalkSpinVisual(this.matchState.gameMode, prevSpot, pkt.nextSpot, cubeIndex);
      this.refreshHUD();
    } else if (pkt.type === 'sync_after_shot') {
      this.stopInstantReplay(false);
      this.shotRecorder = null;
      this.resetShotSimulationBuffers();
      if (this.strikeAnim) {
        this.strikeAnim.active = false;
        this.strikeAnim.applied = true;
      }
      this.localStrikeThrust = 0;
      this.oppVisual.pullback = 0;
      this.oppVisual.strikeThrust = 0;
      this.balls = cloneBalls(pkt.balls);
      this.zeroResidualBallMotion();
      this.matchState = structuredClone(pkt.match);
      if (typeof pkt.shotClockSec === 'number' && Number.isFinite(pkt.shotClockSec)) {
        const nextKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${this.matchState.activePlayerIndex}`;
        this.shotClockTurnKey = nextKey;
        this.shotClockRemaining = Math.max(1, Math.min(90, pkt.shotClockSec));
      }
      this.recordCompletedMatchIfAny();
      this.scene3d.syncBalls(this.balls, this.spec);
      if (isChalkMechanismEnabled(this.matchState)) {
        const spots = ensureTwoChalkSpots(this.matchState.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot);
        this.matchState.chalkSpots = spots;
        this.matchState.chalkSpot = { ...spots[0] };
        this.scene3d.setChalkSpots(this.matchState.gameMode, spots);
      } else {
        this.matchState.chalkSpots = [];
        this.matchState.chalkSpot = null;
        this.scene3d.setChalkSpots(this.matchState.gameMode, null);
      }
      this.postShotHoldTimer = 0;
      this.finishPostShotTransition();
    }
  }

  private triggerLocalEmote(emoteId: EmoteId, overrideDur?: number) {
    if (this.localEmote?.id === emoteId && this.localEmote.timer < 0.15) return;
    try {
      this.sound.unlock();
      this.sound.playEmote(emoteId);
    } catch {
      // ignore audio issues
    }

    // Switch directly out of aiming / approach into walk mode so the character stands and performs the emote
    if (!this.inMenu && this.matchState && !this.strikeAnim?.active) {
      const wasApproaching = this.localApproach !== null;
      this.localApproach = null;
      if (this.ctrl.cameraMode !== 'walk') {
        if (!wasApproaching) {
          const cueId = getActiveCueBallId(this.matchState);
          const cue = this.balls.find((b) => b.id === cueId);
          const anchorX =
            this.matchState.ballInHand || !cue || cue.pocketed ? this.spec.headStringX : cue.pos.x;
          const anchorZ = this.matchState.ballInHand || !cue || cue.pocketed ? 0 : cue.pos.z;
          const stand = computeStandingPosBehindCueBall(
            { x: anchorX, z: anchorZ },
            this.ctrl.aimAngle,
            this.spec,
            this.matchState.matchMode === 'practice'
              ? null
              : { x: this.oppVisual.x, z: this.oppVisual.z }
          );
          this.ctrl.syncWalkPose(stand.x, stand.z, 0, 0, -0.24);
        }
        this.ctrl.clearMovementInputs();
        this.enterFreeWalk();
      } else {
        this.ctrl.clearMovementInputs();
      }
    }

    const dur =
      overrideDur ??
      (emoteId === 'cue_flex'
        ? 6.4
        : emoteId === 'laugh' || emoteId === 'flex' || emoteId === 'jump'
        ? 3.5
        : 2.4);
    this.localEmote = { id: emoteId, timer: 0, duration: dur };
    const localName = this.isSpectator
      ? `${this.menu.profile.name} (Xem)`
      : (this.matchState?.players[this.localPlayerIndex]?.name || 'Bạn');
    this.hud.showEmoteToast(localName, emoteId);
    if (!this.inMenu && this.matchState?.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({ type: 'emote', emoteId });
    }
    this.refreshHUD();
  }

  private async applyMatchResync(
    cfg: MatchConfig,
    balls: BallState[],
    match: MatchState | null,
    turn?: number,
    shotClockSec?: number
  ) {
    if (!Array.isArray(balls) || balls.length === 0) return;
    const isSpec =
      this.net.getRole() === 'spectator' || this.menu.spectator || this.menu.seat < 0;
    const seatIdx =
      this.net.getRole() === 'host'
        ? 0
        : isSpec
        ? -1
        : this.menu.seat > 0
        ? this.menu.seat
        : 1;
    this.resyncApplying = true;
    try {
      if (this.inMenu && cfg) {
        this.menu.config = cfg;
        await this.applyStartedMatch(cfg, balls, seatIdx, { match, turn, shotClockSec });
        if (isSpec && this.net.isConnected()) {
          this.net.send({ type: 'guest_join', ...this.menu.profile });
        }
      } else if (this.localPlayerIndex === 0 && !this.inMenu && !isSpec) {
        // Active host already running live table does not overwrite itself
        return;
      }
      this.isSpectator = isSpec;
      this.localPlayerIndex = seatIdx;
      this.hud.setSpectatorMode(this.isSpectator, this.spectatorProfiles.length, seatIdx);
      this.strikeAnim = null;
      this.shotRecorder = null;
      this.resetShotSimulationBuffers();
      this.balls = cloneBalls(balls);
      this.zeroResidualBallMotion();
      if (match) {
        this.matchState = structuredClone(match);
      }
      if (this.matchState && typeof turn === 'number' && !this.matchState.gameOver) {
        this.matchState.activePlayerIndex = turn;
      }
      if (this.matchState && this.matchState.phase === 'simulating') {
        this.matchState.phase = this.matchState.ballInHand ? 'ballPlacement' : 'aiming';
      }
      if (this.matchState && typeof shotClockSec === 'number' && Number.isFinite(shotClockSec)) {
        this.shotClockTurnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${this.matchState.activePlayerIndex}`;
        this.shotClockRemaining = Math.max(1, Math.min(90, shotClockSec));
      }
      this.ensureActiveCueBallOnTable();
      this.scene3d.syncBalls(this.balls, this.spec);
      if (this.canLocalAct()) {
        this.enterAimAtCueBall(true);
      } else {
        this.enterFreeWalk();
      }
    } finally {
      this.resyncApplying = false;
    }
  }

  private ensureActiveCueBallOnTable() {
    if (!this.matchState || this.matchState.gameOver || this.matchState.phase === 'simulating') {
      return;
    }
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue) return;
    const outOfPlay =
      cue.pocketed ||
      Boolean(cue.offTable) ||
      !Number.isFinite(cue.pos.x) ||
      !Number.isFinite(cue.pos.y) ||
      !Number.isFinite(cue.pos.z) ||
      Math.abs(cue.pos.x) > this.spec.halfLength + 0.04 ||
      Math.abs(cue.pos.z) > this.spec.halfWidth + 0.04;
    if (!outOfPlay) return;
    const prefZ =
      (this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre') && cueId === 0
        ? CAROM_OFFSET
        : 0;
    respotBall(cue, this.spec.headStringX, prefZ, this.balls, this.spec);
    this.scene3d.syncBalls(this.balls, this.spec);
  }

  private hasFallingPocketedBalls(): boolean {
    const dropFloor = this.spec.bedY - 0.115;
    for (const b of this.balls) {
      if (b.pocketed && b.pos.y > dropFloor) return true;
    }
    return false;
  }

  private zeroResidualBallMotion() {
    const settledPocketY = this.spec.bedY - 0.14;
    for (const b of this.balls) {
      b.vel.x = 0;
      b.vel.y = 0;
      b.vel.z = 0;
      b.omega.x = 0;
      b.omega.y = 0;
      b.omega.z = 0;
      b.inAir = false;
      if (b.pocketed && b.pos.y > settledPocketY) {
        b.pos.y = settledPocketY;
      }
    }
  }

  private finishPostShotTransition() {
    this.shotAnchorPos = null;
    // Reset cue ball English / spin back to dead center after every completed shot
    this.ctrl.resetTipOffset();
    if (!this.matchState || this.inMenu) return;
    this.ensureActiveCueBallOnTable();
    if (this.canLocalAct()) {
      // Walk around the table rails to the cue ball (instant aim if player touches/drags early)
      this.beginLocalApproachToCueBall(true);
    } else if (this.ctrl.cameraMode !== 'walk') {
      this.enterFreeWalk();
    } else {
      this.refreshHUD();
    }
  }

  private pickRandomAIChampion(exclude: ChampionId): ChampionId {
    const all = Object.keys(CHAMPIONS) as ChampionId[];
    const pool = all.filter((id) => id !== exclude);
    const list = pool.length > 0 ? pool : all;
    return list[Math.floor(Math.random() * list.length)];
  }

  private async startMatchFromConfig(cfg: MatchConfig, rematchSeat?: number) {
    this.sound.unlock();
    this.ctrl.cursorUnlocked = false;
    const runCfg: MatchConfig = {
      ...cfg,
      openingSeat: rematchSeat ?? 0,
      p1UserId:
        cfg.matchMode === 'online'
          ? cfg.p1UserId
          : this.profileMgr.isAuthenticated()
          ? this.profileMgr.getProfile().id
          : undefined,
      p1IsAdmin: cfg.matchMode === 'online' ? cfg.p1IsAdmin : this.profileMgr.isAdmin(),
      p1IsCoAdmin: cfg.matchMode === 'online' ? cfg.p1IsCoAdmin : this.profileMgr.isCoAdmin(),
      p1IsVerified: cfg.matchMode === 'online' ? cfg.p1IsVerified : this.profileMgr.isVerified(),
    };
    if (runCfg.matchMode === 'ai' && rematchSeat !== undefined && this.matchState.players[1]?.isAI) {
      const bot = this.matchState.players[1];
      runCfg.p2Champion = bot.champion;
      runCfg.p2Name = bot.name;
      runCfg.p2Cue = bot.cue;
    } else if (runCfg.matchMode === 'ai') {
      const aiChamp = this.pickRandomAIChampion(runCfg.p1Champion);
      runCfg.p2Champion = aiChamp;
      runCfg.p2Name = `${CHAMPIONS[aiChamp].name} (AI)`;
      runCfg.p2Cue =
        runCfg.aiDifficulty === 'pro'
          ? 'carbon'
          : runCfg.aiDifficulty === 'medium'
          ? 'classic'
          : (['pvc', 'bamboo', 'mop'] as const)[Math.floor(Math.random() * 3)];
    }

    const enforcedAutoChalk = runCfg.isRanked || runCfg.matchMode === 'ai'
      ? false
      : runCfg.matchMode === 'practice'
      ? true
      : Boolean(runCfg.autoChalk);
    runCfg.autoChalk = enforcedAutoChalk;
    const initChalkSpots = !enforcedAutoChalk
      ? pickInitialChalkRailSpots(runCfg.gameMode)
      : [];
    runCfg.initialChalkSpots = initChalkSpots;
    runCfg.initialChalkSpot = initChalkSpots[0] ?? null;

    const spec = createTableSpec(runCfg.gameMode);
    const balls = createInitialBalls(runCfg.gameMode, spec);
    if (runCfg.matchMode === 'online' && this.net.getRole() === 'host') {
      if (!this.menu.managed) void this.net.updateRoomMeta({ status: 'playing', players: 2 });
      this.net.send({ type: 'start_match', config: runCfg, balls });
      if (this.menu.managed) return;
    }
    await this.applyStartedMatch(runCfg, balls, 0);
  }

  private async applyStartedMatch(
    cfg: MatchConfig,
    balls: BallState[],
    localIdx: number,
    resyncData?: {
      match: MatchState | null;
      turn?: number;
      shotClockSec?: number;
    }
  ) {
    this.inMenu = false;
    this.hud.clearChat();
    this.hud.setSofaPrompt('none');
    this.hud.setChalkPrompt(false);
    this.ctrl.resetTipOffset();
    this.ctrl.cursorUnlocked = false;
    this.ctrl.seatedSeat = -1;
    this.playerTracks.clear();
    this.viewerTracks.clear();
    this.remotePoses.clear();
    this.idleSinceMs = 0;
    this.lastNetSyncTime = -Infinity;
    this.spectatorPoses.clear();
    this.spectatorEmotes.clear();
    this.seatEmotes.clear();
    this.menu.hide();
    this.localPlayerIndex = localIdx;
    this.isSpectator = localIdx < 0;
    this.spec = createTableSpec(cfg.gameMode);
    this.balls = cloneBalls(balls);
    this.undoStack = [];
    this.aiTimeline = null;
    this.localApproach = null;
    this.strikeAnim = null;
    this.shotRecorder = null;
    this.resetShotSimulationBuffers();
    this.avatarSettledIdle = false;
    this.localStrikeThrust = 0;
    this.shotAnchorPos = null;
    this.shotAnchorAngle = 0;
    this.currentMatchId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.currentMatchRecorded = false;

    this.matchState = resyncData?.match ? structuredClone(resyncData.match) : createInitialMatchState(cfg);
    if (resyncData && typeof resyncData.turn === 'number' && !this.matchState.gameOver) {
      this.matchState.activePlayerIndex = resyncData.turn;
    }
    if (resyncData && this.matchState.phase === 'simulating') {
      this.matchState.phase = this.matchState.ballInHand ? 'ballPlacement' : 'aiming';
    }
    this.hud.setSpectatorMode(
      this.isSpectator,
      cfg.matchMode === 'online' ? this.spectatorProfiles.length : 0,
      localIdx
    );
    await this.scene3d.setMap(normalizeMapId(cfg.mapId));
    this.scene3d.setTableCloth(cfg.isRanked ? 'navy' : cfg.clothId);
    const modeLabel =
      cfg.gameMode === 'pool8' ? '8 bi' : cfg.gameMode === 'pool9' ? '9 bi' : cfg.gameMode === 'carom3c' ? '3 băng' : 'Phăng';
    const actKind = this.isSpectator
      ? 'spectate'
      : cfg.isRanked
      ? 'ranked'
      : cfg.matchMode === 'practice'
      ? 'practice'
      : cfg.matchMode === 'ai'
      ? 'ai'
      : 'room_play';
    const roomCode = this.net.getRoomCode();
    const lastAction = this.isSpectator
      ? (roomCode ? `Xem phòng #${roomCode}` : 'Xem trận')
      : cfg.isRanked
      ? `Đấu Xếp hạng · ${modeLabel}`
      : cfg.matchMode === 'practice'
      ? `Đấu tập · ${modeLabel}`
      : cfg.matchMode === 'ai'
      ? `Đấu với AI · ${modeLabel}`
      : (roomCode ? `Đấu phòng #${roomCode} · ${modeLabel}` : `Đấu phòng · ${modeLabel}`);
    this.net.setPresenceIdentity({
      inMatch: true,
      activity: {
        kind: actKind,
        gameMode: cfg.gameMode,
        detail: `${modeLabel} · ${normalizeMapId(cfg.mapId)}`,
        lastAction,
        ...(roomCode ? { roomCode } : {}),
        since: Date.now(),
      },
    });
    const initialSpots = isChalkMechanismEnabled(this.matchState)
      ? ensureTwoChalkSpots(this.matchState.gameMode, this.matchState.chalkSpots, this.matchState.chalkSpot)
      : [];
    this.matchState.chalkSpots = initialSpots;
    this.matchState.chalkSpot = initialSpots[0] ?? null;
    this.scene3d.setTableMode(cfg.gameMode, initialSpots.length ? initialSpots : null);
    await this.scene3d.setMatchPlayers(
      this.matchState.players.map((p) => p.champion),
      localIdx,
      this.menu.profile.champion,
      this.matchState.players.map((p) => p.cue ?? 'classic'),
      this.menu.profile
    );
    if (cfg.matchMode === 'online') {
      void this.scene3d.syncSpectators(this.spectatorProfiles, this.localSpectatorId);
      // Auto-mute mic upon entering an active match
      this.voice?.forceMuteSelf();
      this.voice?.setContext({
        kind: 'room',
        localSeat: this.isSpectator ? -1 : localIdx,
        isSpectator: this.isSpectator,
        seatNames: this.matchState.players.map((p) => p.name),
        spectatorIds: this.spectatorProfiles.map((s) => s.id),
        sessionKey: this.net.getRoomCode() || 'room',
      });
    } else {
      void this.scene3d.syncSpectators([], '');
      this.voice?.setContext({ kind: 'none', localSeat: -1, isSpectator: false, seatNames: [] });
    }
    this.scene3d.syncBalls(this.balls, this.spec);

    // Initial standing positions physically clear of the wooden table rails
    const spawns = getDefaultSpawnPositions(this.spec);
    const specSafe = clampAvatarPosition(0, 1.98, this.spec);
    const mySpawn =
      localIdx < 0
        ? { x: specSafe.x, z: specSafe.z, yaw: 0 }
        : localIdx % 2 === 0
        ? spawns.p1
        : spawns.p2;
    const otherSpawn = localIdx < 0 ? spawns.p1 : localIdx % 2 === 0 ? spawns.p2 : spawns.p1;
    this.ctrl.syncWalkPose(mySpawn.x, mySpawn.z, 0, mySpawn.yaw ?? 0, -0.22);
    this.oppVisual = {
      x: otherSpawn.x,
      z: otherSpawn.z,
      yaw: otherSpawn.yaw,
      speed: 0,
      mode: 'idle',
      pullback: 0,
      strikeThrust: 0,
      elevationDeg: 5,
      aimAngle: Math.PI,
    };
    this.remoteTip = { tipOffsetX: 0, tipOffsetY: 0 };
    this.lastSentWalkDirection = null;
    this.lastSentAvatarMode = 'idle';
    this.postShotHoldTimer = 0;
    this.localEmote = null;
    this.oppEmote = null;
    this.lastShotRecord = null;
    this.activeReplay = null;
    this.clockExtensionsUsed.clear();
    this.departedSeats.clear();
    this.ctrl.resetCameraZoom();
    this.hud.clearCombo();
    this.hud.setRoomHost(this.net.getRole() === 'host');
    this.liveComboCount = 0;
    this.liveComboShooterIdx = -1;
    this.lastShotClockTickSec = -1;
    this.shotClockRemaining = SHOT_CLOCK_SECONDS;
    this.shotClockTurnKey = '';
    this.lastStuckClockResyncAt = 0;
    this.hud.setNetWarning('');
    this.hud.setNetModal(null);

    // Initial break aim set ONCE on rack start; never hijacked afterward!
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    const targets = getLegalTargetBallIds(this.matchState, this.balls, this.matchState.activePlayerIndex);
    const t = targets.length > 0 ? this.balls.find((b) => b.id === targets[0]) : null;
    this.ctrl.aimAngle = cue && t ? Math.atan2(t.pos.z - cue.pos.z, t.pos.x - cue.pos.x) : 0;

    // Walk into break stance if it is our turn (keep instant snap for ?showcase=1 debug URL)
    if (this.canLocalAct()) {
      const isShowcase = new URLSearchParams(window.location.search).get('showcase') === '1';
      if (isShowcase) {
        this.enterAimAtCueBall(true);
      } else {
        this.scene3d.snapCamera();
        this.beginLocalApproachToCueBall(false);
      }
    } else {
      this.enterFreeWalk();
      this.scene3d.snapCamera();
    }
    this.startAITurnIfNeeded();
    this.ctrl.requestCameraPointerLock();
  }

  private isOnlineDisrupted(): boolean {
    if (this.inMenu || !this.matchState || this.matchState.matchMode !== 'online' || this.matchState.gameOver) {
      return false;
    }
    return this.net.getHealth().kind !== 'healthy';
  }

  private syncNetModalFromHealth() {
    if (this.inMenu || !this.matchState || this.matchState.matchMode !== 'online' || this.matchState.gameOver) {
      this.hud?.setNetModal(null);
      return;
    }
    const h = this.net.getHealth();
    if (h.kind === 'healthy') {
      this.hud.setNetModal(null);
      return;
    }
    this.ctrl?.exitPointerLock();
    this.ctrl?.cancelPowerCharge();
    this.ctrl?.clearMovementInputs();
    if (this.ctrl) this.ctrl.walkSpeed = 0;
    const countdownSec =
      h.deadlineAtMs !== null ? Math.max(0, (h.deadlineAtMs - Date.now()) / 1000) : null;
    this.hud.setNetModal({
      title: h.title,
      detail: h.detail,
      countdownSec,
    });
  }

  private exitOnlineMatchToLobby(notice?: string) {
    this.stopInstantReplay(false);
    this.stopBackgroundOnlineTicker();
    this.strikeAnim = null;
    this.shotRecorder = null;
    this.localApproach = null;
    this.shotAnchorPos = null;
    this.departedSeats.clear();
    this.ctrl.resetCameraZoom();
    this.hud.clearCombo();
    this.hud.setRoomHost(this.net.getRole() === 'host');
    this.liveComboCount = 0;
    this.liveComboShooterIdx = -1;
    this.lastShotClockTickSec = -1;
    this.voice?.setContext({ kind: 'none', localSeat: -1, isSpectator: false, seatNames: [] });
    this.hud?.setNetModal(null);
    this.hud?.setNetWarning('');
    this.ctrl?.exitPointerLock();
    this.ctrl?.cancelPowerCharge();
    this.ctrl?.clearMovementInputs();
    this.inMenu = true;
    this.menu.leaveFromMatch();
    void this.profileMgr.initSession();
    if (notice) {
      this.menu.showExitNotice(notice);
    }
  }

  private skipDepartedActiveTurnIfHost(broadcast = true) {
    if (
      this.inMenu ||
      !this.matchState ||
      this.matchState.gameOver ||
      this.matchState.matchMode !== 'online' ||
      this.net.getRole() !== 'host' ||
      this.departedSeats.size === 0
    ) {
      return;
    }
    const total = this.matchState.players.length;
    if (!this.departedSeats.has(this.matchState.activePlayerIndex)) return;
    let nextIdx = this.matchState.activePlayerIndex;
    for (let step = 0; step < total; step++) {
      nextIdx = (nextIdx + 1) % total;
      if (!this.departedSeats.has(nextIdx)) break;
    }
    if (this.departedSeats.has(nextIdx)) return;
    this.matchState.activePlayerIndex = nextIdx;
    this.matchState.turnNumber += 1;
    const isCarom = this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre';
    if (isCarom) {
      this.matchState.ballInHand = false;
      this.matchState.ballInHandBehindHeadString = false;
    }
    if (this.matchState.phase === 'simulating') {
      this.matchState.phase = this.matchState.ballInHand ? 'ballPlacement' : 'aiming';
    }
    this.shotClockTurnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${nextIdx}`;
    this.shotClockRemaining = SHOT_CLOCK_SECONDS;
    this.lastShotClockTickSec = -1;
    this.ctrl.resetTipOffset();
    this.pushHudTelemetry();
    if (broadcast) {
      this.net.send({
        type: 'sync_after_shot',
        shotId: ++this.shotSeq,
        totalTicks: 0,
        balls: cloneBalls(this.balls),
        match: this.matchState,
        shotClockSec: SHOT_CLOCK_SECONDS,
      });
      this.finishPostShotTransition();
    }
  }

  private canLocalAct(): boolean {
    if (this.isSpectator || this.localPlayerIndex < 0) return false;
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return false;
    if (this.isOnlineDisrupted()) return false;
    if (this.matchState.matchMode === 'online' && !this.net.isConnected()) return false;
    if (this.activeReplay !== null) return false;
    if (this.postShotHoldTimer > 0) return false;
    if (this.matchState.phase !== 'aiming' && this.matchState.phase !== 'ballPlacement') return false;
    if (this.strikeAnim?.active) return false;
    if (this.matchState.matchMode === 'ai') {
      return this.matchState.activePlayerIndex === 0;
    }
    if (this.matchState.matchMode === 'online') {
      return this.matchState.activePlayerIndex === this.localPlayerIndex;
    }
    return true;
  }

  private standUpFromSofa(snapWalkPos = true) {
    const prevSeat = this.ctrl.seatedSeat;
    if (prevSeat < 0) return;
    this.ctrl.seatedSeat = -1;
    if (snapWalkPos) {
      const pose = getSofaSeatPose(this.scene3d.getActiveMapId(), prevSeat);
      const safe = clampAvatarPosition(pose.standX, pose.standZ, this.spec);
      this.ctrl.walkX = safe.x;
      this.ctrl.walkZ = safe.z;
    }
    this.hud.setSofaPrompt('none');
  }

  private getOccupiedSofaSeats(): Set<number> {
    const occupied = new Set<number>();
    for (const [seatIdx, pose] of this.remotePoses.entries()) {
      if (seatIdx === this.localPlayerIndex) continue;
      if (pose.mode === 'sit' && typeof pose.sitSeat === 'number') {
        occupied.add(pose.sitSeat);
      }
    }
    for (const [specId, pose] of this.spectatorPoses.entries()) {
      if (specId === this.localSpectatorId) continue;
      if (pose.mode === 'sit' && typeof pose.sitSeat === 'number') {
        occupied.add(pose.sitSeat);
      }
    }
    return occupied;
  }

  private canLocalUseSofa(): boolean {
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return false;
    if (this.ctrl.cameraMode !== 'walk' || this.localApproach !== null) return false;
    // Allow players waiting for their turn, spectators, or practice walk-around
    if (this.isSpectator) return true;
    if (this.matchState.matchMode === 'practice') return true;
    return !this.canLocalAct();
  }

  private toggleLocalSofaSit() {
    if (this.ctrl.seatedSeat >= 0) {
      this.standUpFromSofa(true);
      this.sound.playUiClick('tap');
      return;
    }
    if (!this.canLocalUseSofa()) return;
    const mapId = this.scene3d.getActiveMapId();
    if (distanceToSofa(mapId, this.ctrl.walkX, this.ctrl.walkZ) > 1.45) return;
    const seatIdx = pickNearestFreeSofaSeat(
      mapId,
      this.ctrl.walkX,
      this.ctrl.walkZ,
      this.getOccupiedSofaSeats()
    );
    if (seatIdx < 0) {
      this.hud.showNoticeToast('Ghế đã hết chỗ');
      return;
    }
    const pose = getSofaSeatPose(mapId, seatIdx);
    this.localEmote = null;
    this.ctrl.clearMovementInputs();
    this.ctrl.seatedSeat = seatIdx;
    this.ctrl.walkX = pose.x;
    this.ctrl.walkZ = pose.z;
    this.ctrl.walkYaw = pose.yaw;
    this.ctrl.walkPitch = -0.14;
    this.ctrl.walkSpeed = 0;
    this.sound.playUiClick('tap');
    this.hud.setSofaPrompt('stand');
  }

  private updateSofaPrompt() {
    if (this.inMenu || !this.matchState || this.matchState.gameOver || this.ctrl.cameraMode !== 'walk') {
      if (this.ctrl.seatedSeat >= 0) this.standUpFromSofa(false);
      this.hud.setSofaPrompt('none');
      return;
    }
    if (this.ctrl.seatedSeat >= 0) {
      this.hud.setSofaPrompt('stand');
      return;
    }
    if (!this.canLocalUseSofa()) {
      this.hud.setSofaPrompt('none');
      return;
    }
    const mapId = this.scene3d.getActiveMapId();
    const near = distanceToSofa(mapId, this.ctrl.walkX, this.ctrl.walkZ) <= 1.45;
    this.hud.setSofaPrompt(near ? 'sit' : 'none');
  }

  private chalkCooldownUntilMs = 0;

  private canLocalChalkAtRail(): boolean {
    if (
      this.inMenu ||
      !this.matchState ||
      this.matchState.gameOver ||
      this.isSpectator ||
      this.localPlayerIndex < 0
    ) {
      return false;
    }
    if (!isChalkMechanismEnabled(this.matchState)) return false;
    if (this.ctrl.cameraMode !== 'walk' || this.ctrl.seatedSeat >= 0) return false;
    if (this.strikeAnim?.active) return false;
    if (performance.now() < this.chalkCooldownUntilMs) return false;
    return this.findNearestChalkCubeInRange() >= 0;
  }

  private findNearestChalkCubeInRange(): number {
    if (!this.matchState || !isChalkMechanismEnabled(this.matchState)) return -1;
    const spots = this.matchState.chalkSpots?.length
      ? this.matchState.chalkSpots
      : this.matchState.chalkSpot
      ? [this.matchState.chalkSpot]
      : [];
    let bestIdx = -1;
    let bestDist = 1.22;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      const d = Math.hypot(this.ctrl.walkX - s.x, this.ctrl.walkZ - s.z);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private updateChalkPrompt() {
    this.hud.setChalkPrompt(this.canLocalChalkAtRail());
  }

  private enterAimAtCueBall(snap = true) {
    this.standUpFromSofa(true);
    this.localEmote = null;
    this.localApproach = null;
    this.shotAnchorPos = null;
    this.ctrl.clearMovementInputs();
    this.ctrl.setCameraMode('aim');
    if (snap) {
      this.scene3d.snapCamera();
    }
    this.refreshHUD();
  }

  private enterFreeWalk() {
    this.localApproach = null;
    this.ctrl.setCameraMode('walk');
    this.refreshHUD();
  }

  private pickNearestLegalAimAngle(cuePos: { x: number; z: number }): number {
    const cueId = getActiveCueBallId(this.matchState);
    const legalIds = getLegalTargetBallIds(this.matchState, this.balls, this.localPlayerIndex);
    let bestBall: BallState | null = null;
    let bestDist = Infinity;
    for (const id of legalIds) {
      if (id === cueId) continue;
      const b = this.balls.find((item) => item.id === id && !item.pocketed);
      if (!b) continue;
      const d = Math.hypot(b.pos.x - cuePos.x, b.pos.z - cuePos.z);
      if (d < bestDist) {
        bestDist = d;
        bestBall = b;
      }
    }
    return bestBall
      ? Math.atan2(bestBall.pos.z - cuePos.z, bestBall.pos.x - cuePos.x)
      : this.ctrl.aimAngle;
  }

  private beginLocalApproachToCueBall(autoPickTarget = true) {
    this.standUpFromSofa(true);
    this.shotAnchorPos = null;
    this.ctrl.clearMovementInputs();
    if (!this.matchState || this.matchState.gameOver || !this.canLocalAct()) return;

    if (this.matchState.ballInHand) {
      this.localApproach = null;
      this.ctrl.placementTopView = false;
      this.ctrl.isDraggingCueBall = false;
      this.dragCamAnchorPos = null;
      const cueId = getActiveCueBallId(this.matchState);
      const cue = this.balls.find((b) => b.id === cueId);
      if (cue) {
        const needsSpot =
          cue.pocketed ||
          cue.offTable ||
          !isValidBallPlacement(
            cue.pos.x,
            cue.pos.z,
            cueId,
            this.balls,
            this.spec,
            this.matchState.ballInHandBehindHeadString
          );
        if (needsSpot) {
          const safe = findSafeBallSpot(
            this.spec.headStringX,
            0,
            cueId,
            this.balls,
            this.spec,
            this.matchState.ballInHandBehindHeadString
          );
          this.moveCueBallInHand(safe.x, safe.z, true);
        } else {
          this.ctrl.placementPreview = { x: cue.pos.x, z: cue.pos.z, valid: true };
        }
        if (autoPickTarget) {
          this.ctrl.aimAngle = this.pickNearestLegalAimAngle(cue.pos);
        }
      }
      this.ctrl.setCameraMode('aim');
      this.refreshHUD();
      return;
    }

    this.ensureActiveCueBallOnTable();
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue || cue.pocketed) {
      this.enterAimAtCueBall(false);
      return;
    }

    if (autoPickTarget) {
      this.ctrl.aimAngle = this.pickNearestLegalAimAngle(cue.pos);
    }

    const oppPos =
      this.matchState.matchMode === 'practice'
        ? null
        : { x: this.oppVisual.x, z: this.oppVisual.z };
    const stand = computeStandingPosBehindCueBall(cue.pos, this.ctrl.aimAngle, this.spec, oppPos);
    const directDist = Math.hypot(stand.x - this.ctrl.walkX, stand.z - this.ctrl.walkZ);

    if (directDist < 0.24) {
      this.ctrl.walkX = stand.x;
      this.ctrl.walkZ = stand.z;
      this.ctrl.walkYaw = stand.yaw;
      this.ctrl.walkSpeed = 0;
      this.enterAimAtCueBall(false);
      return;
    }

    const startPt = { x: this.ctrl.walkX, z: this.ctrl.walkZ };
    const route = computeTableSafeWalkWaypoints(startPt, stand, this.spec, oppPos ?? undefined);
    let pathLen = 0;
    let prev = startPt;
    for (const wp of route) {
      pathLen += Math.hypot(wp.x - prev.x, wp.z - prev.z);
      prev = wp;
    }
    pathLen += Math.hypot(stand.x - prev.x, stand.z - prev.z);

    // Keep the approach within the walking clip's useful stride range.
    const speedScale = Math.max(1, Math.min(1.23, pathLen / 3.2));

    this.localApproach = {
      walk: {
        route,
        stand,
        spectator: oppPos ?? { x: 99, z: 99 },
      },
      actor: {
        x: this.ctrl.walkX,
        z: this.ctrl.walkZ,
        yaw: this.ctrl.walkYaw,
        speed: 0,
        mode: 'walk',
      },
      speedScale,
      elapsed: 0,
    };
    this.ctrl.setCameraMode('aim');
    this.refreshHUD();
  }

  private finishLocalApproachImmediate() {
    if (!this.localApproach) return;
    const stand = this.localApproach.walk.stand;
    this.localApproach = null;
    this.ctrl.walkX = stand.x;
    this.ctrl.walkZ = stand.z;
    this.ctrl.walkYaw = stand.yaw;
    this.ctrl.walkSpeed = 0;
    this.refreshHUD();
  }

  private updateLocalApproach(dt: number) {
    const ap = this.localApproach;
    if (!ap) return;
    if (this.inMenu || !this.matchState || !this.canLocalAct() || this.matchState.ballInHand) {
      this.localApproach = null;
      this.ctrl.walkSpeed = 0;
      return;
    }

    ap.elapsed += dt;
    const oppPos =
      this.matchState.matchMode === 'practice'
        ? null
        : { x: this.oppVisual.x, z: this.oppVisual.z };
    const arrived = advanceAIWalk(ap.walk, ap.actor, oppPos, this.spec, dt, ap.speedScale);
    this.ctrl.walkX = ap.actor.x;
    this.ctrl.walkZ = ap.actor.z;
    this.ctrl.walkYaw = ap.actor.yaw;
    this.ctrl.walkSpeed = ap.actor.speed;
    if (ap.actor.speed > 0.25 && !this.paused) {
      this.sound.playFootstep();
    }

    if (arrived) {
      this.finishLocalApproachImmediate();
    }
  }

  private toggleLookAroundInTurn() {
    if (!this.canLocalAct()) return;
    if (this.localApproach) {
      // Pressing F while auto-walking switches straight into manual walk from current stride position
      this.localApproach = null;
      this.ctrl.walkSpeed = 0;
      this.enterFreeWalk();
      return;
    }
    if (this.ctrl.cameraMode === 'aim') {
      const cueId = getActiveCueBallId(this.matchState);
      const cue = this.balls.find((b) => b.id === cueId);
      const anchorX = !cue || cue.pocketed ? this.spec.headStringX : cue.pos.x;
      const anchorZ = !cue || cue.pocketed ? 0 : cue.pos.z;
      const stand = computeStandingPosBehindCueBall(
        { x: anchorX, z: anchorZ },
        this.ctrl.aimAngle,
        this.spec,
        this.matchState.matchMode === 'practice'
          ? null
          : { x: this.oppVisual.x, z: this.oppVisual.z }
      );
      this.ctrl.syncWalkPose(stand.x, stand.z, 0, 0, -0.24);
      this.enterFreeWalk();
    } else {
      // Walk back around the table rails to the cue ball (instant aim on touch/drag)
      this.beginLocalApproachToCueBall(false);
    }
  }

  private chalkCue() {
    if (!this.matchState || !this.canLocalChalkAtRail()) return;
    const cubeIndex = this.findNearestChalkCubeInRange();
    if (cubeIndex < 0) return;
    this.chalkCooldownUntilMs = performance.now() + 920;
    this.hud.triggerChalkSpinFeedback();

    const seatIdx = this.localPlayerIndex;
    const pl = this.matchState.players[seatIdx];
    if (pl) {
      pl.chalkCharges = MAX_CHALK_CHARGES;
      pl.noChalkStreak = 0;
    }
    if (this.matchState.activePlayerIndex === seatIdx) {
      this.matchState.chalkRemaining = MAX_CHALK_CHARGES;
    }

    const res = applyChalkCubeUse(this.matchState.gameMode, this.matchState.chalkSpots, cubeIndex);
    this.matchState.chalkSpots = res.nextSpots;
    this.matchState.chalkSpot = { ...res.nextSpots[0] };

    this.sound.playChalk();
    this.scene3d.playChalkSpinVisual(this.matchState.gameMode, res.fromSpot, res.nextSpot, res.usedIndex);

    if (this.matchState.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({
        type: 'chalk_cue',
        seat: seatIdx,
        cubeIndex: res.usedIndex,
        nextSpot: res.nextSpot,
      });
    }
    this.refreshHUD();
  }

  private moveCueBallInHand(x: number, z: number, commitSync = true) {
    if (!this.matchState || !this.matchState.ballInHand) return;
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue) return;
    cue.pocketed = false;
    cue.offTable = false;
    cue.pocketIndex = -1;
    cue.pos.x = x;
    cue.pos.z = z;
    cue.pos.y = this.spec.bedY + cue.radius;
    cue.vel.x = cue.vel.y = cue.vel.z = 0;
    cue.omega.x = cue.omega.y = cue.omega.z = 0;

    this.ctrl.placementPreview = { x, z, valid: true };
    this.scene3d.syncBalls(this.balls, this.spec);

    if (this.matchState.matchMode === 'online') {
      const now = performance.now();
      if (commitSync || now - this.lastPlaceSyncAt >= 90) {
        this.lastPlaceSyncAt = now;
        this.net.send({ type: 'place_cue_ball', x, z, cueBallId: cueId, keepBallInHand: true });
      }
    }
  }

  private confirmBallPlacement(lockPointer = true) {
    if (!this.matchState || !this.matchState.ballInHand || !this.canLocalAct()) return;
    const cueId = getActiveCueBallId(this.matchState);
    const cueBall = this.balls.find((b) => b.id === cueId);
    if (!cueBall) return;

    if (
      cueBall.pocketed ||
      cueBall.offTable ||
      !isValidBallPlacement(
        cueBall.pos.x,
        cueBall.pos.z,
        cueId,
        this.balls,
        this.spec,
        this.matchState.ballInHandBehindHeadString
      )
    ) {
      const safe = findSafeBallSpot(
        cueBall.pos.x,
        cueBall.pos.z,
        cueId,
        this.balls,
        this.spec,
        this.matchState.ballInHandBehindHeadString
      );
      cueBall.pocketed = false;
      cueBall.offTable = false;
      cueBall.pocketIndex = -1;
      cueBall.pos.x = safe.x;
      cueBall.pos.z = safe.z;
      cueBall.pos.y = this.spec.bedY + cueBall.radius;
      this.scene3d.syncBalls(this.balls, this.spec);
    }

    this.matchState.ballInHand = false;
    this.matchState.ballInHandBehindHeadString = false;
    this.matchState.phase = 'aiming';
    this.ctrl.placementTopView = false;
    this.ctrl.isDraggingCueBall = false;
    this.ctrl.placementPreview = null;
    this.dragCamAnchorPos = null;

    if (this.matchState.matchMode === 'online') {
      this.net.send({
        type: 'place_cue_ball',
        x: cueBall.pos.x,
        z: cueBall.pos.z,
        cueBallId: cueId,
        keepBallInHand: false,
      });
    }

    if (lockPointer && this.ctrl.isDesktop) {
      this.ctrl.cursorUnlocked = false;
      this.ctrl.requestCameraPointerLock();
    } else {
      this.ctrl.syncPointerLockState();
    }
    this.refreshHUD();
  }

  private placeCueBall(x: number, z: number) {
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (!cue) return;
    cue.pocketed = false;
    cue.offTable = false;
    cue.pocketIndex = -1;
    cue.pos.x = x;
    cue.pos.z = z;
    cue.pos.y = this.spec.bedY + cue.radius;
    cue.vel.x = cue.vel.y = cue.vel.z = 0;
    cue.omega.x = cue.omega.y = cue.omega.z = 0;

    this.matchState.ballInHand = false;
    this.matchState.phase = 'aiming';
    this.shotAnchorPos = null;
    this.matchState.statusBanner = 'Đã đặt bi cái — Tự xoay cơ & chọn lực để đánh!';
    this.scene3d.syncBalls(this.balls, this.spec);

    if (this.matchState.matchMode === 'online') {
      this.net.send({ type: 'place_cue_ball', x, z, cueBallId: cueId });
    }
    if (this.canLocalAct()) {
      this.beginLocalApproachToCueBall(true);
    } else {
      this.refreshHUD();
    }
  }

  private undoLastShot() {
    if (this.matchState.matchMode !== 'practice' || this.undoStack.length === 0) return;
    const prev = this.undoStack.pop()!;
    this.balls = cloneBalls(prev.balls);
    this.matchState = structuredClone(prev.match);
    this.strikeAnim = null;
    this.shotRecorder = null;
    this.shotAnchorPos = null;
    this.scene3d.syncBalls(this.balls, this.spec);
    this.enterAimAtCueBall(true);
  }

  private triggerLocalShot(power: number) {
    if (!this.canLocalAct()) return;
    this.finishLocalApproachImmediate();
    try {
      this.sound.unlock();
    } catch {
      // ignore WebAudio unlock issues
    }
    this.ctrl.pullbackNorm = 0;

    this.ensureActiveCueBallOnTable();
    const cueId = getActiveCueBallId(this.matchState);
    const cueBall = this.balls.find((b) => b.id === cueId);
    if (!cueBall || cueBall.pocketed) return;

    if (this.matchState.ballInHand) {
      if (
        !isValidBallPlacement(
          cueBall.pos.x,
          cueBall.pos.z,
          cueId,
          this.balls,
          this.spec,
          this.matchState.ballInHandBehindHeadString
        )
      ) {
        const safe = findSafeBallSpot(
          cueBall.pos.x,
          cueBall.pos.z,
          cueId,
          this.balls,
          this.spec,
          this.matchState.ballInHandBehindHeadString
        );
        cueBall.pos.x = safe.x;
        cueBall.pos.z = safe.z;
        cueBall.pos.y = this.spec.bedY + cueBall.radius;
        this.scene3d.syncBalls(this.balls, this.spec);
      }
      this.matchState.ballInHand = false;
      this.matchState.ballInHandBehindHeadString = false;
      this.matchState.phase = 'aiming';
      this.ctrl.placementTopView = false;
      this.ctrl.isDraggingCueBall = false;
      this.ctrl.placementPreview = null;
      this.dragCamAnchorPos = null;
      this.ctrl.syncPointerLockState();
      if (this.matchState.matchMode === 'online') {
        this.net.send({
          type: 'place_cue_ball',
          x: cueBall.pos.x,
          z: cueBall.pos.z,
          cueBallId: cueId,
          keepBallInHand: false,
        });
      }
    }

    const shooterIdx =
      this.localPlayerIndex >= 0 ? this.localPlayerIndex : this.matchState.activePlayerIndex;
    const chalkRoll = rollShotChalkMiscue(
      this.matchState,
      shooterIdx,
      this.ctrl.tipOffsetX,
      this.ctrl.tipOffsetY
    );
    const params: ShotParams = {
      cueBallId: cueId,
      aimAngle: this.ctrl.aimAngle,
      elevationDeg: this.ctrl.elevationDeg,
      tipOffsetX: this.ctrl.tipOffsetX,
      tipOffsetY: this.ctrl.tipOffsetY,
      power: Math.max(0.05, Math.min(1.0, power)),
      chalked: chalkRoll.chalked,
      autoChalk: this.matchState.autoChalk,
      ...(chalkRoll.miscued
        ? {
            miscued: true,
            miscueYawDelta: chalkRoll.miscueYawDelta,
            miscuePowerScale: chalkRoll.miscuePowerScale,
          }
        : {}),
    };
    this.ctrl.elevationDeg = 5;

    if (this.matchState.matchMode === 'practice') {
      this.undoStack.push({
        balls: cloneBalls(this.balls),
        match: structuredClone(this.matchState),
      });
      if (this.undoStack.length > 12) this.undoStack.shift();
    }

    const shotId = ++this.shotSeq;
    if (this.matchState.matchMode === 'online') {
      this.lastLiveBallsRecvSeq = 0;
      const impactMs = Math.round(strokeImpactTime(params.power) * 1000);
      const strikeAtMs = this.net.getServerNow() + impactMs;
      this.net.send({
        type: 'take_shot',
        shotId,
        strikeAtMs,
        shooterIndex: this.localPlayerIndex,
        params,
        ballsBefore: cloneBalls(this.balls),
      });
    }

    this.beginShotAnimation(params, true, shotId, 1.0, 0);
    this.refreshHUD();
  }

  private resetShotSimulationBuffers() {
    this.physAccumulator = 0;
    this.prevSimBalls = null;
    this.currentShotTick = 0;
    this.simulatingElapsed = 0;
    this.guestPostStopElapsed = 0;
    this.lastResyncReqAt = 0;
    this.shotTickHistory.clear();
    this.ballVisualOffsets.clear();
  }

  private syncPrevSimBallsInPlace() {
    if (!this.prevSimBalls || this.prevSimBalls.length !== this.balls.length) {
      this.prevSimBalls = cloneBalls(this.balls);
      return;
    }
    for (let i = 0; i < this.balls.length; i++) {
      const src = this.balls[i];
      const dst = this.prevSimBalls[i];
      dst.id = src.id;
      dst.pocketed = src.pocketed;
      dst.pocketIndex = src.pocketIndex;
      dst.inAir = src.inAir;
      dst.offTable = src.offTable;
      dst.pos.x = src.pos.x;
      dst.pos.y = src.pos.y;
      dst.pos.z = src.pos.z;
      dst.quat.x = src.quat.x;
      dst.quat.y = src.quat.y;
      dst.quat.z = src.quat.z;
      dst.quat.w = src.quat.w;
    }
  }

  private recordShotTickSnapshot(tick: number) {
    this.shotTickHistory.set(
      tick,
      this.balls.map((b) => ({
        id: b.id,
        x: b.pos.x,
        y: b.pos.y,
        z: b.pos.z,
        pocketed: b.pocketed,
      }))
    );
    if (this.shotTickHistory.size > 140) {
      const cutoff = tick - 128;
      for (const k of this.shotTickHistory.keys()) {
        if (k < cutoff) this.shotTickHistory.delete(k);
      }
    }
  }

  private applyLiveBallTuplesToState(tuples: LiveBallTuple[]) {
    const byId = new Map(this.balls.map((b) => [b.id, b]));
    for (const tup of tuples) {
      const [id, x, y, z, vx, vy, vz, wx, wy, wz, qx, qy, qz, qw, flags] = tup;
      const b = byId.get(id);
      if (!b) continue;
      b.pos.x = x;
      b.pos.y = y;
      b.pos.z = z;
      b.vel.x = vx;
      b.vel.y = vy;
      b.vel.z = vz;
      b.omega.x = wx;
      b.omega.y = wy;
      b.omega.z = wz;
      b.quat.x = qx;
      b.quat.y = qy;
      b.quat.z = qz;
      b.quat.w = qw;
      b.pocketed = (flags & 1) !== 0;
      b.inAir = (flags & 2) !== 0;
      b.offTable = (flags & 32) !== 0;
      b.pocketIndex = b.pocketed ? Math.max(0, ((flags >> 2) & 7) - 1) : -1;
    }
  }

  /**
   * Compares Host's authoritative keyframe at `hostTick` against Guest's recorded
   * history at the EXACT same `hostTick`. Eliminates latency-induced rubber-banding
   * completely while correcting any rare cross-CPU float drift via rewind + fast-forward.
   */
  private reconcileGuestLiveBalls(hostTick: number, tuples: LiveBallTuple[]) {
    const hist = this.shotTickHistory.get(hostTick);
    if (hist) {
      const histById = new Map(hist.map((h) => [h.id, h]));
      let maxErr = 0;
      let pocketMismatch = false;
      for (const tup of tuples) {
        const h = histById.get(tup[0]);
        if (!h) continue;
        const pk = (tup[14] & 1) !== 0;
        if (pk !== h.pocketed) {
          pocketMismatch = true;
          break;
        }
        const err = Math.hypot(tup[1] - h.x, tup[3] - h.z);
        if (err > maxErr) maxErr = err;
      }

      // Trajectory matches within 2.5mm at the exact same tick -> touch NOTHING!
      if (!pocketMismatch && maxErr < 0.0025) {
        return;
      }

      // Rare cross-CPU floating-point divergence -> rewind to hostTick & fast-forward back to currentShotTick
      const oldPos = new Map(
        this.balls.map((b) => {
          const prevOff = this.ballVisualOffsets.get(b.id);
          return [
            b.id,
            {
              x: b.pos.x + (prevOff?.x ?? 0),
              z: b.pos.z + (prevOff?.z ?? 0),
              pocketed: b.pocketed,
            },
          ];
        })
      );

      this.applyLiveBallTuplesToState(tuples);
      this.recordShotTickSnapshot(hostTick);
      this.syncPrevSimBallsInPlace();

      const targetTick = Math.max(hostTick, this.currentShotTick);
      const catchup = Math.min(128, targetTick - hostTick);
      for (let s = 1; s <= catchup; s++) {
        this.syncPrevSimBallsInPlace();
        stepPhysicsSubstep(this.balls, this.spec);
        this.recordShotTickSnapshot(hostTick + s);
      }
      this.currentShotTick = hostTick + catchup;

      for (const b of this.balls) {
        const old = oldPos.get(b.id);
        if (!old || old.pocketed !== b.pocketed) {
          this.ballVisualOffsets.delete(b.id);
          continue;
        }
        const dx = old.x - b.pos.x;
        const dz = old.z - b.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 0.22) {
          this.ballVisualOffsets.set(b.id, { x: dx, z: dz });
        } else {
          this.ballVisualOffsets.delete(b.id);
        }
      }
      return;
    }

    // If Guest fell behind Host (e.g. background tab throttle), jump cleanly to Host's latest tick
    if (hostTick > this.currentShotTick) {
      const oldPos = new Map(this.balls.map((b) => [b.id, { x: b.pos.x, z: b.pos.z, pocketed: b.pocketed }]));
      this.applyLiveBallTuplesToState(tuples);
      this.currentShotTick = hostTick;
      this.physAccumulator = 0;
      this.syncPrevSimBallsInPlace();
      this.recordShotTickSnapshot(hostTick);
      for (const b of this.balls) {
        const old = oldPos.get(b.id);
        if (old && old.pocketed === b.pocketed) {
          const dx = old.x - b.pos.x;
          const dz = old.z - b.pos.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.001 && d < 0.18) {
            this.ballVisualOffsets.set(b.id, { x: dx, z: dz });
          }
        }
      }
    }
  }

  private applyShotImpactOnce(sa: NonNullable<BilliardsGameApp['strikeAnim']>) {
    if (sa.applied) return;
    // Early live_balls must advance the animation to contact as well.
    sa.timer = Math.max(sa.timer, strokeImpactTime(sa.params.power));
    sa.applied = true;
    this.resetShotSimulationBuffers();

    const p = sa.params;
    const { miscued } = applyCueStrike(this.balls, this.spec, p);
    this.shotRecorder = new ShotRecorder(p.cueBallId, miscued);
    this.matchState.phase = 'simulating';
    this.syncPrevSimBallsInPlace();
    this.recordShotTickSnapshot(0);
    this.lastLiveBallsSentAt = 0;

    // Reset AFK warning streak on real shot & initialize real-time combo tracker
    const shooterIdx = this.matchState.activePlayerIndex;
    const shooterPl = this.matchState.players[shooterIdx];
    if (shooterPl && (shooterPl.afkWarnings ?? 0) > 0) {
      shooterPl.afkWarnings = 0;
      if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host') {
        this.net.reportSeatAfkWarning(shooterIdx, 0);
      }
    }
    if (this.liveComboShooterIdx !== shooterIdx) {
      this.liveComboShooterIdx = shooterIdx;
      this.liveComboCount = shooterPl?.currentRun ?? 0;
    }
    this.liveComboCaromTriggered = false;
    this.liveComboCaromHitBalls.clear();
    this.liveComboCaromCushions = 0;
    this.liveComboPocketedThisShot.clear();
    this.liveComboMiscued = miscued;
    if (miscued) {
      this.liveComboCount = 0;
      this.hud.clearCombo();
    }

    try {
      const shooterCue = this.matchState.players[this.matchState.activePlayerIndex]?.cue;
      this.sound.playCueStrike(p.power, miscued, shooterCue);
    } catch {
      // never let audio failure interrupt shot simulation
    }
    if (miscued) {
      const shooterName = this.matchState.players[this.matchState.activePlayerIndex]?.name || 'Cơ thủ';
      this.hud.showNoticeToast(`${shooterName} tẹt cơ do hết lơ!`, 2100);
    }
    const cue = this.balls.find((b) => b.id === p.cueBallId);
    if (cue) {
      this.scene3d.spawnChalkPuff(
        cue.pos.x,
        cue.pos.y,
        cue.pos.z,
        miscued ? '#ef4444' : '#7dd3fc',
        miscued ? 18 : 8
      );
    }

    if (sa.catchupTicks > 0) {
      const isOnlineGuest =
        this.matchState.matchMode === 'online' && this.net.getRole() === 'guest';
      for (let s = 0; s < sa.catchupTicks; s++) {
        this.syncPrevSimBallsInPlace();
        stepPhysicsSubstep(this.balls, this.spec, isOnlineGuest ? undefined : this.shotRecorder);
        this.currentShotTick += 1;
        this.recordShotTickSnapshot(this.currentShotTick);
        if (!isOnlineGuest && !areBallsMoving(this.balls)) break;
      }
    }

    this.refreshHUD();
  }

  private beginShotAnimation(
    params: ShotParams,
    shooterIsLocal: boolean,
    shotId = ++this.shotSeq,
    timeScale = 1.0,
    catchupTicks = 0
  ) {
    this.activeShotId = shotId;
    this.stopInstantReplay(true);
    this.ballsBeforeShot = cloneBalls(this.balls);
    this.lastShotRecord = {
      ballsBefore: cloneBalls(this.balls),
      params: structuredClone(params),
    };
    this.resetShotSimulationBuffers();
    this.matchState.liveCueCushions = 0;
    this.matchState.liveHitBalls = [];

    // Do NOT override local player's aimAngle or shot anchor if opponent is shooting!
    if (shooterIsLocal) {
      this.ctrl.aimAngle = params.aimAngle;
      this.ctrl.elevationDeg = params.elevationDeg;
      this.ctrl.tipOffsetX = params.tipOffsetX;
      this.ctrl.tipOffsetY = params.tipOffsetY;

      const cue = this.balls.find((b) => b.id === params.cueBallId);
      if (cue) {
        this.shotAnchorPos = { x: cue.pos.x, y: cue.pos.y, z: cue.pos.z };
        this.shotAnchorAngle = params.aimAngle;
        const stand = computeStandingPosBehindCueBall(
          cue.pos,
          params.aimAngle,
          this.spec,
          this.matchState.matchMode === 'ai'
            ? { x: this.oppVisual.x, z: this.oppVisual.z }
            : null
        );
        this.ctrl.syncWalkPose(stand.x, stand.z, 0, 0, -0.24);
        if (this.matchState.matchMode === 'online') this.ctrl.walkYaw = stand.yaw;
      }
    }

    const ball = this.balls.find((b) => b.id === params.cueBallId);
    if (!ball) return;
    const startTimer = catchupTicks > 0 ? strokeImpactTime(params.power) : 0;
    if (this.matchState.matchMode === 'online' && !shooterIsLocal) {
      // Retire the buffered aim before playing the authoritative stroke.
      // Keep this stance as the recovery pose if the idle packet is delayed.
      const stand = computeStandingPosBehindCueBall(ball.pos, params.aimAngle, this.spec);
      const recovery = { ...stand, mode: 'idle' as const, speed: 0, pullback: 0 };
      const seat = this.focusSeat();
      this.playerTracks.delete(seat);
      Object.assign(this.oppVisual, recovery);
      const pose = this.remotePoses.get(seat);
      if (pose) {
        Object.assign(pose, recovery, { lookYaw: stand.yaw });
        this.playerTracks.push(seat,pose,performance.now()/1000,.095);
      }
    }
    this.strikeAnim = {
      active: true,
      shotId,
      shooterIsLocal,
      ...captureStroke(ball, params),
      timer: startTimer,
      timeScale,
      catchupTicks,
      applied: false,
    };
    if (catchupTicks > 0) {
      this.applyShotImpactOnce(this.strikeAnim);
    }
  }

  private startAITurnIfNeeded() {
    if (
      this.inMenu ||
      this.matchState.gameOver ||
      this.matchState.matchMode !== 'ai' ||
      this.matchState.activePlayerIndex !== 1 ||
      this.aiTimeline !== null
    ) {
      return;
    }

    if (this.matchState.ballInHand) {
      const spot = chooseAIBallPlacement(this.matchState, this.balls, this.spec);
      this.placeCueBall(spot.x, spot.z);
    }

    // NEVER auto-switch or teleport the user's camera! User stays wherever they chose!
    this.matchState.phase = 'aiThinking';
    this.matchState.statusBanner = `${this.matchState.players[1].name} đang đi vòng quanh bàn đọc đường bi...`;
    this.refreshHUD();

    const plannedShot = computeAIShot(this.matchState, this.balls, this.spec);
    const bot = this.matchState.players[1];
    // After one unchalked attempt the bot replenishes before its next visit.
    if (isChalkMechanismEnabled(this.matchState) && (bot.noChalkStreak ?? 0) > 0) {
      bot.chalkCharges = this.matchState.chalkRemaining = MAX_CHALK_CHARGES;
      bot.noChalkStreak = 0;
      const res = applyChalkCubeUse(this.matchState.gameMode, this.matchState.chalkSpots, 0);
      this.matchState.chalkSpots = res.nextSpots;
      this.matchState.chalkSpot = { ...res.nextSpots[0] };
      this.scene3d.playChalkSpinVisual(this.matchState.gameMode, res.fromSpot, res.nextSpot, res.usedIndex);
    }
    Object.assign(plannedShot, {autoChalk:this.matchState.autoChalk},
      rollShotChalkMiscue(this.matchState, 1, plannedShot.tipOffsetX, plannedShot.tipOffsetY));
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId) ?? this.balls[0];
    const stand = computeStandingPosBehindCueBall(cue.pos, plannedShot.aimAngle, this.spec);
    const spectator = { x: this.ctrl.walkX, z: this.ctrl.walkZ };
    const route = computeTableSafeWalkWaypoints(this.oppVisual, stand, this.spec, spectator);
    this.aiTimeline = {
      stage: 'walking',
      timer: 0,
      walk: { route, stand, spectator },
      plannedShot,
    };
  }

  private updateAI(dt: number) {
    const tl = this.aiTimeline;
    if (!tl || !tl.plannedShot) return;
    const shot: ShotParams = tl.plannedShot;
    if (tl.stage === 'walking') {
      const spectator = { x: this.ctrl.walkX, z: this.ctrl.walkZ };
      if (advanceAIWalk(tl.walk, this.oppVisual, spectator, this.spec, dt)) {
        this.oppVisual.speed = 0;
        this.oppVisual.mode = 'aim';
        this.oppVisual.aimAngle = shot.aimAngle;
        this.oppVisual.elevationDeg = shot.elevationDeg;
        tl.stage = 'aiming';
        tl.timer = 0;
        this.matchState.statusBanner = `${this.matchState.players[1].name} đang vào thế ngắm...`;
        this.refreshHUD();
      }
    } else if (tl.stage === 'aiming') {
      tl.timer += dt;
      this.oppVisual.mode = 'aim';
      this.oppVisual.pullback = 0.23 * Math.sin(Math.PI * Math.min(1, tl.timer / 0.95)) ** 2;
      if (tl.timer >= 0.95) {
        this.aiTimeline = null;
        this.beginShotAnimation(shot, false);
      }
    }
  }

  private sendQuickChat(rawText: string) {
    if (this.inMenu || !this.matchState || this.matchState.matchMode === 'practice') return;
    const now = performance.now();
    if (now - this.lastQuickChatAt < 140) return;
    this.lastQuickChatAt = now;
    const text = rawText.trim().slice(0, 100);
    if (!text) return;

    const localName = this.isSpectator
      ? this.menu.profile.name
      : (this.matchState.players[this.localPlayerIndex]?.name || 'Bạn');
    const localIsAdmin = this.isSpectator
      ? this.profileMgr.isAdmin()
      : Boolean(this.matchState.players[this.localPlayerIndex]?.isAdmin);
    const localIsCoAdmin = this.isSpectator
      ? this.profileMgr.isCoAdmin()
      : Boolean(this.matchState.players[this.localPlayerIndex]?.isCoAdmin);
    const localIsVerified = this.isSpectator
      ? this.profileMgr.isVerified()
      : Boolean(this.matchState.players[this.localPlayerIndex]?.isVerified);
    this.hud.pushChatMessage(localName, text, {
      isSelf: true,
      isSpectator: this.isSpectator,
      isAdmin: localIsAdmin,
      isCoAdmin: localIsCoAdmin,
      isVerified: localIsVerified,
    });
    if (!this.hud.isChatMuted()) {
      try {
        this.sound.unlock();
        this.sound.playChatPop();
      } catch {
        // ignore
      }
    }

    if (this.matchState.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({ type: 'chat_ping', text });
    } else if (this.matchState.matchMode === 'ai' && !this.matchState.gameOver) {
      const aiPlayer = this.matchState.players[1];
      if (aiPlayer?.isAI) {
        if (this.aiChatReplyTimer !== null) {
          window.clearTimeout(this.aiChatReplyTimer);
          this.aiChatReplyTimer = null;
        }
        const reply = this.pickAIChatReply(text);
        const matchRef = this.matchState;
        this.aiChatReplyTimer = window.setTimeout(() => {
          this.aiChatReplyTimer = null;
          if (this.inMenu || this.matchState !== matchRef || matchRef.gameOver) return;
          this.hud.pushChatMessage(aiPlayer.name, reply, { isSelf: false, isSpectator: false });
          if (!this.hud.isChatMuted()) {
            try {
              this.sound.playChatPop();
            } catch {
              // ignore
            }
          }
        }, 900 + Math.random() * 650);
      }
    }
  }

  private pickAIChatReply(playerText: string): string {
    const low = playerText.toLowerCase();
    if (low.includes('hay') || low.includes('đẹp') || low.includes('pro') || low.includes('ghê')) {
      const pool = ['Cảm ơn nhé, tới lượt bạn rồi!', 'Quá khen rồi, cố lên!', 'Vào nhịp là đánh mượt ngay.'];
      return pool[Math.floor(Math.random() * pool.length)];
    }
    if (low.includes('may') || low.includes('hên')) {
      const pool = ['Bi nó tự tìm lỗ đấy 😅', 'Cũng có chút tính toán chứ!', 'Đỏ thì nhận luôn!'];
      return pool[Math.floor(Math.random() * pool.length)];
    }
    if (low.includes('chờ') || low.includes('đợi')) {
      return 'Thoải mái đi, mình chờ bạn ngắm kỹ.';
    }
    if (low.includes('ván nữa') || low.includes('rematch')) {
      return 'Ok luôn, xong ván này làm ván nữa!';
    }
    const general = ['Tập trung cơ tiếp theo nào!', 'Thế bi này hơi căng đấy.', 'Xem đường cơ này của bạn nhé!'];
    return general[Math.floor(Math.random() * general.length)];
  }

  private extendShotClock() {
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return;
    if (this.matchState.matchMode === 'practice') return;
    const seat = this.localPlayerIndex;
    if (this.matchState.activePlayerIndex !== seat || this.clockExtensionsUsed.has(seat)) return;
    if (this.matchState.phase !== 'aiming' && this.matchState.phase !== 'ballPlacement') return;
    this.clockExtensionsUsed.add(seat);
    this.shotClockRemaining = Math.min(90, this.shotClockRemaining + SHOT_CLOCK_EXTENSION_SECONDS);
    if (this.matchState.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({ type: 'shot_clock_extend', seat });
    }
    this.hud.showNoticeToast('Đã cộng thêm +15 giây');
    this.pushHudTelemetry();
  }

  private canStartReplay(): boolean {
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return false;
    if (!this.lastShotRecord || this.strikeAnim?.active) return false;
    if (this.matchState.phase === 'simulating') return false;
    return true;
  }

  private toggleInstantReplay() {
    if (this.activeReplay) {
      this.stopInstantReplay(true);
      this.refreshHUD();
      return;
    }
    if (!this.canStartReplay() || !this.lastShotRecord) return;
    const replayBalls = cloneBalls(this.lastShotRecord.ballsBefore);
    applyCueStrike(replayBalls, this.spec, this.lastShotRecord.params);
    this.activeReplay = {
      savedLiveBalls: cloneBalls(this.balls),
      balls: replayBalls,
      prevBalls: cloneBalls(replayBalls),
      accumulator: 0,
      speed: 0.5,
      holdTimer: 0,
    };
    this.scene3d.syncBalls(this.activeReplay.balls, this.spec);
    this.refreshHUD();
  }

  private setInstantReplaySpeed(speed: 0.5 | 1) {
    if (!this.activeReplay) return;
    this.activeReplay.speed = speed;
    this.refreshHUD();
  }

  private stopInstantReplay(restoreBalls: boolean) {
    if (!this.activeReplay) return;
    const saved = this.activeReplay.savedLiveBalls;
    this.activeReplay = null;
    if (restoreBalls) {
      this.balls = saved;
      this.scene3d.syncBalls(this.balls, this.spec);
    }
  }

  private updateInstantReplay(dt: number) {
    const rep = this.activeReplay;
    if (!rep) return;

    // Auto-exit replay if local online player is running low on shot clock
    if (
      this.matchState?.matchMode === 'online' &&
      this.matchState.activePlayerIndex === this.localPlayerIndex &&
      this.shotClockRemaining <= 8
    ) {
      this.stopInstantReplay(true);
      this.refreshHUD();
      return;
    }

    if (rep.holdTimer > 0) {
      rep.holdTimer -= dt;
      if (rep.holdTimer <= 0) {
        this.stopInstantReplay(true);
        this.refreshHUD();
      }
      return;
    }

    rep.accumulator = Math.min(0.05, rep.accumulator + dt * rep.speed);
    while (rep.accumulator >= FIXED_PHYSICS_DT) {
      rep.accumulator -= FIXED_PHYSICS_DT;
      for (let i = 0; i < rep.balls.length; i++) {
        const src = rep.balls[i];
        const dst = rep.prevBalls[i];
        dst.pos.x = src.pos.x;
        dst.pos.y = src.pos.y;
        dst.pos.z = src.pos.z;
        dst.quat.x = src.quat.x;
        dst.quat.y = src.quat.y;
        dst.quat.z = src.quat.z;
        dst.quat.w = src.quat.w;
        dst.pocketed = src.pocketed;
      }
      stepPhysicsSubstep(rep.balls, this.spec);
      if (!areBallsMoving(rep.balls)) {
        rep.accumulator = 0;
        rep.holdTimer = 0.65;
        break;
      }
    }

    const alpha = Math.min(1, rep.accumulator / FIXED_PHYSICS_DT);
    this.scene3d.syncBalls(rep.balls, this.spec, rep.prevBalls, alpha);
  }

  private updateShotClock(dt: number) {
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return;
    if (this.matchState.matchMode === 'practice') return;
    if (this.isOnlineDisrupted()) return;

    const turnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${this.matchState.activePlayerIndex}`;
    if (turnKey !== this.shotClockTurnKey) {
      this.shotClockTurnKey = turnKey;
      this.shotClockRemaining = SHOT_CLOCK_SECONDS;
      this.lastShotClockTickSec = -1;
      this.pushHudTelemetry();
    }

    // Preserve the existing 1.6s shot clock grace period on longer walks.
    const localWalkingIn = this.localApproach !== null && this.localApproach.elapsed < 1.6;
    const ticking =
      !this.strikeAnim?.active &&
      !localWalkingIn &&
      (this.matchState.phase === 'aiming' ||
        this.matchState.phase === 'ballPlacement' ||
        this.matchState.phase === 'aiThinking');
    if (!ticking) return;

    this.shotClockRemaining = Math.max(0, this.shotClockRemaining - dt);
    // 5-second warning subtle tick sound (plays once per second at 5, 4, 3, 2, 1)
    if (this.shotClockRemaining > 0 && this.shotClockRemaining <= 5) {
      const secInt = Math.ceil(this.shotClockRemaining);
      if (secInt !== this.lastShotClockTickSec) {
        this.lastShotClockTickSec = secInt;
        this.sound.playClockTick(secInt);
      }
    }
    if (this.shotClockRemaining > 0) return;

    // Authoritative turn-timeout enforcement (local in AI mode, Host in Online mode)
    const isAuthority =
      this.matchState.matchMode === 'ai' ||
      (this.matchState.matchMode === 'online' && this.net.getRole() === 'host');
    if (!isAuthority) {
      if (
        this.matchState.matchMode === 'online' &&
        this.net.isConnected() &&
        this.totalTime - this.lastStuckClockResyncAt >= 2.2
      ) {
        this.lastStuckClockResyncAt = this.totalTime;
        this.net.send({ type: 'request_resync' });
      }
      return;
    }

    this.stopInstantReplay(true);
    this.aiTimeline = null;
    const timedOutIdx = this.matchState.activePlayerIndex;
    const timedOutPlayer = this.matchState.players[timedOutIdx];
    let afkWarnings = 1;
    if (timedOutPlayer) {
      timedOutPlayer.fouls += 1;
      timedOutPlayer.currentRun = 0;
      timedOutPlayer.afkWarnings = (timedOutPlayer.afkWarnings ?? 0) + 1;
      afkWarnings = timedOutPlayer.afkWarnings;
    }
    if (this.liveComboShooterIdx === timedOutIdx) {
      this.liveComboCount = 0;
      this.hud.clearCombo();
    }

    // 2 consecutive AFK timeouts in Online mode -> auto-kick player from room
    if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host' && afkWarnings >= 2) {
      this.shotClockRemaining = SHOT_CLOCK_SECONDS;
      this.lastShotClockTickSec = -1;
      this.departedSeats.add(timedOutIdx);
      if (timedOutPlayer) timedOutPlayer.eliminated = true;
      this.net.reportSeatAfkKick(timedOutIdx);
      if (timedOutIdx !== this.localPlayerIndex) {
        this.skipDepartedActiveTurnIfHost(true);
      }
      this.refreshHUD();
      return;
    }

    if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host') {
      this.net.reportSeatAfkWarning(timedOutIdx, afkWarnings);
    }

    let nextIdx = (timedOutIdx + 1) % this.matchState.players.length;
    for (let step = 0; step < this.matchState.players.length; step++) {
      if (!this.departedSeats.has(nextIdx) && !this.matchState.players[nextIdx]?.eliminated) break;
      nextIdx = (nextIdx + 1) % this.matchState.players.length;
    }
    this.matchState.activePlayerIndex = nextIdx;
    this.matchState.turnNumber += 1;
    const isCarom = this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre';
    this.matchState.ballInHand = !isCarom;
    this.matchState.ballInHandBehindHeadString = false;
    this.matchState.isBreakShot = false;
    this.matchState.phase = !isCarom ? 'ballPlacement' : 'aiming';
    const timedOutName = timedOutPlayer?.name || 'Cơ thủ';
    this.matchState.statusBanner = `AFK (${Math.min(2, afkWarnings)}/2) — Bỏ qua lượt của ${timedOutName}, chuyển lượt sang ${this.matchState.players[nextIdx]?.name || 'cơ thủ kế'}`;
    this.shotClockTurnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${nextIdx}`;
    this.shotClockRemaining = SHOT_CLOCK_SECONDS;
    this.lastShotClockTickSec = -1;
    this.ctrl.resetTipOffset();

    if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host') {
      this.net.send({
        type: 'sync_after_shot',
        shotId: ++this.shotSeq,
        totalTicks: 0,
        balls: cloneBalls(this.balls),
        match: this.matchState,
        shotClockSec: SHOT_CLOCK_SECONDS,
      });
    }

    this.startAITurnIfNeeded();
    if (this.canLocalAct()) {
      this.beginLocalApproachToCueBall(true);
    } else {
      this.enterFreeWalk();
    }
    this.hud.showNoticeToast(this.matchState.statusBanner);
  }

  private pushHudTelemetry() {
    if (this.inMenu || !this.matchState) return;
    const isPractice = this.matchState.matchMode === 'practice';
    const isOnline = this.matchState.matchMode === 'online';
    const canExtend =
      !isPractice &&
      !this.matchState.gameOver &&
      this.matchState.activePlayerIndex === this.localPlayerIndex &&
      !this.clockExtensionsUsed.has(this.localPlayerIndex) &&
      (this.matchState.phase === 'aiming' || this.matchState.phase === 'ballPlacement');
    this.hud.updateTelemetry({
      pingMs: isOnline ? this.net.getPingMs() : 0,
      isOnline,
      shotClockSec: !isPractice && !this.matchState.gameOver ? this.shotClockRemaining : null,
      canExtendClock: canExtend,
      canReplay: this.canStartReplay(),
      isReplaying: this.activeReplay !== null,
      replaySpeed: this.activeReplay?.speed ?? 0.5,
    });
  }

  private recordCompletedMatchIfAny() {
    if (this.isSpectator || this.localPlayerIndex < 0) return;
    if (this.currentMatchRecorded || !this.matchState || !this.matchState.gameOver) return;
    this.currentMatchRecorded = true;
    const localPlayer = this.matchState.players[this.localPlayerIndex];
    const winnerIdx = this.matchState.winnerIndex;
    const isTeam2v2 = this.matchState.teamSize === 2 && this.matchState.players.length === 4;
    const won =
      winnerIdx !== null &&
      (isTeam2v2
        ? (localPlayer?.teamIndex ?? (this.localPlayerIndex % 2)) ===
          (this.matchState.players[winnerIdx]?.teamIndex ?? (winnerIdx % 2))
        : winnerIdx === this.localPlayerIndex);
    const highRun = localPlayer?.highRun ?? 0;
    const oppPlayer = this.matchState.players.find((_, i) => i !== this.localPlayerIndex);
    void this.profileMgr
      .recordMatchResult({
        matchKey: this.currentMatchId || `m_${Date.now()}`,
        matchMode: this.matchState.matchMode,
        gameMode: this.matchState.gameMode,
        won,
        highRun,
        isRanked: Boolean(this.matchState.isRanked),
        oppName: oppPlayer?.name || '',
        oppChampion: oppPlayer?.champion,
      })
      .then((rewards) => {
        if (rewards && !this.inMenu && this.matchState?.gameOver) {
          this.hud.setMatchRewards(rewards);
          this.refreshHUD();
        }
      });
  }

  private refreshHUD() {
    if (this.inMenu || !this.matchState) {
      this.ctrl?.syncPointerLockState();
      return;
    }
    this.ctrl.syncPointerLockState();
    this.pushHudTelemetry();
    this.hud.render(this.matchState, this.canLocalAct(), this.balls);
  }

  private focusSeat() {
    const active = this.matchState.activePlayerIndex;
    return active !== this.localPlayerIndex ? active : (active + 1) % this.matchState.players.length;
  }

  private async previewMapSmooth(mapId: MapId): Promise<void> {
    const seq = ++this.mapPreviewSeq;
    const isSameActive = mapId === this.scene3d.getActiveMapId();
    if (isSameActive && !this.mapTransitionVeil?.classList.contains('is-active')) {
      this.staticMenuBgKey = '';
      return;
    }
    this.mapTransitionVeil?.classList.add('is-active');
    try {
      await Promise.all([
        this.scene3d.setMap(mapId),
        new Promise<void>((resolve) => window.setTimeout(resolve, isSameActive ? 0 : 115)),
      ]);
      if (seq !== this.mapPreviewSeq) return;
      this.staticMenuBgKey = '';
      if (!isSameActive) this.mapOrbitBoost = 1.45;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    } finally {
      if (seq === this.mapPreviewSeq) {
        this.mapTransitionVeil?.classList.remove('is-active');
      }
    }
  }

  private updateMenuCinematic(dt:number) {
    this.mapOrbitBoost *= Math.exp(-dt * 4.2);
    if (this.mapOrbitBoost < 0.005) this.mapOrbitBoost = 0;
    this.orbit += dt * (0.1 + this.mapOrbitBoost * 0.45) * this.menu.cameraSpeed;
    const ang = this.orbit;
    const radiusX = 2.8, radiusZ = 2.35;
    const camY = 1.52 + Math.sin(ang*2)*.16;
    this.scene3d.hideMatchPlayers();
    this.scene3d.setCinematicCamera(
      { x: Math.cos(ang) * radiusX, y: camY, z: Math.sin(ang) * radiusZ },
      { x: Math.sin(ang * 0.5) * 0.25, y: 0.84, z: 0 },
      dt,
      2.4
    );
  }

  private loop = () => {
    requestAnimationFrame(this.loop);
    if (this.paused) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.scene3d.recordFrameDelta(rawDt, !this.inMenu);
    this.perfFrameCount += 1;
    const perfSpanSec = (now - this.perfWindowStart) / 1000;
    if (perfSpanSec >= 0.4) {
      const sampleFps = this.perfFrameCount / perfSpanSec;
      this.displayFps = Math.round(this.displayFps * 0.35 + sampleFps * 0.65);
      this.perfFrameCount = 0;
      this.perfWindowStart = now;
      this.hud?.updatePerfMeter(this.displayFps, this.net?.getPingMs() ?? 0);
      if (!this.inMenu && this.matchState?.matchMode === 'online') {
        this.syncNetModalFromHealth();
      }
    }
    const dt = Math.min(0.05, rawDt);
    this.lastFrameTime = now;
    this.totalTime += dt;

    if (this.inMenu) {
      if (!this.menu.needsLiveSceneBackdrop) {
        const bgKey = `${this.menu.activePage}:${this.scene3d.getActiveMapId()}:${this.scene3d.getMapRevision()}:${this.scene3d.getActiveClothId()}:${window.innerWidth}x${window.innerHeight}`;
        if (this.staticMenuBgKey === bgKey) {
          return;
        }
        this.staticMenuBgKey = bgKey;
      } else {
        this.staticMenuBgKey = '';
      }
      this.scene3d.updateCueStick(false, undefined, {
        cueBallId: 0,
        aimAngle: 0,
        elevationDeg: 5,
        tipOffsetX: 0,
        tipOffsetY: 0,
        power: 0.5,
        chalked: true,
        autoChalk: true,
      }, 0);
      this.scene3d.updateAimGuides(false, this.balls, this.spec, {
        cueBallId: 0,
        aimAngle: 0,
        elevationDeg: 5,
        tipOffsetX: 0,
        tipOffsetY: 0,
        power: 0.5,
        chalked: true,
        autoChalk: true,
      }, 'realistic', false, null);
      this.updateMenuCinematic(dt);
      this.scene3d.updateParticles(dt);
      this.scene3d.render();
      return;
    }
    this.staticMenuBgKey = '';

    if (this.isOnlineDisrupted()) {
      this.ctrl.clearMovementInputs();
      this.ctrl.walkSpeed = 0;
      this.localApproach = null;
    } else {
      this.ctrl.update(dt);
      this.updateLocalApproach(dt);
    }
    // Stepping / moving immediately interrupts any active emote and transitions directly into walking
    if (this.localEmote && (this.ctrl.walkSpeed > 0.06 || this.localApproach !== null)) {
      this.localEmote = null;
      this.lastNetSyncTime = 0;
      if (this.localApproach === null && this.ctrl.cameraMode !== 'walk') {
        this.enterFreeWalk();
      }
    }
    this.updateAI(dt);
    this.updateShotClock(dt);
    this.updateInstantReplay(dt);
    if (this.totalTime - this.lastTelemetrySyncAt >= 0.25) {
      this.lastTelemetrySyncAt = this.totalTime;
      this.pushHudTelemetry();
    }

    if (this.localEmote && !this.scene3d.emotePending(this.localEmote.id)) {
      this.localEmote.timer += dt;
      if (this.localEmote.timer >= this.localEmote.duration) this.localEmote = null;
    }
    if (
      this.oppEmote &&
      ((this.oppVisual.mode === 'walk' && this.oppVisual.speed > 0.08) ||
        (this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal))
    ) {
      this.oppEmote = null;
    }
    if (this.oppEmote && !this.scene3d.emotePending(this.oppEmote.id)) {
      this.oppEmote.timer += dt;
      if (this.oppEmote.timer >= this.oppEmote.duration) this.oppEmote = null;
    }
    for (const [seatKey, em] of this.seatEmotes.entries()) {
      const seatPose = this.remotePoses.get(seatKey);
      if (seatPose?.mode === 'walk' && (seatPose.speed ?? 0) > 0.08) {
        this.seatEmotes.delete(seatKey);
        continue;
      }
      if (!this.scene3d.emotePending(em.id)) {
        em.timer += dt;
        if (em.timer >= em.duration) this.seatEmotes.delete(seatKey);
      }
    }
    for (const [specKey, em] of this.spectatorEmotes.entries()) {
      const spPose = this.spectatorPoses.get(specKey);
      if (spPose?.mode === 'walk' && (spPose.speed ?? 0) > 0.08) {
        this.spectatorEmotes.delete(specKey);
        continue;
      }
      if (!this.scene3d.emotePending(em.id)) {
        em.timer += dt;
        if (em.timer >= em.duration) this.spectatorEmotes.delete(specKey);
      }
    }

    if (this.postShotHoldTimer > 0 && this.matchState?.phase !== 'simulating') {
      this.postShotHoldTimer = Math.max(0, this.postShotHoldTimer - dt);
      if (this.postShotHoldTimer === 0) {
        this.finishPostShotTransition();
      }
    }

    // 3-Phase Cue Stroke Animation (Backswing -> Thrust -> Follow-through)
    let animPullNorm = this.ctrl.pullbackNorm;
    this.localStrikeThrust = 0;
    this.oppVisual.strikeThrust = 0;

    if (this.strikeAnim && this.strikeAnim.active) {
      const sa = this.strikeAnim;
      sa.timer += dt * sa.timeScale;
      const stroke = sampleStroke(sa.timer, sa.params.power);
      if (sa.shooterIsLocal) {
        animPullNorm = stroke.pullback;
        this.localStrikeThrust = stroke.thrust;
      } else {
        this.oppVisual.pullback = stroke.pullback;
        this.oppVisual.strikeThrust = stroke.thrust;
      }
      if (stroke.hit && !sa.applied) {
        this.applyShotImpactOnce(sa);
      }

      if (stroke.done) {
        sa.active = false;
        if (sa.shooterIsLocal) {
          // Only leave aim camera once BOTH ball simulation and post-shot observation hold finish
          if (this.matchState.phase !== 'simulating' && this.postShotHoldTimer <= 0) {
            if (this.canLocalAct()) {
              this.beginLocalApproachToCueBall(true);
            } else {
              this.enterFreeWalk();
            }
          }
        } else {
          this.oppVisual.pullback = 0;
          this.oppVisual.strikeThrust = 0;
          this.oppVisual.mode = 'idle';
          if (this.matchState.matchMode === 'ai') {
            // leaveStance eases the rig back out to this walking position.
            Object.assign(this.oppVisual, clampAvatarPosition(this.oppVisual.x, this.oppVisual.z, this.spec));
          }
        }
      }
    }

    // Deterministic 240Hz Fixed-Timestep Simulation + Render Interpolation + Same-Tick Keyframes
    if (this.matchState?.phase === 'simulating' && this.shotRecorder) {
      const isOnlineGuest =
        this.matchState.matchMode === 'online' && this.net.getRole() === 'guest';

      if (this.ballVisualOffsets.size > 0) {
        const decay = Math.exp(-26 * dt);
        for (const [bid, off] of this.ballVisualOffsets.entries()) {
          off.x *= decay;
          off.z *= decay;
          if (Math.hypot(off.x, off.z) < 0.0005) {
            this.ballVisualOffsets.delete(bid);
          }
        }
      }

      const triggerComboStep = (delta = 1) => {
        this.liveComboCount += delta;
        this.hud.showCombo(this.liveComboCount);
        this.sound.playCombo(this.liveComboCount);
        if (this.liveComboCount >= 7) {
          this.scene3d.triggerCameraShake(0.018, 0.26);
        }
      };

      const isLegalComboPocketBall = (ballId: number): boolean => {
        if (!this.matchState || ballId <= 0) return false;
        const gm = this.matchState.gameMode;
        if (gm === 'pool9') return ballId >= 1 && ballId <= 9;
        if (gm === 'pool8') {
          const pl = this.matchState.players[this.matchState.activePlayerIndex];
          const grp = pl?.poolGroup ?? 'none';
          if (ballId === 8) {
            if (grp === 'solid') {
              return !this.balls.some((b) => b.id >= 1 && b.id <= 7 && !b.pocketed);
            }
            if (grp === 'stripe') {
              return !this.balls.some((b) => b.id >= 9 && b.id <= 15 && !b.pocketed);
            }
            return false;
          }
          if (grp === 'solid') return ballId >= 1 && ballId <= 7;
          if (grp === 'stripe') return ballId >= 9 && ballId <= 15;
          return ballId >= 1 && ballId <= 15;
        }
        return false;
      };

      const physCallbacks: PhysicsCallbacks = {
        onBallHit: (a, b, speed) => {
          this.sound.playBallHit(speed);
          if (
            !this.liveComboMiscued &&
            !this.liveComboCaromTriggered &&
            (this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre')
          ) {
            const cueId = this.shotRecorder?.cueBallId ?? getActiveCueBallId(this.matchState);
            if (a === cueId && b !== cueId) this.liveComboCaromHitBalls.add(b);
            else if (b === cueId && a !== cueId) this.liveComboCaromHitBalls.add(a);
            if (this.liveComboCaromHitBalls.size >= 2) {
              const validCarom =
                this.matchState.gameMode === 'libre' ||
                (this.shotRecorder ? this.shotRecorder.cushionsBeforeSecondBall >= 3 : this.liveComboCaromCushions >= 3);
              if (validCarom) {
                this.liveComboCaromTriggered = true;
                triggerComboStep(1);
              }
            }
          }
          if (
            !isOnlineGuest &&
            this.shotRecorder &&
            (this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre') &&
            this.shotRecorder.hitOrder.length !== this.matchState.liveHitBalls.length
          ) {
            this.matchState.liveHitBalls = [...this.shotRecorder.hitOrder];
            this.refreshHUD();
          }
        },
        onCushionHit: (ballId, _rail, speed) => {
          this.sound.playCushionHit(speed);
          const cueId = this.shotRecorder?.cueBallId ?? getActiveCueBallId(this.matchState);
          if (ballId === cueId && this.liveComboCaromHitBalls.size < 2) {
            this.liveComboCaromCushions += 1;
          }
          if (
            !isOnlineGuest &&
            ballId === this.shotRecorder?.cueBallId &&
            this.matchState.gameMode === 'carom3c'
          ) {
            this.matchState.liveCueCushions = this.shotRecorder.totalCueCushions;
            this.refreshHUD();
          }
        },
        onPocketDrop: (ballId, _pocketId, speed) => {
          this.sound.playPocketDrop(speed);
          if (
            !this.liveComboMiscued &&
            (this.matchState.gameMode === 'pool8' || this.matchState.gameMode === 'pool9') &&
            !this.liveComboPocketedThisShot.has(ballId)
          ) {
            this.liveComboPocketedThisShot.add(ballId);
            if (ballId === 0) {
              this.liveComboCount = 0;
              this.hud.clearCombo();
            } else if (isLegalComboPocketBall(ballId)) {
              triggerComboStep(1);
            }
          }
          this.refreshHUD();
        },
      };

      this.simulatingElapsed += dt;
      this.physAccumulator = Math.min(0.05, this.physAccumulator + dt);
      while (this.physAccumulator >= FIXED_PHYSICS_DT) {
        this.physAccumulator -= FIXED_PHYSICS_DT;
        this.syncPrevSimBallsInPlace();
        stepPhysicsSubstep(
          this.balls,
          this.spec,
          isOnlineGuest ? undefined : this.shotRecorder,
          physCallbacks
        );
        this.currentShotTick += 1;
        this.recordShotTickSnapshot(this.currentShotTick);
        if (!isOnlineGuest && ((!areBallsMoving(this.balls) && !this.hasFallingPocketedBalls()) || this.currentShotTick >= 2760)) {
          this.physAccumulator = 0;
          break;
        }
      }

      const interpAlpha = this.prevSimBalls
        ? Math.min(1, this.physAccumulator / FIXED_PHYSICS_DT)
        : 1;
      this.scene3d.syncBalls(
        this.balls,
        this.spec,
        this.prevSimBalls,
        interpAlpha,
        this.ballVisualOffsets,
        true
      );

      const liveBallsInterval = this.net.isLiveBallsOverP2p() ? 0.08 : 0.32;
      if (
        !isOnlineGuest &&
        this.matchState.matchMode === 'online' &&
        this.net.getRole() === 'host' &&
        this.net.isConnected() &&
        this.currentShotTick > 0 &&
        (this.lastLiveBallsSentAt === 0 || this.totalTime - this.lastLiveBallsSentAt >= liveBallsInterval)
      ) {
        this.lastLiveBallsSentAt = this.totalTime;
        const r5 = (v: number) => Math.round(v * 100000) / 100000;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        const compact: LiveBallTuple[] = this.balls.map((b) => [
          b.id,
          r5(b.pos.x),
          r5(b.pos.y),
          r5(b.pos.z),
          r5(b.vel.x),
          r5(b.vel.y),
          r5(b.vel.z),
          r3(b.omega.x),
          r3(b.omega.y),
          r3(b.omega.z),
          r5(b.quat.x),
          r5(b.quat.y),
          r5(b.quat.z),
          r5(b.quat.w),
          (b.pocketed ? 1 : 0) |
            (b.inAir ? 2 : 0) |
            (((Math.max(-1, b.pocketIndex) + 1) & 7) << 2) |
            (b.offTable ? 32 : 0),
        ]);
        this.net.send({
          type: 'live_balls',
          shotId: this.activeShotId,
          tick: this.currentShotTick,
          seq: ++this.liveBallSeq,
          balls: compact,
          liveCueCushions: this.matchState.liveCueCushions,
          liveHitBalls: this.matchState.liveHitBalls,
        });
      }

      const forceSettle =
        !isOnlineGuest && (this.simulatingElapsed >= 11.5 || this.currentShotTick >= 2760);
      if (isOnlineGuest) {
        if (!areBallsMoving(this.balls)) {
          this.guestPostStopElapsed += dt;
        } else {
          this.guestPostStopElapsed = 0;
        }
        if (
          (this.guestPostStopElapsed >= 2.2 || this.simulatingElapsed >= 12.5) &&
          this.totalTime - this.lastResyncReqAt >= 2.2
        ) {
          this.lastResyncReqAt = this.totalTime;
          this.net.send({ type: 'request_resync' });
        }
      }

      if (!isOnlineGuest && ((!areBallsMoving(this.balls) && !this.hasFallingPocketedBalls()) || forceSettle)) {
        this.zeroResidualBallMotion();
        const outcome = this.shotRecorder.toOutcome();
        const totalTicks = this.currentShotTick;
        this.shotRecorder = null;
        this.resetShotSimulationBuffers();
        if (this.strikeAnim) {
          this.strikeAnim.active = false;
          this.strikeAnim.applied = true;
        }
        this.localStrikeThrust = 0;
        this.oppVisual.pullback = 0;
        this.oppVisual.strikeThrust = 0;
        const shooterBeforeEval = this.matchState.activePlayerIndex;
        evaluateShotRules(this.matchState, this.balls, outcome, this.spec, this.ballsBeforeShot);
        const shooterAfterEval = this.matchState.players[shooterBeforeEval];
        if (!shooterAfterEval || shooterAfterEval.currentRun <= 0 || outcome.miscued) {
          this.liveComboCount = 0;
          this.hud.clearCombo();
        } else {
          this.liveComboCount = shooterAfterEval.currentRun;
        }
        this.recordCompletedMatchIfAny();
        this.scene3d.syncBalls(this.balls, this.spec);

        if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host') {
          this.skipDepartedActiveTurnIfHost(false);
          this.net.send({
            type: 'sync_after_shot',
            shotId: this.activeShotId,
            totalTicks,
            balls: cloneBalls(this.balls),
            match: this.matchState,
            shotClockSec: Math.round(this.shotClockRemaining * 10) / 10,
          });
        }

        this.startAITurnIfNeeded();
        this.postShotHoldTimer = 0;
        this.finishPostShotTransition();
      }
    }

    // Sample each peer independently, even while another player is shooting.
    const localShot = this.strikeAnim?.active && this.strikeAnim.shooterIsLocal ? this.strikeAnim : null;
    const localCueAnimating = !!localShot;
    const remoteCueAnimating = (this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal) ?? false;
    if (!this.inMenu && this.matchState?.matchMode === 'online') {
      const now = performance.now() / 1000;
      this.viewerTracks.sample(now,dt);
      const pose = this.playerTracks.sample(now,dt).get(this.focusSeat());
      if (pose && !remoteCueAnimating) {
        const { x,z,yaw,mode,aimAngle,elevationDeg,pullback } = pose;
        Object.assign(this.oppVisual, { x,z,yaw,mode,aimAngle,elevationDeg,pullback,speed:pose.speed ?? 0 });
        this.remoteTip.tipOffsetX = pose.tipX;
        this.remoteTip.tipOffsetY = pose.tipY;
      }
    }


    this.updateSofaPrompt();
    this.updateChalkPrompt();

    const isApproaching = this.localApproach !== null;
    const isLocalSeated = !this.inMenu && !isApproaching && this.ctrl.cameraMode === 'walk' && this.ctrl.seatedSeat >= 0;
    const seatedPose = isLocalSeated
      ? getSofaSeatPose(this.scene3d.getActiveMapId(), this.ctrl.seatedSeat)
      : null;

    if (!this.inMenu && this.matchState?.matchMode === 'online' && this.net.isConnected()) {
      const isAim =
        !isApproaching && !isLocalSeated && ((this.ctrl.cameraMode !== 'walk' && this.canLocalAct()) || localCueAnimating);
      const avatarMode: 'idle' | 'walk' | 'aim' | 'sit' = isLocalSeated
        ? 'sit'
        : isAim
        ? 'aim'
        : this.ctrl.walkSpeed > 0.08
        ? 'walk'
        : 'idle';
      const avatarSpeed = avatarMode === 'walk' ? this.ctrl.walkSpeed : 0;
      const oldIdle = this.idleSinceMs;
      const eligible = avatarMode === 'idle' && !this.localEmote && !isApproaching;
      this.idleSinceMs = eligible ? oldIdle || Math.round(this.net.getServerNow()) : 0;
      const cue = this.balls.find((b) => b.id === getActiveCueBallId(this.matchState));
      const aimStand =
        isAim && cue
          ? computeStandingPosBehindCueBall(this.shotAnchorPos ?? cue.pos, this.ctrl.aimAngle, this.spec)
          : null;
      const x = seatedPose ? seatedPose.x : aimStand ? aimStand.x : this.ctrl.walkX;
      const z = seatedPose ? seatedPose.z : aimStand ? aimStand.z : this.ctrl.walkZ;
      const yaw = seatedPose ? seatedPose.yaw : aimStand ? aimStand.yaw : this.ctrl.walkYaw;
      const pitch = isAim || isApproaching ? 0 : Math.round(this.ctrl.walkPitch * 100) / 100;
      const lookYaw = seatedPose ? this.ctrl.walkYaw : yaw;

      const p2pFast = this.net.isP2pFastPathActive();
      const prevSent = this.lastSentAvatarState;
      const aimEps = p2pFast ? 0.0015 : 0.003;
      const bodyChanged =
        avatarMode !== this.lastSentAvatarMode ||
        Math.hypot(x - prevSent.x, z - prevSent.z) > 0.004 ||
        (isAim && (Math.abs(angleDelta(prevSent.aimAngle, this.ctrl.aimAngle)) > aimEps ||
        Math.abs(this.ctrl.tipOffsetX - prevSent.tipX) > 0.008 ||
        Math.abs(this.ctrl.tipOffsetY - prevSent.tipY) > 0.008 ||
        Math.abs(this.ctrl.elevationDeg - prevSent.elevationDeg) > 0.15 ||
        Math.abs(animPullNorm - prevSent.pullback) > 0.008));
      const lookThreshold = p2pFast ? .01 : .035;
      const hasDelta = bodyChanged || Math.abs(angleDelta(prevSent.lookYaw,lookYaw)) > lookThreshold ||
        Math.abs(prevSent.pitch-pitch) > lookThreshold;

      const modeChanged = avatarMode !== this.lastSentAvatarMode || oldIdle !== this.idleSinceMs;
      const isSpec = this.isSpectator || this.net.getRole() === 'spectator';
      const travelAngle = avatarMode === 'walk' && Math.hypot(x-prevSent.x,z-prevSent.z) > .004
        ? Math.atan2(z-prevSent.z,x-prevSent.x) : null;
      const steadyWalk = travelAngle !== null && this.lastSentWalkDirection !== null &&
        Math.abs(angleDelta(this.lastSentWalkDirection,travelAngle)) < .12 &&
        Math.abs(angleDelta(prevSent.yaw,yaw)) < .08;
      const activeInterval = avatarInterval(isSpec,p2pFast,bodyChanged,steadyWalk);
      const idleInterval = !this.avatarSettledIdle
        ? 0.12 // 1 quick settle packet upon coming to rest
        : isSpec
        ? 35.0 // 0.028Hz stationary spectator refresh
        : 25.0; // 0.04Hz stationary player refresh
      const sendInterval = hasDelta ? activeInterval : idleInterval;

      // take_shot already supplies the entire stroke, including timing.
      if (!localShot && (modeChanged || this.totalTime - this.lastNetSyncTime >= sendInterval)) {
        this.lastNetSyncTime = this.totalTime;
        this.avatarSettledIdle = !bodyChanged && !modeChanged;
        this.lastSentWalkDirection = travelAngle;
        this.lastSentAvatarMode = avatarMode;
        this.lastSentAvatarState = {
          pitch,
          lookYaw,
          x,
          z,
          yaw,
          aimAngle: this.ctrl.aimAngle,
          tipX: this.ctrl.tipOffsetX,
          tipY: this.ctrl.tipOffsetY,
          elevationDeg: this.ctrl.elevationDeg,
          pullback: animPullNorm,
        };
        const r4 = (v: number) => Math.round(v * 10000) / 10000;
        this.net.send({
          type: 'avatar_state',
          state: {
            x: r4(x),
            z: r4(z),
            yaw: r4(yaw),
            ...(isAim ? {} : {pitch}),
            ...(isLocalSeated ? {lookYaw:r4(lookYaw)} : {}),
            mode: avatarMode,
            idleSinceMs: this.idleSinceMs,
            speed: Math.round(avatarSpeed * 100) / 100,
            ...(isLocalSeated ? { sitSeat: this.ctrl.seatedSeat } : {}),
            aimAngle: r4(this.ctrl.aimAngle),
            tipX: r4(this.ctrl.tipOffsetX),
            tipY: r4(this.ctrl.tipOffsetY),
            elevationDeg: Math.round(this.ctrl.elevationDeg * 10) / 10,
            pullback: r4(animPullNorm),
            sentAtMs: Math.round(this.net.getServerNow()),
            seq: ++this.avatarSendSeq,
          },
        });
      }
    }

    // Release frozen shot anchor only once stroke, follow-through, and simulation are done and it is our turn to aim
    if (
      !this.inMenu &&
      this.shotAnchorPos !== null &&
      this.canLocalAct() &&
      !this.matchState.ballInHand &&
      this.matchState.phase === 'aiming'
    ) {
      this.shotAnchorPos = null;
    }

    // Update 3D scene visuals
    const cueId = this.matchState ? getActiveCueBallId(this.matchState) : 0;
    const cueBall = this.balls.find((b) => b.id === cueId);
    const localCanSeeCue =
      !this.inMenu &&
      !isApproaching &&
      this.canLocalAct() &&
      this.ctrl.cameraMode !== 'walk';

    const cueVisualOffset = cueTravel(animPullNorm, this.localStrikeThrust);

    // During strike & follow-through, anchor cue stick to pre-shot ball position so it NEVER flies with the cue ball!
    const cueForStick =
      cueBall && localShot
        ? { ...cueBall, ...localShot.anchor, pocketed: false }
        : cueBall;
    const stickAimAngle = localShot?.params.aimAngle ?? this.ctrl.aimAngle;

    const activePlayerCue = this.matchState.players[this.matchState.activePlayerIndex]?.cue ?? 'classic';
    this.scene3d.setAimCue(
      this.localPlayerIndex >= 0
        ? (this.matchState.players[this.localPlayerIndex]?.cue ?? activePlayerCue)
        : activePlayerCue
    );
    this.scene3d.updateCueStick(
      localCanSeeCue || localCueAnimating,
      cueForStick,
      localShot?.params ?? {
        cueBallId: cueId,
        aimAngle: stickAimAngle,
        elevationDeg: this.ctrl.elevationDeg,
        tipOffsetX: this.ctrl.tipOffsetX,
        tipOffsetY: this.ctrl.tipOffsetY,
        power: this.ctrl.selectedPower,
        chalked: true,
        autoChalk: true,
      },
      cueVisualOffset, animPullNorm, this.localStrikeThrust
    );

    this.scene3d.updateAimGuides(
      localCanSeeCue && this.showGuides,
      this.balls,
      this.spec,
      {
        cueBallId: cueId,
        aimAngle: this.ctrl.aimAngle,
        elevationDeg: this.ctrl.elevationDeg,
        tipOffsetX: this.ctrl.tipOffsetX,
        tipOffsetY: this.ctrl.tipOffsetY,
        power: this.ctrl.selectedPower,
        chalked: true,
        autoChalk: true,
      },
      this.matchState?.assistLevel ?? 'short',
      (this.matchState?.ballInHand ?? false) && this.canLocalAct(),
      cueBall && !cueBall.pocketed
        ? { x: cueBall.pos.x, z: cueBall.pos.z, valid: this.ctrl.placementPreview?.valid ?? true }
        : this.ctrl.placementPreview,
      this.matchState?.ballInHandBehindHeadString ?? false
    );

    if (cueBall) {
      const showOpp = !this.inMenu && this.matchState?.matchMode !== 'practice';
      const opponentShot = this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal
        ? this.strikeAnim : null;
      const opponentMode = opponentShot ? 'aim' :
        this.oppVisual.mode === 'aim' && this.matchState.matchMode === 'online' &&
        !canShowOnlineAim(this.matchState, this.focusSeat(), !!this.strikeAnim?.active)
          ? 'idle' : this.oppVisual.mode;
      const opponentAim = opponentShot?.params ?? this.aiTimeline?.plannedShot ??
        { ...this.remoteTip, aimAngle: this.oppVisual.aimAngle, elevationDeg: this.oppVisual.elevationDeg };
      const remoteSeatEmotePoses = new Map<number, ActiveEmotePose>();
      for (const [sk, em] of this.seatEmotes.entries()) {
        if (em.timer > 0) {
          remoteSeatEmotePoses.set(sk, {
            id: em.id,
            progress: em.timer / em.duration,
            time: em.timer,
          });
        }
      }
      const remoteSpecEmotePoses = new Map<string, ActiveEmotePose>();
      for (const [spk, em] of this.spectatorEmotes.entries()) {
        if (em.timer > 0) {
          remoteSpecEmotePoses.set(spk, {
            id: em.id,
            progress: em.timer / em.duration,
            time: em.timer,
          });
        }
      }
      this.scene3d.updateChampions({
        serverNowMs: this.matchState.matchMode === 'online' ? this.net.getServerNow() : undefined,
        onIdleSound: kind => this.sound.playIdleCue(kind),
        localIdleSinceMs: this.idleSinceMs,
        activeIndex: this.focusSeat(),
        remotePoses: this.playerTracks.visual,
        remoteEmotes: remoteSeatEmotePoses,
        spectatorPoses: this.viewerTracks.visual,
        spectatorEmotes: remoteSpecEmotePoses,
        playerNames: this.matchState?.players.map((p) => p.name) ?? [],
        playerRankPoints: this.matchState?.players.map((p) => p.rankPoints) ?? [],
        playerIsAdmins: this.matchState?.players.map((p) => Boolean(p.isAdmin)) ?? [],
        playerIsCoAdmins: this.matchState?.players.map((p) => Boolean(p.isCoAdmin)) ?? [],
        playerIsVerified: this.matchState?.players.map((p) => Boolean(p.isVerified)) ?? [],
        localSpectatorName: this.menu.profile.name,
        localSpectatorRankPoints: this.menu.profile.rankPoints,
        localSpectatorIsAdmin: this.profileMgr.isAdmin(),
        localSpectatorIsCoAdmin: this.profileMgr.isCoAdmin(),
        localSpectatorIsVerified: this.profileMgr.isVerified(),
        localPlayerIndex: this.localPlayerIndex,
        cameraMode: this.inMenu || isApproaching ? 'walk' : this.ctrl.cameraMode,
        thirdPerson: !this.inMenu && (this.ctrl.thirdPerson || isApproaching || isLocalSeated || this.localEmote !== null),
        localApproaching: isApproaching,
        localSeated: isLocalSeated,
        spec: this.spec,
        localWalkPos: {
          pitch: isApproaching ? 0 : this.ctrl.walkPitch,
          lookYaw: this.ctrl.walkYaw,
          x: seatedPose ? seatedPose.x : this.ctrl.walkX,
          z: seatedPose ? seatedPose.z : this.ctrl.walkZ,
          yaw: seatedPose ? seatedPose.yaw : this.ctrl.walkYaw,
          speed: isLocalSeated ? 0 : this.ctrl.walkSpeed,
        },
        localAim: {
          cueBallPos: localShot?.anchor.pos ?? cueBall.pos,
          aimAngle: stickAimAngle,
          pullback: animPullNorm,
          strikeThrust: this.localStrikeThrust,
          elevationDeg: localShot?.params.elevationDeg ?? this.ctrl.elevationDeg,
          isAiming: localCanSeeCue || localCueAnimating,
        },
        localEmote: this.localEmote && this.localEmote.timer > 0
          ? {
              id: this.localEmote.id,
              progress: this.localEmote.timer / this.localEmote.duration,
              time: this.localEmote.timer,
            }
          : null,
        opponentState: {
          ...this.oppVisual,
          approaching: this.aiTimeline?.stage === 'walking' || this.oppVisual.mode === 'walk',
          mode: opponentMode,
          elevationDeg: opponentAim.elevationDeg,
          worldCue: opponentMode === 'aim'
            ? cueLine(opponentShot?.anchor ?? cueBall, opponentAim,
                cueTravel(this.oppVisual.pullback, this.oppVisual.strikeThrust))
            : null,
          emote: this.oppEmote && this.oppEmote.timer > 0
            ? {
                id: this.oppEmote.id,
                progress: this.oppEmote.timer / this.oppEmote.duration,
                time: this.oppEmote.timer,
              }
            : null,
        },
        showOpponent: showOpp,
        time: this.totalTime,
        dt,
      });

      const localChampId: ChampionId =
        this.localPlayerIndex >= 0
          ? this.matchState.players[this.localPlayerIndex]?.champion ?? this.menu.profile.champion
          : this.menu.profile.champion;
      const localChamp = CHAMPIONS[localChampId] ?? CHAMPIONS.redflame;
      const localBackswingOrThrust = localCueAnimating && !this.strikeAnim!.applied;
      const localFollowOrSim =
        this.matchState.phase === 'simulating' ||
        this.postShotHoldTimer > 0 ||
        (localCueAnimating && !!this.strikeAnim?.applied);
      const waitingOther = !this.canLocalAct() && !localCueAnimating && this.postShotHoldTimer <= 0;
      const useShotAnchor =
        this.shotAnchorPos !== null && (localCueAnimating || localFollowOrSim || waitingOther);
      const effectiveCamMode =
        this.ctrl.cameraMode === 'aim' && waitingOther && !this.shotAnchorPos
          ? 'walk'
          : this.ctrl.cameraMode;
      const isDraggingBall =
        this.ctrl.isDraggingCueBall && (this.matchState.ballInHand ?? false) && this.canLocalAct();
      if (isDraggingBall) {
        if (!this.dragCamAnchorPos) {
          this.dragCamAnchorPos = { ...cueBall.pos };
        }
      } else {
        this.dragCamAnchorPos = null;
      }
      const anchorPos = useShotAnchor
        ? this.shotAnchorPos!
        : this.dragCamAnchorPos ?? cueBall.pos;
      const anchorAngle = useShotAnchor ? this.shotAnchorAngle : this.ctrl.aimAngle;
      const standAndWatch = !localBackswingOrThrust && (localFollowOrSim || waitingOther);

      this.scene3d.updateCamera({
        cameraMode: effectiveCamMode,
        thirdPerson: this.ctrl.thirdPerson || isLocalSeated || this.localEmote !== null,
        approaching: isApproaching,
        seated: isLocalSeated,
        placementTopView:
          this.ctrl.placementTopView &&
          (this.matchState.ballInHand ?? false) &&
          this.canLocalAct() &&
          effectiveCamMode !== 'walk',
        isDraggingCueBall: isDraggingBall,
        behindHeadString: this.matchState.ballInHandBehindHeadString ?? false,
        walkPos: {
          x: this.ctrl.walkX,
          z: this.ctrl.walkZ,
          yaw: this.ctrl.walkYaw,
          pitch: this.ctrl.walkPitch,
          speed: this.ctrl.walkSpeed,
        },
        eyeHeight: localChamp.eyeHeight,
        anchorBallPos: anchorPos,
        aimAngle: anchorAngle,
        cameraZoom: this.ctrl.cameraZoom,
        elevationDeg: this.ctrl.elevationDeg,
        crouchedLow: this.ctrl.crouchedLow,
        peekUp: this.ctrl.peekUp,
        isSimulating: standAndWatch,
        spec: this.spec,
        time: this.totalTime,
        dt,
      });
    }

    this.scene3d.updateParticles(dt);
    this.scene3d.render();
  };
}

initI18n();

const bootParams = new URLSearchParams(window.location.search);
if (bootParams.get('trailer') === '1') {
  void import('./trailer/TrailerDirector').then((m) => m.bootTrailerDirector());
} else if (bootParams.get('guideCapture') === '1') {
  void import('./guide/GuideCaptureDirector').then((m) => m.bootGuideCaptureDirector());
} else {
  installGameViewport();
  applyGraphicsSettings();
  new BilliardsGameApp().boot();
}
