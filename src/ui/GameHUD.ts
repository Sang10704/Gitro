import {
  ArrowUp,
  Check,
  Crosshair,
  Crown,
  Eye,
  Flame,
  Hand,
  Laugh,
  Languages,
  LogOut,
  Meh,
  Menu,
  MessageCircle,
  Mic,
  MicOff,
  Music,
  Scan,
  SendHorizontal,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
  createIcons,
} from 'lucide';
import { TOURNAMENT_POOL_BALL_COLORS } from '../assets/ProceduralCueAndBalls';
import type { UiClickVariant } from '../audio/SoundEngine';
import type { PlayerController } from '../controls/PlayerController';
import type { VoiceSnapshot } from '../network/VoiceManager';
import { INITIAL_CHALK_CHARGES, getActiveCueBallId, isChalkMechanismEnabled } from '../rules/GameRules';
import { EMOTES, loadEmoteLoadout, type BallState, type EmoteId, type MatchState, type PlayerProfile } from '../types/game';
import {
  applyHudLayoutToRoot,
  getHudProfile,
  getJoystickScale,
  isHudLayoutEditorOpen,
  openHudLayoutEditor,
} from './HudLayoutManager';
import { getTierProgress, type MatchRewardSummary } from '../types/rank';
import { renderRankBadgeSVG } from './RankBadges';
import { getLocale, setLocale, t } from '../i18n';

const EMOTE_ICONS: Record<EmoteId, string> = {
  cue_flex: 'sparkles',
  laugh: 'laugh',
  clap: 'hand',
  jump: 'arrow-up',
  wave: 'smile',
  flex: 'flame',
  shrug: 'meh',
};

const POOL_BALL_COLORS: Record<number, string> = TOURNAMENT_POOL_BALL_COLORS;

const SHOT_CLOCK_MAX_SEC = 45;

export interface HudChatMessage {
  id: number;
  sender: string;
  text: string;
  isSelf: boolean;
  isSpectator: boolean;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  ts: number;
}

export interface HudTelemetryState {
  pingMs: number;
  isOnline: boolean;
  shotClockSec: number | null;
  canExtendClock: boolean;
  canReplay: boolean;
  isReplaying: boolean;
  replaySpeed: 0.5 | 1;
}

export interface HudNetModalState {
  title: string;
  detail: string;
  countdownSec?: number | null;
}

export interface GameHUDCallbacks {
  onShoot: (power: number) => void;
  onChalk: () => void;
  onToggleLookAround: () => void;
  onToggleThirdPerson: () => void;
  onToggleGuides: () => void;
  onToggleMuted: () => void;
  onSetVolume?: (volume01: number) => void;
  onSetBgmVolume?: (volume01: number) => void;
  onSetSfxVolume?: (volume01: number) => void;
  onToggleBgmMute?: () => number;
  onToggleSfxMute?: () => number;
  onUiClick?: (variant?: UiClickVariant) => void;
  onUndo: () => void;
  onResetRack: () => void;
  onOpenMenu: () => void;
  onRefreshApp: () => void;
  onEmote: (emoteId: EmoteId) => void;
  onQuickChat: (text: string) => void;
  onConfirmBallPlacement?: () => void;
  onExtendShotClock: () => void;
  onToggleReplay: () => void;
  onSetReplaySpeed: (speed: 0.5 | 1) => void;
  onRematch: () => void;
  onToggleSit?: () => void;
  onToggleMic?: () => void;
  onSetVoicePeerVolume?: (seatIndex: number, volume01: number) => void;
  onToggleVoicePeerMuted?: (seatIndex: number) => void;
  onUnlockVoiceAudio?: () => void;
  onQuickAddFriend?: (targetUid: string) => Promise<{ ok: boolean; relation?: string; error?: string }>;
  onKickAfkPlayer?: (seatIndex: number) => void;
}

export class GameHUD {
  private root: HTMLElement;
  private hudShellEl: HTMLElement;
  private chatHostEl: HTMLElement;
  private sofaPromptEl: HTMLButtonElement;
  private sofaPromptMode: 'none' | 'sit' | 'stand' = 'none';
  private ctrl: PlayerController;
  private cb: GameHUDCallbacks;
  private isMuted = false;
  private bgmVolumePct = 38;
  private sfxVolumePct = 85;
  private hudTransparencyPct = 0;
  private netWarning = '';
  private emoteNotice = '';
  private emoteNoticeTimer: number | null = null;
  private matchRewards: MatchRewardSummary | null = null;
  private localPlayerIndex = 0;
  private lastBalls: BallState[] = [];
  private lastCanLocalAct = false;
  private lastState: MatchState | null = null;
  private emoteMenuOpen = false;
  private settingsOpen = false;
  private draggingSetting = false;

  private bindSettingRange(slider: HTMLInputElement | null) {
    if (!slider) return;
    const move = (event: PointerEvent) => {
      const rect = slider.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(slider).getPropertyValue('--slider-thumb-size')) / 2 || 7;
      const fraction = Math.min(1, Math.max(0,(event.clientX-rect.left-inset)/(rect.width-2*inset)));
      slider.valueAsNumber = Number(slider.min) + fraction*(Number(slider.max)-Number(slider.min));
      slider.dispatchEvent(new Event('input',{bubbles:true}));
    };
    slider.addEventListener('pointerdown', event=>{
      if (!event.isPrimary || event.button!==0) return;
      event.stopPropagation();
      event.preventDefault();
      slider.focus({preventScroll:true});
      slider.setPointerCapture(event.pointerId);
      this.draggingSetting=true;
      move(event);
    });
    slider.addEventListener('pointermove', event=>{
      if(slider.hasPointerCapture(event.pointerId)) move(event);
    });
    slider.addEventListener('lostpointercapture', ()=>{
      this.draggingSetting=false;
      slider.dispatchEvent(new Event('change',{bubbles:true}));
      if (this.lastState && this.settingsOpen) this.render(this.lastState,this.lastCanLocalAct,this.lastBalls);
    });
  }
  private voicePanelOpen = false;
  private voiceSnap: VoiceSnapshot | null = null;
  private lastVoiceErr = '';
  private chatOpen = false;
  private renderedChatOpen: boolean | null = null;
  private renderedChatActive: boolean | null = null;
  private chatMuted = false;
  private chatMessages: HudChatMessage[] = [];
  private chatMsgSeq = 1;
  private chatUnread = 0;
  private chatFeedVisible = false;
  private chatFadeTimer: number | null = null;
  private chatFadingOut = false;
  private chatFadeHideTimer: number | null = null;
  private chatDraft = '';
  private isSpectator = false;
  private localUserId = '';
  private quickFriendStates = new Map<string, 'sent' | 'friends'>();
  private spectatorCount = 0;
  private netModal: HudNetModalState | null = null;
  private netModalEl: HTMLElement | null = null;
  private perfBarEl: HTMLElement | null = null;
  private perfDotEl: HTMLElement | null = null;
  private perfFpsEl: HTMLElement | null = null;
  private perfPingEl: HTMLElement | null = null;
  private chargePointerId: number | null = null;

  private telemetry: HudTelemetryState = {
    pingMs: 0,
    isOnline: false,
    shotClockSec: null,
    canExtendClock: false,
    canReplay: false,
    isReplaying: false,
    replaySpeed: 1,
  };

  private tipDragging = false;
  private tipPointerId: number | null = null;
  private joyDragging = false;
  private joyPointerId: number | null = null;
  private joystickEl: HTMLDivElement;
  private joystickKnobEl: HTMLDivElement;

  constructor(root: HTMLElement, ctrl: PlayerController, cb: GameHUDCallbacks) {
    this.root = root;
    this.ctrl = ctrl;
    this.cb = cb;
    this.root.innerHTML = '';
    this.hudShellEl = document.createElement('div');
    this.hudShellEl.className = 'hud-shell';
    this.chatHostEl = document.createElement('div');
    this.chatHostEl.className = 'hud-chat-host';
    this.sofaPromptEl = document.createElement('button');
    this.sofaPromptEl.type = 'button';
    this.sofaPromptEl.id = 'hud-sofa-btn';
    this.sofaPromptEl.className = 'hud-sofa-prompt hud-interactive';
    this.sofaPromptEl.hidden = true;
    this.bindInstantAction(this.sofaPromptEl, () => {
      this.sofaPromptEl.blur();
      this.cb.onToggleSit?.();
    });
    this.chalkPromptEl = document.createElement('button');
    this.chalkPromptEl.type = 'button';
    this.chalkPromptEl.id = 'hud-chalk-btn';
    this.chalkPromptEl.className = 'hud-chalk-prompt hud-interactive hidden';
    this.chalkPromptEl.setAttribute('aria-label', 'Bôi lơ đầu cơ');
    this.chalkPromptEl.title = 'Bôi lơ';
    this.chalkPromptEl.hidden = true;
    this.bindInstantAction(this.chalkPromptEl, () => {
      this.chalkPromptEl.blur();
      this.setChalkPrompt(false);
      this.cb.onChalk();
    });
    this.chalkSpinEl = document.createElement('div');
    this.chalkSpinEl.id = 'hud-chalk-spin';
    this.chalkSpinEl.className = 'hud-chalk-spin hidden';
    this.chalkSpinEl.setAttribute('aria-hidden', 'true');
    this.chalkSpinEl.hidden = true;
    this.chalkSpinEl.innerHTML = this.chalkCubeSvgHTML();
    this.comboEl = document.createElement('div');
    this.comboEl.id = 'hud-combo-host';
    this.comboEl.className = 'hud-combo-host';
    this.comboEl.setAttribute('aria-hidden', 'true');
    this.joystickEl = document.createElement('div');
    this.joystickEl.id = 'walk-joystick';
    this.joystickEl.className = 'joystick-pad hud-joystick-fixed hud-interactive';
    this.joystickEl.setAttribute('aria-label', 'Cần điều khiển đi lại');
    this.joystickEl.hidden = true;
    this.joystickKnobEl = document.createElement('div');
    this.joystickKnobEl.id = 'walk-joystick-knob';
    this.joystickKnobEl.className = 'joystick-knob';
    this.joystickEl.appendChild(this.joystickKnobEl);
    this.joystickEl.addEventListener('pointerdown', this.onJoystickPointerDown);
    this.joystickEl.addEventListener('pointermove', this.onJoystickPointerMove);
    this.joystickEl.addEventListener('pointerup', this.onJoystickPointerEnd);
    this.joystickEl.addEventListener('pointercancel', this.onJoystickPointerEnd);
    this.joystickEl.addEventListener('lostpointercapture', this.onJoystickLostCapture);
    this.root.append(this.hudShellEl, this.chatHostEl, this.sofaPromptEl, this.chalkPromptEl, this.chalkSpinEl, this.comboEl, this.joystickEl);
    try {
      const savedBgm = localStorage.getItem('bida3d_bgm_vol_pct');
      if (savedBgm !== null && Number.isFinite(Number(savedBgm))) {
        this.bgmVolumePct = Math.max(0, Math.min(100, Math.round(Number(savedBgm))));
      }
      const savedSfx = localStorage.getItem('bida3d_sfx_vol_pct') ?? localStorage.getItem('bida3d_volume_pct');
      if (savedSfx !== null && Number.isFinite(Number(savedSfx))) {
        this.sfxVolumePct = Math.max(0, Math.min(100, Math.round(Number(savedSfx))));
        this.isMuted = this.sfxVolumePct <= 0;
      }
      const savedTrans = localStorage.getItem('bida3d_hud_transparency_pct');
      if (savedTrans !== null && Number.isFinite(Number(savedTrans))) {
        this.hudTransparencyPct = Math.max(0, Math.min(85, Math.round(Number(savedTrans))));
      }
      const savedChatMuted = localStorage.getItem('bida3d_match_chat_muted');
      if (savedChatMuted === '1') {
        this.chatMuted = true;
      }
    } catch {
      // ignore
    }
    this.applyHudOpacityVar();
    this.mountPerfTelemetryBar();
    this.mountNetModalOverlay();
    this.ctrl.onChargeVisualUpdate = (power, charging) => {
      this.patchChargeBarDOM(power, charging);
    };
    this.root.addEventListener('click', this.onHudButtonClick);
    window.addEventListener('pointerdown', this.onGlobalPointerDown);
    window.addEventListener('pointermove', this.onGlobalPointerMove);
    window.addEventListener('pointerup', this.onGlobalPointerUp);
    window.addEventListener('pointercancel', this.onGlobalPointerCancel);
    window.addEventListener('touchend', this.onGlobalTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.onGlobalTouchEnd, { passive: true });
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.visualViewport?.addEventListener('resize', this.onVisualViewportChange);
    window.visualViewport?.addEventListener('scroll', this.onVisualViewportChange);
    this.onVisualViewportChange();
  }

  private onHudButtonClick = (e: MouseEvent) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled) return;
    if (btn.id === 'hud-charge-bar' || btn.hasAttribute('data-emote-id')) return;
    const isBack =
      btn.id === 'hud-settings-close' ||
      btn.id === 'hud-chat-close' ||
      btn.id === 'hud-setting-exit' ||
      btn.id === 'hud-gameover-menu' ||
      btn.id === 'hud-net-leave-btn';
    const isConfirm =
      !isBack && (btn.id === 'hud-rematch' || btn.id === 'hud-enter-aim' || btn.classList.contains('btn-gitro-gold'));
    this.cb.onUiClick?.(isBack ? 'back' : isConfirm ? 'confirm' : 'tap');
  };

  dispose() {
    if (this.ctrl.onChargeVisualUpdate) {
      this.ctrl.onChargeVisualUpdate = null;
    }
    this.perfBarEl?.remove();
    this.perfBarEl = null;
    this.netModalEl?.remove();
    this.netModalEl = null;
    this.root.removeEventListener('click', this.onHudButtonClick);
    window.removeEventListener('pointerdown', this.onGlobalPointerDown);
    window.removeEventListener('pointermove', this.onGlobalPointerMove);
    window.removeEventListener('pointerup', this.onGlobalPointerUp);
    window.removeEventListener('pointercancel', this.onGlobalPointerCancel);
    window.removeEventListener('touchend', this.onGlobalTouchEnd);
    window.removeEventListener('touchcancel', this.onGlobalTouchEnd);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.joystickEl.removeEventListener('pointerdown', this.onJoystickPointerDown);
    this.joystickEl.removeEventListener('pointermove', this.onJoystickPointerMove);
    this.joystickEl.removeEventListener('pointerup', this.onJoystickPointerEnd);
    this.joystickEl.removeEventListener('pointercancel', this.onJoystickPointerEnd);
    this.joystickEl.removeEventListener('lostpointercapture', this.onJoystickLostCapture);
    this.resetJoystick();
  }

  private mountNetModalOverlay() {
    if (typeof document === 'undefined') return;
    let modal = document.getElementById('hud-net-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'hud-net-modal';
      modal.className = 'hud-net-modal';
      modal.setAttribute('role', 'alertdialog');
      modal.setAttribute('aria-live', 'assertive');
      modal.setAttribute('aria-label', 'Trạng thái kết nối mạng');
      modal.hidden = true;
      modal.innerHTML = `
        <div class="hud-net-modal-card">
          <div class="hud-net-spinner" aria-hidden="true"></div>
          <h3 id="hud-net-modal-title" class="hud-net-modal-title">ĐANG KẾT NỐI LẠI MẠNG...</h3>
          <p id="hud-net-modal-detail" class="hud-net-modal-detail">Đang đồng bộ lại trạng thái bàn đấu với máy chủ...</p>
          <p id="hud-net-modal-countdown" class="hud-net-modal-countdown" hidden></p>
          <div class="hud-net-modal-actions">
            <button type="button" id="hud-net-leave-btn" class="hud-chip hud-net-leave-btn">Rời phòng</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }
    modal.querySelector('#hud-net-leave-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setNetModal(null);
      this.cb.onOpenMenu();
    });
    this.netModalEl = modal;
  }

  private mountPerfTelemetryBar() {
    if (typeof document === 'undefined') return;
    let bar = document.getElementById('perf-telemetry-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'perf-telemetry-bar';
      bar.className = 'perf-telemetry-bar';
      bar.setAttribute('aria-hidden', 'true');
      bar.innerHTML = `
        <span id="perf-dot" class="perf-dot is-green"></span>
        <span id="perf-fps" class="perf-metric is-green">60 FPS</span>
        <span class="perf-sep">|</span>
        <span id="perf-ping" class="perf-metric is-green">-- ms</span>
      `;
      document.body.appendChild(bar);
    }
    this.perfBarEl = bar;
    this.perfDotEl = bar.querySelector('#perf-dot');
    this.perfFpsEl = bar.querySelector('#perf-fps');
    this.perfPingEl = bar.querySelector('#perf-ping');
  }

  updatePerfMeter(fpsRaw: number, pingMsRaw: number) {
    if (!this.perfBarEl || !this.perfFpsEl || !this.perfPingEl || !this.perfDotEl) return;
    const fps = Math.max(1, Math.min(240, Math.round(fpsRaw || 60)));
    const fpsTier: 'is-green' | 'is-yellow' | 'is-red' =
      fps >= 50 ? 'is-green' : fps >= 30 ? 'is-yellow' : 'is-red';
    this.perfFpsEl.textContent = `${fps} FPS`;
    this.perfFpsEl.className = `perf-metric ${fpsTier}`;

    let pingText = '-- ms';
    let pingTier: 'is-green' | 'is-yellow' | 'is-red' = 'is-green';
    if (pingMsRaw < 0) {
      pingText = '--- ms';
      pingTier = 'is-red';
    } else if (pingMsRaw > 0) {
      const ms = Math.min(999, Math.max(1, Math.round(pingMsRaw)));
      pingText = `${ms} ms`;
      pingTier = ms <= 80 ? 'is-green' : ms <= 170 ? 'is-yellow' : 'is-red';
    } else {
      pingText = '1 ms';
      pingTier = 'is-green';
    }
    this.perfPingEl.textContent = pingText;
    this.perfPingEl.className = `perf-metric ${pingTier}`;

    const dotTier =
      pingTier === 'is-red' || fpsTier === 'is-red'
        ? 'is-red'
        : pingTier === 'is-yellow' || fpsTier === 'is-yellow'
        ? 'is-yellow'
        : 'is-green';
    this.perfDotEl.className = `perf-dot ${dotTier}`;
  }

  setMuted(m: boolean) {
    this.isMuted = m;
    if (m) {
      this.sfxVolumePct = 0;
    } else if (this.sfxVolumePct <= 0) {
      this.sfxVolumePct = 85;
    }
  }

  setVolume(vol01: number) {
    this.sfxVolumePct = Math.max(0, Math.min(100, Math.round(vol01 * 100)));
    this.isMuted = this.sfxVolumePct <= 0;
  }

  setAudioVolumes(bgm01: number, sfx01: number) {
    this.bgmVolumePct = Math.max(0, Math.min(100, Math.round(bgm01 * 100)));
    this.sfxVolumePct = Math.max(0, Math.min(100, Math.round(sfx01 * 100)));
    this.isMuted = this.sfxVolumePct <= 0;
  }

  private applyHudOpacityVar() {
    const opacity = Math.max(0.15, Math.min(1, 1 - this.hudTransparencyPct / 100));
    this.root.style.setProperty('--hud-opacity', opacity.toFixed(2));
  }

  private syncRangeVisual(el: HTMLInputElement | null) {
    if (!el) return;
    const min=Number(el.min||0), max=Number(el.max||100);
    el.style.setProperty('--slider-progress', ((el.valueAsNumber-min)*100/(max-min))+'%');
    el.style.setProperty('--attr-min', el.min || '0');
    el.style.setProperty('--attr-max', el.max || '100');
    el.style.setProperty('--control-value', el.value);
  }

  setShowGuides(_show: boolean) {
    // Visual guide toggle button removed per minimalist HUD specification
  }

  setLocalUserId(uid: string) {
    this.localUserId = uid || '';
  }

  private bindInstantAction(el: HTMLElement | null, handler: () => void) {
    if (!el) return;
    let lastFiredAt = 0;
    const fire = () => {
      const now = performance.now();
      if (now - lastFiredAt < 220) return;
      lastFiredAt = now;
      handler();
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      fire();
    });
    // Preserve keyboard Enter/Space accessibility without double-firing pointer taps
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.detail === 0) fire();
    });
  }

  setSofaPrompt(mode: 'none' | 'sit' | 'stand') {
    if (this.sofaPromptMode === mode) return;
    this.sofaPromptMode = mode;
    if (mode === 'none') {
      this.sofaPromptEl.hidden = true;
      return;
    }
    const hint = this.ctrl.isDesktop ? ' (E)' : '';
    this.sofaPromptEl.textContent = mode === 'sit' ? `Ngồi ghế${hint}` : `Đứng dậy${hint}`;
    this.sofaPromptEl.classList.toggle('is-seated', mode === 'stand');
    this.sofaPromptEl.hidden = false;
  }

  private chalkPromptVisible = false;
  private chalkPromptEl!: HTMLButtonElement;
  private chalkSpinEl!: HTMLElement;
  private comboEl!: HTMLElement;
  private comboHideTimer: number | null = null;
  private isRoomHost = false;
  private chalkSpinHideTimer: number | null = null;

  private chalkCubeSvgHTML(): string {
    return `<svg class="hud-chalk-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3 4 7.2v9.6L12 21l8-4.2V7.2L12 3Z"/>
      <path d="M4 7.2 12 11.4l8-4.2"/>
      <path d="M12 11.4V21"/>
      <ellipse cx="12" cy="7.2" rx="2.7" ry="1.35"/>
    </svg>`;
  }

  setChalkPrompt(visible: boolean) {
    if (this.chalkPromptVisible === visible) return;
    this.chalkPromptVisible = visible;
    if (!visible) {
      this.chalkPromptEl.hidden = true;
      this.chalkPromptEl.classList.add('hidden');
      return;
    }
    const kbd = this.ctrl.isDesktop ? '<kbd>E</kbd>' : '';
    this.chalkPromptEl.innerHTML = `${this.chalkCubeSvgHTML()}<span>Bôi lơ</span>${kbd}`;
    this.chalkPromptEl.hidden = false;
    this.chalkPromptEl.classList.remove('hidden');
  }

  triggerChalkSpinFeedback() {
    this.setChalkPrompt(false);
    if (this.chalkSpinHideTimer !== null) {
      window.clearTimeout(this.chalkSpinHideTimer);
      this.chalkSpinHideTimer = null;
    }
    this.chalkSpinEl.hidden = false;
    this.chalkSpinEl.classList.remove('hidden');
    this.chalkSpinEl.classList.remove('is-spinning');
    void this.chalkSpinEl.offsetWidth;
    this.chalkSpinEl.classList.add('is-spinning');
    this.chalkSpinHideTimer = window.setTimeout(() => {
      this.chalkSpinHideTimer = null;
      this.chalkSpinEl.classList.remove('is-spinning');
      this.chalkSpinEl.classList.add('hidden');
      this.chalkSpinEl.hidden = true;
    }, 860);
  }

  private renderPlayerChalkMini(state: MatchState, playerIndex: number): string {
    if (!isChalkMechanismEnabled(state)) return '';
    if (this.isSpectator || playerIndex !== this.localPlayerIndex) return '';
    const charges = Math.max(
      0,
      Math.floor(state.players[playerIndex]?.chalkCharges ?? INITIAL_CHALK_CHARGES)
    );
    const empty = charges <= 0;
    const title = empty
      ? 'Hết lơ — Đi lại gần viên lơ trên thành băng để bôi'
      : `Còn ${charges} lượt lơ an toàn`;
    return `<span class="hud-chalk-mini ${empty ? 'is-empty' : ''}" title="${title}" aria-label="${title}">${this.chalkCubeSvgHTML()}<b>${charges}</b></span>`;
  }

  setNetWarning(msg: string) {
    this.netWarning = msg;
  }

  isNetModalOpen(): boolean {
    return this.netModal !== null;
  }

  setNetModal(modal: HudNetModalState | null) {
    this.netModal = modal;
    const modalEl = this.netModalEl;
    if (!modalEl) return;

    if (!modal) {
      modalEl.hidden = true;
      return;
    }

    modalEl.hidden = false;
    const titleEl = modalEl.querySelector('#hud-net-modal-title');
    if (titleEl) titleEl.textContent = modal.title;
    const detailEl = modalEl.querySelector('#hud-net-modal-detail');
    if (detailEl) detailEl.textContent = modal.detail;
    const leaveBtn = modalEl.querySelector('#hud-net-leave-btn');
    if (leaveBtn) leaveBtn.textContent = this.isSpectator ? 'Rời phòng xem' : 'Rời phòng';
    const countEl = modalEl.querySelector('#hud-net-modal-countdown') as HTMLElement | null;
    if (countEl) {
      if (typeof modal.countdownSec === 'number' && modal.countdownSec >= 0) {
        countEl.hidden = false;
        countEl.textContent = `Tự động đóng bàn sau: ${Math.max(0, Math.ceil(modal.countdownSec))}s`;
      } else {
        countEl.hidden = true;
        countEl.textContent = '';
      }
    }
  }

  setSpectatorMode(active: boolean, count = 0, localIndex?: number) {
    this.isSpectator = active;
    this.spectatorCount = Math.max(0, Math.trunc(count));
    if (typeof localIndex === 'number') {
      this.localPlayerIndex = localIndex;
    } else if (active) {
      this.localPlayerIndex = -1;
    }
  }

  isSettingsOpen(): boolean {
    return this.settingsOpen || this.voicePanelOpen || isHudLayoutEditorOpen();
  }

  setVoiceState(snap: VoiceSnapshot) {
    this.voiceSnap = snap;
    if (snap.micError && snap.micError !== this.lastVoiceErr) {
      this.lastVoiceErr = snap.micError;
      this.showNoticeToast(snap.micError, 3000);
    } else if (!snap.micError) {
      this.lastVoiceErr = '';
    }
    this.patchVoiceDOM();
  }

  private renderVoiceIndicator(seatIndex?: number): string {
    if (seatIndex === undefined || !this.lastState || this.lastState.matchMode !== 'online') return '';
    const peer = this.voiceSnap?.peers.find((p) => p.seatIndex === seatIndex);
    const isMuted = Boolean(peer?.isMutedByMe);
    const isSpeaking = Boolean(!isMuted && peer?.isSpeaking);
    const show = isMuted || isSpeaking;
    const cls = isMuted ? 'is-muted' : isSpeaking ? 'is-speaking' : '';
    const ico = isMuted ? 'mic-off' : 'mic';
    return `<span class="hud-voice-ind ${cls}" data-hud-voice-seat="${seatIndex}" data-icon-name="${ico}" ${show ? '' : 'hidden'}><i data-lucide="${ico}" aria-hidden="true"></i></span>`;
  }

  private patchVoiceDOM() {
    const snap = this.voiceSnap;
    if (!snap) return;
    let needIcons = false;

    const micBtn = this.hudShellEl.querySelector('#hud-voice-mic') as HTMLButtonElement | null;
    if (micBtn) {
      micBtn.hidden = snap.isSpectator || this.isSpectator;
      micBtn.disabled = snap.micBusy;
      micBtn.classList.toggle('is-mic-on', snap.micEnabled);
      micBtn.setAttribute('aria-pressed', String(snap.micEnabled));
      micBtn.title = snap.micEnabled ? 'Tắt mic' : 'Bật mic';
      const wantIco = snap.micEnabled ? 'mic' : 'mic-off';
      if (micBtn.dataset.iconName !== wantIco) {
        micBtn.dataset.iconName = wantIco;
        micBtn.innerHTML = `<i data-lucide="${wantIco}" aria-hidden="true"></i>`;
        needIcons = true;
      }
    }

    const mixerBtn = this.hudShellEl.querySelector('#hud-voice-mixer-btn') as HTMLButtonElement | null;
    if (mixerBtn) {
      mixerBtn.classList.toggle('is-on', this.voicePanelOpen);
      mixerBtn.classList.toggle('is-has-muted', snap.mutedSeats.length > 0);
      mixerBtn.classList.toggle('is-audio-blocked', snap.hasAudioBlocked);
    }

    this.hudShellEl.querySelectorAll<HTMLElement>('[data-hud-voice-seat]').forEach((el) => {
      const idx = Number(el.dataset.hudVoiceSeat);
      const peer = snap.peers.find((p) => p.seatIndex === idx);
      if (!peer || (!peer.isSpeaking && !peer.isMutedByMe)) {
        el.hidden = true;
        el.classList.remove('is-speaking', 'is-muted');
        return;
      }
      el.hidden = false;
      const showMuted = peer.isMutedByMe;
      el.classList.toggle('is-speaking', !showMuted && peer.isSpeaking);
      el.classList.toggle('is-muted', showMuted);
      const wantIco = showMuted ? 'mic-off' : 'mic';
      if (el.dataset.iconName !== wantIco) {
        el.dataset.iconName = wantIco;
        el.innerHTML = `<i data-lucide="${wantIco}" aria-hidden="true"></i>`;
        needIcons = true;
      }
    });

    if (this.voicePanelOpen) {
      const modal = this.hudShellEl.querySelector('#hud-voice-backdrop');
      if (modal) {
        const activeEl = document.activeElement as HTMLInputElement | null;
        const draggingSeat = activeEl?.dataset?.hudVoiceVol;
        for (const p of snap.peers) {
          if (p.isSelf) continue;
          const spEl = modal.querySelector<HTMLElement>(`[data-hud-voice-row-speak="${p.seatIndex}"]`);
          if (spEl) spEl.hidden = !p.isSpeaking;
          const muteBtn = modal.querySelector<HTMLButtonElement>(`[data-hud-voice-mute="${p.seatIndex}"]`);
          if (muteBtn) {
            const wasMuted = muteBtn.classList.contains('is-muted');
            if (wasMuted !== p.isMutedByMe) {
              muteBtn.classList.toggle('is-muted', p.isMutedByMe);
              muteBtn.setAttribute('aria-pressed', String(p.isMutedByMe));
              muteBtn.innerHTML = `<i data-lucide="${p.isMutedByMe ? 'mic-off' : 'volume-2'}" aria-hidden="true"></i><span>${p.isMutedByMe ? 'Đang tắt' : 'Tắt mic'}</span>`;
              needIcons = true;
            }
          }
          const slider = modal.querySelector<HTMLInputElement>(`input[data-hud-voice-vol="${p.seatIndex}"]`);
          if (slider) {
            slider.disabled = p.isMutedByMe;
            if (draggingSeat !== String(p.seatIndex)) {
              slider.value = String(Math.round(p.volume * 100));
              this.syncRangeVisual(slider);
            }
          }
          const valEl = modal.querySelector<HTMLElement>(`[data-hud-voice-vol-val="${p.seatIndex}"]`);
          if (valEl) {
            valEl.textContent = p.isMutedByMe ? '0%' : `${Math.round(p.volume * 100)}%`;
          }
        }
      }
    }

    if (needIcons) this.renderHUDIcons();
  }

  private onVisualViewportChange = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    this.root.style.setProperty('--vv-height', `${Math.max(180, Math.round(vv.height))}px`);
    if (this.chatOpen && (window.scrollY !== 0 || window.scrollX !== 0)) {
      window.scrollTo(0, 0);
    }
  };

  private renderVoicePopover(state: MatchState): string {
    const snap = this.voiceSnap;
    const peerBySeat = new Map((snap?.peers ?? []).map((p) => [p.seatIndex, p]));
    const canHostKick =
      this.isRoomHost &&
      state.matchMode === 'online' &&
      !state.isRanked &&
      !state.gameOver &&
      !this.isSpectator;
    const rows = state.players
      .filter((pl) => pl.index !== this.localPlayerIndex && !pl.eliminated)
      .map((pl) => {
        const peer = peerBySeat.get(pl.index);
        const pct = Math.round((peer?.volume ?? 1) * 100);
        const isMuted = Boolean(peer?.isMutedByMe);
        const isSpeaking = Boolean(peer?.isSpeaking);
        const warns = Math.max(0, Math.floor(pl.afkWarnings ?? 0));
        const afkTag = warns >= 1 ? `<span class="hud-afk-tag">AFK ${Math.min(2, warns)}/2</span>` : '';
        const kickBtn = canHostKick
          ? `<button type="button" class="hud-voice-kick-btn" data-kick-afk-seat="${pl.index}" ${
              warns >= 1 ? '' : 'disabled'
            } title="${
              warns >= 1
                ? 'Mời người chơi AFK khỏi bàn'
                : 'Chỉ có thể kick khi người chơi AFK ít nhất 1 lượt'
            }">Kick</button>`
          : '';
        return `<div class="hud-voice-row">
          <div class="hud-voice-row-head">
            <span class="hud-voice-row-name">
              ${this.escHtml(pl.name)}
              ${afkTag}
              <span class="hud-voice-row-speak" data-hud-voice-row-speak="${pl.index}" ${isSpeaking ? '' : 'hidden'}><i data-lucide="mic" aria-hidden="true"></i></span>
            </span>
            <div class="hud-voice-row-actions">
              <button type="button" class="hud-voice-mute-btn ${isMuted ? 'is-muted' : ''}" data-hud-voice-mute="${pl.index}" aria-pressed="${isMuted}">
                <i data-lucide="${isMuted ? 'mic-off' : 'volume-2'}" aria-hidden="true"></i>
                <span>${isMuted ? 'Đang tắt' : 'Tắt mic'}</span>
              </button>
              ${kickBtn}
            </div>
          </div>
          <div class="hud-voice-slider-row">
            <input type="range" class="hud-range" min="0" max="100" step="1" value="${pct}" data-hud-voice-vol="${pl.index}" aria-label="Âm lượng ${this.escHtml(pl.name)}" ${isMuted ? 'disabled' : ''} />
            <span class="hud-settings-val" data-hud-voice-vol-val="${pl.index}">${isMuted ? '0%' : `${pct}%`}</span>
          </div>
        </div>`;
      });
    const listHtml =
      rows.length === 0
        ? '<p class="hud-voice-empty">Chưa có người chơi khác trong bàn.</p>'
        : rows.join('');
    const subNote = this.isSpectator
      ? 'Chế độ khán giả · Chỉ nghe tiếng người chơi trong bàn'
      : canHostKick
      ? 'Tắt mic, chỉnh âm lượng hoặc kick người chơi AFK khỏi bàn'
      : 'Chỉnh âm lượng hoặc tắt mic riêng từng người (chỉ trên máy bạn)';
    return `<div id="hud-voice-backdrop" class="hud-settings-backdrop hud-interactive" role="dialog" aria-modal="true" aria-label="Âm thanh mic bàn chơi">
      <div class="hud-settings-dialog hud-voice-card">
        <div class="hud-settings-head">
          <h3 class="hud-settings-title">Người chơi &amp; Mic</h3>
          <button type="button" id="hud-voice-close" class="hud-settings-close" aria-label="Đóng">
            <i data-lucide="x" aria-hidden="true"></i>
          </button>
        </div>
        <p class="hud-voice-note">${subNote}</p>
        <div class="hud-voice-list">${listHtml}</div>
      </div>
    </div>`;
  }

  isChatOpen(): boolean {
    return this.chatOpen;
  }

  isChatMuted(): boolean {
    return this.chatMuted;
  }

  openChat() {
    if (!this.lastState || this.lastState.gameOver || this.lastState.matchMode === 'practice') return;
    if (this.chatOpen) {
      const inp = this.root.querySelector('#hud-chat-input') as HTMLInputElement | null;
      inp?.focus();
      return;
    }
    this.chatOpen = true;
    this.settingsOpen = false;
    this.voicePanelOpen = false;
    this.emoteMenuOpen = false;
    this.chatUnread = 0;
    this.chatFeedVisible = false;
    this.chatFadingOut = false;
    this.clearChatFadeTimers();
    this.ctrl.clearMovementInputs();
    this.ctrl.syncPointerLockState();
    this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
    const focusInputNow = () => {
      const inp = this.chatHostEl.querySelector('#hud-chat-input') as HTMLInputElement | null;
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
      const list = this.chatHostEl.querySelector('#hud-chat-list') as HTMLElement | null;
      if (list) list.scrollTop = list.scrollHeight;
    };
    focusInputNow();
    window.requestAnimationFrame(focusInputNow);
  }

  closeChat(restorePointerLock = true) {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    if (this.lastState) {
      this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
    }
    this.ctrl.syncPointerLockState();
    if (restorePointerLock && !this.ctrl.cursorUnlocked && !this.settingsOpen) {
      this.ctrl.requestCameraPointerLock();
    }
  }

  clearChat() {
    this.chatOpen = false;
    this.renderedChatOpen = null;
    this.renderedChatActive = null;
    this.chatMessages = [];
    this.chatUnread = 0;
    this.chatFeedVisible = false;
    this.chatFadingOut = false;
    this.chatDraft = '';
    this.matchRewards = null;
    this.clearChatFadeTimers();
    this.chatHostEl.innerHTML = '';
  }

  setMatchRewards(summary: MatchRewardSummary | null) {
    this.matchRewards = summary;
  }

  private clearChatFadeTimers() {
    if (this.chatFadeTimer !== null) {
      window.clearTimeout(this.chatFadeTimer);
      this.chatFadeTimer = null;
    }
    if (this.chatFadeHideTimer !== null) {
      window.clearTimeout(this.chatFadeHideTimer);
      this.chatFadeHideTimer = null;
    }
  }

  private escHtml(text: string): string {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  private renderChatMessageHTML(msg: HudChatMessage, compact = false): string {
    const badge =
      msg.isAdmin === true
        ? '<span class="hud-chat-crown" title="Quản trị viên"><svg viewBox="0 0 24 24" fill="currentColor" width="11" height="11" aria-hidden="true"><path d="M3 18h18v2H3v-2zm0-2l2-9 4.5 4L12 5l2.5 6L19 7l2 9H3z"/></svg></span>'
        : msg.isCoAdmin === true
        ? '<span class="hud-coadmin-shield" title="Đồng quản trị"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6.1C4 16.5 7.4 21.5 12 23c4.6-1.5 8-6.5 8-11.9V5l-8-3z"/></svg></span>'
        : '';
    const vcheck =
      msg.isVerified === true
        ? '<span class="hud-verified-badge" title="Đã xác minh"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.6 2.1 3.3-.2 1.2 3.1 2.9 1.7-.9 3.2.9 3.2-2.9 1.7-1.2 3.1-3.3-.2L12 22l-2.6-2.1-3.3.2-1.2-3.1-2.9-1.7.9-3.2-.9-3.2 2.9-1.7 1.2-3.1 3.3.2L12 2zm-1.1 13.4l5.2-5.2-1.4-1.4-3.8 3.8-1.7-1.7-1.4 1.4 3.1 3.1z"/></svg></span>'
        : '';
    const specBadge = msg.isSpectator ? '<span class="hud-chat-tag">Xem</span>' : '';
    const selfCls = msg.isSelf ? 'is-self' : '';
    return `
      <div class="${compact ? 'hud-chat-line' : 'hud-chat-msg'} ${selfCls}">
        ${specBadge}${badge}<span class="hud-chat-sender" data-i18n-skip>${this.escHtml(msg.sender)}</span>${vcheck}
        <span class="hud-chat-text" data-i18n-skip>${this.escHtml(msg.text)}</span>
      </div>
    `;
  }

  pushChatMessage(
    sender: string,
    text: string,
    opts?: { isSelf?: boolean; isSpectator?: boolean; isAdmin?: boolean; isCoAdmin?: boolean; isVerified?: boolean }
  ) {
    const cleanText = text.trim().slice(0, 100);
    if (!cleanText) return;
    const msg: HudChatMessage = {
      id: this.chatMsgSeq++,
      sender: (sender || 'Cơ thủ').trim().slice(0, 28),
      text: cleanText,
      isSelf: Boolean(opts?.isSelf),
      isSpectator: Boolean(opts?.isSpectator),
      isAdmin: Boolean(opts?.isAdmin),
      isCoAdmin: Boolean(opts?.isCoAdmin),
      isVerified: Boolean(opts?.isVerified),
      ts: Date.now(),
    };
    this.chatMessages.push(msg);
    if (this.chatMessages.length > 30) {
      this.chatMessages.splice(0, this.chatMessages.length - 30);
    }

    if (this.chatOpen) {
      const list = this.root.querySelector('#hud-chat-list') as HTMLElement | null;
      if (list) {
        list.innerHTML = this.chatMessages.map((m) => this.renderChatMessageHTML(m, false)).join('');
        list.scrollTop = list.scrollHeight;
      }
      return;
    }

    if (!msg.isSelf) {
      this.chatUnread = Math.min(99, this.chatUnread + 1);
    }
    this.patchChatBadgeDOM();

    if (this.chatMuted) return;

    this.chatFeedVisible = true;
    this.chatFadingOut = false;
    this.clearChatFadeTimers();
    this.patchChatFeedDOM();

    this.chatFadeTimer = window.setTimeout(() => {
      this.chatFadeTimer = null;
      this.chatFadingOut = true;
      const feed = this.root.querySelector('#hud-chat-feed') as HTMLElement | null;
      feed?.classList.add('is-fading');
      this.chatFadeHideTimer = window.setTimeout(() => {
        this.chatFadeHideTimer = null;
        this.chatFeedVisible = false;
        this.chatFadingOut = false;
        const f = this.root.querySelector('#hud-chat-feed') as HTMLElement | null;
        if (f) f.hidden = true;
      }, 360);
    }, 5200);
  }

  private patchChatBadgeDOM() {
    const badge = this.root.querySelector('#hud-chat-unread') as HTMLElement | null;
    if (!badge) return;
    if (this.chatUnread > 0 && !this.chatOpen) {
      badge.textContent = this.chatUnread > 9 ? '9+' : String(this.chatUnread);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  private patchChatFeedDOM() {
    const feed = this.root.querySelector('#hud-chat-feed') as HTMLElement | null;
    if (!feed) return;
    const recent = this.chatMessages.slice(-3);
    if (!this.chatFeedVisible || this.chatOpen || this.chatMuted || recent.length === 0) {
      feed.hidden = true;
      feed.classList.remove('is-fading');
      return;
    }
    feed.innerHTML = recent.map((m) => this.renderChatMessageHTML(m, true)).join('');
    feed.classList.toggle('is-fading', this.chatFadingOut);
    feed.hidden = false;
  }

  private submitChatText(rawText: string, refocusInput = false) {
    const clean = rawText.trim().slice(0, 100);
    if (!clean) return;
    this.cb.onQuickChat(clean);
    if (refocusInput) {
      this.chatDraft = '';
      const inp = this.chatHostEl.querySelector('#hud-chat-input') as HTMLInputElement | null;
      if (inp) {
        inp.value = '';
        inp.focus();
      }
    }
  }

  private renderHUDIcons() {
    createIcons({
      icons: {
        ArrowUp,
        Check,
        Crosshair,
        Crown,
        Eye,
        Flame,
        Hand,
        Laugh,
        Languages,
        LogOut,
        Meh,
        Menu,
        MessageCircle,
        Mic,
        MicOff,
        Music,
        Scan,
        SendHorizontal,
        SlidersHorizontal,
        Smile,
        Sparkles,
        Trophy,
        Volume2,
        VolumeX,
        X,
      },
    });
  }

  private syncChatHost(chatActive: boolean) {
    if (this.renderedChatActive === chatActive && this.renderedChatOpen === this.chatOpen) {
      if (chatActive && !this.chatOpen) {
        this.patchChatFeedDOM();
      }
      return;
    }
    this.renderedChatActive = chatActive;
    this.renderedChatOpen = this.chatOpen;

    if (!chatActive) {
      this.chatHostEl.innerHTML = '';
      return;
    }

    this.chatHostEl.innerHTML = `
      <div class="hud-chat-anchor">
        <div
          id="hud-chat-feed"
          class="hud-chat-feed ${this.chatFadingOut ? 'is-fading' : ''}"
          aria-live="polite"
          ${
            this.chatFeedVisible && !this.chatOpen && !this.chatMuted && this.chatMessages.length > 0
              ? ''
              : 'hidden'
          }
        >
          ${this.chatMessages
            .slice(-3)
            .map((m) => this.renderChatMessageHTML(m, true))
            .join('')}
        </div>
        ${
          this.chatOpen
            ? `<section class="hud-chat-drawer hud-interactive" aria-label="Chat trong bàn">
                 <div class="hud-chat-head">
                   <span class="hud-chat-title">
                     <i data-lucide="message-circle" aria-hidden="true"></i>
                     <span>Chat bàn</span>
                   </span>
                   <button type="button" id="hud-chat-close" class="hud-chat-close" aria-label="Đóng chat">
                     <i data-lucide="x" aria-hidden="true"></i>
                   </button>
                 </div>
                 <div id="hud-chat-list" class="hud-chat-list">
                   ${
                     this.chatMessages.length > 0
                       ? this.chatMessages.map((m) => this.renderChatMessageHTML(m, false)).join('')
                       : '<div class="hud-chat-empty">Nhập tin nhắn...</div>'
                   }
                 </div>
                 <form id="hud-chat-form" class="hud-chat-form">
                   <input
                     type="text"
                     id="hud-chat-input"
                     class="hud-chat-input"
                     maxlength="100"
                     autocomplete="off"
                     spellcheck="false"
                     value="${this.escHtml(this.chatDraft)}"
                     placeholder="Nhắn trong bàn… (Enter)"
                     aria-label="Nhập tin nhắn chat bàn"
                   />
                   <button type="submit" id="hud-chat-send" class="hud-chat-send" aria-label="Gửi">
                     <i data-lucide="send-horizontal" aria-hidden="true"></i>
                   </button>
                 </form>
               </section>`
            : ''
        }
      </div>
    `;
    this.renderHUDIcons();
    this.bindChatEvents();
    if (this.chatOpen) {
      const list = this.chatHostEl.querySelector('#hud-chat-list') as HTMLElement | null;
      if (list) list.scrollTop = list.scrollHeight;
    }
  }

  private bindChatEvents() {
    this.chatHostEl.querySelector('#hud-chat-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeChat(true);
    });

    const chatForm = this.chatHostEl.querySelector('#hud-chat-form') as HTMLFormElement | null;
    const chatInput = this.chatHostEl.querySelector('#hud-chat-input') as HTMLInputElement | null;
    const chatSend = this.chatHostEl.querySelector('#hud-chat-send') as HTMLButtonElement | null;

    chatInput?.addEventListener('pointerdown', (e) => e.stopPropagation());
    chatInput?.addEventListener('input', () => {
      this.chatDraft = chatInput.value;
    });
    chatInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeChat(true);
      }
    });

    chatSend?.addEventListener('pointerdown', (e) => {
      // Keep focus on #hud-chat-input across click/tap so mobile keyboard doesn't close mid-conversation
      e.preventDefault();
      e.stopPropagation();
    });

    chatForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const raw = chatInput?.value || '';
      if (!raw.trim()) {
        this.closeChat(true);
        return;
      }
      this.submitChatText(raw, true);
    });
  }

  openSettings() {
    if (!this.lastState || this.lastState.gameOver) return;
    if (this.settingsOpen) return;
    this.settingsOpen = true;
    this.voicePanelOpen = false;
    this.chatOpen = false;
    this.emoteMenuOpen = false;
    this.ctrl.syncPointerLockState();
    this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
  }

  toggleSettings() {
    if (!this.lastState || this.lastState.gameOver) return;
    this.settingsOpen = !this.settingsOpen;
    if (this.settingsOpen) {
      this.voicePanelOpen = false;
      this.chatOpen = false;
      this.emoteMenuOpen = false;
    }
    this.ctrl.syncPointerLockState();
    this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
  }

  showNoticeToast(message: string, durationMs = 2400) {
    this.emoteNotice = message;
    if (this.emoteNoticeTimer !== null) {
      window.clearTimeout(this.emoteNoticeTimer);
    }
    const existing = this.root.querySelector('#hud-emote-toast') as HTMLElement | null;
    if (existing) {
      existing.textContent = this.emoteNotice;
      existing.hidden = false;
    }
    this.emoteNoticeTimer = window.setTimeout(() => {
      this.emoteNotice = '';
      this.emoteNoticeTimer = null;
      const el = this.root.querySelector('#hud-emote-toast') as HTMLElement | null;
      if (el) el.hidden = true;
    }, durationMs);
  }

  showEmoteToast(senderName: string, emoteId: EmoteId) {
    const def = EMOTES.find((e) => e.id === emoteId);
    this.showNoticeToast(`${senderName}: ${def?.label || emoteId}`, 2200);
  }

  setRoomHost(isHost: boolean) {
    this.isRoomHost = isHost;
  }

  showCombo(count: number) {
    if (!this.comboEl) return;
    if (count < 1) {
      this.clearCombo();
      return;
    }
    if (this.comboHideTimer !== null) {
      window.clearTimeout(this.comboHideTimer);
      this.comboHideTimer = null;
    }
    const tier = count >= 7 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : 1;
    const fxHtml =
      tier === 2
        ? '<span class="combo-slash" aria-hidden="true"></span>'
        : tier === 3
        ? '<span class="combo-shard s1" aria-hidden="true"></span><span class="combo-shard s2" aria-hidden="true"></span><span class="combo-shard s3" aria-hidden="true"></span>'
        : tier === 4
        ? '<span class="combo-ring" aria-hidden="true"></span><span class="combo-slash is-hot" aria-hidden="true"></span>'
        : '';
    this.comboEl.innerHTML = `<div class="hud-combo-badge combo-tier-${tier}" data-text="x${count}">${fxHtml}<span class="hud-combo-num">x${count}</span></div>`;
    this.comboEl.classList.add('is-visible');
    const holdMs = tier >= 4 ? 2200 : tier >= 3 ? 1900 : 1650;
    this.comboHideTimer = window.setTimeout(() => {
      this.comboHideTimer = null;
      this.comboEl.classList.remove('is-visible');
    }, holdMs);
  }

  clearCombo() {
    if (this.comboHideTimer !== null) {
      window.clearTimeout(this.comboHideTimer);
      this.comboHideTimer = null;
    }
    if (this.comboEl) {
      this.comboEl.classList.remove('is-visible');
      this.comboEl.innerHTML = '';
    }
  }

  updateTelemetry(next: HudTelemetryState) {
    this.telemetry = next;

    const clockEl = this.root.querySelector('#hud-shot-clock') as HTMLElement | null;
    if (clockEl) {
      if (next.shotClockSec !== null) {
        clockEl.hidden = false;
        const sec = Math.max(0, next.shotClockSec);
        const pct = Math.max(0, Math.min(100, (sec / SHOT_CLOCK_MAX_SEC) * 100));
        const fillEl = clockEl.querySelector('#hud-shot-clock-fill') as HTMLElement | null;
        if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
        const valEl = clockEl.querySelector('#hud-shot-clock-val');
        if (valEl) valEl.textContent = `${Math.ceil(sec)}s`;
        clockEl.classList.toggle('is-urgent', sec <= 10);
        clockEl.classList.toggle('is-critical', sec > 0 && sec <= 5);
      } else {
        clockEl.hidden = true;
      }
    }
  }

  private patchChargeBarDOM(power: number, charging: boolean) {
    const barEl = this.root.querySelector('#hud-charge-bar') as HTMLElement | null;
    if (!barEl) return;
    const pct = charging ? Math.round(power * 100) : 0;
    barEl.classList.toggle('is-charging', charging);
    const fillEl = barEl.querySelector('#hud-charge-fill') as HTMLElement | null;
    if (fillEl) fillEl.style.width = `${pct}%`;
    const pctEl = barEl.querySelector('#hud-charge-pct') as HTMLElement | null;
    if (pctEl) pctEl.textContent = charging ? `${pct}%` : '';
    const hintEl = barEl.querySelector('#hud-charge-label') as HTMLElement | null;
    if (hintEl) hintEl.textContent = charging ? 'Thả để đánh' : 'Giữ để nạp lực';
  }

  private renderMiniPoolBall(id: number): string {
    const col = POOL_BALL_COLORS[id] || '#fafafa';
    const cls = id === 8 ? 'is-eight' : id >= 9 ? 'is-stripe' : 'is-solid';
    return `<span class="pocketed-ball is-mini ${cls}" style="--ball-col:${col};" title="Bi ${id}">${id}</span>`;
  }

  private getCaromCueBallClass(state: MatchState, playerIdx: number): { cls: string; label: string } {
    if (state.players.length <= 2) {
      return playerIdx === 0
        ? { cls: 'is-white', label: 'Bi cái trắng' }
        : { cls: 'is-yellow', label: 'Bi cái vàng' };
    }
    // 3-player Carom: active player shoots getActiveCueBallId(state)
    if (state.activePlayerIndex === playerIdx) {
      return getActiveCueBallId(state) === 0
        ? { cls: 'is-white', label: 'Bi cái trắng' }
        : { cls: 'is-yellow', label: 'Bi cái vàng' };
    }
    return playerIdx % 2 === 0
      ? { cls: 'is-white', label: 'Bi cái trắng' }
      : { cls: 'is-yellow', label: 'Bi cái vàng' };
  }

  private renderHudPlayerName(
    name: string,
    seatIndex?: number,
    isAdmin?: boolean,
    isCoAdmin?: boolean,
    isVerified?: boolean
  ): string {
    const safe = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const crown =
      isAdmin === true
        ? '<span class="hud-admin-crown" title="Quản trị viên"><i data-lucide="crown" aria-hidden="true"></i></span>'
        : isCoAdmin === true
        ? '<span class="hud-coadmin-shield" title="Đồng quản trị"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6.1C4 16.5 7.4 21.5 12 23c4.6-1.5 8-6.5 8-11.9V5l-8-3z"/></svg></span>'
        : '';
    const vcheck =
      isVerified === true
        ? '<span class="hud-verified-badge" title="Đã xác minh"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.6 2.1 3.3-.2 1.2 3.1 2.9 1.7-.9 3.2.9 3.2-2.9 1.7-1.2 3.1-3.3-.2L12 22l-2.6-2.1-3.3.2-1.2-3.1-2.9-1.7.9-3.2-.9-3.2 2.9-1.7 1.2-3.1 3.3.2L12 2zm-1.1 13.4l5.2-5.2-1.4-1.4-3.8 3.8-1.7-1.7-1.4 1.4 3.1 3.1z"/></svg></span>'
        : '';
    const voiceInd = this.renderVoiceIndicator(seatIndex);
    return `<span class="hud-name" title="${safe}">${crown}<span class="hud-name-text">${safe}</span>${vcheck}${voiceInd}</span>`;
  }

  private renderPlayerAfkControls(_state: MatchState, player: PlayerProfile): string {
    if (player.eliminated) {
      return '<span class="hud-afk-tag is-out">Rời</span>';
    }
    const warns = Math.max(0, Math.floor(player.afkWarnings ?? 0));
    if (warns < 1) return '';
    return `<span class="hud-afk-tag">AFK ${Math.min(2, warns)}/2</span>`;
  }

  private renderPlayerScoreCard(state: MatchState, player: PlayerProfile, balls: BallState[]): string {
    const isActive = state.activePlayerIndex === player.index;
    const isPractice = state.matchMode === 'practice';
    const mode = state.gameMode;
    const elimCls = player.eliminated ? 'is-eliminated' : '';
    const afkHtml = this.renderPlayerAfkControls(state, player);
    const nameHtml = this.renderHudPlayerName(
      player.name,
      state.matchMode === 'online' ? player.index : undefined,
      player.isAdmin,
      player.isCoAdmin,
      player.isVerified
    );

    // 1. Carom 3-Cushion & Libre: show current score + player's cue ball color
    if (mode === 'carom3c' || mode === 'libre') {
      const cueMeta = this.getCaromCueBallClass(state, player.index);
      const chalkMini = this.renderPlayerChalkMini(state, player.index);
      return `
        <div class="hud-player-card ${isActive ? 'is-active' : ''} ${elimCls}">
          <div class="hud-player-top">
            <span class="hud-ball-dot ${cueMeta.cls}" title="${cueMeta.label}" aria-label="${cueMeta.label}"></span>
            ${nameHtml}
            ${afkHtml}
            ${chalkMini}
            <span class="hud-score">${player.score}</span>
          </div>
        </div>
      `;
    }

    // 2. 8-Ball Pool: show all pocketed balls belonging to this player's group (including opponent-potted!)
    if (mode === 'pool8') {
      let groupIds: number[] = [];
      let emptyLabel = 'Chưa chọn nhóm';

      if (isPractice) {
        groupIds = balls
          .filter((b) => b.pocketed && b.id >= 1 && b.id <= 15)
          .map((b) => b.id)
          .sort((a, b) => a - b);
        emptyLabel = 'Chưa rớt bi';
      } else if (player.poolGroup === 'solid') {
        groupIds = balls
          .filter(
            (b) =>
              b.pocketed &&
              ((b.id >= 1 && b.id <= 7) || (b.id === 8 && state.winnerIndex === player.index))
          )
          .map((b) => b.id)
          .sort((a, b) => a - b);
        emptyLabel = 'Bi trơn 1–7';
      } else if (player.poolGroup === 'stripe') {
        groupIds = balls
          .filter(
            (b) =>
              b.pocketed &&
              ((b.id >= 9 && b.id <= 15) || (b.id === 8 && state.winnerIndex === player.index))
          )
          .map((b) => b.id)
          .sort((a, b) => a - b);
        emptyLabel = 'Bi sọc 9–15';
      } else if (state.players.length > 2) {
        // 3-4 player open 8-Ball table
        groupIds = (player.pottedBalls ?? []).filter((id) =>
          balls.some((b) => b.id === id && b.pocketed)
        );
        emptyLabel = 'Chưa ăn bi';
      }

      const groupBadge =
        player.poolGroup === 'solid'
          ? '<span class="hud-group-tag">Trơn</span>'
          : player.poolGroup === 'stripe'
          ? '<span class="hud-group-tag">Sọc</span>'
          : '';

      return `
        <div class="hud-player-card is-pool ${isActive ? 'is-active' : ''} ${elimCls}">
          <div class="hud-player-head">
            ${nameHtml}
            ${afkHtml}
            ${this.renderPlayerChalkMini(state, player.index)}
            ${groupBadge}
          </div>
          <div class="hud-player-balls" aria-label="Bi nhóm của ${player.name} đã vào lỗ">
            ${
              groupIds.length > 0
                ? groupIds.map((id) => this.renderMiniPoolBall(id)).join('')
                : `<span class="hud-balls-empty">${emptyLabel}</span>`
            }
          </div>
        </div>
      `;
    }

    // 3. 9-Ball Pool: show exact balls potted personally by this player
    const ownPotted = isPractice
      ? balls
          .filter((b) => b.pocketed && b.id >= 1 && b.id <= 9)
          .map((b) => b.id)
          .sort((a, b) => a - b)
      : (player.pottedBalls ?? []).filter((id) =>
          balls.some((b) => b.id === id && b.pocketed)
        );

    return `
      <div class="hud-player-card is-pool ${isActive ? 'is-active' : ''} ${elimCls}">
        <div class="hud-player-head">
          ${nameHtml}
          ${afkHtml}
          ${this.renderPlayerChalkMini(state, player.index)}
        </div>
        <div class="hud-player-balls" aria-label="Bi do ${player.name} đánh vào lỗ">
          ${
            ownPotted.length > 0
              ? ownPotted.map((id) => this.renderMiniPoolBall(id)).join('')
              : '<span class="hud-balls-empty">Chưa ăn bi</span>'
          }
        </div>
      </div>
    `;
  }

  render(state: MatchState, canLocalAct: boolean, balls: BallState[] = this.lastBalls) {
    this.lastState = state;
    this.lastBalls = balls;
    this.lastCanLocalAct = canLocalAct;
    if (this.draggingSetting && this.settingsOpen && !state.gameOver) return;
    this.draggingSetting=false;
    if (state.gameOver) {
      this.emoteMenuOpen = false;
      this.settingsOpen = false;
      this.voicePanelOpen = false;
      this.chatOpen = false;
    }

    const p1 = state.players[0];
    const isPractice = state.matchMode === 'practice';
    const isWalk = this.ctrl.cameraMode === 'walk';
    const showJoystick =
      !this.ctrl.isDesktop &&
      isWalk &&
      !state.gameOver &&
      !this.settingsOpen &&
      !this.chatOpen &&
      !this.voicePanelOpen;
    this.joystickEl.hidden = !showJoystick;
    if (!showJoystick) {
      this.resetJoystick();
    }

    const visiblePlayers = isPractice ? [p1] : state.players;
    const tipPctX = 50 + (this.ctrl.tipOffsetX / 0.85) * 38;
    const tipPctY = 50 - (this.ctrl.tipOffsetY / 0.85) * 38;
    const isCharging = this.ctrl.isChargingPower;
    const chargePct = isCharging ? Math.round(this.ctrl.selectedPower * 100) : 0;

    const clockSec = this.telemetry.shotClockSec;
    const clockPct =
      clockSec !== null ? Math.max(0, Math.min(100, (clockSec / SHOT_CLOCK_MAX_SEC) * 100)) : 100;

    const isTeam2v2 = state.teamSize === 2 && state.players.length === 4;
    const scorebarInnerHtml = isTeam2v2
      ? [0, 1]
          .map((teamIdx) => {
            const members = state.players.filter((pl) => (pl.teamIndex ?? (pl.index % 2)) === teamIdx);
            const isActive = members.some((m) => m.index === state.activePlayerIndex);
            const refPlayer = members[0] ?? p1;
            const label = teamIdx === 0 ? 'Đội A' : 'Đội B';
            const namesLine = members
              .map((m) =>
                this.renderHudPlayerName(
                  m.name,
                  state.matchMode === 'online' ? m.index : undefined,
                  m.isAdmin,
                  m.isCoAdmin,
                  m.isVerified
                )
              )
              .join('<span class="hud-team-sep">·</span>');
            const grp = refPlayer.poolGroup;
            let groupIds: number[] = [];
            let emptyLabel = 'Chưa chọn nhóm';
            if (grp === 'solid') {
              groupIds = balls
                .filter((b) => b.pocketed && ((b.id >= 1 && b.id <= 7) || (b.id === 8 && state.winnerIndex !== null && (state.players[state.winnerIndex]?.teamIndex ?? (state.winnerIndex % 2)) === teamIdx)))
                .map((b) => b.id)
                .sort((a, b) => a - b);
              emptyLabel = 'Bi trơn 1–7';
            } else if (grp === 'stripe') {
              groupIds = balls
                .filter((b) => b.pocketed && ((b.id >= 9 && b.id <= 15) || (b.id === 8 && state.winnerIndex !== null && (state.players[state.winnerIndex]?.teamIndex ?? (state.winnerIndex % 2)) === teamIdx)))
                .map((b) => b.id)
                .sort((a, b) => a - b);
              emptyLabel = 'Bi sọc 9–15';
            }
            const groupBadge =
              grp === 'solid'
                ? '<span class="hud-group-tag">Trơn</span>'
                : grp === 'stripe'
                ? '<span class="hud-group-tag">Sọc</span>'
                : '';
            const localMember = members.find((m) => !this.isSpectator && m.index === this.localPlayerIndex);
            const teamChalkMini = localMember ? this.renderPlayerChalkMini(state, localMember.index) : '';
            return `${teamIdx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}
              <div class="hud-player-card is-pool is-team2v2 ${isActive ? 'is-active' : ''}">
                <div class="hud-player-head">
                  <span class="hud-player-name"><span class="hud-team-badge is-t${teamIdx}">${label}</span><span class="hud-team-names">${namesLine}</span></span>
                  ${teamChalkMini}
                  ${groupBadge}
                </div>
                <div class="hud-player-balls">
                  ${
                    groupIds.length > 0
                      ? groupIds.map((id) => this.renderMiniPoolBall(id)).join('')
                      : `<span class="hud-balls-empty">${emptyLabel}</span>`
                  }
                </div>
              </div>`;
          })
          .join('')
      : visiblePlayers
          .map(
            (pl, idx) =>
              `${idx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}${this.renderPlayerScoreCard(
                state,
                pl,
                balls
              )}`
          )
          .join('');

    this.hudShellEl.innerHTML = `
      <header class="hud-top">
        <div class="hud-top-spacer" aria-hidden="true"></div>

        <div class="hud-center-stack">
          <section class="hud-scorebar hud-interactive ${isPractice ? 'is-practice' : ''} ${!isTeam2v2 && visiblePlayers.length > 2 ? 'is-multi' : ''}" aria-label="Bảng điểm người chơi">
            ${scorebarInnerHtml}
          </section>

          ${
            !isPractice && !state.gameOver
              ? `<div id="hud-shot-clock" class="hud-turn-timer ${
                   clockSec !== null && clockSec <= 10 ? 'is-urgent' : ''
                 } ${clockSec !== null && clockSec > 0 && clockSec <= 5 ? 'is-critical' : ''}" ${clockSec === null ? 'hidden' : ''} role="timer" aria-label="Thời gian lượt đánh">
                   <div class="hud-turn-timer-track">
                     <div id="hud-shot-clock-fill" class="hud-turn-timer-fill" style="width:${clockPct.toFixed(1)}%;"></div>
                   </div>
                   <span id="hud-shot-clock-val" class="hud-turn-timer-val">${
                     clockSec !== null ? `${Math.max(0, Math.ceil(clockSec))}s` : '45s'
                   }</span>
                 </div>`
              : ''
          }
          ${
            this.isSpectator
              ? `<div class="hud-spectator-pill" role="status">
                   <i data-lucide="eye" aria-hidden="true"></i>
                   <span>CHẾ ĐỘ KHÁN GIẢ${this.spectatorCount > 1 ? ` · ${this.spectatorCount} XEM` : ''}</span>
                 </div>`
              : this.spectatorCount > 0
              ? `<div class="hud-spectator-pill is-subtle" role="status">
                   <i data-lucide="eye" aria-hidden="true"></i>
                   <span>${this.spectatorCount} khán giả</span>
                 </div>`
              : ''
          }
          ${
            canLocalAct && state.ballInHand && !isWalk && !state.gameOver
              ? `<div class="hud-place-pill" role="status">${
                  this.ctrl.isDesktop
                    ? 'Kéo bi trắng · Nhấn C để chốt'
                    : 'Kéo bi trắng · Chạm ngoài xoay góc'
                }</div>`
              : ''
          }
        </div>

        <div class="hud-tools hud-interactive" role="toolbar" aria-label="Công cụ">
          ${
            state.matchMode === 'online' && !state.gameOver && !this.isSpectator
              ? `<button
                   type="button"
                   id="hud-voice-mic"
                   class="hud-icon-btn hud-voice-mic-btn ${this.voiceSnap?.micEnabled ? 'is-mic-on' : ''}"
                   data-icon-name="${this.voiceSnap?.micEnabled ? 'mic' : 'mic-off'}"
                   title="${this.voiceSnap?.micEnabled ? 'Tắt mic' : 'Bật mic'}"
                   aria-pressed="${Boolean(this.voiceSnap?.micEnabled)}"
                   aria-label="Bật hoặc tắt mic"
                   ${this.voiceSnap?.micBusy ? 'disabled' : ''}
                 >
                   <i data-lucide="${this.voiceSnap?.micEnabled ? 'mic' : 'mic-off'}" aria-hidden="true"></i>
                 </button>`
              : ''
          }
          ${
            state.matchMode === 'online' && !state.gameOver
              ? `<button
                   type="button"
                   id="hud-voice-mixer-btn"
                   class="hud-icon-btn hud-voice-mixer-btn ${this.voicePanelOpen ? 'is-on' : ''} ${
                     (this.voiceSnap?.mutedSeats.length ?? 0) > 0 ? 'is-has-muted' : ''
                   } ${this.voiceSnap?.hasAudioBlocked ? 'is-audio-blocked' : ''}"
                   title="Âm lượng & tắt mic người chơi"
                   aria-expanded="${this.voicePanelOpen}"
                   aria-label="Âm lượng và tắt mic người chơi"
                 >
                   <i data-lucide="volume-2" aria-hidden="true"></i>
                 </button>`
              : ''
          }
          ${
            !isPractice && !state.gameOver
              ? `<button
                   type="button"
                   id="hud-chat-btn"
                   class="hud-icon-btn hud-chat-btn ${this.chatOpen ? 'is-on' : ''}"
                   title="Chat bàn (Enter)"
                   aria-expanded="${this.chatOpen}"
                   aria-label="Mở chat bàn"
                 >
                   <i data-lucide="message-circle" aria-hidden="true"></i>
                   <span id="hud-chat-unread" class="hud-chat-unread" ${
                     this.chatUnread > 0 && !this.chatOpen ? '' : 'hidden'
                   }>${this.chatUnread > 9 ? '9+' : this.chatUnread}</span>
                 </button>`
              : ''
          }
          <button
            type="button"
            id="hud-menu"
            class="hud-icon-btn ${this.settingsOpen ? 'is-on' : ''}"
            title="Cài đặt"
            aria-expanded="${this.settingsOpen}"
            aria-label="Mở cài đặt"
          >
            <i data-lucide="menu" aria-hidden="true"></i>
          </button>
        </div>
      </header>

      <div class="hud-floating-banners" aria-live="polite">
        ${
          this.netWarning
            ? `<div class="hud-net-pill" role="status">${this.netWarning}</div>`
            : ''
        }
        <div id="hud-emote-toast" class="hud-emote-toast" role="status" ${this.emoteNotice ? '' : 'hidden'}>${this.emoteNotice}</div>
      </div>

      ${
        this.ctrl.isDesktop && !state.gameOver && !this.chatOpen
          ? this.isSpectator
            ? `<aside class="hud-pc-hints" aria-label="Phím tắt khán giả">
                 <div class="hud-pc-hint-row"><kbd>C</kbd><span>${
                   this.ctrl.cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'
                 }</span></div>
                 <div class="hud-pc-hint-row"><kbd>WASD</kbd><span>Đi lại trong phòng</span></div>
                 <div class="hud-pc-hint-row"><kbd>V</kbd><span>Đổi góc nhìn 1 / 3</span></div>
                 <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
                 ${!isPractice ? '<div class="hud-pc-hint-row"><kbd>Enter</kbd><span>Chat bàn</span></div>' : ''}
                 <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Menu</span></div>
               </aside>`
            : `<aside class="hud-pc-hints" aria-label="Phím tắt máy tính">
                 ${
                   canLocalAct && state.ballInHand && !isWalk
                     ? `<div class="hud-pc-hint-row"><kbd>Chuột</kbd><span>Kéo bi hoặc xoay góc</span></div>
                        <div class="hud-pc-hint-row"><kbd>C</kbd><span>Chốt vị trí bi</span></div>
                        <div class="hud-pc-hint-row"><kbd>B</kbd><span>${
                          this.ctrl.placementTopView ? 'Góc ngắm 3D' : 'Góc trên bàn'
                        }</span></div>`
                     : `<div class="hud-pc-hint-row"><kbd>C</kbd><span>${
                          this.ctrl.cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'
                        }</span></div>`
                 }
                 <div class="hud-pc-hint-row"><kbd>${isWalk ? 'WASD' : 'Space'}</kbd><span>${
                   isWalk ? 'Di chuyển' : 'Giữ lực · Nhả đánh'
                 }</span></div>
                 <div class="hud-pc-hint-row"><kbd>F</kbd><span>${isWalk ? 'Ngắm cơ' : 'Đi bộ'}</span></div>
                 <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
                 ${!isPractice ? '<div class="hud-pc-hint-row"><kbd>Enter</kbd><span>Chat bàn</span></div>' : ''}
                 <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Menu</span></div>
               </aside>`
          : ''
      }

      <div class="hud-bottom">
        <div class="hud-dock-left hud-interactive">
          ${
            !this.ctrl.isDesktop && this.emoteMenuOpen && !state.gameOver
              ? `<div class="hud-emote-menu" role="menu" aria-label="Hành động biểu cảm">
                   ${loadEmoteLoadout()
                     .map((eid) => EMOTES.find((e) => e.id === eid))
                     .filter((em): em is (typeof EMOTES)[number] => Boolean(em))
                     .map(
                       (em) => `
                         <button
                           type="button"
                           class="hud-emote-item"
                           data-emote-id="${em.id}"
                           role="menuitem"
                         >
                           <i data-lucide="${EMOTE_ICONS[em.id]}" aria-hidden="true"></i>
                           <span>${em.label}</span>
                         </button>
                       `
                     )
                     .join('')}
                 </div>`
              : ''
          }
          <div class="hud-left-actions">
            ${
              !this.ctrl.isDesktop && !state.gameOver
                ? `<button
                     type="button"
                     id="hud-emote-btn"
                     class="hud-emote-btn ${this.emoteMenuOpen ? 'is-on' : ''}"
                     title="${this.emoteMenuOpen ? 'Đóng hành động' : 'Hành động biểu cảm'}"
                     aria-expanded="${this.emoteMenuOpen}"
                     aria-label="Biểu cảm nhân vật"
                   >
                     <i data-lucide="smile" aria-hidden="true"></i>
                   </button>`
                : ''
            }
            ${
              !this.ctrl.isDesktop && !isWalk && !state.gameOver
                ? `<button
                     type="button"
                     id="hud-walk-toggle-btn"
                     class="hud-emote-btn"
                     title="Rời vị trí để đi xung quanh bàn"
                     aria-label="Rời vị trí đi xung quanh"
                   >
                     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                       <circle cx="13" cy="4.5" r="1.8"></circle>
                       <path d="M10.5 21l2.2-6.2 2.8 2.2v4"></path>
                       <path d="M8.5 13.5l2.5-3.2 3.2.8 2.3 2.4"></path>
                       <path d="M11 10.3l-1.5 5.2-3 2"></path>
                     </svg>
                   </button>`
                : ''
            }
            ${
              canLocalAct && state.ballInHand && !isWalk && !state.gameOver
                ? `<button
                     type="button"
                     id="hud-lock-place-btn"
                     class="hud-topview-btn is-confirm"
                     title="Chốt vị trí đặt bi để quay lại điều khiển ngắm bình thường (C)"
                   >
                     <i data-lucide="check" aria-hidden="true"></i>
                     <span>Chốt bi<span class="hide-kbd"> (C)</span></span>
                   </button>
                   <button
                     type="button"
                     id="hud-topview-btn"
                     class="hud-topview-btn ${this.ctrl.placementTopView ? 'is-on' : ''}"
                     title="Góc nhìn từ trên cao (B)"
                     aria-pressed="${this.ctrl.placementTopView}"
                   >
                     <i data-lucide="scan" aria-hidden="true"></i>
                     <span>${this.ctrl.placementTopView ? 'Góc 3D' : 'Góc trên'}</span>
                   </button>`
                : ''
            }
          </div>
          ${
            !this.ctrl.isDesktop && isWalk
              ? `<div class="joystick-pad-spacer" aria-hidden="true"></div>`
              : ''
          }
        </div>

        <div class="hud-dock-right hud-interactive">
          ${
            isWalk
              ? canLocalAct && !state.gameOver
                ? `<button type="button" id="hud-enter-aim" class="hud-shoot-btn">
                     <i data-lucide="crosshair" aria-hidden="true"></i>
                     <span>Ngắm cơ<span class="hide-kbd"> (F)</span></span>
                   </button>`
                : ''
              : canLocalAct && !state.gameOver
              ? `<div class="hud-shot-dock" aria-label="Điều khiển cú đánh">
                   <div
                     class="cue-ball-face"
                     id="cue-ball-face"
                     title="Điểm chạm đầu cơ (nhấp đúp để về tâm)"
                     aria-label="Chọn điểm chạm đầu cơ trên bi cái"
                   >
                     <span class="cue-axis-h" aria-hidden="true"></span>
                     <span class="cue-axis-v" aria-hidden="true"></span>
                     <div class="cue-tip-dot" id="cue-tip-dot" style="left:${tipPctX}%;top:${tipPctY}%;"></div>

                   </div>

                   <button
                     type="button"
                     id="hud-charge-bar"
                     class="hud-charge-bar ${isCharging ? 'is-charging' : ''}"
                     aria-label="Nhấn giữ để nạp lực và thả tay để đánh"
                   >
                     <span id="hud-charge-fill" class="hud-charge-fill" style="width:${chargePct}%;"></span>
                     <span class="hud-charge-content">
                       <span id="hud-charge-label" class="hud-charge-label">${
                         isCharging ? 'Thả để đánh' : 'Giữ để nạp lực'
                       }</span>
                       <span id="hud-charge-pct" class="hud-charge-pct">${isCharging ? `${chargePct}%` : ''}</span>
                     </span>
                   </button>
                 </div>`
              : ''
          }
        </div>
      </div>

      ${
        this.settingsOpen && !state.gameOver
          ? `<div id="hud-settings-backdrop" class="hud-settings-backdrop hud-interactive" role="dialog" aria-modal="true" aria-label="Cài đặt trận đấu">
               <div class="hud-settings-dialog">
                 <div class="hud-settings-head">
                   <h2 class="hud-settings-title">Cài đặt</h2>
                   <button type="button" id="hud-settings-close" class="hud-settings-close" aria-label="Đóng cài đặt">
                     <i data-lucide="x" aria-hidden="true"></i>
                   </button>
                 </div>
                 <div class="hud-settings-list">
                   <div class="hud-settings-field">
                     <div class="hud-settings-field-head">
                       <button type="button" id="hud-bgm-mute-btn" class="hud-settings-vol-btn" title="Tắt / bật nhanh nhạc nền">
                         <span id="hud-bgm-ico" class="hud-settings-ico">
                           <i data-lucide="${this.bgmVolumePct <= 0 ? 'volume-x' : 'music'}" aria-hidden="true"></i>
                         </span>
                         <span>Nhạc nền</span>
                       </button>
                       <span id="hud-bgm-val" class="hud-settings-val">${this.bgmVolumePct}%</span>
                     </div>
                     <input
                       type="range"
                       id="hud-bgm-slider"
                       class="hud-range"
                       min="0"
                       max="100"
                       step="1"
                       value="${this.bgmVolumePct}"
                       aria-label="Âm lượng nhạc nền"
                     />
                   </div>

                   <div class="hud-settings-field">
                     <div class="hud-settings-field-head">
                       <button type="button" id="hud-sfx-mute-btn" class="hud-settings-vol-btn" title="Tắt / bật nhanh âm thanh">
                         <span id="hud-sfx-ico" class="hud-settings-ico">
                           <i data-lucide="${this.sfxVolumePct <= 0 ? 'volume-x' : 'volume-2'}" aria-hidden="true"></i>
                         </span>
                         <span>Âm thanh</span>
                       </button>
                       <span id="hud-sfx-val" class="hud-settings-val">${this.sfxVolumePct}%</span>
                     </div>
                     <input
                       type="range"
                       id="hud-sfx-slider"
                       class="hud-range"
                       min="0"
                       max="100"
                       step="1"
                       value="${this.sfxVolumePct}"
                       aria-label="Âm lượng hiệu ứng"
                     />
                   </div>

                   <div class="hud-settings-field">
                     <div class="hud-settings-field-head">
                       <span class="hud-settings-btn-left">
                         <i data-lucide="eye" aria-hidden="true"></i>
                         <span>Độ trong suốt HUD</span>
                       </span>
                       <span id="hud-opacity-val" class="hud-settings-val">${this.hudTransparencyPct}%</span>
                     </div>
                     <input
                       type="range"
                       id="hud-opacity-slider"
                       class="hud-range"
                       min="0"
                       max="85"
                       step="1"
                       value="${this.hudTransparencyPct}"
                       aria-label="Độ trong suốt HUD"
                     />
                   </div>

                   <div class="hud-settings-field hud-settings-lang-field">
                     <div class="hud-settings-field-head">
                       <span class="hud-settings-btn-left">
                         <i data-lucide="languages" aria-hidden="true"></i>
                         <span>Ngôn ngữ</span>
                       </span>
                       <div class="hud-lang-switch" role="group" aria-label="Chọn ngôn ngữ">
                         <button type="button" class="hud-lang-btn" data-hud-lang="vi" aria-pressed="${getLocale() === 'vi'}" aria-label="Tiếng Việt">VI</button>
                         <button type="button" class="hud-lang-btn" data-hud-lang="en" aria-pressed="${getLocale() === 'en'}" aria-label="English">EN</button>
                       </div>
                     </div>
                   </div>

                   ${
                     !isPractice
                       ? `<button type="button" id="hud-setting-chat" class="hud-settings-btn">
                            <span class="hud-settings-btn-left">
                              <i data-lucide="message-circle" aria-hidden="true"></i>
                              <span>Chat bàn</span>
                            </span>
                            <span class="hud-settings-state ${this.chatMuted ? 'is-off' : 'is-on'}">${
                              this.chatMuted ? 'Ẩn' : 'Hiện'
                            }</span>
                          </button>`
                       : ''
                   }

                   <button type="button" id="hud-setting-layout" class="hud-settings-btn">
                     <span class="hud-settings-btn-left">
                       <i data-lucide="sliders-horizontal" aria-hidden="true"></i>
                       <span>Chỉnh bố cục nút</span>
                     </span>
                   </button>

                   <button type="button" id="hud-setting-exit" class="hud-settings-btn is-danger">
                     <span class="hud-settings-btn-left">
                       <i data-lucide="log-out" aria-hidden="true"></i>
                       <span>${this.isSpectator ? 'Rời phòng xem' : 'Thoát trận'}</span>
                     </span>
                   </button>
                 </div>
               </div>
             </div>`
          : ''
      }

      ${
        this.voicePanelOpen && state.matchMode === 'online' && !state.gameOver
          ? this.renderVoicePopover(state)
          : ''
      }

      ${
        state.gameOver
          ? (() => {
              const rw = this.matchRewards;
              const isTeam2v2 = state.teamSize === 2 && state.players.length === 4;
              const winPl = state.winnerIndex !== null ? state.players[state.winnerIndex] : null;
              const winTeam = winPl ? (winPl.teamIndex ?? (winPl.index % 2)) : null;
              const localPl =
                !this.isSpectator && this.localPlayerIndex >= 0
                  ? state.players[this.localPlayerIndex] ?? null
                  : null;
              const localTeam = localPl ? (localPl.teamIndex ?? (localPl.index % 2)) : null;
              const localWon =
                rw?.won ??
                (state.winnerIndex !== null &&
                  (isTeam2v2
                    ? localTeam !== null && winTeam !== null && localTeam === winTeam
                    : state.winnerIndex === this.localPlayerIndex));
              const winnerHeading = isTeam2v2 && winTeam !== null
                ? t('Đội {0} thắng', winTeam === 0 ? 'A' : 'B')
                : winPl
                ? t('{0} thắng', this.escHtml(winPl.name))
                : t('Kết thúc ván');
              const outcomeTag = !this.isSpectator && !isPractice && state.winnerIndex !== null
                ? `<span class="gameover-outcome ${localWon ? 'is-win' : 'is-loss'}">${
                    state.isRanked
                      ? localWon ? 'CHIẾN THẮNG RANK' : 'THẤT BẠI RANK'
                      : localWon ? 'CHIẾN THẮNG' : 'THẤT BẠI'
                  }</span>`
                : '';

              const rankProg = rw ? getTierProgress(rw.newRankPoints) : null;
              const rpPillText = rw
                ? rw.rankDelta > 0
                  ? `+${rw.rankDelta} RP`
                  : rw.rankDelta < 0
                  ? `${rw.rankDelta} RP`
                  : '0 RP · Bảo vệ hạng'
                : '';
              const rewardHtml =
                rw && (rw.isRanked || rw.coinsDelta > 0 || rw.pairCapped)
                  ? `<div class="gameover-rewards ${rw.promoted ? 'is-promoted' : ''}" style="${
                      rankProg ? `--rank-accent:${rankProg.tier.color};--rank-glow:${rankProg.tier.glow};` : ''
                    }">
                     ${
                       rw.promoted
                         ? `<div class="rankup-banner">
                              ${renderRankBadgeSVG(rw.newTier, { size: 52 })}
                              <div>
                                <span class="rankup-kicker">THĂNG HẠNG MỚI!</span>
                                <strong>${t(rw.oldTier.name)} → ${t(rw.newTier.name)}</strong>
                              </div>
                            </div>`
                         : rw.isRanked
                         ? `<div class="rank-settle-row">
                              ${renderRankBadgeSVG(rw.newTier, { size: 46 })}
                              <div class="rank-settle-meta">
                                <div class="rank-settle-top">
                                  <strong>${t('Hạng {0}', t(rw.newTier.name))}</strong>
                                  <span>${rw.newRankPoints} RP</span>
                                </div>
                                ${
                                  rankProg
                                    ? `<div class="rank-settle-track"><i style="width:${rankProg.pct}%;background:${rw.newTier.color};"></i></div>
                                       <small>${rankProg.next ? t('Còn {0} RP lên {1}', rankProg.remaining, t(rankProg.next.name)) : t('Đỉnh Cao Thủ')}</small>`
                                    : ''
                                }
                              </div>
                            </div>`
                         : ''
                     }
                     <div class="reward-pills">
                       ${
                         rw.isRanked
                           ? `<span class="reward-pill ${rw.rankDelta > 0 ? 'is-plus' : rw.rankDelta < 0 ? 'is-minus' : 'is-neutral'}">${rpPillText}</span>`
                           : ''
                       }
                       ${
                         rw.coinsDelta > 0
                           ? `<span class="reward-pill is-coin">+${rw.coinsDelta} Xu</span>`
                           : rw.pairCapped && !rw.isRanked
                           ? `<span class="reward-pill is-neutral">Đạt giới hạn thưởng 10 ván/4 giờ cùng đối thủ</span>`
                           : ''
                       }
                     </div>
                   </div>`
                : '';

              const scoreRowsHtml = isPractice
                ? `<span class="gameover-score-item">${this.renderHudPlayerName(p1.name, undefined, p1.isAdmin, p1.isCoAdmin, p1.isVerified)} <strong>${p1.score}</strong></span>`
                : state.players
                    .map((pl, idx) => {
                      const canAdd =
                        Boolean(this.cb.onQuickAddFriend) &&
                        Boolean(this.localUserId) &&
                        Boolean(pl.userId) &&
                        pl.userId !== this.localUserId &&
                        idx !== this.localPlayerIndex;
                      const fState = pl.userId ? this.quickFriendStates.get(pl.userId) : undefined;
                      const addBtn = canAdd && pl.userId
                        ? fState === 'friends'
                          ? `<span class="gameover-friend-tag">Bạn bè</span>`
                          : fState === 'sent'
                          ? `<span class="gameover-friend-tag">Đã gửi</span>`
                          : `<button type="button" class="gameover-friend-btn" data-gameover-add-friend="${this.escHtml(pl.userId)}" title="Kết bạn với ${this.escHtml(pl.name)}">+ Kết bạn</button>`
                        : '';
                      return `${idx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}<span class="gameover-score-item">${this.renderHudPlayerName(pl.name, undefined, pl.isAdmin, pl.isCoAdmin, pl.isVerified)} <strong>${pl.score}</strong>${addBtn}</span>`;
                    })
                    .join('');

              const boxStyle = rankProg && state.isRanked
                ? `style="--rank-accent:${rankProg.tier.color};--rank-glow:${rankProg.tier.glow};"`
                : '';

              return `<div class="gameover-card" role="dialog" aria-modal="true" aria-label="Kết thúc ván đấu">
               <div class="gameover-box ${state.isRanked ? 'is-ranked' : ''} ${localWon ? 'is-win' : 'is-loss'}" ${boxStyle}>
                 ${outcomeTag}
                 <h2 class="gameover-title">${winnerHeading}</h2>
                 <p class="gameover-reason">${this.escHtml(state.winReason)}</p>
                 ${rewardHtml}
                 <div class="gameover-scores">
                   ${scoreRowsHtml}
                 </div>
                 <div class="gameover-actions">
                   ${
                     this.isSpectator
                       ? `<span class="gameover-spectator-wait">Đang chờ chủ bàn mở ván mới…</span>
                          <button type="button" id="hud-gameover-menu" class="btn-gitro-ghost">Rời phòng xem</button>`
                       : state.isRanked
                       ? `<button type="button" id="hud-gameover-menu" class="btn-gitro-gold">Về sảnh Rank</button>`
                       : `<button type="button" id="hud-rematch" class="btn-gitro-gold">Đánh ván mới</button>
                          <button type="button" id="hud-gameover-menu" class="btn-gitro-ghost">Thoát trận</button>`
                   }
                 </div>
               </div>
             </div>`;
            })()
          : ''
      }
    `;

    this.renderHUDIcons();
    this.bindDynamicEvents(state);
    // Reuse the same action nodes and listeners across HUD rebuilds.
    this.hudShellEl.querySelector(".hud-dock-right")?.prepend(this.sofaPromptEl, this.chalkPromptEl, this.chalkSpinEl);
    this.syncChatHost(!isPractice && !state.gameOver);
    applyHudLayoutToRoot(this.root, getHudProfile(this.ctrl.isDesktop));
    const joySpacer = this.hudShellEl.querySelector('.joystick-pad-spacer') as HTMLElement | null;
    if (joySpacer) {
      const s = getJoystickScale(getHudProfile(this.ctrl.isDesktop));
      const basePx = this.joystickEl.offsetWidth || 86;
      joySpacer.style.width = `${Math.round(basePx * s)}px`;
      joySpacer.style.height = `${Math.round(basePx * s)}px`;
    }
  }

  private bindDynamicEvents(state: MatchState) {
    this.hudShellEl.querySelectorAll('button').forEach((btn) => {
      if (btn.id === 'hud-charge-bar') return;
      btn.addEventListener('click', () => (btn as HTMLElement).blur());
    });

    this.hudShellEl.querySelectorAll<HTMLButtonElement>('[data-hud-lang]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const lang = btn.dataset.hudLang;
        if (lang === 'vi' || lang === 'en') setLocale(lang);
      });
    });

    this.bindInstantAction(this.hudShellEl.querySelector('#hud-enter-aim') as HTMLElement | null, () => this.cb.onToggleLookAround());
    this.bindInstantAction(this.hudShellEl.querySelector('#hud-walk-toggle-btn') as HTMLElement | null, () => this.cb.onToggleLookAround());
    this.bindInstantAction(this.hudShellEl.querySelector('#hud-lock-place-btn') as HTMLElement | null, () => this.cb.onConfirmBallPlacement?.());
    this.bindInstantAction(this.hudShellEl.querySelector('#hud-topview-btn') as HTMLElement | null, () => this.ctrl.togglePlacementTopView());
    this.hudShellEl.querySelector('#hud-rematch')?.addEventListener('click', () => this.cb.onRematch());
    this.hudShellEl.querySelector('#hud-gameover-menu')?.addEventListener('click', () => this.cb.onOpenMenu());
    this.hudShellEl.querySelectorAll<HTMLButtonElement>('button[data-gameover-add-friend]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const uid = btn.dataset.gameoverAddFriend || '';
        if (!uid || !this.cb.onQuickAddFriend) return;
        btn.disabled = true;
        btn.textContent = '…';
        void this.cb.onQuickAddFriend(uid).then((res) => {
          if (res.ok) {
            const nextState = res.relation === 'friends' ? 'friends' : 'sent';
            this.quickFriendStates.set(uid, nextState);
            this.showNoticeToast(
              nextState === 'friends' ? 'Đã kết bạn' : 'Đã gửi lời mời kết bạn'
            );
            this.render(state, this.lastCanLocalAct, this.lastBalls);
          } else {
            btn.disabled = false;
            btn.textContent = '+ Kết bạn';
            if (res.error) this.showNoticeToast(res.error);
          }
        });
      });
    });
    this.hudShellEl.querySelector('#hud-net-leave-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.netModal = null;
      this.cb.onOpenMenu();
    });

    // Top-right Voice Mic toggle (seated players only in online matches)
    this.hudShellEl.querySelector('#hud-voice-mic')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onUnlockVoiceAudio?.();
      this.cb.onToggleMic?.();
    });

    // Top-right Voice Mixer toggle (volume & unilateral mute per player)
    const toggleVoicePanel = (e: Event) => {
      e.stopPropagation();
      this.cb.onUnlockVoiceAudio?.();
      this.voicePanelOpen = !this.voicePanelOpen;
      if (this.voicePanelOpen) {
        this.settingsOpen = false;
        this.chatOpen = false;
        this.emoteMenuOpen = false;
      }
      this.ctrl.syncPointerLockState();
      if (!this.voicePanelOpen && !this.ctrl.cursorUnlocked) {
        this.ctrl.requestCameraPointerLock();
      }
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    };
    this.hudShellEl.querySelector('#hud-voice-mixer-btn')?.addEventListener('click', toggleVoicePanel);

    // Quick-open Voice Mixer by clicking the top scorebar in online matches
    if (state.matchMode === 'online' && !state.gameOver) {
      this.hudShellEl.querySelectorAll<HTMLButtonElement>('[data-kick-afk-seat]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const seatIdx = Number(btn.dataset.kickAfkSeat);
          if (Number.isInteger(seatIdx) && seatIdx >= 0) {
            this.cb.onKickAfkPlayer?.(seatIdx);
          }
        });
      });
      this.hudShellEl.querySelector('.hud-scorebar')?.addEventListener('click', (e) => {
        if ((e.target as HTMLElement | null)?.closest('[data-kick-afk-seat]')) return;
        if (this.voicePanelOpen) return;
        toggleVoicePanel(e);
      });
    }

    this.hudShellEl.querySelector('#hud-voice-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.voicePanelOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
      if (!this.ctrl.cursorUnlocked) {
        this.ctrl.requestCameraPointerLock();
      }
    });

    this.hudShellEl.querySelector('#hud-voice-backdrop')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.id === 'hud-voice-backdrop') {
        this.voicePanelOpen = false;
        this.render(state, this.lastCanLocalAct, this.lastBalls);
        if (!this.ctrl.cursorUnlocked) {
          this.ctrl.requestCameraPointerLock();
        }
      }
    });

    this.hudShellEl.querySelectorAll<HTMLButtonElement>('[data-hud-voice-mute]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const seatIdx = Number(btn.dataset.hudVoiceMute);
        if (Number.isInteger(seatIdx) && seatIdx >= 0) {
          this.cb.onToggleVoicePeerMuted?.(seatIdx);
        }
      });
    });

    this.hudShellEl.querySelectorAll<HTMLInputElement>('input[data-hud-voice-vol]').forEach((slider) => {
      this.syncRangeVisual(slider);
      slider.addEventListener('pointerdown', (e) => e.stopPropagation());
      const applyVoiceVol = () => {
        const seatIdx = Number(slider.dataset.hudVoiceVol);
        const pct = Math.max(0, Math.min(100, Math.round(Number(slider.value))));
        this.syncRangeVisual(slider);
        if (Number.isInteger(seatIdx) && seatIdx >= 0) {
          this.cb.onSetVoicePeerVolume?.(seatIdx, pct / 100);
          const valEl = this.hudShellEl.querySelector<HTMLElement>(`[data-hud-voice-vol-val="${seatIdx}"]`);
          if (valEl) valEl.textContent = `${pct}%`;
        }
      };
      slider.addEventListener('input', applyVoiceVol);
      slider.addEventListener('change', applyVoiceVol);
    });

    // Top-right Chat Drawer toggle
    this.hudShellEl.querySelector('#hud-chat-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.chatOpen) {
        this.closeChat(true);
      } else {
        this.openChat();
      }
    });

    // Top-right 3-bar Settings Menu toggle
    this.root.querySelector('#hud-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = !this.settingsOpen;
      if (this.settingsOpen) {
        this.chatOpen = false;
        this.emoteMenuOpen = false;
      }
      this.ctrl.syncPointerLockState();
      if (!this.settingsOpen && !this.ctrl.cursorUnlocked) {
        this.ctrl.requestCameraPointerLock();
      }
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    });

    this.root.querySelector('#hud-settings-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
      if (!this.ctrl.cursorUnlocked) {
        this.ctrl.requestCameraPointerLock();
      }
    });

    this.root.querySelector('#hud-settings-backdrop')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.id === 'hud-settings-backdrop') {
        this.settingsOpen = false;
        this.render(state, this.lastCanLocalAct, this.lastBalls);
        if (!this.ctrl.cursorUnlocked) {
          this.ctrl.requestCameraPointerLock();
        }
      }
    });

    const syncAudioIcon = (hostId: string, iconName: string) => {
      const host = this.root.querySelector(hostId) as HTMLElement | null;
      if (!host || host.dataset.iconName === iconName) return;
      host.dataset.iconName = iconName;
      host.innerHTML = `<i data-lucide="${iconName}" aria-hidden="true"></i>`;
      this.renderHUDIcons();
    };

    const bgmSlider = this.root.querySelector('#hud-bgm-slider') as HTMLInputElement | null;
    const bgmVal = this.root.querySelector('#hud-bgm-val') as HTMLElement | null;
    this.syncRangeVisual(bgmSlider);
    this.bindSettingRange(bgmSlider);
    const applyBgmSlider = () => {
      if (!bgmSlider) return;
      const pct = Math.max(0, Math.min(100, Math.round(Number(bgmSlider.value))));
      this.bgmVolumePct = pct;
      this.syncRangeVisual(bgmSlider);
      if (bgmVal) bgmVal.textContent = `${pct}%`;
      syncAudioIcon('#hud-bgm-ico', pct <= 0 ? 'volume-x' : 'music');
      this.cb.onSetBgmVolume?.(pct / 100);
    };
    bgmSlider?.addEventListener('input', applyBgmSlider);
    bgmSlider?.addEventListener('change', applyBgmSlider);
    this.root.querySelector('#hud-bgm-mute-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.cb.onToggleBgmMute) return;
      const nextPct = Math.round(this.cb.onToggleBgmMute() * 100);
      this.bgmVolumePct = nextPct;
      if (bgmSlider) {
        bgmSlider.value = String(nextPct);
        this.syncRangeVisual(bgmSlider);
      }
      if (bgmVal) bgmVal.textContent = `${nextPct}%`;
      syncAudioIcon('#hud-bgm-ico', nextPct <= 0 ? 'volume-x' : 'music');
    });

    const sfxSlider = this.root.querySelector('#hud-sfx-slider') as HTMLInputElement | null;
    const sfxVal = this.root.querySelector('#hud-sfx-val') as HTMLElement | null;
    this.syncRangeVisual(sfxSlider);
    this.bindSettingRange(sfxSlider);
    const applySfxSlider = () => {
      if (!sfxSlider) return;
      const pct = Math.max(0, Math.min(100, Math.round(Number(sfxSlider.value))));
      this.sfxVolumePct = pct;
      this.isMuted = pct <= 0;
      this.syncRangeVisual(sfxSlider);
      if (sfxVal) sfxVal.textContent = `${pct}%`;
      syncAudioIcon('#hud-sfx-ico', pct <= 0 ? 'volume-x' : 'volume-2');
      if (this.cb.onSetSfxVolume) {
        this.cb.onSetSfxVolume(pct / 100);
      } else if (this.cb.onSetVolume) {
        this.cb.onSetVolume(pct / 100);
      } else {
        this.cb.onToggleMuted();
      }
    };
    sfxSlider?.addEventListener('input', applySfxSlider);
    sfxSlider?.addEventListener('change', () => {
      applySfxSlider();
      if (this.sfxVolumePct > 0) this.cb.onUiClick?.('tap');
    });
    this.root.querySelector('#hud-sfx-mute-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.cb.onToggleSfxMute) return;
      const nextPct = Math.round(this.cb.onToggleSfxMute() * 100);
      this.sfxVolumePct = nextPct;
      this.isMuted = nextPct <= 0;
      if (sfxSlider) {
        sfxSlider.value = String(nextPct);
        this.syncRangeVisual(sfxSlider);
      }
      if (sfxVal) sfxVal.textContent = `${nextPct}%`;
      syncAudioIcon('#hud-sfx-ico', nextPct <= 0 ? 'volume-x' : 'volume-2');
      if (nextPct > 0) this.cb.onUiClick?.('tap');
    });

    const opacitySlider = this.root.querySelector('#hud-opacity-slider') as HTMLInputElement | null;
    const opacityVal = this.root.querySelector('#hud-opacity-val') as HTMLElement | null;
    this.syncRangeVisual(opacitySlider);
    this.bindSettingRange(opacitySlider);
    opacitySlider?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(85, Math.round(Number(opacitySlider.value))));
      this.hudTransparencyPct = pct;
      this.syncRangeVisual(opacitySlider);
      this.applyHudOpacityVar();
      if (opacityVal) opacityVal.textContent = `${pct}%`;
      try {
        localStorage.setItem('bida3d_hud_transparency_pct', String(pct));
      } catch {
        // ignore
      }
    });

    this.root.querySelector('#hud-setting-chat')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.chatMuted = !this.chatMuted;
      if (this.chatMuted) {
        this.chatFeedVisible = false;
        this.chatFadingOut = false;
        this.clearChatFadeTimers();
      }
      try {
        localStorage.setItem('bida3d_match_chat_muted', this.chatMuted ? '1' : '0');
      } catch {
        // ignore
      }
      this.patchChatFeedDOM();
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    });

    this.root.querySelector('#hud-setting-layout')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
      const profile = getHudProfile(this.ctrl.isDesktop);
      openHudLayoutEditor({
        profile,
        onSave: () => {
          applyHudLayoutToRoot(this.root, profile);
          if (this.lastState) {
            this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
          }
          this.showNoticeToast('Đã lưu bố cục điều khiển', 1800);
        },
        onClose: () => {
          this.ctrl.syncPointerLockState();
          if (!this.ctrl.cursorUnlocked) {
            this.ctrl.requestCameraPointerLock();
          }
        },
      });
      this.ctrl.syncPointerLockState();
    });

    this.root.querySelector('#hud-setting-exit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = false;
      this.cb.onOpenMenu();
    });

    // Vertical Click-Toggle Emote Action Menu (instant pointerdown so 1s clock renders never eat taps)
    this.bindInstantAction(this.root.querySelector('#hud-emote-btn') as HTMLElement | null, () => {
      this.emoteMenuOpen = !this.emoteMenuOpen;
      if (this.emoteMenuOpen) this.settingsOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    });

    this.root.querySelectorAll<HTMLElement>('[data-emote-id]').forEach((btn) => {
      this.bindInstantAction(btn, () => {
        const eid = btn.getAttribute('data-emote-id') as EmoteId | null;
        this.emoteMenuOpen = false;
        this.render(state, this.lastCanLocalAct, this.lastBalls);
        if (eid) this.cb.onEmote(eid);
      });
    });

    // Hold-to-Charge & Release-to-Shoot Power Bar
    const chargeBar = this.root.querySelector('#hud-charge-bar') as HTMLButtonElement | null;
    chargeBar?.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.chargePointerId = e.pointerId;
      try {
        chargeBar.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      this.ctrl.startPowerCharge();
    });

    // Cue Ball Contact Selector (drag to set spin; double-click to recenter)
    const face = this.root.querySelector('#cue-ball-face') as HTMLElement | null;
    face?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.tipDragging = true;
      this.tipPointerId = e.pointerId;
      this.applyTipFromPointer(face, e.clientX, e.clientY);
    });
    face?.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.ctrl.tipOffsetX = 0;
      this.ctrl.tipOffsetY = 0;
      this.updateTipDotDOM();
    });
  }

  private resetJoystick() {
    const pid = this.joyPointerId;
    this.joyDragging = false;
    this.joyPointerId = null;
    this.ctrl.joyX = 0;
    this.ctrl.joyY = 0;
    this.joystickKnobEl.style.transform = 'translate(-50%, -50%)';
    if (pid !== null) {
      try {
        if (this.joystickEl.hasPointerCapture?.(pid)) {
          this.joystickEl.releasePointerCapture(pid);
        }
      } catch {
        // ignore
      }
    }
  }

  private onJoystickPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (this.joyDragging && this.joyPointerId !== null && this.joyPointerId !== e.pointerId) {
      return;
    }
    this.joyDragging = true;
    this.joyPointerId = e.pointerId;
    try {
      this.joystickEl.setPointerCapture?.(e.pointerId);
    } catch {
      // fallback to global pointer listeners
    }
    this.applyJoyFromPointer(this.joystickEl, e.clientX, e.clientY);
  };

  private onJoystickPointerMove = (e: PointerEvent) => {
    if (!this.joyDragging || e.pointerId !== this.joyPointerId) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      this.resetJoystick();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.applyJoyFromPointer(this.joystickEl, e.clientX, e.clientY);
  };

  private onJoystickPointerEnd = (e: PointerEvent) => {
    if (this.joyDragging && (this.joyPointerId === null || e.pointerId === this.joyPointerId)) {
      e.stopPropagation();
      this.resetJoystick();
    }
  };

  private onJoystickLostCapture = (e: PointerEvent) => {
    if (this.joyDragging && (this.joyPointerId === null || e.pointerId === this.joyPointerId)) {
      this.resetJoystick();
    }
  };

  private onGlobalTouchEnd = (e: TouchEvent) => {
    if (this.joyDragging && e.touches.length === 0) {
      this.resetJoystick();
    }
  };

  private onWindowBlur = () => {
    this.resetJoystick();
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.resetJoystick();
    }
  };

  private onGlobalPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (this.chatOpen) {
      if (!target?.closest('.hud-chat-drawer') && !target?.closest('#hud-chat-btn')) {
        this.closeChat(false);
      }
    }
    if (!this.emoteMenuOpen) return;
    if (target?.closest('.hud-emote-menu') || target?.closest('#hud-emote-btn')) {
      return;
    }
    this.emoteMenuOpen = false;
    if (this.lastState) {
      this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
    }
  };

  private onGlobalPointerMove = (e: PointerEvent) => {
    if (this.tipDragging && e.pointerId === this.tipPointerId) {
      const face = this.root.querySelector('#cue-ball-face') as HTMLElement | null;
      if (face) this.applyTipFromPointer(face, e.clientX, e.clientY);
    }

    if (this.joyDragging && e.pointerId === this.joyPointerId) {
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        this.resetJoystick();
      } else {
        this.applyJoyFromPointer(this.joystickEl, e.clientX, e.clientY);
      }
    }
  };

  private onGlobalPointerUp = (e: PointerEvent) => {
    if (this.ctrl.isChargingPower && (this.chargePointerId === null || e.pointerId === this.chargePointerId)) {
      this.chargePointerId = null;
      const firedPower = this.ctrl.releasePowerCharge();
      if (firedPower !== null) {
        this.cb.onShoot(firedPower);
      }
    }

    if (this.tipDragging && e.pointerId === this.tipPointerId) {
      this.tipDragging = false;
      this.tipPointerId = null;
    }

    if (this.joyDragging && (this.joyPointerId === null || e.pointerId === this.joyPointerId)) {
      this.resetJoystick();
    }
  };

  private onGlobalPointerCancel = (e: PointerEvent) => {
    if (this.ctrl.isChargingPower && (this.chargePointerId === null || e.pointerId === this.chargePointerId)) {
      this.chargePointerId = null;
      this.ctrl.cancelPowerCharge();
    }
    if (this.tipDragging && e.pointerId === this.tipPointerId) {
      this.tipDragging = false;
      this.tipPointerId = null;
    }
    if (this.joyDragging && (this.joyPointerId === null || e.pointerId === this.joyPointerId)) {
      this.resetJoystick();
    }
  };

  private applyTipFromPointer(face: HTMLElement, clientX: number, clientY: number) {
    const rect = face.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = -((clientY - rect.top) / rect.height - 0.5) * 2;
    const mag = Math.hypot(nx, ny);
    const maxR = 0.84;
    const scale = mag > maxR ? maxR / mag : 1;
    this.ctrl.tipOffsetX = nx * scale;
    this.ctrl.tipOffsetY = ny * scale;
    this.updateTipDotDOM();
  }

  private updateTipDotDOM() {
    const dot = this.root.querySelector('#cue-tip-dot') as HTMLElement | null;
    if (!dot) return;
    dot.style.left = `${50 + (this.ctrl.tipOffsetX / 0.85) * 38}%`;
    dot.style.top = `${50 - (this.ctrl.tipOffsetY / 0.85) * 38}%`;
  }

  private applyJoyFromPointer(joy: HTMLElement, clientX: number, clientY: number) {
    const rect = joy.getBoundingClientRect();
    const r = rect.width * 0.5;
    if (!Number.isFinite(r) || r <= 1) {
      this.resetJoystick();
      return;
    }
    let dx = (clientX - (rect.left + r)) / (r * 0.72);
    let dy = (clientY - (rect.top + r)) / (r * 0.72);
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    this.ctrl.joyX = dx;
    this.ctrl.joyY = dy;
    const localR = (joy.offsetWidth || rect.width) * 0.5;
    const travel = Math.min(30, localR * 0.62);
    this.joystickKnobEl.style.transform = `translate(calc(-50% + ${dx * travel}px), calc(-50% + ${dy * travel}px))`;
  }
}
