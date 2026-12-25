import { MIN_PLAYER_SEPARATION } from '../physics/TableCollision';
import { TableBloom } from '../scene/TableBloom';
import { cueTravel, sampleStroke } from '../scene/CueStroke';
import * as T from 'three';
import {
  ArrowUp,
  Check,
  Crosshair,
  Eye,
  Flame,
  Hand,
  Languages,
  Laugh,
  LogOut,
  Meh,
  Menu,
  MessageCircle,
  Music,
  Scan,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  createIcons,
} from 'lucide';
import {
  AssetLoader,
  poseChampionAvatar,
  setChampionRigCue,
  setChampionRigLod,
  type ChampionRig,
  type LoadedGameAssets,
} from '../assets/AssetLoader';
import { CUE_FLEX_DURATION, resetIdleSmoke } from '../assets/IdleSmoke';
import { TOURNAMENT_POOL_BALL_COLORS, getCueCardThumbnailDataUrl } from '../assets/ProceduralCueAndBalls';
import type { UiClickVariant } from '../audio/SoundEngine';
import { INITIAL_CHALK_CHARGES, isChalkMechanismEnabled } from '../rules/GameRules';
import {
  applyHudLayoutToRoot,
  getHudProfile,
  isHudLayoutEditorOpen,
  openHudLayoutEditor,
} from '../ui/HudLayoutManager';
import {
  CHAMPIONS,
  CUES,
  CUE_IDS,
  EMOTES,
  loadEmoteLoadout,
  normalizeCueId,
  type AssistLevel,
  type BallState,
  type ChampionId,
  type CueId,
  type EmoteId,
  type GameMode,
  type MatchState,
  type PlayerProfile,
  type ShotParams,
} from '../types/game';
import type { CasualSettleEntry } from '../types/rank';
import {
  HALL_CATALOG,
  HALL_MAX_PLAYERS,
  type HallEnterTableRequest,
  type HallId,
  type HallTableSummary,
  type HallVisitorInfo,
} from '../types/hall';
import { buildHall } from './buildHall';
import { createRackDisplay, type RackInventory } from './cueRack';
import { HallTablePlay, type HallPlaySounds } from './HallTablePlay';
import { halls, move, type Hall, type Point, type Rack } from './layout';
import './tour.css';
import { getDeviceTier } from '../perf/DeviceTier';
import { getLocale, setLocale, t } from '../i18n';
import { graphicsPixelRatio, loadGraphicsSettings, onGraphicsSettingsChange, type GraphicsSettings } from '../perf/GraphicsSettings';

export interface HallAudioControls {
  getBgmVolume: () => number;
  setBgmVolume: (v: number) => void;
  getSfxVolume: () => number;
  setSfxVolume: (v: number) => void;
}

export interface HallSessionOptions {
  assets: LoadedGameAssets;
  initialHallId: HallId;
  capacity?: number;
  initialTableFocus?: number | null;
  clientId: string;
  getWsTicket: () => Promise<string>;
  profile: {
    userId?: string;
    name: string;
    champion: ChampionId;
    cue: CueId;
    isAdmin?: boolean;
    isCoAdmin?: boolean;
    isVerified?: boolean;
  };
  inventory: RackInventory;
  onActivityChange?: (activity: { kind: 'hall_walk' | 'hall_play'; hallId: string; detail: string; lastAction?: string; gameMode?: string; tableIndex?: number }) => void;
  onExit: () => void;
  onEnterTable?: (req: HallEnterTableRequest) => void;
  onCasualSettled?: (entry: CasualSettleEntry) => void;
  onEmoteSound?: (id: EmoteId) => void;
  onIdleSound?: (kind: 'recon' | 'angler') => void;
  playSounds?: HallPlaySounds;
  audioControls?: HallAudioControls;
  onUiClick?: (variant?: UiClickVariant) => void;
}

interface HallChairSpot {
  kind: 'stool' | 'sofa';
  x: number;
  z: number;
  y: number;
  yaw: number;
  standX: number;
  standZ: number;
}

interface RemoteHallAvatar {
  info: HallVisitorInfo;
  rig: ChampionRig | null;
  loading: boolean;
  curX: number;
  curZ: number;
  curYaw: number;
  targetX: number;
  targetZ: number;
  targetYaw: number;
  speed: number;
  seatChair: number;
  aimTable: number;
  targetAimAngle: number;
  curAimAngle: number;
  targetElev: number;
  curElev: number;
  targetPull: number;
  curPull: number;
  tipX: number;
  tipY: number;
  strikeAnim: {
    tableIndex: number;
    mode: GameMode;
    params: ShotParams;
    anchorBall: { pos: { x: number; y: number; z: number }; radius: number };
    timer: number;
  } | null;
  emote: { id: EmoteId; time: number; duration: number } | null;
  lodAccum: number;
  labelEl: HTMLDivElement;
  bubbleEl: HTMLDivElement;
  bubbleUntil: number;
}

interface HallChatMsg {
  name: string;
  text: string;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
  ts: number;
}

const MODE_LABELS: Record<GameMode, string> = {
  pool8: '8 bi',
  pool9: '9 bi',
  libre: 'Líp',
  carom3c: '3 băng',
};

const ASSIST_LABELS: Record<AssistLevel, string> = {
  short: 'Tia ngắn',
  full: 'Tia đầy đủ',
  realistic: 'Không tia',
};

const EMOTE_ICONS: Record<EmoteId, string> = {
  cue_flex: 'sparkles',
  laugh: 'laugh',
  clap: 'hand',
  jump: 'arrow-up',
  wave: 'smile',
  flex: 'flame',
  shrug: 'meh',
};

const HALL_ICONS = {
  ArrowUp,
  Check,
  Crosshair,
  Eye,
  Flame,
  Hand,
  Languages,
  Laugh,
  LogOut,
  Meh,
  Menu,
  MessageCircle,
  Music,
  Scan,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Volume2,
  VolumeX,
  X,
};

const SHOT_CLOCK_MAX_SEC = 45;

function chalkCubeSvgHTML(): string {
  return `<svg class="hud-chalk-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3 4 7.2v9.6L12 21l8-4.2V7.2L12 3Z"/>
    <path d="M4 7.2 12 11.4l8-4.2"/>
    <path d="M12 11.4V21"/>
    <ellipse cx="12" cy="7.2" rx="2.7" ry="1.35"/>
  </svg>`;
}

function renderChalkMiniBadge(state: MatchState, playerIndex: number, localSeat: number): string {
  const chalkOn = state.matchMode === 'practice' ? !state.autoChalk : isChalkMechanismEnabled(state);
  if (!chalkOn || playerIndex !== localSeat) return '';
  const charges = Math.max(0, Math.floor(state.players[playerIndex]?.chalkCharges ?? INITIAL_CHALK_CHARGES));
  const empty = charges <= 0;
  const title = empty ? 'Hết lơ — Bấm Bôi lơ (K)' : `Còn ${charges} lượt lơ an toàn`;
  return `<span class="hud-chalk-mini ${empty ? 'is-empty' : ''}" title="${title}" aria-label="${title}">${chalkCubeSvgHTML()}<b>${charges}</b></span>`;
}

const API_BASE = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ||
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BACKEND_ORIGIN ||
  ''
)
  .trim()
  .replace(/\/+$/, '');

function buildHallWsUrl(pathWithQuery: string): string {
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}${pathWithQuery}`;
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${pathWithQuery}`;
}

function escHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function defaultHallTables(hallId: HallId): HallTableSummary[] {
  const def = HALL_CATALOG.find((h) => h.id === hallId) ?? HALL_CATALOG[0];
  return def.tableCodes.map((roomCode, index) => ({
    index,
    roomCode,
    gameMode: def.defaultModes[index],
    assistLevel: 'short',
    targetScore: 12,
    chalkEnabled: true,
    status: 'empty',
    players: [],
    maxPlayers: 2,
    spectators: 0,
    activePlayerIndex: 0,
  }));
}

function renderMiniPoolBall(id: number): string {
  const col = TOURNAMENT_POOL_BALL_COLORS[id] || '#fafafa';
  const cls = id === 8 ? 'is-eight' : id >= 9 ? 'is-stripe' : 'is-solid';
  return `<span class="pocketed-ball is-mini ${cls}" style="--ball-col:${col};" title="Bi ${id}">${id}</span>`;
}

function renderHallPlayerScoreCard(
  state: MatchState,
  player: PlayerProfile,
  balls: BallState[],
  localSeat: number
): string {
  const isActive = state.activePlayerIndex === player.index;
  const isPractice = state.matchMode === 'practice';
  const mode = state.gameMode;
  const safeName = escHtml(player.name);
  const nameHtml = `<span class="hud-name" title="${safeName}"><span class="hud-name-text">${safeName}</span></span>`;
  const chalkMini = renderChalkMiniBadge(state, player.index, localSeat);

  if (mode === 'carom3c' || mode === 'libre') {
    const cueMeta =
      player.index === 0
        ? { cls: 'is-white', label: 'Bi cái trắng' }
        : { cls: 'is-yellow', label: 'Bi cái vàng' };
    return `
      <div class="hud-player-card ${isActive ? 'is-active' : ''}">
        <div class="hud-player-top">
          <span class="hud-ball-dot ${cueMeta.cls}" title="${cueMeta.label}" aria-label="${cueMeta.label}"></span>
          ${nameHtml}
          ${chalkMini}
          <span class="hud-score">${player.score}</span>
        </div>
      </div>
    `;
  }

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
          ${chalkMini}
          ${groupBadge}
        </div>
        <div class="hud-player-balls" aria-label="Bi nhóm của ${safeName} đã vào lỗ">
          ${
            groupIds.length > 0
              ? groupIds.map((id) => renderMiniPoolBall(id)).join('')
              : `<span class="hud-balls-empty">${emptyLabel}</span>`
          }
        </div>
      </div>
    `;
  }

  const ownPotted = isPractice
    ? balls
        .filter((b) => b.pocketed && b.id >= 1 && b.id <= 9)
        .map((b) => b.id)
        .sort((a, b) => a - b)
    : (player.pottedBalls ?? []).filter((id) => balls.some((b) => b.id === id && b.pocketed));

  return `
    <div class="hud-player-card is-pool ${isActive ? 'is-active' : ''}">
      <div class="hud-player-head">
        ${nameHtml}
        ${chalkMini}
      </div>
      <div class="hud-player-balls" aria-label="Bi do ${safeName} đánh vào lỗ">
        ${
          ownPotted.length > 0
            ? ownPotted.map((id) => renderMiniPoolBall(id)).join('')
            : '<span class="hud-balls-empty">Chưa ăn bi</span>'
        }
      </div>
    </div>
  `;
}

export class HallSession {
  readonly dispose: () => void;

  constructor(opts: HallSessionOptions) {
    const { assets, inventory, onExit } = opts;
    const loader = new AssetLoader();
    let isDesktop =
      typeof window !== 'undefined' &&
      !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') &&
      window.matchMedia('(any-pointer: fine)').matches;

    // Load persisted HUD opacity & audio preferences (shared 1:1 with GameHUD)
    let bgmVolumePct = Math.round((opts.audioControls?.getBgmVolume() ?? 0.38) * 100);
    let sfxVolumePct = Math.round((opts.audioControls?.getSfxVolume() ?? 0.85) * 100);
    let lastNonZeroBgm = Math.max(20, bgmVolumePct || 38);
    let lastNonZeroSfx = Math.max(25, sfxVolumePct || 85);
    let hudTransparencyPct = 0;
    try {
      const savedTrans = localStorage.getItem('bida3d_hud_transparency_pct');
      if (savedTrans !== null && Number.isFinite(Number(savedTrans))) {
        hudTransparencyPct = Math.max(0, Math.min(85, Math.round(Number(savedTrans))));
      }
    } catch {
      // ignore
    }

    // Use a regular div (NOT <dialog>.showModal() top-layer!) so .rotate-overlay (z-index: 100000)
    // locks portrait orientation identically to the main Gitro game.
    const root = document.createElement('div');
    root.className = 'hall-tour is-live-hall';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', 'Sảnh lớn Gitro');
    root.innerHTML = `
      <div class="ht-labels" aria-hidden="true"></div>

      <!-- Free-Walk Topbar (hidden while seated at a table) -->
      <div class="ht-topbar">
        <div class="ht-top-left">
          <button type="button" class="ht-back" aria-label="Rời sảnh">←</button>
          <span class="ht-hall-label"></span>
        </div>
        <div class="ht-top-right">
          <button type="button" class="ht-ico-btn" data-act="cam" title="Đổi góc nhìn 1 / 3 (V)">3P</button>
          <button type="button" class="ht-ico-btn" data-act="chat" title="Chat sảnh (Enter)">Chat<b class="ht-chat-dot" hidden>0</b></button>
        </div>
      </div>

      <!-- Native Gitro In-Table Play HUD (visible when seated at one of the 4 tables) -->
      <div class="ht-match-top" hidden>
        <div class="hud-top-spacer" aria-hidden="true"></div>
        <div class="hud-center-stack" data-hud-slot="scorebar">
          <section class="hud-scorebar hud-interactive" data-play-score aria-label="Bảng điểm người chơi"></section>
          <div class="hud-turn-timer" data-shot-clock hidden role="timer" aria-label="Thời gian lượt đánh">
            <div class="hud-turn-timer-track"><div class="hud-turn-timer-fill" data-shot-clock-fill style="width:100%;"></div></div>
            <span class="hud-turn-timer-val" data-shot-clock-val>45s</span>
          </div>
          <div class="ht-table-submeta" data-play-submeta></div>
          <div class="hud-place-pill" data-play-place-pill hidden></div>
          <div class="ht-play-banner" hidden></div>
        </div>
        <div class="hud-tools hud-interactive" data-hud-slot="tools" role="toolbar" aria-label="Công cụ bàn đấu">
          <button type="button" class="ht-table-cfg-btn" data-play-act="board" title="Chỉnh kiểu bàn hoặc hô kèo" hidden>Bàn</button>
          <button type="button" class="hud-icon-btn hud-chat-btn" data-play-act="chat" data-hud-slot="chatBtn" title="Chat sảnh & bàn (Enter)" aria-label="Mở chat">
            <i data-lucide="message-circle" aria-hidden="true"></i>
            <span class="hud-chat-unread" data-match-chat-unread hidden>0</span>
          </button>
          <button type="button" class="hud-icon-btn" data-play-act="menu" title="Cài đặt (Esc)" aria-label="Mở cài đặt bàn đấu">
            <i data-lucide="menu" aria-hidden="true"></i>
          </button>
        </div>
      </div>

      <div class="hud-combo-host ht-combo-host" data-combo-host aria-hidden="true"></div>

      <div class="ht-callout-banner" hidden></div>

      <!-- PC Translucent Left-Center Key Hints (identical to main game) -->
      <aside class="hud-pc-hints ht-pc-hints" data-pc-hints ${isDesktop ? '' : 'hidden'} aria-label="Phím tắt máy tính"></aside>

      <!-- Bottom-Left Dock: Native Emote Menu, Smiley Icon, Mobile Walk-Away Icon, Ball-in-Hand Actions, Joystick -->
      <div class="ht-bottom-left hud-dock-left">
        <div class="hud-emote-menu ht-emote-menu" hidden role="menu" aria-label="Hành động biểu cảm"></div>
        <div class="hud-left-actions ht-left-actions">
          <button type="button" class="hud-emote-btn ht-emote-btn" data-hud-slot="emote" ${isDesktop ? 'hidden' : ''} aria-label="Biểu cảm nhân vật" aria-expanded="false" title="Biểu cảm">
            <i data-lucide="smile" aria-hidden="true"></i>
          </button>
          <button type="button" class="hud-emote-btn ht-walk-toggle-btn" data-play-act="walk" hidden aria-label="Rời vị trí đi xung quanh" title="Rời vị trí để đi xung quanh bàn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="13" cy="4.5" r="1.8"></circle>
              <path d="M10.5 21l2.2-6.2 2.8 2.2v4"></path>
              <path d="M8.5 13.5l2.5-3.2 3.2.8 2.3 2.4"></path>
              <path d="M11 10.3l-1.5 5.2-3 2"></path>
            </svg>
          </button>
          <button type="button" class="hud-topview-btn is-confirm" data-play-act="confirm-ball" hidden title="Chốt vị trí đặt bi (C)">
            <i data-lucide="check" aria-hidden="true"></i>
            <span>Chốt bi<span class="hide-kbd"> (C)</span></span>
          </button>
          <button type="button" class="hud-topview-btn" data-play-act="topview" hidden title="Góc nhìn từ trên cao (B)" aria-pressed="false">
            <i data-lucide="scan" aria-hidden="true"></i>
            <span data-topview-label>Góc trên</span>
          </button>
        </div>
        <div class="ht-pad" data-hud-slot="joystick"><i></i></div>
      </div>

      <!-- Bottom-Right Dock: Chalk Prompt + Spin Feedback + Enter-Aim CTA + Native Gitro Shot Dock -->
      <div class="ht-bottom-right hud-dock-right">
        <button type="button" class="hud-chalk-prompt hud-interactive" data-play-act="chalk" data-hud-slot="chalkBtn" hidden aria-label="Bôi lơ đầu cơ" title="Bôi lơ (K)">
          ${chalkCubeSvgHTML()}<span>Bôi lơ</span><kbd class="hide-kbd">K</kbd>
        </button>
        <div class="hud-chalk-spin" data-chalk-spin hidden aria-hidden="true">${chalkCubeSvgHTML()}</div>
        <button type="button" class="hud-shoot-btn" data-play-act="enter-aim" data-hud-slot="enterAim" hidden>
          <i data-lucide="crosshair" aria-hidden="true"></i>
          <span>Ngắm cơ<span class="hide-kbd"> (F)</span></span>
        </button>
        <div class="hud-shot-dock" data-shot-dock hidden aria-label="Điều khiển cú đánh">
          <div class="cue-ball-face" data-tip-face data-hud-slot="cueFace" title="Điểm chạm đầu cơ (nhấp đúp để về tâm)" aria-label="Chọn điểm chạm đầu cơ trên bi cái">
            <span class="cue-axis-h" aria-hidden="true"></span>
            <span class="cue-axis-v" aria-hidden="true"></span>
            <div class="cue-tip-dot" data-tip-dot style="left:50%;top:50%;"></div>
          </div>
          <button type="button" class="hud-charge-bar" data-power-bar data-hud-slot="power" aria-label="Nhấn giữ để nạp lực và thả tay để đánh">
            <span class="hud-charge-fill" data-power-fill style="width:0%;"></span>
            <span class="hud-charge-content">
              <span class="hud-charge-label" data-power-label>Giữ để nạp lực</span>
              <span class="hud-charge-pct" data-power-pct></span>
            </span>
          </button>
        </div>
      </div>

      <!-- Single Contextual Action Button (Scoreboard / Table / Bar Stool / Wall Sofa / Cue Rack) -->
      <button type="button" class="ht-use" data-hud-slot="sofaBtn" hidden></button>

      <!-- Game Over Overlay (1v1 Table Finished) -->
      <div class="gameover-card ht-play-over" hidden role="dialog" aria-modal="true" aria-label="Kết thúc ván đấu">
        <div class="gameover-box">
          <h2 class="gameover-title" data-over-title>Kết thúc ván</h2>
          <p class="gameover-reason" data-over-reason></p>
          <div class="gameover-rewards" data-over-rewards hidden></div>
          <div class="gameover-actions">
            <button type="button" class="btn-gitro-gold" data-play-act="rematch">Đánh ván mới</button>
            <button type="button" class="btn-gitro-ghost" data-play-act="leave">Rời bàn</button>
          </div>
        </div>
      </div>

      <!-- Native Gitro 3-Bar Settings Dialog (BGM, SFX, HUD Opacity, Aim View 1P/3P, Scoreboard, Leave Table) -->
      <div class="hud-settings-backdrop ht-settings-backdrop" hidden role="dialog" aria-modal="true" aria-label="Cài đặt bàn đấu">
        <div class="hud-settings-dialog ht-settings-dialog">
          <div class="hud-settings-head">
            <h2 class="hud-settings-title">Cài đặt</h2>
            <button type="button" class="hud-settings-close" data-close-settings aria-label="Đóng cài đặt">
              <i data-lucide="x" aria-hidden="true"></i>
            </button>
          </div>
          <div class="hud-settings-list ht-settings-list">
            <div class="hud-settings-field">
              <div class="hud-settings-field-head">
                <button type="button" class="hud-settings-vol-btn" data-set-bgm-mute title="Tắt / bật nhạc nền">
                  <span class="hud-settings-ico" data-bgm-ico><i data-lucide="music" aria-hidden="true"></i></span>
                  <span>Nhạc nền</span>
                </button>
                <span class="hud-settings-val" data-bgm-val>${bgmVolumePct}%</span>
              </div>
              <input type="range" class="hud-range" data-bgm-slider min="0" max="100" step="1" value="${bgmVolumePct}" aria-label="Âm lượng nhạc nền" />
            </div>

            <div class="hud-settings-field">
              <div class="hud-settings-field-head">
                <button type="button" class="hud-settings-vol-btn" data-set-sfx-mute title="Tắt / bật âm thanh">
                  <span class="hud-settings-ico" data-sfx-ico><i data-lucide="volume-2" aria-hidden="true"></i></span>
                  <span>Âm thanh</span>
                </button>
                <span class="hud-settings-val" data-sfx-val>${sfxVolumePct}%</span>
              </div>
              <input type="range" class="hud-range" data-sfx-slider min="0" max="100" step="1" value="${sfxVolumePct}" aria-label="Âm lượng hiệu ứng" />
            </div>

            <div class="hud-settings-field">
              <div class="hud-settings-field-head">
                <span class="hud-settings-btn-left">
                  <i data-lucide="eye" aria-hidden="true"></i>
                  <span>Độ trong suốt HUD</span>
                </span>
                <span class="hud-settings-val" data-opacity-val>${hudTransparencyPct}%</span>
              </div>
              <input type="range" class="hud-range" data-opacity-slider min="0" max="85" step="1" value="${hudTransparencyPct}" aria-label="Độ trong suốt HUD" />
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

            <button type="button" class="hud-settings-btn" data-set-aim-cam>
              <span class="hud-settings-btn-left">
                <i data-lucide="sliders-horizontal" aria-hidden="true"></i>
                <span>Góc ngắm cơ</span>
              </span>
              <span class="hud-settings-state is-on" data-aim-cam-val>1P Pro</span>
            </button>

            <button type="button" class="hud-settings-btn" data-set-layout>
              <span class="hud-settings-btn-left">
                <i data-lucide="sliders-horizontal" aria-hidden="true"></i>
                <span>Chỉnh bố cục nút</span>
              </span>
            </button>

            <button type="button" class="hud-settings-btn" data-set-open-board>
              <span class="hud-settings-btn-left">
                <i data-lucide="scan" aria-hidden="true"></i>
                <span>Bảng điểm &amp; Kiểu bàn</span>
              </span>
            </button>

            <button type="button" class="hud-settings-btn is-danger" data-play-act="leave">
              <span class="hud-settings-btn-left">
                <i data-lucide="log-out" aria-hidden="true"></i>
                <span>Rời bàn về sảnh</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- Hall & Table Chat Panel -->
      <section class="ht-chat" hidden aria-label="Chat sảnh">
        <header><span>Chat sảnh &amp; bàn</span><button type="button" data-close-chat aria-label="Đóng chat">×</button></header>
        <div class="ht-chat-log"></div>
        <form class="ht-chat-form" autocomplete="off">
          <input type="text" maxlength="60" placeholder="Nhắn trong sảnh (hiện trên đầu)…" />
          <button type="submit">Gửi</button>
        </form>
      </section>

      <!-- Diegetic Table Scoreboard Modal -->
      <div class="ht-board-backdrop" hidden>
        <section class="ht-board" aria-label="Bảng điểm bàn bida">
          <header><strong data-board-title>Bàn 01</strong><button type="button" data-close-board aria-label="Đóng bảng điểm">×</button></header>
          <div class="ht-board-body"></div>
        </section>
      </div>

      <!-- Cue Rack Closet -->
      <section class="ht-closet" aria-label="Tủ cơ" hidden>
        <header>Tủ cơ<button type="button" aria-label="Đóng tủ cơ">×</button></header>
        <div class="ht-list"></div><output aria-live="polite"></output><button type="button" class="ht-equip"></button>
      </section>
    `;

    const labelsLayer = root.querySelector<HTMLElement>('.ht-labels')!;
    const topbarEl = root.querySelector<HTMLElement>('.ht-topbar')!;
    const backBtn = root.querySelector<HTMLButtonElement>('.ht-back')!;
    const hallLabel = root.querySelector<HTMLElement>('.ht-hall-label')!;
    const camBtn = root.querySelector<HTMLButtonElement>('[data-act="cam"]')!;
    const chatBtn = root.querySelector<HTMLButtonElement>('[data-act="chat"]')!;
    const chatDot = chatBtn.querySelector<HTMLElement>('.ht-chat-dot')!;

    const matchTopEl = root.querySelector<HTMLElement>('.ht-match-top')!;
    const playScoreEl = root.querySelector<HTMLElement>('[data-play-score]')!;
    const shotClockEl = root.querySelector<HTMLElement>('[data-shot-clock]')!;
    const shotClockFillEl = root.querySelector<HTMLElement>('[data-shot-clock-fill]')!;
    const shotClockValEl = root.querySelector<HTMLElement>('[data-shot-clock-val]')!;
    const playSubmetaEl = root.querySelector<HTMLElement>('[data-play-submeta]')!;
    const playPlacePillEl = root.querySelector<HTMLElement>('[data-play-place-pill]')!;
    const playBannerEl = root.querySelector<HTMLElement>('.ht-play-banner')!;
    const playBoardBtn = root.querySelector<HTMLButtonElement>('[data-play-act="board"]')!;
    const matchChatBtn = root.querySelector<HTMLButtonElement>('[data-play-act="chat"]')!;
    const matchChatUnreadEl = root.querySelector<HTMLElement>('[data-match-chat-unread]')!;
    const playMenuBtn = root.querySelector<HTMLButtonElement>('[data-play-act="menu"]')!;
    const playWalkBtn = root.querySelector<HTMLButtonElement>('[data-play-act="walk"]')!;
    const playChalkBtn = root.querySelector<HTMLButtonElement>('[data-play-act="chalk"]')!;
    const chalkSpinEl = root.querySelector<HTMLElement>('[data-chalk-spin]')!;
    const playEnterAimBtn = root.querySelector<HTMLButtonElement>('[data-play-act="enter-aim"]')!;
    const playLeaveBtns = root.querySelectorAll<HTMLButtonElement>('[data-play-act="leave"]');
    const playRematchBtn = root.querySelector<HTMLButtonElement>('[data-play-act="rematch"]')!;
    const confirmBallBtn = root.querySelector<HTMLButtonElement>('[data-play-act="confirm-ball"]')!;
    const topViewBtn = root.querySelector<HTMLButtonElement>('[data-play-act="topview"]')!;
    const topViewLabelEl = root.querySelector<HTMLElement>('[data-topview-label]')!;

    const shotDockEl = root.querySelector<HTMLElement>('[data-shot-dock]')!;
    const tipFaceEl = root.querySelector<HTMLElement>('[data-tip-face]')!;
    const tipDotEl = root.querySelector<HTMLElement>('[data-tip-dot]')!;
    const powerBarEl = root.querySelector<HTMLButtonElement>('[data-power-bar]')!;
    const powerFillEl = root.querySelector<HTMLElement>('[data-power-fill]')!;
    const powerLabelEl = root.querySelector<HTMLElement>('[data-power-label]')!;
    const powerPctEl = root.querySelector<HTMLElement>('[data-power-pct]')!;
    const comboHostEl = root.querySelector<HTMLElement>('[data-combo-host]')!;

    const playOverEl = root.querySelector<HTMLElement>('.ht-play-over')!;
    const overTitleEl = root.querySelector<HTMLElement>('[data-over-title]')!;
    const overReasonEl = root.querySelector<HTMLElement>('[data-over-reason]')!;
    const overRewardsEl = root.querySelector<HTMLElement>('[data-over-rewards]')!;
    const calloutBanner = root.querySelector<HTMLElement>('.ht-callout-banner')!;
    const pcHintsEl = root.querySelector<HTMLElement>('[data-pc-hints]')!;
    const useBtn = root.querySelector<HTMLButtonElement>('.ht-use')!;
    const padEl = root.querySelector<HTMLElement>('.ht-pad')!;
    const knobEl = padEl.querySelector<HTMLElement>('i')!;
    const emoteBtn = root.querySelector<HTMLButtonElement>('.ht-emote-btn')!;
    const emoteMenuEl = root.querySelector<HTMLElement>('.ht-emote-menu')!;

    const settingsBackdrop = root.querySelector<HTMLElement>('.ht-settings-backdrop')!;
    const bgmSlider = root.querySelector<HTMLInputElement>('[data-bgm-slider]')!;
    const sfxSlider = root.querySelector<HTMLInputElement>('[data-sfx-slider]')!;
    const opacitySlider = root.querySelector<HTMLInputElement>('[data-opacity-slider]')!;
    const bgmValEl = root.querySelector<HTMLElement>('[data-bgm-val]')!;
    const sfxValEl = root.querySelector<HTMLElement>('[data-sfx-val]')!;
    const opacityValEl = root.querySelector<HTMLElement>('[data-opacity-val]')!;
    const bgmIcoEl = root.querySelector<HTMLElement>('[data-bgm-ico]')!;
    const sfxIcoEl = root.querySelector<HTMLElement>('[data-sfx-ico]')!;
    const aimCamValEl = root.querySelector<HTMLElement>('[data-aim-cam-val]')!;

    const chatSection = root.querySelector<HTMLElement>('.ht-chat')!;
    const chatLogEl = chatSection.querySelector<HTMLElement>('.ht-chat-log')!;
    const chatForm = chatSection.querySelector<HTMLFormElement>('.ht-chat-form')!;
    const chatInput = chatForm.querySelector<HTMLInputElement>('input')!;
    const boardBackdrop = root.querySelector<HTMLElement>('.ht-board-backdrop')!;
    const boardSection = root.querySelector<HTMLElement>('.ht-board')!;
    const boardTitleEl = boardSection.querySelector<HTMLElement>('[data-board-title]')!;
    const boardBodyEl = boardSection.querySelector<HTMLElement>('.ht-board-body')!;
    const closetEl = root.querySelector<HTMLElement>('.ht-closet')!;
    const listEl = closetEl.querySelector<HTMLElement>('.ht-list')!;
    const closetStatus = closetEl.querySelector('output')!;
    const equipBtn = closetEl.querySelector<HTMLButtonElement>('.ht-equip')!;

    const deviceTier = getDeviceTier();
    let gfx: GraphicsSettings = loadGraphicsSettings();
    let hallQualityScale = 1.0;
    let hallFrameDtAccum = 0;
    let hallFrameCount = 0;
    let hallQualityCooldown = 0;
    const camForward = new T.Vector3();
    const toRem = new T.Vector3();
    const renderer = new T.WebGLRenderer({
      antialias: gfx.antialias,
      powerPreference: gfx.preset === 'low' || deviceTier.lowEnd ? 'default' : 'high-performance',
    });
    const aaPass = TableBloom.create(renderer, gfx.preset === 'ultra', gfx.antialias, false);
    const unsubGfx = onGraphicsSettingsChange((next) => {
      gfx = next;
      hallQualityScale = 1.0;
      resize();
    });
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const canvas = renderer.domElement;
    root.prepend(canvas);
    const camera = new T.PerspectiveCamera(62, 1, 0.05, 55);
    const raycaster = new T.Raycaster();
    const ndc = new T.Vector2();
    const projV = new T.Vector3();
    const eyeTarget = new T.Vector3();
    const smoothCamLook = new T.Vector3();
    let smoothCamLookInit = false;
    let smoothAimZoom = 1.0;
    const bedPlane = new T.Plane(new T.Vector3(0, 1, 0), -0.8);
    const planeHit = new T.Vector3();

    const abort = new AbortController();
    const sigOpts = { signal: abort.signal };
    const keys = new Set<string>();

    let disposed = false;
    const hall: Hall = halls.find((h) => h.id === opts.initialHallId) ?? halls[0];
    let room: ReturnType<typeof buildHall> | undefined;
    let display: ReturnType<typeof createRackDisplay> | undefined;
    let tablePlay: HallTablePlay | undefined;
    let ws: WebSocket | null = null;
    let wsPingTimer: number | null = null;
    let wsReconnectTimer: number | null = null;
    let lastWsActivityAt = 0;
    let activeHallTables: HallTableSummary[] = defaultHallTables(hall.id as HallId);

    // Local avatar state
    let localRig: ChampionRig | null = null;
    let localRigCue: CueId = normalizeCueId(opts.profile.cue);
    let localEmote: { id: EmoteId; time: number; duration: number } | null = null;
    let localBubbleUntil = 0;
    const localBubbleEl = document.createElement('div');
    localBubbleEl.className = 'ht-bubble';
    localBubbleEl.hidden = true;
    labelsLayer.appendChild(localBubbleEl);

    const remotes = new Map<string, RemoteHallAvatar>();
    const chatMessages: HallChatMsg[] = [];
    let unreadChat = 0;
    let chatOpen = false;
    let settingsOpen = false;
    let emoteMenuOpen = false;
    let openBoardIdx: number | null = null;
    let calloutHideTimer: number | null = null;
    let comboHideTimer: number | null = null;
    let chalkSpinHideTimer: number | null = null;
    let chatFocusTimer: number | null = null;
    let lastOverlayCloseAt = 0;
    let isDraggingCueBall = false;
    let placeGrabOffsetX = 0;
    let placeGrabOffsetZ = 0;

    // Camera, seating, and PC Pointer Lock state
    let thirdPerson = true; // Hall free-walk camera (3P default so player sees avatar & cue)
    let aimThirdPerson = false; // Table aim camera (Pro 1P default, matching main Gitro match!)
    let cursorUnlocked = false;
    let intentionalPointerUnlock = false;
    let lastPointerLockEscAt = 0;
    let lockedMouseCharging = false;

    let pos: Point = { x: 0, z: 0 };
    let avatarYaw = 0;
    let camYaw = 0;
    let camPitch = -0.22;
    let walkSpeed = 0;
    let seatChairIdx = -1;
    let nearChairIdx = -1;
    let nearScoreboardIdx = -1;
    let nearTableIdx = -1;
    let nearbyRack: Rack | undefined;
    let activePromptRack: Rack | undefined;
    let activeRack: Rack | undefined;
    let interactHitGroup: T.Group | null = null;
    let interactHitMeshes: T.Mesh[] = [];
    let interactHitMat: T.MeshBasicMaterial | null = null;
    let selectedCue: CueId = inventory.equipped();
    let savingCue = false;

    let joyX = 0;
    let joyZ = 0;
    let lookId = -1;
    let padId = -1;
    let powerPtrId = -1;
    let tipPtrId = -1;
    let mx = 0;
    let my = 0;
    let downX = 0;
    let downY = 0;
    const touchPointers = new Map<number, { x: number; y: number }>();
    let pinchPrevDist: number | null = null;

    let lastPoseSentAt = 0;
    let lastSentX = NaN;
    let lastSentZ = NaN;
    let lastSentYaw = NaN;
    let lastSentSpeed = NaN;
    let lastSentChair = -2;
    let lastSentAimTable = -2;
    let lastSentAimAngle = NaN;
    let lastSentElev = NaN;
    let lastSentPull = NaN;
    let lastSentTipX = NaN;
    let lastSentTipY = NaN;
    let lastFrameAt = performance.now();
    let rafId = 0;
    let simTime = 0;
    let lastHallReward: CasualSettleEntry | null = null;
    let resizeTimers: number[] = [];

    function renderIcons() {
      createIcons({ icons: HALL_ICONS });
    }

    function applyHudOpacityVar() {
      const opacity = Math.max(0.15, Math.min(1, 1 - hudTransparencyPct / 100));
      root.style.setProperty('--hud-opacity', opacity.toFixed(2));
    }

    function syncRangeVisual(el: HTMLInputElement) {
      const min = Number(el.min || 0);
      const max = Number(el.max || 100);
      const pct = max > min ? ((el.valueAsNumber - min) * 100) / (max - min) : 0;
      el.style.setProperty('--slider-progress', `${pct}%`);
      el.style.setProperty('--attr-min', el.min || '0');
      el.style.setProperty('--attr-max', el.max || '100');
      el.style.setProperty('--control-value', el.value);
    }

    function syncAudioSettingsUi() {
      bgmSlider.value = String(bgmVolumePct);
      sfxSlider.value = String(sfxVolumePct);
      opacitySlider.value = String(hudTransparencyPct);
      syncRangeVisual(bgmSlider);
      syncRangeVisual(sfxSlider);
      syncRangeVisual(opacitySlider);
      bgmValEl.textContent = `${bgmVolumePct}%`;
      sfxValEl.textContent = `${sfxVolumePct}%`;
      opacityValEl.textContent = `${hudTransparencyPct}%`;
      bgmIcoEl.innerHTML = `<i data-lucide="${bgmVolumePct <= 0 ? 'volume-x' : 'music'}" aria-hidden="true"></i>`;
      sfxIcoEl.innerHTML = `<i data-lucide="${sfxVolumePct <= 0 ? 'volume-x' : 'volume-2'}" aria-hidden="true"></i>`;
      aimCamValEl.textContent = aimThirdPerson ? '3P Vai' : '1P Pro';
      aimCamValEl.className = `hud-settings-state ${aimThirdPerson ? 'is-off' : 'is-on'}`;
      renderIcons();
    }

    /**
     * Exact sitting geometry for Bar Stools (cushion top y=0.706m -> offset +0.30m)
     * and 3-seat Wall Sofas (cushion top y=0.512m -> offset +0.10m, facing perpendicular out into hall).
     * Total slots per hall: hongvan 5+8*3=29, lamdien/moccang 5+6*3=23 (all <= 32 protocol limit).
     */
    function getAllChairSpots(): HallChairSpot[] {
      const out: HallChairSpot[] = [];
      for (const s of hall.stools) {
        out.push({
          kind: 'stool',
          x: s.x,
          z: s.z - 0.02,
          y: 0.3,
          yaw: 0, // Champion local forward -Z faces north directly into the bar counter
          standX: s.x,
          standZ: s.z + 0.78,
        });
      }
      for (const seat of hall.seats) {
        const side = Math.abs(seat.x) > hall.width / 2 - 1;
        const rot = side ? (-Math.sign(seat.x) * Math.PI) / 2 : seat.z > 0 ? Math.PI : 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        // Champion local forward is -Z; sofa front normal is (sin(rot), cos(rot)) => yaw = rot + Math.PI
        const yaw = rot + Math.PI;
        for (const lateral of [-0.675, 0, 0.675]) {
          out.push({
            kind: 'sofa',
            x: seat.x + lateral * cos + 0.16 * sin,
            z: seat.z - lateral * sin + 0.16 * cos,
            y: 0.1,
            yaw,
            standX: seat.x + lateral * cos + 0.96 * sin,
            standZ: seat.z - lateral * sin + 0.96 * cos,
          });
        }
      }
      return out;
    }

    let hallChairs: HallChairSpot[] = getAllChairSpots();

    function standUpFromChair() {
      if (seatChairIdx < 0) return;
      const ch = hallChairs[seatChairIdx];
      seatChairIdx = -1;
      if (ch) {
        pos.x = ch.standX;
        pos.z = ch.standZ;
        move(hall, pos, 0, 0);
        avatarYaw = ch.yaw;
      }
    }

    function chairOccupied(index: number) {
      for (const other of remotes.values()) if (other.seatChair === index) return true;
      return false;
    }

    function sitOnChair(chairIdx: number) {
      if (seatChairIdx === chairIdx) {
        standUpFromChair();
        opts.onUiClick?.('back');
        return;
      }
      const ch = hallChairs[chairIdx];
      if (!ch || chairOccupied(chairIdx)) return;
      seatChairIdx = chairIdx;
      pos.x = ch.x;
      pos.z = ch.z;
      localEmote = null;
      if (ch.kind === 'stool') {
        avatarYaw = 0;
        camYaw = 0;
        camPitch = thirdPerson ? -0.16 : -0.06;
      } else {
        avatarYaw = ch.yaw;
        camYaw = thirdPerson ? ch.yaw + Math.PI - 0.52 : ch.yaw;
        camPitch = thirdPerson ? -0.18 : -0.08;
      }
      opts.onUiClick?.('confirm');
    }

    function isOverlayBlockingCamera(): boolean {
      return Boolean(
        activeRack ||
          openBoardIdx !== null ||
          chatOpen ||
          settingsOpen ||
          isHudLayoutEditorOpen() ||
          tablePlay?.matchState?.gameOver
      );
    }

    function shouldCapturePointer(): boolean {
      if (!isDesktop || cursorUnlocked) return false;
      if (isOverlayBlockingCamera()) return false;
      if (tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.matchState?.ballInHand && tablePlay.canLocalShoot()) {
        return false;
      }
      return true;
    }

    function syncCanvasCursorStyle() {
      if (document.pointerLockElement === canvas) {
        canvas.style.cursor = 'none';
      } else if (shouldCapturePointer()) {
        canvas.style.cursor = 'crosshair';
      } else {
        canvas.style.cursor = 'grab';
      }
    }

    function requestCameraPointerLock() {
      if (!shouldCapturePointer()) {
        syncCanvasCursorStyle();
        return;
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      syncCanvasCursorStyle();
      if (document.pointerLockElement === canvas) return;
      try {
        const res = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        res?.catch?.(() => {});
      } catch {
        // ignore
      }
    }

    function exitPointerLock() {
      intentionalPointerUnlock = true;
      if (document.pointerLockElement === canvas) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      syncCanvasCursorStyle();
    }

    function syncPointerLockState() {
      if (shouldCapturePointer()) {
        syncCanvasCursorStyle();
      } else {
        exitPointerLock();
      }
    }

    function setCursorUnlocked(unlocked: boolean, fromUserGesture = false) {
      cursorUnlocked = unlocked;
      if (unlocked) {
        if (lockedMouseCharging) {
          lockedMouseCharging = false;
          tablePlay?.cancelCharge();
          syncPowerVisual();
        }
        lookId = -1;
        exitPointerLock();
      } else if (fromUserGesture) {
        requestCameraPointerLock();
      } else {
        syncCanvasCursorStyle();
      }
      syncPcHints();
    }

    function clearAllInputs() {
      keys.clear();
      joyX = joyZ = 0;
      knobEl.style.transform = '';
      lookId = -1;
      padId = -1;
      powerPtrId = -1;
      tipPtrId = -1;
      isDraggingCueBall = false;
      if (tablePlay) tablePlay.peekUp = false;
      touchPointers.clear();
      pinchPrevDist = null;
      lockedMouseCharging = false;
      tablePlay?.cancelCharge();
      syncPowerVisual();
    }

    function updateShotClockUi(secLeft: number | null) {
      if (secLeft === null) {
        shotClockEl.hidden = true;
        return;
      }
      shotClockEl.hidden = false;
      const sec = Math.max(0, secLeft);
      const pct = Math.max(0, Math.min(100, (sec / SHOT_CLOCK_MAX_SEC) * 100));
      shotClockFillEl.style.width = `${pct.toFixed(1)}%`;
      shotClockValEl.textContent = `${Math.ceil(sec)}s`;
      shotClockEl.classList.toggle('is-urgent', sec <= 10);
      shotClockEl.classList.toggle('is-critical', sec > 0 && sec <= 5);
    }

    function triggerChalkSpinUi() {
      if (chalkSpinHideTimer !== null) {
        window.clearTimeout(chalkSpinHideTimer);
        chalkSpinHideTimer = null;
      }
      playChalkBtn.hidden = true;
      chalkSpinEl.hidden = false;
      chalkSpinEl.classList.remove('is-spinning');
      void chalkSpinEl.offsetWidth;
      chalkSpinEl.classList.add('is-spinning');
      chalkSpinHideTimer = window.setTimeout(() => {
        chalkSpinHideTimer = null;
        chalkSpinEl.classList.remove('is-spinning');
        chalkSpinEl.hidden = true;
        syncPlayHud();
      }, 860);
    }

    function bindInstant(el: HTMLElement, fn: () => void) {
      let lastAt = 0;
      const fire = () => {
        const now = performance.now();
        if (now - lastAt < 220) return;
        lastAt = now;
        (document.activeElement as HTMLElement | null)?.blur?.();
        fn();
      };
      el.addEventListener(
        'pointerdown',
        (e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          fire();
        },
        sigOpts
      );
      el.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          if (e.detail === 0) fire();
        },
        sigOpts
      );
    }

    function sendHallWs(payload: Record<string, unknown>): boolean {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }

    function refreshHallLabel() {
      const capacity = opts.capacity || HALL_MAX_PLAYERS;
      hallLabel.textContent = hall.name + ' · ' + Math.min(capacity, 1 + remotes.size) + '/' + capacity;
    }

    function showCalloutBanner(text: string) {
      if (calloutHideTimer !== null) window.clearTimeout(calloutHideTimer);
      calloutBanner.textContent = text;
      calloutBanner.hidden = false;
      calloutHideTimer = window.setTimeout(() => {
        calloutBanner.hidden = true;
        calloutHideTimer = null;
      }, 5200);
    }

    function showCombo(count: number) {
      if (comboHideTimer !== null) {
        window.clearTimeout(comboHideTimer);
        comboHideTimer = null;
      }
      if (count < 1) {
        comboHostEl.classList.remove('is-visible');
        comboHostEl.innerHTML = '';
        return;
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
      comboHostEl.innerHTML = `<div class="hud-combo-badge combo-tier-${tier}" data-text="x${count}">${fxHtml}<span class="hud-combo-num">x${count}</span></div>`;
      comboHostEl.classList.add('is-visible');
      const holdMs = tier >= 4 ? 2200 : tier >= 3 ? 1900 : 1650;
      comboHideTimer = window.setTimeout(() => {
        comboHideTimer = null;
        comboHostEl.classList.remove('is-visible');
      }, holdMs);
    }

    function syncPcHints() {
      if (!isDesktop || chatOpen || settingsOpen || openBoardIdx !== null || activeRack || tablePlay?.matchState?.gameOver) {
        pcHintsEl.hidden = true;
        return;
      }
      pcHintsEl.hidden = false;
      const seated = Boolean(tablePlay?.isSeated());
      const ms = tablePlay?.matchState ?? null;
      const isAiming = Boolean(seated && tablePlay?.aimMode);
      const canShoot = Boolean(tablePlay?.canLocalShoot());

      if (seated && ms) {
        if (isAiming && canShoot && ms.ballInHand) {
          pcHintsEl.innerHTML = `
            <div class="hud-pc-hint-row"><kbd>Chuột</kbd><span>Kéo bi · Xoay góc</span></div>
            <div class="hud-pc-hint-row"><kbd>C</kbd><span>Chốt vị trí bi</span></div>
            <div class="hud-pc-hint-row"><kbd>B</kbd><span>${tablePlay?.placementTopView ? 'Góc ngắm 3D' : 'Góc trên bàn'}</span></div>
            <div class="hud-pc-hint-row"><kbd>F</kbd><span>Đi bộ</span></div>
            <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Cài đặt</span></div>
          `;
        } else if (isAiming) {
          pcHintsEl.innerHTML = `
            <div class="hud-pc-hint-row"><kbd>C</kbd><span>${cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'}</span></div>
            <div class="hud-pc-hint-row"><kbd>Space</kbd><span>Giữ lực · Nhả đánh</span></div>
            <div class="hud-pc-hint-row"><kbd>Q / Cuộn</kbd><span>Nhìn bàn · Zoom</span></div>
            <div class="hud-pc-hint-row"><kbd>K</kbd><span>Bôi lơ đầu cơ</span></div>
            <div class="hud-pc-hint-row"><kbd>F</kbd><span>Đi bộ quanh bàn</span></div>
            <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
            <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Cài đặt</span></div>
          `;
        } else {
          pcHintsEl.innerHTML = `
            <div class="hud-pc-hint-row"><kbd>C</kbd><span>${cursorUnlocked ? 'Ẩn chuột · Camera' : 'Hiện chuột · Dùng HUD'}</span></div>
            <div class="hud-pc-hint-row"><kbd>WASD</kbd><span>Đi quanh bàn</span></div>
            <div class="hud-pc-hint-row"><kbd>F</kbd><span>Ngắm cơ</span></div>
            <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm</span></div>
            <div class="hud-pc-hint-row"><kbd>Esc</kbd><span>Cài đặt</span></div>
          `;
        }
        return;
      }

      pcHintsEl.innerHTML = `
        <div class="hud-pc-hint-row"><kbd>C</kbd><span>${cursorUnlocked ? 'Ẩn chuột · Xoay camera' : 'Hiện chuột · Click HUD'}</span></div>
        <div class="hud-pc-hint-row"><kbd>WASD</kbd><span>Đi lại trong sảnh</span></div>
        <div class="hud-pc-hint-row"><kbd>E</kbd><span>Tương tác / Ngồi ghế</span></div>
        <div class="hud-pc-hint-row"><kbd>V</kbd><span>Đổi góc nhìn 1 / 3</span></div>
        <div class="hud-pc-hint-row"><kbd>F1–F5</kbd><span>Biểu cảm / Flex</span></div>
        <div class="hud-pc-hint-row"><kbd>Enter</kbd><span>Chat sảnh</span></div>
      `;
    }

    function syncPlayHud() {
      const seated = Boolean(tablePlay?.isSeated());
      const ms = tablePlay?.matchState ?? null;
      const tbl = seated && tablePlay ? activeHallTables[tablePlay.activeTableIndex] : null;
      const isAiming = Boolean(seated && tablePlay?.aimMode);
      const canShoot = Boolean(tablePlay?.canLocalShoot());
      const gameOver = Boolean(ms?.gameOver);

      topbarEl.hidden = seated;
      matchTopEl.hidden = !seated;

      // Mobile joystick visible only when walking & no blocking modal
      root.classList.toggle('is-touch-ui', !isDesktop);
      padEl.classList.toggle('is-hidden-aim', isDesktop || isAiming || settingsOpen || chatOpen || openBoardIdx !== null || Boolean(activeRack) || gameOver);
      // Mobile Emoji button visible on mobile in BOTH hall walk AND table play (just like native GameHUD!)
      emoteBtn.hidden = isDesktop || settingsOpen || chatOpen || openBoardIdx !== null || Boolean(activeRack) || gameOver;
      // Mobile Walking-Person button beside Emoji when seated & aiming (to step away & walk around table)
      playWalkBtn.hidden = isDesktop || !isAiming || gameOver || settingsOpen;

      // Bottom-right controls (exact GameHUD parity + Chalk prompt)
      playChalkBtn.hidden = !(seated && !gameOver && !settingsOpen && chalkSpinEl.hidden && tablePlay?.needsChalkPrompt(pos.x, pos.z));
      playEnterAimBtn.hidden = !(seated && !isAiming && canShoot && !gameOver);
      shotDockEl.hidden = !(isAiming && canShoot && !gameOver);

      // Ball-in-hand buttons (exact GameHUD parity)
      const showBallInHand = Boolean(isAiming && canShoot && ms?.ballInHand && !gameOver);
      confirmBallBtn.hidden = !showBallInHand;
      topViewBtn.hidden = !showBallInHand;
      topViewBtn.classList.toggle('is-on', Boolean(tablePlay?.placementTopView));
      topViewBtn.setAttribute('aria-pressed', String(Boolean(tablePlay?.placementTopView)));
      topViewLabelEl.textContent = tablePlay?.placementTopView ? 'Góc 3D' : 'Góc trên';

      if (!seated || !ms || !tbl) {
        playBannerEl.hidden = true;
        playPlacePillEl.hidden = true;
        playOverEl.hidden = true;
        shotClockEl.hidden = true;
        if (settingsOpen) setSettingsOpen(false);
        applyHudLayoutToRoot(root, getHudProfile(isDesktop));
        syncPcHints();
        syncPointerLockState();
        return;
      }

      const isSolo = tbl.status === 'solo' || ms.matchMode === 'practice';
      const modeLbl = MODE_LABELS[tbl.gameMode] || tbl.gameMode;
      const visiblePlayers = isSolo ? [ms.players[0]] : ms.players;
      playScoreEl.classList.toggle('is-practice', isSolo);
      playScoreEl.innerHTML = visiblePlayers
        .filter((pl): pl is PlayerProfile => Boolean(pl))
        .map(
          (pl, idx) =>
            `${idx > 0 ? '<span class="hud-score-div" aria-hidden="true"></span>' : ''}${renderHallPlayerScoreCard(
              ms,
              pl,
              tablePlay?.balls ?? [],
              tablePlay?.localSeat ?? 0
            )}`
        )
        .join('');

      updateShotClockUi(isSolo || gameOver ? null : tablePlay?.shotClockRemaining ?? null);
      playSubmetaEl.textContent = `Bàn 0${tbl.index + 1} · ${modeLbl}${isSolo ? ' · Tập 1 mình' : ''}`;
      playBoardBtn.hidden = !isSolo;
      matchChatBtn.classList.toggle('is-on', chatOpen);
      playMenuBtn.classList.toggle('is-on', settingsOpen);
      playMenuBtn.setAttribute('aria-expanded', String(settingsOpen));

      if (showBallInHand) {
        playPlacePillEl.textContent = isDesktop
          ? 'Kéo bi trắng · Nhấn C để chốt'
          : 'Kéo bi trắng · Chạm ngoài xoay góc';
        playPlacePillEl.hidden = false;
      } else {
        playPlacePillEl.hidden = true;
      }

      if (ms.statusBanner && !gameOver && !showBallInHand) {
        playBannerEl.textContent = ms.statusBanner;
        playBannerEl.hidden = false;
      } else {
        playBannerEl.hidden = true;
      }

      if (gameOver && !isSolo) {
        const winName =
          typeof ms.winnerIndex === 'number' ? ms.players[ms.winnerIndex]?.name || 'Cơ thủ' : 'Hòa';
        overTitleEl.textContent = `${winName} thắng`;
        overReasonEl.textContent = ms.winReason || '';
        if (lastHallReward && lastHallReward.coinsDelta > 0) {
          overRewardsEl.innerHTML = `<div class="reward-pills"><span class="reward-pill is-coin">+${lastHallReward.coinsDelta} Xu</span></div>`;
          overRewardsEl.hidden = false;
        } else if (lastHallReward?.pairCapped) {
          overRewardsEl.innerHTML = `<div class="reward-pills"><span class="reward-pill is-neutral">Đạt giới hạn thưởng 10 ván/4 giờ cùng đối thủ</span></div>`;
          overRewardsEl.hidden = false;
        } else {
          overRewardsEl.innerHTML = '';
          overRewardsEl.hidden = true;
        }
        playOverEl.hidden = false;
        exitPointerLock();
      } else {
        playOverEl.hidden = true;
      }

      updateTipDot();
      syncPowerVisual();
      applyHudLayoutToRoot(root, getHudProfile(isDesktop));
      syncPcHints();
      syncPointerLockState();
    }

    function updateTipDot() {
      if (!tablePlay) return;
      const px = 50 + (tablePlay.tipOffsetX / 0.85) * 38;
      const py = 50 - (tablePlay.tipOffsetY / 0.85) * 38;
      tipDotEl.style.left = `${px}%`;
      tipDotEl.style.top = `${py}%`;
    }

    function syncPowerVisual() {
      if (!tablePlay) return;
      const charging = tablePlay.isCharging;
      const pct = charging ? Math.round(tablePlay.chargePower * 100) : 0;
      powerBarEl.classList.toggle('is-charging', charging);
      powerFillEl.style.width = `${pct}%`;
      powerLabelEl.textContent = charging ? 'Thả để đánh' : 'Giữ để nạp lực';
      powerPctEl.textContent = charging ? `${pct}%` : '';
    }

    function setSettingsOpen(open: boolean) {
      settingsOpen = open;
      settingsBackdrop.hidden = !open;
      playMenuBtn.classList.toggle('is-on', open);
      playMenuBtn.setAttribute('aria-expanded', String(open));
      if (open) {
        if (emoteMenuOpen) closeEmoteMenu();
        if (chatOpen) setChatOpen(false);
        clearAllInputs();
        exitPointerLock();
        syncAudioSettingsUi();
      } else {
        lastOverlayCloseAt = performance.now();
        (document.activeElement as HTMLElement | null)?.blur?.();
        syncPointerLockState();
        if (shouldCapturePointer()) requestCameraPointerLock();
      }
      syncPlayHud();
    }

    function renderChatLog() {
      chatLogEl.innerHTML =
        chatMessages.length === 0
          ? '<p class="ht-chat-empty">Chưa có tin nhắn nào trong sảnh.</p>'
          : chatMessages
              .slice(-40)
              .map(
                (m) =>
                  `<div class="ht-chat-row"><strong class="${m.isAdmin ? 'is-adm' : m.isCoAdmin ? 'is-coadm' : ''}">${m.isAdmin ? '<svg class="ht-badge-svg is-crown" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 18h18v2H3v-2zm0-2l2-9 4.5 4L12 5l2.5 6L19 7l2 9H3z"/></svg>' : m.isCoAdmin ? '<svg class="ht-badge-svg is-shield" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6.1C4 16.5 7.4 21.5 12 23c4.6-1.5 8-6.5 8-11.9V5l-8-3z"/></svg>' : ''}${escHtml(m.name)}${m.isVerified ? '<svg class="ht-badge-svg is-verified" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.6 2.1 3.3-.2 1.2 3.1 2.9 1.7-.9 3.2.9 3.2-2.9 1.7-1.2 3.1-3.3-.2L12 22l-2.6-2.1-3.3.2-1.2-3.1-2.9-1.7.9-3.2-.9-3.2 2.9-1.7 1.2-3.1 3.3.2L12 2zm-1.1 13.4l5.2-5.2-1.4-1.4-3.8 3.8-1.7-1.7-1.4 1.4 3.1 3.1z"/></svg>' : ''}:</strong> <span>${escHtml(m.text)}</span></div>`
              )
              .join('');
      chatLogEl.scrollTop = chatLogEl.scrollHeight;
    }

    function syncChatBadge() {
      const label = unreadChat > 9 ? '9+' : String(unreadChat);
      const hide = chatOpen || unreadChat <= 0;
      chatDot.textContent = label;
      chatDot.hidden = hide;
      matchChatUnreadEl.textContent = label;
      matchChatUnreadEl.hidden = hide;
    }

    function setChatOpen(open: boolean) {
      if (chatFocusTimer !== null) {
        window.clearTimeout(chatFocusTimer);
        chatFocusTimer = null;
      }
      chatOpen = open;
      chatSection.hidden = !open;
      chatBtn.setAttribute('aria-pressed', String(open));
      if (open) {
        unreadChat = 0;
        syncChatBadge();
        renderChatLog();
        clearAllInputs();
        exitPointerLock();
        chatFocusTimer = window.setTimeout(() => {
          chatFocusTimer = null;
          if (chatOpen && !disposed) chatInput.focus();
        }, 20);
      } else {
        lastOverlayCloseAt = performance.now();
        chatInput.blur();
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.scrollTo(0, 0);
        syncPointerLockState();
        if (shouldCapturePointer()) requestCameraPointerLock();
      }
      syncPlayHud();
    }

    function moveLocalToActiveTableAim(announce = false) {
      if (!tablePlay?.isSeated()) return;
      if (seatChairIdx >= 0) standUpFromChair();
      localEmote = null;
      if (emoteMenuOpen) closeEmoteMenu();
      if (openBoardIdx !== null) closeScoreboard();
      if (activeRack) closeRack();
      const stand = tablePlay.getStandingPose();
      if (stand) {
        pos.x = stand.x;
        pos.z = stand.z;
        avatarYaw = stand.yaw;
        walkSpeed = 0;
      }
      smoothCamLookInit = false;
      syncPlayHud();
      if (announce) showCalloutBanner('Đến lượt bạn!');
    }

    function closeEmoteMenu() {
      if (!emoteMenuOpen) return;
      emoteMenuOpen = false;
      emoteMenuEl.hidden = true;
      emoteBtn.classList.remove('is-on');
      emoteBtn.setAttribute('aria-expanded', 'false');
      lastOverlayCloseAt = performance.now();
    }

    function renderEmoteMenu() {
      const loadout = loadEmoteLoadout();
      emoteMenuEl.innerHTML = loadout
        .map((eid) => EMOTES.find((e) => e.id === eid))
        .filter((e): e is (typeof EMOTES)[number] => Boolean(e))
        .map(
          (e) =>
            `<button type="button" class="hud-emote-item ${e.cueAction ? 'is-flex' : ''}" data-hall-emote="${e.id}" role="menuitem">
              <i data-lucide="${EMOTE_ICONS[e.id]}" aria-hidden="true"></i>
              <span>${escHtml(e.label)}</span>
            </button>`
        )
        .join('');
      renderIcons();
      emoteMenuEl.querySelectorAll<HTMLButtonElement>('[data-hall-emote]').forEach((btn) => {
        btn.addEventListener(
          'pointerdown',
          (e) => {
            e.stopPropagation();
          },
          sigOpts
        );
        btn.addEventListener(
          'click',
          (e) => {
            e.preventDefault();
            e.stopPropagation();
            const eid = btn.dataset.hallEmote as EmoteId;
            closeEmoteMenu();
            if (eid) triggerLocalEmote(eid);
          },
          sigOpts
        );
      });
    }

    function triggerLocalEmote(emoteId: EmoteId) {
      if (tablePlay?.isSeated() && tablePlay.aimMode) {
        tablePlay.aimMode = false;
        syncPlayHud();
      }
      if (seatChairIdx >= 0) {
        standUpFromChair();
      }
      const dur =
        emoteId === 'cue_flex'
          ? CUE_FLEX_DURATION
          : emoteId === 'laugh' || emoteId === 'flex' || emoteId === 'jump'
          ? 3.5
          : 2.4;
      localEmote = { id: emoteId, time: 0, duration: dur };
      opts.onEmoteSound?.(emoteId);
      sendHallWs({ __sys: 'hall_emote', emoteId });
    }

    function renderScoreboardSheet() {
      if (openBoardIdx === null) {
        boardBackdrop.hidden = true;
        return;
      }
      const tbl = activeHallTables[openBoardIdx];
      if (!tbl) {
        boardBackdrop.hidden = true;
        return;
      }
      boardBackdrop.hidden = false;
      boardTitleEl.textContent = t('Bàn {0} · {1}', `0${tbl.index + 1}`, t(MODE_LABELS[tbl.gameMode] || tbl.gameMode));
      const isPlaying = tbl.status === 'playing';
      const isSolo = tbl.status === 'solo';
      const isMeSeatedHere = tablePlay?.activeTableIndex === tbl.index;
      const canEditTable =
        !isPlaying && (tbl.players.length === 0 || tbl.players[0]?.cid === opts.clientId);
      const isCarom = tbl.gameMode === 'libre' || tbl.gameMode === 'carom3c';
      const statusTxt = isPlaying
        ? t('Đang thi đấu ({0}/2) — Đứng quanh bàn để xem trực tiếp', tbl.players.length)
        : isSolo
        ? isMeSeatedHere
          ? t('Bạn đang đánh tập 1 mình · Có thể đổi kiểu bàn hoặc hô kèo 1v1')
          : t('{0} đang đánh tập 1/2 · Vào đánh chung ngay', tbl.players[0]?.name ? escHtml(tbl.players[0].name) : t('Cơ thủ'))
        : t('Bàn trống · Chọn kiểu bàn và vào đánh 1 mình hoặc chờ kèo 1v1');

      const seatsHtml = Array.from({ length: 2 }, (_, idx) => {
        const pl = tbl.players[idx];
        const active = isPlaying && tbl.activePlayerIndex === idx;
        return `<div class="ht-b-seat ${active ? 'is-turn' : ''} ${pl ? '' : 'is-empty'}">
          <span>${pl ? `<span data-i18n-skip>${escHtml(pl.name)}</span>` : t('Ghế {0} · Trống', idx + 1)}</span>
          <strong>${pl ? pl.score : '—'}</strong>
        </div>`;
      }).join('');

      const modePills = canEditTable
        ? `<div class="ht-mode-block">
            <span class="ht-mode-lbl">Kiểu bàn (đổi trực tiếp trong sảnh)</span>
            <div class="ht-mode-pills" role="group" aria-label="Chọn kiểu bàn">
              ${(['pool8', 'pool9', 'libre', 'carom3c'] as GameMode[])
                .map(
                  (m) =>
                    `<button type="button" data-pick-mode="${m}" aria-pressed="${tbl.gameMode === m}">${t(MODE_LABELS[m])}</button>`
                )
                .join('')}
            </div>
          </div>`
        : '';

      const settingsHtml = canEditTable
        ? `${modePills}<div class="ht-b-cfg">
            <label>Tia ngắm
              <select data-cfg="assistLevel">
                <option value="short" ${tbl.assistLevel === 'short' ? 'selected' : ''}>${ASSIST_LABELS.short}</option>
                <option value="full" ${tbl.assistLevel === 'full' ? 'selected' : ''}>${ASSIST_LABELS.full}</option>
                <option value="realistic" ${tbl.assistLevel === 'realistic' ? 'selected' : ''}>${ASSIST_LABELS.realistic}</option>
              </select>
            </label>
            ${
              isCarom
                ? `<label>Điểm thắng
                    <input type="number" min="5" max="50" value="${tbl.targetScore}" data-cfg="targetScore" />
                  </label>`
                : `<label class="ht-b-chk-inline">
                    <span>Bôi lơ</span>
                    <input type="checkbox" data-cfg="chalkEnabled" ${tbl.chalkEnabled ? 'checked' : ''} />
                  </label>`
            }
          </div>`
        : `<p class="ht-b-meta">${t(MODE_LABELS[tbl.gameMode])} · ${t(ASSIST_LABELS[tbl.assistLevel])}${isCarom ? ` · ${t('Chạm {0}', tbl.targetScore)}` : ''}</p>`;

      let actionsHtml = '';
      if (isMeSeatedHere) {
        actionsHtml = `
          ${!isPlaying ? '<button type="button" class="ht-b-ghost" data-board-callout>Hô kèo sảnh</button>' : ''}
          <button type="button" class="ht-b-secondary" data-board-leave>Rời bàn</button>
          <button type="button" class="ht-b-primary" data-board-resume>Tiếp tục đánh</button>`;
      } else if (isPlaying || tbl.players.length >= 2) {
        actionsHtml = `<button type="button" class="ht-b-primary" data-board-watch>Đứng xem ngay cạnh bàn</button>`;
      } else if (isSolo) {
        actionsHtml = `
          <button type="button" class="ht-b-secondary" data-board-watch>Đứng xem</button>
          <button type="button" class="ht-b-primary" data-board-join>Vào đánh 1v1 ngay</button>`;
      } else {
        actionsHtml = `
          <button type="button" class="ht-b-ghost" data-board-callout>Hô kèo</button>
          <button type="button" class="ht-b-primary" data-board-join>Vào bàn đánh (1 mình / 1v1)</button>`;
      }

      boardBodyEl.innerHTML = `
        <div class="ht-b-status is-${isSolo ? 'waiting' : tbl.status}">${statusTxt}</div>
        <div class="ht-b-seats">${seatsHtml}</div>
        ${settingsHtml}
        <div class="ht-b-actions">${actionsHtml}</div>
      `;

      const pushCfg = (overrideMode?: GameMode) => {
        if (openBoardIdx === null) return;
        const t = activeHallTables[openBoardIdx];
        if (!t || t.status === 'playing') return;
        const gm = overrideMode ?? t.gameMode;
        const al = (boardBodyEl.querySelector<HTMLSelectElement>('[data-cfg="assistLevel"]')?.value || t.assistLevel) as AssistLevel;
        const tsRaw = boardBodyEl.querySelector<HTMLInputElement>('[data-cfg="targetScore"]')?.value;
        const ts = tsRaw ? Math.max(5, Math.min(50, Math.round(Number(tsRaw) || t.targetScore))) : t.targetScore;
        const chk = boardBodyEl.querySelector<HTMLInputElement>('[data-cfg="chalkEnabled"]')?.checked ?? t.chalkEnabled;
        t.gameMode = gm;
        t.assistLevel = al;
        t.targetScore = ts;
        t.chalkEnabled = chk;
        t.balls = undefined;
        t.matchState = undefined;
        room?.updateScoreboard(t.index, t);
        room?.updateTableBalls(t.index, undefined, t.gameMode);
        if (tablePlay && tablePlay.activeTableIndex === t.index) {
          tablePlay.startOrSyncTable(t, tablePlay.localSeat, localRigCue, true);
        }
        sendHallWs({
          __sys: 'hall_table_config',
          table: t.index,
          gameMode: gm,
          assistLevel: al,
          targetScore: ts,
          chalkEnabled: chk,
        });
        renderScoreboardSheet();
      };
      boardBodyEl.querySelectorAll<HTMLButtonElement>('[data-pick-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          opts.onUiClick?.('tap');
          pushCfg(btn.dataset.pickMode as GameMode);
        });
      });
      boardBodyEl.querySelectorAll('[data-cfg]').forEach((inp) => {
        inp.addEventListener('change', () => pushCfg());
      });
      boardBodyEl.querySelector<HTMLButtonElement>('[data-board-callout]')?.addEventListener('click', () => {
        if (openBoardIdx === null) return;
        opts.onUiClick?.('tap');
        sendHallWs({ __sys: 'hall_table_callout', table: openBoardIdx });
      });
      boardBodyEl.querySelector<HTMLButtonElement>('[data-board-join]')?.addEventListener('click', () => {
        if (openBoardIdx === null) return;
        const idx = openBoardIdx;
        opts.onUiClick?.('confirm');
        closeScoreboard();
        if (seatChairIdx >= 0) standUpFromChair();
        if (ws && ws.readyState === WebSocket.OPEN) {
          sendHallWs({ __sys: 'hall_table_join', table: idx });
        } else {
          const t = activeHallTables[idx];
          t.status = 'solo';
          t.players = [{ cid: opts.clientId, name: opts.profile.name, champion: opts.profile.champion, cue: localRigCue, score: 0 }];
          room?.updateScoreboard(idx, t);
          tablePlay?.startOrSyncTable(t, 0, localRigCue, true);
          syncPlayHud();
        }
      });
      boardBodyEl.querySelector<HTMLButtonElement>('[data-board-resume]')?.addEventListener('click', () => {
        opts.onUiClick?.('confirm');
        closeScoreboard();
        if (tablePlay) {
          tablePlay.aimMode = true;
          syncPlayHud();
        }
      });
      boardBodyEl.querySelector<HTMLButtonElement>('[data-board-leave]')?.addEventListener('click', () => {
        opts.onUiClick?.('back');
        closeScoreboard();
        leaveActiveHallTable();
      });
      boardBodyEl.querySelector<HTMLButtonElement>('[data-board-watch]')?.addEventListener('click', () => {
        opts.onUiClick?.('tap');
        const idx = openBoardIdx;
        closeScoreboard();
        if (idx !== null) {
          place(idx * 3);
        }
      });
    }

    function leaveActiveHallTable() {
      if (!tablePlay?.isSeated()) return;
      const idx = tablePlay.activeTableIndex;
      exitPointerLock();
      cursorUnlocked = false;
      if (settingsOpen) setSettingsOpen(false);
      showCombo(0);
      tablePlay.leaveTable();
      {
        const hallLabel = opts.initialHallId === 'lamdien' ? 'Lam Điền' : opts.initialHallId === 'moccang' ? 'Mộc Cảng' : 'Hồng Vân';
        opts.onActivityChange?.({ kind: 'hall_walk', hallId: opts.initialHallId, detail: hallLabel, lastAction: `Sảnh ${hallLabel}` });
      }
      sendHallWs({ __sys: 'hall_table_leave', table: idx });
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        const t = activeHallTables[idx];
        if (t) {
          t.status = 'empty';
          t.players = [];
          t.balls = undefined;
          t.matchState = undefined;
          room?.updateScoreboard(idx, t);
          room?.updateTableBalls(idx, undefined, t.gameMode);
        }
      }
      place(idx * 3);
      syncPlayHud();
    }

    function openScoreboard(idx: number) {
      if (idx < 0 || idx > 3) return;
      opts.onUiClick?.('tap');
      if (settingsOpen) setSettingsOpen(false);
      if (emoteMenuOpen) closeEmoteMenu();
      clearAllInputs();
      exitPointerLock();
      openBoardIdx = idx;
      renderScoreboardSheet();
      syncPcHints();
    }

    function closeScoreboard() {
      openBoardIdx = null;
      boardBackdrop.hidden = true;
      lastOverlayCloseAt = performance.now();
      (document.activeElement as HTMLElement | null)?.blur?.();
      syncPcHints();
      syncPointerLockState();
      if (shouldCapturePointer()) requestCameraPointerLock();
    }

    async function ensureLocalRig() {
      const champ = opts.profile.champion;
      if (!assets.championTemplates.has(champ)) {
        await loader.ensureChampionLoaded(champ, assets);
      }
      if (disposed || !room) return;
      if (localRig) {
        resetIdleSmoke(localRig, true);
        localRig.root.removeFromParent();
        localRig = null;
      }
      localRig = loader.createChampionRig(
        champ,
        assets.championTemplates,
        assets.cueTemplate,
        assets.mixamoData,
        assets.nativeMixamoChampions
      );
      setChampionRigCue(localRig, localRigCue, assets.cueTemplates);
      localRig.root.visible = thirdPerson;
      room.scene.add(localRig.root);
    }

    function spawnOrUpdateRemote(info: HallVisitorInfo) {
      if (info.cid === opts.clientId) return;
      let rem = remotes.get(info.cid);
      if (!rem) {
        const labelEl = document.createElement('div');
        const vInfo = info as HallVisitorInfo & { isCoAdmin?: boolean; isVerified?: boolean };
        labelEl.className = `ht-nameplate${info.isAdmin ? ' is-adm' : vInfo.isCoAdmin ? ' is-coadm' : ''}`;
        const badgeSvg = info.isAdmin
          ? '<svg class="ht-badge-svg is-crown" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 18h18v2H3v-2zm0-2l2-9 4.5 4L12 5l2.5 6L19 7l2 9H3z"/></svg>'
          : vInfo.isCoAdmin
          ? '<svg class="ht-badge-svg is-shield" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6.1C4 16.5 7.4 21.5 12 23c4.6-1.5 8-6.5 8-11.9V5l-8-3z"/></svg>'
          : '';
        const vSvg = vInfo.isVerified
          ? '<svg class="ht-badge-svg is-verified" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.6 2.1 3.3-.2 1.2 3.1 2.9 1.7-.9 3.2.9 3.2-2.9 1.7-1.2 3.1-3.3-.2L12 22l-2.6-2.1-3.3.2-1.2-3.1-2.9-1.7.9-3.2-.9-3.2 2.9-1.7 1.2-3.1 3.3.2L12 2zm-1.1 13.4l5.2-5.2-1.4-1.4-3.8 3.8-1.7-1.7-1.4 1.4 3.1 3.1z"/></svg>'
          : '';
        labelEl.innerHTML = `${badgeSvg}<span>${escHtml(info.name)}</span>${vSvg}`;
        labelEl.hidden = true;
        const bubbleEl = document.createElement('div');
        bubbleEl.className = 'ht-bubble';
        bubbleEl.hidden = true;
        labelsLayer.append(labelEl, bubbleEl);

        const initAimTbl = typeof info.aimTable === 'number' && info.aimTable >= 0 && info.aimTable <= 3 ? Math.trunc(info.aimTable) : -1;
        const initAimAng = Number(info.aimAngle) || 0;
        const initElev = Number(info.elev) || 5;
        const initPull = Number(info.pull) || 0;
        rem = {
          info: { ...info },
          rig: null,
          loading: true,
          curX: info.x,
          curZ: info.z,
          curYaw: info.yaw,
          targetX: info.x,
          targetZ: info.z,
          targetYaw: info.yaw,
          speed: info.speed || 0,
          seatChair: typeof info.seatChair === 'number' ? info.seatChair : -1,
          aimTable: initAimTbl,
          targetAimAngle: initAimAng,
          curAimAngle: initAimAng,
          targetElev: initElev,
          curElev: initElev,
          targetPull: initPull,
          curPull: initPull,
          tipX: Number(info.tipX) || 0,
          tipY: Number(info.tipY) || 0,
          strikeAnim: null,
          emote: null,
          lodAccum: 0,
          labelEl,
          bubbleEl,
          bubbleUntil: 0,
        };
        remotes.set(info.cid, rem);
        const rawChampId = info.champion === ('banhkha' as string) ? 'streetman' : info.champion;
        const champId = rawChampId in CHAMPIONS ? (rawChampId as ChampionId) : 'redflame';
        const cueId = normalizeCueId(info.cue);
        const loadTask = assets.championTemplates.has(champId)
          ? Promise.resolve()
          : loader.ensureChampionLoaded(champId, assets);
        void loadTask.then(() => {
          if (disposed || !room || remotes.get(info.cid) !== rem) return;
          const rig = loader.createChampionRig(
            champId,
            assets.championTemplates,
            assets.cueTemplate,
            assets.mixamoData,
            assets.nativeMixamoChampions
          );
          setChampionRigCue(rig, cueId, assets.cueTemplates);
          rig.root.position.set(rem!.curX, 0, rem!.curZ);
          rig.root.rotation.y = rem!.curYaw;
          room.scene.add(rig.root);
          rem!.rig = rig;
          rem!.loading = false;
        });
      } else {
        rem.info = { ...rem.info, ...info };
        rem.targetX = info.x;
        rem.targetZ = info.z;
        rem.targetYaw = info.yaw;
        rem.speed = info.speed || 0;
        if (typeof info.seatChair === 'number') rem.seatChair = info.seatChair;
        if (typeof info.aimTable === 'number' && info.aimTable >= 0 && info.aimTable <= 3) {
          const nextTable = Math.trunc(info.aimTable);
          const nextAngle = Number(info.aimAngle) || 0;
          if (rem.aimTable !== nextTable) {
            rem.curAimAngle = nextAngle;
            rem.curElev = Number(info.elev) || 5;
            rem.curPull = Number(info.pull) || 0;
          }
          rem.aimTable = nextTable;
          rem.targetAimAngle = nextAngle;
          rem.targetElev = Number(info.elev) || 5;
          rem.targetPull = Number(info.pull) || 0;
          rem.tipX = Number(info.tipX) || 0;
          rem.tipY = Number(info.tipY) || 0;
        } else if (info.aimTable === -1) {
          rem.aimTable = -1;
        }
        if (rem.rig && info.cue) {
          setChampionRigCue(rem.rig, normalizeCueId(info.cue), assets.cueTemplates);
        }
      }
      refreshHallLabel();
    }

    function removeRemote(cid: string) {
      const rem = remotes.get(cid);
      if (!rem) return;
      remotes.delete(cid);
      if (rem.rig) {
        resetIdleSmoke(rem.rig, true);
        rem.rig.root.removeFromParent();
      }
      rem.labelEl.remove();
      rem.bubbleEl.remove();
      refreshHallLabel();
    }

    function clearAllRemotes() {
      for (const cid of [...remotes.keys()]) removeRemote(cid);
    }

    function closeHallWs() {
      if (wsPingTimer !== null) {
        window.clearInterval(wsPingTimer);
        wsPingTimer = null;
      }
      if (wsReconnectTimer !== null) {
        window.clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }
      if (ws) {
        try {
          ws.onclose = null;
          ws.close(1000, 'hall_exit');
        } catch {
          // ignore
        }
        ws = null;
      }
    }

    async function connectHallWs(hallId: HallId) {
      closeHallWs();
      if (disposed) return;
      const ticket = await opts.getWsTicket().catch(() => '');
      if (disposed || hall.id !== hallId) return;
      const qs = new URLSearchParams({
        hall: hallId,
        cid: opts.clientId,
        name: opts.profile.name,
        champ: opts.profile.champion,
        cue: localRigCue,
        x: String(Math.round(pos.x * 100) / 100),
        z: String(Math.round(pos.z * 100) / 100),
        yaw: String(Math.round(avatarYaw * 100) / 100),
      });
      if (ticket) qs.set('wsTicket', ticket);

      const sock = new WebSocket(buildHallWsUrl(`/ws/hall?${qs.toString()}`));
      ws = sock;

      sock.onopen = () => {
        if (ws !== sock || disposed) return;
        lastWsActivityAt = performance.now();
        if (nearTableIdx >= 0) {
          sendHallWs({ __sys: 'hall_near', table: nearTableIdx });
        }
        wsPingTimer = window.setInterval(() => {
          if (sock.readyState === WebSocket.OPEN) {
            if (performance.now() - lastWsActivityAt > 55_000) {
              try {
                sock.close(4000, 'ping_timeout');
              } catch {
                // ignore
              }
              return;
            }
            try {
              sock.send('{"__sys":"ping"}');
            } catch {
              // ignore
            }
          }
        }, 25_000);
      };

      sock.onmessage = (ev) => {
        if (ws !== sock || disposed) return;
        lastWsActivityAt = performance.now();
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const sys = msg.__sys;
          if (sys === 'pong') return;
          if (sys === 'hall_rejected') {
            showCalloutBanner(String(msg.reason || 'Sảnh hiện không khả dụng.'));
            return;
          }
          if (sys === 'hall_kicked') {
            const reason = String(msg.reason || 'Quản trị viên đã mời bạn rời sảnh.');
            showCalloutBanner(reason);
            window.setTimeout(() => {
              if (!disposed) {
                if (tablePlay?.isSeated()) leaveActiveHallTable();
                onExit();
              }
            }, 900);
            return;
          }
          if (sys === 'hall_table_reset') {
            const idx = Math.trunc(Number(msg.table));
            if (tablePlay && tablePlay.activeTableIndex === idx) {
              tablePlay.leaveTable();
              syncPlayHud();
              showCalloutBanner(String(msg.reason || `Quản trị viên đã reset Bàn 0${idx + 1}.`));
            }
            return;
          }
          if (sys === 'hall_snapshot') {
            clearAllRemotes();
            if (Array.isArray(msg.tables)) {
              activeHallTables = (msg.tables as HallTableSummary[]).slice(0, 4);
              activeHallTables.forEach((t) => {
                room?.updateScoreboard(t.index, t);
                room?.updateTableBalls(t.index, t.balls, t.gameMode);
              });
              const myTable = activeHallTables.find((t) =>
                t.players.some((p) => p.cid === opts.clientId)
              );
              if (myTable) {
                const mySeat = myTable.players.findIndex((p) => p.cid === opts.clientId);
                tablePlay?.startOrSyncTable(myTable, mySeat, localRigCue, false);
                nearTableIdx = myTable.index;
                sendHallWs({ __sys: 'hall_near', table: myTable.index });
                syncPlayHud();
              } else if (tablePlay?.isSeated()) {
                tablePlay.leaveTable();
                syncPlayHud();
                showCalloutBanner('Bạn đã rời bàn do mất kết nối quá thời gian chờ.');
              }
              if (openBoardIdx !== null) renderScoreboardSheet();
            }
            if (Array.isArray(msg.visitors)) {
              for (const v of msg.visitors as HallVisitorInfo[]) {
                spawnOrUpdateRemote(v);
              }
            }
            refreshHallLabel();
            return;
          }
          if (sys === 'hall_join' && msg.visitor) {
            spawnOrUpdateRemote(msg.visitor as HallVisitorInfo);
            return;
          }
          if (sys === 'hall_leave' && typeof msg.cid === 'string') {
            removeRemote(msg.cid);
            return;
          }
          if (sys === 'hall_poses' && Array.isArray(msg.poses)) {
            for (const row of msg.poses as Array<(string | number)[]>) {
              const rem = remotes.get(String(row[0]));
              if (!rem) continue;
              rem.targetX = Number(row[1]) || 0;
              rem.targetZ = Number(row[2]) || 0;
              rem.targetYaw = Number(row[3]) || 0;
              rem.speed = Number(row[4]) || 0;
              rem.seatChair = Number(row[5]);
              if (row.length >= 12 && Number(row[6]) >= 0) {
                const nextTable = Math.trunc(Number(row[6]));
                const nextAngle = Number(row[7]) || 0;
                if (rem.aimTable !== nextTable) {
                  rem.curAimAngle = nextAngle;
                  rem.curElev = Number(row[8]) || 5;
                  rem.curPull = Number(row[9]) || 0;
                }
                rem.aimTable = nextTable;
                rem.targetAimAngle = nextAngle;
                rem.targetElev = Number(row[8]) || 5;
                rem.targetPull = Number(row[9]) || 0;
                rem.tipX = Number(row[10]) || 0;
                rem.tipY = Number(row[11]) || 0;
              } else {
                rem.aimTable = -1;
              }
            }
            return;
          }
          if (sys === 'hall_emote' && typeof msg.cid === 'string' && typeof msg.emoteId === 'string') {
            const rem = remotes.get(msg.cid);
            if (!rem) return;
            const eid = msg.emoteId as EmoteId;
            const dur =
              eid === 'cue_flex'
                ? CUE_FLEX_DURATION
                : eid === 'laugh' || eid === 'flex' || eid === 'jump'
                ? 3.5
                : 2.4;
            rem.aimTable = -1;
            rem.strikeAnim = null;
            rem.emote = { id: eid, time: 0, duration: dur };
            if (Math.hypot(rem.curX - pos.x, rem.curZ - pos.z) < 12) {
              opts.onEmoteSound?.(eid);
            }
            return;
          }
          if (sys === 'hall_cue' && typeof msg.cid === 'string' && typeof msg.cue === 'string') {
            const rem = remotes.get(msg.cid);
            if (!rem) return;
            const cueId = normalizeCueId(msg.cue);
            rem.info.cue = cueId;
            if (rem.rig) setChampionRigCue(rem.rig, cueId, assets.cueTemplates);
            return;
          }
          if (sys === 'hall_chat' && typeof msg.text === 'string') {
            const cid = String(msg.cid || '');
            const name = String(msg.name || 'Cơ thủ');
            const text = String(msg.text || '');
            chatMessages.push({
              name,
              text,
              isAdmin: Boolean(msg.isAdmin),
              isCoAdmin: Boolean(msg.isCoAdmin),
              isVerified: Boolean(msg.isVerified),
              ts: Number(msg.ts) || Date.now(),
            });
            if (chatMessages.length > 60) chatMessages.shift();
            if (chatOpen) {
              renderChatLog();
            } else {
              unreadChat += 1;
              syncChatBadge();
            }
            const until = performance.now() + 4500;
            if (cid === opts.clientId) {
              localBubbleEl.textContent = text;
              localBubbleUntil = until;
            } else {
              const rem = remotes.get(cid);
              if (rem) {
                rem.bubbleEl.textContent = text;
                rem.bubbleUntil = until;
              }
            }
            return;
          }
          if (sys === 'hall_table_joined' && msg.table) {
            const tbl = msg.table as HallTableSummary;
            const seat = Math.max(0, Math.trunc(Number(msg.seat) || 0));
            lastHallReward = null;
            activeHallTables[tbl.index] = tbl;
            room?.updateScoreboard(tbl.index, tbl);
            if (seatChairIdx >= 0) standUpFromChair();
            tablePlay?.startOrSyncTable(tbl, seat, localRigCue, true);
            {
              const hallLabel = opts.initialHallId === 'lamdien' ? 'Lam Điền' : opts.initialHallId === 'moccang' ? 'Mộc Cảng' : 'Hồng Vân';
              const tblLabel = `${hallLabel} · Bàn 0${tbl.index + 1}`;
              opts.onActivityChange?.({ kind: 'hall_play', hallId: opts.initialHallId, tableIndex: tbl.index, gameMode: tbl.gameMode, detail: tblLabel, lastAction: `Đánh Sảnh ${tblLabel}` });
            }
            if (tablePlay?.canLocalShoot() && tablePlay.aimMode) {
              moveLocalToActiveTableAim(false);
            }
            if (tbl.status === 'playing') {
              showCalloutBanner(`Trận 1v1 bắt đầu tại Bàn 0${tbl.index + 1}!`);
            }
            syncPlayHud();
            return;
          }
          if (sys === 'hall_table_start' && msg.table) {
            const tbl = msg.table as HallTableSummary;
            lastHallReward = null;
            activeHallTables[tbl.index] = tbl;
            room?.updateScoreboard(tbl.index, tbl);
            const mySeat = tbl.players.findIndex((p) => p.cid === opts.clientId);
            if (mySeat >= 0) {
              if (seatChairIdx >= 0) standUpFromChair();
              tablePlay?.startOrSyncTable(tbl, mySeat, localRigCue, true);
              if (tablePlay?.canLocalShoot() && tablePlay.aimMode) {
                moveLocalToActiveTableAim(false);
              }
              showCalloutBanner(`Trận 1v1 bắt đầu tại Bàn 0${tbl.index + 1}!`);
            } else {
              room?.updateTableBalls(tbl.index, undefined, tbl.gameMode);
            }
            syncPlayHud();
            return;
          }
          if (sys === 'hall_casual_settled' && Array.isArray(msg.results)) {
            const results = msg.results as CasualSettleEntry[];
            const myUid = opts.profile.userId || '';
            const mySeat = tablePlay?.localSeat ?? -1;
            const mine = results.find(
              (r) => (myUid && r.userId === myUid) || (mySeat >= 0 && r.seat === mySeat)
            );
            if (mine) {
              lastHallReward = mine;
              opts.onCasualSettled?.(mine);
              if (mine.coinsDelta > 0) {
                const isForfeit = Boolean(msg.forfeit);
                showCalloutBanner(
                  mine.won
                    ? isForfeit
                      ? `Đối thủ rời bàn — Bạn thắng! +${mine.coinsDelta} Xu`
                      : `Thắng bàn sảnh! +${mine.coinsDelta} Xu`
                    : `Hoàn thành ván sảnh · +${mine.coinsDelta} Xu`
                );
              } else if (mine.pairCapped) {
                showCalloutBanner('Đã đạt giới hạn 10 ván thưởng/4 giờ với cùng đối thủ.');
              }
              syncPlayHud();
            }
            return;
          }
          if (sys === 'hall_table_left') {
            lastHallReward = null;
            tablePlay?.leaveTable();
            syncPlayHud();
            return;
          }
          if (sys === 'hall_table_update' && msg.table) {
            const tbl = msg.table as HallTableSummary;
            if (tbl.index >= 0 && tbl.index <= 3) {
              const isSettled = Boolean(msg.settled);
              activeHallTables[tbl.index] = tbl;
              room?.updateScoreboard(tbl.index, tbl);
              if (tablePlay && tablePlay.activeTableIndex === tbl.index) {
                tablePlay.applyRemoteTableUpdate(tbl, opts.clientId, {
                  settled: isSettled,
                  settledByCid: typeof msg.settledByCid === 'string' ? msg.settledByCid : '',
                  shotSeq: typeof msg.shotSeq === 'number' ? msg.shotSeq : 0,
                  configChanged: Boolean(msg.configChanged),
                });
              } else if (!tablePlay?.isSimulatingTable(tbl.index) || isSettled) {
                room?.updateTableBalls(tbl.index, tbl.balls, tbl.gameMode);
              }
              if (openBoardIdx === tbl.index) renderScoreboardSheet();
              syncPlayHud();
            }
            return;
          }
          if (sys === 'hall_table_shot' && typeof msg.table === 'number' && msg.params && Array.isArray(msg.ballsBefore)) {
            const idx = Math.trunc(msg.table);
            const tbl = activeHallTables[idx];
            if (tbl && (tablePlay?.activeTableIndex === idx || nearTableIdx === idx)) {
              const params = msg.params as ShotParams;
              const ballsBefore = msg.ballsBefore as BallState[];
              const shotSeq = typeof msg.shotSeq === 'number' ? msg.shotSeq : 0;
              tablePlay?.applyRemoteShot(idx, tbl.gameMode, params, ballsBefore, shotSeq);
              const shooterCid =
                typeof msg.shooterCid === 'string' && msg.shooterCid
                  ? msg.shooterCid
                  : tbl.players[Math.trunc(Number(msg.shooterSeat) || 0)]?.cid || '';
              const shooterRem = shooterCid ? remotes.get(shooterCid) : undefined;
              const anchor = ballsBefore.find((b) => b.id === params.cueBallId) ?? ballsBefore[0];
              if (shooterRem && anchor) {
                shooterRem.emote = null;
                shooterRem.strikeAnim = {
                  tableIndex: idx,
                  mode: tbl.gameMode,
                  params,
                  anchorBall: { pos: { x: anchor.pos.x, y: anchor.pos.y, z: anchor.pos.z }, radius: anchor.radius },
                  timer: 0,
                };
              }
            }
            return;
          }
          if (sys === 'hall_table_place_ball' && typeof msg.table === 'number') {
            const idx = Math.trunc(msg.table);
            const bx = Number(msg.x) || 0;
            const bz = Number(msg.z) || 0;
            const cidBall = Number(msg.cueBallId) || 0;
            if (tablePlay?.activeTableIndex === idx) {
              tablePlay.applyRemotePlaceBall(idx, bx, bz, cidBall);
            } else if (nearTableIdx === idx) {
              const tbl = activeHallTables[idx];
              if (tbl?.balls && tbl.balls.length > 0) {
                const targetBall = tbl.balls.find((b) => b.id === cidBall);
                if (targetBall) {
                  targetBall.x = bx;
                  targetBall.z = bz;
                  targetBall.pocketed = false;
                  room?.updateTableBalls(idx, tbl.balls, tbl.gameMode);
                }
              }
            }
            return;
          }
          if (sys === 'hall_table_chalk' && typeof msg.table === 'number') {
            const idx = Math.trunc(msg.table);
            const seat = Math.trunc(Number(msg.seat) || 0);
            const cubeIndex = msg.cubeIndex === 1 ? 1 : 0;
            const nextSpot =
              msg.nextSpot && typeof msg.nextSpot === 'object'
                ? (msg.nextSpot as { x: number; z: number; yaw: number; uses?: number })
                : null;
            if (idx >= 0 && idx <= 3) {
              const anim = tablePlay?.applyRemoteChalk(idx, seat, cubeIndex, nextSpot);
              room?.triggerTableChalkSpin(idx, cubeIndex, anim?.fromSpot, anim?.nextSpot ?? nextSpot ?? undefined);
              if (tablePlay?.activeTableIndex === idx || nearTableIdx === idx) {
                opts.playSounds?.onChalk?.();
              }
            }
            return;
          }
          if (sys === 'hall_callout' && typeof msg.text === 'string') {
            showCalloutBanner(msg.text);
          }
        } catch {
          // ignore
        }
      };

      sock.onclose = () => {
        if (ws !== sock || disposed) return;
        ws = null;
        if (wsPingTimer !== null) {
          window.clearInterval(wsPingTimer);
          wsPingTimer = null;
        }
        wsReconnectTimer = window.setTimeout(() => {
          if (!disposed && hall.id === hallId) void connectHallWs(hallId);
        }, 2500);
      };
    }

    function place(index: number) {
      keys.clear();
      joyX = joyZ = 0;
      knobEl.style.transform = '';
      seatChairIdx = -1;
      pos = { ...hall.slots[index] };
      const table = hall.tables[Math.floor(index / 3)];
      camYaw = table ? Math.atan2(pos.x - table.x, pos.z - table.z) : index === 12 ? hall.yaw : 0;
      avatarYaw = camYaw;
      camPitch = -0.22;
    }

    async function mountHall(focusTableIdx?: number | null) {
      room = buildHall(hall, assets, undefined, { dynamicBalls: true, sharpBoards: gfx.preset === 'ultra' || gfx.preset === 'high' || gfx.maxDpr > 2 });
      display = createRackDisplay(hall, room.scene, assets, renderer);
      tablePlay = new HallTablePlay(hall, room.scene, assets, {
        updateTableBalls: (idx, compactBalls, mode, liveBalls) =>
          room?.updateTableBalls(idx, compactBalls, mode, liveBalls),
        onSendShot: (tableIndex, params, ballsBefore) =>
          sendHallWs({ __sys: 'hall_table_shot', table: tableIndex, params, ballsBefore }),
        onSendSettled: (tableIndex, balls, scores, activePlayerIndex, matchState, meta) => {
          const t = activeHallTables[tableIndex];
          if (t) {
            t.balls = balls;
            scores.forEach((sc, i) => {
              if (t.players[i]) t.players[i].score = sc;
            });
            t.activePlayerIndex = activePlayerIndex;
            t.matchState = matchState;
            room?.updateScoreboard(tableIndex, t);
          }
          sendHallWs({
            __sys: 'hall_table_settled',
            table: tableIndex,
            balls,
            scores,
            activePlayerIndex,
            matchState,
            ...(meta?.shotSeq ? { shotSeq: meta.shotSeq } : {}),
            ...(meta?.fallback ? { fallback: true } : {}),
            ...(meta?.isTimeout ? { isTimeout: true } : {}),
          });
        },
        onSendPlaceBall: (tableIndex, x, z, cueBallId) =>
          sendHallWs({ __sys: 'hall_table_place_ball', table: tableIndex, x, z, cueBallId }),
        onSendChalk: (tableIndex, cubeIndex, nextSpot) =>
          sendHallWs({ __sys: 'hall_table_chalk', table: tableIndex, cubeIndex, nextSpot }),
        onSyncChalkSpots: (tableIndex, isCarom, spots) =>
          room?.setTableChalkSpots(tableIndex, isCarom, spots),
        onStateChanged: () => syncPlayHud(),
        onCombo: (count) => showCombo(count),
        onChalkFeedback: (tIdx, cubeIndex, fromSpot, nextSpot) => {
          room?.triggerTableChalkSpin(tIdx, cubeIndex, fromSpot, nextSpot);
          triggerChalkSpinUi();
        },
        onClockUpdate: (secLeft) => updateShotClockUi(secLeft),
        onAutoExitAim: () => {
          exitPointerLock();
          smoothCamLookInit = false;
          syncPowerVisual();
          if (tablePlay && tablePlay.activeTableIndex >= 0) {
            const t = hall.tables[tablePlay.activeTableIndex];
            if (t) {
              camYaw = Math.atan2(pos.x - t.x, pos.z - t.z);
              camPitch = -0.22;
            }
          }
          syncPlayHud();
          if (tablePlay?.isSeated() && tablePlay.matchState && !tablePlay.matchState.gameOver && !tablePlay.canLocalShoot()) {
            showCalloutBanner('Đến lượt đối thủ — Bạn có thể di chuyển tự do');
          }
        },
        onAutoEnterTurn: () => moveLocalToActiveTableAim(true),
        sounds: opts.playSounds,
      });
      activeHallTables.forEach((t) => {
        room!.updateScoreboard(t.index, t);
        room!.updateTableBalls(t.index, t.balls, t.gameMode);
      });
      // Lightweight invisible hit meshes for direct 3D click/tap on bar stools, sofas & cue racks
      interactHitMat = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      interactHitGroup = new T.Group();
      interactHitGroup.name = 'hall-interact-hit-group';
      interactHitMeshes = [];
      const stoolHitGeo = new T.CylinderGeometry(0.34, 0.34, 0.78, 10);
      const sofaHitGeo = new T.BoxGeometry(0.66, 0.88, 0.72);
      const rackHitGeo = new T.BoxGeometry(0.76, 1.84, 0.24);
      hallChairs = getAllChairSpots();
      for (let i = 0; i < hallChairs.length; i++) {
        const ch = hallChairs[i];
        const m = new T.Mesh(ch.kind === 'stool' ? stoolHitGeo : sofaHitGeo, interactHitMat);
        m.position.set(ch.x, ch.kind === 'stool' ? 0.39 : 0.44, ch.z);
        if (ch.kind !== 'stool') m.rotation.y = ch.yaw;
        m.userData.hallChairIndex = i;
        interactHitGroup.add(m);
        interactHitMeshes.push(m);
      }
      for (let i = 0; i < display.racks.length; i++) {
        const rk = display.racks[i];
        const m = new T.Mesh(rackHitGeo, interactHitMat);
        m.position.set(rk.x, 1.29, rk.z);
        m.rotation.y = rk.yaw;
        m.userData.hallRackIndex = i;
        interactHitGroup.add(m);
        interactHitMeshes.push(m);
      }
      room.scene.add(interactHitGroup);
      if (typeof focusTableIdx === 'number' && focusTableIdx >= 0 && focusTableIdx < 4) {
        place(focusTableIdx * 3);
      } else {
        place(12);
      }
      refreshHallLabel();
      syncPlayHud();
      {
        const hallLabel = hall.id === 'lamdien' ? 'Lam Điền' : hall.id === 'moccang' ? 'Mộc Cảng' : 'Hồng Vân';
        opts.onActivityChange?.({ kind: 'hall_walk', hallId: hall.id, detail: hallLabel, lastAction: `Vào Sảnh ${hallLabel}` });
      }
      await ensureLocalRig();
      void connectHallWs(hall.id as HallId);
    }

    // Cue Rack Closet
    function refreshCueList() {
      listEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.id === selectedCue));
        b.classList.toggle('worn', b.dataset.id === inventory.equipped());
        b.disabled = savingCue;
      });
      equipBtn.disabled = savingCue || selectedCue === inventory.equipped();
      equipBtn.textContent = savingCue ? 'Đang lưu…' : equipBtn.disabled ? 'Đang trang bị' : 'Trang bị';
    }

    function closeRack() {
      activeRack = undefined;
      closetEl.hidden = true;
      camera.clearViewOffset();
      lastOverlayCloseAt = performance.now();
      (document.activeElement as HTMLElement | null)?.blur?.();
      syncPcHints();
      syncPointerLockState();
      if (shouldCapturePointer()) requestCameraPointerLock();
    }

    function openRack(rack: Rack) {
      clearAllInputs();
      exitPointerLock();
      activeRack = rack;
      closetEl.hidden = false;
      closetStatus.textContent = '';
      const owned = CUE_IDS.filter((id) => inventory.owns(id));
      selectedCue = owned.includes(inventory.equipped()) ? inventory.equipped() : owned[0];
      listEl.replaceChildren();
      for (const id of owned) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.id = id;
        const img = document.createElement('img');
        img.alt = '';
        img.src = getCueCardThumbnailDataUrl(id);
        b.append(img, CUES[id].name);
        b.onclick = () => {
          selectedCue = id;
          closetStatus.textContent = '';
          refreshCueList();
        };
        listEl.append(b);
      }
      refreshCueList();
      syncPcHints();
    }

    closetEl.querySelector('header button')!.addEventListener('click', closeRack, sigOpts);
    equipBtn.onclick = async () => {
      if (savingCue || !activeRack) return;
      savingCue = true;
      refreshCueList();
      try {
        closetStatus.textContent = await inventory.equip(selectedCue);
        localRigCue = selectedCue;
        if (localRig) setChampionRigCue(localRig, localRigCue, assets.cueTemplates);
        tablePlay?.setCueModel(localRigCue);
        sendHallWs({ __sys: 'hall_cue', cue: localRigCue });
      } catch {
        closetStatus.textContent = 'Không lưu được cơ.';
      } finally {
        savingCue = false;
        if (!disposed) refreshCueList();
      }
    };

    function interact() {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (openBoardIdx !== null) {
        closeScoreboard();
        return;
      }
      if (activeRack) {
        closeRack();
        return;
      }
      if (seatChairIdx >= 0) {
        standUpFromChair();
        opts.onUiClick?.('back');
        return;
      }
      if (nearScoreboardIdx >= 0) {
        openScoreboard(nearScoreboardIdx);
        return;
      }
      if (nearChairIdx >= 0) {
        sitOnChair(nearChairIdx);
        return;
      }
      if (activePromptRack) {
        openRack(activePromptRack);
      }
    }

    function projectOverlayEl(el: HTMLElement, worldX: number, worldY: number, worldZ: number, visible: boolean) {
      if (!visible) {
        el.hidden = true;
        return;
      }
      projV.set(worldX, worldY, worldZ).project(camera);
      if (projV.z < -1 || projV.z > 1) {
        el.hidden = true;
        return;
      }
      const x = (projV.x * 0.5 + 0.5) * root.clientWidth;
      const y = (-projV.y * 0.5 + 0.5) * root.clientHeight;
      el.hidden = false;
      el.style.transform = `translate(-50%, -100%) translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }

    function applyCameraDelta(dx: number, dy: number, sensScale = 1.0) {
      if (tablePlay?.isSeated() && tablePlay.aimMode) {
        if (!tablePlay.canLocalShoot() || tablePlay.isCharging) return;
        const fine = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const mult = (fine ? 0.0014 : 0.0052) * sensScale;
        let elevDelta = 0;
        if (!tablePlay.placementTopView && (Math.abs(dy) > Math.abs(dx) * 0.32 || tablePlay.elevationDeg > 6)) {
          elevDelta = dy * 0.25 * sensScale;
        }
        tablePlay.rotateAim(dx * mult, elevDelta);
        return;
      }
      camYaw -= dx * 0.005 * sensScale;
      camPitch = T.MathUtils.clamp(camPitch - dy * 0.0038 * sensScale, -1.05, 0.72);
    }

    function tick(now: number) {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);
      if (document.hidden) {
        lastFrameAt = now;
        return;
      }
      const rawDt = (now - lastFrameAt) / 1000;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));
      lastFrameAt = now;
      simTime += dt;
      if (gfx.adaptiveQuality && rawDt > 0 && rawDt < 0.25) {
        hallQualityCooldown = Math.max(0, hallQualityCooldown - rawDt);
        hallFrameDtAccum += rawDt;
        hallFrameCount += 1;
        if (hallFrameCount >= 36 && hallQualityCooldown <= 0) {
          const avgDt = hallFrameDtAccum / hallFrameCount;
          hallFrameDtAccum = 0;
          hallFrameCount = 0;
          const downDt = deviceTier.lowEnd || deviceTier.mobile ? 1 / 25 : 1 / 38;
          const upDt = deviceTier.lowEnd || deviceTier.mobile ? 1 / 29 : 1 / 50;
          const minScale = gfx.preset === 'high' ? 0.78 : !gfx.antialias ? 0.65 : 0.7;
          if (avgDt > downDt && hallQualityScale > minScale) {
            hallQualityScale = Math.max(minScale, Number((hallQualityScale - 0.08).toFixed(2)));
            resize();
            hallQualityCooldown = 3.0;
          } else if (avgDt < upDt && hallQualityScale < 1.0) {
            hallQualityScale = Math.min(1.0, Number((hallQualityScale + 0.06).toFixed(2)));
            resize();
            hallQualityCooldown = 4.0;
          }
        }
      }

      // Update active in-hall 240Hz physics, cue stick visuals & rail chalk spin
      tablePlay?.update(dt);
      room?.updateTableChalk(dt);
      if (tablePlay?.isCharging) syncPowerVisual();
      if (tablePlay?.isSeated() && !tablePlay.aimMode && !settingsOpen && chalkSpinEl.hidden) {
        playChalkBtn.hidden = !tablePlay.needsChalkPrompt(pos.x, pos.z);
      }

      const inAim = Boolean(tablePlay?.isSeated() && tablePlay.aimMode);
      const fineAim = keys.has('ShiftLeft') || keys.has('ShiftRight');

      // Keyboard fine-aim (A/D) & elevation (W/S) while aiming (locked while charging power!)
      if (inAim && tablePlay?.canLocalShoot() && !tablePlay.isCharging && !isOverlayBlockingCamera()) {
        const rotRate = fineAim ? 0.38 : 1.15;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) tablePlay.rotateAim(-rotRate * dt, 0);
        if (keys.has('KeyD') || keys.has('ArrowRight')) tablePlay.rotateAim(rotRate * dt, 0);
        if (keys.has('KeyW') || keys.has('ArrowUp')) tablePlay.rotateAim(0, -34 * dt);
        if (keys.has('KeyS') || keys.has('ArrowDown')) tablePlay.rotateAim(0, 34 * dt);
      }

      // 1. Local walking movement (only when NOT in table aim view)
      const axis = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
      const f = axis('KeyW', 'ArrowUp') - axis('KeyS', 'ArrowDown') - joyZ;
      const r = axis('KeyD', 'ArrowRight') - axis('KeyA', 'ArrowLeft') + joyX;
      const mag = Math.hypot(f, r);
      // Safety net: if it becomes opponent's turn and player presses movement, auto-exit aim immediately
      if (inAim && tablePlay && !tablePlay.canLocalShoot() && !tablePlay.isSimulating() && mag > 0.08 && !isOverlayBlockingCamera()) {
        tablePlay.aimMode = false;
        exitPointerLock();
        smoothCamLookInit = false;
        syncPlayHud();
      }
      const effectiveInAim = Boolean(tablePlay?.isSeated() && tablePlay.aimMode);
      const canMove = !effectiveInAim && !isOverlayBlockingCamera();
      if (canMove && mag > 0.04) {
        if (seatChairIdx >= 0) standUpFromChair();
        if (localEmote) localEmote = null;
        if (emoteMenuOpen) closeEmoteMenu();
        const speed = 3.15 * Math.min(1, mag);
        const step = (speed * dt) / Math.max(1, mag);
        const c = Math.cos(camYaw);
        const s = Math.sin(camYaw);
        const vx = (r * c - f * s) * step;
        const vz = (-f * c - r * s) * step;
        const startX = pos.x, startZ = pos.z;
        move(hall, pos, vx, vz);
        // Slide along neighbouring players, respecting the hall walls and furniture.
        for (const other of remotes.values()) {
          const seat = hallChairs[other.seatChair];
          const dx = pos.x - (seat?.x ?? other.curX), dz = pos.z - (seat?.z ?? other.curZ);
          const distance = Math.hypot(dx,dz);
          if (distance < MIN_PLAYER_SEPARATION && distance > .0001) {
            const push = Math.min(step, MIN_PLAYER_SEPARATION-distance)/distance;
            move(hall,pos,dx*push,dz*push);
          }
        }
        walkSpeed = Math.min(speed, Math.hypot(pos.x-startX,pos.z-startZ)/dt);
        // Keep the torso looking along the camera while sidestepping/backpedalling.
        const diff = Math.atan2(Math.sin(camYaw-avatarYaw),Math.cos(camYaw-avatarYaw));
        avatarYaw += diff * (1-Math.exp(-12*dt));
      } else {
        walkSpeed = 0;
      }

      // Sync standing position to frozen pre-shot/aim table pose (never drifts with rolling cue ball!)
      if (effectiveInAim && tablePlay && (tablePlay.canLocalShoot() || tablePlay.isSimulating())) {
        const stand = tablePlay.getStandingPose();
        if (stand) {
          pos.x = stand.x;
          pos.z = stand.z;
          avatarYaw = stand.yaw;
          walkSpeed = 0;
        }
      }

      // 2. Proximity detection: Scoreboards, Bar Stools/Sofas & Cue Racks (strict closest-wins; NO table-side open!)
      const chairs = hallChairs;
      nearScoreboardIdx = -1;
      let bestSb = 1.85;
      for (const sb of hall.scoreboards) {
        const d = Math.hypot(pos.x - sb.x, pos.z - sb.z);
        if (d < bestSb) {
          bestSb = d;
          nearScoreboardIdx = sb.tableIndex;
        }
      }

      nearChairIdx = -1;
      let bestCh = 1.4;
      for (let i = 0; i < chairs.length; i++) {
        const d = Math.hypot(pos.x - chairs[i].x, pos.z - chairs[i].z);
        if (d < bestCh && !chairOccupied(i)) {
          bestCh = d;
          nearChairIdx = i;
        }
      }

      nearbyRack = display?.update(pos, activeRack ? selectedCue : inventory.equipped(), activeRack);
      const bestRack = nearbyRack ? Math.hypot(pos.x - nearbyRack.x, pos.z - nearbyRack.z) : Infinity;
      activePromptRack = nearbyRack;

      // Pick strictly ONE closest interactable so scoreboard, chair & cue rack never collide
      const winSb = nearScoreboardIdx >= 0 ? bestSb : Infinity;
      const winCh = nearChairIdx >= 0 ? bestCh : Infinity;
      const winRack = activePromptRack && bestRack < 1.84 ? bestRack : Infinity;
      const bestWin = Math.min(winSb, winCh, winRack);
      if (bestWin < Infinity) {
        if (winSb === bestWin) {
          nearChairIdx = -1;
          activePromptRack = undefined;
        } else if (winCh === bestWin) {
          nearScoreboardIdx = -1;
          activePromptRack = undefined;
        } else {
          nearScoreboardIdx = -1;
          nearChairIdx = -1;
        }
      } else {
        nearScoreboardIdx = -1;
        nearChairIdx = -1;
        activePromptRack = undefined;
      }

      // Nearest Table (< 5m) for lightweight live shot subscription
      let nextNearTable = tablePlay?.isSeated() ? tablePlay.activeTableIndex : -1;
      if (nextNearTable < 0) {
        let bestTblDist = 5.0;
        for (let i = 0; i < hall.tables.length; i++) {
          const t = hall.tables[i];
          const d = Math.hypot(pos.x - t.x, pos.z - t.z);
          if (d < bestTblDist) {
            bestTblDist = d;
            nextNearTable = i;
          }
        }
      }
      if (nextNearTable !== nearTableIdx) {
        nearTableIdx = nextNearTable;
        sendHallWs({ __sys: 'hall_near', table: nearTableIdx });
      }

      // Contextual single prompt pill (mobile: tap-object hint; PC: press-key hint)
      const uiBlocked = inAim || isOverlayBlockingCamera();
      let promptLabel = '';
      if (!uiBlocked) {
        if (seatChairIdx >= 0) {
          promptLabel = isDesktop ? 'Nhấn E để đứng dậy' : 'Nhấp để đứng dậy';
        } else if (nearScoreboardIdx >= 0) {
          promptLabel = isDesktop
            ? `Nhấn E để mở bảng điểm Bàn 0${nearScoreboardIdx + 1}`
            : 'Nhấp vào bảng điểm để tương tác';
        } else if (nearChairIdx >= 0) {
          const isStool = chairs[nearChairIdx]?.kind === 'stool';
          promptLabel = isDesktop
            ? isStool
              ? 'Nhấn E để ngồi ghế bar'
              : 'Nhấn E để ngồi sofa'
            : isStool
            ? 'Nhấp vào ghế bar để tương tác'
            : 'Nhấp vào ghế sofa để tương tác';
        } else if (activePromptRack) {
          promptLabel = isDesktop ? 'Nhấn E để mở tủ cơ' : 'Nhấp vào tủ cơ để tương tác';
        }
      }
      useBtn.hidden = !promptLabel;
      useBtn.classList.toggle('is-hint-pill', !isDesktop);
      if (promptLabel && useBtn.textContent !== promptLabel) {
        useBtn.textContent = promptLabel;
      }

      // 3. Throttled pose + live aiming broadcast (only while actively able to shoot; stops crouching after ball is struck!)
      const sendAimActive =
        effectiveInAim && tablePlay?.isSeated() && tablePlay.canLocalShoot();
      const curAimTbl = sendAimActive && tablePlay ? tablePlay.activeTableIndex : -1;
      const curAimAng = sendAimActive && tablePlay ? tablePlay.aimAngle : 0;
      const curAimElev = sendAimActive && tablePlay ? tablePlay.elevationDeg : 5;
      const curAimPull = sendAimActive && tablePlay ? tablePlay.getPullbackNorm() : 0;
      const curAimTipX = sendAimActive && tablePlay ? tablePlay.tipOffsetX : 0;
      const curAimTipY = sendAimActive && tablePlay ? tablePlay.tipOffsetY : 0;
      const aimChanged =
        curAimTbl !== lastSentAimTable ||
        (curAimTbl >= 0 &&
          (Math.abs(curAimAng - lastSentAimAngle) > 0.025 ||
            Math.abs(curAimPull - lastSentPull) > 0.035 ||
            Math.abs(curAimElev - lastSentElev) > 1.5 ||
            Math.abs(curAimTipX - lastSentTipX) > 0.05 ||
            Math.abs(curAimTipY - lastSentTipY) > 0.05));
      const movedEnough =
        aimChanged ||
        Math.hypot(pos.x - lastSentX, pos.z - lastSentZ) > 0.035 ||
        Math.abs(avatarYaw - lastSentYaw) > 0.08 ||
        (walkSpeed === 0 && lastSentSpeed > 0.05) ||
        seatChairIdx !== lastSentChair;
      if (movedEnough && now - lastPoseSentAt >= 100) {
        lastPoseSentAt = now;
        lastSentX = pos.x;
        lastSentZ = pos.z;
        lastSentYaw = avatarYaw;
        lastSentSpeed = walkSpeed;
        lastSentChair = seatChairIdx;
        lastSentAimTable = curAimTbl;
        lastSentAimAngle = curAimAng;
        lastSentElev = curAimElev;
        lastSentPull = curAimPull;
        lastSentTipX = curAimTipX;
        lastSentTipY = curAimTipY;
        const poseMsg: Record<string, unknown> = {
          __sys: 'hall_pose',
          x: Math.round(pos.x * 100) / 100,
          z: Math.round(pos.z * 100) / 100,
          yaw: Math.round(avatarYaw * 100) / 100,
          speed: Math.round(walkSpeed * 100) / 100,
          seatChair: seatChairIdx,
          aimTable: curAimTbl,
        };
        if (curAimTbl >= 0) {
          poseMsg.aimAngle = Math.round(curAimAng * 1000) / 1000;
          poseMsg.elev = Math.round(curAimElev * 10) / 10;
          poseMsg.pull = Math.round(curAimPull * 1000) / 1000;
          poseMsg.tipX = Math.round(curAimTipX * 1000) / 1000;
          poseMsg.tipY = Math.round(curAimTipY * 1000) / 1000;
        }
        sendHallWs(poseMsg);
      }

      // 4. Local Champion Rig & Camera
      const seatedPos = seatChairIdx >= 0 ? chairs[seatChairIdx] : null;
      if (seatedPos?.kind === 'stool' && !effectiveInAim && !activeRack) {
        const swivelDiff = Math.atan2(Math.sin(camYaw - avatarYaw), Math.cos(camYaw - avatarYaw));
        avatarYaw += swivelDiff * Math.min(1, 14 * dt);
      }
      const bodyX = seatedPos ? seatedPos.x : pos.x;
      const bodyY = seatedPos ? seatedPos.y : 0;
      const bodyZ = seatedPos ? seatedPos.z : pos.z;
      const bodyYaw = seatedPos ? (seatedPos.kind === 'stool' ? avatarYaw : seatedPos.yaw) : avatarYaw;
      if (localEmote) {
        localEmote.time += dt;
        if (localEmote.time >= localEmote.duration) localEmote = null;
      }
      if (localRig) {
        const showAimRig = effectiveInAim && aimThirdPerson && !tablePlay?.placementTopView;
        const showWalkRig = !effectiveInAim && (thirdPerson || localEmote !== null);
        localRig.root.visible = !activeRack && (effectiveInAim ? showAimRig : showWalkRig);
        localRig.root.position.set(bodyX, bodyY, bodyZ);
        localRig.root.rotation.y = bodyYaw;
        const aimWorldCue = showAimRig ? tablePlay?.getWorldCueLine() ?? null : null;
        const rigHoldsAimCue = Boolean(showAimRig && localRig.isNativeMixamo && aimWorldCue);
        tablePlay?.setStandaloneCueVisible(!rigHoldsAimCue);
        if (localRig.root.visible) {
          poseChampionAvatar(localRig, {
            matchCarry: true,
            mode: showAimRig ? 'aim' : seatedPos ? 'sit' : walkSpeed > 0.12 ? 'walk' : 'idle',
            walkSpeed,
            pullback: showAimRig ? tablePlay?.getPullbackNorm() ?? 0 : 0,
            strikeThrust: showAimRig ? tablePlay?.getStrikeThrustNorm() ?? 0 : 0,
            elevationDeg: showAimRig ? tablePlay?.elevationDeg ?? 5 : 5,
            time: simTime,
            dt,
            showCue: showAimRig ? rigHoldsAimCue : !seatedPos,
            worldCue: aimWorldCue,
            idleClock: now / 1000,
            onIdleSound: opts.onIdleSound,
            emote:
              !showAimRig && localEmote
                ? { id: localEmote.id, time: localEmote.time, progress: localEmote.time / localEmote.duration }
                : null,
          });
        }
      } else {
        tablePlay?.setStandaloneCueVisible(true);
      }

      if (activeRack) {
        smoothCamLookInit = false;
        if (Math.abs(camera.fov - 62) > 0.05) {
          camera.fov += (62 - camera.fov) * (1 - Math.exp(-10 * dt));
          camera.updateProjectionMatrix();
        }
        const w = root.clientWidth;
        const h = root.clientHeight;
        const panel = closetEl.offsetWidth;
        const distance = Math.max(1.51, (0.65 * h) / Math.max(1, w - panel));
        camera.setViewOffset(w, h, panel / 2, 0, w, h);
        camera.position.set(activeRack.x + activeRack.nx * distance, 1.29, activeRack.z + activeRack.nz * distance);
        camera.rotation.set(0, activeRack.yaw, 0, 'YXZ');
      } else if (effectiveInAim && tablePlay) {
        // Exact 1:1 Dolly Zoom FOV (50° default) & damped lookAt matching BilliardsScene.ts:1685-1833
        const targetZoom = Math.max(0.55, Math.min(1.55, tablePlay.cameraZoom));
        smoothAimZoom += (targetZoom - smoothAimZoom) * (1 - Math.exp(-12 * dt));
        const targetFov = Math.max(40, Math.min(62, 50 + (1 - smoothAimZoom) * 14));
        if (Math.abs(camera.fov - targetFov) > 0.02) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-10 * dt));
          camera.updateProjectionMatrix();
        }
        const aimPose = tablePlay.getAimCameraPose(aimThirdPerson);
        if (aimPose) {
          const limX = hall.width / 2 - 0.34;
          const limZ = hall.depth / 2 - 0.34;
          aimPose.pos.x = Math.max(-limX, Math.min(limX, aimPose.pos.x));
          aimPose.pos.z = Math.max(-limZ, Math.min(limZ, aimPose.pos.z));
          const damp = tablePlay.isSimulating() ? 5.5 : 8;
          const alpha = 1 - Math.exp(-damp * dt);
          camera.position.lerp(aimPose.pos, alpha);
          if (!smoothCamLookInit) {
            smoothCamLook.copy(aimPose.lookAt);
            smoothCamLookInit = true;
          } else {
            smoothCamLook.lerp(aimPose.lookAt, alpha);
          }
          camera.lookAt(smoothCamLook);
        }
      } else if (thirdPerson || localEmote !== null) {
        smoothCamLookInit = false;
        if (Math.abs(camera.fov - 62) > 0.05) {
          camera.fov += (62 - camera.fov) * (1 - Math.exp(-10 * dt));
          camera.updateProjectionMatrix();
        }
        const zoom = tablePlay?.cameraZoom ?? 1.0;
        const distBack = (seatedPos ? 2.05 : 2.35) * zoom;
        const rawCamX = bodyX + Math.sin(camYaw) * distBack;
        const rawCamZ = bodyZ + Math.cos(camYaw) * distBack;
        const limX = hall.width / 2 - 0.38;
        const limZ = hall.depth / 2 - 0.38;
        eyeTarget.set(
          Math.max(-limX, Math.min(limX, rawCamX)),
          seatedPos ? bodyY + 1.46 : 1.82 - Math.sin(camPitch) * 0.55,
          Math.max(-limZ, Math.min(limZ, rawCamZ))
        );
        camera.position.lerp(eyeTarget, 1 - Math.exp(-22 * dt));
        camera.lookAt(bodyX, seatedPos ? bodyY + 0.96 : 1.32, bodyZ);
      } else {
        smoothCamLookInit = false;
        if (Math.abs(camera.fov - 62) > 0.05) {
          camera.fov += (62 - camera.fov) * (1 - Math.exp(-10 * dt));
          camera.updateProjectionMatrix();
        }
        eyeTarget.set(bodyX, seatedPos ? bodyY + 1.24 : 1.61, bodyZ);
        camera.position.copy(eyeTarget);
        camera.rotation.set(camPitch, camYaw, 0, 'YXZ');
      }

      // 5. Remote 3D Champions with live aiming, 2-hand worldCue IK, strike animation & emotes!
      for (const rem of remotes.values()) {
        const alpha = 1 - Math.exp(-11 * dt);
        rem.curX += (rem.targetX - rem.curX) * alpha;
        rem.curZ += (rem.targetZ - rem.curZ) * alpha;
        const yawDiff = Math.atan2(Math.sin(rem.targetYaw - rem.curYaw), Math.cos(rem.targetYaw - rem.curYaw));
        rem.curYaw += yawDiff * alpha;
        if (rem.emote) {
          rem.emote.time += dt;
          if (rem.emote.time >= rem.emote.duration) rem.emote = null;
        }
        const aimAlpha = 1 - Math.exp(-14 * dt);
        const aimDiff = Math.atan2(
          Math.sin(rem.targetAimAngle - rem.curAimAngle),
          Math.cos(rem.targetAimAngle - rem.curAimAngle)
        );
        rem.curAimAngle += aimDiff * aimAlpha;
        rem.curElev += (rem.targetElev - rem.curElev) * aimAlpha;
        rem.curPull += (rem.targetPull - rem.curPull) * aimAlpha;

        let remStrikePull = 0;
        let remStrikeThrust = 0;
        let remWorldCue: ReturnType<HallTablePlay['buildWorldCueLineForTable']> | null = null;
        let isRemAiming = false;
        let remElev = rem.curElev;

        if (rem.strikeAnim && tablePlay) {
          rem.strikeAnim.timer += dt;
          const st = sampleStroke(rem.strikeAnim.timer, rem.strikeAnim.params.power);
          remStrikePull = st.pullback;
          remStrikeThrust = st.thrust;
          remElev = rem.strikeAnim.params.elevationDeg;
          remWorldCue = tablePlay.buildWorldCueLineForTable(
            rem.strikeAnim.tableIndex,
            rem.strikeAnim.mode,
            rem.strikeAnim.anchorBall.pos,
            rem.strikeAnim.anchorBall.radius,
            rem.strikeAnim.params.aimAngle,
            rem.strikeAnim.params.elevationDeg,
            rem.strikeAnim.params.tipOffsetX,
            rem.strikeAnim.params.tipOffsetY,
            cueTravel(st.pullback, st.thrust)
          );
          isRemAiming = true;
          if (st.done) {
            rem.strikeAnim = null;
          }
        } else if (rem.aimTable >= 0 && rem.seatChair < 0 && !rem.emote && tablePlay) {
          const tblSummary = activeHallTables[rem.aimTable];
          const tblMode = tblSummary?.gameMode ?? 'pool8';
          const cueBallInfo = tablePlay.getTableCueBallPos(rem.aimTable, tblMode, tblSummary?.balls, tblSummary);
          if (cueBallInfo) {
            remWorldCue = tablePlay.buildWorldCueLineForTable(
              rem.aimTable,
              tblMode,
              cueBallInfo.pos,
              cueBallInfo.radius,
              rem.curAimAngle,
              rem.curElev,
              rem.tipX,
              rem.tipY,
              cueTravel(rem.curPull, 0)
            );
            remStrikePull = rem.curPull;
            isRemAiming = true;
          }
        }

        const remChair = !isRemAiming && rem.seatChair >= 0 ? chairs[rem.seatChair] : null;
        const rx = remChair ? remChair.x : rem.curX;
        const ry = remChair ? remChair.y : 0;
        const rz = remChair ? remChair.z : rem.curZ;
        const ryaw = remChair ? (remChair.kind === 'stool' ? rem.curYaw : remChair.yaw) : rem.curYaw;
        const distToCam = Math.hypot(rx - camera.position.x, rz - camera.position.z);
        camera.getWorldDirection(camForward);
        toRem.set(rx - camera.position.x, 0, rz - camera.position.z);
        const behindCam = distToCam > 2.5 && toRem.normalize().dot(camForward) < -0.25;

        if (rem.rig) {
          rem.rig.root.position.set(rx, ry, rz);
          rem.rig.root.rotation.y = ryaw;
          setChampionRigLod(rem.rig, distToCam >= 6.5 && !isRemAiming);
          rem.lodAccum += dt;
          // Never throttle aiming/strike/emote animations with distance LOD
          const lodStep = isRemAiming || rem.emote !== null ? 0 : behindCam ? 0.25 : distToCam < 6.0 ? 0 : 0.05;
          if (rem.lodAccum >= lodStep) {
            const animDt = rem.lodAccum;
            rem.lodAccum = 0;
            poseChampionAvatar(rem.rig, {
              matchCarry: true,
              mode: isRemAiming ? 'aim' : remChair ? 'sit' : rem.speed > 0.12 ? 'walk' : 'idle',
              walkSpeed: isRemAiming ? 0 : rem.speed,
              pullback: remStrikePull,
              strikeThrust: remStrikeThrust,
              elevationDeg: remElev,
              time: simTime,
              dt: animDt,
              showCue: !remChair,
              worldCue: remWorldCue,
              idleClock: now / 1000,
              emote:
                !isRemAiming && rem.emote
                  ? { id: rem.emote.id, time: rem.emote.time, progress: rem.emote.time / rem.emote.duration }
                  : null,
            });
          }
        }
        const bubbleLive = now < rem.bubbleUntil;
        const remHeadY = remChair ? ry + 1.38 : (rem.rig?.info.heightMeters ?? 1.74) + 0.06;
        projectOverlayEl(rem.labelEl, rx, remHeadY, rz, !activeRack && distToCam < 11.0);
        projectOverlayEl(rem.bubbleEl, rx, remHeadY + 0.16, rz, !activeRack && bubbleLive && distToCam < 14.0);
      }

      const localBubbleLive = now < localBubbleUntil && thirdPerson && !activeRack && !inAim;
      const localBubbleY = seatedPos ? bodyY + 1.46 : (localRig?.info.heightMeters ?? 1.74) + 0.12;
      projectOverlayEl(localBubbleEl, bodyX, localBubbleY, bodyZ, localBubbleLive);

      if (room) {
        if (aaPass) aaPass.render(renderer, room.scene, camera);
        else renderer.render(room.scene, camera);
      }
    }

    // ---- Topbar, Emote, Settings & Play HUD bindings ----
    backBtn.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        // Ghost-click guard: prevent synthetic click after closing emote/modal overlays from exiting Hall
        if (performance.now() - lastOverlayCloseAt < 340) return;
        opts.onUiClick?.('back');
        if (tablePlay?.isSeated()) leaveActiveHallTable();
        onExit();
      },
      sigOpts
    );
    camBtn.addEventListener(
      'click',
      () => {
        thirdPerson = !thirdPerson;
        camBtn.textContent = thirdPerson ? '3P' : '1P';
        opts.onUiClick?.('tap');
      },
      sigOpts
    );
    chatBtn.addEventListener(
      'click',
      () => {
        opts.onUiClick?.('tap');
        setChatOpen(!chatOpen);
      },
      sigOpts
    );
    matchChatBtn.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        opts.onUiClick?.('tap');
        setChatOpen(!chatOpen);
      },
      sigOpts
    );
    chatSection.querySelector('[data-close-chat]')!.addEventListener('click', () => setChatOpen(false), sigOpts);
    boardSection.querySelector('[data-close-board]')!.addEventListener('click', closeScoreboard, sigOpts);
    boardBackdrop.addEventListener(
      'click',
      (e) => {
        if (e.target === boardBackdrop) closeScoreboard();
      },
      sigOpts
    );

    // Settings dialog bindings
    playMenuBtn.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        opts.onUiClick?.('tap');
        setSettingsOpen(!settingsOpen);
      },
      sigOpts
    );
    settingsBackdrop.querySelector('[data-close-settings]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        opts.onUiClick?.('back');
        setSettingsOpen(false);
      },
      sigOpts
    );
    settingsBackdrop.addEventListener(
      'click',
      (e) => {
        if (e.target === settingsBackdrop) {
          opts.onUiClick?.('back');
          setSettingsOpen(false);
        }
      },
      sigOpts
    );

    const applyBgm = (pct: number) => {
      bgmVolumePct = Math.max(0, Math.min(100, Math.round(pct)));
      if (bgmVolumePct > 0) lastNonZeroBgm = bgmVolumePct;
      opts.audioControls?.setBgmVolume(bgmVolumePct / 100);
      try {
        localStorage.setItem('bida3d_bgm_vol_pct', String(bgmVolumePct));
      } catch {
        // ignore
      }
      syncAudioSettingsUi();
    };
    const applySfx = (pct: number) => {
      sfxVolumePct = Math.max(0, Math.min(100, Math.round(pct)));
      if (sfxVolumePct > 0) lastNonZeroSfx = sfxVolumePct;
      opts.audioControls?.setSfxVolume(sfxVolumePct / 100);
      try {
        localStorage.setItem('bida3d_sfx_vol_pct', String(sfxVolumePct));
      } catch {
        // ignore
      }
      syncAudioSettingsUi();
    };
    const applyOpacity = (pct: number) => {
      hudTransparencyPct = Math.max(0, Math.min(85, Math.round(pct)));
      applyHudOpacityVar();
      try {
        localStorage.setItem('bida3d_hud_transparency_pct', String(hudTransparencyPct));
      } catch {
        // ignore
      }
      syncAudioSettingsUi();
    };

    bgmSlider.addEventListener('pointerdown', (e) => e.stopPropagation(), sigOpts);
    bgmSlider.addEventListener('input', () => applyBgm(Number(bgmSlider.value)), sigOpts);
    sfxSlider.addEventListener('pointerdown', (e) => e.stopPropagation(), sigOpts);
    sfxSlider.addEventListener('input', () => applySfx(Number(sfxSlider.value)), sigOpts);
    opacitySlider.addEventListener('pointerdown', (e) => e.stopPropagation(), sigOpts);
    opacitySlider.addEventListener('input', () => applyOpacity(Number(opacitySlider.value)), sigOpts);

    settingsBackdrop.querySelector('[data-set-bgm-mute]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        applyBgm(bgmVolumePct > 0 ? 0 : lastNonZeroBgm);
      },
      sigOpts
    );
    settingsBackdrop.querySelector('[data-set-sfx-mute]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        applySfx(sfxVolumePct > 0 ? 0 : lastNonZeroSfx);
      },
      sigOpts
    );
    settingsBackdrop.querySelectorAll<HTMLButtonElement>('[data-hud-lang]').forEach((btn) => {
      btn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          const lang = btn.dataset.hudLang;
          if (lang === 'vi' || lang === 'en') {
            opts.onUiClick?.('tap');
            setLocale(lang);
          }
        },
        sigOpts
      );
    });
    settingsBackdrop.querySelector('[data-set-aim-cam]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        aimThirdPerson = !aimThirdPerson;
        opts.onUiClick?.('tap');
        syncAudioSettingsUi();
      },
      sigOpts
    );
    settingsBackdrop.querySelector('[data-set-layout]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        opts.onUiClick?.('tap');
        setSettingsOpen(false);
        const profile = getHudProfile(isDesktop);
        openHudLayoutEditor({
          profile,
          onSave: () => applyHudLayoutToRoot(root, profile),
          onClose: () => {
            applyHudLayoutToRoot(root, profile);
            syncPlayHud();
          },
        });
      },
      sigOpts
    );
    settingsBackdrop.querySelector('[data-set-open-board]')!.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        if (tablePlay?.isSeated()) {
          const idx = tablePlay.activeTableIndex;
          setSettingsOpen(false);
          openScoreboard(idx);
        }
      },
      sigOpts
    );

    bindInstant(playBoardBtn, () => {
      if (tablePlay?.isSeated()) openScoreboard(tablePlay.activeTableIndex);
    });
    bindInstant(playChalkBtn, () => {
      tablePlay?.chalkCue(pos.x, pos.z);
    });
    bindInstant(playWalkBtn, () => {
      if (!tablePlay?.isSeated()) return;
      opts.onUiClick?.('tap');
      tablePlay.aimMode = false;
      syncPlayHud();
    });
    bindInstant(playEnterAimBtn, () => {
      if (!tablePlay?.isSeated() || !tablePlay.canLocalShoot()) return;
      if (seatChairIdx >= 0) standUpFromChair();
      opts.onUiClick?.('confirm');
      tablePlay.aimMode = true;
      syncPlayHud();
    });
    playLeaveBtns.forEach((btn) =>
      btn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          opts.onUiClick?.('back');
          leaveActiveHallTable();
        },
        sigOpts
      )
    );
    bindInstant(playRematchBtn, () => {
      if (!tablePlay?.isSeated()) return;
      opts.onUiClick?.('confirm');
      sendHallWs({ __sys: 'hall_table_rematch', table: tablePlay.activeTableIndex });
    });
    bindInstant(confirmBallBtn, () => {
      opts.onUiClick?.('confirm');
      tablePlay?.confirmBallInHand();
    });
    bindInstant(topViewBtn, () => {
      opts.onUiClick?.('tap');
      tablePlay?.togglePlacementTopView();
    });

    // Hold-to-charge & release-to-shoot Horizontal Power Bar (identical to GameHUD!)
    powerBarEl.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur?.();
        powerPtrId = e.pointerId;
        try {
          powerBarEl.setPointerCapture(powerPtrId);
        } catch {
          // ignore
        }
        tablePlay?.startCharge();
        syncPowerVisual();
      },
      sigOpts
    );
    const finishPowerPtr = (e: PointerEvent) => {
      if (powerPtrId !== e.pointerId) return;
      powerPtrId = -1;
      tablePlay?.releaseCharge();
      syncPowerVisual();
    };
    const cancelPowerPtr = (e: PointerEvent) => {
      if (powerPtrId !== e.pointerId) return;
      powerPtrId = -1;
      tablePlay?.cancelCharge();
      syncPowerVisual();
    };
    powerBarEl.addEventListener('pointerup', finishPowerPtr, sigOpts);
    powerBarEl.addEventListener('pointercancel', cancelPowerPtr, sigOpts);
    powerBarEl.addEventListener('lostpointercapture', cancelPowerPtr, sigOpts);
    window.addEventListener('pointerup', finishPowerPtr, sigOpts);
    window.addEventListener('pointercancel', cancelPowerPtr, sigOpts);

    // Cue-tip Spin Selector (double-click resets tip & elevation to 5 deg)
    const applyTipPointer = (e: PointerEvent) => {
      const r = tipFaceEl.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      const ny = -((e.clientY - r.top) / r.height - 0.5) * 2;
      tablePlay?.setCueTip(nx, ny);
      updateTipDot();
    };
    tipFaceEl.addEventListener(
      'pointerdown',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        tipPtrId = e.pointerId;
        try {
          tipFaceEl.setPointerCapture(tipPtrId);
        } catch {
          // ignore
        }
        applyTipPointer(e);
      },
      sigOpts
    );
    tipFaceEl.addEventListener(
      'pointermove',
      (e) => {
        if (tipPtrId !== e.pointerId) return;
        applyTipPointer(e);
      },
      sigOpts
    );
    tipFaceEl.addEventListener(
      'pointerup',
      (e) => {
        if (tipPtrId === e.pointerId) tipPtrId = -1;
      },
      sigOpts
    );
    tipFaceEl.addEventListener(
      'dblclick',
      (e) => {
        e.stopPropagation();
        tablePlay?.resetTipOffset();
        updateTipDot();
      },
      sigOpts
    );

    bindInstant(useBtn, interact);

    // Emote button: use click (with pointerdown stopPropagation) to prevent any ghost-click fallthrough!
    emoteBtn.addEventListener('pointerdown', (e) => e.stopPropagation(), sigOpts);
    emoteBtn.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (emoteMenuOpen) {
          closeEmoteMenu();
        } else {
          emoteMenuOpen = true;
          renderEmoteMenu();
          emoteMenuEl.hidden = false;
          emoteBtn.classList.add('is-on');
          emoteBtn.setAttribute('aria-expanded', 'true');
        }
      },
      sigOpts
    );

    chatForm.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        const text = chatInput.value.trim().slice(0, 60);
        if (!text) return;
        const sent = sendHallWs({ __sys: 'hall_chat', text });
        if (!sent) {
          showCalloutBanner('Đang kết nối lại sảnh...');
          if (!ws || ws.readyState === WebSocket.CLOSED) void connectHallWs(hall.id as HallId);
          return;
        }
        chatInput.value = '';
        if (!isDesktop) setChatOpen(false);
      },
      sigOpts
    );

    // ---- Pointer Lock & Keyboard Handling (1:1 with PlayerController) ----
    document.addEventListener(
      'pointerlockchange',
      () => {
        if (disposed) return;
        const locked = document.pointerLockElement === canvas;
        if (locked) {
          intentionalPointerUnlock = false;
          syncCanvasCursorStyle();
          syncPcHints();
          return;
        }
        if (lockedMouseCharging) {
          lockedMouseCharging = false;
          tablePlay?.cancelCharge();
          syncPowerVisual();
        }
        lookId = -1;
        const wasIntentional = intentionalPointerUnlock;
        intentionalPointerUnlock = false;
        if (!wasIntentional) {
          clearAllInputs();
        }
        if (
          !wasIntentional &&
          isDesktop &&
          !cursorUnlocked &&
          !document.hidden &&
          !isOverlayBlockingCamera()
        ) {
          lastPointerLockEscAt = performance.now();
          if (tablePlay?.isSeated()) {
            setSettingsOpen(true);
            return;
          }
          setCursorUnlocked(true, false);
          return;
        }
        syncCanvasCursorStyle();
        syncPcHints();
      },
      sigOpts
    );

    window.addEventListener(
      'mousemove',
      (e) => {
        if (disposed || document.pointerLockElement !== canvas) return;
        if (isOverlayBlockingCamera()) return;
        const dx = e.movementX || 0;
        const dy = e.movementY || 0;
        if (dx === 0 && dy === 0) return;
        applyCameraDelta(dx, dy, 0.52);
      },
      sigOpts
    );

    function handleEscape() {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (chatOpen) {
        setChatOpen(false);
        return;
      }
      if (openBoardIdx !== null) {
        closeScoreboard();
        return;
      }
      if (activeRack) {
        closeRack();
        return;
      }
      if (emoteMenuOpen) {
        closeEmoteMenu();
        return;
      }
      if (tablePlay?.isSeated()) {
        setSettingsOpen(true);
        return;
      }
      if (seatChairIdx >= 0) {
        standUpFromChair();
        return;
      }
      onExit();
    }

    function normalizeMoveCode(e: KeyboardEvent): string | null {
      if (/^(Key[WASD]|Arrow(Left|Right|Up|Down)|ShiftLeft|ShiftRight)$/.test(e.code)) {
        return e.code;
      }
      const k = e.key.toLowerCase();
      if (k === 'w') return 'KeyW';
      if (k === 'a') return 'KeyA';
      if (k === 's') return 'KeyS';
      if (k === 'd') return 'KeyD';
      if (k === 'arrowup') return 'ArrowUp';
      if (k === 'arrowdown') return 'ArrowDown';
      if (k === 'arrowleft') return 'ArrowLeft';
      if (k === 'arrowright') return 'ArrowRight';
      if (k === 'shift') return 'ShiftLeft';
      return null;
    }

    const keyOpts = { capture: true, signal: abort.signal };

    window.addEventListener(
      'keydown',
      (e) => {
        if (disposed) return;
        const targetEl = e.target instanceof HTMLElement ? e.target : null;
        const inHallTextField = Boolean(
          targetEl &&
            root.contains(targetEl) &&
            !targetEl.closest('[hidden]') &&
            (targetEl instanceof HTMLTextAreaElement ||
              (targetEl instanceof HTMLInputElement && targetEl.type !== 'range' && targetEl.type !== 'checkbox') ||
              targetEl instanceof HTMLSelectElement)
        );
        if (!chatOpen && targetEl && !root.contains(targetEl) && (targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement)) {
          targetEl.blur();
        }
        e.stopPropagation();

        if (e.code === 'Escape') {
          e.preventDefault();
          clearAllInputs();
          if (!e.repeat && performance.now() - lastPointerLockEscAt > 180) {
            handleEscape();
          }
          return;
        }
        if (chatOpen || inHallTextField) return;

        if (e.code === 'Enter' && !e.repeat && !isOverlayBlockingCamera()) {
          e.preventDefault();
          setChatOpen(true);
          return;
        }

        const fk = e.key.toLowerCase();
        if (fk === 'f1' || fk === 'f2' || fk === 'f3' || fk === 'f4' || fk === 'f5') {
          e.preventDefault();
          if (!e.repeat && !isOverlayBlockingCamera()) {
            const idx = Number(fk.slice(1)) - 1;
            const eid = loadEmoteLoadout()[idx];
            if (eid) triggerLocalEmote(eid);
          }
          return;
        }
        if (isOverlayBlockingCamera()) return;

        if (e.code === 'KeyF' && !e.repeat && tablePlay?.isSeated()) {
          e.preventDefault();
          if (!tablePlay.aimMode && !tablePlay.canLocalShoot()) return;
          if (!tablePlay.aimMode && seatChairIdx >= 0) standUpFromChair();
          tablePlay.aimMode = !tablePlay.aimMode;
          syncPlayHud();
          if (tablePlay.aimMode && isDesktop && !cursorUnlocked) requestCameraPointerLock();
          return;
        }

        if ((e.code === 'KeyC' || fk === 'c') && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          if (tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.matchState?.ballInHand && tablePlay.canLocalShoot()) {
            tablePlay.confirmBallInHand();
          } else if (isDesktop) {
            setCursorUnlocked(!cursorUnlocked, true);
          }
          return;
        }

        if (e.code === 'KeyB' && !e.repeat && tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.matchState?.ballInHand) {
          e.preventDefault();
          tablePlay.togglePlacementTopView();
          return;
        }

        if (e.code === 'KeyQ' && tablePlay?.isSeated() && tablePlay.aimMode) {
          tablePlay.peekUp = true;
          return;
        }

        if (e.code === 'KeyK' && !e.repeat && tablePlay?.isSeated()) {
          e.preventDefault();
          tablePlay.chalkCue(pos.x, pos.z);
          return;
        }

        if (e.code === 'Space' && tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.canLocalShoot()) {
          e.preventDefault();
          if (!e.repeat && !tablePlay.isCharging) {
            tablePlay.startCharge();
            syncPowerVisual();
          }
          return;
        }

        if (e.code === 'KeyV' && !e.repeat) {
          if (tablePlay?.isSeated() && tablePlay.aimMode) {
            aimThirdPerson = !aimThirdPerson;
            syncAudioSettingsUi();
          } else {
            thirdPerson = !thirdPerson;
            camBtn.textContent = thirdPerson ? '3P' : '1P';
          }
          return;
        }

        if (e.code === 'KeyE' && !e.repeat && !(tablePlay?.isSeated() && tablePlay.aimMode)) {
          e.preventDefault();
          interact();
          return;
        }

        const moveCode = normalizeMoveCode(e);
        if (moveCode && !e.ctrlKey && !e.altKey && !e.metaKey) {
          if (!moveCode.startsWith('Shift')) e.preventDefault();
          keys.add(moveCode);
        }
      },
      keyOpts
    );

    window.addEventListener(
      'keyup',
      (e) => {
        keys.delete(e.code);
        const moveCode = normalizeMoveCode(e);
        if (moveCode) keys.delete(moveCode);
        if (e.key === 'Meta') {
          keys.clear();
        }
        if (e.code === 'KeyQ' && tablePlay) {
          tablePlay.peekUp = false;
        }
        if (e.code === 'Space' && tablePlay?.isCharging) {
          tablePlay.releaseCharge();
          syncPowerVisual();
        }
      },
      keyOpts
    );

    window.addEventListener(
      'blur',
      () => {
        intentionalPointerUnlock = true;
        clearAllInputs();
      },
      sigOpts
    );
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearAllInputs();
    }, sigOpts);

    // Mouse Wheel Dolly Zoom (0.55..1.55) + Shift+Wheel fine aim
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (isOverlayBlockingCamera()) return;
        e.preventDefault();
        if (e.shiftKey && tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.canLocalShoot() && !tablePlay.isCharging) {
          tablePlay.rotateAim(e.deltaY * 0.00045, 0);
          return;
        }
        const delta = Math.max(-180, Math.min(180, e.deltaY));
        tablePlay?.adjustZoom(delta * 0.00085, false);
      },
      { passive: false, signal: abort.signal }
    );

    // Canvas Pointer & 2-Finger Pinch Zoom
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (isOverlayBlockingCamera()) return;
        if (emoteMenuOpen) closeEmoteMenu();

        if (e.pointerType === 'touch') {
          if (isDesktop) {
            isDesktop = false;
            syncPlayHud();
          }
          touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (touchPointers.size >= 2) {
            lookId = -1;
            const pts = Array.from(touchPointers.values());
            pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            return;
          }
        }

        if (e.pointerType === 'mouse' && !isDesktop && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) {
          isDesktop = true;
          syncPlayHud();
        }
        (document.activeElement as HTMLElement | null)?.blur?.();

        // On PC with pointer-lock active (free-walk, sitting, or table play): click locks camera; LMB in aim charges!
        if (isDesktop && shouldCapturePointer()) {
          const wasLocked = document.pointerLockElement === canvas;
          if (!wasLocked) {
            requestCameraPointerLock();
          }
          if (
            e.button === 0 &&
            wasLocked &&
            tablePlay?.isSeated() &&
            tablePlay.aimMode &&
            tablePlay.canLocalShoot() &&
            !tablePlay.isCharging
          ) {
            lockedMouseCharging = true;
            tablePlay.startCharge();
            syncPowerVisual();
          }
          return;
        }

        if (lookId !== -1) return;
        lookId = e.pointerId;
        mx = downX = e.clientX;
        my = downY = e.clientY;
        isDraggingCueBall = false;
        if (tablePlay?.isSeated() && tablePlay.aimMode && tablePlay.matchState?.ballInHand && tablePlay.canLocalShoot()) {
          const rect = canvas.getBoundingClientRect();
          ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(ndc, camera);
          bedPlane.constant = -(tablePlay?.getCueBallBedPlaneY() ?? 0.8085);
          if (raycaster.ray.intersectPlane(bedPlane, planeHit)) {
            const grab = tablePlay.hitTestCueBallWorld(planeHit.x, planeHit.z, e.pointerType === 'touch');
            if (grab) {
              isDraggingCueBall = true;
              placeGrabOffsetX = grab.offsetX;
              placeGrabOffsetZ = grab.offsetZ;
            }
          }
        }
        try {
          canvas.setPointerCapture(lookId);
        } catch {
          // ignore
        }
      },
      sigOpts
    );

    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (document.pointerLockElement === canvas) return;
        if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
          touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (touchPointers.size >= 2) {
            const pts = Array.from(touchPointers.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            if (pinchPrevDist !== null && pinchPrevDist > 12 && dist > 12) {
              tablePlay?.adjustZoom(pinchPrevDist / dist, true);
            }
            pinchPrevDist = dist;
            return;
          }
        }
        if (e.pointerId !== lookId) return;
        const dx = e.clientX - mx;
        const dy = e.clientY - my;
        mx = e.clientX;
        my = e.clientY;
        if (
          isDraggingCueBall &&
          tablePlay?.isSeated() &&
          tablePlay.aimMode &&
          tablePlay.matchState?.ballInHand &&
          tablePlay.canLocalShoot()
        ) {
          const rect = canvas.getBoundingClientRect();
          ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(ndc, camera);
          bedPlane.constant = -(tablePlay?.getCueBallBedPlaneY() ?? 0.8085);
          if (raycaster.ray.intersectPlane(bedPlane, planeHit)) {
            tablePlay.moveCueBallWorld(planeHit.x, planeHit.z, placeGrabOffsetX, placeGrabOffsetZ, false);
          }
          return;
        }
        applyCameraDelta(dx, dy, 1.0);
      },
      sigOpts
    );

    const onCanvasPointerEnd = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        touchPointers.delete(e.pointerId);
        if (touchPointers.size < 2) pinchPrevDist = null;
      }
      if (lockedMouseCharging && e.button === 0) {
        lockedMouseCharging = false;
        tablePlay?.releaseCharge();
        syncPowerVisual();
        return;
      }
      if (e.pointerId !== lookId) return;
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      const wasDraggingBall = isDraggingCueBall;
      isDraggingCueBall = false;
      lookId = -1;
      if (
        wasDraggingBall &&
        tablePlay?.isSeated() &&
        tablePlay.aimMode &&
        tablePlay.matchState?.ballInHand &&
        tablePlay.canLocalShoot()
      ) {
        const rect = canvas.getBoundingClientRect();
        ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        bedPlane.constant = -(tablePlay?.getCueBallBedPlaneY() ?? 0.8085);
        if (raycaster.ray.intersectPlane(bedPlane, planeHit)) {
          tablePlay.moveCueBallWorld(planeHit.x, planeHit.z, placeGrabOffsetX, placeGrabOffsetZ, true);
        }
        return;
      }
      if (
        moved < 8 &&
        tablePlay?.isSeated() &&
        tablePlay.aimMode &&
        tablePlay.matchState?.ballInHand &&
        tablePlay.canLocalShoot() &&
        (e.pointerType === 'touch' || e.button === 0)
      ) {
        const rect = canvas.getBoundingClientRect();
        ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        bedPlane.constant = -(tablePlay?.getCueBallBedPlaneY() ?? 0.8085);
        if (raycaster.ray.intersectPlane(bedPlane, planeHit)) {
          tablePlay.moveCueBallWorld(planeHit.x, planeHit.z, 0, 0, true);
        }
        return;
      }
      const tapThreshold = e.pointerType === 'touch' ? 14 : 9;
      if (
        e.type === 'pointerup' &&
        (e.pointerType === 'touch' || e.button === 0) &&
        moved < tapThreshold &&
        room &&
        !isOverlayBlockingCamera() &&
        !(tablePlay?.isSeated() && tablePlay.aimMode)
      ) {
        const rect = canvas.getBoundingClientRect();
        ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const targets: T.Object3D[] = [
          ...room.scoreboards.map((s) => s.hitMesh),
          ...interactHitMeshes,
        ];
        const hits = raycaster.intersectObjects(targets, false);
        if (hits.length > 0 && hits[0].distance <= 7.5) {
          const ud = hits[0].object.userData as Record<string, unknown>;
          if (typeof ud.hallScoreboardTable === 'number' && Number.isInteger(ud.hallScoreboardTable)) {
            openScoreboard(ud.hallScoreboardTable);
          } else if (typeof ud.hallRackIndex === 'number' && display?.racks[ud.hallRackIndex]) {
            openRack(display.racks[ud.hallRackIndex]);
          } else if (typeof ud.hallChairIndex === 'number') {
            sitOnChair(ud.hallChairIndex);
          }
        }
      }
    };
    window.addEventListener('pointerup', onCanvasPointerEnd, sigOpts);
    window.addEventListener('pointercancel', onCanvasPointerEnd, sigOpts);
    canvas.addEventListener(
      'lostpointercapture',
      () => {
        lookId = -1;
      },
      sigOpts
    );

    // Virtual Joystick (Mobile)
    const updateStick = (e: PointerEvent) => {
      if (padId !== e.pointerId) return;
      const b = padEl.getBoundingClientRect();
      const x = e.clientX - b.left - b.width / 2;
      const z = e.clientY - b.top - b.height / 2;
      const len = Math.max(32, Math.hypot(x, z));
      joyX = x / len;
      joyZ = z / len;
      knobEl.style.transform = `translate(${joyX * 32}px,${joyZ * 32}px)`;
    };
    padEl.onpointerdown = (e) => {
      if (padId !== -1 || isOverlayBlockingCamera()) return;
      e.preventDefault();
      e.stopPropagation();
      padId = e.pointerId;
      try {
        padEl.setPointerCapture(padId);
      } catch {
        // ignore
      }
      updateStick(e);
    };
    padEl.onpointermove = updateStick;
    const resetStick = (e: PointerEvent) => {
      if (e.pointerId !== padId) return;
      padId = -1;
      joyX = joyZ = 0;
      knobEl.style.transform = '';
    };
    padEl.onpointerup = resetStick;
    padEl.onpointercancel = resetStick;
    padEl.onlostpointercapture = resetStick;
    window.addEventListener('pointerup', resetStick, sigOpts);
    window.addEventListener('pointercancel', resetStick, sigOpts);

    // ---- Responsive Viewport, VisualViewport & Orientation-Lock Guard ----
    function resize() {
      if (disposed) return;
      const vv = window.visualViewport;
      if (vv) {
        root.style.setProperty('--vv-height', `${Math.max(180, Math.round(vv.height))}px`);
        if (chatOpen && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
      }
      const w = Math.max(1, Math.round(root.clientWidth || vv?.width || window.innerWidth));
      const h = Math.max(1, Math.round(root.clientHeight || vv?.height || window.innerHeight));
      const baseRatio = graphicsPixelRatio(gfx, devicePixelRatio) * hallQualityScale;
      const budget = gfx.bloom ? 2304000 : gfx.shadows ? 1600000 : 921600;
      const ratio = Math.max(0.5, Math.min(baseRatio, Math.sqrt(budget / Math.max(1, w * h))));
      if (canvas.width === Math.floor(w * ratio) && canvas.height === Math.floor(h * ratio)) return;
      renderer.setDrawingBufferSize(w, h, ratio);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    function scheduleResize() {
      resize();
      resizeTimers.forEach((id) => window.clearTimeout(id));
      resizeTimers = [
        window.setTimeout(resize, 120),
        window.setTimeout(resize, 320),
      ];
    }

    const portraitMq = window.matchMedia('(orientation: portrait), (max-aspect-ratio: 112/100)');
    const onPortraitChange = () => {
      if (portraitMq.matches) {
        clearAllInputs();
        exitPointerLock();
        closeEmoteMenu();
      } else {
        scheduleResize();
      }
    };
    portraitMq.addEventListener?.('change', onPortraitChange, sigOpts);
    window.addEventListener('resize', scheduleResize, sigOpts);
    window.addEventListener('orientationchange', scheduleResize, sigOpts);
    window.visualViewport?.addEventListener('resize', scheduleResize, sigOpts);
    window.visualViewport?.addEventListener('scroll', resize, sigOpts);

    applyHudOpacityVar();
    document.body.append(root);
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (isDesktop && !cursorUnlocked) requestCameraPointerLock();
    const viewportObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    viewportObserver?.observe(root);
    renderIcons();
    syncAudioSettingsUi();
    scheduleResize();
    void mountHall(opts.initialTableFocus);
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(tick);

    const bgSimTimer = window.setInterval(() => {
      if (!disposed && document.hidden && tablePlay?.hasBackgroundWork()) {
        tablePlay.update(0.25, true);
      }
    }, 250);

    this.dispose = () => {
      disposed = true;
      window.clearInterval(bgSimTimer);
      viewportObserver?.disconnect();
      abort.abort();
      cancelAnimationFrame(rafId);
      resizeTimers.forEach((id) => window.clearTimeout(id));
      resizeTimers = [];
      if (calloutHideTimer !== null) window.clearTimeout(calloutHideTimer);
      if (comboHideTimer !== null) window.clearTimeout(comboHideTimer);
      if (chalkSpinHideTimer !== null) window.clearTimeout(chalkSpinHideTimer);
      if (chatFocusTimer !== null) window.clearTimeout(chatFocusTimer);
      exitPointerLock();
      tablePlay?.dispose();
      closeHallWs();
      clearAllRemotes();
      if (localRig) {
        resetIdleSmoke(localRig, true);
        localRig = null;
      }
      if (interactHitGroup) {
        const geos = new Set<T.BufferGeometry>();
        for (const m of interactHitMeshes) geos.add(m.geometry);
        geos.forEach((g) => g.dispose());
        interactHitMeshes = [];
        interactHitGroup.removeFromParent();
        interactHitGroup = null;
      }
      interactHitMat?.dispose();
      interactHitMat = null;
      display?.dispose();
      room?.dispose();
      root.remove();
      unsubGfx();
      aaPass?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }
}
