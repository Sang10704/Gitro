import {
  ArrowDownToLine,
  ArrowUp,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  Footprints,
  Hand,
  Laugh,
  Meh,
  Menu,
  Play,
  RefreshCw,
  Smile,
  Target,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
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

  private tipDragging = false;
  private tipPointerId: number | null = null;
  private joyDragging = false;
  private joyPointerId: number | null = null;
  private powerDragging = false;

  // Radial hold-and-drag emote wheel state
  private emoteDragging = false;
  private emotePointerId: number | null = null;
  private emoteCenterX = 0;
  private emoteCenterY = 0;
  private emoteDownAt = 0;
  private emoteHoveredIdx: number | null = null;
  private emoteDidDrag = false;

  constructor(root: HTMLElement, ctrl: PlayerController, cb: GameHUDCallbacks) {
    this.root = root;
    this.ctrl = ctrl;
    this.cb = cb;
    window.addEventListener('pointermove', this.onGlobalPointerMove);
    window.addEventListener('pointerup', this.onGlobalPointerUp);
    window.addEventListener('pointercancel', this.onGlobalPointerUp);
  }

  dispose() {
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

  showEmoteToast(senderName: string, emoteId: EmoteId) {
    const def = EMOTES.find((e) => e.id === emoteId);
    this.emoteNotice = `${senderName}: ${def?.label || emoteId}`;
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
    }, 2200);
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
    this.lastBalls = balls;
    this.emoteDragging = false;
    this.emotePointerId = null;
    this.emoteHoveredIdx = null;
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

        <section class="hud-scorebar hud-interactive ${isPractice ? 'is-practice' : ''}" aria-label="Bảng điểm">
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
        </section>

        <div class="hud-tools hud-interactive" role="toolbar" aria-label="Tiện ích">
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
          this.netWarning
            ? `<div class="hud-net-pill" role="status">${this.netWarning}</div>`
            : ''
        }
        <div id="hud-emote-toast" class="hud-emote-toast" role="status" ${this.emoteNotice ? '' : 'hidden'}>${this.emoteNotice}</div>
      </div>

      <div class="hud-bottom">
        <div class="hud-dock-left hud-interactive">
          <div class="hud-left-actions">
            ${
              !state.gameOver
                ? `<button type="button" id="hud-emote-btn" class="hud-emote-btn" title="Giữ để chọn biểu cảm" aria-label="Biểu cảm nhân vật">
                     <i data-lucide="smile" aria-hidden="true"></i>
                   </button>`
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
                   <span>${p1.name} <strong>${p1.score}</strong></span>
                   ${!isPractice ? `<span class="hud-score-div" aria-hidden="true"></span><span><strong>${p2.score}</strong> ${p2.name}</span>` : ''}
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
        Crosshair,
        Eye,
        EyeOff,
        Flame,
        Footprints,
        Hand,
        Laugh,
        Meh,
        Menu,
        Play,
        RefreshCw,
        Smile,
        Target,
        Trophy,
        Undo2,
        Volume2,
        VolumeX,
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

    // Hold-and-drag Radial Emote Wheel
    const emoteBtn = this.root.querySelector('#hud-emote-btn') as HTMLElement | null;
    emoteBtn?.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.openEmoteWheel(emoteBtn, e.pointerId);
    });
  }

  private closeEmoteWheel() {
    this.emoteDragging = false;
    this.emotePointerId = null;
    this.emoteHoveredIdx = null;
    this.emoteDidDrag = false;
    this.root.querySelector('#emote-wheel-backdrop')?.remove();
  }

  private openEmoteWheel(anchorEl: HTMLElement, pointerId: number) {
    this.closeEmoteWheel();
    const rect = anchorEl.getBoundingClientRect();
    const pad = 114;
    const cx = Math.max(pad, Math.min(window.innerWidth - pad, rect.left + rect.width * 0.5));
    const cy = Math.max(pad, Math.min(window.innerHeight - pad, rect.top + rect.height * 0.5));

    this.emoteCenterX = cx;
    this.emoteCenterY = cy;
    this.emoteDragging = true;
    this.emotePointerId = pointerId;
    this.emoteDownAt = performance.now();
    this.emoteHoveredIdx = null;
    this.emoteDidDrag = false;

    const radius = 78;
    const backdrop = document.createElement('div');
    backdrop.id = 'emote-wheel-backdrop';
    backdrop.className = 'emote-wheel-backdrop hud-interactive';
    backdrop.innerHTML = `
      <div class="emote-wheel" style="left:${cx}px;top:${cy}px;">
        <div class="emote-wheel-hub" id="emote-wheel-label">Chọn</div>
        ${EMOTES.map((em, idx) => {
          const ang = -Math.PI / 2 + (idx * Math.PI * 2) / EMOTES.length;
          const dx = Math.round(Math.cos(ang) * radius);
          const dy = Math.round(Math.sin(ang) * radius);
          return `
            <button
              type="button"
              class="emote-wheel-item"
              data-emote-idx="${idx}"
              data-emote-id="${em.id}"
              style="transform:translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px));"
              title="${em.label}"
              aria-label="${em.label}"
            >
              <i data-lucide="${EMOTE_ICONS[em.id]}" aria-hidden="true"></i>
              <span>${em.label}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
    this.root.appendChild(backdrop);

    createIcons({
      icons: { ArrowUp, Flame, Hand, Laugh, Meh, Smile },
    });

    backdrop.addEventListener('pointerdown', (ev) => {
      const item = (ev.target as HTMLElement | null)?.closest('[data-emote-id]') as HTMLElement | null;
      if (item) {
        ev.stopPropagation();
        const eid = item.getAttribute('data-emote-id') as EmoteId;
        this.closeEmoteWheel();
        this.cb.onEmote(eid);
        return;
      }
      this.closeEmoteWheel();
    });
  }

  private updateEmoteWheelHover(clientX: number, clientY: number) {
    const dx = clientX - this.emoteCenterX;
    const dy = clientY - this.emoteCenterY;
    const dist = Math.hypot(dx, dy);
    if (dist > 14) {
      this.emoteDidDrag = true;
    }

    let nextIdx: number | null = null;
    if (dist >= 24) {
      const ang = Math.atan2(dy, dx);
      nextIdx = ((Math.round((ang + Math.PI / 2) / (Math.PI / 3)) % 6) + 6) % 6;
    }
    if (nextIdx === this.emoteHoveredIdx) return;
    this.emoteHoveredIdx = nextIdx;

    const backdrop = this.root.querySelector('#emote-wheel-backdrop');
    if (!backdrop) return;
    backdrop.querySelectorAll('.emote-wheel-item').forEach((el) => {
      const idx = Number(el.getAttribute('data-emote-idx'));
      el.classList.toggle('is-hot', nextIdx !== null && idx === nextIdx);
    });
    const hub = backdrop.querySelector('#emote-wheel-label');
    if (hub) {
      hub.textContent = nextIdx !== null ? EMOTES[nextIdx].label : 'Chọn';
    }
  }

  private onGlobalPointerMove = (e: PointerEvent) => {
    if (this.emoteDragging && e.pointerId === this.emotePointerId) {
      this.updateEmoteWheelHover(e.clientX, e.clientY);
    }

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
    if (this.emoteDragging && e.pointerId === this.emotePointerId) {
      this.updateEmoteWheelHover(e.clientX, e.clientY);
      const picked = this.emoteHoveredIdx;
      const elapsed = performance.now() - this.emoteDownAt;
      const dragged = this.emoteDidDrag;
      this.emoteDragging = false;
      this.emotePointerId = null;

      if (picked !== null && (dragged || elapsed > 180)) {
        const eid = EMOTES[picked].id;
        this.closeEmoteWheel();
        this.cb.onEmote(eid);
      } else if (!dragged && elapsed <= 320) {
        // Quick tap opens wheel cleanly so user can tap any of the 6 surrounding emotes
        this.emoteHoveredIdx = null;
      } else {
        this.closeEmoteWheel();
      }
    }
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
