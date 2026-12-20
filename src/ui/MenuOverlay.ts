import './menu.css';
import { ArrowLeft, ArrowUpRight, Award, Ban, Check, ChevronDown, ChevronUp, Coins, Copy, Crown, Eye, Globe, KeyRound, Lock, LogOut, Megaphone, MessageCircle, Mic, MicOff, Music, Pencil, Plus, RefreshCw, Send, Settings, Shield, Smile, Trash2, Trophy, Unlock, User, Users, Volume2, VolumeX, X, createIcons } from 'lucide';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import type { UiClickVariant } from '../audio/SoundEngine';
import type { RankMatchFoundPayload, RankPartyStatePayload, RankQueueStatePayload, WorldChatMessage } from '../network/MultiplayerManager';
import type { VoiceSnapshot } from '../network/VoiceManager';
import type { AdminOverviewData, AdminUserRecord, ProfileManager, UserProfile } from '../network/ProfileManager';
import { CHAMPIONS, EMOTES, MAP_LABELS, normalizeMapId, type EmoteId, type ChampionId, type GameMode, type MapId, type MatchConfig, type NetPacket,
  type RoomCreateOptions, type RoomListing, type Seat, type SpectatorProfile, type TableState } from '../types/game';
import {
  CHAMPION_ORIGINAL_PRICES,
  CHAMPION_PRICES,
  CHAMPION_SALE_DISCOUNT_PCT,
  getRankTier,
  getTierProgress,
  type LeaderboardEntry,
} from '../types/rank';
import { renderRankBadgeSVG, renderRankPill, renderRankShowcaseHTML } from './RankBadges';
import { ChampionPreview3D } from './ChampionPreview3D';

interface MenuCallbacks {
  onStartMatch: (config:MatchConfig) => Promise<void>;
  onPreviewMap?: (mapId: MapId) => void;
  onFetchPublicRooms: (filter:string) => Promise<{rooms:RoomListing[]; backendOnline:boolean}>;
  onFetchRoomInfo?: (code:string) => Promise<RoomListing | null>;
  onCreateOnlineRoom: (opts:RoomCreateOptions) => Promise<RoomListing>;
  onJoinOnlineRoom: (code:string,password?:string,spectate?:boolean) => Promise<{ok:boolean;error?:string;room?:RoomListing;spectate?:boolean}>;
  onLeaveOnlineRoom: () => void;
  onSetLobbyWatch: (active:boolean) => void;
  isLobbyStreamLive: () => boolean;
  onPresenceStateChange?: (patch: { userId?: string; inMatch?: boolean; enabled?: boolean }) => void;
  onSendWorldChat?: (sender: string, text: string) => { ok: boolean; error?: string };
  onFetchOlderWorldChat?: () => Promise<{ ok: boolean; messages: WorldChatMessage[]; hasMore: boolean }>;
  onSendWorldMegaphone?: (sender: string, text: string, rankPoints: number) => { ok: boolean; waitMs?: number; error?: string };
  getMegaphoneCooldownMs?: () => number;
  onSendWorldInvite?: (opts: {
    code: string;
    roomName: string;
    hostName: string;
    gameMode: GameMode;
    players: number;
    maxPlayers: number;
    hasPassword: boolean;
    isDuo?: boolean;
  }) => { ok: boolean; waitSec?: number; error?: string };
  onJoinRankQueue?: (mode: '1v1' | '2v2') => void;
  onLeaveRankQueue?: () => void;
  onCreateRankParty?: () => void;
  onJoinRankParty?: (code: string) => void;
  onLeaveRankParty?: () => void;
  onKickRankPartyMember?: (targetUid: string) => void;
  onSendRankPartyEmote?: (emote: string) => void;
  onConnectMatchedRank?: (payload: RankMatchFoundPayload) => Promise<{ ok: boolean; error?: string }>;
  onToggleMic?: () => void;
  onSetVoicePeerVolume?: (seatIndex: number, volume01: number) => void;
  onToggleVoicePeerMuted?: (seatIndex: number) => void;
  onUnlockVoiceAudio?: () => void;
  send: (packet:NetPacket) => void;
  getBgmVolume: () => number;
  setBgmVolume: (value: number) => void;
  toggleBgmMute: () => number;
  getSfxVolume: () => number;
  setSfxVolume: (value: number) => void;
  toggleSfxMute: () => number;
  onUiClick?: (variant?: UiClickVariant) => void;
}
type Page = 'auth'|'home'|'wardrobe'|'profile'|'settings'|'offline'|'setup'|'online-mode'|'ranked'|'ranked-stage'|'online'|'leaderboard'|'room'|'admin';
const DISCORD_INVITE_URL = 'https://discord.gg/eJ36NPtkkv';
const modes = {pool8:'8 bi',pool9:'9 bi',libre:'Líp',carom3c:'3 băng'};
const assists = {short:'Ngắn',full:'Đầy đủ',realistic:'Không tia'};
const champions = Object.keys(CHAMPIONS) as ChampionId[];
const carom = (mode:GameMode) => mode === 'libre' || mode === 'carom3c';
const esc = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icon = (name:string) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const icons = () => createIcons({icons:{ArrowLeft,ArrowUpRight,Award,Ban,Check,ChevronDown,ChevronUp,Coins,Copy,Crown,Eye,Globe,KeyRound,Lock,LogOut,Megaphone,MessageCircle,Mic,MicOff,Music,Pencil,Plus,RefreshCw,Send,Settings,Shield,Smile,Trash2,Trophy,Unlock,User,Users,Volume2,VolumeX,X}});
const options = (items:Record<string,string>, value:string) => Object.entries(items).map(([key,label])=>
  `<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('');
function get(key:string) { try { return localStorage.getItem('bida3d_'+key) || ''; } catch { return ''; } }
function save(key:string,value:string) { try { localStorage.setItem('bida3d_'+key,value); } catch {} }

export class MenuOverlay {
  private page: Page = 'home';
  private preview: ChampionPreview3D;
  private pane: HTMLElement;
  private dialog: HTMLDialogElement;
  private toast: HTMLElement;
  private timer = 0;
  private polling = 0;
  private visible = true;
  private busy = false;
  private voiceSnap: VoiceSnapshot | null = null;
  private lastVoiceErr = '';
  private equipped = champions.find(c=>c===get('champ')) ?? 'braum';
  private selected = this.equipped;
  private nick = get('nick') || 'Cơ thủ';
  private reduced = get('motion') ? get('motion') === 'off' : matchMedia('(prefers-reduced-motion: reduce)').matches;
  private rooms:RoomListing[] = [];
  private filter = 'all';
  private search = '';
  private loading = false;
  private room?: RoomListing;
  private roomMessages: Array<{ sender: string; text: string; isAdmin?: boolean }> = [];
  private seats:Seat[] = [];
  private spectators:SpectatorProfile[] = [];
  private modelVersion = 0;
  private modelsReady = false;
  private serverTable = false;
  private connected = false;
  private recentlyClosed = new Map<string, number>();
  private authTab: 'login' | 'register' = 'login';
  private authError = '';
  private loginDraft = { loginId: '', password: '' };
  private registerDraft = { username: '', displayName: '', password: '' };
  private pendingRoomCode = '';
  private presence: { online: number; inMatch: number } | null = null;
  private worldChatDock!: HTMLElement;
  private eventWidget!: HTMLElement;
  private megaStage!: HTMLElement;
  private worldInviteToast!: HTMLElement;
  private megaQueue: WorldChatMessage[] = [];
  private megaActive = false;
  private megaTimer = 0;
  private megaArmed = false;
  private megaCdTick = 0;
  private worldMessages: WorldChatMessage[] = [];
  private worldHasMore = false;
  private worldLoadingMore = false;
  private worldChatCollapsed =
    get('wchat_collapsed') === '1' ||
    (get('wchat_collapsed') === '' && typeof window !== 'undefined' && window.innerHeight <= 540);
  private roomChatOpen = false;
  private chatChannel: 'world' | 'room' = 'world';
  private worldUnread = 0;
  private roomUnread = 0;
  private worldHintTimer = 0;
  private inviteToastTimer = 0;
  private adminOverview: AdminOverviewData | null = null;
  private adminLoading = false;
  private adminError = '';
  private adminSearch = '';
  private adminPurgePrefix = '';
  private adminFilter: 'all' | 'online' | 'inMatch' | 'banned' = 'all';
  private rankQueueMode: '1v1' | '2v2' = '1v1';
  private rankSearching = false;
  private rankQueueCount = 0;
  private rankQueueNeeded = 2;
  private rankSearchStartedAt = 0;
  private rankSearchTick = 0;
  private rankAutoStartTimer = 0;
  private rankParty: RankPartyStatePayload | null = null;
  private pendingDuoCode = '';
  private leaderboardTab: 'rank' | 'wins' = 'rank';
  private rankEntries: LeaderboardEntry[] = [];
  private rankMe: LeaderboardEntry | null = null;
  private winsEntries: LeaderboardEntry[] = [];
  private winsMe: LeaderboardEntry | null = null;
  private leaderboardLoading = false;
  private leaderboardError = '';
  seat = 0;
  spectator = false;
  config:MatchConfig = {
    gameMode:'pool8',mapId:'club',matchMode:'online',aiDifficulty:'medium',assistLevel:'short',
    strokeStyle:'pullRelease',autoChalk:false,p1Champion:this.equipped,p2Champion:'ekko',
    p1Name:this.nick,p2Name:'AI',targetScore:12,
  };

  constructor(private root:HTMLElement, assets:LoadedGameAssets, private cb:MenuCallbacks, code='', private profileMgr?: ProfileManager) {
    this.pendingRoomCode = code;
    root.innerHTML = `<div class="club"><canvas class="cast"></canvas><main></main>
      <aside class="event-widget" data-event-widget aria-label="Sự kiện cộng đồng Discord" hidden></aside>
      <aside class="wchat-dock" data-wchat-dock hidden></aside>
      <aside class="mega-stage" data-mega-stage aria-live="polite" aria-label="Thông báo Loa lớn" hidden></aside>
      <aside class="winv-toast" data-winv-toast role="status" aria-live="polite" hidden></aside>
      <dialog aria-labelledby="panel-title"></dialog><output role="status"></output></div>`;
    this.eventWidget = root.querySelector('[data-event-widget]')!;
    this.worldChatDock = root.querySelector('[data-wchat-dock]')!;
    this.megaStage = root.querySelector('[data-mega-stage]')!;
    this.worldInviteToast = root.querySelector('[data-winv-toast]')!;
    this.mountEventWidget();
    this.mountWorldChatDock();
    if (this.profileMgr) {
      const initial = this.profileMgr.getProfile();
      if (initial.displayName) this.nick = initial.displayName;
      if (champions.includes(initial.selectedChampion)) {
        this.equipped = initial.selectedChampion;
        this.selected = initial.selectedChampion;
      }
      this.config.p1Name = this.nick;
      this.config.p1Champion = this.equipped;
      this.profileMgr.subscribe((u, authed) => this.onProfileSynced(u, authed));
      const authedNow = this.profileMgr.isAuthenticated();
      this.cb.onPresenceStateChange?.({
        enabled: authedNow,
        userId: authedNow && initial.authProvider !== 'guest' ? initial.id : '',
        inMatch: false,
      });
    } else {
      this.cb.onPresenceStateChange?.({ enabled: true, inMatch: false });
    }
    this.preview = new ChampionPreview3D(root.querySelector('canvas')!,assets);
    this.preview.reduced = this.reduced;
    this.pane = root.querySelector('main')!;
    this.toast = root.querySelector('output')!;
    this.dialog = root.querySelector('dialog')!;
    root.onclick = e => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('a[data-discord-link]')) {
        this.cb.onUiClick?.('tap');
        return;
      }
      const anyButton = target?.closest<HTMLButtonElement>('button');
      if (anyButton && !anyButton.disabled) {
        const doAct = anyButton.dataset.do || '';
        if (doAct !== 'gesture') {
          const isBack =
            doAct === 'back' ||
            doAct === 'close' ||
            doAct === 'leave' ||
            doAct === 'rank-cancel' ||
            doAct === 'dismiss-invite' ||
            doAct === 'admin-close-room' ||
            doAct === 'rank-party-kick' ||
            anyButton.classList.contains('is-cancel');
          const isConfirm =
            !isBack &&
            (anyButton.classList.contains('gold') ||
              (anyButton.type === 'submit' && !anyButton.classList.contains('wchat-send')));
          this.cb.onUiClick?.(isBack ? 'back' : isConfirm ? 'confirm' : 'tap');
        }
        if (this.page === 'room' || this.page === 'ranked-stage') {
          this.cb.onUnlockVoiceAudio?.();
        }
        if (doAct) this.action(doAct, anyButton.dataset.id || '');
      }
    };
    root.onsubmit = e => {
      e.preventDefault();
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      void this.submit(e.target as HTMLFormElement, submitter);
    };
    root.onchange = e => this.changed(e.target as HTMLSelectElement | HTMLInputElement);
    root.oninput = e => {
      const input = e.target as HTMLInputElement;
      if (!(input instanceof HTMLInputElement)) return;
      if (input.name === 'bgmVolume') {
        const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
        this.cb.setBgmVolume(pct / 100);
        this.syncSettingsSliderDOM('bgm', pct);
        return;
      }
      if (input.name === 'sfxVolume') {
        const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
        this.cb.setSfxVolume(pct / 100);
        this.syncSettingsSliderDOM('sfx', pct);
        return;
      }
      if (input.dataset.voiceVolSeat !== undefined) {
        const seatIdx = Number(input.dataset.voiceVolSeat);
        const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
        if (Number.isInteger(seatIdx) && seatIdx >= 0) {
          this.cb.onSetVoicePeerVolume?.(seatIdx, pct / 100);
          const lbl = this.dialog.querySelector<HTMLElement>(`[data-voice-vol-val="${seatIdx}"]`);
          if (lbl) lbl.textContent = `${pct}%`;
        }
        return;
      }
      if (input.name==='search') { this.search=input.value; this.rows(); }
      if (input.name==='adminSearch') { this.adminSearch=input.value; this.renderAdminRows(); }
      if (input.name==='adminPurgePrefix') { this.adminPurgePrefix=input.value; }
      const form = input.form;
      if (form?.id === 'auth-login') {
        if (input.name === 'loginId') this.loginDraft.loginId = input.value;
        if (input.name === 'password') this.loginDraft.password = input.value;
      } else if (form?.id === 'auth-register') {
        if (input.name === 'username') this.registerDraft.username = input.value;
        if (input.name === 'displayName') this.registerDraft.displayName = input.value;
        if (input.name === 'password') this.registerDraft.password = input.value;
      }
      if (input.name === 'wchat') {
        this.setWorldChatHint('');
      }
      if (input.classList.contains('is-invalid')) {
        input.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
      }
      if (form && !form.querySelector('.is-invalid')) {
        const errEl = form.querySelector<HTMLElement>('[data-form-error]');
        if (errEl) {
          errEl.hidden = true;
          errEl.textContent = '';
        }
      }
    };
    window.addEventListener('keydown',e=>{
      if (!this.visible || this.dialog.open) return;
      const target = e.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
        if (e.key === 'Escape') {
          target.blur();
        }
        return;
      }
      if (e.key==='Escape') {e.preventDefault(); this.back();}
      if (!['ArrowDown','ArrowUp'].includes(e.key) || !['home','offline','online-mode','ranked'].includes(this.page)) return;
      const buttons = [...this.pane.querySelectorAll<HTMLButtonElement>('nav button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
      e.preventDefault();
    });
    const urlDuo = new URLSearchParams(window.location.search).get('duo') || '';
    if (urlDuo) this.pendingDuoCode = urlDuo.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    const authed = this.profileMgr ? this.profileMgr.isAuthenticated() : true;
    if (!authed) {
      this.go('auth');
    } else if (this.pendingDuoCode) {
      const duoCode = this.pendingDuoCode;
      this.pendingDuoCode = '';
      this.rankQueueMode = '2v2';
      this.go('ranked-stage');
      this.cb.onJoinRankParty?.(duoCode);
    } else {
      this.go(code ? 'online' : 'home');
      if (code) {
        this.pendingRoomCode = '';
        void this.promptJoinRoom(code);
      }
    }
  }

  get cameraSpeed() { return this.reduced ? 0 : (this.page==='home' || this.page==='auth') ? 1 : .25; }
  get managed() { return this.serverTable; }
  get profile() { return {name:this.nick,champion:this.equipped,rankPoints:this.profileMgr?.getProfile().rankPoints ?? 0}; }
  show() {
    this.visible = true;
    this.root.hidden = false;
    this.cb.onPresenceStateChange?.({ inMatch: false });
    const authed = this.profileMgr ? this.profileMgr.isAuthenticated() : true;
    if (!authed) {
      this.go('auth');
      return;
    }
    this.go(this.room?'room':'home');
  }
  hide() {
    this.visible = false;
    this.dialog.close();
    this.dismissWorldInvite();
    this.syncWorldChatVisibility();
    this.syncEventWidgetVisibility();
    this.syncMegaphoneVisibility();
    this.root.hidden = true;
    this.preview.hide();
    this.watch(false);
    this.cb.onPresenceStateChange?.({ inMatch: true });
  }
  private renderNameWithCrown(name: string, verifiedAdmin?: boolean): string {
    const crown =
      verifiedAdmin === true
        ? `<span class="admin-crown" title="Admin">${icon('crown')}</span>`
        : '';
    return `${crown}${esc(name)}`;
  }
  private isDockExpanded(): boolean {
    if (this.page === 'home') return true;
    return (this.page === 'room' || this.page === 'ranked-stage') ? this.roomChatOpen : !this.worldChatCollapsed;
  }
  private mountEventWidget() {
    this.eventWidget.innerHTML = `
      <a class="event-slide-link" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer" data-discord-link
         aria-label="Sự kiện cộng đồng Discord: Gia nhập Máy chủ Discord">
        <img src="./assets/events/event-club.jpg" width="1024" height="687"
             style="object-position:center 24%" alt="Braum, Spider-Man và Master Yi bên bàn bida CLB Cổ điển" decoding="async">
        <span class="event-scrim" aria-hidden="true"></span>
        <span class="event-badge">${this.discordMarkSvg()}<span>SỰ KIỆN · DISCORD</span></span>
        <span class="event-caption">
          <strong>Gia nhập Máy chủ Discord</strong>
          <small><span>Tìm kèo · Giao lưu · Giải đấu</span><b>Tham gia ${icon('arrow-up-right')}</b></small>
        </span>
      </a>
    `;
    this.syncEventWidgetVisibility();
  }

  private syncEventWidgetVisibility() {
    if (!this.eventWidget) return;
    const show = this.visible && this.page === 'home';
    this.eventWidget.hidden = !show;
    if (show) icons();
  }

  private mountWorldChatDock() {
    this.worldChatDock.innerHTML = `
      <div class="wchat-top">
        <button type="button" class="wchat-head" data-do="toggle-wchat" aria-expanded="true">
          <span class="wchat-title"><span data-wchat-head-icon>${icon('globe')}</span><span data-wchat-head-label>Kênh thế giới</span><b class="wchat-badge" data-wchat-badge hidden>0</b></span>
          <span class="wchat-snippet" data-wchat-snippet>Nhấn để mở trò chuyện</span>
          <span class="wchat-chevron" data-wchat-chevron>${icon('chevron-down')}</span>
        </button>
        <div class="wchat-tabs" data-wchat-tabs role="tablist" aria-label="Chế độ trò chuyện" hidden>
          <button type="button" role="tab" data-do="chat-tab" data-id="room" aria-selected="true">
            <span>Chat phòng</span><b class="wchat-badge is-tab" data-room-tab-badge hidden>0</b>
          </button>
          <button type="button" role="tab" data-do="chat-tab" data-id="world" aria-selected="false">
            <span>Kênh thế giới</span><b class="wchat-badge is-tab" data-world-tab-badge hidden>0</b>
          </button>
        </div>
      </div>
      <div class="wchat-body" data-wchat-body>
        <div class="wchat-list" data-wchat-list></div>
        <form id="world-chat-form" class="wchat-form" novalidate>
          <button type="button" class="wchat-mega-btn" data-do="toggle-megaphone" aria-pressed="false" title="Bật Loa lớn toàn sảnh (hồi 5 phút)">
            ${icon('megaphone')}
            <span class="wchat-mega-cd" data-mega-cd hidden></span>
          </button>
          <input name="wchat" maxlength="140" autocomplete="off" placeholder="Nhắn kênh thế giới…">
          <button type="submit" class="wchat-send" aria-label="Gửi tin nhắn">${icon('send')}</button>
        </form>
        <div class="wchat-mega-bar" data-mega-bar hidden></div>
        <small class="wchat-hint" data-wchat-hint hidden></small>
      </div>
    `;
    this.syncWorldChatVisibility();
  }
  private formatMegaClock(remainMs: number): string {
    const totalSec = Math.max(1, Math.ceil(remainMs / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  private syncMegaphoneControlUi() {
    const isHome = this.visible && this.page === 'home';
    const isRoom = this.visible && this.page === 'room';
    const isRankedStage = this.visible && this.page === 'ranked-stage';
    const showMegaCtrl = (isHome || ((isRoom || isRankedStage) && this.roomChatOpen && this.chatChannel === 'world'));
    const remainMs = this.cb.getMegaphoneCooldownMs?.() ?? 0;
    if ((remainMs > 0 || !showMegaCtrl) && this.megaArmed) {
      this.megaArmed = false;
    }

    const megaBtn = this.worldChatDock.querySelector<HTMLButtonElement>('[data-do="toggle-megaphone"]');
    const cdEl = this.worldChatDock.querySelector<HTMLElement>('[data-mega-cd]');
    const barEl = this.worldChatDock.querySelector<HTMLElement>('[data-mega-bar]');
    const input = this.worldChatDock.querySelector<HTMLInputElement>('input[name="wchat"]');

    if (megaBtn) {
      megaBtn.hidden = !showMegaCtrl;
      megaBtn.classList.toggle('is-armed', this.megaArmed);
      megaBtn.classList.toggle('is-cooldown', remainMs > 0);
      megaBtn.setAttribute('aria-pressed', String(this.megaArmed));
      megaBtn.title =
        remainMs > 0
          ? `Loa lớn đang hồi: còn ${this.formatMegaClock(remainMs)} (mỗi 5 phút dùng 1 lần)`
          : this.megaArmed
          ? 'Tắt chế độ Loa lớn'
          : 'Bật Loa lớn toàn sảnh (hồi 5 phút)';
    }
    if (cdEl) {
      if (remainMs > 0 && showMegaCtrl) {
        cdEl.textContent = this.formatMegaClock(remainMs);
        cdEl.hidden = false;
      } else {
        cdEl.hidden = true;
        cdEl.textContent = '';
      }
    }
    if (barEl) {
      if (this.megaArmed && showMegaCtrl) {
        const tier = getRankTier(this.profile.rankPoints);
        barEl.innerHTML = `<span class="wchat-mega-preview is-tier-${tier.id}" style="--tier-accent:${tier.color}">${icon('megaphone')}<span>Loa lớn khung <b>${esc(tier.name)}</b> · Nhập tin rồi Gửi</span></span>`;
        barEl.hidden = false;
        icons();
      } else {
        barEl.hidden = true;
        barEl.innerHTML = '';
      }
    }
    if (input) {
      if (isRoom && this.chatChannel === 'room') {
        input.placeholder = 'Nhắn trong phòng chờ…';
        input.maxLength = 140;
      } else if (this.megaArmed) {
        input.placeholder = 'Nhập thông báo Loa lớn toàn sảnh…';
        input.maxLength = 110;
      } else {
        input.placeholder = 'Nhắn kênh thế giới…';
        input.maxLength = 140;
      }
    }

    if (remainMs > 0 && showMegaCtrl) {
      if (!this.megaCdTick) {
        this.megaCdTick = window.setInterval(() => {
          this.syncMegaphoneControlUi();
        }, 1000);
      }
    } else if (this.megaCdTick) {
      window.clearInterval(this.megaCdTick);
      this.megaCdTick = 0;
    }
  }
  private toggleMegaphone() {
    if (this.page === 'room' && this.chatChannel === 'room') return;
    const remainMs = this.cb.getMegaphoneCooldownMs?.() ?? 0;
    if (remainMs > 0) {
      this.megaArmed = false;
      this.syncMegaphoneControlUi();
      this.setWorldChatHint(`Loa lớn đang hồi: chờ ${this.formatMegaClock(remainMs)} (mỗi 5 phút dùng 1 lần).`);
      return;
    }
    this.megaArmed = !this.megaArmed;
    this.setWorldChatHint('');
    this.syncMegaphoneControlUi();
    if (this.megaArmed) {
      this.worldChatDock.querySelector<HTMLInputElement>('input[name="wchat"]')?.focus();
    }
  }
  private syncMegaphoneVisibility() {
    if (!this.megaStage) return;
    const allow = this.visible && this.page !== 'auth';
    if (!allow) {
      this.megaStage.hidden = true;
      this.megaStage.innerHTML = '';
      this.megaQueue = [];
      this.megaActive = false;
      window.clearTimeout(this.megaTimer);
      this.megaTimer = 0;
      return;
    }
    if (!this.megaActive && this.megaQueue.length > 0) {
      this.pumpMegaphoneQueue();
    }
  }
  triggerMegaphoneBanner(msg: WorldChatMessage, _isSelf = false) {
    if (!msg || !msg.text) return;
    if (!this.visible || this.page === 'auth') return;
    if (this.megaQueue.some((q) => q.id === msg.id)) return;
    if (this.megaQueue.length >= 6) {
      this.megaQueue.shift();
    }
    this.megaQueue.push(msg);
    this.pumpMegaphoneQueue();
  }
  private pumpMegaphoneQueue() {
    if (!this.megaStage || this.megaActive || !this.visible || this.page === 'auth') return;
    const next = this.megaQueue.shift();
    if (!next) {
      this.megaStage.hidden = true;
      this.megaStage.innerHTML = '';
      return;
    }
    this.megaActive = true;
    const rp = typeof next.rankPoints === 'number' ? next.rankPoints : 0;
    const tier = getRankTier(rp);
    const durSec = this.reduced ? 5.2 : Math.max(9.5, Math.min(13.5, 8.6 + next.text.length * 0.045));

    this.megaStage.hidden = false;
    this.megaStage.innerHTML = `
      <div class="mega-banner is-tier-${tier.id}" style="--tier-accent:${tier.color};--tier-glow:${tier.glow};--mega-dur:${durSec.toFixed(2)}s">
        <span class="mega-horn" aria-hidden="true">${icon('megaphone')}</span>
        <span class="mega-crest" aria-hidden="true">${renderRankBadgeSVG(rp, { size: 22, animated: !this.reduced })}</span>
        <span class="mega-tier-chip">${esc(tier.name)}</span>
        <strong class="mega-sender">${this.renderNameWithCrown(next.sender, next.isAdmin)}</strong>
        <span class="mega-sep" aria-hidden="true">:</span>
        <span class="mega-text">${esc(next.text)}</span>
      </div>
    `;
    icons();

    const finish = () => {
      window.clearTimeout(this.megaTimer);
      this.megaTimer = 0;
      this.megaActive = false;
      this.megaStage.innerHTML = '';
      this.pumpMegaphoneQueue();
    };
    const bannerEl = this.megaStage.querySelector<HTMLElement>('.mega-banner');
    bannerEl?.addEventListener('animationend', finish, { once: true });
    this.megaTimer = window.setTimeout(finish, Math.round((durSec + 0.6) * 1000));
  }
  private syncWorldChatVisibility() {
    const isHome = this.visible && this.page === 'home';
    const isRoom = this.visible && this.page === 'room';
    const isRankedStage = this.visible && this.page === 'ranked-stage';
    const isStageChat = isRoom || isRankedStage;
    if (isHome || isRankedStage) {
      this.chatChannel = 'world';
    }
    const showDock = isHome || (isStageChat && this.roomChatOpen);
    const expanded = this.isDockExpanded();

    this.worldChatDock.hidden = !showDock;
    this.worldChatDock.classList.toggle('is-home-dock', isHome);
    this.worldChatDock.classList.toggle('is-room-mode', isStageChat);
    this.worldChatDock.classList.toggle('is-collapsed', !expanded);
    this.worldChatDock.classList.toggle('is-world-empty', isHome && this.worldMessages.length === 0);

    const tabs = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-tabs]');
    if (tabs) {
      tabs.hidden = !isRoom;
      tabs.querySelectorAll<HTMLButtonElement>('button[data-do="chat-tab"]').forEach((btn) => {
        btn.setAttribute('aria-selected', String(btn.dataset.id === this.chatChannel));
      });
    }

    const head = this.worldChatDock.querySelector<HTMLButtonElement>('.wchat-head');
    const headLabel = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-head-label]');
    const headIcon = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-head-icon]');
    const body = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-body]');
    const chev = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-chevron]');

    if (head) head.setAttribute('aria-expanded', String(expanded));
    if (headLabel) headLabel.textContent = isRoom ? 'Trò chuyện' : 'Kênh thế giới';
    if (headIcon) headIcon.innerHTML = icon(isRoom ? 'message-circle' : 'globe');
    if (body) body.hidden = !expanded;
    if (chev) {
      chev.hidden = isHome;
      chev.innerHTML = icon(isStageChat ? 'x' : expanded ? 'chevron-down' : 'chevron-up');
    }

    if (showDock && expanded) {
      if (this.chatChannel === 'room') {
        this.roomUnread = 0;
      } else {
        this.worldUnread = 0;
      }
    }

    this.syncMegaphoneControlUi();
    this.renderWorldChatList();
    icons();

    if (!this.visible || this.page === 'auth' || this.page === 'room') {
      this.dismissWorldInvite();
    }
    this.syncEventWidgetVisibility();
    this.syncMegaphoneVisibility();
  }
  private toggleWorldChat() {
    if (this.page === 'home') return;
    if (this.page === 'room' || this.page === 'ranked-stage') {
      this.roomChatOpen = !this.roomChatOpen;
      this.syncWorldChatVisibility();
      if (this.roomChatOpen) {
        this.worldChatDock.querySelector<HTMLInputElement>('input[name="wchat"]')?.focus();
      }
      return;
    }
    this.worldChatCollapsed = !this.worldChatCollapsed;
    save('wchat_collapsed', this.worldChatCollapsed ? '1' : '0');
    this.syncWorldChatVisibility();
  }
  private switchChatChannel(channel: 'world' | 'room') {
    this.chatChannel = channel;
    this.setWorldChatHint('');
    this.syncWorldChatVisibility();
    this.worldChatDock.querySelector<HTMLInputElement>('input[name="wchat"]')?.focus();
  }
  private syncWorldChatBadge() {
    const badge = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-badge]');
    if (badge) {
      if (this.page === 'home' && this.worldChatCollapsed && this.worldUnread > 0) {
        badge.textContent = this.worldUnread > 9 ? '9+' : String(this.worldUnread);
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }
    const roomTabBadge = this.worldChatDock?.querySelector<HTMLElement>('[data-room-tab-badge]');
    if (roomTabBadge) {
      if (this.roomUnread > 0 && !(this.page === 'room' && this.roomChatOpen && this.chatChannel === 'room')) {
        roomTabBadge.textContent = this.roomUnread > 9 ? '9+' : String(this.roomUnread);
        roomTabBadge.hidden = false;
      } else {
        roomTabBadge.hidden = true;
      }
    }
    const worldTabBadge = this.worldChatDock?.querySelector<HTMLElement>('[data-world-tab-badge]');
    if (worldTabBadge) {
      if (this.worldUnread > 0 && !(this.page === 'room' && this.roomChatOpen && this.chatChannel === 'world')) {
        worldTabBadge.textContent = this.worldUnread > 9 ? '9+' : String(this.worldUnread);
        worldTabBadge.hidden = false;
      } else {
        worldTabBadge.hidden = true;
      }
    }
    const roomFooterBadge = this.pane?.querySelector<HTMLElement>('[data-room-chat-btn-badge]');
    if (roomFooterBadge) {
      const totalRoomUnread = this.page === 'ranked-stage' ? this.worldUnread : this.roomUnread + this.worldUnread;
      if ((this.page === 'room' || this.page === 'ranked-stage') && !this.roomChatOpen && totalRoomUnread > 0) {
        roomFooterBadge.textContent = totalRoomUnread > 9 ? '9+' : String(totalRoomUnread);
        roomFooterBadge.hidden = false;
      } else {
        roomFooterBadge.hidden = true;
      }
    }
    const roomFooterBtn = this.pane?.querySelector<HTMLButtonElement>('button[data-do="chat"]');
    if (roomFooterBtn) {
      roomFooterBtn.classList.toggle('is-active', (this.page === 'room' || this.page === 'ranked-stage') && this.roomChatOpen);
    }
  }
    setWorldChatNotice(errorText: string) {
    if (!this.visible) return;
    this.syncMegaphoneControlUi();
    if (this.page === 'home' || ((this.page === 'room' || this.page === 'ranked-stage') && this.roomChatOpen)) {
      this.setWorldChatHint(errorText);
    } else {
      this.showExitNotice(errorText);
    }
  }
  private setWorldChatHint(msg: string) {
    const el = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-hint]');
    if (!el) return;
    window.clearTimeout(this.worldHintTimer);
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.hidden = false;
    this.worldHintTimer = window.setTimeout(() => {
      el.hidden = true;
      el.textContent = '';
    }, 3200);
  }
  private async loadOlderWorldChat() {
    if (this.worldLoadingMore || !this.cb.onFetchOlderWorldChat) return;
    this.worldLoadingMore = true;
    this.renderWorldChatList('keep');
    const list = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-list]');
    const prevHeight = list?.scrollHeight ?? 0;
    const prevTop = list?.scrollTop ?? 0;
    try {
      const res = await this.cb.onFetchOlderWorldChat();
      this.worldMessages = res.messages.slice(-400);
      this.worldHasMore = res.hasMore;
      this.worldLoadingMore = false;
      this.renderWorldChatList('keep');
      if (list) {
        list.scrollTop = Math.max(0, list.scrollHeight - prevHeight + prevTop);
      }
      icons();
    } catch {
      this.worldLoadingMore = false;
      this.renderWorldChatList('keep');
    }
  }
  setWorldChatHistory(messages: WorldChatMessage[], hasMore = false) {
    this.worldMessages = messages.slice(-400);
    this.worldHasMore = Boolean(hasMore);
    this.renderWorldChatList('bottom');
    icons();
  }
  appendWorldChatMessage(message: WorldChatMessage, isSelf = false) {
    if (!message || !message.id) return;
    const list = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-list]');
    const nearBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 64;
    if (!this.worldMessages.some((m) => m.id === message.id)) {
      this.worldMessages.push(message);
      if (this.worldMessages.length > 400) {
        this.worldMessages.splice(0, this.worldMessages.length - 400);
      }
    }
    const activelyViewingWorld =
      this.visible &&
      (this.page === 'home' ||
        ((this.page === 'room' || this.page === 'ranked-stage') && this.roomChatOpen && this.chatChannel === 'world'));
    if (!activelyViewingWorld) {
      if (!isSelf) this.worldUnread = Math.min(99, this.worldUnread + 1);
    } else {
      this.worldUnread = 0;
    }
    this.renderWorldChatList(isSelf || nearBottom ? 'bottom' : 'keep');
    icons();

    // Trigger 5-second invite popup ONLY for users in menu screens outside any table/room
    if (
      message.kind === 'invite' &&
      message.invite &&
      !isSelf &&
      this.visible &&
      this.page !== 'auth' &&
      this.page !== 'room'
    ) {
      this.showWorldInvitePopup(message);
    }
  }
  private renderWorldChatList(scrollMode: 'bottom' | 'keep' = 'bottom') {
    const list = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-list]');
    const snippet = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-snippet]');
    this.syncWorldChatBadge();
    this.worldChatDock?.classList.toggle('is-world-empty', this.page === 'home' && this.worldMessages.length === 0);
    const last = this.worldMessages[this.worldMessages.length - 1];
    if (snippet) {
      if (last) {
        const previewText =
          last.kind === 'invite' && last.invite
            ? (last.invite.isDuo ? `${last.sender} mời tổ đội Rank 2v2` : `${last.sender} mời bàn ${last.invite.roomName}`)
            : `${last.sender}: ${last.text}`;
        snippet.textContent = previewText;
      } else {
        snippet.textContent = 'Nhấn để mở trò chuyện';
      }
    }
    if (!list) return;
    const prevTop = list.scrollTop;

    const showingRoom = this.page === 'room' && this.chatChannel === 'room';
    if (showingRoom) {
      if (this.roomMessages.length === 0) {
        list.innerHTML = `<p class="wchat-empty">Chưa có tin nhắn trong phòng chờ.</p>`;
        return;
      }
      list.innerHTML = this.roomMessages
        .map(
          (m) =>
            `<div class="wchat-row"><span class="wchat-line"><b>${this.renderNameWithCrown(m.sender, m.isAdmin)}</b>: ${esc(m.text)}</span></div>`
        )
        .join('');
      list.scrollTop = list.scrollHeight;
      return;
    }

    if (this.worldMessages.length === 0) {
      list.innerHTML = `<p class="wchat-empty">Chưa có tin nhắn trên kênh thế giới.</p>`;
      return;
    }
    const moreBtn = this.worldHasMore
      ? `<button type="button" class="wchat-more-btn" data-do="world-chat-more" ${this.worldLoadingMore ? 'disabled' : ''}>${
          this.worldLoadingMore ? 'Đang tải tin cũ…' : 'Xem tin cũ hơn'
        }</button>`
      : '';
    const currentRoomCode = this.room?.code || '';
    const currentPartyCode = this.rankParty?.code || '';
    list.innerHTML =
      moreBtn +
      this.worldMessages
        .map((m) => {
          const senderTag = this.renderNameWithCrown(m.sender, m.isAdmin);
          if (m.kind === 'invite' && m.invite) {
            const inv = m.invite;
            if (inv.isDuo) {
              const canJoinDuo = inv.code !== currentPartyCode && this.page !== 'room';
              return `<div class="wchat-row is-invite">
              <span class="wchat-line"><b>${senderTag}</b> mời tổ đội <em>Rank 2v2</em> <small>(#${esc(inv.code)} · ${inv.players}/2)</small></span>
              ${canJoinDuo ? `<button type="button" class="wchat-join" data-do="accept-duo-invite" data-id="${esc(inv.code)}">Vào đội</button>` : ''}
            </div>`;
            }
            const modeLabel = modes[inv.gameMode] || inv.gameMode;
            const canQuickJoin = this.page !== 'room' || inv.code !== currentRoomCode;
            return `<div class="wchat-row is-invite">
            <span class="wchat-line"><b>${senderTag}</b> mời bàn <em>${esc(inv.roomName)}</em> <small>(${esc(modeLabel)} · ${inv.players}/${inv.maxPlayers})</small></span>
            ${canQuickJoin ? `<button type="button" class="wchat-join" data-do="accept-invite" data-id="${esc(inv.code)}">Vào</button>` : ''}
          </div>`;
          }
          if (m.kind === 'megaphone') {
            const rp = typeof m.rankPoints === 'number' ? m.rankPoints : 0;
            const tier = getRankTier(rp);
            return `<div class="wchat-row is-mega is-tier-${tier.id}" style="--tier-accent:${tier.color}">
            <span class="wchat-line"><em class="wchat-mega-tag" title="Loa lớn (${esc(tier.name)})">${icon('megaphone')} Loa · ${esc(tier.name)}</em><b>${senderTag}</b>: ${esc(m.text)}</span>
          </div>`;
          }
          return `<div class="wchat-row"><span class="wchat-line"><b>${senderTag}</b>: ${esc(m.text)}</span></div>`;
        })
        .join('');
    if (scrollMode === 'bottom') {
      list.scrollTop = list.scrollHeight;
    } else {
      list.scrollTop = prevTop;
    }
  }
  private showWorldInvitePopup(msg: WorldChatMessage) {
    const inv = msg.invite;
    if (!inv || !this.visible || this.page === 'auth' || this.page === 'room') return;
    window.clearTimeout(this.inviteToastTimer);
    const modeLabel = modes[inv.gameMode] || inv.gameMode;
    this.worldInviteToast.hidden = false;
    if (inv.isDuo) {
      this.worldInviteToast.innerHTML = `
        <div class="winv-head">
          <span class="winv-label">${icon('globe')}<span>Lời mời tổ đội Rank 2v2</span></span>
          <button type="button" class="winv-close" data-do="dismiss-invite" aria-label="Đóng thông báo">${icon('x')}</button>
        </div>
        <p class="winv-body"><strong>${this.renderNameWithCrown(msg.sender, msg.isAdmin)}</strong> mời ghép tổ đội <b>Rank 2v2</b></p>
        <div class="winv-foot">
          <span class="winv-meta">8 bi · Tổ đội #${esc(inv.code)}</span>
          <button type="button" class="gold winv-cta" data-do="accept-duo-invite" data-id="${esc(inv.code)}">Vào đội</button>
        </div>
        <span class="winv-timer" aria-hidden="true"><i></i></span>
      `;
    } else {
      this.worldInviteToast.innerHTML = `
        <div class="winv-head">
          <span class="winv-label">${icon('globe')}<span>Lời mời kênh thế giới</span></span>
          <button type="button" class="winv-close" data-do="dismiss-invite" aria-label="Đóng thông báo">${icon('x')}</button>
        </div>
        <p class="winv-body"><strong>${this.renderNameWithCrown(msg.sender, msg.isAdmin)}</strong> mời vào bàn <b>${esc(inv.roomName)}</b></p>
        <div class="winv-foot">
          <span class="winv-meta">${esc(modeLabel)} · ${inv.players}/${inv.maxPlayers}${inv.hasPassword ? ' · Có mật khẩu' : ''}</span>
          <button type="button" class="gold winv-cta" data-do="accept-invite" data-id="${esc(inv.code)}">Vào bàn</button>
        </div>
        <span class="winv-timer" aria-hidden="true"><i></i></span>
      `;
    }
    icons();
    this.inviteToastTimer = window.setTimeout(() => {
      this.dismissWorldInvite();
    }, 5000);
  }
  dismissWorldInvite() {
    window.clearTimeout(this.inviteToastTimer);
    this.inviteToastTimer = 0;
    if (this.worldInviteToast) {
      this.worldInviteToast.hidden = true;
      this.worldInviteToast.innerHTML = '';
    }
  }
  setPresence(stats: { online: number; inMatch: number }) {
    this.presence = {
      online: Math.max(1, Math.trunc(stats.online)),
      inMatch: Math.max(0, Math.trunc(stats.inMatch)),
    };
    if (!this.visible) return;
    const html = this.presenceInnerHtml();
    this.pane.querySelectorAll<HTMLElement>('[data-presence-pill]').forEach((el) => {
      const textEl = el.querySelector<HTMLElement>('[data-presence-text]');
      if (textEl) textEl.innerHTML = html;
      el.hidden = false;
    });
  }
  private presenceInnerHtml(): string {
    const p = this.presence;
    if (!p) return '';
    return `<strong>${p.online}</strong> trực tuyến <i class="presence-sep" aria-hidden="true">·</i> <strong>${p.inMatch}</strong> đang đấu`;
  }
  private presencePill(extraClass = ''): string {
    const cls = extraClass ? `presence-pill ${extraClass}` : 'presence-pill';
    return `<div class="${cls}" data-presence-pill aria-live="polite" ${this.presence ? '' : 'hidden'}>
      <span class="presence-dot" aria-hidden="true"></span>
      <span class="presence-text" data-presence-text>${this.presenceInnerHtml()}</span>
    </div>`;
  }
  showExitNotice(text:string) {
    this.toast.textContent = text;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(()=>this.toast.textContent='',3500);
  }
  private watch(active:boolean) {
    clearInterval(this.polling);
    this.cb.onSetLobbyWatch(active);
    if (active) {
      void this.refreshRooms();
      this.polling = window.setInterval(()=>{if (!this.cb.isLobbyStreamLive()) void this.refreshRooms();},5000);
    }
  }
  private go(page:Page) {
    if (page !== 'auth' && this.profileMgr && !this.profileMgr.isAuthenticated()) {
      page = 'auth';
    }
    if (page !== 'ranked-stage' && this.rankSearching) {
      this.cancelRankSearch(false);
    }
    if (page !== 'ranked-stage' && page !== 'room' && this.rankParty) {
      this.rankParty = null;
      this.cb.onLeaveRankParty?.();
    }
    if (page !== 'room' && this.rankAutoStartTimer) {
      window.clearTimeout(this.rankAutoStartTimer);
      this.rankAutoStartTimer = 0;
    }
    if (page === 'admin' && !this.isStrictAdmin()) {
      page = 'home';
    }
    this.dialog.close();
    this.preview.clearGestures();
    const prevPage = this.page;
    this.page=page;
    if (page === 'room' && prevPage !== 'room') {
      this.chatChannel = 'room';
    } else if (page === 'ranked-stage' && prevPage !== 'ranked-stage') {
      this.roomChatOpen = false;
      this.chatChannel = 'world';
    }
    this.root.firstElementChild!.setAttribute('data-page',page);
    this.root.classList.toggle('still',this.reduced);
    this.pane.scrollTop=0;
    this.pane.innerHTML=this.screen();
    if (page==='online') this.rows();
    if (page==='leaderboard') {
      void this.refreshLeaderboard();
    }
    if (page==='admin') {
      this.renderAdminPanel();
      void this.refreshAdminOverview();
    }
    if (page==='profile' || page==='auth') this.mountGoogleAuthIfNeeded();
    this.watch(page==='online');
    this.syncWorldChatVisibility();
    this.refreshModels();
    icons();
  }
  private enterAfterAuth() {
    this.authError = '';
    const duoCode = this.pendingDuoCode;
    const roomCode = this.pendingRoomCode;
    this.pendingDuoCode = '';
    this.pendingRoomCode = '';
    if (duoCode) {
      this.rankQueueMode = '2v2';
      this.go('ranked-stage');
      this.cb.onJoinRankParty?.(duoCode);
    } else if (roomCode) {
      this.go('online');
      void this.promptJoinRoom(roomCode);
    } else {
      this.go('home');
    }
  }
  private onProfileSynced(u: UserProfile, authed = this.profileMgr?.isAuthenticated() ?? true) {
    this.cb.onPresenceStateChange?.({
      enabled: authed,
      userId: authed && u.authProvider !== 'guest' ? u.id : '',
    });
    const champChanged = !this.room && u.selectedChampion !== this.equipped && champions.includes(u.selectedChampion);
    if (!this.room) {
      this.nick = u.displayName || 'Cơ thủ';
      if (champions.includes(u.selectedChampion)) {
        this.equipped = u.selectedChampion;
        if (this.page !== 'wardrobe') this.selected = u.selectedChampion;
      }
      this.config.p1Name = this.nick;
      this.config.p1Champion = this.equipped;
    }
    if (!this.visible) return;
    if (!authed) {
      if (this.page !== 'auth') {
        this.go('auth');
      } else {
        this.mountGoogleAuthIfNeeded();
      }
      return;
    }
    if (this.page === 'auth') {
      this.enterAfterAuth();
      return;
    }
    if (this.page === 'home') {
      const foot = this.pane.querySelector<HTMLElement>('[data-front-foot]');
      if (foot) {
        foot.outerHTML = this.frontFooter();
        icons();
      }
      if (champChanged) this.refreshModels();
    } else if (this.page === 'admin' && !this.isStrictAdmin()) {
      this.go('home');
    } else if (this.page === 'profile' || this.page === 'ranked' || this.page === 'ranked-stage' || this.page === 'wardrobe') {
      const activeInput = document.activeElement;
      const editingNick = activeInput instanceof HTMLInputElement && activeInput.name === 'nick';
      const hasOpenError = Boolean(this.pane.querySelector('[data-form-error]:not([hidden])'));
      if (!editingNick && !hasOpenError) {
        this.pane.innerHTML = this.screen();
        icons();
      }
      if (champChanged) this.refreshModels();
    }
  }
  private mountGoogleAuthIfNeeded() {
    // Google Sign-In temporarily locked ("Coming soon")
  }
  private clearFormError(form: HTMLFormElement) {
    form.querySelectorAll<HTMLInputElement>('input.is-invalid').forEach((el) => {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    });
    const errEl = form.querySelector<HTMLElement>('[data-form-error]');
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
  }
  private setFormError(form: HTMLFormElement, message: string, fieldNames: string[] = []) {
    this.clearFormError(form);
    const errEl = form.querySelector<HTMLElement>('[data-form-error]');
    if (errEl) {
      errEl.textContent = message;
      errEl.hidden = false;
    }
    let focused = false;
    for (const name of fieldNames) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && field.type !== 'hidden') {
        field.classList.add('is-invalid');
        field.setAttribute('aria-invalid', 'true');
        if (!focused) {
          field.focus();
          focused = true;
        }
      }
    }
  }
  private validateCaromScore(form: HTMLFormElement, mode: GameMode): number | null {
    if (!carom(mode)) return this.config.targetScore || 12;
    const scoreInput = form.elements.namedItem('score');
    const raw = scoreInput instanceof HTMLInputElement ? scoreInput.value.trim() : '';
    const num = Number(raw);
    if (!raw || !/^\d+$/.test(raw) || !Number.isInteger(num) || num < 5 || num > 50) {
      this.setFormError(form, 'Điểm thắng phải là số nguyên từ 5 đến 50.', ['score']);
      return null;
    }
    return num;
  }
  private discordMarkSvg() {
    return `<svg class="discord-mark" viewBox="0 0 127.14 96.36" aria-hidden="true">
      <path fill="currentColor" d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.89,53,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z"/>
    </svg>`;
  }
  private googleMarkSvg() {
    return `<svg class="google-g" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.03H12z"/>
      <path fill="#34A853" d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2l-3.41 2.64C4.57 19.74 8.01 22 12 22z"/>
      <path fill="#FBBC05" d="M6.3 13.75A5.98 5.98 0 0 1 5.98 12c0-.61.11-1.2.32-1.75L2.89 7.61A9.98 9.98 0 0 0 2 12c0 1.61.39 3.13 1.08 4.39l3.22-2.64z"/>
      <path fill="#4285F4" d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 2.99 14.75 2 12 2 8.01 2 4.57 4.26 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"/>
    </svg>`;
  }
  private isStrictAdmin(): boolean {
    return Boolean(this.profileMgr?.isAdmin());
  }
  private accountPill() {
    const u = this.profileMgr?.getProfile();
    const isAdmin = this.isStrictAdmin();
    const avatar = u?.avatarUrl
      ? `<img class="acct-avatar" src="${esc(u.avatarUrl)}" alt="" referrerpolicy="no-referrer">`
      : icon('user');
    const coins = u?.coins ?? 100;
    const rp = u?.rankPoints ?? 0;
    return `<button type="button" class="account-pill ${isAdmin ? 'is-admin' : ''}" data-do="profile" data-account-pill aria-label="Hồ sơ tài khoản">
      ${avatar}<span class="acct-name">${this.renderNameWithCrown(this.nick, isAdmin)}</span>${renderRankPill(rp, true)}<span class="acct-coins">${icon('coins')}<b>${coins}</b></span></button>`;
  }
  private frontFooter() {
    const adminBtn = this.isStrictAdmin()
      ? `<button type="button" class="admin-entry-btn" data-do="admin">${icon('shield')}<span>Quản trị</span></button>`
      : '';
    return `<div class="front-foot" data-front-foot>${this.accountPill()}${adminBtn}</div>`;
  }
  private formatRelativeTime(ts: number): string {
    if (!ts || !Number.isFinite(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Vừa xong';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}p trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}g trước`;
    if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)} ngày trước`;
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${String(d.getFullYear()).slice(-2)}`;
  }
  private async refreshAdminOverview() {
    if (!this.profileMgr || !this.isStrictAdmin()) return;
    this.adminLoading = true;
    this.adminError = '';
    this.renderAdminPanel();
    const res = await this.profileMgr.fetchAdminOverview();
    this.adminLoading = false;
    if (!res.ok || !res.data) {
      this.adminError = res.error || 'Không tải được dữ liệu quản trị.';
    } else {
      this.adminOverview = res.data;
    }
    if (this.page === 'admin') {
      this.renderAdminPanel();
    }
  }
  private renderAdminPanel() {
    if (this.page !== 'admin') return;
    const kpiHost = this.pane.querySelector<HTMLElement>('[data-admin-kpis]');
    const s = this.adminOverview?.summary;
    if (kpiHost) {
      const anonNote =
        s && s.anonymousOnline > 0 ? ` (+${s.anonymousOnline} khách)` : '';
      const netCount = s?.bannedNetworksCount ?? (this.adminOverview?.bannedNetworks?.length ?? 0);
      kpiHost.innerHTML = `
        <div class="admin-kpi"><span>Tổng tài khoản</span><strong>${s ? s.totalUsers : '—'}</strong></div>
        <div class="admin-kpi is-online"><span>Đang online</span><strong>${s ? s.onlineUsers : '—'}</strong>${anonNote ? `<small>${esc(anonNote)}</small>` : ''}</div>
        <div class="admin-kpi is-match"><span>Đang đấu</span><strong>${s ? s.inMatchUsers : '—'}</strong></div>
        <div class="admin-kpi is-banned"><span>Bị khóa / IP</span><strong>${s ? s.bannedUsers : '—'}</strong>${netCount > 0 ? `<small>${netCount} mạng chặn</small>` : ''}</div>
        <div class="admin-kpi"><span>Bàn mở</span><strong>${s ? s.activeRooms : '—'}</strong></div>
      `;
    }
    this.pane.querySelectorAll<HTMLButtonElement>('[data-do="admin-filter"]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.id === this.adminFilter));
    });
    const refreshBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="admin-refresh"]');
    if (refreshBtn) refreshBtn.disabled = this.adminLoading;
    this.renderAdminRows();
    this.renderAdminRooms();
    this.renderAdminBlockedNets();
    this.renderAdminAudit();
    icons();
  }
  private renderAdminRows() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-list]');
    if (!host) return;
    if (this.adminLoading && !this.adminOverview) {
      host.innerHTML = '<p class="admin-empty">Đang tải danh sách tài khoản…</p>';
      return;
    }
    if (this.adminError && !this.adminOverview) {
      host.innerHTML = `<p class="admin-empty is-err">${esc(this.adminError)}</p>`;
      return;
    }
    const q = this.adminSearch.trim().toLowerCase();
    const allUsers = this.adminOverview?.users ?? [];
    const filtered = allUsers.filter((u) => {
      if (this.adminFilter === 'online' && !u.online) return false;
      if (this.adminFilter === 'inMatch' && !u.inMatch) return false;
      if (this.adminFilter === 'banned' && !u.isBanned) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        String(u.networkTag || '').toLowerCase().includes(q) ||
        String(u.ipHint || '').toLowerCase().includes(q)
      );
    });
    if (filtered.length === 0) {
      host.innerHTML = '<p class="admin-empty">Không có tài khoản nào khớp bộ lọc.</p>';
      return;
    }
    host.innerHTML = filtered
      .map((u) => {
        const statusCls = u.isBanned
          ? 'is-banned'
          : u.inMatch
          ? 'is-match'
          : u.online
          ? 'is-online'
          : 'is-offline';
        const statusText = u.isBanned
          ? 'Đã khóa'
          : u.inMatch
          ? 'Đang đấu'
          : u.online
          ? 'Ngoài sảnh'
          : 'Ngoại tuyến';
        const tabsTag = u.online && u.tabs > 1 ? ` · ${u.tabs} tab` : '';
        const champLabel = CHAMPIONS[u.selectedChampion]?.name || u.selectedChampion;
        const winRate =
          u.matchesPlayed > 0 ? `${Math.round((u.wins / u.matchesPlayed) * 100)}%` : '—';
        const hasNet = Boolean(u.networkTag && u.networkTag !== 'loopback');
        const netLabel = hasNet ? `${u.ipHint || 'IP'} (${u.networkTag})` : '';
        const sameNetWarn =
          hasNet && (u.sameNetUsers || 0) >= 2
            ? `<span class="admin-net-badge is-warn">Trùng mạng: ${u.sameNetUsers}</span>`
            : hasNet
            ? `<span class="admin-net-badge">${esc(netLabel)}</span>`
            : '';
        const subMeta = [
          u.username ? `@${u.username}` : u.email || u.authProvider,
          champLabel,
          u.online ? `Online${tabsTag}` : `Hoạt động: ${this.formatRelativeTime(u.lastSeenAt || u.updatedAt)}`,
          netLabel && (u.sameNetUsers || 0) >= 2 ? netLabel : '',
        ]
          .filter(Boolean)
          .join(' · ');
        const banLine =
          u.isBanned && u.banReason
            ? `<small class="admin-ban-note">Lý do khóa: ${esc(u.banReason)}</small>`
            : '';
        const actionsHtml = u.isAdmin
          ? `<span class="admin-sole-badge">${icon('crown')} Admin duy nhất</span>
             <button type="button" class="admin-act-btn" data-do="admin-edit" data-id="${esc(u.id)}" title="Chỉnh sửa">${icon('pencil')}<span>Sửa</span></button>`
          : `<button type="button" class="admin-act-btn" data-do="admin-edit" data-id="${esc(u.id)}" title="Chỉnh sửa">${icon('pencil')}<span>Sửa</span></button>
             <button type="button" class="admin-act-btn ${u.isBanned ? 'is-unban' : 'is-warn'}" data-do="admin-toggle-ban" data-id="${esc(u.id)}" title="${u.isBanned ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}">${icon(u.isBanned ? 'unlock' : 'ban')}<span>${u.isBanned ? 'Mở' : 'Khóa'}</span></button>
             ${hasNet ? `<button type="button" class="admin-act-btn is-warn" data-do="admin-ban-ip" data-id="${esc(u.id)}" title="Chặn mạng IP của tài khoản này"><span>Chặn IP</span></button>` : ''}
             ${u.online ? `<button type="button" class="admin-act-btn" data-do="admin-kick" data-id="${esc(u.id)}" title="Đăng xuất ép">${icon('log-out')}<span>Đá</span></button>` : ''}
             <button type="button" class="admin-act-btn is-danger" data-do="admin-delete" data-id="${esc(u.id)}" title="Xóa tài khoản">${icon('trash-2')}</button>`;
        return `<article class="admin-row ${statusCls}">
          <div class="admin-user-main">
            <div class="admin-user-top">
              <span class="admin-status-pill ${statusCls}"><i aria-hidden="true"></i>${statusText}</span>
              <strong class="admin-user-name">${this.renderNameWithCrown(u.displayName, u.isAdmin)}</strong>
              ${renderRankPill(u.rankPoints, true)}
              ${sameNetWarn}
            </div>
            <small class="admin-user-meta">${esc(subMeta)}</small>
            ${banLine}
          </div>
          <div class="admin-user-stats">
            <span><b>${u.rankPoints}</b> RP (${u.rankWins}T/${u.rankLosses}B)</span>
            <span><b>${u.coins ?? 0}</b> Xu</span>
            <span><b>${u.matchesPlayed}</b> ván · <b>${u.wins}</b> thắng (${winRate})</span>
            <span>Cơ cao <b>${u.highRun}</b></span>
          </div>
          <div class="admin-user-actions">${actionsHtml}</div>
        </article>`;
      })
      .join('');
    icons();
  }
  private renderAdminRooms() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-rooms]');
    if (!host) return;
    const rooms = this.adminOverview?.rooms ?? [];
    host.hidden = false;
    const gridHtml =
      rooms.length === 0
        ? '<small class="admin-rooms-empty">Hiện không có bàn công khai nào đang mở.</small>'
        : `<div class="admin-rooms-grid">${rooms
            .map(
              (r) => `<div class="admin-room-chip">
                <strong>#${esc(r.code)}</strong>
                <span>${esc(r.name)}</span>
                <small>${esc(r.hostName)} · ${modes[r.gameMode]} · ${r.players}/${r.maxPlayers}${r.spectators ? ` · ${r.spectators} xem` : ''} · ${r.status === 'playing' ? 'Đang đấu' : 'Đang chờ'}</small>
                <button type="button" class="admin-room-close" data-do="admin-close-room" data-id="${esc(r.code)}" title="Đóng bàn này">${icon('x')}<span>Đóng</span></button>
              </div>`
            )
            .join('')}</div>`;
    host.innerHTML = `<div class="admin-rooms-head">
      <span>Bàn công khai đang mở (${rooms.length})</span>
      <button type="button" class="admin-act-btn" data-do="admin-sweep-rooms" title="Kiểm tra & xóa các bàn treo">${icon('refresh-cw')}<span>Quét phòng treo</span></button>
    </div>${gridHtml}`;
  }
  private renderAdminBlockedNets() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-nets]');
    if (!host) return;
    const nets = this.adminOverview?.bannedNetworks ?? [];
    if (nets.length === 0) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = `<div class="admin-rooms-head">
      <span>Mạng IP đang bị chặn (${nets.length})</span>
    </div>
    <div class="admin-rooms-grid">${nets
      .map(
        (n) => `<div class="admin-room-chip">
          <strong>${esc(n.netTag)}</strong>
          <span>${esc(n.kind === 'subnet' ? 'Dải /24' : 'IP')} · ${esc(n.hint || 'net')}</span>
          <small>${esc(n.reason || 'Chống buff bẩn')}</small>
          <button type="button" class="admin-act-btn is-unban" data-do="admin-unban-ip" data-id="${esc(n.netTag)}" title="Gỡ chặn mạng này"><span>Gỡ chặn</span></button>
        </div>`
      )
      .join('')}</div>`;
  }
  private renderAdminAudit() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-audit]');
    if (!host) return;
    const logs = this.adminOverview?.auditLogs ?? [];
    if (logs.length === 0) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = `<div class="admin-rooms-head">
      <span>Nhật ký quản trị gần đây (${logs.length})</span>
    </div>
    <div class="admin-audit-list">${logs
      .slice(0, 12)
      .map(
        (l) => `<div class="admin-audit-row">
          <span class="admin-audit-act">${esc(l.action)}</span>
          <span class="admin-audit-detail">${esc(l.detail || l.targetId)}</span>
          <small>${esc(this.formatRelativeTime(l.createdAt))}</small>
        </div>`
      )
      .join('')}</div>`;
  }
  private openAdminEditDialog(user: AdminUserRecord) {
    const champOptions = Object.entries(CHAMPIONS)
      .map(
        ([cid, info]) =>
          `<option value="${cid}" ${cid === user.selectedChampion ? 'selected' : ''}>${esc(info.name)}</option>`
      )
      .join('');
    const banControls = user.isAdmin
      ? ''
      : `<label>Khóa tài khoản<input type="checkbox" name="isBanned" ${user.isBanned ? 'checked' : ''}></label>
         <label>Lý do khóa<input name="banReason" value="${esc(user.banReason || '')}" placeholder="Tùy chọn (tối đa 120 ký tự)" maxlength="120"></label>`;
    this.open(
      'admin-edit',
      `Quản lý @${user.username || user.displayName}`,
      `<input type="hidden" name="userId" value="${esc(user.id)}">
       <label>Tên hiển thị<input name="displayName" value="${esc(user.displayName)}" maxlength="22"></label>
       <label>Nhân vật<select name="selectedChampion">${champOptions}</select></label>
       <label>Số Xu<input name="coins" type="number" min="0" max="9999999" value="${user.coins}"></label>
       <label>Điểm Rank (RP)<input name="rankPoints" type="number" min="0" max="50000" value="${user.rankPoints}"></label>
       <label>Thắng Rank<input name="rankWins" type="number" min="0" max="999999" value="${user.rankWins}"></label>
       <label>Thua Rank<input name="rankLosses" type="number" min="0" max="999999" value="${user.rankLosses}"></label>
       <label>Reset Rank về 0<input type="checkbox" name="resetRank"></label>
       <label>Số ván<input name="matchesPlayed" type="number" min="0" max="999999" value="${user.matchesPlayed}"></label>
       <label>Số trận thắng<input name="wins" type="number" min="0" max="999999" value="${user.wins}"></label>
       <label>Cơ cao nhất<input name="highRun" type="number" min="0" max="999" value="${user.highRun}"></label>
       <label>Đặt mật khẩu mới<input name="newPassword" type="password" placeholder="Để trống nếu giữ nguyên" maxlength="64" autocomplete="new-password"></label>
       ${banControls}`,
      'Lưu thay đổi'
    );
  }
  private openAdminBanDialog(user: AdminUserRecord) {
    this.open(
      'admin-ban',
      `Khóa @${user.username || user.displayName}`,
      `<input type="hidden" name="userId" value="${esc(user.id)}">
       <p class="join-role-note">Tài khoản <strong>${esc(user.displayName)}</strong> sẽ bị đăng xuất ngay lập tức và không thể đăng nhập lại cho tới khi bạn mở khóa.</p>
       <label>Lý do khóa<input name="banReason" placeholder="Ví dụ: Vi phạm ngôn từ / gian lận (tùy chọn)" maxlength="120"></label>`,
      'Xác nhận khóa'
    );
  }
  private openAdminDeleteDialog(user: AdminUserRecord) {
    this.open(
      'admin-delete',
      'Xóa vĩnh viễn tài khoản',
      `<input type="hidden" name="userId" value="${esc(user.id)}">
       <p class="join-role-note">Bạn chắc chắn muốn xóa vĩnh viễn tài khoản <strong>${esc(user.displayName)}</strong> (@${esc(user.username || user.email || user.id)})? Hành động này không thể hoàn tác.</p>`,
      'Xóa tài khoản'
    );
  }
  private openAdminBanIpDialog(user: AdminUserRecord) {
    this.open(
      'admin-ban-ip',
      `Chặn mạng IP (@${user.username || user.displayName})`,
      `<input type="hidden" name="userId" value="${esc(user.id)}">
       <p class="join-role-note">Mã mạng: <strong>${esc(user.networkTag || '')}</strong> (${esc(user.ipHint || 'IP')}) · Có <strong>${user.sameNetUsers || 1}</strong> tài khoản từng hoạt động trên mạng này.</p>
       <label>Phạm vi chặn<select name="scope">
         <option value="net">Chỉ địa chỉ IP hiện tại (${esc(user.networkTag || '')})</option>
         <option value="subnet">Toàn dải mạng /24 (${esc(user.subnetTag || '')})</option>
       </select></label>
       <label>Khóa kèm toàn bộ tài khoản cùng mạng<input type="checkbox" name="banUsers" checked></label>
       <label>Lý do chặn<input name="reason" value="Chặn IP do buff bẩn / tạo bot" maxlength="120"></label>`,
      'Xác nhận chặn IP'
    );
  }
  private openAdminPurgeDialog(opts: {
    mode: 'zero_clones' | 'prefix';
    action: 'delete' | 'ban' | 'reset_rank';
    prefix?: string;
    title: string;
    desc: string;
  }) {
    this.open(
      'admin-purge',
      opts.title,
      `<input type="hidden" name="mode" value="${esc(opts.mode)}">
       <input type="hidden" name="action" value="${esc(opts.action)}">
       <input type="hidden" name="prefix" value="${esc(opts.prefix || '')}">
       <p class="join-role-note">${esc(opts.desc)}</p>`,
      'Thực hiện'
    );
  }
  private refreshModels() {
    const page = this.page;
    const version = ++this.modelVersion;
    const show = ['home','wardrobe','profile','offline','online-mode','settings','setup','room','ranked-stage'].includes(page);
    if (!show) {
      this.preview.hide();
      return;
    }
    this.preview.active = true;
    this.modelsReady = false;
    let ids: ChampionId[];
    let slots = 1;
    if (page === 'room') {
      ids = this.seats.map(s=>s.champion);
      slots = this.room?.maxPlayers || 2;
    } else if (page === 'ranked-stage') {
      if (this.rankQueueMode === '2v2') {
        slots = 2;
        ids = this.rankParty?.members.length
          ? this.rankParty.members.map(m => m.champion)
          : [this.equipped];
      } else {
        slots = 1;
        ids = [this.equipped];
      }
    } else {
      ids = [page==='wardrobe'?this.selected:this.equipped];
      slots = 1;
    }
    const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="equip"]');
    if (btn) btn.disabled=true;
    this.preview.show(ids, slots).then(()=>{
      if (version!==this.modelVersion) return;
      this.modelsReady=true;
      if (btn) btn.disabled=false;
      this.updateAction();
    }).catch(()=>this.showExitNotice('Không tải được nhân vật. Hãy chọn lại.'));
    if (page==='wardrobe') this.pane.querySelectorAll<HTMLImageElement>('img[data-face]').forEach(img=>{
      void this.preview.portrait(img.dataset.face as ChampionId,img).catch(()=>img.hidden=true);
    });
  }
  private head(title:string) {
    return `<header><button type="button" data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button><h2>${title}</h2></header>`;
  }
  private screen() {
    const cfg=this.config;
    switch(this.page) {
      case 'auth': {
        const isLogin = this.authTab === 'login';
        const roomHint = this.pendingRoomCode
          ? `<small class="auth-room-tag">Đăng nhập để vào bàn #${esc(this.pendingRoomCode)}</small>`
          : '';

        const googleSection = `<div class="auth-google-wrap">
          <button type="button" class="google-fallback-btn is-locked" disabled aria-disabled="true">
            <span class="google-btn-main">${this.googleMarkSvg()}<span>Đăng nhập bằng Google</span></span>
            <span class="coming-soon-badge">Coming soon</span>
          </button>
        </div>`;

        return `<section class="auth-stage">
          <div class="auth-card">
            <div class="auth-brand">
              <h1 aria-label="Gitro">GITRO</h1>
              ${this.presencePill('is-compact')}
              ${roomHint}
            </div>
            <div class="auth-tabs" role="tablist" aria-label="Chọn hình thức xác thực">
              <button type="button" role="tab" aria-selected="${isLogin}" data-do="auth-tab" data-id="login">Đăng nhập</button>
              <button type="button" role="tab" aria-selected="${!isLogin}" data-do="auth-tab" data-id="register">Đăng ký</button>
            </div>
            <form id="${isLogin ? 'auth-login' : 'auth-register'}" class="auth-form" novalidate>
              ${
                isLogin
                  ? `<label class="auth-field"><span>Tài khoản</span><input name="loginId" value="${esc(this.loginDraft.loginId)}" placeholder="Tên tài khoản hoặc email" autocomplete="username" maxlength="120"></label>
                     <label class="auth-field"><span>Mật khẩu</span><input name="password" type="password" value="${esc(this.loginDraft.password)}" placeholder="Nhập mật khẩu" autocomplete="current-password" maxlength="64"></label>`
                  : `<div class="auth-row-split">
                       <label class="auth-field"><span>Tên tài khoản</span><input name="username" value="${esc(this.registerDraft.username)}" placeholder="3–24 ký tự (a-z, 0-9)" autocomplete="username" maxlength="24"></label>
                       <label class="auth-field"><span>Tên hiển thị</span><input name="displayName" value="${esc(this.registerDraft.displayName)}" placeholder="Tên trong bàn đấu" maxlength="22"></label>
                     </div>
                     <label class="auth-field"><span>Mật khẩu</span><input name="password" type="password" value="${esc(this.registerDraft.password)}" placeholder="Tối thiểu 6 ký tự" autocomplete="new-password" maxlength="64"></label>`
              }
              <p class="auth-error" data-form-error role="alert" ${this.authError ? '' : 'hidden'}>${esc(this.authError)}</p>
              <button class="gold auth-submit" ${this.busy ? 'disabled' : ''}>${
                this.busy ? 'Đang xử lý…' : isLogin ? 'Đăng nhập' : 'Tạo tài khoản'
              }</button>
            </form>
            <div class="auth-divider"><span>Hoặc</span></div>
            ${googleSection}
          </div>
          <a class="auth-discord-link" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer" data-discord-link aria-label="Tham gia máy chủ Discord Gitro">
            ${this.discordMarkSvg()}
            <span>Tham gia cộng đồng Discord</span>
            ${icon('arrow-up-right')}
          </a>
        </section>`;
      }
      case 'home': return `<section class="front">
        <div class="front-brand">
          <h1 aria-label="Gitro">GITRO</h1>
          ${this.presencePill()}
        </div>
        <nav><button data-do="online-mode">Online</button><button data-do="offline">Offline</button>
        <button data-do="wardrobe">Nhân vật</button><button data-do="leaderboard">Bảng xếp hạng</button><button data-do="settings">Cài đặt</button></nav>
        ${this.frontFooter()}
        </section>`;
      case 'profile': {
        const u = this.profileMgr?.getProfile();
        const matches = u?.matchesPlayed ?? 0;
        const wins = u?.wins ?? 0;
        const highRun = u?.highRun ?? 0;
        const rp = u?.rankPoints ?? 0;
        const coins = u?.coins ?? 100;
        const prog = getTierProgress(rp);
        const winRate = matches > 0 ? `${Math.round((wins / matches) * 100)}%` : '—';
        const isGoogle = u?.authProvider === 'google';
        const synced = this.profileMgr?.isServerBacked() ?? false;

        let authBlock = '';
        if (isGoogle && u) {
          const av = u.avatarUrl
            ? `<img class="acct-avatar" src="${esc(u.avatarUrl)}" alt="" referrerpolicy="no-referrer">`
            : icon('user');
          authBlock = `<div class="profile-auth">
            <div class="auth-row">${av}<div><strong>${esc(u.email || u.displayName)}</strong><small>Tài khoản Google đã xác thực</small></div></div>
            <button type="button" class="ghost-btn" data-do="logout">${icon('log-out')} Đăng xuất</button>
          </div>`;
        } else if (u?.authProvider === 'local') {
          const strictAdmin = this.isStrictAdmin();
          const adminLabel = strictAdmin ? ' · Quản trị viên duy nhất' : '';
          authBlock = `<div class="profile-auth">
            <div class="auth-row">${icon('user')}<div><strong>${strictAdmin ? `<span class="admin-crown">${icon('crown')}</span>` : ''}@${esc(u.username || u.displayName)}</strong><small>${synced ? 'Tài khoản Gitro · Đã đồng bộ máy chủ' : 'Tài khoản Gitro'}${adminLabel}</small></div></div>
            <div class="profile-auth-actions">
              ${strictAdmin ? `<button type="button" class="ghost-btn is-gold" data-do="admin">${icon('shield')} Quản trị tài khoản</button>` : ''}
              <button type="button" class="ghost-btn" data-do="logout">${icon('log-out')} Đăng xuất</button>
            </div>
          </div>`;
        } else {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
          </div>`;
        }

        return `${this.head('Hồ sơ')}<form id="profile" class="controls profile-panel" novalidate>
          <div class="profile-rank-card">
            ${renderRankBadgeSVG(prog.tier, { size: 58 })}
            <div class="profile-rank-info">
              <div class="profile-rank-top">
                <strong>Hạng ${prog.tier.name} · ${rp} RP</strong>
                <span class="wallet-chip">${icon('coins')} <b>${coins} Xu</b></span>
              </div>
              <div class="rank-progress-track" aria-label="Tiến độ bậc Rank">
                <div class="rank-progress-fill" style="width:${prog.pct}%;background:${prog.tier.color};"></div>
              </div>
              <small>${prog.next ? `Còn ${prog.remaining} RP để lên ${prog.next.name}` : 'Đã đạt bậc cao nhất'} · ${u?.rankWins ?? 0}T / ${u?.rankLosses ?? 0}B (Rank)</small>
            </div>
            <button type="button" class="ghost-btn is-compact" data-do="rank-tiers">${icon('award')} Bậc</button>
          </div>
          <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22"></label>
          <div class="profile-meta"><span>Nhân vật đang chọn</span><strong>${esc(CHAMPIONS[this.equipped].name)}</strong></div>
          <div class="profile-stats" aria-label="Thành tích cơ bản">
            <div><strong>${matches}</strong><span>Số ván</span></div>
            <div><strong>${wins}</strong><span>Thắng</span></div>
            <div><strong>${winRate}</strong><span>Tỷ lệ</span></div>
            <div><strong>${highRun}</strong><span>Cơ cao</span></div>
          </div>
          ${authBlock}
          <p class="form-error" data-form-error role="alert" hidden></p>
          <button class="gold">Lưu hồ sơ</button></form>`;
      }
      case 'offline':return `${this.head('Offline')}<nav class="branch">
        <button data-do="ai">Đấu với AI</button><button data-do="practice">Tập luyện</button></nav>`;
      case 'online-mode':
        return `${this.head('Online')}<nav class="branch">
          <button data-do="ranked">Đấu Rank</button><button data-do="online">Đấu Thường</button></nav>`;
      case 'ranked': {
        const u = this.profileMgr?.getProfile();
        const rp = u?.rankPoints ?? 0;
        const prog = getTierProgress(rp);
        return `${this.head('Đấu Rank')}<section class="ranked-center">
          <div class="ranked-crest">
            ${renderRankBadgeSVG(prog.tier, { size: 78 })}
            <div class="ranked-crest-title">
              <strong>${prog.tier.name}</strong>
              <span>${rp} RP</span>
            </div>
            <div class="ranked-hairline" aria-label="Tiến độ bậc Rank">
              <i style="width:${prog.pct}%;background:${prog.tier.color};"></i>
            </div>
            <div class="ranked-crest-meta">
              <span>Thắng +${prog.tier.win} · Thua ${prog.tier.loss > 0 ? `-${prog.tier.loss}` : '0'} · +50/+20 Xu</span>
              <button type="button" class="ranked-link-btn" data-do="rank-tiers">Xem các bậc</button>
            </div>
          </div>
          <nav class="branch ranked-branch" aria-label="Chọn thể thức Đấu Rank">
            <button data-do="rank-enter" data-id="1v1">Đấu 1 vs 1</button>
            <button data-do="rank-enter" data-id="2v2">Đấu 2 vs 2</button>
          </nav>
          <button type="button" class="ranked-link-btn is-muted" data-do="rank-party-code">${icon('key-round')} Nhập mã tổ đội 2v2</button>
        </section>`;
      }
      case 'ranked-stage': {
        const u = this.profileMgr?.getProfile();
        const myUid = u?.id || '';
        const rp = u?.rankPoints ?? 0;
        const tier = getRankTier(rp);
        const is2v2 = this.rankQueueMode === '2v2';
        const party = is2v2 ? this.rankParty : null;
        const members = party?.members?.length
          ? party.members
          : [{ uid: myUid, displayName: this.nick, champion: this.equipped, rankPoints: rp, isLeader: true, isAdmin: this.isStrictAdmin() }];
        const memberCount = members.length;
        const isLeader = !is2v2 || memberCount <= 1 || members[0]?.uid === myUid;
        const partyCode = party?.code || '';
        const statusText = this.formatRankStageStatus(is2v2, memberCount, isLeader, tier.win, tier.loss);

        let seatsHtml = '';
        if (!is2v2) {
          const f0 = this.rankSeatFrameAttrs(rp);
          const seatTag = this.rankSearching ? 'Đang tìm trận' : `${tier.name} · ${rp} RP`;
          seatsHtml = `<div><span class="${f0.cls}" style="${f0.style}"><i class="seat-host-tag" data-rank-seat-tag>${esc(seatTag)}</i>${this.renderNameWithCrown(this.nick, this.isStrictAdmin())}</span></div>`;
        } else {
          const m0 = members[0];
          const t0 = getRankTier(m0.rankPoints);
          const f0 = this.rankSeatFrameAttrs(m0.rankPoints);
          const tag0 = this.rankSearching
            ? 'Đang ghép'
            : memberCount === 2
              ? `Trưởng nhóm · ${t0.name}`
              : `${t0.name} · ${m0.rankPoints} RP`;
          const slot0 = `<div><span class="${f0.cls}" style="${f0.style}"><i class="seat-host-tag" data-rank-seat-tag>${esc(tag0)}</i>${this.renderNameWithCrown(m0.displayName, m0.isAdmin)}<em class="seat-voice-ind" data-voice-seat-ind="0" hidden>${icon('mic')}</em></span></div>`;
          let slot1 = '';
          if (members[1]) {
            const m1 = members[1];
            const t1 = getRankTier(m1.rankPoints);
            const f1 = this.rankSeatFrameAttrs(m1.rankPoints);
            const kickBtn =
              isLeader && !this.rankSearching
                ? `<button type="button" class="seat-kick-btn" data-do="rank-party-kick" data-id="${esc(m1.uid)}" aria-label="Mời rời tổ đội" title="Mời rời tổ đội">${icon('x')}</button>`
                : '';
            slot1 = `<div><span class="${f1.cls}" style="${f1.style}"><i class="seat-host-tag">${esc(t1.name)} · ${m1.rankPoints} RP</i>${this.renderNameWithCrown(m1.displayName, m1.isAdmin)}<em class="seat-voice-ind" data-voice-seat-ind="1" hidden>${icon('mic')}</em>${kickBtn}</span></div>`;
          } else if (this.rankSearching) {
            slot1 = `<div><button type="button" class="rank-slot-searching" disabled aria-label="Đang ghép đồng đội">${icon('users')}</button><span><i class="seat-host-tag">Ngẫu nhiên</i>Đang ghép đồng đội…</span></div>`;
          } else {
            slot1 = `<div><button type="button" data-do="rank-duo-menu" aria-label="Mời đồng đội 2v2" title="Mời đồng đội 2v2">${icon('plus')}</button></div>`;
          }
          seatsHtml = slot0 + slot1;
        }

        const toolsHtml = is2v2
          ? `<span class="summary">8 bi · ${memberCount}/2</span>
             ${memberCount < 2 && partyCode && !this.rankSearching ? `<button type="button" data-do="rank-invite-world">${icon('globe')} <span>Mời thế giới</span></button>` : ''}
             ${partyCode ? `<button type="button" data-do="rank-copy-code">#${esc(partyCode)} ${icon('copy')}</button>` : ''}
             <button type="button" class="stage-rank-btn" data-do="rank-tiers" title="Xem các bậc Rank">${renderRankPill(rp, true)}</button>`
          : `<span class="summary">8 bi · Tia ngắn</span>
             <button type="button" class="stage-rank-btn" data-do="rank-tiers" title="Xem các bậc Rank">${renderRankPill(rp, true)}</button>`;

        let primaryBtn = `<button type="button" class="gold" data-do="rank-find">Tìm trận</button>`;
        if (this.rankSearching) {
          primaryBtn = isLeader
            ? `<button type="button" class="gold is-cancel" data-do="rank-cancel">Hủy tìm</button>`
            : `<button type="button" class="gold" disabled>Đang tìm…</button>`;
        } else if (!isLeader) {
          primaryBtn = `<button type="button" class="gold" disabled>Chờ trưởng nhóm</button>`;
        }

        return `<section class="stage">${this.head(is2v2 ? 'Đấu Rank 2v2' : 'Đấu Rank 1v1')}
          <div class="stage-tools">${toolsHtml}</div>
          <div class="seats" style="--slots:${is2v2 ? 2 : 1}">${seatsHtml}</div>
          <footer>
            <button type="button" class="room-chat-btn" data-do="chat" aria-label="Kênh thế giới">${icon('message-circle')}<b class="wchat-badge is-btn-badge" data-room-chat-btn-badge hidden>0</b></button>
            <button type="button" data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
            ${
              is2v2
                ? `<button type="button" class="room-voice-btn" data-do="voice-mic" aria-label="Bật/Tắt mic" aria-pressed="false" title="Bật/Tắt mic">${icon('mic-off')}</button>
                   <button type="button" class="room-voice-btn" data-do="voice-mixer" aria-label="Âm thanh mic phòng" title="Chỉnh âm lượng & tắt mic người khác">${icon('volume-2')}</button>`
                : ''
            }
            <small data-rank-status>${esc(statusText)}</small>
            ${primaryBtn}
          </footer>
        </section>`;
      }
      case 'leaderboard': {
        return `<section class="browser leaderboard-panel">
          <header class="browser-head">
            <button type="button" data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button>
            <h2>Bảng xếp hạng</h2>
            <button type="button" class="ghost-btn is-compact" data-do="rank-tiers">${icon('award')} Bậc Rank</button>
          </header>
          <div class="lb-tabs" role="tablist" aria-label="Chế độ bảng xếp hạng">
            <button type="button" role="tab" class="lb-tab-btn" data-do="lb-tab" data-id="rank" aria-selected="${this.leaderboardTab === 'rank'}">${icon('award')}<span>Xếp hạng Rank</span></button>
            <button type="button" role="tab" class="lb-tab-btn" data-do="lb-tab" data-id="wins" aria-selected="${this.leaderboardTab === 'wins'}">${icon('trophy')}<span>Thắng / Tổng trận</span></button>
          </div>
          ${this.renderLeaderboardBody()}
        </section>`;
      }
      case 'wardrobe': {
        const u = this.profileMgr?.getProfile();
        const coins = u?.coins ?? 100;
        const unlocked = this.profileMgr ? this.profileMgr.hasUnlockedChampion(this.selected) : true;
        const price = CHAMPION_PRICES[this.selected] ?? 0;
        const canAfford = coins >= price;
        const saleBanner =
          CHAMPION_SALE_DISCOUNT_PCT > 0
            ? `<span class="sale-pill">SALE -${CHAMPION_SALE_DISCOUNT_PCT}%</span>`
            : '';
        return `${this.head('Nhân vật')}<section class="choices">
        <div class="wardrobe-wallet"><span class="wallet-chip">${icon('coins')} <b>${coins} Xu</b></span>${saleBanner}<small>Đánh trận để tích Xu mở khóa tướng</small></div>
        <div class="faces">${champions.map(id=>{
          const own = this.profileMgr ? this.profileMgr.hasUnlockedChampion(id) : true;
          const p = CHAMPION_PRICES[id] ?? 0;
          const orig = CHAMPION_ORIGINAL_PRICES[id] ?? p;
          const hasSale = !own && p > 0 && orig > p;
          const priceHtml = own
            ? ''
            : hasSale
            ? `<small class="champ-price-tag">${icon('lock')} <del>${orig}</del> <b>${p} Xu</b></small>`
            : `<small class="champ-price-tag">${icon('lock')} <b>${p} Xu</b></small>`;
          return `<button data-do="try" data-id="${id}" aria-pressed="${id===this.selected}" class="${own ? '' : 'is-locked'}">
          ${hasSale ? `<em class="champ-sale-ribbon">-${CHAMPION_SALE_DISCOUNT_PCT}%</em>` : ''}<img data-face="${id}" alt=""><span>${CHAMPIONS[id].name}</span>${priceHtml}</button>`;
        }).join('')}</div>
        ${
          unlocked
            ? `<button class="gold" data-do="equip">Chọn ${esc(CHAMPIONS[this.selected].name)}</button>`
            : `<button class="gold" data-do="unlock-champ" ${canAfford ? '' : 'disabled'}>${this.formatUnlockButtonHTML(this.selected, coins)}</button>`
        }</section>`;
      }
      case 'settings': {
        const bgmPct = Math.round(this.cb.getBgmVolume() * 100);
        const sfxPct = Math.round(this.cb.getSfxVolume() * 100);
        return `${this.head('Cài đặt')}<form id="settings" class="controls settings-form" novalidate>
          <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22"></label>
          <div class="volume-control">
            <div class="volume-head">
              <button type="button" class="volume-mute-btn" data-do="toggle-bgm" aria-label="Bật hoặc tắt nhanh nhạc nền" title="Nhấn để tắt / mở nhanh nhạc nền">
                <span class="volume-ico" data-bgm-ico>${icon(bgmPct <= 0 ? 'volume-x' : 'music')}</span>
                <span>Nhạc nền</span>
              </button>
              <span class="volume-val" data-bgm-val>${bgmPct}%</span>
            </div>
            <input type="range" class="club-range" name="bgmVolume" min="0" max="100" step="1" value="${bgmPct}" style="--pct:${bgmPct}%" aria-label="Âm lượng nhạc nền">
          </div>
          <div class="volume-control">
            <div class="volume-head">
              <button type="button" class="volume-mute-btn" data-do="toggle-sfx" aria-label="Bật hoặc tắt nhanh âm thanh" title="Nhấn để tắt / mở nhanh âm thanh">
                <span class="volume-ico" data-sfx-ico>${icon(sfxPct <= 0 ? 'volume-x' : 'volume-2')}</span>
                <span>Âm thanh</span>
              </button>
              <span class="volume-val" data-sfx-val>${sfxPct}%</span>
            </div>
            <input type="range" class="club-range" name="sfxVolume" min="0" max="100" step="1" value="${sfxPct}" style="--pct:${sfxPct}%" aria-label="Âm lượng hiệu ứng">
          </div>
          <label>Giảm chuyển động<input type="checkbox" name="motion" ${this.reduced?'checked':''}></label>
          <p class="form-error" data-form-error role="alert" hidden></p>
          <button class="gold">Lưu</button></form>`;
      }
      case 'setup':return `${this.head(cfg.matchMode==='ai'?'Đấu với AI':'Tập luyện')}
        <form class="controls" id="setup" novalidate>
        <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
        <label>Bản đồ<select name="mapId">${options(MAP_LABELS,normalizeMapId(cfg.mapId))}</select></label>
        ${cfg.matchMode==='ai'?`<label>Độ khó<select name="level">${options({easy:'Dễ',medium:'Trung bình',pro:'Cao thủ'},cfg.aiDifficulty)}</select></label>`:''}
        ${this.rules(cfg)}
        <p class="form-error" data-form-error role="alert" hidden></p>
        <button class="gold">Chơi</button></form>`;
      case 'online':return `<section class="browser"><header class="browser-head"><button type="button" data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button><h2>Online</h2>${this.presencePill('is-inline')}</header>
        <div class="filters"><input name="search" placeholder="Tìm bàn hoặc chủ bàn" value="${esc(this.search)}">
        <select name="filter" aria-label="Loại bàn">${options({all:'Tất cả',...modes},this.filter)}</select>
        <button data-do="refresh" aria-label="Làm mới">${icon('refresh-cw')}</button>
        <button data-do="code">Nhập mã</button><button class="gold" data-do="create">${icon('plus')} Tạo bàn</button></div>
        <div class="list"></div></section>`;
      case 'admin': return `<section class="browser admin-console">
        <header class="browser-head">
          <button type="button" data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button>
          <h2>Quản trị</h2>
          <span class="admin-head-badge">${icon('crown')} Cần Thơ · @sang_107</span>
          <button type="button" class="admin-refresh-btn" data-do="admin-refresh" aria-label="Làm mới">${icon('refresh-cw')}<span>Làm mới</span></button>
        </header>
        <div class="admin-kpis" data-admin-kpis></div>
        <div class="admin-toolbar">
          <input name="adminSearch" placeholder="Tìm tên, @tài khoản, email hoặc mã IP" value="${esc(this.adminSearch)}">
          <div class="admin-filter-pills" role="group" aria-label="Lọc tài khoản">
            <button type="button" data-do="admin-filter" data-id="all" aria-pressed="${this.adminFilter === 'all'}">Tất cả</button>
            <button type="button" data-do="admin-filter" data-id="online" aria-pressed="${this.adminFilter === 'online'}">Đang online</button>
            <button type="button" data-do="admin-filter" data-id="inMatch" aria-pressed="${this.adminFilter === 'inMatch'}">Đang đấu</button>
            <button type="button" data-do="admin-filter" data-id="banned" aria-pressed="${this.adminFilter === 'banned'}">Bị khóa</button>
          </div>
        </div>
        <div class="admin-purge-bar">
          <input name="adminPurgePrefix" placeholder="Tiền tố bot / buff (vd: rb0, rk0)" value="${esc(this.adminPurgePrefix)}" maxlength="24">
          <button type="button" class="admin-act-btn is-danger" data-do="admin-purge-prefix-del" title="Xóa toàn bộ tài khoản có tên bắt đầu bằng tiền tố">${icon('trash-2')}<span>Xóa theo tiền tố</span></button>
          <button type="button" class="admin-act-btn is-warn" data-do="admin-purge-prefix-reset" title="Đặt điểm Rank (RP) về 0 cho tài khoản bắt đầu bằng tiền tố">${icon('refresh-cw')}<span>Reset Rank tiền tố</span></button>
          <button type="button" class="admin-act-btn is-warn" data-do="admin-purge-clones" title="Xóa tài khoản clone 0–1 ván, 0 thắng, 0 RP">${icon('shield')}<span>Dọn acc rác 0 thắng</span></button>
        </div>
        <div class="admin-list" data-admin-list></div>
        <div class="admin-rooms" data-admin-rooms hidden></div>
        <div class="admin-rooms" data-admin-nets hidden></div>
        <div class="admin-audit" data-admin-audit hidden></div>
      </section>`;
      case 'room':return `<section class="stage">${this.head(esc(this.room!.name))}
        <div class="stage-tools"><span class="summary"></span>
        <select class="stage-map-select" name="roomMap" data-room-map-select aria-label="Chọn bản đồ" hidden>${options(MAP_LABELS, normalizeMapId(this.room?.mapId))}</select>
        <button type="button" data-do="invite-world" data-world-invite-btn hidden>${icon('globe')} <span>Mời thế giới</span></button>
        <button data-do="copy">#${esc(this.room!.code)} ${icon('copy')}</button>
        <button data-do="rules" aria-label="Cài đặt bàn">${icon('settings')}</button></div>
        <div class="spectator-strip" hidden></div>
        <div class="seats"></div><footer><button type="button" class="room-chat-btn" data-do="chat" aria-label="Trò chuyện">${icon('message-circle')}<b class="wchat-badge is-btn-badge" data-room-chat-btn-badge hidden>0</b></button>
        <button data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
        <button type="button" class="room-voice-btn" data-do="voice-mic" aria-label="Bật/Tắt mic" aria-pressed="false" title="Bật/Tắt mic">${icon('mic-off')}</button>
        <button type="button" class="room-voice-btn" data-do="voice-mixer" aria-label="Âm thanh mic phòng" title="Chỉnh âm lượng & tắt mic người khác">${icon('volume-2')}</button>
        <small></small><button class="gold" data-do="play"></button></footer></section>`;
    }
  }
  private formatUnlockButtonHTML(id: ChampionId, coins: number): string {
    const price = CHAMPION_PRICES[id] ?? 0;
    const orig = CHAMPION_ORIGINAL_PRICES[id] ?? price;
    const canAfford = coins >= price;
    const saleSeg = orig > price ? `<del class="btn-old-price">${orig}</del> ` : '';
    return canAfford
      ? `Mở khóa · ${saleSeg}${price} Xu`
      : `Cần ${saleSeg}${price} Xu (Thiếu ${price - coins})`;
  }
  private rankSeatFrameAttrs(rp?: number): { cls: string; style: string } {
    if (typeof rp !== 'number' || !Number.isFinite(rp)) return { cls: '', style: '' };
    const tier = getRankTier(rp);
    return {
      cls: `is-ranked-frame is-tier-${tier.id}`,
      style: `--rank-accent:${tier.color};--rank-glow:${tier.glow};`,
    };
  }
  private rules(cfg:Pick<MatchConfig,'gameMode'|'targetScore'|'assistLevel'>) {
    return `<label>Tia ngắm<select name="assist">${options(assists,cfg.assistLevel)}</select></label>
      <label class="points" ${carom(cfg.gameMode)?'':'hidden'}>Điểm thắng<input type="text" inputmode="numeric" name="score" maxlength="2" value="${cfg.targetScore}"></label>`;
  }
  private renderLeaderboardBody(): string {
    const isRankTab = this.leaderboardTab === 'rank';
    const entries = isRankTab ? this.rankEntries : this.winsEntries;
    const me = isRankTab ? this.rankMe : this.winsMe;
    const noteText = isRankTab
      ? 'Chỉ tính điểm từ trận Ghép Rank hợp lệ — đấu AI, bạn bè hay phòng thường không cộng RP.'
      : 'Xếp hạng theo tổng trận thắng, tổng trận đã đấu, tỷ lệ thắng và cơ cao nhất.';

    if (this.leaderboardLoading && entries.length === 0) {
      return '<div class="leaderboard-status">Đang tải bảng xếp hạng…</div>';
    }
    if (this.leaderboardError) {
      return `<div class="leaderboard-status is-err">${esc(this.leaderboardError)}</div>`;
    }
    if (entries.length === 0) {
      return `<p class="lb-policy-note">${noteText}</p><div class="leaderboard-status">Chưa có cơ thủ nào trên bảng xếp hạng này.</div>`;
    }
    const myId = this.profileMgr?.getProfile().id || '';
    const renderRow = (e: LeaderboardEntry, pinnedMe = false) => {
      const tier = getRankTier(e.rankPoints);
      const isMe = Boolean(myId && e.id === myId);
      const champLabel = CHAMPIONS[e.selectedChampion]?.name || e.selectedChampion;
      if (isRankTab) {
        const rankTotal = e.rankWins + e.rankLosses;
        const rankWr = rankTotal > 0 ? Math.round((e.rankWins / rankTotal) * 100) : 0;
        const prog = getTierProgress(e.rankPoints);
        const subLine =
          rankTotal > 0
            ? `${tier.name} · ${e.rankWins} thắng / ${e.rankLosses} thua · WR ${rankWr}%`
            : `${tier.name} · Chưa đấu trận Rank`;
        const rightMeta = prog.next ? `+${prog.remaining} RP → ${prog.next.name}` : 'Đỉnh Cao Thủ';
        return `<div class="lb-row ${isMe ? 'is-me' : ''} ${pinnedMe ? 'is-pinned' : ''} ${e.rank <= 3 ? `is-top${e.rank}` : ''}">
          <span class="lb-pos">${e.rank <= 3 ? icon('trophy') : `#${e.rank}`}</span>
          ${renderRankBadgeSVG(tier, { size: 30, animated: e.rank <= 3 })}
          <div class="lb-name">
            <strong>${this.renderNameWithCrown(e.displayName, e.isAdmin)}</strong>
            <small>${esc(subLine)}</small>
          </div>
          <div class="lb-rp">
            <strong>${e.rankPoints} RP</strong>
            <span>${esc(rightMeta)}</span>
          </div>
        </div>`;
      }

      const overallWr = e.matchesPlayed > 0 ? Math.round((e.wins / e.matchesPlayed) * 100) : 0;
      const highRun = Math.max(0, Math.floor(Number(e.highRun) || 0));
      const winSub = `${champLabel} · Tỷ lệ ${overallWr}%${highRun > 0 ? ` · Cơ cao ${highRun}` : ''}`;
      return `<div class="lb-row is-wins-row ${isMe ? 'is-me' : ''} ${pinnedMe ? 'is-pinned' : ''} ${e.rank <= 3 ? `is-top${e.rank}` : ''}">
        <span class="lb-pos">${e.rank <= 3 ? icon('trophy') : `#${e.rank}`}</span>
        <span class="lb-champ-badge" title="${esc(champLabel)}">${esc(champLabel.slice(0, 2).toUpperCase())}</span>
        <div class="lb-name">
          <strong>${this.renderNameWithCrown(e.displayName, e.isAdmin)}</strong>
          <small>${esc(winSub)}</small>
        </div>
        <div class="lb-rp is-wins-stat">
          <strong>${e.wins} thắng</strong>
          <span>${e.wins}/${e.matchesPlayed} trận</span>
        </div>
      </div>`;
    };
    const inTop = Boolean(me && entries.some((e) => e.id === me.id));
    return `
      <p class="lb-policy-note">${noteText}</p>
      <div class="lb-list">
        ${entries.map((e) => renderRow(e, false)).join('')}
      </div>
      ${me && !inTop ? `<div class="lb-me-pin">${renderRow(me, true)}</div>` : ''}
    `;
  }

  private async refreshLeaderboard() {
    if (!this.profileMgr) return;
    this.leaderboardLoading = true;
    this.leaderboardError = '';
    if (this.page === 'leaderboard') {
      this.pane.innerHTML = this.screen();
      icons();
    }
    const res = await this.profileMgr.fetchLeaderboard();
    this.leaderboardLoading = false;
    if (!res.ok) {
      this.leaderboardError = res.error || 'Không tải được bảng xếp hạng.';
    } else {
      this.rankEntries = res.rankEntries;
      this.rankMe = res.rankMe;
      this.winsEntries = res.winsEntries;
      this.winsMe = res.winsMe;
    }
    if (this.page === 'leaderboard') {
      this.pane.innerHTML = this.screen();
      icons();
    }
  }

  private openRankTiersDialog() {
    const rp = this.profileMgr?.getProfile().rankPoints ?? 0;
    this.open('view', 'Hệ thống Bậc Rank', renderRankShowcaseHTML(rp), 'Đóng');
  }

  private openDuoInviteDialog() {
    const code = this.rankParty?.code || '';
    const codeBlock = code
      ? `<div class="duo-code-row">
           <span>Mã tổ đội của bạn</span>
           <div class="duo-code-actions">
             <strong>#${esc(code)}</strong>
             <button type="button" class="ghost-btn is-compact" data-do="rank-copy-code">${icon('copy')} Sao chép</button>
             <button type="button" class="ghost-btn is-compact" data-do="rank-invite-world">${icon('globe')} Mời thế giới</button>
           </div>
         </div>`
      : '';
    this.open(
      'join-duo',
      'Mời đồng đội 2v2',
      `${codeBlock}
       <p class="join-role-note">Hoặc nhập mã tổ đội của bạn bè để đứng cùng đội 2v2:</p>
       <input aria-label="Mã tổ đội" name="duoCode" placeholder="Nhập mã tổ đội (vd: D4A7K2)" maxlength="12">`,
      'Vào tổ đội'
    );
  }

  private formatRankStageStatus(
    is2v2: boolean,
    memberCount: number,
    isLeader: boolean,
    winRp: number,
    lossRp: number
  ): string {
    if (this.rankSearching) {
      const elapsed =
        this.rankSearchStartedAt > 0
          ? Math.max(0, Math.floor((Date.now() - this.rankSearchStartedAt) / 1000))
          : 0;
      const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const ss = String(elapsed % 60).padStart(2, '0');
      const needed = this.rankQueueNeeded || (is2v2 ? 4 : 2);
      const count = Math.max(memberCount, this.rankQueueCount || 1);
      return `Đang tìm ${is2v2 ? '2v2' : '1v1'} (${count}/${needed}) · ${mm}:${ss}`;
    }
    if (!is2v2) {
      return `Thắng +${winRp} RP · Thua ${lossRp > 0 ? `-${lossRp} RP` : '0 RP'} · +50/+20 Xu`;
    }
    if (memberCount >= 2) {
      return isLeader ? 'Tổ đội 2/2 · Sẵn sàng tìm trận' : 'Đang trong tổ đội · Chờ trưởng nhóm tìm trận';
    }
    return 'Nhấn + để mời 1 đồng đội hoặc bấm Tìm trận để ghép ngẫu nhiên';
  }

  private startRankSearchTimer() {
    if (this.rankSearchTick) window.clearInterval(this.rankSearchTick);
    this.rankSearchTick = window.setInterval(() => {
      if (!this.rankSearching || this.page !== 'ranked-stage') {
        window.clearInterval(this.rankSearchTick);
        this.rankSearchTick = 0;
        return;
      }
      const el = this.pane.querySelector<HTMLElement>('[data-rank-status]');
      if (el) {
        const u = this.profileMgr?.getProfile();
        const tier = getRankTier(u?.rankPoints ?? 0);
        const is2v2 = this.rankQueueMode === '2v2';
        const memberCount = is2v2 ? (this.rankParty?.members.length || 1) : 1;
        const isLeader = !is2v2 || memberCount <= 1 || this.rankParty?.members[0]?.uid === (u?.id || '');
        el.textContent = this.formatRankStageStatus(is2v2, memberCount, isLeader, tier.win, tier.loss);
      }
    }, 1000);
  }

  private cancelRankSearch(rerender = true) {
    this.rankSearching = false;
    this.rankQueueCount = 0;
    this.rankSearchStartedAt = 0;
    if (this.rankSearchTick) {
      window.clearInterval(this.rankSearchTick);
      this.rankSearchTick = 0;
    }
    this.cb.onLeaveRankQueue?.();
    if (rerender && this.page === 'ranked-stage') {
      this.pane.innerHTML = this.screen();
      this.syncWorldChatBadge();
      icons();
    }
  }

  handleRankQueueState(state: RankQueueStatePayload) {
    if (!state.queued) {
      this.rankSearching = false;
      this.rankQueueCount = 0;
      this.rankSearchStartedAt = 0;
      if (this.rankSearchTick) {
        window.clearInterval(this.rankSearchTick);
        this.rankSearchTick = 0;
      }
    } else {
      const wasSearching = this.rankSearching;
      this.rankSearching = true;
      if (state.mode) this.rankQueueMode = state.mode;
      this.rankQueueCount = state.queueCount;
      this.rankQueueNeeded = state.needed || (this.rankQueueMode === '2v2' ? 4 : 2);
      if (!wasSearching || !this.rankSearchStartedAt) {
        this.rankSearchStartedAt = Date.now();
        this.startRankSearchTimer();
      }
    }
    if (this.visible && this.page === 'ranked-stage') {
      this.pane.innerHTML = this.screen();
      this.syncWorldChatBadge();
      icons();
    }
  }

  handleRankPartyState(party: RankPartyStatePayload | null) {
    const prevMembersSig = (this.rankParty?.members || []).map((m) => `${m.uid}:${m.champion}`).join('|');
    const nextMembersSig = (party?.members || []).map((m) => `${m.uid}:${m.champion}`).join('|');
    this.rankParty = party;
    if (!this.visible) return;
    if (party) {
      if (this.page !== 'ranked-stage' || this.rankQueueMode !== '2v2') {
        this.rankQueueMode = '2v2';
        this.go('ranked-stage');
        return;
      }
      this.pane.innerHTML = this.screen();
      this.syncWorldChatBadge();
      icons();
      this.syncVoiceDom();
      if (prevMembersSig !== nextMembersSig) {
        this.refreshModels();
      }
    } else if (this.page === 'ranked-stage' && this.rankQueueMode === '2v2') {
      this.rankSearching = false;
      this.pane.innerHTML = this.screen();
      this.syncWorldChatBadge();
      icons();
      this.syncVoiceDom();
      if (prevMembersSig !== nextMembersSig) {
        this.refreshModels();
      }
    }
  }

  handleRankPartyEmote(slot: number, emote: string) {
    if (this.visible && this.page === 'ranked-stage' && slot >= 0) {
      this.preview.gesture(slot, emote as EmoteId);
    }
  }

  handleRankNotice(error: string) {
    if (this.rankSearching) {
      this.cancelRankSearch(true);
    }
    this.showExitNotice(error);
  }

  async handleRankMatchFound(payload: RankMatchFoundPayload) {
    this.rankSearching = false;
    this.rankParty = null;
    this.rankSearchStartedAt = 0;
    if (this.rankSearchTick) {
      window.clearInterval(this.rankSearchTick);
      this.rankSearchTick = 0;
    }
    this.showExitNotice(`Đã ghép trận Rank ${payload.mode.toUpperCase()} · Đang vào bàn...`);
    if (this.cb.onConnectMatchedRank) {
      const res = await this.cb.onConnectMatchedRank(payload);
      if (!res.ok) {
        this.showExitNotice(res.error || 'Không vào được bàn Rank vừa ghép.');
        if (this.visible) this.go('ranked');
      }
    }
  }

  private back() {
    if(this.busy || this.page==='auth') return;
    if (this.page === 'ranked-stage') {
      if (this.rankSearching) this.cancelRankSearch(false);
      if (this.rankParty) {
        this.rankParty = null;
        this.cb.onLeaveRankParty?.();
      }
      this.go('ranked');
      return;
    }
    if(this.page==='room') {
      this.open(
        'leave',
        this.room?.isRanked
          ? 'Rời bàn Rank sẽ bị tính thua?'
          : this.seat===0 ? 'Đóng bàn cho tất cả?' : this.spectator ? 'Rời chế độ khán giả?' : 'Rời bàn?',
        '',
        this.seat===0 ? 'Đóng bàn' : 'Rời bàn'
      );
    } else if (this.page === 'setup') {
      this.go('offline');
    } else if (this.page === 'online' || this.page === 'ranked') {
      this.go('online-mode');
    } else {
      this.go('home');
    }
  }
  private open(id:string,title:string,body:string,submit:string) {
    this.dialog.innerHTML=`<form id="${id}" class="controls" novalidate>
      <header><h2 id="panel-title">${title}</h2><button type="button" data-do="close" aria-label="Đóng">${icon('x')}</button></header>
      ${body}
      <p class="form-error" data-form-error role="alert" hidden></p>
      <button class="gold">${submit}</button></form>`;
    icons();
    if (!this.dialog.open) this.dialog.showModal();
  }
  private settings(edit:boolean) {
    const cfg=this.room ?? this.config;
    this.open(edit?'edit':'create',edit?'Cài đặt bàn':'Tạo bàn',`
      ${edit?'':'<label>Tên bàn<input name="title" maxlength="42" value="Giao lưu"></label>'}
      <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
      <label>Bản đồ<select name="mapId">${options(MAP_LABELS,normalizeMapId(cfg.mapId))}</select></label>
      <label>Số người<select name="capacity"></select></label>
      ${edit?'':'<label class="world-invite-opt"><span>Mời kênh thế giới</span><input name="inviteWorld" type="checkbox" checked></label>'}
      <details ${edit?'open':''}><summary>Tùy chỉnh</summary>${this.rules(cfg)}
      ${edit?'':'<label>Phòng riêng<input name="private" type="checkbox"></label><label>Mật khẩu<input name="pass" type="password" maxlength="24" autocomplete="new-password"></label>'}
      </details>`,edit?'Lưu':'Tạo bàn');
    this.capacity(cfg.gameMode,this.room?.maxPlayers ?? 2);
  }
  private capacity(mode:GameMode,n:number) {
    const values=(carom(mode)?[1,2,3]:[2,3,4]).filter(i=>i>=this.seats.length);
    const input=this.dialog.querySelector<HTMLSelectElement>('[name=capacity]')!;
    input.innerHTML=values.map(i=>`<option ${i===n?'selected':''}>${i}</option>`).join('');
    this.dialog.querySelector<HTMLButtonElement>('.gold')!.disabled=!values.length;
  }
  private syncSettingsSliderDOM(kind: 'bgm' | 'sfx', pct: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const slider = this.pane.querySelector<HTMLInputElement>(
      kind === 'bgm' ? 'input[name="bgmVolume"]' : 'input[name="sfxVolume"]'
    );
    if (slider) {
      slider.value = String(clamped);
      slider.style.setProperty('--pct', `${clamped}%`);
    }
    const valEl = this.pane.querySelector<HTMLElement>(kind === 'bgm' ? '[data-bgm-val]' : '[data-sfx-val]');
    if (valEl) valEl.textContent = `${clamped}%`;
    const icoHost = this.pane.querySelector<HTMLElement>(kind === 'bgm' ? '[data-bgm-ico]' : '[data-sfx-ico]');
    if (icoHost) {
      const nextName = clamped <= 0 ? 'volume-x' : kind === 'bgm' ? 'music' : 'volume-2';
      if (icoHost.dataset.iconName !== nextName) {
        icoHost.dataset.iconName = nextName;
        icoHost.innerHTML = icon(nextName);
        icons();
      }
    }
  }
  private changed(input:HTMLSelectElement | HTMLInputElement) {
    if (input instanceof HTMLInputElement && input.name === 'bgmVolume') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
      this.cb.setBgmVolume(pct / 100);
      this.syncSettingsSliderDOM('bgm', pct);
      return;
    }
    if (input instanceof HTMLInputElement && input.name === 'sfxVolume') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
      this.cb.setSfxVolume(pct / 100);
      this.syncSettingsSliderDOM('sfx', pct);
      if (pct > 0) this.cb.onUiClick?.('tap');
      return;
    }
    if (input instanceof HTMLInputElement && input.dataset.voiceVolSeat !== undefined) {
      const seatIdx = Number(input.dataset.voiceVolSeat);
      const pct = Math.max(0, Math.min(100, Math.round(Number(input.value))));
      if (Number.isInteger(seatIdx) && seatIdx >= 0) {
        this.cb.onSetVoicePeerVolume?.(seatIdx, pct / 100);
        const lbl = this.dialog.querySelector<HTMLElement>(`[data-voice-vol-val="${seatIdx}"]`);
        if (lbl) lbl.textContent = `${pct}%`;
      }
      return;
    }
    if (input instanceof HTMLInputElement && input.type === 'checkbox') {
      this.cb.onUiClick?.('tap');
    }
    if (input.name === 'mapId') {
      const nextMap = normalizeMapId(input.value);
      this.config.mapId = nextMap;
      this.cb.onPreviewMap?.(nextMap);
      this.cb.onUiClick?.('tap');
    }
    if (input.name === 'roomMap' && this.room && !this.room.isRanked && this.seat === 0) {
      const nextMap = normalizeMapId(input.value);
      this.room.mapId = nextMap;
      this.config.mapId = nextMap;
      this.cb.onPreviewMap?.(nextMap);
      this.cb.onUiClick?.('tap');
      this.cb.send({
        type: 'table_settings',
        gameMode: this.room.gameMode,
        mapId: nextMap,
        maxPlayers: this.room.maxPlayers,
        assistLevel: this.room.assistLevel,
        targetScore: this.room.targetScore,
      });
    }
    if(input.name==='filter') {this.filter=input.value; this.rows();}
    if(input.name==='private' && input instanceof HTMLInputElement && input.form) {
      const worldBox = input.form.elements.namedItem('inviteWorld');
      if (worldBox instanceof HTMLInputElement && input.checked) {
        worldBox.checked = false;
      }
    }
    if(input.name==='gameMode') {
      const mode=input.value as GameMode;
      input.form!.querySelector<HTMLElement>('.points')!.hidden=!carom(mode);
      if(this.dialog.open) this.capacity(mode,Number(input.form!.elements.namedItem('capacity') instanceof HTMLSelectElement ?
        (input.form!.elements.namedItem('capacity') as HTMLSelectElement).value:2));
    }
  }
  private action(action:string,id:string) {
    if (this.busy) return;
    switch(action) {
      case 'back':this.back(); break;
      case 'close':this.dialog.close(); break;
      case 'toggle-bgm': {
        const next = this.cb.toggleBgmMute();
        this.syncSettingsSliderDOM('bgm', Math.round(next * 100));
        break;
      }
      case 'toggle-sfx': {
        const next = this.cb.toggleSfxMute();
        const pct = Math.round(next * 100);
        this.syncSettingsSliderDOM('sfx', pct);
        if (pct > 0) this.cb.onUiClick?.('tap');
        break;
      }
      case 'toggle-wchat':this.toggleWorldChat(); break;
      case 'toggle-megaphone':this.toggleMegaphone(); break;
      case 'world-chat-more':void this.loadOlderWorldChat(); break;
      case 'chat-tab':
        this.switchChatChannel(id === 'room' ? 'room' : 'world');
        break;
      case 'dismiss-invite':this.dismissWorldInvite(); break;
      case 'accept-invite':
        this.dismissWorldInvite();
        if (id) {
          void this.promptJoinRoom(id, this.rooms.find(r => r.code === id));
        }
        break;
      case 'accept-duo-invite':
        this.dismissWorldInvite();
        if (id) {
          if (!this.profileMgr?.isAuthenticated()) {
            this.showExitNotice('Vui lòng đăng nhập để vào tổ đội Rank.');
            break;
          }
          this.rankQueueMode = '2v2';
          this.cb.onJoinRankParty?.(id);
          if (this.page !== 'ranked-stage') {
            this.go('ranked-stage');
          }
        }
        break;
      case 'invite-world': {
        if (!this.room || this.seat !== 0) break;
        const res = this.cb.onSendWorldInvite?.({
          code: this.room.code,
          roomName: this.room.name,
          hostName: this.nick,
          gameMode: this.room.gameMode,
          players: Math.max(1, this.seats.length),
          maxPlayers: this.room.maxPlayers,
          hasPassword: this.room.hasPassword,
        });
        if (res?.ok) {
          this.showExitNotice('Đã gửi lời mời lên Kênh thế giới');
        } else if (res?.error) {
          this.showExitNotice(res.error);
        }
        break;
      }
      case 'wardrobe':this.selected=this.equipped; this.go('wardrobe'); break;
      case 'try': {
        this.selected=id as ChampionId;
        this.pane.querySelectorAll<HTMLElement>('[data-do="try"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));
        const choices = this.pane.querySelector('.choices');
        const oldActionBtn = choices?.querySelector<HTMLButtonElement>(':scope > button.gold');
        if (oldActionBtn) {
          const unlocked = this.profileMgr ? this.profileMgr.hasUnlockedChampion(this.selected) : true;
          const coins = this.profileMgr?.getProfile().coins ?? 100;
          const price = CHAMPION_PRICES[this.selected] ?? 0;
          const canAfford = coins >= price;
          if (unlocked) {
            oldActionBtn.dataset.do = 'equip';
            oldActionBtn.disabled = false;
            oldActionBtn.textContent = `Chọn ${CHAMPIONS[this.selected].name}`;
          } else {
            oldActionBtn.dataset.do = 'unlock-champ';
            oldActionBtn.disabled = !canAfford;
            oldActionBtn.innerHTML = this.formatUnlockButtonHTML(this.selected, coins);
          }
        }
        this.refreshModels();
        break;
      }
      case 'unlock-champ': {
        if (!this.profileMgr) break;
        const champId = this.selected;
        this.busy = true;
        const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="unlock-champ"]');
        if (btn) btn.disabled = true;
        void this.profileMgr
          .unlockChampion(champId, true)
          .then((res) => {
            if (!res.ok) {
              this.showExitNotice(res.error || 'Không thể mở khóa nhân vật.');
            } else {
              this.equipped = champId;
              this.config.p1Champion = champId;
              save('champ', champId);
              this.showExitNotice(`Đã mở khóa & chọn ${CHAMPIONS[champId].name}!`);
            }
            if (this.page === 'wardrobe') {
              this.pane.innerHTML = this.screen();
              this.refreshModels();
              icons();
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'equip':
        if (this.profileMgr && !this.profileMgr.hasUnlockedChampion(this.selected)) {
          this.showExitNotice('Hãy dùng Xu để mở khóa nhân vật này trước.');
          break;
        }
        this.equipped=this.selected; this.config.p1Champion=this.equipped;
        save('champ',this.equipped);
        void this.profileMgr?.saveProfile({selectedChampion:this.equipped});
        this.go('home');break;
      case 'auth-tab':
        this.authTab = id === 'register' ? 'register' : 'login';
        this.authError = '';
        this.go('auth');
        break;
      case 'google-unconfigured':
        this.authError = 'Máy chủ chưa cấu hình GOOGLE_CLIENT_ID. Bạn có thể Đăng ký hoặc Đăng nhập tài khoản ngay phía trên.';
        this.go('auth');
        break;
      case 'profile':case 'settings':case 'offline':case 'online':case 'online-mode':case 'ranked':case 'leaderboard':this.go(action);break;
      case 'lb-tab':
        if (id === 'rank' || id === 'wins') {
          this.leaderboardTab = id;
          if (this.page === 'leaderboard') {
            this.pane.innerHTML = this.screen();
            icons();
          }
        }
        break;
      case 'rank-tiers':
        this.openRankTiersDialog();
        break;
      case 'rank-enter':
        if (id === '1v1' || id === '2v2') {
          this.rankQueueMode = id;
          this.rankSearching = false;
          this.rankQueueCount = 0;
          this.rankSearchStartedAt = 0;
          if (id === '1v1' && this.rankParty) {
            this.rankParty = null;
            this.cb.onLeaveRankParty?.();
          }
          this.go('ranked-stage');
          if (id === '2v2' && this.profileMgr?.isAuthenticated()) {
            this.cb.onCreateRankParty?.();
          }
        }
        break;
      case 'rank-party-code':
        this.open(
          'join-duo',
          'Vào tổ đội Rank 2v2',
          '<input aria-label="Mã tổ đội" name="duoCode" placeholder="Nhập mã tổ đội (vd: D4A7K2)" maxlength="12">',
          'Vào tổ đội'
        );
        break;
      case 'rank-duo-menu':
        this.openDuoInviteDialog();
        break;
      case 'rank-copy-code': {
        const code = this.rankParty?.code || '';
        if (!code) break;
        const link = new URL(location.pathname, location.origin);
        link.searchParams.set('duo', code);
        if (!navigator.clipboard) {
          this.showExitNotice(`Mã tổ đội: #${code}`);
          break;
        }
        navigator.clipboard.writeText(link.href).then(
          () => this.showExitNotice(`Đã sao chép liên kết tổ đội #${code}`),
          () => this.showExitNotice(`Mã tổ đội: #${code}`)
        );
        break;
      }
      case 'rank-invite-world': {
        const code = this.rankParty?.code || '';
        if (!code) break;
        const res = this.cb.onSendWorldInvite?.({
          code,
          roomName: 'Tổ đội Rank 2v2',
          hostName: this.nick,
          gameMode: 'pool8',
          players: this.rankParty?.members.length || 1,
          maxPlayers: 2,
          hasPassword: false,
          isDuo: true,
        });
        if (res?.ok) {
          this.dialog.close();
          this.showExitNotice('Đã gửi lời mời tổ đội 2v2 lên Kênh thế giới');
        } else if (res?.error) {
          this.showExitNotice(res.error);
        }
        break;
      }
      case 'rank-party-kick':
        if (id) this.cb.onKickRankPartyMember?.(id);
        break;
      case 'rank-find':
        if (!this.profileMgr?.isAuthenticated()) {
          this.showExitNotice('Vui lòng đăng nhập để tham gia Đấu Rank.');
          break;
        }
        this.rankSearching = true;
        this.rankQueueCount = this.rankQueueMode === '2v2' ? (this.rankParty?.members.length || 1) : 1;
        this.rankQueueNeeded = this.rankQueueMode === '2v2' ? 4 : 2;
        this.rankSearchStartedAt = Date.now();
        this.startRankSearchTimer();
        this.pane.innerHTML = this.screen();
        this.syncWorldChatBadge();
        icons();
        this.cb.onJoinRankQueue?.(this.rankQueueMode);
        break;
      case 'rank-cancel':
        this.cancelRankSearch(true);
        break;
      case 'admin':
        if (this.isStrictAdmin()) this.go('admin');
        break;
      case 'admin-refresh':
        void this.refreshAdminOverview();
        break;
      case 'admin-filter':
        if (id === 'all' || id === 'online' || id === 'inMatch' || id === 'banned') {
          this.adminFilter = id;
          this.renderAdminPanel();
        }
        break;
      case 'admin-edit': {
        const target = this.adminOverview?.users.find((u) => u.id === id);
        if (target) this.openAdminEditDialog(target);
        break;
      }
      case 'admin-toggle-ban': {
        const target = this.adminOverview?.users.find((u) => u.id === id);
        if (!target || target.isAdmin) break;
        if (target.isBanned) {
          this.busy = true;
          void this.profileMgr
            ?.adminUpdateUser(target.id, { isBanned: false, banReason: '' })
            .then((res) => {
              if (res.ok) {
                this.showExitNotice(`Đã mở khóa @${target.username || target.displayName}`);
                void this.refreshAdminOverview();
              } else {
                this.showExitNotice(res.error || 'Không thể mở khóa tài khoản.');
              }
            })
            .finally(() => {
              this.busy = false;
            });
        } else {
          this.openAdminBanDialog(target);
        }
        break;
      }
      case 'admin-kick': {
        const target = this.adminOverview?.users.find((u) => u.id === id);
        if (!target || target.isAdmin) break;
        this.busy = true;
        void this.profileMgr
          ?.adminKickUser(target.id)
          .then((res) => {
            if (res.ok) {
              this.showExitNotice(`Đã đăng xuất phiên của @${target.username || target.displayName}`);
              void this.refreshAdminOverview();
            } else {
              this.showExitNotice(res.error || 'Không thể đăng xuất người chơi.');
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'admin-delete': {
        const target = this.adminOverview?.users.find((u) => u.id === id);
        if (target && !target.isAdmin) this.openAdminDeleteDialog(target);
        break;
      }
      case 'admin-ban-ip': {
        const target = this.adminOverview?.users.find((u) => u.id === id);
        if (target && !target.isAdmin && target.networkTag && target.networkTag !== 'loopback') {
          this.openAdminBanIpDialog(target);
        }
        break;
      }
      case 'admin-unban-ip': {
        if (!id || !this.isStrictAdmin()) break;
        this.busy = true;
        void this.profileMgr
          ?.adminUnbanIp(id)
          .then((res) => {
            if (res.ok) {
              this.showExitNotice(`Đã gỡ chặn mạng ${id}`);
              void this.refreshAdminOverview();
            } else {
              this.showExitNotice(res.error || 'Không thể gỡ chặn IP.');
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'admin-purge-clones': {
        if (!this.isStrictAdmin()) break;
        this.openAdminPurgeDialog({
          mode: 'zero_clones',
          action: 'delete',
          title: 'Dọn tài khoản rác 0 thắng',
          desc: 'Xóa toàn bộ tài khoản clone có 0–1 ván, 0 trận thắng và 0 điểm Rank (trừ tài khoản Admin). Hành động không thể hoàn tác.',
        });
        break;
      }
      case 'admin-purge-prefix-del':
      case 'admin-purge-prefix-reset': {
        if (!this.isStrictAdmin()) break;
        const pfx = this.adminPurgePrefix.trim().toLowerCase();
        if (pfx.length < 2) {
          this.showExitNotice('Nhập tiền tố tối thiểu 2 ký tự (ví dụ: rb0 hoặc rk0).');
          break;
        }
        const isReset = action === 'admin-purge-prefix-reset';
        this.openAdminPurgeDialog({
          mode: 'prefix',
          action: isReset ? 'reset_rank' : 'delete',
          prefix: pfx,
          title: isReset ? `Reset Rank theo tiền tố "${pfx}"` : `Xóa tài khoản theo tiền tố "${pfx}"`,
          desc: isReset
            ? `Đặt toàn bộ điểm Rank (RP), thắng/thua Rank về 0 cho các tài khoản có tên/hiển thị bắt đầu bằng "${pfx}".`
            : `Xóa vĩnh viễn mọi tài khoản có tên/hiển thị bắt đầu bằng "${pfx}" (trừ Admin).`,
        });
        break;
      }
      case 'admin-close-room': {
        if (!id || !this.isStrictAdmin()) break;
        this.busy = true;
        void this.profileMgr
          ?.adminForceCloseRoom(id)
          .then((res) => {
            if (res.ok) {
              this.showExitNotice(`Đã đóng bàn #${id}`);
              void this.refreshAdminOverview();
            } else {
              this.showExitNotice(res.error || 'Không thể đóng bàn.');
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'admin-sweep-rooms': {
        if (!this.isStrictAdmin()) break;
        this.busy = true;
        void this.profileMgr
          ?.adminSweepStaleRooms()
          .then((res) => {
            if (res.ok) {
              this.showExitNotice(
                res.removed
                  ? `Đã dọn ${res.removed} bàn treo (còn ${res.remaining ?? 0} bàn hoạt động)`
                  : `Đã quét ${res.checked ?? 0} bàn — không có bàn treo`
              );
              void this.refreshAdminOverview();
            } else {
              this.showExitNotice(res.error || 'Không thể quét phòng treo.');
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'logout':
        this.busy=true;
        void this.profileMgr?.logout().then(({user})=>{
          this.nick=user.displayName;
          this.equipped=user.selectedChampion;
          this.selected=this.equipped;
          this.config.p1Name=this.nick;
          this.config.p1Champion=this.equipped;
          this.authError = '';
          this.showExitNotice('Đã đăng xuất tài khoản');
          this.go('auth');
        }).finally(()=>{this.busy=false;});
        break;
      case 'copy-site': {
        const href = location.href;
        if (!navigator.clipboard) { this.showExitNotice(href); break; }
        navigator.clipboard.writeText(href).then(
          ()=>this.showExitNotice('Đã sao chép liên kết để mở trên trình duyệt'),
          ()=>this.showExitNotice(href)
        );
        break;
      }
      case 'ai':case 'practice':this.config.matchMode=action; this.go('setup');break;
      case 'refresh':void this.refreshRooms();break;
      case 'create':this.settings(false);break;
      case 'rules':
        if (this.seat===0 && this.serverTable) this.settings(true);
        else this.open('view','Luật bàn',`<p>${modes[this.room!.gameMode]} · ${this.room!.maxPlayers} chỗ · ${assists[this.room!.assistLevel]}${carom(this.room!.gameMode)?' · '+this.room!.targetScore+' điểm':''}</p>`,'Đóng');
        break;
      case 'code':this.open('join-code','Vào bằng mã','<input aria-label="Mã bàn" name="code" placeholder="Nhập mã bàn (vd: AB12CD)" maxlength="16">','Tiếp tục');break;
      case 'join':
        void this.promptJoinRoom(id, this.rooms.find(r=>r.code===id));
        break;
      case 'copy': {
        const link = new URL(location.pathname,location.origin);
        link.searchParams.set('room',this.room!.code);
        if(!navigator.clipboard) {this.showExitNotice(link.href);break;}
        navigator.clipboard.writeText(link.href).then(()=>this.showExitNotice('Đã sao chép liên kết'),()=>this.showExitNotice(link.href));
        break;
      }
      case 'gestures':
        this.open('gestures','Hành động', '<div class="gestures">'+EMOTES.map(e=>
          '<button type="button" data-do="gesture" data-id="'+e.id+'">'+e.label+'</button>'
        ).join('')+'</div>', 'Đóng');
        break;
      case 'voice-mic':
        this.cb.onToggleMic?.();
        break;
      case 'voice-mixer':
        this.cb.onUnlockVoiceAudio?.();
        this.openVoiceMixerDialog();
        break;
      case 'voice-peer-mute': {
        const seatIdx = Number(id);
        if (Number.isInteger(seatIdx) && seatIdx >= 0) {
          this.cb.onToggleVoicePeerMuted?.(seatIdx);
        }
        break;
      }
      case 'gesture': {
        this.dialog.close();
        const emoteId=id as EmoteId;
        if (this.page === 'ranked-stage') {
          const myUid = this.profileMgr?.getProfile().id || '';
          const mySlot = this.rankQueueMode === '2v2' && this.rankParty?.members.length
            ? Math.max(0, this.rankParty.members.findIndex((m) => m.uid === myUid))
            : 0;
          this.preview.gesture(mySlot, emoteId);
          if (this.rankQueueMode === '2v2' && this.rankParty && this.rankParty.members.length > 1) {
            this.cb.onSendRankPartyEmote?.(emoteId);
          }
          break;
        }
        if (this.seat >= 0) this.playGesture(this.seat,emoteId);
        this.cb.send({type:'lobby_emote',emoteId});
        break;
      }
      case 'chat':
        this.toggleWorldChat();
        break;
      case 'play':
        if (this.spectator || this.seat < 0) break;
        if (this.seat > 0) {
          const ready=!this.seats[this.seat].ready;
          this.cb.send({type:'guest_pick',...this.profile,ready});
          if (!this.serverTable) { this.seats[this.seat].ready=ready;this.updateAction(); }
        } else void this.start();
        break;
    }
  }
  private password(code:string, spectate = false, note = '') {
    const noteHtml = note ? `<p class="join-role-note">${note}</p>` : '';
    this.open(
      'join',
      spectate ? 'Vào xem bàn có mật khẩu' : 'Bàn có mật khẩu',
      `${noteHtml}<input type="hidden" name="code" value="${esc(code)}"><input type="hidden" name="spectate" value="${spectate ? '1' : '0'}"><input name="pass" type="password" placeholder="Nhập mật khẩu bàn" maxlength="24">`,
      spectate ? 'Vào làm khán giả' : 'Vào bàn'
    );
  }
  private openRoleChoice(room: RoomListing) {
    const passInput = room.hasPassword
      ? `<input name="pass" type="password" placeholder="Nhập mật khẩu bàn" maxlength="24">`
      : '';
    this.dialog.innerHTML = `<form id="join-role" class="controls" novalidate>
      <header><h2 id="panel-title">Chọn tư cách vào bàn</h2><button type="button" data-do="close" aria-label="Đóng">${icon('x')}</button></header>
      <p class="join-role-note"><strong>${esc(room.name)}</strong> · ${modes[room.gameMode]} · ${room.players}/${room.maxPlayers} người chơi</p>
      <input type="hidden" name="code" value="${esc(room.code)}">
      ${passInput}
      <p class="form-error" data-form-error role="alert" hidden></p>
      <div class="join-role-actions">
        <button type="submit" class="gold" data-join-role="play">Tham gia chơi</button>
        <button type="submit" class="role-spectate-btn" data-join-role="spectate">${icon('eye')} Làm khán giả</button>
      </div>
    </form>`;
    icons();
    if (!this.dialog.open) this.dialog.showModal();
  }
  private async promptJoinRoom(rawCode: string, knownRoom?: RoomListing, sourceForm?: HTMLFormElement) {
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return;
    let room = knownRoom ?? this.rooms.find(r => r.code === code) ?? null;
    if (!room && this.cb.onFetchRoomInfo) {
      this.busy = true;
      try {
        room = await this.cb.onFetchRoomInfo(code);
      } finally {
        this.busy = false;
      }
    }
    if (!room) {
      const msg = 'Bàn không tồn tại hoặc đã đóng.';
      if (sourceForm && sourceForm.isConnected) {
        this.setFormError(sourceForm, msg, ['code']);
      } else {
        this.showExitNotice(msg);
      }
      return;
    }
    const isFullOrPlaying = room.status === 'playing' || room.players >= room.maxPlayers;
    if (isFullOrPlaying) {
      if (room.hasPassword) {
        const reason = room.status === 'playing' ? 'Bàn đang thi đấu' : 'Bàn đã đủ người chơi';
        this.password(room.code, true, `${reason} — Bạn sẽ vào với tư cách <strong>Khán giả</strong>.`);
      } else {
        await this.join(room.code, '', sourceForm, true);
      }
      return;
    }
    this.openRoleChoice(room);
  }
  private async submit(form:HTMLFormElement, submitter?:HTMLButtonElement | null) {
    if(this.busy) return;
    this.clearFormError(form);
    const data=new FormData(form);
    const value=(key:string)=>String(data.get(key)??'').trim();
    const gameMode=value('gameMode') as GameMode;
    const assistLevel=value('assist') as MatchConfig['assistLevel'];
    const maxPlayers=Number(value('capacity'));
    const submitBtn=form.querySelector<HTMLButtonElement>('button.gold');

    if(form.id==='world-chat-form') {
      const textInput = form.querySelector<HTMLInputElement>('input[name="wchat"]');
      const rawText = textInput?.value ?? '';
      const trimmed = rawText.trim();
      if (!trimmed) {
        this.setWorldChatHint('Nhập nội dung trước khi gửi.');
        textInput?.focus();
        return;
      }
      if (this.page === 'room' && this.chatChannel === 'room') {
        this.cb.send({ type: 'chat_ping', text: trimmed, sender: this.nick });
        this.appendChat(this.nick, trimmed, true);
        if (textInput) {
          textInput.value = '';
          textInput.focus();
        }
        this.setWorldChatHint('');
        return;
      }
      if (this.megaArmed) {
        const res = this.cb.onSendWorldMegaphone?.(this.nick, trimmed, this.profile.rankPoints);
        if (res && !res.ok) {
          this.setWorldChatHint(res.error || 'Chưa thể phát Loa lớn.');
          this.syncMegaphoneControlUi();
          textInput?.focus();
          return;
        }
        this.megaArmed = false;
        this.syncMegaphoneControlUi();
        if (textInput) {
          textInput.value = '';
          textInput.focus();
        }
        this.setWorldChatHint('');
        return;
      }
      const res = this.cb.onSendWorldChat?.(this.nick, trimmed);
      if (res && !res.ok) {
        this.setWorldChatHint(res.error || 'Chưa thể gửi tin nhắn.');
        textInput?.focus();
        return;
      }
      if (textInput) {
        textInput.value = '';
        textInput.focus();
      }
      this.setWorldChatHint('');
      return;
    }

    if(form.id==='chat') {
      const text=value('message');
      if(!text) {
        this.setFormError(form, 'Vui lòng nhập nội dung tin nhắn.', ['message']);
        return;
      }
      this.cb.send({type:'chat_ping',text,sender:this.nick});
      this.appendChat(this.nick,text);
      form.reset();
      return;
    }

    switch(form.id) {
      case 'auth-login': {
        if (!this.profileMgr) break;
        const loginId = value('loginId');
        const rawPassword = String(data.get('password') ?? '');
        if (!loginId) {
          this.setFormError(form, 'Vui lòng nhập tên tài khoản hoặc email.', ['loginId']);
          return;
        }
        if (!rawPassword) {
          this.setFormError(form, 'Vui lòng nhập mật khẩu.', ['password']);
          return;
        }
        this.busy = true;
        this.authError = '';
        const prevLabel = submitBtn?.textContent || 'Đăng nhập';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Đang xử lý…';
        }
        try {
          const res = await this.profileMgr.loginAccount({
            loginId,
            password: rawPassword,
          });
          if (!res.ok) {
            this.busy = false;
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = prevLabel;
            }
            this.setFormError(form, res.error || 'Tài khoản hoặc mật khẩu không chính xác.', ['loginId', 'password']);
            return;
          }
          this.loginDraft = { loginId: '', password: '' };
          this.busy = false;
          this.showExitNotice(`Xin chào, ${res.user?.displayName || this.nick}`);
          this.enterAfterAuth();
        } finally {
          this.busy = false;
        }
        break;
      }
      case 'auth-register': {
        if (!this.profileMgr) break;
        const username = value('username');
        const displayName = value('displayName').replace(/[\r\n\t<>&"]/g, '').trim();
        const rawPassword = String(data.get('password') ?? '');
        if (!username) {
          this.setFormError(form, 'Vui lòng nhập tên tài khoản.', ['username']);
          return;
        }
        if (!/^[a-z0-9._-]{3,24}$/i.test(username)) {
          this.setFormError(
            form,
            'Tên tài khoản gồm 3–24 ký tự (chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới).',
            ['username']
          );
          return;
        }
        if (!displayName) {
          this.setFormError(form, 'Vui lòng nhập tên hiển thị trong game.', ['displayName']);
          return;
        }
        if (!rawPassword) {
          this.setFormError(form, 'Vui lòng nhập mật khẩu.', ['password']);
          return;
        }
        if (rawPassword.length < 6) {
          this.setFormError(form, 'Mật khẩu cần tối thiểu 6 ký tự.', ['password']);
          return;
        }
        this.busy = true;
        this.authError = '';
        const prevLabel = submitBtn?.textContent || 'Tạo tài khoản';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Đang xử lý…';
        }
        try {
          const res = await this.profileMgr.registerAccount({
            username,
            displayName,
            password: rawPassword,
            selectedChampion: this.equipped,
          });
          if (!res.ok) {
            this.busy = false;
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = prevLabel;
            }
            this.setFormError(form, res.error || 'Không thể tạo tài khoản.', ['username']);
            return;
          }
          this.registerDraft = { username: '', displayName: '', password: '' };
          this.busy = false;
          this.showExitNotice(`Đã tạo tài khoản @${res.user?.username || username}`);
          this.enterAfterAuth();
        } finally {
          this.busy = false;
        }
        break;
      }
      case 'profile': {
        const cleanNick = value('nick').replace(/[\r\n\t<>&"]/g, '').trim();
        if (!cleanNick) {
          this.setFormError(form, 'Vui lòng nhập tên hiển thị trong game.', ['nick']);
          return;
        }
        this.nick = cleanNick;
        this.config.p1Name = this.nick;
        save('nick', this.nick);
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.saveProfile({ displayName: this.nick, selectedChampion: this.equipped });
          this.showExitNotice(res?.synced ? 'Đã lưu hồ sơ lên máy chủ' : 'Đã lưu hồ sơ trên thiết bị');
          this.go('home');
        } finally {
          this.busy = false;
          if (submitBtn) submitBtn.disabled = false;
        }
        break;
      }
      case 'settings': {
        const cleanNick = value('nick').replace(/[\r\n\t<>&"]/g, '').trim();
        if (!cleanNick) {
          this.setFormError(form, 'Vui lòng nhập tên hiển thị trong game.', ['nick']);
          return;
        }
        this.nick = cleanNick;
        this.config.p1Name = this.nick;
        const bgmRaw = Number(data.get('bgmVolume'));
        if (Number.isFinite(bgmRaw)) {
          this.cb.setBgmVolume(Math.max(0, Math.min(100, bgmRaw)) / 100);
        }
        const sfxRaw = Number(data.get('sfxVolume'));
        if (Number.isFinite(sfxRaw)) {
          this.cb.setSfxVolume(Math.max(0, Math.min(100, sfxRaw)) / 100);
        }
        this.reduced = data.has('motion');
        this.preview.reduced = this.reduced;
        save('nick', this.nick);
        save('motion', this.reduced ? 'off' : 'on');
        void this.profileMgr?.saveProfile({ displayName: this.nick });
        this.go('home');
        break;
      }
      case 'setup': {
        const validScore = this.validateCaromScore(form, gameMode);
        if (validScore === null) return;
        const mapId = normalizeMapId(value('mapId') || this.config.mapId);
        Object.assign(this.config,{gameMode,mapId,assistLevel,targetScore:validScore,aiDifficulty:value('level')||'medium',
          p1Name:this.nick,p1Champion:this.equipped,p1RankPoints:this.profile.rankPoints,seats:undefined});
        await this.start();
        break;
      }
      case 'join-duo': {
        const rawCode = value('duoCode').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!rawCode || rawCode.length < 3) {
          this.setFormError(form, 'Vui lòng nhập mã tổ đội hợp lệ.', ['duoCode']);
          return;
        }
        this.dialog.close();
        this.rankQueueMode = '2v2';
        this.cb.onJoinRankParty?.(rawCode);
        if (this.page !== 'ranked-stage') {
          this.go('ranked-stage');
        }
        break;
      }
      case 'join-code': {
        const rawCode = value('code');
        if (!rawCode || !/^[a-z0-9_-]{3,16}$/i.test(rawCode)) {
          this.setFormError(form, 'Vui lòng nhập mã bàn hợp lệ.', ['code']);
          return;
        }
        const prevLabel = submitBtn?.textContent || 'Tiếp tục';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Đang kiểm tra…';
        }
        await this.promptJoinRoom(rawCode, undefined, form);
        if (submitBtn && submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = prevLabel;
        }
        break;
      }
      case 'join-role': {
        const rawCode = value('code');
        const passField = form.querySelector<HTMLInputElement>('input[name="pass"]');
        const rawPass = String(data.get('pass') ?? '');
        if (passField && !rawPass) {
          this.setFormError(form, 'Vui lòng nhập mật khẩu bàn.', ['pass']);
          return;
        }
        const asSpectator = submitter?.dataset.joinRole === 'spectate';
        const buttons = [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
        const clickedBtn = submitter || submitBtn;
        const prevLabel = clickedBtn?.innerHTML || '';
        buttons.forEach(b => { b.disabled = true; });
        if (clickedBtn) clickedBtn.textContent = 'Đang vào…';
        const joined = await this.join(rawCode, rawPass, form, asSpectator);
        if (!joined && form.isConnected) {
          buttons.forEach(b => { b.disabled = false; });
          if (clickedBtn && prevLabel) {
            clickedBtn.innerHTML = prevLabel;
            icons();
          }
        }
        break;
      }
      case 'join': {
        const codeField = form.querySelector<HTMLInputElement>('input[name="code"]:not([type="hidden"])');
        const passField = form.querySelector<HTMLInputElement>('input[name="pass"]');
        const rawCode = value('code');
        const rawPass = String(data.get('pass') ?? '');
        const asSpectator = value('spectate') === '1';
        if (codeField && (!rawCode || !/^[a-z0-9_-]{3,16}$/i.test(rawCode))) {
          this.setFormError(form, 'Vui lòng nhập mã bàn hợp lệ.', ['code']);
          return;
        }
        if (passField && !rawPass) {
          this.setFormError(form, 'Vui lòng nhập mật khẩu bàn.', ['pass']);
          return;
        }
        const prevLabel = submitBtn?.textContent || 'Vào bàn';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Đang vào…';
        }
        const joined = await this.join(rawCode, rawPass, form, asSpectator);
        if (!joined && submitBtn && submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = prevLabel;
        }
        break;
      }
      case 'leave':
        this.dialog.close();
        this.leave();
        break;
      case 'edit': {
        const validScore = this.validateCaromScore(form, gameMode);
        if (validScore === null) return;
        const mapId = normalizeMapId(value('mapId') || this.room?.mapId || this.config.mapId);
        this.dialog.close();
        this.cb.onPreviewMap?.(mapId);
        this.cb.send({type:'table_settings',gameMode,mapId,maxPlayers,assistLevel,targetScore:validScore});
        break;
      }
      case 'admin-edit': {
        const userId = value('userId');
        const displayName = value('displayName').replace(/[\r\n\t<>&"]/g, '').trim();
        const selectedChampion = value('selectedChampion') as ChampionId;
        const coins = Math.max(0, Math.trunc(Number(value('coins')) || 0));
        const rankPoints = Math.max(0, Math.trunc(Number(value('rankPoints')) || 0));
        const rankWins = Math.max(0, Math.trunc(Number(value('rankWins')) || 0));
        const rankLosses = Math.max(0, Math.trunc(Number(value('rankLosses')) || 0));
        const resetRank = data.has('resetRank');
        const matchesPlayed = Math.max(0, Math.trunc(Number(value('matchesPlayed')) || 0));
        const wins = Math.max(0, Math.trunc(Number(value('wins')) || 0));
        const highRun = Math.max(0, Math.trunc(Number(value('highRun')) || 0));
        const newPassword = String(data.get('newPassword') ?? '');
        const hasBanCheckbox = Boolean(form.querySelector('input[name="isBanned"]'));
        const isBanned = hasBanCheckbox ? data.has('isBanned') : undefined;
        const banReason = hasBanCheckbox ? value('banReason') : undefined;
        if (!displayName) {
          this.setFormError(form, 'Tên hiển thị không được để trống.', ['displayName']);
          return;
        }
        if (newPassword.length > 0 && (newPassword.length < 6 || newPassword.length > 64)) {
          this.setFormError(form, 'Mật khẩu mới cần từ 6 đến 64 ký tự.', ['newPassword']);
          return;
        }
        if (wins > matchesPlayed) {
          this.setFormError(form, 'Số trận thắng không thể lớn hơn tổng số ván.', ['wins']);
          return;
        }
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.adminUpdateUser(userId, {
            displayName,
            selectedChampion,
            coins,
            ...(resetRank
              ? { resetRank: true }
              : { rankPoints, rankWins, rankLosses }),
            matchesPlayed,
            wins,
            highRun,
            ...(newPassword ? { newPassword } : {}),
            ...(typeof isBanned === 'boolean' ? { isBanned, banReason } : {}),
          });
          if (!res?.ok) {
            this.setFormError(form, res?.error || 'Không thể lưu thay đổi.');
            return;
          }
          this.dialog.close();
          this.showExitNotice('Đã cập nhật tài khoản');
          void this.refreshAdminOverview();
        } finally {
          this.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        }
        break;
      }
      case 'admin-ban': {
        const userId = value('userId');
        const banReason = value('banReason');
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.adminUpdateUser(userId, {
            isBanned: true,
            banReason,
          });
          if (!res?.ok) {
            this.setFormError(form, res?.error || 'Không thể khóa tài khoản.');
            return;
          }
          this.dialog.close();
          this.showExitNotice('Đã khóa tài khoản người chơi');
          void this.refreshAdminOverview();
        } finally {
          this.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        }
        break;
      }
      case 'admin-delete': {
        const userId = value('userId');
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.adminDeleteUser(userId);
          if (!res?.ok) {
            this.setFormError(form, res?.error || 'Không thể xóa tài khoản.');
            return;
          }
          this.dialog.close();
          this.showExitNotice('Đã xóa tài khoản vĩnh viễn');
          void this.refreshAdminOverview();
        } finally {
          this.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        }
        break;
      }
      case 'admin-ban-ip': {
        const userId = value('userId');
        const scope = value('scope') === 'subnet' ? 'subnet' : 'net';
        const banUsers = data.has('banUsers');
        const reason = value('reason');
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.adminBanIp({
            userId,
            scope,
            banUsers,
            reason,
          });
          if (!res?.ok) {
            this.setFormError(form, res?.error || 'Không thể chặn mạng IP.');
            return;
          }
          this.dialog.close();
          this.showExitNotice(
            `Đã chặn mạng ${res.netTag || ''} (khóa ${res.bannedAccounts ?? 0} tài khoản)`
          );
          void this.refreshAdminOverview();
        } finally {
          this.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        }
        break;
      }
      case 'admin-purge': {
        const mode = value('mode') === 'prefix' ? 'prefix' : 'zero_clones';
        const action = value('action') === 'reset_rank' ? 'reset_rank' : 'delete';
        const prefix = value('prefix');
        this.busy = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr?.adminPurgeSuspects({
            mode,
            action,
            prefix,
          });
          if (!res?.ok) {
            this.setFormError(form, res?.error || 'Không thể thực hiện dọn dẹp.');
            return;
          }
          this.dialog.close();
          this.showExitNotice(`Đã xử lý ${res.affectedCount ?? 0} tài khoản`);
          void this.refreshAdminOverview();
        } finally {
          this.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        }
        break;
      }
      case 'create': {
        const cleanTitle = value('title').replace(/[\r\n\t<>&"]/g, '').trim();
        if (!cleanTitle) {
          this.setFormError(form, 'Vui lòng nhập tên bàn.', ['title']);
          return;
        }
        const validScore = this.validateCaromScore(form, gameMode);
        if (validScore === null) return;
        this.busy = true;
        const prevLabel = submitBtn?.textContent || 'Tạo bàn';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Đang tạo…';
        }
        try {
          const mapId = normalizeMapId(value('mapId') || this.config.mapId);
          this.config.mapId = mapId;
          const shouldInviteWorld = data.has('inviteWorld') && maxPlayers >= 2;
          const room = await this.cb.onCreateOnlineRoom({
            gameMode,
            mapId,
            maxPlayers,
            assistLevel,
            targetScore: validScore,
            hostName: this.nick,
            hostChampion: this.equipped,
            hostRankPoints: this.profile.rankPoints,
            roomName: cleanTitle,
            isPublic: !data.has('private'),
            password: String(data.get('pass') ?? '').trim(),
          });
          this.dialog.close();
          if (!this.serverTable) this.fallback(room, 0);
          if (shouldInviteWorld) {
            this.cb.onSendWorldInvite?.({
              code: room.code,
              roomName: room.name,
              hostName: this.nick,
              gameMode: room.gameMode,
              players: 1,
              maxPlayers: room.maxPlayers,
              hasPassword: room.hasPassword,
            });
          }
        } catch (e) {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = prevLabel;
          }
          this.setFormError(form, e instanceof Error ? e.message : String(e), ['title']);
        } finally {
          this.busy = false;
          this.updateAction();
        }
        break;
      }
      default:
        this.dialog.close();
        break;
    }
  }
  private async start() {
    if (this.busy) return;
    this.busy=true;
    this.updateAction();
    try {
      const cfg={...this.config};
      if (this.room && this.room.maxPlayers===1) {
        this.cb.onLeaveOnlineRoom();
        this.clearRoom();
        cfg.matchMode='practice'; cfg.seats=undefined;
        this.config=cfg;
      }
      await this.cb.onStartMatch(cfg);
    } catch { this.showExitNotice('Không thể bắt đầu. Hãy thử lại.'); }
    finally {this.busy=false; this.updateAction();}
  }
  private async join(code:string,password='',activeForm?:HTMLFormElement,spectate=false): Promise<boolean> {
    this.busy=true;
    try {
      const res=await this.cb.onJoinOnlineRoom(code,password,spectate);
      if (!res.ok || !res.room) {
        const errMsg = res.error || 'Không thể vào bàn.';
        const hasPassField = Boolean(activeForm?.querySelector('input[name="pass"]'));
        if (!hasPassField && /mật khẩu/i.test(errMsg)) {
          this.password(code, spectate);
          return false;
        }
        if (activeForm && activeForm.isConnected) {
          this.setFormError(activeForm, errMsg, hasPassField ? ['pass'] : ['code']);
        } else {
          this.showExitNotice(errMsg);
        }
        return false;
      }
      if (this.dialog.open) this.dialog.close();
      if(!this.serverTable) this.fallback(res.room, res.spectate || spectate ? -1 : 1);
      return true;
    } finally {this.busy=false;this.updateAction();}
  }
  private fallback(room:RoomListing,seat:number) {
    const seats: Seat[] = [{name:room.hostName,champion:room.hostChampion,ready:true,rankPoints:seat===0?this.profile.rankPoints:undefined}];
    if (seat > 0) seats.push({...this.profile,ready:false});
    this.setTable({type:'table_state',seat,spectator:seat<0,room,seats},false);
  }
  setTable(state:TableState,managed=true) {
    const {seat,seats,room}=state;
    this.serverTable=managed;
    this.room=room;this.seat=seat;this.seats=seats;
    this.spectator = Boolean(state.spectator || seat < 0);
    this.spectators = state.spectators ?? [];
    Object.assign(this.config,{matchMode:'online',gameMode:room.gameMode,assistLevel:room.assistLevel,
      targetScore:room.targetScore,roomName:room.name,seats,
      mapId:normalizeMapId(room.mapId),
      isRanked:Boolean(room.isRanked),teamSize:room.teamSize === 2 ? 2 : 1,
      p1Name:seats[0]?.name || room.hostName,p1Champion:seats[0]?.champion || room.hostChampion,
      p1RankPoints:seats[0]?.rankPoints,
      p2Name:seats[1]?.name || 'AI',p2Champion:seats[1]?.champion || 'ekko'});
    this.cb.onPreviewMap?.(normalizeMapId(room.mapId));
    if(!this.visible) return;
    if(this.page!=='room') this.go('room');
    else {this.updateAction(); this.refreshModels();}
  }
  legacyGuest(guest:Seat) {
    if (!this.serverTable && this.room) this.setTable({type:'table_state',room:this.room,seat:0,seats:[this.seats[0],guest]},false);
  }
  private updateAction() {
    if (!this.visible || this.page!=='room' || !this.room) return;
    const room=this.room, n=room.maxPlayers;
    const isRanked = Boolean(room.isRanked);
    const isTeam2v2 = room.teamSize === 2 && n === 4;
    const grid=this.pane.querySelector<HTMLElement>('.seats')!;
    grid.style.setProperty('--slots',String(n));
    grid.dataset.count=String(n);
    this.root.firstElementChild!.setAttribute('data-count',String(n));
    grid.innerHTML=Array.from({length:n},(_,i)=>{
      const s=this.seats[i];
      if (!s) return `<div><button aria-label="Mời bạn" data-do="copy">${icon('plus')}</button></div>`;
      const frame = this.rankSeatFrameAttrs(s.rankPoints);
      const teamTag = isTeam2v2
        ? `<small class="seat-team-tag ${i % 2 === 0 ? 'is-a' : 'is-b'}">${i % 2 === 0 ? 'Đội A' : 'Đội B'}</small>`
        : !i
        ? '<small class="seat-host-tag">Chủ bàn</small>'
        : s.ready
        ? icon('check')
        : '';
      const rpTag = typeof s.rankPoints === 'number'
        ? `<span class="seat-rank-mini">${renderRankBadgeSVG(s.rankPoints, { size: 18, animated: false })} ${getRankTier(s.rankPoints).name}</span>`
        : '';
      return `<div><span class="${frame.cls}" style="${frame.style}">${teamTag}${this.renderNameWithCrown(s.name, s.isAdmin)}<em class="seat-voice-ind" data-voice-seat-ind="${i}" hidden>${icon('mic')}</em>${rpTag}</span></div>`;
    }).join('');
    const specCount = this.spectators.length;
    const mapId = normalizeMapId(room.mapId);
    const mapLabel = MAP_LABELS[mapId];
    this.pane.querySelector('.summary')!.textContent =
      `${isRanked ? (isTeam2v2 ? 'RANK 2v2 · ' : 'RANK 1v1 · ') : ''}${modes[room.gameMode]} · ${mapLabel} · ${this.seats.length}/${n}${specCount > 0 ? ` · ${specCount} khán giả` : ''}`;
    const mapSel = this.pane.querySelector<HTMLSelectElement>('[data-room-map-select]');
    if (mapSel) {
      mapSel.hidden = isRanked || this.spectator || this.seat !== 0;
      if (mapSel.value !== mapId) mapSel.value = mapId;
    }
    const specStrip = this.pane.querySelector<HTMLElement>('.spectator-strip');
    if (specStrip) {
      if (specCount > 0) {
        const names = this.spectators.map(s => this.renderNameWithCrown(s.name, s.isAdmin)).join(', ');
        specStrip.innerHTML = `${icon('eye')}<span>Khán giả (${specCount}): ${names}</span>`;
        specStrip.hidden = false;
      } else {
        specStrip.hidden = true;
        specStrip.innerHTML = '';
      }
    }
    const gesturesBtn = this.pane.querySelector<HTMLButtonElement>('[data-do=gestures]');
    if (gesturesBtn) gesturesBtn.hidden = this.spectator;
    const voiceMicBtn = this.pane.querySelector<HTMLButtonElement>('[data-do=voice-mic]');
    if (voiceMicBtn) voiceMicBtn.hidden = this.spectator;
    const rulesBtn = this.pane.querySelector<HTMLButtonElement>('[data-do=rules]');
    if (rulesBtn) rulesBtn.hidden = isRanked;
    const worldInvBtn = this.pane.querySelector<HTMLButtonElement>('[data-world-invite-btn]');
    if (worldInvBtn) {
      worldInvBtn.hidden = isRanked || this.spectator || this.seat !== 0 || n < 2 || this.seats.length >= n;
    }
    const play=this.pane.querySelector<HTMLButtonElement>('[data-do=play]')!;
    if (this.spectator) {
      play.hidden = true;
      play.disabled = true;
      this.pane.querySelector('small')!.textContent =
        this.busy || !this.modelsReady
          ? 'Đang tải…'
          : 'Chế độ khán giả · Chờ chủ bàn bắt đầu trận đấu';
      icons();
      this.syncVoiceDom();
      return;
    }
    if (isRanked) {
      play.hidden = true;
      play.disabled = true;
      const connectedCount = this.seats.filter((s) => s.ready).length;
      const allReady = this.seats.length >= n && connectedCount >= n;
      const statusText = this.busy || !this.modelsReady
        ? 'Đang nạp mô hình 3D…'
        : !allReady
        ? `Đang chờ người chơi kết nối (${connectedCount}/${n})…`
        : !this.connected
        ? 'Đang kết nối máy chủ bàn…'
        : 'Đủ người · Tự động vào trận!';
      this.pane.querySelector('small')!.textContent = statusText;
      if (this.seat === 0 && allReady && this.modelsReady && this.connected && !this.busy && !this.rankAutoStartTimer) {
        this.rankAutoStartTimer = window.setTimeout(() => {
          this.rankAutoStartTimer = 0;
          if (this.visible && this.page === 'room' && this.room?.isRanked && this.seat === 0) {
            void this.start();
          }
        }, 650);
      }
      this.syncWorldChatBadge();
      icons();
      this.syncVoiceDom();
      return;
    }
    play.hidden = false;
    play.textContent=this.seat>0?(this.seats[this.seat]?.ready?'Hủy sẵn sàng':'Sẵn sàng'):n===1?'Chơi':'Bắt đầu';
    const reason=this.busy||!this.modelsReady?'Đang tải…':n===1?'':this.seats.length<2?'Chờ người chơi':
      !this.connected?'Đang kết nối…':this.seat===0 && this.seats.some(s=>!s.ready)?'Chờ sẵn sàng':'';
    this.pane.querySelector('small')!.textContent=reason;
    play.disabled=!!reason;
    this.syncWorldChatBadge();
    icons();
    this.syncVoiceDom();
  }
  setVoiceState(snap: VoiceSnapshot) {
    this.voiceSnap = snap;
    if (snap.micError && snap.micError !== this.lastVoiceErr && this.visible) {
      this.lastVoiceErr = snap.micError;
      this.showExitNotice(snap.micError);
    } else if (!snap.micError) {
      this.lastVoiceErr = '';
    }
    if (this.visible && (this.page === 'room' || this.page === 'ranked-stage')) {
      this.syncVoiceDom();
    }
    if (this.dialog.open && this.dialog.querySelector('form#voice-mixer')) {
      this.syncVoiceMixerDialog();
    }
  }
  private renderVoiceMixerBody(snap: VoiceSnapshot): string {
    const others = snap.peers.filter((p) => !p.isSelf);
    const listHtml =
      others.length === 0
        ? '<p class="voice-mixer-empty">Chưa có người chơi khác trong phòng.</p>'
        : others
            .map((p) => {
              const pct = Math.round(p.volume * 100);
              return `<div class="voice-mixer-row" data-voice-row="${p.seatIndex}">
                <div class="voice-mixer-top">
                  <span class="voice-mixer-name">
                    ${esc(p.name)}
                    <em class="voice-mixer-speak" data-voice-row-speak="${p.seatIndex}" ${p.isSpeaking ? '' : 'hidden'}>${icon('mic')}</em>
                  </span>
                  <button type="button" class="voice-mute-btn ${p.isMutedByMe ? 'is-muted' : ''}" data-do="voice-peer-mute" data-id="${p.seatIndex}" aria-pressed="${p.isMutedByMe}">
                    ${icon(p.isMutedByMe ? 'mic-off' : 'volume-2')}
                    <span>${p.isMutedByMe ? 'Đang tắt' : 'Tắt mic'}</span>
                  </button>
                </div>
                <div class="voice-mixer-slider-row">
                  <input type="range" min="0" max="100" step="1" value="${pct}" data-voice-vol-seat="${p.seatIndex}" aria-label="Âm lượng ${esc(p.name)}" ${p.isMutedByMe ? 'disabled' : ''}>
                  <span class="voice-mixer-val" data-voice-vol-val="${p.seatIndex}">${p.isMutedByMe ? '0%' : `${pct}%`}</span>
                </div>
              </div>`;
            })
            .join('');
    const note = snap.isSpectator
      ? '<p class="voice-mixer-note">Chế độ khán giả: chỉ nghe tiếng người chơi trong bàn, không thể bật mic.</p>'
      : '<p class="voice-mixer-note">Chỉnh âm lượng hoặc tắt mic người khác chỉ áp dụng riêng trên máy bạn.</p>';
    return `${note}<div class="voice-mixer-list">${listHtml}</div>`;
  }
  private openVoiceMixerDialog() {
    const snap = this.voiceSnap;
    if (!snap) return;
    this.open('voice-mixer', 'Âm thanh phòng', this.renderVoiceMixerBody(snap), 'Đóng');
  }
  private syncVoiceMixerDialog() {
    const form = this.dialog.querySelector<HTMLFormElement>('form#voice-mixer');
    const snap = this.voiceSnap;
    if (!form || !snap) return;
    const host = form.querySelector<HTMLElement>('.voice-mixer-list');
    if (!host) return;
    const activeEl = document.activeElement as HTMLInputElement | null;
    const draggingSeat = activeEl?.dataset?.voiceVolSeat;
    for (const p of snap.peers) {
      if (p.isSelf) continue;
      const speakEl = host.querySelector<HTMLElement>(`[data-voice-row-speak="${p.seatIndex}"]`);
      if (speakEl) speakEl.hidden = !p.isSpeaking;
      const muteBtn = host.querySelector<HTMLButtonElement>(`[data-do="voice-peer-mute"][data-id="${p.seatIndex}"]`);
      if (muteBtn) {
        const wasMuted = muteBtn.classList.contains('is-muted');
        if (wasMuted !== p.isMutedByMe) {
          muteBtn.classList.toggle('is-muted', p.isMutedByMe);
          muteBtn.setAttribute('aria-pressed', String(p.isMutedByMe));
          muteBtn.innerHTML = `${icon(p.isMutedByMe ? 'mic-off' : 'volume-2')}<span>${p.isMutedByMe ? 'Đang tắt' : 'Tắt mic'}</span>`;
          icons();
        }
      }
      const slider = host.querySelector<HTMLInputElement>(`input[data-voice-vol-seat="${p.seatIndex}"]`);
      if (slider) {
        slider.disabled = p.isMutedByMe;
        if (draggingSeat !== String(p.seatIndex)) {
          slider.value = String(Math.round(p.volume * 100));
        }
      }
      const valEl = host.querySelector<HTMLElement>(`[data-voice-vol-val="${p.seatIndex}"]`);
      if (valEl) {
        valEl.textContent = p.isMutedByMe ? '0%' : `${Math.round(p.volume * 100)}%`;
      }
    }
  }
  private syncVoiceDom() {
    const snap = this.voiceSnap;
    if (!snap) return;
    let needIcons = false;
    const micBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="voice-mic"]');
    if (micBtn) {
      micBtn.hidden = snap.isSpectator || (this.page === 'room' && this.spectator);
      micBtn.disabled = snap.micBusy;
      micBtn.classList.toggle('is-mic-on', snap.micEnabled);
      micBtn.setAttribute('aria-pressed', String(snap.micEnabled));
      micBtn.title = snap.micEnabled ? 'Tắt mic' : 'Bật mic';
      const wantIco = snap.micEnabled ? 'mic' : 'mic-off';
      if (micBtn.dataset.iconName !== wantIco) {
        micBtn.dataset.iconName = wantIco;
        micBtn.innerHTML = icon(wantIco);
        needIcons = true;
      }
    }
    const mixerBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="voice-mixer"]');
    if (mixerBtn) {
      const anyMuted = snap.mutedSeats.length > 0;
      mixerBtn.classList.toggle('is-has-muted', anyMuted);
      mixerBtn.classList.toggle('is-audio-blocked', snap.hasAudioBlocked);
    }
    this.pane.querySelectorAll<HTMLElement>('[data-voice-seat-ind]').forEach((el) => {
      const idx = Number(el.dataset.voiceSeatInd);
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
        el.innerHTML = icon(wantIco);
        needIcons = true;
      }
    });
    if (needIcons) icons();
  }
  status(connected:boolean) {this.connected=connected; this.updateAction();}
  private clearRoom() {
    this.room=undefined;this.seats=[];this.spectators=[];this.roomMessages=[];this.roomUnread=0;this.roomChatOpen=false;this.chatChannel='world';this.seat=0;this.spectator=false;
    this.config.seats=undefined;this.connected=false;this.serverTable=false;
    this.root.firstElementChild?.removeAttribute('data-count');
    if(location.search.includes('room=')) history.replaceState(null,'',location.pathname);
  }
  leave() {
    const wasRanked = Boolean(this.room?.isRanked);
    if (this.seat === 0 && this.room?.code) {
      const closingCode = this.room.code;
      this.recentlyClosed.set(closingCode, Date.now() + 4000);
      this.rooms = this.rooms.filter(r => r.code !== closingCode);
    }
    this.cb.onLeaveOnlineRoom();this.clearRoom();this.go(wasRanked ? 'ranked' : 'online');
  }
  playGesture(seat:number,id:EmoteId) {
    if (this.visible && this.page==='room' && this.seats[seat] && EMOTES.some(e=>e.id===id))
      this.preview.gesture(seat,id);
  }
  appendChat(sender:string,text:string,isSelf=false,isAdmin=false) {
    const cleanText = text.trim();
    if (!cleanText) return;
    this.roomMessages.push({ sender: sender || 'Cơ thủ', text: cleanText, isAdmin });
    if (this.roomMessages.length > 50) {
      this.roomMessages = this.roomMessages.slice(-50);
    }
    const activelyViewingRoom =
      this.visible && this.page === 'room' && this.roomChatOpen && this.chatChannel === 'room';
    if (!activelyViewingRoom && !isSelf) {
      this.roomUnread = Math.min(99, this.roomUnread + 1);
    } else if (activelyViewingRoom) {
      this.roomUnread = 0;
    }
    this.renderWorldChatList();
    icons();
  }
  private filterClosedRooms(list: RoomListing[]): RoomListing[] {
    if (!this.recentlyClosed.size) return list;
    const now = Date.now();
    for (const [code, until] of this.recentlyClosed) {
      if (until <= now) this.recentlyClosed.delete(code);
    }
    return this.recentlyClosed.size ? list.filter(r => !this.recentlyClosed.has(r.code)) : list;
  }
  async refreshRooms() {
    if(!this.visible || this.page!=='online' || this.loading) return;
    this.loading=true; this.rows();
    try {const {rooms}=await this.cb.onFetchPublicRooms('all'); this.rooms=this.filterClosedRooms(rooms);}
    finally {this.loading=false;this.rows();}
  }
  applyPushedRooms(rooms:RoomListing[],online:boolean) {
    if(online) {this.rooms=this.filterClosedRooms(rooms);this.rows();}
  }
  private rows() {
    const list=this.pane.querySelector<HTMLElement>('.list');
    if(!list) return;
    const scroll=list.scrollTop;
    const rooms=this.rooms.filter(r=>(this.filter==='all'||r.gameMode===this.filter) &&
      (r.name+' '+r.hostName).toLowerCase().includes(this.search.toLowerCase()));
    list.innerHTML=rooms.map(r=>{
      const fullOrPlaying = r.status==='playing' || r.players>=r.maxPlayers;
      const specInfo = (r.spectators ?? 0) > 0 ? ` · ${r.spectators} xem` : '';
      const actionText = r.status==='playing' ? 'Đang đấu · Xem →' : r.players>=r.maxPlayers ? 'Đầy · Vào xem →' : 'Vào bàn →';
      return `<button class="entry ${fullOrPlaying ? 'is-spectate' : ''}" data-do="join" data-id="${esc(r.code)}">
      <strong>${esc(r.name)} ${r.hasPassword?icon('lock'):''}</strong><span>${this.renderNameWithCrown(r.hostName)}</span>
      <span>${modes[r.gameMode]}</span><span>${r.players}/${r.maxPlayers}${specInfo}</span>
      <b>${actionText}</b></button>`;
    }).join('') ||
      `<p>${this.loading?'Đang tìm bàn…':this.rooms.length?'Không có kết quả':'Chưa có bàn công khai'}</p>`;
    list.scrollTop=scroll;
    icons();
  }
}
