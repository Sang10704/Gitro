import {
  ArrowDownToLine,
  ArrowUp,
  Camera,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  Footprints,
  Hand,
  Laugh,
  Meh,
  Menu,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Smile,
  Target,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
  createIcons,
} from 'lucide';
import type { PlayerController } from '../controls/PlayerController';
import { EMOTES, type BallState, type EmoteId, type MatchState } from '../types/game';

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

export const QUICK_CHAT_PHRASES: readonly string[] = [
  'Đường cơ đẹp',
  'Pha cứu bi hay',
  'Xin lỗi, bi rùa',
  'Chờ mình tính góc',
  'Ván quyết định',
  'Đấu tốt lắm',
];

export interface HudTelemetryState {
  pingMs: number;
  isOnline: boolean;
  shotClockSec: number | null;
  canExtendClock: boolean;
  canReplay: boolean;
  isReplaying: boolean;
  replaySpeed: 0.5 | 1;
}

export interface GameHUDCallbacks {
  onShoot: (power: number) => void;
  onChalk: () => void;
  onToggleLookAround: () => void;
  onToggleThirdPerson: () => void;
  onToggleGuides: () => void;
  onToggleMuted: () => void;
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
  private showGuides = true;
  private netWarning = '';
  private emoteNotice = '';
  private emoteNoticeTimer: number | null = null;
  private lastBalls: BallState[] = [];
  private lastCanLocalAct = false;
  private lastState: MatchState | null = null;
  private emoteMenuOpen = false;
  private quickChatOpen = false;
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
  private powerDragging = false;

  constructor(root: HTMLElement, ctrl: PlayerController, cb: GameHUDCallbacks) {
    this.root = root;
    this.ctrl = ctrl;
    this.cb = cb;
    window.addEventListener('pointerdown', this.onGlobalPointerDown);
    window.addEventListener('pointermove', this.onGlobalPointerMove);
    window.addEventListener('pointerup', this.onGlobalPointerUp);
    window.addEventListener('pointercancel', this.onGlobalPointerUp);
  }

  dispose() {
    window.removeEventListener('pointerdown', this.onGlobalPointerDown);
    window.removeEventListener('pointermove', this.onGlobalPointerMove);
    window.removeEventListener('pointerup', this.onGlobalPointerUp);
    window.removeEventListener('pointercancel', this.onGlobalPointerUp);
  }

  setMuted(m: boolean) {
    this.isMuted = m;
  }

  setShowGuides(show: boolean) {
    this.showGuides = show;
  }

  setNetWarning(msg: string) {
    this.netWarning = msg;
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
    const prev = this.telemetry;
    this.telemetry = next;

    const pingEl = this.root.querySelector('#hud-ping-badge') as HTMLElement | null;
    if (pingEl) {
      if (next.isOnline && next.pingMs > 0) {
        pingEl.hidden = false;
        pingEl.textContent = `${next.pingMs} ms`;
        pingEl.classList.toggle('is-warn', next.pingMs >= 140);
      } else {
        pingEl.hidden = true;
      }
    }

    const clockEl = this.root.querySelector('#hud-shot-clock') as HTMLElement | null;
    if (clockEl) {
      if (next.shotClockSec !== null) {
        clockEl.hidden = false;
        const valEl = clockEl.querySelector('#hud-shot-clock-val');
        if (valEl) valEl.textContent = `${Math.max(0, Math.ceil(next.shotClockSec))}s`;
        clockEl.classList.toggle('is-urgent', next.shotClockSec <= 10);
      } else {
        clockEl.hidden = true;
      }
    }

    const extBtn = this.root.querySelector('#hud-extend-clock') as HTMLButtonElement | null;
    if (extBtn) {
      const showExt =
        next.shotClockSec !== null && next.canExtendClock && next.shotClockSec <= 25 && !next.isReplaying;
      extBtn.hidden = !showExt;
    }

    const replayBtn = this.root.querySelector('#hud-replay-btn') as HTMLButtonElement | null;
    if (replayBtn && prev.canReplay !== next.canReplay) {
      replayBtn.hidden = !next.canReplay;
    }
  }

  private renderPocketedTrayHTML(state: MatchState, balls: BallState[]): string {
    if (state.gameMode === 'carom3c' || state.gameMode === 'libre') {
      return '<div class="hud-top-spacer" aria-hidden="true"></div>';
    }
    const pocketed = balls
      .filter((b) => b.pocketed && b.id >= 1 && b.id <= 15)
      .sort((a, b) => a.id - b.id);

    if (pocketed.length === 0) {
      return `
        <div class="hud-pocketed hud-interactive" aria-label="Bi đã rớt">
          <span class="hud-pocketed-empty"><span class="hide-compact-label">Chưa rớt bi</span><span class="show-compact-label">0 bi</span></span>
        </div>
      `;
    }

    return `
      <div class="hud-pocketed hud-interactive" aria-label="Bi đã vào lỗ (${pocketed.length})">
        ${pocketed
          .map((b) => {
            const col = POOL_BALL_COLORS[b.id] || '#fafafa';
            const cls = b.id === 8 ? 'is-eight' : b.id >= 9 ? 'is-stripe' : 'is-solid';
            return `<span class="pocketed-ball ${cls}" style="--ball-col:${col};" title="Bi ${b.id}">${b.id}</span>`;
          })
          .join('')}
      </div>
    `;
  }

  private getBallDotClass(state: MatchState, idx: 0 | 1): string {
    const isCarom = state.gameMode === 'carom3c' || state.gameMode === 'libre';
    if (isCarom) return idx === 0 ? 'is-white' : 'is-yellow';
    const grp = state.players[idx].poolGroup;
    if (grp === 'solid') return 'is-white';
    if (grp === 'stripe') return 'is-stripe';
    return idx === 0 ? 'is-white' : 'is-yellow';
  }

  render(state: MatchState, canLocalAct: boolean, balls: BallState[] = this.lastBalls) {
    this.lastState = state;
    this.lastBalls = balls;
    this.lastCanLocalAct = canLocalAct;
    if (state.gameOver) {
      this.emoteMenuOpen = false;
      this.quickChatOpen = false;
    }
    const p1 = state.players[0];
    const p2 = state.players[1];
    const isPractice = state.matchMode === 'practice';
    const isWalk = this.ctrl.cameraMode === 'walk';
    if (!isWalk) {
      this.joyDragging = false;
      this.joyPointerId = null;
    }

    const p1Dot = this.getBallDotClass(state, 0);
    const p2Dot = this.getBallDotClass(state, 1);

    const tipPctX = 50 + (this.ctrl.tipOffsetX / 0.85) * 38;
    const tipPctY = 50 - (this.ctrl.tipOffsetY / 0.85) * 38;
    const powerPct = Math.round(this.ctrl.selectedPower * 100);
    const elevDeg = Math.round(this.ctrl.elevationDeg);

    this.root.innerHTML = `
      <header class="hud-top">
        ${this.renderPocketedTrayHTML(state, balls)}

        <div class="hud-center-stack">
          <section class="hud-scorebar hud-interactive ${isPractice ? 'is-practice' : ''}" aria-label="Bảng điểm">
            ${state.players.length > 2 ? state.players.map(p =>
              `<div class="hud-side ${state.activePlayerIndex === p.index ? 'is-active' : ''}">
                <span class="hud-name" style="max-width:11vw;overflow:hidden;text-overflow:ellipsis">${p.name}</span>
                <span class="hud-score">${p.score}</span></div>`).join('') : `
            <div class="hud-side is-left ${state.activePlayerIndex === 0 ? 'is-active' : ''}">
              <span class="hud-name">${p1.name}</span>
              <span class="hud-ball-dot ${p1Dot}" aria-hidden="true"></span>
              <span class="hud-score">${p1.score}</span>
            </div>

            ${
              !isPractice
                ? `<span class="hud-score-div" aria-hidden="true"></span>
                   <div class="hud-side is-right ${state.activePlayerIndex === 1 ? 'is-active' : ''}">
                     <span class="hud-score">${p2.score}</span>
                     <span class="hud-ball-dot ${p2Dot}" aria-hidden="true"></span>
                     <span class="hud-name">${p2.name}</span>
                   </div>`
                : ''
            }
            `}
          </section>
          ${
            !isPractice && !state.gameOver
              ? `<div class="hud-clock-row hud-interactive">
                   <span id="hud-shot-clock" class="hud-clock-pill ${
                     this.telemetry.shotClockSec !== null && this.telemetry.shotClockSec <= 10 ? 'is-urgent' : ''
                   }" ${this.telemetry.shotClockSec === null ? 'hidden' : ''} title="Thời gian ra cơ">
                     <i data-lucide="clock" aria-hidden="true"></i>
                     <span id="hud-shot-clock-val">${
                       this.telemetry.shotClockSec !== null ? `${Math.max(0, Math.ceil(this.telemetry.shotClockSec))}s` : '45s'
                     }</span>
                   </span>
                   <button type="button" id="hud-extend-clock" class="hud-clock-ext" ${
                     this.telemetry.shotClockSec !== null &&
                     this.telemetry.canExtendClock &&
                     this.telemetry.shotClockSec <= 25 &&
                     !this.telemetry.isReplaying
                       ? ''
                       : 'hidden'
                   } title="Xin thêm 15 giây (1 lần mỗi ván)">+15s</button>
                 </div>`
              : ''
          }
        </div>

        <div class="hud-tools hud-interactive" role="toolbar" aria-label="Tiện ích">
          <span id="hud-ping-badge" class="hud-ping-pill ${this.telemetry.pingMs >= 140 ? 'is-warn' : ''}" ${
            this.telemetry.isOnline && this.telemetry.pingMs > 0 ? '' : 'hidden'
          } title="Độ trễ mạng khứ hồi">${this.telemetry.pingMs} ms</span>
          <button type="button" id="hud-replay-btn" class="hud-icon-btn ${this.telemetry.isReplaying ? 'is-on' : ''}" ${
            this.telemetry.canReplay || this.telemetry.isReplaying ? '' : 'hidden'
          } title="Xem lại đường cơ vừa đánh" aria-label="Xem lại đường cơ vừa đánh">
            <i data-lucide="rotate-ccw" aria-hidden="true"></i>
          </button>
          ${
            canLocalAct && !state.gameOver
              ? `<button type="button" id="hud-toggle-walk" class="hud-icon-btn ${isWalk ? 'is-on' : ''}" title="${isWalk ? 'Quay lại ngắm cơ (F)' : 'Xem bi quanh bàn (F)'}" aria-label="${isWalk ? 'Quay lại ngắm cơ' : 'Xem bi quanh bàn'}">
                   <i data-lucide="${isWalk ? 'crosshair' : 'footprints'}" aria-hidden="true"></i>
                 </button>`
              : ''
          }
          <button type="button" id="hud-toggle-cam" class="hud-icon-btn ${this.ctrl.thirdPerson ? 'is-on' : ''}" title="${this.ctrl.thirdPerson ? 'Góc nhìn Thứ 3 (V)' : 'Góc nhìn Thứ 1 (V)'}" aria-label="Đổi góc nhìn camera">
            <i data-lucide="camera" aria-hidden="true"></i>
          </button>
          <button type="button" id="hud-toggle-guide" class="hud-icon-btn ${this.showGuides ? 'is-on' : ''}" title="${this.showGuides ? 'Tắt tia ngắm & gợi ý' : 'Bật tia ngắm & gợi ý'}" aria-label="Bật hoặc tắt hướng dẫn">
            <i data-lucide="${this.showGuides ? 'eye' : 'eye-off'}" aria-hidden="true"></i>
          </button>
          ${
            isPractice
              ? `<button type="button" id="hud-undo" class="hud-icon-btn" title="Hoàn tác cú đánh" aria-label="Hoàn tác cú đánh">
                   <i data-lucide="undo-2" aria-hidden="true"></i>
                 </button>`
              : ''
          }
          <button type="button" id="hud-mute" class="hud-icon-btn" title="${this.isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}" aria-label="${this.isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}">
            <i data-lucide="${this.isMuted ? 'volume-x' : 'volume-2'}" aria-hidden="true"></i>
          </button>
          <button type="button" id="hud-refresh" class="hud-icon-btn" title="Làm mới" aria-label="Làm mới ứng dụng">
            <i data-lucide="refresh-cw" aria-hidden="true"></i>
          </button>
          <button type="button" id="hud-menu" class="hud-icon-btn" title="Menu / Thoát" aria-label="Mở menu">
            <i data-lucide="menu" aria-hidden="true"></i>
          </button>
        </div>
      </header>

      <div class="hud-floating-banners" aria-live="polite">
        ${
          this.telemetry.isReplaying
            ? `<div class="hud-replay-bar hud-interactive" role="region" aria-label="Điều khiển xem lại cơ">
                 <span class="hud-replay-tag">XEM LẠI CƠ</span>
                 <button type="button" id="hud-replay-half" class="hud-replay-chip ${this.telemetry.replaySpeed === 0.5 ? 'is-on' : ''}">0.5x</button>
                 <button type="button" id="hud-replay-norm" class="hud-replay-chip ${this.telemetry.replaySpeed === 1 ? 'is-on' : ''}">1x</button>
                 <button type="button" id="hud-replay-exit" class="hud-replay-chip" title="Thoát xem lại">
                   <i data-lucide="x" aria-hidden="true"></i>
                   <span>Thoát</span>
                 </button>
               </div>`
            : ''
        }
        ${
          this.netWarning
            ? `<div class="hud-net-pill" role="status">${this.netWarning}</div>`
            : ''
        }
        <div id="hud-emote-toast" class="hud-emote-toast" role="status" ${this.emoteNotice ? '' : 'hidden'}>${this.emoteNotice}</div>
      </div>

      <div class="hud-bottom">
        <div class="hud-dock-left hud-interactive">
          ${
            this.emoteMenuOpen && !state.gameOver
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
          ${
            this.quickChatOpen && !state.gameOver
              ? `<div class="hud-quickchat-menu" role="menu" aria-label="Tin nhắn nhanh">
                   ${QUICK_CHAT_PHRASES.map(
                     (phrase, idx) =>
                       `<button type="button" class="hud-quickchat-item" data-qchat-idx="${idx}" role="menuitem">${phrase}</button>`
                   ).join('')}
                 </div>`
              : ''
          }
          <div class="hud-left-actions">
            ${
              !state.gameOver
                ? `<button type="button" id="hud-emote-btn" class="hud-emote-btn ${this.emoteMenuOpen ? 'is-on' : ''}" title="${this.emoteMenuOpen ? 'Đóng hành động' : 'Chọn hành động biểu cảm'}" aria-expanded="${this.emoteMenuOpen}" aria-label="Biểu cảm nhân vật">
                     <i data-lucide="smile" aria-hidden="true"></i>
                   </button>
                   ${
                     !isPractice
                       ? `<button type="button" id="hud-quickchat-btn" class="hud-emote-btn ${this.quickChatOpen ? 'is-on' : ''}" title="Chat chiến thuật nhanh" aria-expanded="${this.quickChatOpen}" aria-label="Chat nhanh">
                            <i data-lucide="message-square" aria-hidden="true"></i>
                          </button>`
                       : ''
                   }`
                : ''
            }
            ${
              isWalk
                ? `
                  <div class="joystick-pad" id="walk-joystick" aria-label="Cần điều khiển đi lại">
                    <div class="joystick-knob" id="walk-joystick-knob"></div>
                  </div>
                `
                : canLocalAct && !state.gameOver
                ? `
                  <div class="hud-chip-row">
                    <button type="button" id="hud-crouch" class="hud-chip ${this.ctrl.crouchedLow ? 'is-on' : ''}" title="Cúi sát (C)">
                      <i data-lucide="arrow-down-to-line" aria-hidden="true"></i>
                      <span>Cúi sát<span class="hide-kbd"> (C)</span></span>
                    </button>
                    <button type="button" id="hud-fine" class="hud-chip ${this.ctrl.fineAim ? 'is-on' : ''}" title="Tinh chỉnh (Shift)">
                      <i data-lucide="target" aria-hidden="true"></i>
                      <span>Tinh chỉnh</span>
                    </button>
                  </div>
                `
                : ''
            }
          </div>
          ${
            this.showGuides && (isWalk || (canLocalAct && !state.gameOver))
              ? `<div class="hud-micro-hint hide-mobile-label">${isWalk ? 'WASD Đi · Kéo Xoay' : 'A/D Xoay · SPACE Đánh'}</div>`
              : ''
          }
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

                     <div class="hud-shot-controls">
                       <div class="hud-slider-row">
                         <input
                           type="range"
                           id="hud-power-slider"
                           class="hud-range"
                           min="5"
                           max="100"
                           step="1"
                           value="${powerPct}"
                           aria-label="Lực đánh"
                           aria-valuetext="${powerPct} phần trăm"
                         />
                         <span id="power-pct-label" class="hud-slider-val is-power">${powerPct}%</span>
                       </div>

                       <div class="hud-slider-row is-compact">
                         <input
                           type="range"
                           id="hud-elev"
                           class="hud-range is-thin"
                           min="4"
                           max="65"
                           step="1"
                           value="${elevDeg}"
                           aria-label="Góc nâng cơ"
                           aria-valuetext="${elevDeg} độ"
                         />
                         <span id="elev-deg-label" class="hud-slider-val">${elevDeg}°</span>
                       </div>

                       <button type="button" id="hud-shoot-btn" class="hud-shoot-btn">
                         <i data-lucide="play" aria-hidden="true"></i>
                         <span>ĐÁNH<span class="hide-kbd"> (SPACE)</span></span>
                       </button>
                     </div>
                   </div>`
              : ''
          }
        </div>
      </div>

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
                   <button type="button" id="hud-rematch" class="hud-shoot-btn">Đánh ván mới</button>
                   <button type="button" id="hud-gameover-menu" class="hud-chip">Menu</button>
                 </div>
               </div>
             </div>`
          : ''
      }
    `;

    createIcons({
      icons: {
        ArrowDownToLine,
        ArrowUp,
        Camera,
        Clock,
        Crosshair,
        Eye,
        EyeOff,
        Flame,
        Footprints,
        Hand,
        Laugh,
        Meh,
        Menu,
        MessageSquare,
        Play,
        RefreshCw,
        RotateCcw,
        Smile,
        Target,
        Trophy,
        Undo2,
        Volume2,
        VolumeX,
        X,
      },
    });

    this.bindDynamicEvents(state);
  }

  private syncRangeVisual(el: HTMLInputElement | null) {
    if (!el) return;
    el.style.setProperty('--attr-min', el.min || '0');
    el.style.setProperty('--attr-max', el.max || '100');
    el.style.setProperty('--control-value', el.value);
  }

  private bindDynamicEvents(state: MatchState) {
    this.root.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => (btn as HTMLElement).blur());
    });
    this.root.querySelector('#hud-toggle-walk')?.addEventListener('click', () => this.cb.onToggleLookAround());
    this.root.querySelector('#hud-enter-aim')?.addEventListener('click', () => this.cb.onToggleLookAround());
    this.root.querySelector('#hud-toggle-cam')?.addEventListener('click', () => this.cb.onToggleThirdPerson());
    this.root.querySelector('#hud-toggle-guide')?.addEventListener('click', () => this.cb.onToggleGuides());
    this.root.querySelector('#hud-undo')?.addEventListener('click', () => this.cb.onUndo());
    this.root.querySelector('#hud-mute')?.addEventListener('click', () => this.cb.onToggleMuted());
    this.root.querySelector('#hud-refresh')?.addEventListener('click', () => this.cb.onRefreshApp());
    this.root.querySelector('#hud-menu')?.addEventListener('click', () => this.cb.onOpenMenu());
    this.root.querySelector('#hud-confirm-place')?.addEventListener('click', () => this.cb.onConfirmBallPlacement());
    this.root.querySelector('#hud-rematch')?.addEventListener('click', () => this.cb.onRematch());
    this.root.querySelector('#hud-gameover-menu')?.addEventListener('click', () => this.cb.onOpenMenu());
    this.root.querySelector('#hud-extend-clock')?.addEventListener('click', () => this.cb.onExtendShotClock());
    this.root.querySelector('#hud-replay-btn')?.addEventListener('click', () => this.cb.onToggleReplay());
    this.root.querySelector('#hud-replay-exit')?.addEventListener('click', () => this.cb.onToggleReplay());
    this.root.querySelector('#hud-replay-half')?.addEventListener('click', () => this.cb.onSetReplaySpeed(0.5));
    this.root.querySelector('#hud-replay-norm')?.addEventListener('click', () => this.cb.onSetReplaySpeed(1));

    this.root.querySelector('#hud-emote-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.emoteMenuOpen = !this.emoteMenuOpen;
      if (this.emoteMenuOpen) this.quickChatOpen = false;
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

    this.root.querySelector('#hud-quickchat-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.quickChatOpen = !this.quickChatOpen;
      if (this.quickChatOpen) this.emoteMenuOpen = false;
      this.render(state, this.lastCanLocalAct, this.lastBalls);
    });
    this.root.querySelectorAll('[data-qchat-idx]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-qchat-idx'));
        const phrase = QUICK_CHAT_PHRASES[idx];
        this.quickChatOpen = false;
        if (phrase) this.cb.onQuickChat(phrase);
      });
    });

    this.root.querySelector('#hud-crouch')?.addEventListener('click', () => {
      this.ctrl.crouchedLow = !this.ctrl.crouchedLow;
      this.render(state, true, this.lastBalls);
    });
    this.root.querySelector('#hud-fine')?.addEventListener('click', () => {
      this.ctrl.fineAim = !this.ctrl.fineAim;
      this.render(state, true, this.lastBalls);
    });

    const elevEl = this.root.querySelector('#hud-elev') as HTMLInputElement | null;
    const elevLabel = this.root.querySelector('#elev-deg-label') as HTMLElement | null;
    this.syncRangeVisual(elevEl);
    elevEl?.addEventListener('input', () => {
      const val = Number(elevEl.value);
      this.ctrl.elevationDeg = val;
      this.syncRangeVisual(elevEl);
      elevEl.setAttribute('aria-valuetext', `${Math.round(val)} độ`);
      if (elevLabel) elevLabel.textContent = `${Math.round(val)}°`;
    });
    elevEl?.addEventListener('change', () => elevEl.blur());
    elevEl?.addEventListener('pointerup', () => elevEl.blur());

    const powerSlider = this.root.querySelector('#hud-power-slider') as HTMLInputElement | null;
    const powerLabel = this.root.querySelector('#power-pct-label') as HTMLElement | null;
    this.syncRangeVisual(powerSlider);
    powerSlider?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.powerDragging = true;
    });
    powerSlider?.addEventListener('input', () => {
      const val = Number(powerSlider.value);
      this.ctrl.selectedPower = val / 100;
      this.ctrl.pullbackNorm = this.ctrl.selectedPower * 0.72;
      this.syncRangeVisual(powerSlider);
      powerSlider.setAttribute('aria-valuetext', `${val} phần trăm`);
      if (powerLabel) powerLabel.textContent = `${val}%`;
    });
    powerSlider?.addEventListener('change', () => {
      this.powerDragging = false;
      this.ctrl.pullbackNorm = 0;
      powerSlider.blur();
    });
    powerSlider?.addEventListener('pointerup', () => {
      this.powerDragging = false;
      this.ctrl.pullbackNorm = 0;
      powerSlider.blur();
    });

    const shootBtn = this.root.querySelector('#hud-shoot-btn') as HTMLButtonElement | null;
    shootBtn?.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.powerDragging = false;
      this.ctrl.pullbackNorm = 0;
      (document.activeElement as HTMLElement | null)?.blur?.();
      this.cb.onShoot(this.ctrl.selectedPower);
    });
    shootBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      shootBtn.blur();
      this.cb.onShoot(this.ctrl.selectedPower);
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
    if (!this.emoteMenuOpen && !this.quickChatOpen) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('.hud-emote-menu') ||
      target?.closest('.hud-quickchat-menu') ||
      target?.closest('#hud-emote-btn') ||
      target?.closest('#hud-quickchat-btn')
    ) {
      return;
    }
    this.emoteMenuOpen = false;
    this.quickChatOpen = false;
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
    if (this.powerDragging) {
      this.powerDragging = false;
      this.ctrl.pullbackNorm = 0;
      (this.root.querySelector('#hud-power-slider') as HTMLElement | null)?.blur?.();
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
