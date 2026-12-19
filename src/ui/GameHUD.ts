import {
  ArrowUp,
  Crosshair,
  Crown,
  Eye,
  Flame,
  Hand,
  Laugh,
  LogOut,
  Meh,
  Menu,
  Smile,
  Trophy,
  Volume2,
  VolumeX,
  X,
  createIcons,
} from 'lucide';
import type { PlayerController } from '../controls/PlayerController';
import { getActiveCueBallId } from '../rules/GameRules';
import { EMOTES, isAdminAccount, type BallState, type EmoteId, type MatchState, type PlayerProfile } from '../types/game';

const EMOTE_ICONS: Record<EmoteId, string> = {
  laugh: 'laugh',
  clap: 'hand',
  jump: 'arrow-up',
  wave: 'smile',
  flex: 'flame',
  shrug: 'meh',
};

const POOL_BALL_COLORS: Record<number, string> = {
  1: '#eab308',
  2: '#2563eb',
  3: '#dc2626',
  4: '#7c3aed',
  5: '#ea580c',
  6: '#16a34a',
  7: '#7f1d1d',
  8: '#18181b',
  9: '#eab308',
  10: '#2563eb',
  11: '#dc2626',
  12: '#7c3aed',
  13: '#ea580c',
  14: '#16a34a',
  15: '#7f1d1d',
};

const SHOT_CLOCK_MAX_SEC = 45;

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
  onUndo: () => void;
  onResetRack: () => void;
  onOpenMenu: () => void;
  onRefreshApp: () => void;
  onEmote: (emoteId: EmoteId) => void;
  onQuickChat: (text: string) => void;
  onExtendShotClock: () => void;
  onToggleReplay: () => void;
  onSetReplaySpeed: (speed: 0.5 | 1) => void;
  onConfirmBallPlacement: () => void;
  onRematch: () => void;
}

export class GameHUD {
  private root: HTMLElement;
  private ctrl: PlayerController;
  private cb: GameHUDCallbacks;
  private isMuted = false;
  private volumePct = 100;
  private hudTransparencyPct = 0;
  private netWarning = '';
  private emoteNotice = '';
  private emoteNoticeTimer: number | null = null;
  private lastBalls: BallState[] = [];
  private lastCanLocalAct = false;
  private lastState: MatchState | null = null;
  private emoteMenuOpen = false;
  private settingsOpen = false;
  private isSpectator = false;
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

  constructor(root: HTMLElement, ctrl: PlayerController, cb: GameHUDCallbacks) {
    this.root = root;
    this.ctrl = ctrl;
    this.cb = cb;
    try {
      const savedVol = localStorage.getItem('bida3d_volume_pct');
      if (savedVol !== null && Number.isFinite(Number(savedVol))) {
        this.volumePct = Math.max(0, Math.min(100, Math.round(Number(savedVol))));
        this.isMuted = this.volumePct <= 0;
      }
      const savedTrans = localStorage.getItem('bida3d_hud_transparency_pct');
      if (savedTrans !== null && Number.isFinite(Number(savedTrans))) {
        this.hudTransparencyPct = Math.max(0, Math.min(85, Math.round(Number(savedTrans))));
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
    window.addEventListener('pointerdown', this.onGlobalPointerDown);
    window.addEventListener('pointermove', this.onGlobalPointerMove);
    window.addEventListener('pointerup', this.onGlobalPointerUp);
    window.addEventListener('pointercancel', this.onGlobalPointerCancel);
  }

  dispose() {
    if (this.ctrl.onChargeVisualUpdate) {
      this.ctrl.onChargeVisualUpdate = null;
    }
    this.perfBarEl?.remove();
    this.perfBarEl = null;
    this.netModalEl?.remove();
    this.netModalEl = null;
    window.removeEventListener('pointerdown', this.onGlobalPointerDown);
    window.removeEventListener('pointermove', this.onGlobalPointerMove);
    window.removeEventListener('pointerup', this.onGlobalPointerUp);
    window.removeEventListener('pointercancel', this.onGlobalPointerCancel);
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
      this.volumePct = 0;
    } else if (this.volumePct <= 0) {
      this.volumePct = 80;
    }
  }

  setVolume(vol01: number) {
    this.volumePct = Math.max(0, Math.min(100, Math.round(vol01 * 100)));
    this.isMuted = this.volumePct <= 0;
  }

  private applyHudOpacityVar() {
    const opacity = Math.max(0.15, Math.min(1, 1 - this.hudTransparencyPct / 100));
    this.root.style.setProperty('--hud-opacity', opacity.toFixed(2));
  }

  private syncRangeVisual(el: HTMLInputElement | null) {
    if (!el) return;
    el.style.setProperty('--attr-min', el.min || '0');
    el.style.setProperty('--attr-max', el.max || '100');
    el.style.setProperty('--control-value', el.value);
  }

  setShowGuides(_show: boolean) {
    // Visual guide toggle button removed per minimalist HUD specification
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

  setSpectatorMode(active: boolean, count = 0) {
    this.isSpectator = active;
    this.spectatorCount = Math.max(0, Math.trunc(count));
  }

  isSettingsOpen(): boolean {
    return this.settingsOpen;
  }

  openSettings() {
    if (!this.lastState || this.lastState.gameOver) return;
    if (this.settingsOpen) return;
    this.settingsOpen = true;
    this.emoteMenuOpen = false;
    this.ctrl.syncPointerLockState();
    this.render(this.lastState, this.lastCanLocalAct, this.lastBalls);
  }

  toggleSettings() {
    if (!this.lastState || this.lastState.gameOver) return;
    this.settingsOpen = !this.settingsOpen;
    if (this.settingsOpen) this.emoteMenuOpen = false;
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
    if (hintEl) hintEl.textContent = charging ? 'THẢ TAY ĐỂ ĐÁNH' : 'NHẤN GIỮ NẠP LỰC';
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

  private renderHudPlayerName(name: string): string {
    const safe = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const crown = isAdminAccount(name)
      ? '<span class="hud-admin-crown" title="Admin"><i data-lucide="crown" aria-hidden="true"></i></span>'
      : '';
    return `<span class="hud-name">${crown}<span>${safe}</span></span>`;
  }

  private renderPlayerScoreCard(state: MatchState, player: PlayerProfile, balls: BallState[]): string {
    const isActive = state.activePlayerIndex === player.index;
    const isPractice = state.matchMode === 'practice';
    const mode = state.gameMode;
    const nameHtml = this.renderHudPlayerName(player.name);

    // 1. Carom 3-Cushion & Libre: show current score + player's cue ball color
    if (mode === 'carom3c' || mode === 'libre') {
      const cueMeta = this.getCaromCueBallClass(state, player.index);
      return `
        <div class="hud-player-card ${isActive ? 'is-active' : ''}">
          <div class="hud-player-top">
            <span class="hud-ball-dot ${cueMeta.cls}" title="${cueMeta.label}" aria-label="${cueMeta.label}"></span>
            ${nameHtml}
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
        <div class="hud-player-card is-pool ${isActive ? 'is-active' : ''}">
          <div class="hud-player-head">
            ${nameHtml}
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
      <div class="hud-player-card is-pool ${isActive ? 'is-active' : ''}">
        <div class="hud-player-head">
          ${nameHtml}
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
    if (state.gameOver) {
      this.emoteMenuOpen = false;
      this.settingsOpen = false;
    }

    const p1 = state.players[0];
    const isPractice = state.matchMode === 'practice';
    const isWalk = this.ctrl.cameraMode === 'walk';
    if (!isWalk) {
      this.joyDragging = false;
      this.joyPointerId = null;
    }

    const visiblePlayers = isPractice ? [p1] : state.players;
    const tipPctX = 50 + (this.ctrl.tipOffsetX / 0.85) * 38;
    const tipPctY = 50 - (this.ctrl.tipOffsetY / 0.85) * 38;
    const isCharging = this.ctrl.isChargingPower;
    const chargePct = isCharging ? Math.round(this.ctrl.selectedPower * 100) : 0;

    const clockSec = this.telemetry.shotClockSec;
    const clockPct =
      clockSec !== null ? Math.max(0, Math.min(100, (clockSec / SHOT_CLOCK_MAX_SEC) * 100)) : 100;

    this.root.innerHTML = `
      <header class="hud-top">
        <div class="hud-top-spacer" aria-hidden="true"></div>

        <div class="hud-center-stack">
          <section class="hud-scorebar hud-interactive ${isPractice ? 'is-practice' : ''}" aria-label="Bảng điểm người chơi">
            ${visiblePlayers
              .map(
                (pl, idx) =>
                  `${idx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}${this.renderPlayerScoreCard(
                    state,
                    pl,
                    balls
                  )}`
              )
              .join('')}
          </section>

          ${
            !isPractice && !state.gameOver
              ? `<div id="hud-shot-clock" class="hud-turn-timer ${
                   clockSec !== null && clockSec <= 10 ? 'is-urgent' : ''
                 }" ${clockSec === null ? 'hidden' : ''} role="timer" aria-label="Thời gian lượt đánh">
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
        </div>

        <div class="hud-tools hud-interactive" role="toolbar" aria-label="Cài đặt">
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
        this.ctrl.isDesktop && !state.gameOver
          ? this.isSpectator
            ? `<aside class="hud-pc-hints" aria-label="Phím tắt khán giả">
                 <div class="hud-pc-hint-row"><kbd>C</kbd><span>${
                   this.ctrl.cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'
                 }</span></div>
                 <div class="hud-pc-hint-row"><kbd>WASD</kbd><span>Đi lại trong phòng</span></div>
                 <div class="hud-pc-hint-row"><kbd>V</kbd><span>Đổi góc nhìn 1 / 3</span></div>
                 <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
                 <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Menu</span></div>
               </aside>`
            : `<aside class="hud-pc-hints" aria-label="Phím tắt máy tính">
                 <div class="hud-pc-hint-row"><kbd>C</kbd><span>${
                   this.ctrl.cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'
                 }</span></div>
                 <div class="hud-pc-hint-row"><kbd>${isWalk ? 'WASD' : 'Space'}</kbd><span>${
                   isWalk ? 'Di chuyển' : 'Giữ lực · Nhả đánh'
                 }</span></div>
                 <div class="hud-pc-hint-row"><kbd>F</kbd><span>${isWalk ? 'Ngắm cơ' : 'Đi bộ'}</span></div>
                 <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
                 <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Menu</span></div>
               </aside>`
          : ''
      }

      <div class="hud-bottom">
        <div class="hud-dock-left hud-interactive">
          ${
            !this.ctrl.isDesktop && this.emoteMenuOpen && !state.gameOver
              ? `<div class="hud-emote-menu" role="menu" aria-label="Hành động biểu cảm">
                   ${EMOTES.map(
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
                   ).join('')}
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
              !this.ctrl.isDesktop && isWalk
                ? `
                  <div class="joystick-pad" id="walk-joystick" aria-label="Cần điều khiển đi lại">
                    <div class="joystick-knob" id="walk-joystick-knob"></div>
                  </div>
                `
                : ''
            }
          </div>
        </div>

        <div class="hud-dock-right hud-interactive">
          ${
            isWalk
              ? canLocalAct && !state.gameOver
                ? `<button type="button" id="hud-enter-aim" class="hud-shoot-btn">
                     <i data-lucide="crosshair" aria-hidden="true"></i>
                     <span>NGẮM<span class="hide-kbd"> (F)</span></span>
                   </button>`
                : ''
              : canLocalAct && !state.gameOver
              ? state.ballInHand
                ? `<button type="button" id="hud-confirm-place" class="hud-shoot-btn">
                     <span>ĐẶT BI</span>
                   </button>`
                : `<div class="hud-shot-dock" aria-label="Điều khiển cú đánh">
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
                           isCharging ? 'THẢ TAY ĐỂ ĐÁNH' : 'NHẤN GIỮ NẠP LỰC'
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
                       <span class="hud-settings-btn-left">
                         <i data-lucide="${this.volumePct <= 0 ? 'volume-x' : 'volume-2'}" aria-hidden="true"></i>
                         <span>Âm lượng</span>
                       </span>
                       <span id="hud-vol-val" class="hud-settings-val">${this.volumePct}%</span>
                     </div>
                     <input
                       type="range"
                       id="hud-vol-slider"
                       class="hud-range"
                       min="0"
                       max="100"
                       step="1"
                       value="${this.volumePct}"
                       aria-label="Âm lượng"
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
        state.gameOver
          ? `<div class="gameover-card" role="dialog" aria-modal="true" aria-label="Kết thúc ván đấu">
               <div class="gameover-box">
                 <div class="gameover-trophy" aria-hidden="true">
                   <i data-lucide="trophy"></i>
                 </div>
                 <h2 class="gameover-title">
                   ${state.winnerIndex !== null ? `${state.players[state.winnerIndex].name} thắng` : 'Kết thúc'}
                 </h2>
                 <p class="gameover-reason">${state.winReason}</p>
                 <div class="gameover-scores">
                   ${
                     isPractice
                       ? `<span>${p1.name} <strong>${p1.score}</strong></span>`
                       : state.players
                           .map(
                             (pl, idx) =>
                               `${idx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}<span>${pl.name} <strong>${pl.score}</strong></span>`
                           )
                           .join('')
                   }
                 </div>
                 <div class="gameover-actions">
                   ${
                     this.isSpectator
                       ? `<span class="gameover-spectator-wait">Đang chờ chủ bàn mở ván mới…</span>
                          <button type="button" id="hud-gameover-menu" class="hud-chip">Rời phòng xem</button>`
                       : `<button type="button" id="hud-rematch" class="hud-shoot-btn">Đánh ván mới</button>
                          <button type="button" id="hud-gameover-menu" class="hud-chip">Thoát trận</button>`
                   }
                 </div>
               </div>
             </div>`
          : ''
      }
    `;

    createIcons({
      icons: {
        ArrowUp,
        Crosshair,
        Crown,
        Eye,
        Flame,
        Hand,
        Laugh,
        LogOut,
        Meh,
        Menu,
        Smile,
        Trophy,
        Volume2,
        VolumeX,
        X,
      },
    });

    this.bindDynamicEvents(state);
  }

  private bindDynamicEvents(state: MatchState) {
    this.root.querySelectorAll('button').forEach((btn) => {
      if (btn.id === 'hud-charge-bar') return;
      btn.addEventListener('click', () => (btn as HTMLElement).blur());
    });

    this.root.querySelector('#hud-enter-aim')?.addEventListener('click', () => this.cb.onToggleLookAround());
    this.root.querySelector('#hud-confirm-place')?.addEventListener('click', () => this.cb.onConfirmBallPlacement());
    this.root.querySelector('#hud-rematch')?.addEventListener('click', () => this.cb.onRematch());
    this.root.querySelector('#hud-gameover-menu')?.addEventListener('click', () => this.cb.onOpenMenu());
    this.root.querySelector('#hud-net-leave-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.netModal = null;
      this.cb.onOpenMenu();
    });

    // Top-right 3-bar Settings Menu toggle
    this.root.querySelector('#hud-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = !this.settingsOpen;
      if (this.settingsOpen) this.emoteMenuOpen = false;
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

    const volSlider = this.root.querySelector('#hud-vol-slider') as HTMLInputElement | null;
    const volVal = this.root.querySelector('#hud-vol-val') as HTMLElement | null;
    this.syncRangeVisual(volSlider);
    volSlider?.addEventListener('pointerdown', (e) => e.stopPropagation());
    volSlider?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(volSlider.value))));
      this.volumePct = pct;
      this.isMuted = pct <= 0;
      this.syncRangeVisual(volSlider);
      if (volVal) volVal.textContent = `${pct}%`;
      if (this.cb.onSetVolume) {
        this.cb.onSetVolume(pct / 100);
      } else {
        this.cb.onToggleMuted();
      }
    });

    const opacitySlider = this.root.querySelector('#hud-opacity-slider') as HTMLInputElement | null;
    const opacityVal = this.root.querySelector('#hud-opacity-val') as HTMLElement | null;
    this.syncRangeVisual(opacitySlider);
    opacitySlider?.addEventListener('pointerdown', (e) => e.stopPropagation());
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

    this.root.querySelector('#hud-setting-exit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsOpen = false;
      this.cb.onOpenMenu();
    });

    // Vertical Click-Toggle Emote Action Menu
    this.root.querySelector('#hud-emote-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.emoteMenuOpen = !this.emoteMenuOpen;
      if (this.emoteMenuOpen) this.settingsOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    });

    this.root.querySelectorAll('[data-emote-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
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

    // Virtual Walk Joystick
    const joy = this.root.querySelector('#walk-joystick') as HTMLElement | null;
    joy?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.joyDragging = true;
      this.joyPointerId = e.pointerId;
      this.applyJoyFromPointer(joy, e.clientX, e.clientY);
    });
  }

  private onGlobalPointerDown = (e: PointerEvent) => {
    if (!this.emoteMenuOpen) return;
    const target = e.target as HTMLElement | null;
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
      const joy = this.root.querySelector('#walk-joystick') as HTMLElement | null;
      if (joy) this.applyJoyFromPointer(joy, e.clientX, e.clientY);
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

    if (this.joyDragging && e.pointerId === this.joyPointerId) {
      this.joyDragging = false;
      this.joyPointerId = null;
      this.ctrl.joyX = 0;
      this.ctrl.joyY = 0;
      const knob = this.root.querySelector('#walk-joystick-knob') as HTMLElement | null;
      if (knob) knob.style.transform = 'translate(-50%, -50%)';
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
    if (this.joyDragging && e.pointerId === this.joyPointerId) {
      this.joyDragging = false;
      this.joyPointerId = null;
      this.ctrl.joyX = 0;
      this.ctrl.joyY = 0;
      const knob = this.root.querySelector('#walk-joystick-knob') as HTMLElement | null;
      if (knob) knob.style.transform = 'translate(-50%, -50%)';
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
    let dx = (clientX - (rect.left + r)) / (r * 0.72);
    let dy = (clientY - (rect.top + r)) / (r * 0.72);
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    this.ctrl.joyX = dx;
    this.ctrl.joyY = dy;
    const knob = this.root.querySelector('#walk-joystick-knob') as HTMLElement | null;
    if (knob) {
      knob.style.transform = `translate(calc(-50% + ${dx * 30}px), calc(-50% + ${dy * 30}px))`;
    }
  }
}
