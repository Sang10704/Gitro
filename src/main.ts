import './styles.css';
import { chooseAIBallPlacement, computeAIShot } from './ai/BilliardsAI';
import { SoundEngine } from './audio/SoundEngine';
import { PlayerController } from './controls/PlayerController';
import { MultiplayerManager } from './network/MultiplayerManager';
import {
  ShotRecorder,
  applyCueStrike,
  areBallsMoving,
  cloneBalls,
  createInitialBalls,
  createTableSpec,
  stepPhysics,
} from './physics/BilliardsPhysics';
import {
  clampAvatarPosition,
  computeStandingPosBehindCueBall,
  computeTableSafeWalkWaypoints,
  getDefaultSpawnPositions,
} from './physics/TableCollision';
import {
  createInitialMatchState,
  evaluateShotRules,
  findSafeBallSpot,
  getActiveCueBallId,
  getLegalTargetBallIds,
} from './rules/GameRules';
import { BilliardsScene } from './scene/BilliardsScene';
import {
  CHAMPIONS,
  type BallState,
  type ChampionId,
  type EmoteId,
  type LiveBallTuple,
  type MatchConfig,
  type MatchState,
  type NetPacket,
  type ShotParams,
  type TableSpec,
} from './types/game';
import { GameHUD } from './ui/GameHUD';
import { MenuOverlay } from './ui/MenuOverlay';

interface UndoEntry {
  balls: BallState[];
  match: MatchState;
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

  private spec: TableSpec = createTableSpec('pool8');
  private balls: BallState[] = [];
  private ballsBeforeShot: BallState[] = [];
  private matchState!: MatchState;
  private undoStack: UndoEntry[] = [];

  private shotRecorder: ShotRecorder | null = null;
  private inMenu = true;
  private hasStartedAnyMatch = false;
  private localPlayerIndex: 0 | 1 = 0;
  private showGuides = true;

  // Background Minecraft-style cinematic billiards reel while in menu
  private cinemaState: {
    stage: 'aiming' | 'shooting' | 'simulating' | 'pause';
    shooterIdx: 0 | 1;
    timer: number;
    shot: ShotParams;
    pullback: number;
    strikeThrust: number;
    applied: boolean;
    p1: { x: number; z: number; yaw: number };
    p2: { x: number; z: number; yaw: number };
  } | null = null;

  // Full 3-phase Cue Stroke Animation: backswing -> forward thrust -> follow-through
  private strikeAnim: {
    active: boolean;
    shooterIsLocal: boolean;
    params: ShotParams;
    timer: number;
    backswingDur: number;
    thrustDur: number;
    followDur: number;
    maxPullback: number;
    applied: boolean;
  } | null = null;

  private localStrikeThrust = 0;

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

  private oppTarget = {
    x: 2.14,
    z: -1.35,
    yaw: Math.atan2(2.14, -1.35),
    speed: 0,
    mode: 'idle' as 'idle' | 'walk' | 'aim',
    pullback: 0,
    elevationDeg: 5,
    aimAngle: Math.PI,
    receivedAt: 0,
  };

  // AI turn timeline with collision-free perimeter waypoints around the table
  private aiTimeline: {
    stage: 'walking' | 'aiming' | 'pulling';
    timer: number;
    waypoints: Array<{ x: number; z: number }>;
    waypointIdx: number;
    targetX: number;
    targetZ: number;
    plannedShot: ShotParams | null;
  } | null = null;

  private lastNetSyncTime = 0;
  private lastLiveBallsSentAt = 0;
  private liveBallSeq = 0;
  private lastLiveBallsRecvSeq = 0;
  private lastSentAvatarMode: 'idle' | 'walk' | 'aim' = 'idle';
  private postShotHoldTimer = 0;
  private localEmote: { id: EmoteId; timer: number; duration: number } | null = null;
  private oppEmote: { id: EmoteId; timer: number; duration: number } | null = null;
  private lastFrameTime = performance.now();
  private totalTime = 0;
  private paused = false;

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
      <h1 class="brand-title">BIDA 3D</h1>
      <p id="load-label" style="color:var(--text-muted);margin:0;font-size:0.84rem;">Đang nạp...</p>
      <div class="progress-track"><div class="progress-bar" id="load-bar"></div></div>
    `;
    document.body.appendChild(loaderEl);

    const barEl = loaderEl.querySelector('#load-bar') as HTMLElement;
    const labelEl = loaderEl.querySelector('#load-label') as HTMLElement;

    let initialChamp: ChampionId = 'ekko';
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
      onPlaceCueBall: (x, z) => this.placeCueBall(x, z),
      onToggleLookAround: () => this.toggleLookAroundInTurn(),
      onChalkShortcut: () => this.chalkCue(),
      onQuickShoot: () => this.triggerLocalShot(this.ctrl.selectedPower),
      onHudDirty: () => this.refreshHUD(),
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
        this.hud.setMuted(this.sound.isMuted());
        this.refreshHUD();
      },
      onUndo: () => this.undoLastShot(),
      onResetRack: () => this.startMatchFromConfig(this.menu.config),
      onOpenMenu: () => {
        this.inMenu = true;
        this.ctrl.exitPointerLock();
        this.menu.show();
      },
      onRefreshApp: () => this.performAppRefresh(),
      onEmote: (emoteId) => this.triggerLocalEmote(emoteId),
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
        if (this.matchState.matchMode === 'online' && this.net.getRole() === 'guest') {
          this.net.send({ type: 'chat_ping', text: 'rematch' });
          return;
        }
        this.startMatchFromConfig(this.menu.config);
      },
    });

    this.net = new MultiplayerManager({
      onStatusChange: (status, connected) => {
        const netRole = this.net.getRole();
        this.menu.setOnlineState({
          status,
          connected,
          role: netRole === 'offline' ? 'none' : netRole,
          roomCode: this.net.getRoomCode(),
          room: this.net.getCurrentRoom(),
        });
        if (connected && netRole === 'host') {
          if (!this.inMenu && this.matchState?.matchMode === 'online') {
            this.net.send({
              type: 'match_resync',
              config: this.menu.config,
              balls: cloneBalls(this.balls),
              match: structuredClone(this.matchState),
            });
          } else {
            this.net.send({
              type: 'lobby_sync',
              config: this.menu.config,
              guestReady: false,
              guestChampion: this.menu.config.p2Champion,
              guestName: this.menu.config.p2Name,
              roomName: this.menu.config.roomName,
            });
          }
        } else if (connected && netRole === 'guest') {
          this.net.send({
            type: 'guest_join',
            champion: this.menu.config.p2Champion,
            name: this.menu.config.p2Name || CHAMPIONS[this.menu.config.p2Champion].name,
          });
        }
        if (!this.inMenu && this.matchState?.matchMode === 'online') {
          this.hud.setNetWarning(connected ? '' : status);
          this.refreshHUD();
        } else {
          this.hud.setNetWarning('');
        }
      },
      onPacket: (pkt) => this.handleNetPacket(pkt),
      onPeerClosed: () => {
        if (this.net.getRole() === 'host') {
          void this.net.updateRoomMeta({
            players: 1,
            status: 'waiting',
            guestName: '',
            guestChampion: undefined,
          });
        }
        if (!this.inMenu && this.matchState) {
          this.matchState.statusBanner = 'Đối thủ đã rời bàn';
          this.refreshHUD();
        }
      },
      onLobbyUpdated: () => {
        void this.menu?.refreshRooms();
      },
    });

    const urlRoom = new URLSearchParams(window.location.search).get('room') || '';
    this.menu = new MenuOverlay(
      this.menuRoot,
      assets,
      {
        onStartMatch: (cfg) => this.startMatchFromConfig(cfg),
        onFetchPublicRooms: (modeFilter) => this.net.listPublicRooms(modeFilter),
        onCreateOnlineRoom: (opts) => this.net.createRoom(opts),
        onJoinOnlineRoom: (code, password) => this.net.joinRoom(code, password),
        onLeaveOnlineRoom: () => this.net.disconnect(),
        onOnlineConfigChange: (cfg) => {
          void this.net.updateRoomMeta({
            gameMode: cfg.gameMode,
            assistLevel: cfg.assistLevel,
            targetScore: cfg.targetScore,
            hostChampion: cfg.p1Champion,
            hostName: cfg.p1Name,
          });
          this.net.send({
            type: 'lobby_sync',
            config: cfg,
            guestReady: false,
            guestChampion: cfg.p2Champion,
            guestName: cfg.p2Name,
            roomName: cfg.roomName,
          });
        },
        onGuestPickChange: (champ, name, ready) => {
          this.net.send({ type: 'guest_pick', champion: champ, name, ready });
        },
        onSendChat: (sender, text) => {
          this.net.send({ type: 'chat_ping', sender, text });
        },
        onRefreshApp: () => this.performAppRefresh(),
        onExitApp: () => this.performAppExit(),
      },
      urlRoom
    );

    this.matchState = createInitialMatchState(this.menu.config);
    this.spec = createTableSpec(this.menu.config.gameMode);
    this.balls = createInitialBalls(this.menu.config.gameMode, this.spec);
    this.scene3d.syncBalls(this.balls, this.spec);
    this.initCinemaReel();

    window.addEventListener('resize', () => this.scene3d.resize());
    document.addEventListener('visibilitychange', () => {
      this.paused = document.hidden;
      if (!this.paused) this.lastFrameTime = performance.now();
    });

    if (urlRoom) {
      void this.net.joinRoom(urlRoom).then((res) => {
        if (!res.ok) {
          this.menu.setOnlineState({ error: res.error || 'Bàn cần mật khẩu hoặc không tồn tại.' });
        }
      });
    }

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
    }
    (window as unknown as Record<string, unknown>).__bidaApp = this;
  }

  private handleNetPacket(pkt: NetPacket) {
    if (pkt.type === 'lobby_sync') {
      this.menu.setOnlineState({ syncedConfig: pkt.config });
    } else if (pkt.type === 'guest_join' || pkt.type === 'guest_pick') {
      if (this.net.getRole() === 'host') {
        void this.net.updateRoomMeta({
          players: 2,
          guestName: pkt.name,
          guestChampion: pkt.champion,
        });
      }
      this.menu.setOnlineState({
        p2Champion: pkt.champion,
        p2Name: pkt.name,
        guestReady: pkt.type === 'guest_pick' ? pkt.ready : false,
      });
    } else if (pkt.type === 'chat_ping') {
      if (pkt.text === 'rematch' && this.net.getRole() === 'host') {
        this.startMatchFromConfig(this.menu.config);
      } else {
        this.menu.appendChat(pkt.sender || 'Đối thủ', pkt.text);
      }
    } else if (pkt.type === 'start_match' || pkt.type === 'rematch') {
      this.applyStartedMatch(pkt.config, pkt.balls, 1);
    } else if (pkt.type === 'avatar_state') {
      const s = pkt.state;
      const spd = typeof s.speed === 'number' ? s.speed : s.mode === 'walk' ? 1.8 : 0;
      const mode: 'idle' | 'walk' | 'aim' =
        s.mode === 'aim' ? 'aim' : s.mode === 'walk' && spd > 0.08 ? 'walk' : 'idle';
      const firstOrFar =
        this.oppTarget.receivedAt === 0 ||
        Math.hypot(s.x - this.oppVisual.x, s.z - this.oppVisual.z) > 2.2;
      this.oppTarget = {
        x: s.x,
        z: s.z,
        yaw: s.yaw,
        speed: mode === 'walk' ? spd : 0,
        mode,
        pullback: s.pullback,
        elevationDeg: s.elevationDeg,
        aimAngle: s.aimAngle,
        receivedAt: this.totalTime,
      };
      if (firstOrFar) {
        this.oppVisual.x = s.x;
        this.oppVisual.z = s.z;
        this.oppVisual.yaw = s.yaw;
        this.oppVisual.mode = mode;
        this.oppVisual.speed = mode === 'walk' ? spd : 0;
        this.oppVisual.aimAngle = s.aimAngle;
        this.oppVisual.pullback = s.pullback;
        this.oppVisual.elevationDeg = s.elevationDeg;
      }
    } else if (pkt.type === 'match_resync') {
      if (this.localPlayerIndex === 1 && !this.inMenu) {
        this.strikeAnim = null;
        this.shotRecorder = null;
        this.balls = cloneBalls(pkt.balls);
        this.matchState = structuredClone(pkt.match);
        this.scene3d.syncBalls(this.balls, this.spec);
        if (this.canLocalAct()) {
          this.enterAimAtCueBall(true);
        } else {
          this.enterFreeWalk();
        }
      }
    } else if (pkt.type === 'place_cue_ball') {
      const cueId = getActiveCueBallId(this.matchState);
      const cue = this.balls.find((b) => b.id === cueId);
      if (cue) {
        cue.pos.x = pkt.x;
        cue.pos.z = pkt.z;
        cue.pos.y = this.spec.bedY + cue.radius;
        this.matchState.ballInHand = false;
        this.matchState.phase = 'aiming';
        this.scene3d.syncBalls(this.balls, this.spec);
        this.refreshHUD();
      }
    } else if (pkt.type === 'take_shot') {
      this.lastLiveBallsRecvSeq = 0;
      this.balls = cloneBalls(pkt.ballsBefore);
      this.scene3d.syncBalls(this.balls, this.spec);
      this.beginShotAnimation(pkt.params, false);
    } else if (pkt.type === 'live_balls') {
      if (this.net.getRole() !== 'guest' || this.inMenu) return;
      if (pkt.seq <= this.lastLiveBallsRecvSeq) return;
      this.lastLiveBallsRecvSeq = pkt.seq;
      const byId = new Map(this.balls.map((b) => [b.id, b]));
      for (const tup of pkt.balls) {
        const [id, x, y, z, vx, vz, qx, qy, qz, qw, pocketed] = tup;
        const b = byId.get(id);
        if (!b) continue;
        const pk = pocketed === 1;
        const dist = Math.hypot(x - b.pos.x, z - b.pos.z);
        if (b.pocketed !== pk || dist >= 0.06) {
          b.pos.x = x;
          b.pos.y = y;
          b.pos.z = z;
        } else {
          b.pos.x += (x - b.pos.x) * 0.72;
          b.pos.y = y;
          b.pos.z += (z - b.pos.z) * 0.72;
        }
        b.vel.x = vx;
        b.vel.z = vz;
        b.quat.x = qx;
        b.quat.y = qy;
        b.quat.z = qz;
        b.quat.w = qw;
        b.pocketed = pk;
      }
      if (this.matchState) {
        this.matchState.liveCueCushions = pkt.liveCueCushions;
        this.matchState.liveHitBalls = pkt.liveHitBalls;
      }
      this.scene3d.syncBalls(this.balls, this.spec);
    } else if (pkt.type === 'emote') {
      this.sound.playEmote(pkt.emoteId);
      const dur = pkt.emoteId === 'laugh' || pkt.emoteId === 'flex' || pkt.emoteId === 'jump' ? 3.5 : 2.4;
      this.oppEmote = { id: pkt.emoteId, timer: 0, duration: dur };
      const oppIdx = this.localPlayerIndex === 0 ? 1 : 0;
      this.hud.showEmoteToast(this.matchState?.players[oppIdx]?.name || 'Đối thủ', pkt.emoteId);
    } else if (pkt.type === 'sync_after_shot') {
      this.shotRecorder = null;
      if (this.strikeAnim && !this.strikeAnim.shooterIsLocal) {
        this.strikeAnim.active = false;
      }
      this.balls = cloneBalls(pkt.balls);
      this.matchState = structuredClone(pkt.match);
      this.scene3d.syncBalls(this.balls, this.spec);
      this.postShotHoldTimer = 1.25;
      this.refreshHUD();
    }
  }

  private triggerLocalEmote(emoteId: EmoteId, overrideDur?: number) {
    try {
      this.sound.unlock();
      this.sound.playEmote(emoteId);
    } catch {
      // ignore audio issues
    }
    const dur =
      overrideDur ?? (emoteId === 'laugh' || emoteId === 'flex' || emoteId === 'jump' ? 3.5 : 2.4);
    this.localEmote = { id: emoteId, timer: 0, duration: dur };
    const localName = this.matchState?.players[this.localPlayerIndex]?.name || 'Bạn';
    this.hud.showEmoteToast(localName, emoteId);
    if (!this.inMenu && this.matchState?.matchMode === 'online' && this.net.isConnected()) {
      this.net.send({ type: 'emote', emoteId });
    }
  }

  private finishPostShotTransition() {
    this.shotAnchorPos = null;
    if (!this.matchState || this.inMenu) return;
    if (this.canLocalAct()) {
      // Smooth glide back to cue ball (never jarring snap!) after viewing shot result
      this.enterAimAtCueBall(false);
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
    const runCfg: MatchConfig = { ...cfg };
    if (runCfg.matchMode === 'ai') {
      const aiChamp = this.pickRandomAIChampion(runCfg.p1Champion);
      runCfg.p2Champion = aiChamp;
      runCfg.p2Name = `${CHAMPIONS[aiChamp].name} (AI)`;
    }
    await this.scene3d.setChampionsAsync(runCfg.p1Champion, runCfg.p2Champion);
    const spec = createTableSpec(runCfg.gameMode);
    const balls = createInitialBalls(runCfg.gameMode, spec);
    if (runCfg.matchMode === 'online' && this.net.getRole() === 'host') {
      void this.net.updateRoomMeta({ status: 'playing', players: 2 });
      this.net.send({ type: 'start_match', config: runCfg, balls });
    }
    await this.applyStartedMatch(runCfg, balls, 0);
  }

  private async applyStartedMatch(cfg: MatchConfig, balls: BallState[], localIdx: 0 | 1) {
    this.inMenu = false;
    this.hasStartedAnyMatch = true;
    this.cinemaState = null;
    this.menu.hide();
    this.localPlayerIndex = localIdx;
    this.spec = createTableSpec(cfg.gameMode);
    this.balls = cloneBalls(balls);
    this.undoStack = [];
    this.aiTimeline = null;
    this.strikeAnim = null;
    this.shotRecorder = null;
    this.localStrikeThrust = 0;
    this.shotAnchorPos = null;
    this.shotAnchorAngle = 0;

    this.matchState = createInitialMatchState(cfg);
    this.scene3d.setTableMode(cfg.gameMode);
    await this.scene3d.setChampionsAsync(cfg.p1Champion, cfg.p2Champion);
    this.scene3d.syncBalls(this.balls, this.spec);

    // Initial standing positions physically clear of the wooden table rails
    const spawns = getDefaultSpawnPositions(this.spec);
    this.ctrl.syncWalkPose(spawns.p1.x, spawns.p1.z, 0, 0, -0.22);
    this.oppVisual = {
      x: spawns.p2.x,
      z: spawns.p2.z,
      yaw: spawns.p2.yaw,
      speed: 0,
      mode: 'idle',
      pullback: 0,
      strikeThrust: 0,
      elevationDeg: 5,
      aimAngle: Math.PI,
    };
    this.oppTarget = {
      x: spawns.p2.x,
      z: spawns.p2.z,
      yaw: spawns.p2.yaw,
      speed: 0,
      mode: 'idle',
      pullback: 0,
      elevationDeg: 5,
      aimAngle: Math.PI,
      receivedAt: 0,
    };
    this.lastSentAvatarMode = 'idle';
    this.postShotHoldTimer = 0;
    this.localEmote = null;
    this.oppEmote = null;
    this.hud.setNetWarning('');

    // Initial break aim set ONCE on rack start; never hijacked afterward!
    const cueId = getActiveCueBallId(this.matchState);
    const cue = this.balls.find((b) => b.id === cueId);
    const targets = getLegalTargetBallIds(this.matchState, this.balls, this.matchState.activePlayerIndex);
    const t = targets.length > 0 ? this.balls.find((b) => b.id === targets[0]) : null;
    this.ctrl.aimAngle = cue && t ? Math.atan2(t.pos.z - cue.pos.z, t.pos.x - cue.pos.x) : 0;

    // Auto-teleport straight to cue ball if it is our turn; otherwise start in Free Walk
    if (this.canLocalAct()) {
      this.enterAimAtCueBall(true);
    } else {
      this.enterFreeWalk();
      this.scene3d.snapCamera();
    }
  }

  private canLocalAct(): boolean {
    if (this.inMenu || !this.matchState || this.matchState.gameOver) return false;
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
    this.shotAnchorPos = null;
    this.ctrl.clearMovementInputs();
    this.ctrl.setCameraMode('aim');
    if (snap) {
      this.scene3d.snapCamera();
    }
    this.refreshHUD();
  }

  private enterFreeWalk() {
    this.ctrl.clearMovementInputs();
    this.ctrl.setCameraMode('walk');
    this.refreshHUD();
  }

  private toggleLookAroundInTurn() {
    if (!this.canLocalAct()) return;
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
      // Tele straight back to cue ball in Aim mode!
      this.enterAimAtCueBall(true);
    }
  }

  private chalkCue() {
    if (!this.matchState) return;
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
      this.net.send({ type: 'place_cue_ball', x, z });
    }
    if (this.canLocalAct()) {
      this.enterAimAtCueBall(true);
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
    try {
      this.sound.unlock();
    } catch {
      // ignore WebAudio unlock issues
    }
    this.ctrl.pullbackNorm = 0;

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

    if (this.matchState.matchMode === 'practice') {
      this.undoStack.push({
        balls: cloneBalls(this.balls),
        match: structuredClone(this.matchState),
      });
      if (this.undoStack.length > 12) this.undoStack.shift();
    }

    if (this.matchState.matchMode === 'online') {
      this.lastLiveBallsRecvSeq = 0;
      this.net.send({
        type: 'take_shot',
        params,
        ballsBefore: cloneBalls(this.balls),
      });
    }

    this.beginShotAnimation(params, true);
    this.refreshHUD();
  }

  private beginShotAnimation(params: ShotParams, shooterIsLocal: boolean) {
    this.ballsBeforeShot = cloneBalls(this.balls);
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

    this.strikeAnim = {
      active: true,
      shooterIsLocal,
      params,
      timer: 0,
      backswingDur: 0.24,
      thrustDur: 0.11,
      followDur: 0.16,
      maxPullback: Math.max(0.28, params.power * 0.95),
      applied: false,
    };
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
    const stand = computeStandingPosBehindCueBall(cue.pos, plannedShot.aimAngle, this.spec, {
      x: this.ctrl.walkX,
      z: this.ctrl.walkZ,
    });
    const waypoints = computeTableSafeWalkWaypoints(
      { x: this.oppVisual.x, z: this.oppVisual.z },
      { x: stand.x, z: stand.z },
      this.spec
    );

    this.aiTimeline = {
      stage: 'walking',
      timer: 0,
      waypoints,
      waypointIdx: 0,
      targetX: stand.x,
      targetZ: stand.z,
      plannedShot,
    };
  }

  private updateAI(dt: number) {
    const tl = this.aiTimeline;
    if (!tl || !tl.plannedShot) return;
    const shot: ShotParams = tl.plannedShot;
    const dirX = Math.cos(shot.aimAngle);
    const dirZ = Math.sin(shot.aimAngle);

    if (tl.stage === 'walking') {
      const wp = tl.waypoints[tl.waypointIdx] ?? { x: tl.targetX, z: tl.targetZ };
      const isFinalWp = tl.waypointIdx >= tl.waypoints.length - 1;
      const dx = wp.x - this.oppVisual.x;
      const dz = wp.z - this.oppVisual.z;
      const dist = Math.hypot(dx, dz);

      if ((dist < 0.14 && isFinalWp) || tl.timer > 5.0) {
        const finalSafe = clampAvatarPosition(tl.targetX, tl.targetZ, this.spec);
        this.oppVisual.x = finalSafe.x;
        this.oppVisual.z = finalSafe.z;
        this.oppVisual.yaw = Math.atan2(-dirX, -dirZ);
        this.oppVisual.speed = 0;
        this.oppVisual.mode = 'aim';
        this.oppVisual.aimAngle = shot.aimAngle;
        this.oppVisual.elevationDeg = shot.elevationDeg;
        tl.stage = 'aiming';
        tl.timer = 0;
        this.matchState.statusBanner = `${this.matchState.players[1].name} đang vào thế ngắm...`;
        this.refreshHUD();
      } else if (dist < 0.22 && !isFinalWp) {
        tl.waypointIdx += 1;
      } else {
        tl.timer += dt;
        const speed = 2.05;
        const step = Math.min(dist, speed * dt);
        const rawX = this.oppVisual.x + (dx / Math.max(1e-4, dist)) * step;
        const rawZ = this.oppVisual.z + (dz / Math.max(1e-4, dist)) * step;
        const safe = clampAvatarPosition(rawX, rawZ, this.spec, {
          otherPos: { x: this.ctrl.walkX, z: this.ctrl.walkZ },
        });
        const moveDx = safe.x - this.oppVisual.x;
        const moveDz = safe.z - this.oppVisual.z;
        if (Math.hypot(moveDx, moveDz) > 1e-4) {
          this.oppVisual.yaw = Math.atan2(-moveDx, -moveDz);
        }
        this.oppVisual.x = safe.x;
        this.oppVisual.z = safe.z;
        this.oppVisual.speed = speed;
        this.oppVisual.mode = 'walk';
      }
    } else if (tl.stage === 'aiming') {
      tl.timer += dt;
      this.oppVisual.mode = 'aim';
      this.oppVisual.pullback = (Math.sin(tl.timer * 5.0) * 0.5 + 0.5) * 0.25;
      if (tl.timer >= 0.95) {
        tl.stage = 'pulling';
        tl.timer = 0;
      }
    } else if (tl.stage === 'pulling') {
      tl.timer += dt;
      this.oppVisual.pullback = Math.min(0.9, tl.timer / 0.3);
      if (tl.timer >= 0.3) {
        this.aiTimeline = null;
        this.beginShotAnimation(shot, false);
      }
    }
  }

  private refreshHUD() {
    if (this.inMenu || !this.matchState) return;
    this.hud.render(this.matchState, this.canLocalAct(), this.balls);
  }

  private initCinemaReel() {
    const spawns = getDefaultSpawnPositions(this.spec);
    const shot: ShotParams = {
      cueBallId: 0,
      aimAngle: 0.04,
      elevationDeg: 5,
      tipOffsetX: 0,
      tipOffsetY: -0.15,
      power: 0.84,
      chalked: true,
      autoChalk: true,
    };
    const cue = this.balls.find((b) => b.id === 0) ?? this.balls[0];
    const stand = computeStandingPosBehindCueBall(cue.pos, shot.aimAngle, this.spec);
    this.cinemaState = {
      stage: 'aiming',
      shooterIdx: 0,
      timer: 0,
      shot,
      pullback: 0,
      strikeThrust: 0,
      applied: false,
      p1: { x: stand.x, z: stand.z, yaw: stand.yaw },
      p2: { x: spawns.p2.x, z: spawns.p2.z, yaw: spawns.p2.yaw },
    };
  }

  private planNextCinemaShot(shooterIdx: 0 | 1) {
    const cue = this.balls.find((b) => b.id === 0);
    const aliveObjs = this.balls.filter((b) => b.id !== 0 && !b.pocketed);
    if (!cue || cue.pocketed || aliveObjs.length < 3) {
      this.balls = createInitialBalls('pool8', this.spec);
      this.scene3d.syncBalls(this.balls, this.spec);
    }
    const fakeState = createInitialMatchState({
      ...this.menu.config,
      gameMode: 'pool8',
      matchMode: 'ai',
      aiDifficulty: 'pro',
    });
    const nextShot = computeAIShot(fakeState, this.balls, this.spec);
    const cueNow = this.balls.find((b) => b.id === 0) ?? this.balls[0];
    const other = shooterIdx === 0 ? this.cinemaState?.p2 : this.cinemaState?.p1;
    const stand = computeStandingPosBehindCueBall(cueNow.pos, nextShot.aimAngle, this.spec, other ?? null);
    const spawns = getDefaultSpawnPositions(this.spec);
    const restSpot = shooterIdx === 0 ? spawns.p2 : spawns.p1;
    const idleStand = clampAvatarPosition(restSpot.x, restSpot.z, this.spec, { otherPos: stand });
    const idleYaw = Math.atan2(idleStand.x, idleStand.z);

    this.cinemaState = {
      stage: 'aiming',
      shooterIdx,
      timer: 0,
      shot: nextShot,
      pullback: 0,
      strikeThrust: 0,
      applied: false,
      p1: shooterIdx === 0 ? { x: stand.x, z: stand.z, yaw: stand.yaw } : { x: idleStand.x, z: idleStand.z, yaw: idleYaw },
      p2: shooterIdx === 1 ? { x: stand.x, z: stand.z, yaw: stand.yaw } : { x: idleStand.x, z: idleStand.z, yaw: idleYaw },
    };
  }

  private updateMenuCinematic(dt: number) {
    if (!this.hasStartedAnyMatch) {
      if (!this.cinemaState) this.initCinemaReel();
      const cs = this.cinemaState!;
      cs.timer += dt;

      if (cs.stage === 'aiming') {
        cs.pullback = Math.sin(cs.timer * 3.4) * 0.14 + 0.14;
        cs.strikeThrust = 0;
        if (cs.timer >= 1.9) {
          cs.stage = 'shooting';
          cs.timer = 0;
        }
      } else if (cs.stage === 'shooting') {
        if (cs.timer < 0.28) {
          const u = cs.timer / 0.28;
          cs.pullback = 0.85 * (1 - Math.pow(1 - u, 2));
        } else if (cs.timer < 0.40) {
          const u = (cs.timer - 0.28) / 0.12;
          cs.pullback = 0.85 * (1 - u);
          cs.strikeThrust = u;
        } else {
          if (!cs.applied) {
            cs.applied = true;
            applyCueStrike(this.balls, this.spec, cs.shot);
            const cue = this.balls.find((b) => b.id === 0);
            if (cue) {
              this.scene3d.spawnChalkPuff(cue.pos.x, cue.pos.y, cue.pos.z, '#e4e4e7', 8);
            }
          }
          const u = Math.min(1, (cs.timer - 0.40) / 0.25);
          cs.pullback = 0;
          cs.strikeThrust = 1 - u;
          if (cs.timer >= 0.65) {
            cs.stage = 'simulating';
            cs.timer = 0;
          }
        }
      } else if (cs.stage === 'simulating') {
        stepPhysics(this.balls, this.spec, dt);
        this.scene3d.syncBalls(this.balls, this.spec);
        if (!areBallsMoving(this.balls) || cs.timer > 8.5) {
          cs.stage = 'pause';
          cs.timer = 0;
        }
      } else {
        if (cs.timer >= 1.1) {
          this.planNextCinemaShot(cs.shooterIdx === 0 ? 1 : 0);
        }
      }

      const csNow = this.cinemaState!;
      this.scene3d.setAvatarShowcasePair({
        p1: {
          x: csNow.p1.x,
          z: csNow.p1.z,
          yaw: csNow.p1.yaw,
          speed: 0,
          mode: csNow.shooterIdx === 0 && csNow.stage !== 'pause' ? 'aim' : 'idle',
          pullback: csNow.shooterIdx === 0 ? csNow.pullback : 0,
          strikeThrust: csNow.shooterIdx === 0 ? csNow.strikeThrust : 0,
          elevationDeg: csNow.shot.elevationDeg,
        },
        p2: {
          x: csNow.p2.x,
          z: csNow.p2.z,
          yaw: csNow.p2.yaw,
          speed: 0,
          mode: csNow.shooterIdx === 1 && csNow.stage !== 'pause' ? 'aim' : 'idle',
          pullback: csNow.shooterIdx === 1 ? csNow.pullback : 0,
          strikeThrust: csNow.shooterIdx === 1 ? csNow.strikeThrust : 0,
          elevationDeg: csNow.shot.elevationDeg,
        },
        time: this.totalTime,
        dt,
      });
    }

    // Minecraft-style slow smooth panorama orbit around the billiards table with subtle cinematic elevation wave
    const ang = this.totalTime * 0.14;
    const elevWave = Math.sin(this.totalTime * 0.22);
    const radiusX = 2.45 + 0.35 * Math.cos(this.totalTime * 0.18);
    const radiusZ = 1.85 + 0.30 * Math.sin(this.totalTime * 0.18);
    const camY = 1.42 + elevWave * 0.32;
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
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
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

    this.ctrl.update(dt);
    this.updateAI(dt);

    if (this.localEmote) {
      this.localEmote.timer += dt;
      if (this.localEmote.timer >= this.localEmote.duration) this.localEmote = null;
    }
    if (this.oppEmote) {
      this.oppEmote.timer += dt;
      if (this.oppEmote.timer >= this.oppEmote.duration) this.oppEmote = null;
    }

    if (this.postShotHoldTimer > 0 && this.matchState?.phase !== 'simulating') {
      this.postShotHoldTimer = Math.max(0, this.postShotHoldTimer - dt);
      if (this.postShotHoldTimer === 0) {
        this.finishPostShotTransition();
      }
    }

    // 3-Phase Cue Stroke Animation (Backswing -> Thrust -> Follow-through)
    let animPullNorm = this.ctrl.pullbackNorm;
    this.localStrikeThrust = Math.max(0, this.localStrikeThrust - dt * 2.2);
    this.oppVisual.strikeThrust = Math.max(0, this.oppVisual.strikeThrust - dt * 2.2);

    if (this.strikeAnim && this.strikeAnim.active) {
      const sa = this.strikeAnim;
      sa.timer += dt;
      const totalDur = sa.backswingDur + sa.thrustDur + sa.followDur;

      if (sa.timer < sa.backswingDur) {
        // Phase 1: Smooth draw-back
        const u = sa.timer / sa.backswingDur;
        const p = sa.maxPullback * (1 - Math.pow(1 - u, 2));
        if (sa.shooterIsLocal) animPullNorm = p;
        else this.oppVisual.pullback = p;
      } else if (sa.timer < sa.backswingDur + sa.thrustDur) {
        // Phase 2: Fast forward thrust into cue ball!
        const u = (sa.timer - sa.backswingDur) / sa.thrustDur;
        const p = sa.maxPullback * (1 - u);
        if (sa.shooterIsLocal) {
          animPullNorm = p;
          this.localStrikeThrust = u;
        } else {
          this.oppVisual.pullback = p;
          this.oppVisual.strikeThrust = u;
        }
      } else {
        // Phase 3: Impact + visible follow-through!
        if (!sa.applied) {
          sa.applied = true;
          const p = sa.params;
          const { miscued } = applyCueStrike(this.balls, this.spec, p);
          this.shotRecorder = new ShotRecorder(p.cueBallId, miscued);
          this.matchState.phase = 'simulating';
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
          this.refreshHUD();
        }
        const u = Math.min(1, (sa.timer - sa.backswingDur - sa.thrustDur) / sa.followDur);
        if (sa.shooterIsLocal) {
          animPullNorm = 0;
          this.localStrikeThrust = 1 - u;
        } else {
          this.oppVisual.pullback = 0;
          this.oppVisual.strikeThrust = 1 - u;
        }
      }

      if (sa.timer >= totalDur) {
        sa.active = false;
        if (sa.shooterIsLocal) {
          // Only leave aim camera once BOTH ball simulation and post-shot observation hold finish
          if (this.matchState.phase !== 'simulating' && this.postShotHoldTimer <= 0) {
            if (this.canLocalAct()) {
              this.enterAimAtCueBall(false);
            } else {
              this.enterFreeWalk();
            }
          }
        } else {
          this.oppVisual.pullback = 0;
          this.oppVisual.strikeThrust = 0;
          this.oppVisual.mode = 'idle';
        }
      }
    }

    // Physics Simulation (Host is authoritative in online mode and streams 30Hz live_balls to Guest)
    if (this.matchState?.phase === 'simulating' && this.shotRecorder) {
      const isOnlineGuest =
        this.matchState.matchMode === 'online' && this.net.getRole() === 'guest';

      stepPhysics(this.balls, this.spec, dt, isOnlineGuest ? undefined : this.shotRecorder, {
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
      });
      this.scene3d.syncBalls(this.balls, this.spec);

      if (
        !isOnlineGuest &&
        this.matchState.matchMode === 'online' &&
        this.net.getRole() === 'host' &&
        this.net.isConnected() &&
        this.totalTime - this.lastLiveBallsSentAt >= 0.032
      ) {
        this.lastLiveBallsSentAt = this.totalTime;
        const r4 = (v: number) => Math.round(v * 10000) / 10000;
        const compact: LiveBallTuple[] = this.balls.map((b) => [
          b.id,
          r4(b.pos.x),
          r4(b.pos.y),
          r4(b.pos.z),
          r4(b.vel.x),
          r4(b.vel.z),
          r4(b.quat.x),
          r4(b.quat.y),
          r4(b.quat.z),
          r4(b.quat.w),
          b.pocketed ? 1 : 0,
        ]);
        this.net.send({
          type: 'live_balls',
          seq: ++this.liveBallSeq,
          balls: compact,
          liveCueCushions: this.matchState.liveCueCushions,
          liveHitBalls: this.matchState.liveHitBalls,
        });
      }

      if (!isOnlineGuest && !areBallsMoving(this.balls)) {
        const outcome = this.shotRecorder.toOutcome();
        this.shotRecorder = null;
        evaluateShotRules(this.matchState, this.balls, outcome, this.spec, this.ballsBeforeShot);
        this.scene3d.syncBalls(this.balls, this.spec);

        if (this.matchState.matchMode === 'online' && this.net.getRole() === 'host') {
          this.net.send({
            type: 'sync_after_shot',
            balls: cloneBalls(this.balls),
            match: this.matchState,
          });
        }

        this.startAITurnIfNeeded();

        // Hold elevated observation view for ~1.25s after balls stop so shooter sees result clearly
        this.postShotHoldTimer = 1.25;
        this.refreshHUD();
      }
    }

    // Online avatar broadcast + smooth opponent interpolation
    const localCueAnimating = (this.strikeAnim?.active && this.strikeAnim.shooterIsLocal) ?? false;
    if (
      !this.inMenu &&
      this.matchState?.matchMode === 'online' &&
      this.oppTarget.receivedAt > 0
    ) {
      const lerpAlpha = 1 - Math.exp(-15 * dt);
      this.oppVisual.x += (this.oppTarget.x - this.oppVisual.x) * lerpAlpha;
      this.oppVisual.z += (this.oppTarget.z - this.oppVisual.z) * lerpAlpha;
      let dyaw = this.oppTarget.yaw - this.oppVisual.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      this.oppVisual.yaw += dyaw * lerpAlpha;
      this.oppVisual.aimAngle = this.oppTarget.aimAngle;
      this.oppVisual.elevationDeg = this.oppTarget.elevationDeg;
      if (!(this.strikeAnim?.active && !this.strikeAnim.shooterIsLocal)) {
        this.oppVisual.pullback += (this.oppTarget.pullback - this.oppVisual.pullback) * lerpAlpha;
      }
      const staleWalk =
        this.oppTarget.mode === 'walk' && this.totalTime - this.oppTarget.receivedAt > 0.45;
      this.oppVisual.mode = staleWalk ? 'idle' : this.oppTarget.mode;
      this.oppVisual.speed = staleWalk ? 0 : this.oppTarget.speed;
    }

    if (!this.inMenu && this.matchState?.matchMode === 'online' && this.net.isConnected()) {
      const isAim = (this.ctrl.cameraMode !== 'walk' && this.canLocalAct()) || localCueAnimating;
      const avatarMode: 'idle' | 'walk' | 'aim' = isAim
        ? 'aim'
        : this.ctrl.walkSpeed > 0.08
        ? 'walk'
        : 'idle';
      const avatarSpeed = avatarMode === 'walk' ? this.ctrl.walkSpeed : 0;
      const modeChanged = avatarMode !== this.lastSentAvatarMode;
      const sendInterval = avatarMode === 'idle' && !modeChanged ? 0.35 : 0.055;

      if (modeChanged || this.totalTime - this.lastNetSyncTime > sendInterval) {
        this.lastNetSyncTime = this.totalTime;
        this.lastSentAvatarMode = avatarMode;
        const cue = this.balls.find((b) => b.id === getActiveCueBallId(this.matchState));
        const aimStand =
          isAim && cue
            ? computeStandingPosBehindCueBall(cue.pos, this.ctrl.aimAngle, this.spec)
            : null;
        const x = aimStand ? aimStand.x : this.ctrl.walkX;
        const z = aimStand ? aimStand.z : this.ctrl.walkZ;
        const yaw = aimStand ? aimStand.yaw : this.ctrl.walkYaw;
        this.net.send({
          type: 'avatar_state',
          state: {
            x,
            z,
            yaw,
            mode: avatarMode,
            speed: avatarSpeed,
            aimAngle: this.ctrl.aimAngle,
            tipX: this.ctrl.tipOffsetX,
            tipY: this.ctrl.tipOffsetY,
            elevationDeg: this.ctrl.elevationDeg,
            pullback: animPullNorm,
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
      this.canLocalAct() &&
      !this.matchState.ballInHand &&
      this.ctrl.cameraMode !== 'walk';

    const cueVisualOffset = animPullNorm * 0.34 - this.localStrikeThrust * 0.16;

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
      this.scene3d.updateChampions({
        activeIndex: this.matchState?.activePlayerIndex ?? 0,
        localPlayerIndex: this.localPlayerIndex,
        cameraMode: this.inMenu ? 'walk' : this.ctrl.cameraMode,
        thirdPerson: !this.inMenu && this.ctrl.thirdPerson,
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
        localEmote: this.localEmote
          ? {
              id: this.localEmote.id,
              progress: this.localEmote.timer / this.localEmote.duration,
              time: this.localEmote.timer,
            }
          : null,
        opponentState: {
          ...this.oppVisual,
          emote: this.oppEmote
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

      const localChamp = CHAMPIONS[this.matchState.players[this.localPlayerIndex].champion];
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
        thirdPerson: this.ctrl.thirdPerson,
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
