import { cueLine, cueTravel, sampleStroke, strokeImpactTime } from './scene/CueStroke';
import './styles.css';
import { chooseAIBallPlacement, computeAIShot } from './ai/BilliardsAI';
import { SoundEngine } from './audio/SoundEngine';
import { PlayerController } from './controls/PlayerController';
import { MultiplayerManager } from './network/MultiplayerManager';
import { ProfileManager } from './network/ProfileManager';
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
  createInitialMatchState,
  evaluateShotRules,
  findSafeBallSpot,
  getActiveCueBallId,
  getLegalTargetBallIds,
  respotBall,
} from './rules/GameRules';
import { BilliardsScene } from './scene/BilliardsScene';
import type { ActiveEmotePose } from './assets/MixamoRetargeter';
import {
  CHAMPIONS,
  type BallState,
  type ChampionId,
  type EmoteId,
  type LiveBallTuple,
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

function angleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDelta(from, to) * t;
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
  private clockExtensionsUsed = new Set<number>();
  private lastQuickChatAt = 0;
  private lastTelemetrySyncAt = 0;
  private lastShotRecord: ReplayRecord | null = null;
  private activeReplay: ActiveReplaySession | null = null;

  private shotRecorder: ShotRecorder | null = null;
  private simulatingElapsed = 0;
  private guestPostStopElapsed = 0;
  private lastResyncReqAt = 0;
  private inMenu = true;
  private orbit = .6;
  private localPlayerIndex = 0;
  private isSpectator = false;
  private localSpectatorId = '';
  private spectatorProfiles: SpectatorProfile[] = [];
  private spectatorPoses = new Map<string, RemoteAvatarState>();
  private spectatorEmotes = new Map<string, { id: EmoteId; timer: number; duration: number }>();
  private seatEmotes = new Map<number, { id: EmoteId; timer: number; duration: number }>();
  private lastFocusedSeat = -1;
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
    mode: 'idle' as 'idle' | 'walk' | 'aim',
    pullback: 0,
    strikeThrust: 0,
    elevationDeg: 5,
    aimAngle: Math.PI,
  };

  private remoteTip = { tipOffsetX: 0, tipOffsetY: 0 };
  private oppSnapshots: Array<RemoteAvatarState & { recvTime: number }> = [];
  private oppTarget = {
    x: 2.14,
    z: -1.35,
    yaw: Math.atan2(2.14, -1.35),
    speed: 0,
    mode: 'idle' as 'idle' | 'walk' | 'aim',
    pullback: 0,
    elevationDeg: 5,
    aimAngle: Math.PI,
    tipX: 0,
    tipY: 0,
    receivedAt: 0,
  };

  private avatarSendSeq = 0;
  private lastSentAvatarState = {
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
    maxDuration: number;
  } | null = null;

  private lastNetSyncTime = 0;
  private lastLiveBallsSentAt = 0;
  private liveBallSeq = 0;
  private lastLiveBallsRecvSeq = 0;
  private lastSentAvatarMode: 'idle' | 'walk' | 'aim' = 'idle';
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

    let initialChamp: ChampionId = this.profileMgr.getProfile().selectedChampion || 'braum';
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
            this.hud?.isNetModalOpen() ||
            this.isOnlineDisrupted() ||
            this.matchState?.gameOver
        ),
      onPlaceCueBall: (x, z) => this.placeCueBall(x, z),
      onToggleLookAround: () => this.toggleLookAroundInTurn(),
      onChalkShortcut: () => this.chalkCue(),
      onQuickShoot: () => this.triggerLocalShot(this.ctrl.selectedPower),
      onToggleEscapeMenu: () => this.hud?.toggleSettings(),
      onOpenEscapeMenu: () => this.hud?.openSettings(),
      onQuickEmote: (emoteId) => this.triggerLocalEmote(emoteId),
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
        this.hud.setVolume(this.sound.getVolume());
        this.refreshHUD();
      },
      onSetVolume: (vol01) => {
        this.sound.setVolume(vol01);
        this.hud.setVolume(this.sound.getVolume());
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
          this.net.setPresenceIdentity({ inMatch: false });
          this.menu.show();
        }
      },
      onRefreshApp: () => this.performAppRefresh(),
      onEmote: (emoteId) => this.triggerLocalEmote(emoteId),
      onQuickChat: (text) => this.sendQuickChat(text),
      onExtendShotClock: () => this.extendShotClock(),
      onToggleReplay: () => this.toggleInstantReplay(),
      onSetReplaySpeed: (speed) => this.setInstantReplaySpeed(speed),
      onConfirmBallPlacement: () => {
        if (this.ctrl.placementPreview?.valid) {
          this.placeCueBall(this.ctrl.placementPreview.x, this.ctrl.placementPreview.z);
        } else {
          const cueId = getActiveCueBallId(this.matchState);
          const safe = findSafeBallSpot(
            this.spec.headStringX,
            0,
            cueId,
            this.balls,
            this.spec,
            this.matchState.ballInHandBehindHeadString
          );
          this.placeCueBall(safe.x, safe.z);
        }
      },
      onRematch: () => {
        if (this.isSpectator) return;
        if (this.matchState.matchMode === 'online') {
          if (this.net.getRole() === 'host') {
            const nextCfg: MatchConfig = { ...this.menu.config };
            const balls = createInitialBalls(nextCfg.gameMode, this.spec);
            this.rematchRequestedSeats.clear();
            this.net.send({ type: 'rematch', config: nextCfg, balls });
            void this.applyStartedMatch(nextCfg, balls, 0);
          } else if (this.matchState.gameOver && this.net.isConnected()) {
            this.net.send({ type: 'rematch_request' });
            this.hud.showNoticeToast('Đã gửi yêu cầu đấu ván mới tới chủ bàn');
          }
          return;
        }
        this.startMatchFromConfig(this.menu.config);
      },
    });

    this.net = new MultiplayerManager({
      onStatusChange: (status, connected) => {
        const netRole = this.net.getRole();
        this.menu.status(connected);
        if (connected && netRole === 'host' && !this.inMenu && this.matchState?.matchMode === 'online') {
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
      onSeatLeft: (seatIdx, departedName, activePlayers) => {
        if (activePlayers <= 1) {
          this.exitOnlineMatchToLobby('Đối thủ đã rời phòng — Bàn đấu kết thúc.');
          return;
        }
        if (seatIdx >= 0) {
          this.departedSeats.add(seatIdx);
        }
        if (!this.inMenu) {
          this.hud.showNoticeToast(`${departedName} đã rời bàn (${activePlayers} người chơi còn lại)`);
          this.skipDepartedActiveTurnIfHost();
        }
      },
      onPeerClosed: (role, reason, roomClosed) => {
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
      onPresencePush: (stats) => {
        this.menu?.setPresence(stats);
      },
      onWorldChatHistory: (messages) => {
        this.menu?.setWorldChatHistory(messages);
      },
      onWorldChatMessage: (message, isSelf) => {
        this.menu?.appendWorldChatMessage(message, isSelf);
      },
      onWorldNotice: (error) => {
        this.menu?.setWorldChatNotice(error);
      },
    });

    const urlRoom = new URLSearchParams(window.location.search).get('room') || '';
    this.menu = new MenuOverlay(
      this.menuRoot,
      assets,
      {
        onStartMatch: (cfg) => this.startMatchFromConfig(cfg),
        onFetchPublicRooms: (modeFilter) => this.net.listPublicRooms(modeFilter),
        onFetchRoomInfo: (code) => this.net.fetchRoomInfo(code),
        onCreateOnlineRoom: (opts) => this.net.createRoom(opts),
        onJoinOnlineRoom: (code, password, spectate) => this.net.joinRoom(code, password, spectate),
        onLeaveOnlineRoom: () => {
          this.isSpectator = false;
          this.localSpectatorId = '';
          this.spectatorProfiles = [];
          this.hud.setSpectatorMode(false, 0);
          this.net.disconnect();
        },
        onSetLobbyWatch: (active) => this.net.setLobbyWatchActive(active),
        isLobbyStreamLive: () => this.net.isLobbyStreamLive(),
        onPresenceStateChange: (patch) => this.net.setPresenceIdentity(patch),
        onSendWorldChat: (sender, text) => this.net.sendWorldChat(sender, text),
        onSendWorldInvite: (opts) => this.net.sendWorldInvite(opts),
        send: packet => this.net.send(packet),
        mute: value => { this.sound.setMuted(value); this.hud.setVolume(this.sound.getVolume()); },
      },
      urlRoom,
      this.profileMgr
    );
    const cachedPresence = this.net.getLatestPresence();
    if (cachedPresence) {
      this.menu.setPresence(cachedPresence);
    }
    const cachedWorldChat = this.net.getWorldChatHistory();
    if (cachedWorldChat.length > 0) {
      this.menu.setWorldChatHistory(cachedWorldChat);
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

    // Optional visual verification hook (?showcase=1 or programmatic debug)
    const params = new URLSearchParams(window.location.search);
    if (params.get('showcase') === '1') {
      const champ = (params.get('champ') || 'braum') as ChampionId;
      const validChamp = champ in CHAMPIONS ? champ : 'braum';
      await this.startMatchFromConfig({
        ...this.menu.config,
        matchMode: 'practice',
        p1Champion: validChamp,
        p2Champion: validChamp,
      });
      this.ctrl.thirdPerson = true;
      const pose = params.get('pose') || 'idle';
      if (pose === 'walk') {
        this.enterFreeWalk();
        this.ctrl.walkSpeed = 1.9;
        this.scene3d.snapCamera();
      } else if (pose === 'aim') {
        this.enterAimAtCueBall(true);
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
      if (!isOnlineGuest && (!areBallsMoving(this.balls) || this.currentShotTick >= 2760)) {
        this.physAccumulator = 0;
        break;
      }
    }

    if (
      !isOnlineGuest &&
      this.net.getRole() === 'host' &&
      this.net.isConnected() &&
      this.currentShotTick > 0 &&
      (this.lastLiveBallsSentAt === 0 || this.totalTime - this.lastLiveBallsSentAt >= 0.05)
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
    if (!isOnlineGuest && (!areBallsMoving(this.balls) || forceSettleBg)) {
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
    if (pkt.type === 'lobby_emote') {
      if (this.inMenu && pkt.senderSeat !== undefined) {
        this.menu.playGesture(pkt.senderSeat, pkt.emoteId);
      } else if (this.inMenu && !pkt.spectatorId) {
        this.menu.playGesture(this.menu.seat ? 0 : 1, pkt.emoteId);
      }
      return;
    }
    if (pkt.type === 'table_state') {
      this.menu.setTable(pkt);
      this.isSpectator = Boolean(pkt.spectator || pkt.seat < 0 || this.net.getRole() === 'spectator');
      this.localSpectatorId = pkt.spectatorId || '';
      this.spectatorProfiles = pkt.spectators ?? [];
      const activeIds = new Set(this.spectatorProfiles.map((s) => s.id));
      for (const id of this.spectatorPoses.keys()) {
        if (!activeIds.has(id)) {
          this.spectatorPoses.delete(id);
          this.spectatorEmotes.delete(id);
        }
      }
      void this.scene3d.syncSpectators(this.spectatorProfiles, this.localSpectatorId);
      if (!this.inMenu && this.matchState?.matchMode === 'online') {
        if (this.isSpectator) {
          this.localPlayerIndex = -1;
        } else if (typeof pkt.seat === 'number' && pkt.seat >= 0) {
          this.localPlayerIndex = pkt.seat;
        }
        this.hud.setSpectatorMode(this.isSpectator, this.spectatorProfiles.length);
        this.refreshHUD();
      }
    } else if (pkt.type === 'return_table') {
      this.inMenu=true;
      this.ctrl.exitPointerLock();
      this.menu.show();
    } else if (pkt.type==='room_rejected') {
      this.menu.showExitNotice(pkt.reason);
    } else if (pkt.type === 'guest_join' || pkt.type === 'guest_pick') {
      this.menu.legacyGuest({name:pkt.name,champion:pkt.champion,ready:pkt.type==='guest_pick' && pkt.ready});
    } else if (pkt.type === 'chat_ping') {
      if (this.inMenu) {
        this.menu.appendChat(pkt.sender || 'Đối thủ', pkt.text);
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
      if (pkt.spectatorId) {
        this.spectatorPoses.set(pkt.spectatorId, pkt.state);
        return;
      }
      if (pkt.senderSeat !== undefined) {
        this.remotePoses.set(pkt.senderSeat,pkt.state);
        if (pkt.senderSeat !== this.focusSeat()) return;
      }
      const s = pkt.state;
      const spd = typeof s.speed === 'number' ? s.speed : s.mode === 'walk' ? 1.8 : 0;
      const mode: 'idle' | 'walk' | 'aim' =
        s.mode === 'aim' ? 'aim' : s.mode === 'walk' && spd > 0.08 ? 'walk' : 'idle';
      const firstOrFar =
        this.oppTarget.receivedAt === 0 ||
        Math.hypot(s.x - this.oppVisual.x, s.z - this.oppVisual.z) > 2.2;

      const normalized: RemoteAvatarState & { recvTime: number } = {
        x: s.x,
        z: s.z,
        yaw: s.yaw,
        speed: mode === 'walk' ? spd : 0,
        mode,
        pullback: s.pullback,
        elevationDeg: s.elevationDeg,
        aimAngle: s.aimAngle,
        tipX: s.tipX ?? 0,
        tipY: s.tipY ?? 0,
        sentAtMs: s.sentAtMs,
        seq: s.seq,
        recvTime: this.totalTime,
      };

      if (firstOrFar) {
        this.oppSnapshots = [normalized];
        this.oppVisual.x = s.x;
        this.oppVisual.z = s.z;
        this.oppVisual.yaw = s.yaw;
        this.oppVisual.mode = mode;
        this.oppVisual.speed = normalized.speed ?? 0;
        this.oppVisual.aimAngle = s.aimAngle;
        this.oppVisual.pullback = s.pullback;
        this.oppVisual.elevationDeg = s.elevationDeg;
        this.remoteTip.tipOffsetX = normalized.tipX;
        this.remoteTip.tipOffsetY = normalized.tipY;
      } else {
        // Re-anchor previous stationary snapshot after an idle pause (>280ms) so resuming motion never stretches across a multi-second span
        const prevSnap = this.oppSnapshots[this.oppSnapshots.length - 1];
        if (prevSnap && normalized.recvTime - prevSnap.recvTime > 0.28) {
          this.oppSnapshots = [
            { ...prevSnap, recvTime: normalized.recvTime - 0.055 },
            normalized,
          ];
        } else {
          if (prevSnap && normalized.recvTime <= prevSnap.recvTime) {
            normalized.recvTime = prevSnap.recvTime + 0.001;
          }
          this.oppSnapshots.push(normalized);
          if (this.oppSnapshots.length > 8) {
            this.oppSnapshots.shift();
          }
        }
      }

      this.oppTarget = {
        x: s.x,
        z: s.z,
        yaw: s.yaw,
        speed: normalized.speed ?? 0,
        mode,
        pullback: s.pullback,
        elevationDeg: s.elevationDeg,
        aimAngle: s.aimAngle,
        tipX: normalized.tipX,
        tipY: normalized.tipY,
        receivedAt: this.totalTime,
      };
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
        this.matchState.ballInHand = false;
        this.matchState.phase = 'aiming';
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
      this.oppVisual.mode = 'aim';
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

      this.reconcileGuestLiveBalls(pkt.tick ?? 0, pkt.balls);
    } else if (pkt.type === 'emote') {
      if (this.inMenu) return;
      const dur = pkt.emoteId === 'laugh' || pkt.emoteId === 'flex' || pkt.emoteId === 'jump' ? 3.5 : 2.4;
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
      this.oppSnapshots = [];
      this.scene3d.syncBalls(this.balls, this.spec);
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
      overrideDur ?? (emoteId === 'laugh' || emoteId === 'flex' || emoteId === 'jump' ? 3.5 : 2.4);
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
    if (this.inMenu && cfg) {
      this.menu.config = cfg;
      await this.applyStartedMatch(cfg, balls, seatIdx);
      if (isSpec && this.net.isConnected()) {
        this.net.send({ type: 'guest_join', ...this.menu.profile });
      }
    } else if (this.localPlayerIndex === 0 && !this.inMenu && !isSpec) {
      // Active host already running live table does not overwrite itself
      return;
    }
    this.isSpectator = isSpec;
    this.localPlayerIndex = seatIdx;
    this.hud.setSpectatorMode(this.isSpectator, this.spectatorProfiles.length);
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
    this.oppSnapshots = [];
    this.scene3d.syncBalls(this.balls, this.spec);
    if (this.canLocalAct()) {
      this.enterAimAtCueBall(true);
    } else {
      this.enterFreeWalk();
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
        ? 0.182
        : 0;
    respotBall(cue, this.spec.headStringX, prefZ, this.balls, this.spec);
    this.scene3d.syncBalls(this.balls, this.spec);
  }

  private zeroResidualBallMotion() {
    for (const b of this.balls) {
      b.vel.x = 0;
      b.vel.y = 0;
      b.vel.z = 0;
      b.omega.x = 0;
      b.omega.y = 0;
      b.omega.z = 0;
      b.inAir = false;
    }
  }

  private finishPostShotTransition() {
    this.shotAnchorPos = null;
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

  private async startMatchFromConfig(cfg: MatchConfig) {
    this.sound.unlock();
    this.ctrl.cursorUnlocked = false;
    const runCfg: MatchConfig = { ...cfg };
    if (runCfg.matchMode === 'ai') {
      const aiChamp = this.pickRandomAIChampion(runCfg.p1Champion);
      runCfg.p2Champion = aiChamp;
      runCfg.p2Name = `${CHAMPIONS[aiChamp].name} (AI)`;
    }

    const spec = createTableSpec(runCfg.gameMode);
    const balls = createInitialBalls(runCfg.gameMode, spec);
    if (runCfg.matchMode === 'online' && this.net.getRole() === 'host') {
      if (!this.menu.managed) void this.net.updateRoomMeta({ status: 'playing', players: 2 });
      this.net.send({ type: 'start_match', config: runCfg, balls });
      if (this.menu.managed) return;
    }
    await this.applyStartedMatch(runCfg, balls, 0);
  }

  private async applyStartedMatch(cfg: MatchConfig, balls: BallState[], localIdx: number) {
    this.inMenu = false;
    this.ctrl.cursorUnlocked = false;
    this.remotePoses.clear();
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
    this.oppSnapshots = [];
    this.avatarSettledIdle = false;
    this.localStrikeThrust = 0;
    this.shotAnchorPos = null;
    this.shotAnchorAngle = 0;
    this.currentMatchId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.currentMatchRecorded = false;

    this.matchState = createInitialMatchState(cfg);
    this.lastFocusedSeat = this.focusSeat();
    this.hud.setSpectatorMode(
      this.isSpectator,
      cfg.matchMode === 'online' ? this.spectatorProfiles.length : 0
    );
    this.scene3d.setTableMode(cfg.gameMode);
    await this.scene3d.setMatchPlayers(
      this.matchState.players.map((p) => p.champion),
      localIdx,
      this.menu.profile.champion
    );
    if (cfg.matchMode === 'online') {
      void this.scene3d.syncSpectators(this.spectatorProfiles, this.localSpectatorId);
    } else {
      void this.scene3d.syncSpectators([], '');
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
    this.oppTarget = {
      x: otherSpawn.x,
      z: otherSpawn.z,
      yaw: otherSpawn.yaw,
      speed: 0,
      mode: 'idle',
      pullback: 0,
      elevationDeg: 5,
      aimAngle: Math.PI,
      tipX: 0,
      tipY: 0,
      receivedAt: 0,
    };
    this.lastSentAvatarMode = 'idle';
    this.postShotHoldTimer = 0;
    this.localEmote = null;
    this.oppEmote = null;
    this.lastShotRecord = null;
    this.activeReplay = null;
    this.clockExtensionsUsed.clear();
    this.departedSeats.clear();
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
    this.hud?.setNetModal(null);
    this.hud?.setNetWarning('');
    this.ctrl?.exitPointerLock();
    this.ctrl?.cancelPowerCharge();
    this.ctrl?.clearMovementInputs();
    this.inMenu = true;
    this.net.setPresenceIdentity({ inMatch: false });
    this.menu.show();
    this.menu.leave();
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
    if (this.matchState.phase === 'simulating') {
      this.matchState.phase = this.matchState.ballInHand ? 'ballPlacement' : 'aiming';
    }
    this.shotClockTurnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${nextIdx}`;
    this.shotClockRemaining = SHOT_CLOCK_SECONDS;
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

  private enterAimAtCueBall(snap = true) {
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
    this.shotAnchorPos = null;
    this.ctrl.clearMovementInputs();
    if (!this.matchState || this.matchState.gameOver || !this.canLocalAct()) return;

    if (this.matchState.ballInHand) {
      this.localApproach = null;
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

    // Keep short walks natural (~0.7-1.1s at 2.05m/s) and cap full-table walks within ~1.48s
    const speedScale = Math.max(1.0, Math.min(2.45, pathLen / (2.05 * 1.42)));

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
      maxDuration: 1.55,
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

    if (arrived || ap.elapsed >= ap.maxDuration) {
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
      this.enterFreeWalk();
    } else {
      // Walk back around the table rails to the cue ball (instant aim on touch/drag)
      this.beginLocalApproachToCueBall(false);
    }
  }

  private chalkCue() {
    if (!this.matchState) return;
    this.finishLocalApproachImmediate();
    this.matchState.chalkRemaining = 10;
    this.sound.playChalk();
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    if (cue) {
      this.scene3d.spawnChalkPuff(
        cue.pos.x - Math.cos(this.ctrl.aimAngle) * 0.14,
        cue.pos.y + 0.04,
        cue.pos.z - Math.sin(this.ctrl.aimAngle) * 0.14,
        '#38bdf8',
        10
      );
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
    if (!this.canLocalAct() || this.matchState.ballInHand) return;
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

    const params: ShotParams = {
      cueBallId: cueId,
      aimAngle: this.ctrl.aimAngle,
      elevationDeg: this.ctrl.elevationDeg,
      tipOffsetX: this.ctrl.tipOffsetX,
      tipOffsetY: this.ctrl.tipOffsetY,
      power: Math.max(0.05, Math.min(1.0, power)),
      chalked: true,
      autoChalk: true,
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
    sa.applied = true;
    this.resetShotSimulationBuffers();

    const p = sa.params;
    const { miscued } = applyCueStrike(this.balls, this.spec, p);
    this.shotRecorder = new ShotRecorder(p.cueBallId, miscued);
    this.matchState.phase = 'simulating';
    this.syncPrevSimBallsInPlace();
    this.recordShotTickSnapshot(0);
    this.lastLiveBallsSentAt = 0;

    try {
      this.sound.playCueStrike(p.power, miscued);
    } catch {
      // never let audio failure interrupt shot simulation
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
          this.matchState.matchMode === 'practice'
            ? null
            : { x: this.oppVisual.x, z: this.oppVisual.z }
        );
        this.ctrl.syncWalkPose(stand.x, stand.z, 0, 0, -0.24);
      }
    }

    const ball = this.balls.find((b) => b.id === params.cueBallId);
    if (!ball) return;
    const startTimer = catchupTicks > 0 ? strokeImpactTime(params.power) : 0;
    this.strikeAnim = {
      active: true,
      shotId,
      shooterIsLocal,
      params,
      timer: startTimer,
      timeScale,
      catchupTicks,
      anchor: { pos: { ...ball.pos }, radius: ball.radius },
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
    if (this.inMenu || !this.matchState) return;
    const now = performance.now();
    if (now - this.lastQuickChatAt < 1400) return;
    this.lastQuickChatAt = now;
    const text = rawText.trim().slice(0, 80);
    if (!text) return;
    const localName = this.isSpectator
      ? `${this.menu.profile.name} (Xem)`
      : (this.matchState.players[this.localPlayerIndex]?.name || 'Bạn');
    this.hud.showNoticeToast(`${localName}: ${text}`);
    if (this.matchState.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({ type: 'chat_ping', text });
    }
    this.refreshHUD();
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
    }

    // Freeze 45s Shot Clock during the <=1.55s perimeter walk into stance so player loses 0s
    const localWalkingIn = this.localApproach !== null && this.localApproach.elapsed < 1.6;
    const ticking =
      !this.strikeAnim?.active &&
      !localWalkingIn &&
      (this.matchState.phase === 'aiming' ||
        this.matchState.phase === 'ballPlacement' ||
        this.matchState.phase === 'aiThinking');
    if (!ticking) return;

    this.shotClockRemaining = Math.max(0, this.shotClockRemaining - dt);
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
    if (timedOutPlayer) {
      timedOutPlayer.fouls += 1;
      timedOutPlayer.currentRun = 0;
    }
    let nextIdx = (timedOutIdx + 1) % this.matchState.players.length;
    for (let step = 0; step < this.matchState.players.length; step++) {
      if (!this.departedSeats.has(nextIdx)) break;
      nextIdx = (nextIdx + 1) % this.matchState.players.length;
    }
    this.matchState.activePlayerIndex = nextIdx;
    this.matchState.turnNumber += 1;
    const isCarom = this.matchState.gameMode === 'carom3c' || this.matchState.gameMode === 'libre';
    this.matchState.ballInHand = !isCarom;
    this.matchState.ballInHandBehindHeadString = false;
    this.matchState.isBreakShot = false;
    this.matchState.phase = !isCarom ? 'ballPlacement' : 'aiming';
    this.matchState.statusBanner = `Hết 45s ra cơ — Chuyển lượt sang ${this.matchState.players[nextIdx]?.name || 'cơ thủ kế'}`;
    this.shotClockTurnKey = `${this.matchState.turnNumber}:${this.matchState.shotCount}:${nextIdx}`;
    this.shotClockRemaining = SHOT_CLOCK_SECONDS;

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
    const won = this.matchState.winnerIndex === this.localPlayerIndex;
    const highRun = localPlayer?.highRun ?? 0;
    void this.profileMgr.recordMatchResult({
      matchKey: this.currentMatchId || `m_${Date.now()}`,
      matchMode: this.matchState.matchMode,
      gameMode: this.matchState.gameMode,
      won,
      highRun,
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

  private updateMenuCinematic(dt:number) {
    this.orbit += dt * .1 * this.menu.cameraSpeed;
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
    this.scene3d.recordFrameDelta(rawDt);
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

    const currentFocus = this.matchState ? this.focusSeat() : 0;
    if (currentFocus !== this.lastFocusedSeat) {
      this.lastFocusedSeat = currentFocus;
      const seeded = this.remotePoses.get(currentFocus);
      this.oppSnapshots = [];
      this.oppTarget.receivedAt = 0;
      if (seeded) {
        this.oppVisual.x = seeded.x;
        this.oppVisual.z = seeded.z;
        this.oppVisual.yaw = seeded.yaw;
        this.oppVisual.mode = seeded.mode;
        this.oppVisual.speed = seeded.speed ?? 0;
        this.oppVisual.aimAngle = seeded.aimAngle;
        this.oppVisual.pullback = seeded.pullback;
        this.oppVisual.elevationDeg = seeded.elevationDeg;
        this.remoteTip.tipOffsetX = seeded.tipX ?? 0;
        this.remoteTip.tipOffsetY = seeded.tipY ?? 0;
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

      const physCallbacks: PhysicsCallbacks = {
        onBallHit: (_a, _b, speed) => {
          this.sound.playBallHit(speed);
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
          if (
            !isOnlineGuest &&
            ballId === this.shotRecorder?.cueBallId &&
            this.matchState.gameMode === 'carom3c'
          ) {
            this.matchState.liveCueCushions = this.shotRecorder.totalCueCushions;
            this.refreshHUD();
          }
        },
        onPocketDrop: (_ballId, _pocketId, speed) => {
          this.sound.playPocketDrop(speed);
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
        if (!isOnlineGuest && (!areBallsMoving(this.balls) || this.currentShotTick >= 2760)) {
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
        this.ballVisualOffsets
      );

      if (
        !isOnlineGuest &&
        this.matchState.matchMode === 'online' &&
        this.net.getRole() === 'host' &&
        this.net.isConnected() &&
        this.currentShotTick > 0 &&
        (this.lastLiveBallsSentAt === 0 || this.totalTime - this.lastLiveBallsSentAt >= 0.05)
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
          (b.pocketed ? 1 : 0) | (b.inAir ? 2 : 0) | ((Math.max(-1, b.pocketIndex) + 1) << 2),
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

      if (!isOnlineGuest && (!areBallsMoving(this.balls) || forceSettle)) {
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
        evaluateShotRules(this.matchState, this.balls, outcome, this.spec, this.ballsBeforeShot);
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

    // Online avatar broadcast (20Hz active / 1 settle packet + 8s idle backoff) + time-buffered snapshot interpolation
    const localCueAnimating = (this.strikeAnim?.active && this.strikeAnim.shooterIsLocal) ?? false;
    const remoteCueAnimating = (this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal) ?? false;
    if (
      !this.inMenu &&
      this.matchState?.matchMode === 'online' &&
      this.oppSnapshots.length > 0
    ) {
      const renderTime = this.totalTime - 0.075; // 75ms jitter buffer for 20Hz active stream
      const snaps = this.oppSnapshots;
      const latest = snaps[snaps.length - 1];

      if (snaps.length >= 2 && renderTime <= latest.recvTime) {
        let idx = snaps.length - 2;
        while (idx > 0 && snaps[idx].recvTime > renderTime) {
          idx--;
        }
        const s0 = snaps[idx];
        const s1 = snaps[idx + 1];
        const span = Math.max(0.001, s1.recvTime - s0.recvTime);
        const u = Math.max(0, Math.min(1, (renderTime - s0.recvTime) / span));

        this.oppVisual.x = s0.x + (s1.x - s0.x) * u;
        this.oppVisual.z = s0.z + (s1.z - s0.z) * u;
        this.oppVisual.yaw = lerpAngle(s0.yaw, s1.yaw, u);
        if (!remoteCueAnimating) {
          this.oppVisual.aimAngle = lerpAngle(s0.aimAngle, s1.aimAngle, u);
          this.oppVisual.elevationDeg = s0.elevationDeg + (s1.elevationDeg - s0.elevationDeg) * u;
          this.oppVisual.pullback = s0.pullback + (s1.pullback - s0.pullback) * u;
          this.remoteTip.tipOffsetX = s0.tipX + (s1.tipX - s0.tipX) * u;
          this.remoteTip.tipOffsetY = s0.tipY + (s1.tipY - s0.tipY) * u;
          this.oppVisual.mode = u < 0.5 ? s0.mode : s1.mode;
          this.oppVisual.speed = (s0.speed ?? 0) + ((s1.speed ?? 0) - (s0.speed ?? 0)) * u;
        }
      } else {
        const settle = 1 - Math.exp(-22 * dt);
        const extrap = Math.max(0, Math.min(0.08, renderTime - latest.recvTime));
        let targetX = latest.x;
        let targetZ = latest.z;
        if (latest.mode === 'walk' && (latest.speed ?? 0) > 0.08 && extrap > 0) {
          const clamped = clampAvatarPosition(
            latest.x - Math.sin(latest.yaw) * (latest.speed ?? 0) * extrap,
            latest.z - Math.cos(latest.yaw) * (latest.speed ?? 0) * extrap,
            this.spec
          );
          targetX = clamped.x;
          targetZ = clamped.z;
        }
        this.oppVisual.x += (targetX - this.oppVisual.x) * settle;
        this.oppVisual.z += (targetZ - this.oppVisual.z) * settle;
        this.oppVisual.yaw = lerpAngle(this.oppVisual.yaw, latest.yaw, settle);
        if (!remoteCueAnimating) {
          this.oppVisual.aimAngle = lerpAngle(this.oppVisual.aimAngle, latest.aimAngle, settle);
          this.oppVisual.elevationDeg += (latest.elevationDeg - this.oppVisual.elevationDeg) * settle;
          this.oppVisual.pullback += (latest.pullback - this.oppVisual.pullback) * settle;
          this.remoteTip.tipOffsetX += (latest.tipX - this.remoteTip.tipOffsetX) * settle;
          this.remoteTip.tipOffsetY += (latest.tipY - this.remoteTip.tipOffsetY) * settle;
          const staleWalk =
            latest.mode === 'walk' && this.totalTime - latest.recvTime > 0.4;
          this.oppVisual.mode = staleWalk ? 'idle' : latest.mode;
          this.oppVisual.speed = staleWalk ? 0 : latest.speed ?? 0;
        }
      }
    }

    const isApproaching = this.localApproach !== null;
    if (!this.inMenu && this.matchState?.matchMode === 'online' && this.net.isConnected()) {
      const isAim =
        !isApproaching && ((this.ctrl.cameraMode !== 'walk' && this.canLocalAct()) || localCueAnimating);
      const avatarMode: 'idle' | 'walk' | 'aim' = isAim
        ? 'aim'
        : this.ctrl.walkSpeed > 0.08
        ? 'walk'
        : 'idle';
      const avatarSpeed = avatarMode === 'walk' ? this.ctrl.walkSpeed : 0;
      const cue = this.balls.find((b) => b.id === getActiveCueBallId(this.matchState));
      const aimStand =
        isAim && cue
          ? computeStandingPosBehindCueBall(this.shotAnchorPos ?? cue.pos, this.ctrl.aimAngle, this.spec)
          : null;
      const x = aimStand ? aimStand.x : this.ctrl.walkX;
      const z = aimStand ? aimStand.z : this.ctrl.walkZ;
      const yaw = aimStand ? aimStand.yaw : this.ctrl.walkYaw;

      const prevSent = this.lastSentAvatarState;
      const hasDelta =
        avatarMode !== this.lastSentAvatarMode ||
        Math.hypot(x - prevSent.x, z - prevSent.z) > 0.004 ||
        Math.abs(angleDelta(prevSent.yaw, yaw)) > 0.006 ||
        Math.abs(angleDelta(prevSent.aimAngle, this.ctrl.aimAngle)) > 0.0015 ||
        Math.abs(this.ctrl.tipOffsetX - prevSent.tipX) > 0.008 ||
        Math.abs(this.ctrl.tipOffsetY - prevSent.tipY) > 0.008 ||
        Math.abs(this.ctrl.elevationDeg - prevSent.elevationDeg) > 0.15 ||
        Math.abs(animPullNorm - prevSent.pullback) > 0.008;

      const modeChanged = avatarMode !== this.lastSentAvatarMode;
      const isSpec = this.isSpectator || this.net.getRole() === 'spectator';
      const activeInterval = isSpec ? 0.096 : 0.048; // 20Hz active player / 10Hz walking spectator (0.048s avoids 60Hz 3*16.67ms float undershoot)
      const idleInterval = !this.avatarSettledIdle
        ? 0.12 // 1 quick settle packet upon coming to rest
        : isSpec
        ? 12.0 // 0.083Hz stationary spectator refresh
        : 8.0; // 0.125Hz stationary player refresh (94.4% fewer idle packets than 0.45s)
      const sendInterval = hasDelta ? activeInterval : idleInterval;

      if (modeChanged || this.totalTime - this.lastNetSyncTime >= sendInterval) {
        this.lastNetSyncTime = this.totalTime;
        this.avatarSettledIdle = !hasDelta && !modeChanged;
        this.lastSentAvatarMode = avatarMode;
        this.lastSentAvatarState = {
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
            mode: avatarMode,
            speed: Math.round(avatarSpeed * 100) / 100,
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
      !this.matchState.ballInHand &&
      this.ctrl.cameraMode !== 'walk';

    const cueVisualOffset = cueTravel(animPullNorm, this.localStrikeThrust);

    // During strike & follow-through, anchor cue stick to pre-shot ball position so it NEVER flies with the cue ball!
    const cueForStick =
      cueBall && localCueAnimating && this.shotAnchorPos
        ? { ...cueBall, pos: this.shotAnchorPos, pocketed: false }
        : cueBall;
    const stickAimAngle =
      localCueAnimating && this.shotAnchorPos ? this.shotAnchorAngle : this.ctrl.aimAngle;

    this.scene3d.updateCueStick(
      localCanSeeCue || localCueAnimating,
      cueForStick,
      {
        cueBallId: cueId,
        aimAngle: stickAimAngle,
        elevationDeg: this.ctrl.elevationDeg,
        tipOffsetX: this.ctrl.tipOffsetX,
        tipOffsetY: this.ctrl.tipOffsetY,
        power: this.ctrl.selectedPower,
        chalked: true,
        autoChalk: true,
      },
      cueVisualOffset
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
      this.ctrl.placementPreview
    );

    if (cueBall) {
      const showOpp = !this.inMenu && this.matchState?.matchMode !== 'practice';
      const opponentShot = this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal
        ? this.strikeAnim : null;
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
        activeIndex: this.focusSeat(),
        remotePoses: this.remotePoses,
        remoteEmotes: remoteSeatEmotePoses,
        spectatorPoses: this.spectatorPoses,
        spectatorEmotes: remoteSpecEmotePoses,
        playerNames: this.matchState?.players.map((p) => p.name) ?? [],
        localSpectatorName: this.menu.profile.name,
        localPlayerIndex: this.localPlayerIndex,
        cameraMode: this.inMenu || isApproaching ? 'walk' : this.ctrl.cameraMode,
        thirdPerson: !this.inMenu && (this.ctrl.thirdPerson || isApproaching || this.localEmote !== null),
        localApproaching: isApproaching,
        spec: this.spec,
        localWalkPos: {
          x: this.ctrl.walkX,
          z: this.ctrl.walkZ,
          yaw: this.ctrl.walkYaw,
          speed: this.ctrl.walkSpeed,
        },
        localAim: {
          cueBallPos: this.shotAnchorPos ?? cueBall.pos,
          aimAngle: stickAimAngle,
          pullback: animPullNorm,
          strikeThrust: this.localStrikeThrust,
          elevationDeg: this.ctrl.elevationDeg,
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
          mode: opponentShot ? 'aim' : this.oppVisual.mode,
          worldCue: opponentShot || this.oppVisual.mode === 'aim'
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
      const localChamp = CHAMPIONS[localChampId] ?? CHAMPIONS.braum;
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
      const anchorPos = useShotAnchor
        ? this.shotAnchorPos!
        : this.matchState.ballInHand && this.canLocalAct()
        ? { x: this.spec.headStringX, y: this.spec.bedY + this.spec.ballRadius, z: 0 }
        : cueBall.pos;
      const anchorAngle = useShotAnchor ? this.shotAnchorAngle : this.ctrl.aimAngle;
      const standAndWatch =
        !localBackswingOrThrust &&
        (localFollowOrSim || waitingOther || this.matchState.ballInHand);

      this.scene3d.updateCamera({
        cameraMode: effectiveCamMode,
        thirdPerson: this.ctrl.thirdPerson || this.localEmote !== null,
        approaching: isApproaching,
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

new BilliardsGameApp().boot();
