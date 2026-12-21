import './menu.css';
import { ArrowLeft, ArrowUpRight, Award, Ban, Check, ChevronDown, ChevronUp, Coins, Copy, Crown, Eye, EyeOff, Globe, KeyRound, Lock, LogOut, Mail, Megaphone, MessageCircle, Mic, MicOff, Music, Pencil, Plus, RefreshCw, Search, Send, Settings, Shield, Smile, Ticket, Trash2, Trophy, Unlock, User, UserCheck, UserMinus, UserPlus, Users, Volume2, VolumeX, X, createElement, type IconNode } from 'lucide';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import type { UiClickVariant } from '../audio/SoundEngine';
import type {
  FriendDirectInvitePayload,
  FriendEventPayload,
  RankMatchFoundPayload,
  RankPartyStatePayload,
  RankQueueStatePayload,
  WorldChatMessage,
} from '../network/MultiplayerManager';
import type { VoiceSnapshot } from '../network/VoiceManager';
import type {
  AdminOverviewData,
  AdminUserRecord,
  FriendCardItem,
  FriendsOverviewData,
  GiftcodeItemDTO,
  MailItemDTO,
  ProfileManager,
  PublicLiveStatus,
  PublicPlayerProfile,
  UserProfile,
} from '../network/ProfileManager';
import { CHAMPIONS, CLOTHS, CLOTH_IDS, CUES, CUE_IDS, DEFAULT_CLOTH_ID, EMOTES, MAP_LABELS, normalizeClothId, normalizeCueId, normalizeMapId, type EmoteId, type ChampionId, type ClothId, type CueId, type GameMode, type MapId, type MatchConfig, type NetPacket,
  type RoomCreateOptions, type RoomListing, type Seat, type SpectatorProfile, type TableState } from '../types/game';
import {
  CHAMPION_ORIGINAL_PRICES,
  CHAMPION_PRICES,
  CLOTH_ORIGINAL_PRICES,
  CLOTH_PRICES,
  CUE_ORIGINAL_PRICES,
  CUE_PRICES,
  FREE_CHAMPIONS,
  FREE_CLOTHS,
  FREE_CUES,
  buildDefaultShopCatalog,
  computeFinalShopPrice,
  getCueRankRequirement,
  getRankTier,
  getTierProgress,
  normalizeShopCatalog,
  type LeaderboardEntry,
  type ShopCatalogConfig,
} from '../types/rank';
import { getClothCardThumbnailDataUrl } from '../assets/GitroTables';
import { getCueCardThumbnailDataUrl } from '../assets/ProceduralCueAndBalls';
import { renderRankBadgeSVG, renderRankPill, renderRankShowcaseHTML } from './RankBadges';
import { ChampionPreview3D } from './ChampionPreview3D';

interface MenuCallbacks {
  serverNow: () => number;
  onStartMatch: (config:MatchConfig) => Promise<void>;
  onPreviewMap?: (mapId: MapId) => void;
  onPreviewCloth?: (clothId: ClothId) => void;
  onFetchPublicRooms: (filter:string) => Promise<{rooms:RoomListing[]; backendOnline:boolean}>;
  onFetchRoomInfo?: (code:string) => Promise<RoomListing | null>;
  onCreateOnlineRoom: (opts:RoomCreateOptions) => Promise<RoomListing>;
  onJoinOnlineRoom: (code:string,password?:string,spectate?:boolean,claimInviteGrant?:boolean) => Promise<{ok:boolean;error?:string;room?:RoomListing;spectate?:boolean}>;
  onSendFriendInvite?: (params: {
    targetUid: string;
    kind: 'room' | 'duo';
    code: string;
  }) => { ok: boolean; error?: string };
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
  onKickRoomSeat?: (seatIndex: number) => void;
  onPartyCue?: (visible:boolean)=>void;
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
const LUCIDE_ICONS: Record<string, IconNode> = {ArrowLeft,ArrowUpRight,Award,Ban,Check,ChevronDown,ChevronUp,Coins,Copy,Crown,Eye,EyeOff,Globe,KeyRound,Lock,LogOut,Mail,Megaphone,MessageCircle,Mic,MicOff,Music,Pencil,Plus,RefreshCw,Search,Send,Settings,Shield,Smile,Ticket,Trash2,Trophy,Unlock,User,UserCheck,UserMinus,UserPlus,Users,Volume2,VolumeX,X};
const icons = (root: ParentNode = document) => {
  root.querySelectorAll<HTMLElement>('i[data-lucide]').forEach((el) => {
    const name = el.getAttribute('data-lucide');
    if (!name) return;
    const key = name.replace(/(^|[-_])(\w)/g, (_, __, c: string) => c.toUpperCase());
    const node = LUCIDE_ICONS[key];
    if (!node) return;
    const cls = ['lucide', `lucide-${name}`, el.getAttribute('class') || ''].filter(Boolean).join(' ');
    el.replaceWith(createElement(node, { class: cls, 'aria-hidden': 'true' }));
  });
};
const options = (items:Record<string,string>, value:string) => Object.entries(items).map(([key,label])=>
  `<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('');
function get(key:string) { try { return localStorage.getItem('bida3d_'+key) || ''; } catch { return ''; } }
function save(key:string,value:string) { try { localStorage.setItem('bida3d_'+key,value); } catch {} }

export class MenuOverlay {
  private page: Page = 'home';
  private preview: ChampionPreview3D;
  private cast: HTMLCanvasElement;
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
  private showLobbyCue = get('showLobbyCue') !== '0';
  private cueToggle() {
    const label=this.showLobbyCue?'Ẩn cơ trên tay':'Hiện cơ trên tay';
    return `<button type="button" class="cue-toggle" data-do="toggle-cue" aria-label="${label}" title="${label}" aria-pressed="${this.showLobbyCue}">${icon(this.showLobbyCue?'eye':'eye-off')}<span>Cơ</span></button>`;
  }
  private equippedCue: CueId = normalizeCueId(get('cue'));
  private selectedCue: CueId = this.equippedCue;
  private equippedCloth: ClothId = normalizeClothId(get('cloth'));
  private selectedCloth: ClothId = this.equippedCloth;
  private wardrobeTab: 'champion' | 'cue' | 'cloth' = 'champion';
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
  private homeRailIdleTimer = 0;
  private discordVerifyPending = false;
  private discordVerifyTimer = 0;
  private adminOverview: AdminOverviewData | null = null;
  private adminLoading = false;
  private adminError = '';
  private adminSearch = '';
  private adminFilter: 'all' | 'online' | 'inMatch' | 'banned' = 'all';
  private adminTab: 'users' | 'shop' | 'rooms' | 'mail' = 'users';
  private unreadMailCount = 0;
  private mailItems: MailItemDTO[] = [];
  private mailLoading = false;
  private mailError = '';
  private adminGiftcodes: GiftcodeItemDTO[] = [];
  private adminGiftcodesLoading = false;
  private adminShopDraft: ShopCatalogConfig | null = null;
  private adminShopDirty = false;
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
  private friendsOverview: FriendsOverviewData | null = null;
  private friendsTab: 'friends' | 'requests' | 'recent' | 'search' = 'friends';
  private friendsLoading = false;
  private friendsSearchQuery = '';
  private friendsSearchResults: FriendCardItem[] = [];
  private friendsSearchLoading = false;
  private friendsSearchTimer = 0;
  private friendsSearchAbort: AbortController | null = null;
  private pendingFriendCount = 0;
  private inspectedProfile: PublicPlayerProfile | null = null;
  private inspectBusy = false;
  seat = 0;
  spectator = false;
  config:MatchConfig = {
    gameMode:'pool8',mapId:'club',matchMode:'online',aiDifficulty:'medium',assistLevel:'short',
    strokeStyle:'pullRelease',autoChalk:false,p1Champion:this.equipped,p2Champion:'ekko',
    p1Cue:this.equippedCue,p2Cue:'classic',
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
    this.bindHomeRailIdleFade();
    if (this.profileMgr) {
      const initial = this.profileMgr.getProfile();
      if (initial.displayName) this.nick = initial.displayName;
      if (champions.includes(initial.selectedChampion)) {
        this.equipped = initial.selectedChampion;
        this.selected = initial.selectedChampion;
      }
      this.equippedCue = normalizeCueId(initial.selectedCue);
      this.selectedCue = this.equippedCue;
      this.equippedCloth = normalizeClothId(initial.selectedCloth);
      this.selectedCloth = this.equippedCloth;
      this.config.p1Name = this.nick;
      this.config.p1Champion = this.equipped;
      this.config.p1Cue = this.equippedCue;
      this.config.clothId = this.equippedCloth;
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
    this.cast = root.querySelector('canvas')!;
    this.preview = new ChampionPreview3D(this.cast,assets);
    this.preview.getIdleAge = (i) => {
      const since = this.page === 'room' ? this.seats[i]?.idleSinceMs :
        this.page === 'ranked-stage' && this.rankQueueMode === '2v2'
          ? this.rankParty?.members[i]?.idleSinceMs : undefined;
      return since ? (this.cb.serverNow()-since)/1000 : undefined;
    };
    this.preview.reduced = this.reduced;
    this.pane = root.querySelector('main')!;
    this.toast = root.querySelector('output')!;
    this.dialog = root.querySelector('dialog')!;
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) this.restoreCast();
    });
    let dialogBackdropDown = false;
    this.dialog.addEventListener('pointerdown', (e) => {
      dialogBackdropDown = e.target === this.dialog;
    });
    this.dialog.addEventListener('click', (e) => {
      if (dialogBackdropDown && e.target === this.dialog && this.dialog.open) {
        this.cb.onUiClick?.('back');
        this.dialog.close();
      }
      dialogBackdropDown = false;
    });
    root.addEventListener(
      'wheel',
      (e) => {
        if (!this.visible || e.defaultPrevented || Math.abs(e.deltaY) < 0.5) return;
        if (this.dialog.open) return;
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('.admin-scroll, .lb-list, .list, .kit-grid, .wchat-list, .chat-lines, .pcard-matches, .friends-list, .dialog-scroll, .profile-panel, .settings-form, #setup, select, textarea')) {
          return;
        }
        const scroller = this.pane.querySelector<HTMLElement>('.admin-scroll, .lb-list, .list, .kit-grid, .profile-panel, .settings-form, #setup');
        if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
          const px =
            e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * scroller.clientHeight : e.deltaY;
          scroller.scrollTop += px;
        }
      },
      { passive: true }
    );
    root.onclick = e => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('a[data-discord-link]')) {
        const rewardCard = target.closest<HTMLAnchorElement>('a[data-discord-reward-card]');
        this.cb.onUiClick?.('tap');
        if (rewardCard) {
          this.handleDiscordRewardClick(e);
        }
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
      if (input.name==='friendSearch') {
        this.scheduleFriendSearch(input.value);
        return;
      }
      if (input.dataset.shopBase || input.dataset.shopDisc) {
        this.handleAdminShopInput(input);
        return;
      }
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
  get roomAutoChalk() { return !this.room?.isRanked && this.room?.chalkEnabled === false; }
  get profile() { return {name:this.nick,champion:this.equipped,cue:this.equippedCue,rankPoints:this.profileMgr?.getProfile().rankPoints ?? 0}; }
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
  private renderInspectablePlayer(
    name: string,
    uidOrHandle?: string,
    verifiedAdmin?: boolean,
    extraCls = ''
  ): string {
    const inner = this.renderNameWithCrown(name, verifiedAdmin);
    const ref = (uidOrHandle || '').trim();
    if (!ref) return inner;
    const cls = extraCls ? `player-link ${extraCls}` : 'player-link';
    return `<button type="button" class="${cls}" data-do="inspect-player" data-id="${esc(ref)}" title="Xem hồ sơ ${esc(name)}">${inner}</button>`;
  }
  private isDockExpanded(): boolean {
    if (this.page === 'home') return true;
    return (this.page === 'room' || this.page === 'ranked-stage') ? this.roomChatOpen : !this.worldChatCollapsed;
  }
  private bindHomeRailIdleFade() {
    const clubEl = this.root.firstElementChild as HTMLElement | null;
    if (!clubEl) return;
    const scheduleIdle = () => {
      window.clearTimeout(this.homeRailIdleTimer);
      this.homeRailIdleTimer = window.setTimeout(() => {
        const activeEl = document.activeElement;
        if (
          activeEl &&
          (this.worldChatDock.contains(activeEl) || this.eventWidget.contains(activeEl))
        ) {
          scheduleIdle();
          return;
        }
        clubEl.classList.add('is-home-rail-idle');
      }, 2400);
    };
    const wake = () => {
      clubEl.classList.remove('is-home-rail-idle');
      scheduleIdle();
    };
    for (const el of [this.eventWidget, this.worldChatDock]) {
      el.addEventListener('pointerdown', wake, { passive: true });
      el.addEventListener('pointermove', wake, { passive: true });
      el.addEventListener('touchstart', wake, { passive: true });
      el.addEventListener('touchmove', wake, { passive: true });
      el.addEventListener('wheel', wake, { passive: true });
      el.addEventListener('focusin', wake);
      el.addEventListener('focusout', scheduleIdle);
      el.addEventListener('input', wake);
    }
    const listEl = this.worldChatDock.querySelector<HTMLElement>('[data-wchat-list]');
    listEl?.addEventListener('scroll', wake, { passive: true });
    clubEl.classList.add('is-home-rail-idle');
  }

  private mountEventWidget() {
    this.renderEventWidget();
    this.syncEventWidgetVisibility();
  }

  private renderEventWidget() {
    if (!this.eventWidget) return;
    const claimed = Boolean(this.profileMgr?.hasClaimedDiscordReward());
    const pending = !claimed && this.discordVerifyPending;
    const ctaHtml = claimed
      ? `<b class="is-claimed">${icon('check')} Đã nhận</b>`
      : pending
      ? `<b class="is-verifying">Đang xác nhận...</b>`
      : `<b>Tham gia ${icon('arrow-up-right')}</b>`;
    const ribbonHtml = claimed
      ? `<span class="event-corner-ribbon is-claimed" aria-hidden="true">ĐÃ NHẬN</span>`
      : `<span class="event-corner-ribbon" aria-hidden="true">+ 500 XU</span>`;

    this.eventWidget.innerHTML = `
      <a class="event-slide-link ${claimed ? 'is-claimed' : pending ? 'is-verifying' : ''}" href="${DISCORD_INVITE_URL}" target="_blank" rel="noopener noreferrer" data-discord-link data-discord-reward-card
         aria-label="Sự kiện cộng đồng Discord: Tham gia Discord nhận 500 Xu">
        <img src="./assets/events/event-club.jpg" width="1024" height="687"
             style="object-position:center 24%" alt="Braum, Spider-Man và Master Yi bên bàn bida Gitro" decoding="async">
        <span class="event-scrim" aria-hidden="true"></span>
        <span class="event-badge">${this.discordMarkSvg()}<span>SỰ KIỆN · DISCORD</span></span>
        ${ribbonHtml}
        <span class="event-caption">
          <span class="event-caption-row">
            <strong>Gia nhập Máy chủ Discord</strong>
            ${ctaHtml}
          </span>
          <small><span>Tìm kèo · Giao lưu · Giải đấu</span></small>
        </span>
      </a>
    `;
    if (!this.eventWidget.hidden) icons(this.eventWidget);
  }

  private handleDiscordRewardClick(e: MouseEvent) {
    if (!this.profileMgr?.isAuthenticated()) {
      this.showExitNotice('Vui lòng đăng nhập tài khoản để nhận +500 Xu Discord.');
      return;
    }
    if (this.profileMgr.hasClaimedDiscordReward()) {
      return;
    }
    if (this.discordVerifyPending) {
      e.preventDefault();
      return;
    }
    this.discordVerifyPending = true;
    this.renderEventWidget();
    if (this.discordVerifyTimer) {
      window.clearTimeout(this.discordVerifyTimer);
    }
    this.discordVerifyTimer = window.setTimeout(() => {
      this.discordVerifyTimer = 0;
      void this.profileMgr
        ?.claimDiscordReward()
        .then((res) => {
          this.discordVerifyPending = false;
          this.renderEventWidget();
          if (this.page === 'home') {
            const foot = this.pane.querySelector<HTMLElement>('[data-front-foot]');
            if (foot) {
              foot.outerHTML = this.frontFooter();
              icons();
            }
          }
          if (!res?.ok) {
            this.showExitNotice(res?.error || 'Không thể nhận thưởng Discord.');
          } else if (!res.alreadyClaimed && (res.coinsAdded ?? 0) > 0) {
            this.showExitNotice(`Đã xác nhận tham gia Discord · +${res.coinsAdded} Xu`);
          }
        })
        .catch(() => {
          this.discordVerifyPending = false;
          this.renderEventWidget();
        });
    }, 3800);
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
          const senderTag = m.senderUid
            ? this.renderInspectablePlayer(m.sender, m.senderUid, m.isAdmin)
            : this.renderNameWithCrown(m.sender, m.isAdmin);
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
      if (!this.cb.isLobbyStreamLive()) {
        void this.refreshRooms();
      }
      this.polling = window.setInterval(()=>{
        if (!this.cb.isLobbyStreamLive() && !document.hidden && navigator.onLine !== false) {
          void this.refreshRooms();
        }
      }, 15000);
    }
  }
  setPendingFriendCount(count: number) {
    this.pendingFriendCount = Math.max(0, Math.trunc(Number(count) || 0));
    this.syncFriendsFooterBadge();
  }
  private syncFriendsFooterBadge() {
    this.pane?.querySelectorAll<HTMLElement>('[data-friends-badge]').forEach((el) => {
      if (this.pendingFriendCount > 0) {
        el.textContent = this.pendingFriendCount > 9 ? '9+' : String(this.pendingFriendCount);
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    });
  }
  handleFriendEvent(ev: FriendEventPayload) {
    this.profileMgr?.invalidateSocialAndLeaderboardCaches(ev.fromUid);
    if (typeof ev.pendingCount === 'number') {
      this.setPendingFriendCount(ev.pendingCount);
    }
    if (ev.kind === 'request') {
      if (typeof ev.pendingCount !== 'number') {
        this.setPendingFriendCount(this.pendingFriendCount + 1);
      }
      if (this.visible && this.page !== 'auth') {
        this.showExitNotice(`${ev.fromName} đã gửi lời mời kết bạn`);
      }
    } else if (ev.kind === 'accepted') {
      if (this.visible && this.page !== 'auth') {
        this.showExitNotice(`${ev.fromName} đã chấp nhận kết bạn`);
      }
    }
    if (this.dialog.open && this.dialog.querySelector('form#friends-dialog')) {
      void this.refreshFriendsData(true);
    }
  }
  handleFriendInvite(inv: FriendDirectInvitePayload) {
    if (!this.visible || this.page === 'auth') return;
    window.clearTimeout(this.inviteToastTimer);
    const modeLabel = modes[inv.gameMode] || inv.gameMode;
    this.worldInviteToast.hidden = false;
    if (inv.kind === 'duo') {
      this.worldInviteToast.innerHTML = `
        <div class="winv-head">
          <span class="winv-label">${icon('users')}<span>Bạn bè mời đấu Rank 2v2</span></span>
          <button type="button" class="winv-close" data-do="dismiss-invite" aria-label="Đóng thông báo">${icon('x')}</button>
        </div>
        <p class="winv-body"><strong>${esc(inv.fromName)}</strong> mời bạn ghép đội <b>Rank 2v2</b></p>
        <div class="winv-foot">
          <span class="winv-meta">8 bi · Tổ đội #${esc(inv.code)}</span>
          <button type="button" class="gold winv-cta" data-do="accept-duo-invite" data-id="${esc(inv.code)}">Vào đội</button>
        </div>
        <span class="winv-timer" aria-hidden="true"><i></i></span>
      `;
    } else {
      this.worldInviteToast.innerHTML = `
        <div class="winv-head">
          <span class="winv-label">${icon('users')}<span>Lời mời trực tiếp từ bạn bè</span></span>
          <button type="button" class="winv-close" data-do="dismiss-invite" aria-label="Đóng thông báo">${icon('x')}</button>
        </div>
        <p class="winv-body"><strong>${esc(inv.fromName)}</strong> mời bạn vào bàn <b>${esc(inv.roomName)}</b></p>
        <div class="winv-foot">
          <span class="winv-meta">${esc(modeLabel)} · Bàn #${esc(inv.code)}${inv.inviteGrant ? ' · Vào thẳng' : ''}</span>
          <button type="button" class="gold winv-cta" data-do="accept-direct-invite" data-id="${esc(inv.code)}">Vào ngay</button>
        </div>
        <span class="winv-timer" aria-hidden="true"><i></i></span>
      `;
    }
    icons();
    this.inviteToastTimer = window.setTimeout(() => {
      this.dismissWorldInvite();
    }, 9000);
  }
  handleFriendInviteAck(res: { ok: boolean; targetUid?: string; error?: string }) {
    if (!this.visible) return;
    if (res.ok) {
      this.showExitNotice('Đã gửi lời mời trực tiếp tới bạn bè');
    } else if (res.error) {
      this.showExitNotice(res.error);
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
    if (authed && u.authProvider !== 'guest') {
      void this.refreshUnreadMailBadge();
    } else {
      this.unreadMailCount = 0;
      this.syncMailBadgeDom();
    }
    this.cb.onPresenceStateChange?.({
      enabled: authed,
      userId: authed && u.authProvider !== 'guest' ? u.id : '',
    });
    const nextCue = normalizeCueId(u.selectedCue);
    const nextCloth = normalizeClothId(u.selectedCloth);
    const champChanged = !this.room && u.selectedChampion !== this.equipped && champions.includes(u.selectedChampion);
    const cueChanged = !this.room && nextCue !== this.equippedCue;
    const clothChanged = !this.room && nextCloth !== this.equippedCloth;
    if (!this.room) {
      this.nick = u.displayName || 'Cơ thủ';
      if (champions.includes(u.selectedChampion)) {
        this.equipped = u.selectedChampion;
        if (this.page !== 'wardrobe') this.selected = u.selectedChampion;
      }
      this.equippedCue = nextCue;
      if (this.page !== 'wardrobe') this.selectedCue = nextCue;
      this.equippedCloth = nextCloth;
      if (this.page !== 'wardrobe') this.selectedCloth = nextCloth;
      this.config.p1Name = this.nick;
      this.config.p1Champion = this.equipped;
      this.config.p1Cue = this.equippedCue;
      this.config.clothId = this.equippedCloth;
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
      this.renderEventWidget();
      if (champChanged || cueChanged || clothChanged) this.refreshModels();
    } else if (this.page === 'admin' && !this.isStrictAdmin()) {
      this.go('home');
    } else if (this.page === 'profile' || this.page === 'ranked' || this.page === 'ranked-stage' || this.page === 'wardrobe') {
      const activeInput = document.activeElement;
      const editingField =
        (activeInput instanceof HTMLInputElement && activeInput.name === 'nick') ||
        (activeInput instanceof HTMLInputElement && activeInput.name === 'bio');
      const hasOpenError = Boolean(this.pane.querySelector('[data-form-error]:not([hidden])'));
      if (!editingField && !hasOpenError) {
        this.pane.innerHTML = this.screen();
        icons();
        if (this.page === 'wardrobe' && this.wardrobeTab === 'champion') {
          this.pane.querySelectorAll<HTMLImageElement>('img[data-face]').forEach((img) => {
            void this.preview.portrait(img.dataset.face as ChampionId, img).catch(() => {
              img.hidden = true;
            });
          });
        }
      }
      if (
        champChanged ||
        (cueChanged && this.page === 'wardrobe' && this.wardrobeTab === 'cue') ||
        (clothChanged && this.page === 'wardrobe' && this.wardrobeTab === 'cloth')
      ) this.refreshModels();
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
    const badgeAttr = this.pendingFriendCount > 0 ? '' : 'hidden';
    const badgeText = this.pendingFriendCount > 9 ? '9+' : String(this.pendingFriendCount || 0);
    const mailBadgeAttr = this.unreadMailCount > 0 ? '' : 'hidden';
    const mailBadgeText = this.unreadMailCount > 9 ? '9+' : String(this.unreadMailCount || 0);
    const authed = Boolean(this.profileMgr?.isAuthenticated());
    const friendsBtn = authed
      ? `<button type="button" class="front-icon-btn" data-do="friends" aria-label="Bạn bè" title="Bạn bè">${icon('users')}<b class="wchat-badge is-friend-badge" data-friends-badge ${badgeAttr}>${badgeText}</b></button>`
      : '';
    const mailBtn = authed
      ? `<button type="button" class="front-icon-btn" data-do="mailbox" aria-label="Hộp thư" title="Hộp thư">${icon('mail')}<b class="wchat-badge is-friend-badge" data-mail-badge ${mailBadgeAttr}>${mailBadgeText}</b></button>`
      : '';
    const giftBtn = authed
      ? `<button type="button" class="front-icon-btn" data-do="giftcode" aria-label="Giftcode" title="Nhập Giftcode">${icon('ticket')}</button>`
      : '';
    const adminBtn = this.isStrictAdmin()
      ? `<button type="button" class="admin-entry-btn" data-do="admin" aria-label="Quản trị">${icon('shield')}<span>Quản trị</span></button>`
      : '';
    return `<div class="front-foot" data-front-foot>${this.accountPill()}${friendsBtn}${mailBtn}${giftBtn}${adminBtn}</div>`;
  }

  private syncMailBadgeDom() {
    const text = this.unreadMailCount > 9 ? '9+' : String(this.unreadMailCount || 0);
    this.root.querySelectorAll<HTMLElement>('[data-mail-badge]').forEach((b) => {
      b.textContent = text;
      b.hidden = this.unreadMailCount <= 0;
    });
  }

  private async refreshUnreadMailBadge() {
    if (!this.profileMgr?.isAuthenticated()) return;
    const res = await this.profileMgr.fetchMailbox();
    if (res.ok) {
      this.unreadMailCount = res.unreadCount ?? 0;
      this.mailItems = res.items ?? [];
      this.syncMailBadgeDom();
    }
  }

  private formatRewardSummary(coins: number, rType: string, rItem: string): string {
    const parts: string[] = [];
    if (coins > 0) parts.push(`+${coins.toLocaleString('vi-VN')} Xu`);
    if (rType === 'champion' && rItem) parts.push(`Nhân vật ${CHAMPIONS[rItem as ChampionId]?.name || rItem}`);
    else if (rType === 'cue' && rItem) parts.push(`Cơ ${CUES[rItem as CueId]?.name || rItem}`);
    else if (rType === 'cloth' && rItem) parts.push(`Nỉ ${CLOTHS[rItem as ClothId]?.name || rItem}`);
    return parts.join(' · ');
  }

  private openMailboxDialog() {
    if (!this.profileMgr?.isAuthenticated()) {
      this.showExitNotice('Vui lòng đăng nhập để xem hộp thư.');
      return;
    }
    this.open('mailbox-dialog', 'Hộp thư', `<div class="mail-shell" data-mail-shell><p class="pcard-loading">Đang tải hộp thư…</p></div>`, '');
    void this.refreshMailbox();
  }

  private async refreshMailbox() {
    if (!this.profileMgr) return;
    this.mailLoading = true;
    this.mailError = '';
    this.renderMailboxDom();
    const res = await this.profileMgr.fetchMailbox();
    this.mailLoading = false;
    if (!res.ok) {
      this.mailError = res.error || 'Không tải được hộp thư.';
    } else {
      this.mailItems = res.items ?? [];
      this.unreadMailCount = res.unreadCount ?? 0;
      this.syncMailBadgeDom();
    }
    this.renderMailboxDom();
  }

  private renderMailboxDom() {
    const host = this.dialog.querySelector<HTMLElement>('[data-mail-shell]');
    if (!host) return;
    if (this.mailLoading && this.mailItems.length === 0) {
      host.innerHTML = `<p class="pcard-loading">Đang tải hộp thư…</p>`;
      return;
    }
    if (this.mailError) {
      host.innerHTML = `<p class="pcard-empty">${esc(this.mailError)}</p>`;
      return;
    }
    const hasClaimable = this.mailItems.some((m) => m.hasReward && m.claimedAt === 0);
    const hasReadClearable = this.mailItems.some((m) => m.readAt > 0 && (!m.hasReward || m.claimedAt > 0));
    const toolbar = `<div class="mail-toolbar">
      <button type="button" class="ghost-btn is-compact" data-do="mail-claim-all" ${hasClaimable ? '' : 'disabled'}>${icon('check')} Nhận tất cả</button>
      <button type="button" class="ghost-btn is-compact" data-do="mail-clear-read" ${hasReadClearable ? '' : 'disabled'}>${icon('trash-2')} Xóa đã đọc</button>
    </div>`;
    if (this.mailItems.length === 0) {
      host.innerHTML = `${toolbar}<p class="pcard-empty">Hộp thư hiện đang trống.</p>`;
      icons(host);
      return;
    }
    const rows = this.mailItems
      .map((m) => {
        const isUnread = m.readAt === 0 || (m.hasReward && m.claimedAt === 0);
        const rewardText = m.hasReward ? this.formatRewardSummary(m.rewardCoins, m.rewardType, m.rewardItemId) : '';
        const actionHtml = m.hasReward
          ? m.claimedAt > 0
            ? `<span class="mail-claimed-tag">${icon('check')} Đã nhận</span><button type="button" class="mail-del-btn" data-do="mail-delete" data-id="${esc(m.id)}" title="Xóa thư">${icon('trash-2')}</button>`
            : `<button type="button" class="gold mail-claim-btn" data-do="mail-claim" data-id="${esc(m.id)}">Nhận quà</button>`
          : `<button type="button" class="mail-del-btn" data-do="mail-delete" data-id="${esc(m.id)}" title="Xóa thư">${icon('trash-2')}</button>`;
        return `<article class="mail-row ${isUnread ? 'is-unread' : ''}" data-mail-row="${esc(m.id)}">
          <div class="mail-row-head">
            <strong>${esc(m.title)}</strong>
            <small>${esc(this.formatRelativeTime(m.createdAt))}</small>
          </div>
          <p class="mail-row-body">${esc(m.body)}</p>
          <div class="mail-row-foot">
            <span class="mail-sender">${esc(m.senderName)}${rewardText ? ` · <b>${esc(rewardText)}</b>` : ''}</span>
            <div class="mail-row-actions">${actionHtml}</div>
          </div>
        </article>`;
      })
      .join('');
    host.innerHTML = `${toolbar}<div class="mail-list">${rows}</div>`;
    icons(host);
  }

  private openGiftcodeDialog() {
    if (!this.profileMgr?.isAuthenticated()) {
      this.showExitNotice('Vui lòng đăng nhập để nhập Giftcode.');
      return;
    }
    this.open(
      'giftcode-dialog',
      'Nhập Giftcode',
      `<div class="giftcode-shell">
        <p class="giftcode-desc">Nhập mã quà tặng từ sự kiện hoặc cộng đồng Discord để nhận Xu và vật phẩm.</p>
        <input name="giftcode" class="giftcode-input" placeholder="VD: GITRO2026" maxlength="24" autocomplete="off" spellcheck="false" />
        <p class="giftcode-ok" data-giftcode-ok hidden></p>
      </div>`,
      'Đổi mã'
    );
    const inp = this.dialog.querySelector<HTMLInputElement>('input[name="giftcode"]');
    if (inp) window.setTimeout(() => inp.focus(), 40);
  }

  private async refreshAdminGiftcodes() {
    if (!this.profileMgr || !this.isStrictAdmin()) return;
    this.adminGiftcodesLoading = true;
    this.renderAdminMailAndCodes();
    const res = await this.profileMgr.adminFetchGiftcodes();
    this.adminGiftcodesLoading = false;
    if (res.ok) this.adminGiftcodes = res.items ?? [];
    this.renderAdminMailAndCodes();
  }

  private renderAdminMailAndCodes() {
    const host = this.pane.querySelector<HTMLElement>('[data-admin-mail-host]');
    if (!host) return;
    const codeRows = this.adminGiftcodesLoading
      ? '<p class="pcard-loading">Đang tải Giftcode…</p>'
      : this.adminGiftcodes.length === 0
      ? '<p class="pcard-empty">Chưa có mã Giftcode nào.</p>'
      : this.adminGiftcodes
          .map((g) => {
            const reward = this.formatRewardSummary(g.coins, g.rewardType, g.rewardItemId) || '—';
            const uses = g.maxUses > 0 ? `${g.usedCount}/${g.maxUses}` : `${g.usedCount}/∞`;
            return `<div class="admin-gc-row">
              <div class="admin-gc-meta">
                <strong>${esc(g.code)}</strong>
                <span>${esc(reward)} · Lượt: ${uses}${g.note ? ` · ${esc(g.note)}` : ''}</span>
              </div>
              <div class="admin-gc-actions">
                <button type="button" class="ghost-btn is-compact" data-do="admin-gc-toggle" data-id="${esc(g.code)}" data-active="${g.isActive ? '1' : '0'}">${g.isActive ? 'Tạm tắt' : 'Bật lại'}</button>
                <button type="button" class="ghost-btn is-compact is-danger" data-do="admin-gc-delete" data-id="${esc(g.code)}">${icon('trash-2')}</button>
              </div>
            </div>`;
          })
          .join('');
    host.innerHTML = `
      <div class="admin-mail-grid">
        <section class="admin-mail-block">
          <h3>Gửi thư & Tặng quà</h3>
          <div class="admin-mail-form" data-admin-mail-form>
            <label>Người nhận<input name="mailTarget" placeholder="* (toàn bộ) hoặc @username" value="*"></label>
            <label>Tiêu đề<input name="mailTitle" placeholder="Quà bảo trì / Sự kiện…" maxlength="80"></label>
            <label>Nội dung<input name="mailBody" placeholder="Nội dung thông báo…" maxlength="300"></label>
            <label>Xu thưởng<input name="mailCoins" type="number" min="0" max="5000000" value="0"></label>
            <button type="button" class="gold" data-do="admin-send-mail">Gửi thư</button>
          </div>
        </section>
        <section class="admin-mail-block">
          <h3>Tạo Giftcode mới</h3>
          <div class="admin-mail-form" data-admin-gc-form>
            <label>Mã Code<input name="gcCode" placeholder="VD: GITRO500" maxlength="24"></label>
            <label>Xu thưởng<input name="gcCoins" type="number" min="0" max="5000000" value="500"></label>
            <label>Lượt tối đa (0 = vô hạn)<input name="gcMaxUses" type="number" min="0" value="100"></label>
            <label>Hạn dùng (ngày, 0 = vĩnh viễn)<input name="gcDays" type="number" min="0" max="365" value="30"></label>
            <label>Ghi chú<input name="gcNote" placeholder="Sự kiện Discord…" maxlength="100"></label>
            <button type="button" class="gold" data-do="admin-create-gc">Tạo Giftcode</button>
          </div>
        </section>
      </div>
      <section class="admin-mail-block" style="margin-top:12px">
        <h3>Danh sách Giftcode (${this.adminGiftcodes.length})</h3>
        <div class="admin-gc-list">${codeRows}</div>
      </section>
    `;
    icons(host);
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
      if (!this.adminShopDirty || !this.adminShopDraft) {
        this.adminShopDraft = normalizeShopCatalog(res.data.shopCatalog ?? this.profileMgr.getShopCatalog());
        this.adminShopDirty = false;
      }
    }
    if (this.page === 'admin') {
      this.renderAdminPanel();
    }
  }
  private ensureAdminShopDraft(): ShopCatalogConfig {
    if (!this.adminShopDraft) {
      const src = this.adminOverview?.shopCatalog ?? this.profileMgr?.getShopCatalog() ?? buildDefaultShopCatalog();
      this.adminShopDraft = normalizeShopCatalog(src);
    }
    return this.adminShopDraft;
  }
  private handleAdminShopInput(input: HTMLInputElement) {
    const key = input.dataset.shopBase || input.dataset.shopDisc || '';
    const [kind, itemId] = key.split(':');
    if (!kind || !itemId) return;
    const draft = this.ensureAdminShopDraft();
    const bucket =
      kind === 'cue'
        ? (draft.cues as Record<string, { basePrice: number; discountPct: number; finalPrice: number }>)
        : kind === 'cloth'
        ? (draft.cloths as Record<string, { basePrice: number; discountPct: number; finalPrice: number }>)
        : (draft.champions as Record<string, { basePrice: number; discountPct: number; finalPrice: number }>);
    const entry = bucket[itemId];
    if (!entry) return;
    const rawNum = Number(input.value.replace(/[^\d]/g, ''));
    if (input.dataset.shopBase) {
      entry.basePrice = Number.isFinite(rawNum) ? Math.max(0, Math.min(500_000, Math.round(rawNum))) : 0;
    } else {
      entry.discountPct = Number.isFinite(rawNum) ? Math.max(0, Math.min(100, Math.round(rawNum))) : 0;
    }
    entry.finalPrice = computeFinalShopPrice(entry.basePrice, entry.discountPct);
    this.adminShopDirty = true;

    const finalEl = this.pane.querySelector<HTMLElement>(`[data-shop-final="${kind}:${itemId}"]`);
    if (finalEl) {
      finalEl.innerHTML = this.formatAdminFinalPriceHTML(entry.basePrice, entry.discountPct, entry.finalPrice);
    }
    const saveBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="admin-shop-save"]');
    if (saveBtn) {
      saveBtn.textContent = 'Lưu thay đổi giá';
    }
  }
  private formatAdminFinalPriceHTML(base: number, disc: number, finalP: number): string {
    if (base <= 0 || finalP <= 0) {
      return base > 0 ? `<del>${base}</del> <b>0 Xu</b>` : `<b>0 Xu</b>`;
    }
    return disc > 0 && finalP < base ? `<del>${base}</del> <b>${finalP} Xu</b>` : `<b>${finalP} Xu</b>`;
  }
  get activePage(): Page {
    return this.page;
  }
  get needsLiveSceneBackdrop(): boolean {
    if (this.page === 'wardrobe' && this.wardrobeTab === 'cloth') return true;
    return !['admin', 'online', 'leaderboard', 'auth', 'wardrobe', 'ranked', 'settings', 'profile', 'setup'].includes(this.page);
  }
  private renderAdminPanel() {
    if (this.page !== 'admin') return;
    const s = this.adminOverview?.summary;
    const netCount = s?.bannedNetworksCount ?? (this.adminOverview?.bannedNetworks?.length ?? 0);
    this.pane.querySelectorAll<HTMLButtonElement>('[data-do="admin-tab"]').forEach((btn) => {
      const tabId = btn.dataset.id;
      btn.setAttribute('aria-selected', String(tabId === this.adminTab));
      if (tabId === 'users') btn.textContent = s ? `Người chơi (${s.totalUsers})` : 'Người chơi';
      if (tabId === 'shop') btn.textContent = 'Giá cửa hàng';
      if (tabId === 'rooms') {
        const roomTotal = (s?.activeRooms ?? 0) + netCount;
        btn.textContent = s ? `Bàn đang mở (${roomTotal})` : 'Bàn đang mở';
      }
      if (tabId === 'mail') btn.textContent = 'Thư & Code';
    });

    const usersSec = this.pane.querySelector<HTMLElement>('[data-admin-sec="users"]');
    const shopSec = this.pane.querySelector<HTMLElement>('[data-admin-sec="shop"]');
    const roomsSec = this.pane.querySelector<HTMLElement>('[data-admin-sec="rooms"]');
    const mailSec = this.pane.querySelector<HTMLElement>('[data-admin-sec="mail"]');
    if (usersSec) usersSec.hidden = this.adminTab !== 'users';
    if (shopSec) shopSec.hidden = this.adminTab !== 'shop';
    if (roomsSec) roomsSec.hidden = this.adminTab !== 'rooms';
    if (mailSec) mailSec.hidden = this.adminTab !== 'mail';

    this.pane.querySelectorAll<HTMLButtonElement>('[data-do="admin-filter"]').forEach((btn) => {
      const fid = btn.dataset.id;
      btn.setAttribute('aria-pressed', String(fid === this.adminFilter));
      if (s) {
        if (fid === 'all') btn.textContent = `Tất cả (${s.totalUsers})`;
        if (fid === 'online') btn.textContent = `Online (${s.onlineUsers})`;
        if (fid === 'inMatch') btn.textContent = `Đang đấu (${s.inMatchUsers})`;
        if (fid === 'banned') btn.textContent = `Bị khóa (${s.bannedUsers})`;
      }
    });
    const refreshBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="admin-refresh"]');
    if (refreshBtn) refreshBtn.disabled = this.adminLoading;
    const discordBtn = this.pane.querySelector<HTMLButtonElement>('[data-admin-discord-btn]');
    if (discordBtn) {
      const dw = this.adminOverview?.discordWebhook;
      const isOn = Boolean(dw?.configured && dw?.enabled);
      discordBtn.setAttribute('aria-pressed', String(Boolean(dw?.enabled)));
      discordBtn.classList.toggle('is-on', isOn);
      discordBtn.classList.toggle('is-off', Boolean(dw && !dw.enabled));
      discordBtn.title = !dw
        ? 'Đang kiểm tra trạng thái Discord Webhook'
        : !dw.configured
        ? 'Chưa cấu hình DISCORD_WEBHOOK_URL trên máy chủ'
        : dw.enabled
        ? `Đang bật đẩy lời mời phòng về Discord (${dw.hint}) — bấm để tạm tắt`
        : `Đang tạm tắt đẩy lời mời phòng về Discord (${dw.hint}) — bấm để bật lại`;
      const lbl = discordBtn.querySelector<HTMLElement>('[data-admin-discord-lbl]');
      if (lbl) {
        lbl.textContent = !dw
          ? 'Discord: …'
          : !dw.configured
          ? 'Discord: Chưa gắn'
          : dw.enabled
          ? 'Discord: Bật'
          : 'Discord: Tắt';
      }
    }
    if (this.adminTab === 'users') this.renderAdminRows();
    if (this.adminTab === 'shop') this.renderAdminShop();
    if (this.adminTab === 'rooms') {
      this.renderAdminRooms();
      this.renderAdminBlockedNets();
    }
    icons(this.pane);
  }
  private renderAdminShop() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-shop]');
    if (!host) return;
    const draft = this.ensureAdminShopDraft();

    const renderEditableRow = (
      kind: 'champ' | 'cue' | 'cloth',
      id: string,
      label: string,
      item: { basePrice: number; discountPct: number; finalPrice: number }
    ) => `<div class="admin-shop-row">
        <div class="admin-shop-name"><strong>${esc(label)}</strong></div>
        <label class="admin-shop-input-wrap" aria-label="Giá gốc ${esc(label)}">
          <input type="text" inputmode="numeric" data-shop-base="${kind}:${id}" value="${item.basePrice}" maxlength="6">
        </label>
        <label class="admin-shop-input-wrap is-pct" aria-label="Phần trăm giảm giá ${esc(label)}">
          <input type="text" inputmode="numeric" data-shop-disc="${kind}:${id}" value="${item.discountPct}" maxlength="3">
        </label>
        <span class="admin-shop-final" data-shop-final="${kind}:${id}">${this.formatAdminFinalPriceHTML(item.basePrice, item.discountPct, item.finalPrice)}</span>
      </div>`;

    const paidChamps = champions.filter((id) => !FREE_CHAMPIONS.includes(id));
    const paidCues = CUE_IDS.filter((id) => !FREE_CUES.includes(id) && !getCueRankRequirement(id));
    const paidCloths = CLOTH_IDS.filter((id) => !FREE_CLOTHS.includes(id));

    const champRows = paidChamps
      .map((id) => renderEditableRow('champ', id, CHAMPIONS[id].name, draft.champions[id]))
      .join('');
    const cueRows = paidCues
      .map((id) => renderEditableRow('cue', id, CUES[id].name, draft.cues[id]))
      .join('');
    const clothRows = paidCloths
      .map((id) => renderEditableRow('cloth', id, CLOTHS[id].name, draft.cloths[id]))
      .join('');

    host.innerHTML = `<div class="admin-shop-bar">
      <div class="admin-shop-presets">
        <span>Giảm nhanh:</span>
        <button type="button" class="admin-act-btn" data-do="admin-shop-preset" data-id="0">0%</button>
        <button type="button" class="admin-act-btn" data-do="admin-shop-preset" data-id="20">-20%</button>
        <button type="button" class="admin-act-btn" data-do="admin-shop-preset" data-id="50">-50%</button>
        <button type="button" class="admin-act-btn" data-do="admin-shop-preset" data-id="80">-80%</button>
        <button type="button" class="admin-act-btn is-warn" data-do="admin-shop-reset">Về giá gốc</button>
      </div>
      <button type="button" class="gold admin-shop-save-btn" data-do="admin-shop-save" ${this.busy ? 'disabled' : ''}>${
        this.adminShopDirty ? 'Lưu thay đổi giá' : 'Lưu bảng giá'
      }</button>
    </div>
    <div class="admin-shop-grid">
      <div class="admin-shop-card">
        <div class="admin-shop-card-head">
          <span>Nhân vật (${paidChamps.length})</span>
          <span>Giá gốc</span>
          <span>Giảm %</span>
          <span>Thực thu</span>
        </div>
        ${champRows}
      </div>
      <div class="admin-shop-card">
        <div class="admin-shop-card-head">
          <span>Cơ bán bằng Xu (${paidCues.length})</span>
          <span>Giá gốc</span>
          <span>Giảm %</span>
          <span>Thực thu</span>
        </div>
        ${cueRows}
      </div>
      <div class="admin-shop-card">
        <div class="admin-shop-card-head">
          <span>Nỉ bàn bán bằng Xu (${paidCloths.length})</span>
          <span>Giá gốc</span>
          <span>Giảm %</span>
          <span>Thực thu</span>
        </div>
        ${clothRows}
      </div>
    </div>`;
  }
  private renderAdminRows() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-list]');
    if (!host) return;
    if (this.adminLoading && !this.adminOverview) {
      host.innerHTML = '<p class="admin-empty">Đang tải danh sách người chơi…</p>';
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
        u.email.toLowerCase().includes(q)
      );
    });
    if (filtered.length === 0) {
      host.innerHTML = '<p class="admin-empty">Không có người chơi nào khớp tìm kiếm.</p>';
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
        const statusTitle = u.isBanned
          ? 'Đã khóa'
          : u.inMatch
          ? 'Đang trong trận'
          : u.online
          ? 'Đang online'
          : `Hoạt động: ${this.formatRelativeTime(u.lastSeenAt || u.updatedAt)}`;
        const handleText = u.username ? `@${u.username}` : u.email || u.authProvider;
        const banLine =
          u.isBanned && u.banReason
            ? `<small class="admin-ban-note">Khóa: ${esc(u.banReason)}</small>`
            : '';
        const actionsHtml = u.isAdmin
          ? `<button type="button" class="admin-act-btn" data-do="admin-edit" data-id="${esc(u.id)}">Sửa</button>`
          : `<button type="button" class="admin-act-btn" data-do="admin-edit" data-id="${esc(u.id)}">Sửa</button>
             <button type="button" class="admin-act-btn ${u.isBanned ? 'is-unban' : 'is-warn'}" data-do="admin-toggle-ban" data-id="${esc(u.id)}">${u.isBanned ? 'Mở khóa' : 'Khóa'}</button>
             <button type="button" class="admin-act-btn is-danger" data-do="admin-delete" data-id="${esc(u.id)}" title="Xóa tài khoản">Xóa</button>`;
        return `<article class="admin-row ${statusCls}">
          <div class="admin-user-main">
            <div class="admin-user-top">
              <span class="admin-status-dot ${statusCls}" title="${esc(statusTitle)}"></span>
              <strong class="admin-user-name">${this.renderNameWithCrown(u.displayName, u.isAdmin)}</strong>
              <span class="admin-user-handle">${esc(handleText)}</span>
            </div>
            ${banLine}
          </div>
          <div class="admin-user-stats">
            <span class="admin-stat-chip is-coins"><b>${(u.coins ?? 0).toLocaleString('vi-VN')}</b> Xu</span>
            <span class="admin-stat-chip"><b>${u.rankPoints}</b> RP</span>
            <span class="admin-stat-muted">${u.wins}/${u.matchesPlayed} thắng</span>
          </div>
          <div class="admin-user-actions">${actionsHtml}</div>
        </article>`;
      })
      .join('');
    icons(host);
  }
  private renderAdminRooms() {
    if (this.page !== 'admin') return;
    const host = this.pane.querySelector<HTMLElement>('[data-admin-rooms]');
    if (!host) return;
    const rooms = this.adminOverview?.rooms ?? [];
    host.hidden = false;
    const listHtml =
      rooms.length === 0
        ? '<p class="admin-empty">Hiện không có bàn công khai nào đang mở.</p>'
        : `<div class="admin-rooms-list">${rooms
            .map(
              (r) => `<div class="admin-room-row">
                <div class="admin-room-info">
                  <strong>#${esc(r.code)} · ${esc(r.name)}</strong>
                  <small>${esc(r.hostName)} · ${modes[r.gameMode]} · ${r.players}/${r.maxPlayers}${r.spectators ? ` · ${r.spectators} xem` : ''} · ${r.status === 'playing' ? 'Đang đấu' : 'Đang chờ'}</small>
                </div>
                <button type="button" class="admin-act-btn is-danger" data-do="admin-close-room" data-id="${esc(r.code)}">Đóng bàn</button>
              </div>`
            )
            .join('')}</div>`;
    host.innerHTML = `<div class="admin-rooms-head">
      <span>Bàn công khai (${rooms.length})</span>
      <button type="button" class="admin-act-btn" data-do="admin-sweep-rooms">Dọn bàn treo</button>
    </div>${listHtml}`;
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
      <span>Mạng IP đang chặn (${nets.length})</span>
    </div>
    <div class="admin-rooms-list">${nets
      .map(
        (n) => `<div class="admin-room-row">
          <div class="admin-room-info">
            <strong>${esc(n.netTag)} (${esc(n.kind === 'subnet' ? 'Dải /24' : 'IP')})</strong>
            <small>${esc(n.reason || 'Chặn truy cập')}</small>
          </div>
          <button type="button" class="admin-act-btn is-unban" data-do="admin-unban-ip" data-id="${esc(n.netTag)}">Gỡ chặn</button>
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
         <label>Lý do khóa<input name="banReason" value="${esc(user.banReason || '')}" placeholder="Tùy chọn" maxlength="120"></label>`;
    this.open(
      'admin-edit',
      `Sửa @${user.username || user.displayName}`,
      `<input type="hidden" name="userId" value="${esc(user.id)}">
       <label>Tên hiển thị<input name="displayName" value="${esc(user.displayName)}" maxlength="22"></label>
       <label>Số Xu<input name="coins" type="number" min="0" max="9999999" value="${user.coins}"></label>
       <label>Điểm Rank (RP)<input name="rankPoints" type="number" min="0" max="50000" value="${user.rankPoints}"></label>
       <label>Mật khẩu mới<input name="newPassword" type="password" placeholder="Để trống nếu giữ nguyên" maxlength="64" autocomplete="new-password"></label>
       <details class="admin-edit-more">
         <summary>Chỉ số nâng cao & khóa</summary>
         <label>Nhân vật<select name="selectedChampion">${champOptions}</select></label>
         <label>Thắng Rank<input name="rankWins" type="number" min="0" max="999999" value="${user.rankWins}"></label>
         <label>Thua Rank<input name="rankLosses" type="number" min="0" max="999999" value="${user.rankLosses}"></label>
         <label>Reset Rank về 0<input type="checkbox" name="resetRank"></label>
         <label>Tổng số ván<input name="matchesPlayed" type="number" min="0" max="999999" value="${user.matchesPlayed}"></label>
         <label>Tổng trận thắng<input name="wins" type="number" min="0" max="999999" value="${user.wins}"></label>
         <label>Cơ cao nhất<input name="highRun" type="number" min="0" max="999" value="${user.highRun}"></label>
         ${banControls}
       </details>`,
      'Lưu'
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
    const backdropCloth: ClothId =
      page === 'ranked' || page === 'ranked-stage' || this.room?.isRanked
        ? DEFAULT_CLOTH_ID
        : page === 'room' && this.room
        ? normalizeClothId(this.room.clothId)
        : page === 'wardrobe' && this.wardrobeTab === 'cloth'
        ? this.selectedCloth
        : this.equippedCloth;
    this.cb.onPreviewCloth?.(backdropCloth);
    this.preview.idleSmoking = page === 'room' || page === 'ranked-stage';
    const version = ++this.modelVersion;
    const show =
      ['home','wardrobe','profile','offline','online-mode','settings','setup','room','ranked-stage'].includes(page) &&
      !(page === 'wardrobe' && this.wardrobeTab === 'cloth');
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
    const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="equip"], [data-do="equip-cue"]');
    if (btn) btn.disabled=true;
    const mine=this.showLobbyCue?this.equippedCue:undefined;
    const cues = page==='room' ? this.seats.map((seat,i)=>i===this.seat?mine:seat.showCue===false?undefined:normalizeCueId(seat.cue))
      : page==='ranked-stage' && this.rankQueueMode==='2v2' && this.rankParty?.members.length
        ? this.rankParty.members.map(m=>m.uid===this.profileMgr?.getProfile().id?mine:m.showCue===false?undefined:normalizeCueId(m.cue))
        : [page==='wardrobe'?this.selectedCue:mine];
    this.preview.show(ids, slots, undefined, cues).then(()=>{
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
        <button data-do="wardrobe">Tủ đồ</button><button data-do="leaderboard">Bảng xếp hạng</button><button data-do="settings">Cài đặt</button></nav>
        ${this.frontFooter()}
        </section>`;
      case 'profile': {
        const u = this.profileMgr?.getProfile();
        const matches = u?.matchesPlayed ?? 0;
        const wins = u?.wins ?? 0;
        const highRun = u?.highRun ?? 0;
        const rp = u?.rankPoints ?? 0;
        const peakRp = Math.max(rp, u?.peakRankPoints ?? rp);
        const peakTier = getRankTier(peakRp);
        const coins = u?.coins ?? 100;
        const bio = u?.bio ?? '';
        const handle = u?.username ? `@${u.username}` : '';
        const prog = getTierProgress(rp);
        const winRate = matches > 0 ? `${Math.round((wins / matches) * 100)}%` : '—';
        const isGoogle = u?.authProvider === 'google';
        const synced = this.profileMgr?.isServerBacked() ?? false;
        const ownedChampCount = u?.unlockedChampions?.length ?? FREE_CHAMPIONS.length;
        const ownedCueCount = CUE_IDS.filter((cid) => this.profileMgr?.hasUnlockedCue(cid) ?? FREE_CUES.includes(cid)).length;
        const poolStats = u?.modeStats?.pool ?? { matches: 0, wins: 0, highRun: 0 };
        const caromStats = u?.modeStats?.carom ?? { matches: 0, wins: 0, highRun: 0 };
        const poolRate = poolStats.matches > 0 ? `${Math.round((poolStats.wins / poolStats.matches) * 100)}%` : '—';
        const caromRate = caromStats.matches > 0 ? `${Math.round((caromStats.wins / caromStats.matches) * 100)}%` : '—';
        const recent = u?.recentMatches ?? [];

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
          const adminLabel = strictAdmin ? ' · Quản trị viên' : '';
          const handleCopy = handle
            ? `<button type="button" class="pcard-handle-btn" data-do="copy-my-handle" data-id="${esc(handle)}" title="Sao chép ${esc(handle)}">${strictAdmin ? `<span class="admin-crown">${icon('crown')}</span>` : ''}${esc(handle)} ${icon('copy')}</button>`
            : `<strong>@${esc(u.displayName)}</strong>`;
          authBlock = `<div class="profile-auth">
            <div class="auth-row">${icon('user')}<div>${handleCopy}<small>${synced ? 'Đã đồng bộ máy chủ' : 'Tài khoản Gitro'}${adminLabel}</small></div></div>
            <div class="profile-auth-actions">
              ${strictAdmin ? `<button type="button" class="ghost-btn is-gold" data-do="admin">${icon('shield')} Quản trị</button>` : ''}
              <button type="button" class="ghost-btn" data-do="friends">${icon('users')} Bạn bè</button>
              <button type="button" class="ghost-btn" data-do="logout">${icon('log-out')} Đăng xuất</button>
            </div>
          </div>`;
        } else {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
          </div>`;
        }

        const recentHtml = recent.length > 0
          ? `<div class="pcard-matches-wrap">
              <span class="pcard-sec-label">Lịch sử gần nhất (${recent.length})</span>
              <div class="pcard-matches">
                ${recent.slice(0, 5).map((m) => {
                  const mLabel = modes[m.mode] || m.mode;
                  const deltaHtml = m.isRanked && typeof m.rpDelta === 'number'
                    ? `<em class="${m.rpDelta >= 0 ? 'is-pos' : 'is-neg'}">${m.rpDelta >= 0 ? `+${m.rpDelta}` : m.rpDelta} RP</em>`
                    : `<em class="is-muted">${m.isRanked ? 'Rank' : 'Thường'}</em>`;
                  const oppHtml = m.oppUid
                    ? this.renderInspectablePlayer(m.oppName || 'Đối thủ', m.oppUid)
                    : esc(m.oppName || 'Đối thủ');
                  return `<div class="pcard-match-row ${m.won ? 'is-win' : 'is-loss'}">
                    <b class="pcard-match-res">${m.won ? 'Thắng' : 'Thua'}</b>
                    <span class="pcard-match-opp">vs ${oppHtml}</span>
                    <span class="pcard-match-mode">${esc(mLabel)}</span>
                    ${deltaHtml}
                  </div>`;
                }).join('')}
              </div>
            </div>`
          : '';

        return `${this.head('Hồ sơ')}<form id="profile" class="controls profile-panel" novalidate>
          <div class="profile-rank-card">
            ${renderRankBadgeSVG(prog.tier, { size: 56 })}
            <div class="profile-rank-info">
              <div class="profile-rank-top">
                <strong>Hạng ${prog.tier.name} · ${rp} RP</strong>
                <span class="wallet-chip">${icon('coins')} <b>${coins} Xu</b></span>
              </div>
              <div class="rank-progress-track" aria-label="Tiến độ bậc Rank">
                <div class="rank-progress-fill" style="width:${prog.pct}%;background:${prog.tier.color};"></div>
              </div>
              <small>${prog.next ? `Còn ${prog.remaining} RP lên ${prog.next.name}` : 'Bậc cao nhất'} · Đỉnh mùa: ${esc(peakTier.name)} (${peakRp} RP)</small>
            </div>
            <button type="button" class="ghost-btn is-compact" data-do="rank-tiers">${icon('award')} Bậc</button>
          </div>
          <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22"></label>
          <label>Chữ ký ngắn<input name="bio" value="${esc(bio)}" placeholder="Tối đa 60 ký tự" maxlength="60"></label>
          <div class="profile-meta"><span>Trang bị · Sưu tập</span><strong>${esc(CHAMPIONS[this.equipped].name)} · ${esc(CUES[this.equippedCue].shortName)} (${ownedChampCount}/${champions.length} NV · ${ownedCueCount}/${CUE_IDS.length} Cơ)</strong></div>
          <div class="profile-data-sheet">
            <div class="profile-stats" aria-label="Thành tích cơ bản">
              <div><strong>${matches}</strong><span>Số ván</span></div>
              <div><strong>${wins}</strong><span>Thắng</span></div>
              <div><strong>${winRate}</strong><span>Tỷ lệ</span></div>
              <div><strong>${highRun}</strong><span>Cơ cao</span></div>
            </div>
            <div class="profile-mode-split" aria-label="Thống kê theo thể thức">
              <div><span>Bi lỗ (8/9 bi)</span><strong>${poolStats.wins}T / ${poolStats.matches} ván · ${poolRate}</strong></div>
              <div><span>Bi phăng (Líp/3C)</span><strong>${caromStats.wins}T / ${caromStats.matches} ván · ${caromRate}</strong></div>
            </div>
          </div>
          ${recentHtml}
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
          seatsHtml = `<div><span class="${f0.cls}" style="${f0.style}"><i class="seat-host-tag" data-rank-seat-tag>${esc(seatTag)}</i><span class="seat-name" title="${esc(this.nick)}">${this.renderNameWithCrown(this.nick, this.isStrictAdmin())}</span></span></div>`;
        } else {
          const m0 = members[0];
          const t0 = getRankTier(m0.rankPoints);
          const f0 = this.rankSeatFrameAttrs(m0.rankPoints);
          const tag0 = this.rankSearching
            ? 'Đang ghép'
            : memberCount === 2
              ? `Trưởng nhóm · ${t0.name}`
              : `${t0.name} · ${m0.rankPoints} RP`;
          const slot0 = `<div><span class="${f0.cls}" style="${f0.style}"><i class="seat-host-tag" data-rank-seat-tag>${esc(tag0)}</i><span class="seat-name" title="${esc(m0.displayName)}">${this.renderInspectablePlayer(m0.displayName, m0.uid, m0.isAdmin)}</span><em class="seat-voice-ind" data-voice-seat-ind="0" hidden>${icon('mic')}</em></span></div>`;
          let slot1 = '';
          if (members[1]) {
            const m1 = members[1];
            const t1 = getRankTier(m1.rankPoints);
            const f1 = this.rankSeatFrameAttrs(m1.rankPoints);
            const kickBtn =
              isLeader && !this.rankSearching
                ? `<button type="button" class="seat-kick-btn" data-do="rank-party-kick" data-id="${esc(m1.uid)}" aria-label="Mời rời tổ đội" title="Mời rời tổ đội">${icon('x')}</button>`
                : '';
            slot1 = `<div><span class="${f1.cls}" style="${f1.style}"><i class="seat-host-tag">${esc(t1.name)} · ${m1.rankPoints} RP</i><span class="seat-name" title="${esc(m1.displayName)}">${this.renderInspectablePlayer(m1.displayName, m1.uid, m1.isAdmin)}</span><em class="seat-voice-ind" data-voice-seat-ind="1" hidden>${icon('mic')}</em>${kickBtn}</span></div>`;
          } else if (this.rankSearching) {
            slot1 = `<div><button type="button" class="rank-slot-searching" disabled aria-label="Đang ghép đồng đội">${icon('users')}</button><span><i class="seat-host-tag">Ngẫu nhiên</i>Đang ghép đồng đội…</span></div>`;
          } else {
            slot1 = `<div><button type="button" data-do="rank-duo-menu" aria-label="Mời đồng đội 2v2" title="Mời đồng đội 2v2">${icon('plus')}</button></div>`;
          }
          seatsHtml = slot0 + slot1;
        }

        const toolsHtml = is2v2
          ? `<span class="summary">8 bi · ${memberCount}/2</span>
             ${memberCount < 2 && partyCode && !this.rankSearching ? `<button type="button" data-do="rank-invite-world" aria-label="Mời thế giới">${icon('globe')} <span>Mời thế giới</span></button>` : ''}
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
            ${this.cueToggle()}<button type="button" data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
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
            <button type="button" class="ghost-btn is-compact" data-do="rank-tiers">${icon('award')} Các bậc hạng</button>
          </header>
          <div class="lb-tabs" role="tablist" aria-label="Chế độ bảng xếp hạng">
            <button type="button" role="tab" class="lb-tab-btn" data-do="lb-tab" data-id="rank" aria-selected="${this.leaderboardTab === 'rank'}">${icon('award')}<span>Điểm xếp hạng</span></button>
            <button type="button" role="tab" class="lb-tab-btn" data-do="lb-tab" data-id="wins" aria-selected="${this.leaderboardTab === 'wins'}">${icon('trophy')}<span>Số trận thắng</span></button>
          </div>
          ${this.renderLeaderboardBody()}
        </section>`;
      }
      case 'wardrobe': return this.wardrobeScreen();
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
        <header class="browser-head admin-top-head">
          <button type="button" data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button>
          <h2>Quản trị</h2>
          <div class="admin-head-actions">
            <button type="button" class="admin-discord-btn" data-do="admin-toggle-discord" data-admin-discord-btn aria-pressed="true">
              <i class="admin-discord-dot" aria-hidden="true"></i>
              <span data-admin-discord-lbl>Discord: …</span>
            </button>
            <button type="button" class="admin-refresh-btn" data-do="admin-refresh" aria-label="Làm mới" title="Làm mới dữ liệu">${icon('refresh-cw')}</button>
          </div>
        </header>
        <div class="admin-tabs" role="tablist" aria-label="Phân khu quản trị">
          <button type="button" role="tab" class="admin-tab-btn" data-do="admin-tab" data-id="users" aria-selected="${this.adminTab === 'users'}">Người chơi</button>
          <button type="button" role="tab" class="admin-tab-btn" data-do="admin-tab" data-id="shop" aria-selected="${this.adminTab === 'shop'}">Giá cửa hàng</button>
          <button type="button" role="tab" class="admin-tab-btn" data-do="admin-tab" data-id="rooms" aria-selected="${this.adminTab === 'rooms'}">Bàn đang mở</button>
          <button type="button" role="tab" class="admin-tab-btn" data-do="admin-tab" data-id="mail" aria-selected="${this.adminTab === 'mail'}">Thư & Code</button>
        </div>
        <div class="admin-scroll">
          <div class="admin-sec" data-admin-sec="users" ${this.adminTab === 'users' ? '' : 'hidden'}>
            <div class="admin-toolbar">
              <input name="adminSearch" placeholder="Tìm tên hoặc @tài khoản…" value="${esc(this.adminSearch)}">
              <div class="admin-filter-pills" role="group" aria-label="Lọc người chơi">
                <button type="button" data-do="admin-filter" data-id="all" aria-pressed="${this.adminFilter === 'all'}">Tất cả</button>
                <button type="button" data-do="admin-filter" data-id="online" aria-pressed="${this.adminFilter === 'online'}">Online</button>
                <button type="button" data-do="admin-filter" data-id="inMatch" aria-pressed="${this.adminFilter === 'inMatch'}">Đang đấu</button>
                <button type="button" data-do="admin-filter" data-id="banned" aria-pressed="${this.adminFilter === 'banned'}">Bị khóa</button>
              </div>
            </div>
            <div class="admin-list" data-admin-list></div>
          </div>
          <div class="admin-sec" data-admin-sec="shop" ${this.adminTab === 'shop' ? '' : 'hidden'}>
            <div class="admin-shop-host" data-admin-shop></div>
          </div>
          <div class="admin-sec" data-admin-sec="rooms" ${this.adminTab === 'rooms' ? '' : 'hidden'}>
            <div class="admin-rooms" data-admin-rooms></div>
            <div class="admin-rooms" data-admin-nets hidden></div>
          </div>
          <div class="admin-sec" data-admin-sec="mail" ${this.adminTab === 'mail' ? '' : 'hidden'}>
            <div data-admin-mail-host></div>
          </div>
        </div>
      </section>`;
      case 'room':return `<section class="stage">${this.head(esc(this.room!.name))}
        <div class="stage-tools"><span class="summary"></span>
        <select class="stage-map-select" name="roomMap" data-room-map-select aria-label="Chọn bản đồ" hidden>${options(MAP_LABELS, normalizeMapId(this.room?.mapId))}</select>
        <button type="button" data-do="invite-world" aria-label="Mời thế giới" data-world-invite-btn hidden>${icon('globe')} <span>Mời thế giới</span></button>
        <button data-do="copy">#${esc(this.room!.code)} ${icon('copy')}</button>
        <button data-do="rules" aria-label="Cài đặt bàn">${icon('settings')}</button></div>
        <div class="spectator-strip" hidden></div>
        <div class="seats"></div><footer><button type="button" class="room-chat-btn" data-do="chat" aria-label="Trò chuyện">${icon('message-circle')}<b class="wchat-badge is-btn-badge" data-room-chat-btn-badge hidden>0</b></button>
        ${this.spectator?'':this.cueToggle()}<button data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
        <button type="button" class="room-voice-btn" data-do="voice-mic" aria-label="Bật/Tắt mic" aria-pressed="false" title="Bật/Tắt mic">${icon('mic-off')}</button>
        <button type="button" class="room-voice-btn" data-do="voice-mixer" aria-label="Âm thanh mic phòng" title="Chỉnh âm lượng & tắt mic người khác">${icon('volume-2')}</button>
        <small></small><button class="gold" data-do="play"></button></footer></section>`;
    }
  }
  private getChampionPriceInfo(id: ChampionId) {
    if (this.profileMgr) return this.profileMgr.getChampionPricing(id);
    const base = CHAMPION_ORIGINAL_PRICES[id] ?? CHAMPION_PRICES[id] ?? 0;
    return { basePrice: base, discountPct: 0, finalPrice: base };
  }
  private getCuePriceInfo(id: CueId) {
    if (this.profileMgr) return this.profileMgr.getCuePricing(id);
    const base = CUE_ORIGINAL_PRICES[id] ?? CUE_PRICES[id] ?? 0;
    return { basePrice: base, discountPct: 0, finalPrice: base };
  }
  private getClothPriceInfo(id: ClothId) {
    if (this.profileMgr) return this.profileMgr.getClothPricing(id);
    const base = CLOTH_ORIGINAL_PRICES[id] ?? CLOTH_PRICES[id] ?? 0;
    return { basePrice: base, discountPct: 0, finalPrice: base };
  }
  private wardrobeItems() {
    if (this.wardrobeTab === 'cloth') return CLOTH_IDS.map(id => ({
      id, name: CLOTHS[id].name, caption: CLOTHS[id].shortName, subtitle: CLOTHS[id].subtitle, price: this.getClothPriceInfo(id),
      rankReq: null,
      owned: this.profileMgr?.hasUnlockedCloth(id) ?? (id === DEFAULT_CLOTH_ID),
      equipped: id === this.equippedCloth, selected: id === this.selectedCloth,
      image: `<img src="${getClothCardThumbnailDataUrl(id)}" alt="">`,
    }));
    if (this.wardrobeTab === 'cue') return CUE_IDS.map(id => ({
      id, name: CUES[id].name, caption: CUES[id].shortName, subtitle: CUES[id].subtitle, price: this.getCuePriceInfo(id),
      rankReq: getCueRankRequirement(id),
      owned: this.profileMgr?.hasUnlockedCue(id) ?? true,
      equipped: id === this.equippedCue, selected: id === this.selectedCue,
      image: `<img src="${getCueCardThumbnailDataUrl(id)}" alt="">`,
    }));
    return champions.map(id => ({
      id, name: CHAMPIONS[id].name, caption: CHAMPIONS[id].name, subtitle: CHAMPIONS[id].title, price: this.getChampionPriceInfo(id),
      rankReq: null,
      owned: this.profileMgr?.hasUnlockedChampion(id) ?? true,
      equipped: id === this.equipped, selected: id === this.selected,
      image: `<img data-face="${id}" alt="">`,
    }));
  }

  private wardrobeScreen() {
    const cue = this.wardrobeTab === 'cue';
    const cloth = this.wardrobeTab === 'cloth';
    const items = this.wardrobeItems();
    const coins = this.profileMgr?.getProfile().coins ?? 100;
    const tryAct = cloth ? 'try-cloth' : cue ? 'try-cue' : 'try';
    return `<header class="kit-header">
      <button data-do="back" aria-label="Quay lại">${icon('arrow-left')}</button><h2>Tủ đồ</h2>
      <div class="kit-header-right">${!cue && !cloth ? this.cueToggle() : ''}<span>${icon('coins')} ${coins.toLocaleString('vi-VN')} Xu</span></div>
    </header>
    <section class="kit-library">
      <div class="kit-tabs" role="group" aria-label="Danh mục tủ đồ">
        <button data-do="wardrobe-tab" data-id="champion" aria-pressed="${!cue && !cloth}">Nhân vật</button>
        <button data-do="wardrobe-tab" data-id="cue" aria-pressed="${cue}">Cơ bida</button>
        <button data-do="wardrobe-tab" data-id="cloth" aria-pressed="${cloth}">Nỉ bàn</button>
        <span aria-label="Đã sở hữu">${items.filter(i => i.owned).length} / ${items.length}</span>
      </div>
      <div class="kit-grid ${cue || cloth ? 'kit-cues' : ''} ${cloth ? 'kit-cloths' : ''}">
        ${items.map(({id,caption,selected,equipped,owned,price,rankReq,image}) => {
          const sale = !owned && !rankReq && price.discountPct > 0 && price.finalPrice < price.basePrice;
          const lockLabel = owned
            ? ''
            : rankReq
            ? `<small class="kit-rank">${icon('award')} ${esc(rankReq.tierName)}</small>`
            : `<small>${icon('coins')} ${price.finalPrice}</small>`;
          return `<button class="kit-item" data-do="${tryAct}" data-id="${id}" aria-pressed="${selected}">
            ${image}
            ${equipped ? `<span class="kit-check" aria-label="Đang dùng">${icon('check')}</span>` : ''}
            ${sale ? `<span class="kit-sale">−${price.discountPct}%</span>` : ''}
            <span class="kit-caption">${esc(caption)}${lockLabel}</span>
          </button>`;
        }).join('')}
      </div>
    </section>
    <section class="kit-selection" aria-live="polite">${this.wardrobeAction()}</section>`;
  }

  private wardrobeAction() {
    const item = this.wardrobeItems().find(i => i.selected)!;
    const cue = this.wardrobeTab === 'cue';
    const cloth = this.wardrobeTab === 'cloth';
    const coins = this.profileMgr?.getProfile().coins ?? 100;
    const { finalPrice, basePrice } = item.price;
    const action = item.owned
      ? (cloth ? 'equip-cloth' : cue ? 'equip-cue' : 'equip')
      : (cloth ? 'unlock-cloth' : cue ? 'unlock-cue' : 'unlock-champ');
    const cost = basePrice > finalPrice ? `<del>${basePrice}</del> ${finalPrice}` : finalPrice;
    const label = item.owned
      ? 'Trang bị'
      : item.rankReq
      ? `Mở ở hạng ${esc(item.rankReq.tierName)} · ${item.rankReq.minRankPoints} RP`
      : coins < finalPrice
      ? `Thiếu ${finalPrice - coins} Xu`
      : `Mở khóa · ${cost} Xu`;
    const lockedDisabled = !item.owned && (Boolean(item.rankReq) || coins < finalPrice);
    const note = cloth
      ? `<p class="kit-cloth-note">${esc(CLOTHS[item.id as ClothId]?.tagline || '')}</p>`
      : '';
    return `<h3>${esc(item.name)}</h3>${note}
      ${item.equipped ? `<span class="kit-current">${icon('check')} Đang dùng</span>` :
        `<button class="gold" data-do="${action}" ${lockedDisabled ? 'disabled' : ''}>${label}</button>`}`;
  }

  private updateWardrobeSelection(id: string) {
    this.pane.querySelectorAll<HTMLElement>('.kit-item').forEach(b =>
      b.setAttribute('aria-pressed', String(b.dataset.id === id)));
    this.pane.querySelector('.kit-selection')!.innerHTML = this.wardrobeAction();
    icons();
    this.refreshModels();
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
    if (this.leaderboardLoading && entries.length === 0) {
      return '<div class="leaderboard-status">Đang tải bảng xếp hạng…</div>';
    }
    if (this.leaderboardError) {
      return `<div class="leaderboard-status is-err">${esc(this.leaderboardError)}</div>`;
    }
    if (entries.length === 0) {
      return `<div class="leaderboard-status">Chưa có cơ thủ nào trên bảng xếp hạng này.</div>`;
    }
    const myId = this.profileMgr?.getProfile().id || '';
    const renderRow = (e: LeaderboardEntry) => {
      const isMe = myId === e.id || me?.id === e.id;
      const tier = getRankTier(e.rankPoints);
      const wins = isRankTab ? e.rankWins : e.wins;
      const total = isRankTab ? e.rankWins + e.rankLosses : e.matchesPlayed;
      const rate = total ? Math.round(wins / total * 100) + '%' : '—';
      const identity = isRankTab ? tier.name : CHAMPIONS[e.selectedChampion]?.name || e.selectedChampion;
      const progress = getTierProgress(e.rankPoints);
      const detail = isRankTab && progress.next ? `Còn ${progress.remaining} RP để lên ${progress.next.name}` : '';
      return `<tr class="lb-row ${isMe ? 'is-me' : ''}" ${isMe ? 'aria-current="true"' : ''} data-place="${e.rank}">
        <td class="lb-pos">${e.rank}</td>
        <th scope="row"><div class="lb-name">
          ${isRankTab ? renderRankBadgeSVG(tier, { size: 32, animated: false }) : ''}
          <span><strong title="${esc(e.displayName)}">${this.renderInspectablePlayer(e.displayName, e.id, e.isAdmin, 'lb-player-btn')}</strong><small>${esc(identity)}</small></span>
          ${isMe ? '<em>Bạn</em>' : ''}
        </div></th>
        <td class="lb-detail">${esc(identity)}</td>
        <td>${isRankTab ? wins : total}</td>
        <td>${isRankTab ? e.rankLosses : Math.max(0, Math.floor(Number(e.highRun) || 0))}</td>
        <td>${rate}</td>
        <td class="lb-score" title="${detail}">${isRankTab ? e.rankPoints : wins}</td>
      </tr>`;
    };
    const pinned = me && !entries.some(e => e.id === me.id);
    const progress = me && isRankTab ? getTierProgress(me.rankPoints) : null;
    const note = progress?.next ? `Còn ${progress.remaining} RP để lên ${progress.next.name}` :
      isRankTab ? 'Chỉ tính các trận đấu xếp hạng' : 'Cơ cao nhất trong một lượt đánh';
    return `<div class="lb-list" tabindex="0" aria-label="Danh sách cơ thủ">
      <table class="club-table lb-table">
        <thead><tr><th scope="col">#</th><th scope="col">Cơ thủ</th>
        <th scope="col" class="lb-detail">${isRankTab ? 'Bậc' : 'Nhân vật'}</th>
        <th scope="col">${isRankTab ? 'Thắng' : 'Số trận'}</th>
        <th scope="col">${isRankTab ? 'Thua' : 'Cơ cao'}</th>
        <th scope="col">Tỉ lệ thắng</th>
        <th scope="col">${isRankTab ? 'RP' : 'Thắng'}</th></tr></thead>
        <tbody>${entries.map(renderRow).join('')}</tbody>
        ${me && pinned ? `<tfoot>${renderRow(me)}</tfoot>` : ''}
      </table>
    </div>
    <div class="lb-summary">${me ? `<strong>Hạng của bạn &nbsp; #${me.rank}</strong>` : ''}<span>${note}</span></div>`;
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
    this.open('view', 'Các bậc hạng', renderRankShowcaseHTML(rp), '');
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
             <button type="button" class="ghost-btn is-compact" data-do="friends">${icon('users')} Mời bạn bè</button>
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

  private formatLiveStatusBadge(live: PublicLiveStatus | undefined, lastSeenAt = 0): { html: string; canJoinCode: string; joinAsSpectator: boolean } {
    if (!live || live.state === 'offline') {
      return {
        html: `<span class="live-tag is-off"><i class="live-dot"></i>Ngoại tuyến · ${esc(this.formatRelativeTime(lastSeenAt))}</span>`,
        canJoinCode: '',
        joinAsSpectator: false,
      };
    }
    if (live.state === 'lobby') {
      return {
        html: `<span class="live-tag is-on"><i class="live-dot"></i>Đang ở sảnh</span>`,
        canJoinCode: '',
        joinAsSpectator: false,
      };
    }
    if (live.room) {
      const mLabel = modes[live.room.gameMode as GameMode] || live.room.gameMode;
      const isPlaying = live.state === 'in_match' || live.room.status === 'playing';
      const isFull = live.room.players >= live.room.maxPlayers;
      return {
        html: `<span class="live-tag ${isPlaying ? 'is-match' : 'is-room'}"><i class="live-dot"></i>${isPlaying ? 'Đang đấu' : 'Phòng chờ'} · ${esc(mLabel)} (${live.room.players}/${live.room.maxPlayers})</span>`,
        canJoinCode: live.room.code,
        joinAsSpectator: isPlaying || isFull,
      };
    }
    return {
      html: `<span class="live-tag ${live.state === 'in_match' ? 'is-match' : 'is-room'}"><i class="live-dot"></i>${live.state === 'in_match' ? 'Đang trong trận' : 'Đang ở bàn riêng'}</span>`,
      canJoinCode: '',
      joinAsSpectator: false,
    };
  }

  async openPlayerCard(idOrHandle: string, force = false) {
    const clean = idOrHandle.trim();
    if (!clean || !this.profileMgr) return;
    this.open(
      'player-card-dialog',
      'Hồ sơ cơ thủ',
      `<div class="pcard-loading">Đang tải hồ sơ…</div>`,
      ''
    );
    const res = await this.profileMgr.fetchPublicProfile(clean, force);
    if (!this.dialog.open || !this.dialog.querySelector('form#player-card-dialog')) return;
    if (!res.ok || !res.profile) {
      this.open(
        'player-card-dialog',
        'Hồ sơ cơ thủ',
        `<p class="pcard-empty">${esc(res.error || 'Không tìm thấy cơ thủ này.')}</p>`,
        'Đóng'
      );
      return;
    }
    this.inspectedProfile = res.profile;
    this.renderPlayerCardDialog(res.profile);
  }

  private renderPlayerCardDialog(p: PublicPlayerProfile) {
    const tier = getRankTier(p.rankPoints);
    const peakTier = getRankTier(Math.max(p.rankPoints, p.peakRankPoints || p.rankPoints));
    const winRate = p.matchesPlayed > 0 ? `${Math.round((p.wins / p.matchesPlayed) * 100)}%` : '—';
    const pool = p.modeStats?.pool ?? { matches: 0, wins: 0, highRun: 0 };
    const caromSt = p.modeStats?.carom ?? { matches: 0, wins: 0, highRun: 0 };
    const poolRate = pool.matches > 0 ? `${Math.round((pool.wins / pool.matches) * 100)}%` : '—';
    const caromRate = caromSt.matches > 0 ? `${Math.round((caromSt.wins / caromSt.matches) * 100)}%` : '—';
    const cueId = normalizeCueId(p.selectedCue);
    const cueThumb = getCueCardThumbnailDataUrl(cueId);
    const champInfo = CHAMPIONS[p.selectedChampion] ?? CHAMPIONS.braum;
    const liveInfo = this.formatLiveStatusBadge(p.live, p.lastSeenAt);

    let relationActions = '';
    if (p.relation === 'self') {
      relationActions = `<button type="button" class="ghost-btn is-compact" data-do="profile">${icon('pencil')} Sửa hồ sơ của tôi</button>`;
    } else if (p.relation === 'blocked') {
      relationActions = `<button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="unblock:${esc(p.id)}">${icon('unlock')} Bỏ chặn</button>`;
    } else if (p.relation !== 'blocked_by') {
      if (p.relation === 'friends') {
        relationActions += `<span class="pcard-friend-chip">${icon('user-check')} Bạn bè</span>`;
      } else if (p.relation === 'outgoing_pending') {
        relationActions += `<button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="remove:${esc(p.id)}">Đã gửi lời mời · Hủy</button>`;
      } else if (p.relation === 'incoming_pending') {
        relationActions += `<button type="button" class="gold pcard-cta-btn" data-do="pcard-friend-act" data-id="accept:${esc(p.id)}">${icon('check')} Đồng ý kết bạn</button>`;
      } else if (this.profileMgr?.isAuthenticated()) {
        relationActions += `<button type="button" class="gold pcard-cta-btn" data-do="pcard-friend-act" data-id="request:${esc(p.id)}">${icon('user-plus')} Kết bạn</button>`;
      }

      if (this.room && !this.room.isRanked && !this.spectator && this.seats.length < this.room.maxPlayers && p.live.state !== 'offline') {
        relationActions += `<button type="button" class="ghost-btn is-compact is-gold" data-do="pcard-invite-room" data-id="${esc(p.id)}">${icon('send')} Mời vào bàn</button>`;
      } else if (this.page === 'ranked-stage' && this.rankQueueMode === '2v2' && this.rankParty && this.rankParty.members.length < 2 && p.live.state !== 'offline') {
        relationActions += `<button type="button" class="ghost-btn is-compact is-gold" data-do="pcard-invite-duo" data-id="${esc(p.id)}">${icon('users')} Mời Duo 2v2</button>`;
      } else if (liveInfo.canJoinCode && liveInfo.canJoinCode !== this.room?.code) {
        relationActions += `<button type="button" class="ghost-btn is-compact is-gold" data-do="accept-invite" data-id="${esc(liveInfo.canJoinCode)}">${icon(liveInfo.joinAsSpectator ? 'eye' : 'arrow-up-right')} ${liveInfo.joinAsSpectator ? 'Vào xem' : 'Vào bàn'}</button>`;
      }

      if (p.relation === 'friends') {
        relationActions += `<button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="remove:${esc(p.id)}" title="Hủy kết bạn">${icon('user-minus')}</button>`;
      }
      if (this.profileMgr?.isAuthenticated()) {
        relationActions += `<button type="button" class="ghost-btn is-compact is-muted-danger" data-do="pcard-friend-act" data-id="block:${esc(p.id)}" title="Chặn người chơi">${icon('ban')}</button>`;
      }
    }

    const recentRows = (p.recentMatches || []).slice(0, 5).map((m) => {
      const mLabel = modes[m.mode] || m.mode;
      const delta = m.isRanked && typeof m.rpDelta === 'number'
        ? `<em class="${m.rpDelta >= 0 ? 'is-pos' : 'is-neg'}">${m.rpDelta >= 0 ? `+${m.rpDelta}` : m.rpDelta} RP</em>`
        : `<em class="is-muted">${m.isRanked ? 'Rank' : 'Thường'}</em>`;
      return `<div class="pcard-match-row ${m.won ? 'is-win' : 'is-loss'}">
        <b class="pcard-match-res">${m.won ? 'Thắng' : 'Thua'}</b>
        <span class="pcard-match-opp">vs ${esc(m.oppName || 'Đối thủ')}</span>
        <span class="pcard-match-mode">${esc(mLabel)}</span>
        ${delta}
      </div>`;
    }).join('');

    const bodyHtml = `
      <div class="pcard-shell">
        <div class="pcard-hero">
          <div class="pcard-crest">${renderRankBadgeSVG(tier, { size: 54, animated: false })}</div>
          <div class="pcard-ident">
            <div class="pcard-name-row">
              <strong>${this.renderNameWithCrown(p.displayName, p.isAdmin)}</strong>
              ${p.username ? `<button type="button" class="pcard-handle-btn" data-do="copy-pcard-handle" data-id="@${esc(p.username)}" title="Sao chép @${esc(p.username)}">@${esc(p.username)} ${icon('copy')}</button>` : ''}
            </div>
            ${liveInfo.html}
            ${p.bio ? `<p class="pcard-bio">${esc(p.bio)}</p>` : ''}
          </div>
        </div>

        <div class="pcard-loadout">
          <div class="pcard-rank-line">
            <span>Hạng hiện tại <b style="color:${tier.color}">${esc(tier.name)} · ${p.rankPoints} RP</b></span>
            <small>Đỉnh mùa ${esc(peakTier.name)} (${Math.max(p.rankPoints, p.peakRankPoints || 0)} RP)</small>
          </div>
          <div class="pcard-kit-row">
            <div class="pcard-kit-text">
              <span>${esc(champInfo.name)} · <b>${esc(CUES[cueId].name)}</b></span>
              <small>Sưu tập ${p.collection.champions}/${champions.length} nhân vật · ${p.collection.cues}/${CUE_IDS.length} cơ</small>
            </div>
            <img class="pcard-cue-thumb" src="${cueThumb}" alt="${esc(CUES[cueId].name)}">
          </div>
        </div>

        <div class="profile-data-sheet">
          <div class="profile-stats pcard-stats">
          <div><strong>${p.matchesPlayed}</strong><span>Số ván</span></div>
          <div><strong>${p.wins}</strong><span>Thắng</span></div>
          <div><strong>${winRate}</strong><span>Tỷ lệ</span></div>
          <div><strong>${p.highRun}</strong><span>Cơ cao</span></div>
        </div>

        <div class="profile-mode-split pcard-mode-split">
          <div><span>Bi lỗ (8/9 bi)</span><strong>${pool.wins}T / ${pool.matches} ván · ${poolRate}</strong></div>
          <div><span>Bi phăng (Líp/3C)</span><strong>${caromSt.wins}T / ${caromSt.matches} ván · ${caromRate}</strong></div>
        </div>
        </div>

        ${recentRows ? `<div class="pcard-matches-wrap"><span class="pcard-sec-label">5 ván gần nhất</span><div class="pcard-matches">${recentRows}</div></div>` : ''}

        <div class="pcard-actions">${relationActions}</div>
      </div>
    `;
    this.open('player-card-dialog', 'Hồ sơ cơ thủ', bodyHtml, '');
  }

  openFriendsDialog(initialTab?: 'friends' | 'requests' | 'recent' | 'search') {
    if (!this.profileMgr?.isAuthenticated()) {
      this.showExitNotice('Vui lòng đăng nhập để dùng tính năng Bạn bè.');
      return;
    }
    if (initialTab) {
      this.friendsTab = initialTab;
    } else if (this.pendingFriendCount > 0) {
      this.friendsTab = 'requests';
    }
    this.renderFriendsDialog();
    void this.refreshFriendsData(false);
  }

  private async refreshFriendsData(force = false) {
    if (!this.profileMgr) return;
    this.friendsLoading = true;
    this.renderFriendsDialog();
    const res = await this.profileMgr.fetchFriendsOverview(force);
    this.friendsLoading = false;
    if (res.ok && res.data) {
      this.friendsOverview = res.data;
      this.setPendingFriendCount(res.data.incoming.length);
    }
    if (this.dialog.open && this.dialog.querySelector('form#friends-dialog')) {
      this.renderFriendsDialog();
    }
  }

  private scheduleFriendSearch(raw: string) {
    this.friendsSearchQuery = raw;
    window.clearTimeout(this.friendsSearchTimer);
    if (this.friendsSearchAbort) {
      this.friendsSearchAbort.abort();
      this.friendsSearchAbort = null;
    }
    const q = raw.trim();
    if (q.replace(/^@/, '').length < 2) {
      this.friendsSearchResults = [];
      this.friendsSearchLoading = false;
      this.renderFriendsResultsHost();
      return;
    }
    this.friendsSearchLoading = true;
    this.renderFriendsResultsHost();
    this.friendsSearchTimer = window.setTimeout(async () => {
      if (!this.profileMgr) return;
      const ctrl = new AbortController();
      this.friendsSearchAbort = ctrl;
      const res = await this.profileMgr.searchPlayers(q, ctrl.signal);
      if (ctrl.signal.aborted) return;
      this.friendsSearchLoading = false;
      if (res.ok) {
        this.friendsSearchResults = res.results;
      }
      this.renderFriendsResultsHost();
    }, 360);
  }

  private renderFriendsDialog() {
    const ov = this.friendsOverview;
    const fCount = ov?.friends.length ?? 0;
    const reqCount = ov?.incoming.length ?? this.pendingFriendCount;
    const recCount = ov?.recentOpponents.length ?? 0;
    const myHandle = this.profileMgr?.getProfile().username
      ? `@${this.profileMgr.getProfile().username}`
      : '';

    const activeRoomInviteBar =
      this.room && !this.room.isRanked && !this.spectator && this.seats.length < this.room.maxPlayers
        ? `<div class="friends-my-id">
            <span>Bàn đang mở <strong>#${esc(this.room.code)}</strong> (${this.seats.length}/${this.room.maxPlayers})</span>
            <button type="button" class="pcard-handle-btn" data-do="copy">${icon('copy')} Sao chép link</button>
          </div>`
        : myHandle
        ? `<div class="friends-my-id">
            <span>Định danh của bạn <strong>${esc(myHandle)}</strong></span>
            <button type="button" class="pcard-handle-btn" data-do="copy-my-handle" data-id="${esc(myHandle)}">${icon('copy')} Sao chép</button>
          </div>`
        : '';

    const searchInputHtml = this.friendsTab === 'search'
      ? `<div class="friends-search-bar">
          ${icon('search')}
          <input name="friendSearch" value="${esc(this.friendsSearchQuery)}" placeholder="Tìm theo @ID hoặc tên cơ thủ…" maxlength="32" autocomplete="off">
        </div>`
      : '';

    const body = `
      <div class="friends-modal">
        ${activeRoomInviteBar}
        <div class="friends-tabs" role="tablist">
          <button type="button" role="tab" data-do="friends-tab" data-id="friends" aria-selected="${this.friendsTab === 'friends'}">Bạn bè (${fCount})</button>
          <button type="button" role="tab" data-do="friends-tab" data-id="requests" aria-selected="${this.friendsTab === 'requests'}">Lời mời${reqCount > 0 ? ` <b>(${reqCount})</b>` : ''}</button>
          <button type="button" role="tab" data-do="friends-tab" data-id="recent" aria-selected="${this.friendsTab === 'recent'}">Gần đây (${recCount})</button>
          <button type="button" role="tab" data-do="friends-tab" data-id="search" aria-selected="${this.friendsTab === 'search'}">Tìm ID</button>
          <button type="button" class="friends-refresh-btn" data-do="friends-refresh" aria-label="Làm mới" title="Làm mới danh sách">${icon('refresh-cw')}</button>
        </div>
        ${searchInputHtml}
        <div class="friends-list" data-friends-list>${this.buildFriendsTabListHtml()}</div>
      </div>
    `;
    this.open('friends-dialog', 'Bạn bè & Kết nối', body, '');
    if (this.friendsTab === 'search') {
      const inp = this.dialog.querySelector<HTMLInputElement>('input[name="friendSearch"]');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }
  }

  private renderFriendsResultsHost() {
    const host = this.dialog.querySelector<HTMLElement>('[data-friends-list]');
    if (!host) return;
    host.innerHTML = this.buildFriendsTabListHtml();
    icons(host);
  }

  private buildFriendsTabListHtml(): string {
    const ov = this.friendsOverview;
    if (this.friendsTab === 'search') {
      const q = this.friendsSearchQuery.trim().replace(/^@/, '');
      if (q.length < 2) {
        return `<p class="friends-empty">Nhập tối thiểu 2 ký tự @ID hoặc tên cơ thủ.</p>`;
      }
      if (this.friendsSearchLoading) {
        return `<p class="friends-empty">Đang tìm cơ thủ…</p>`;
      }
      if (this.friendsSearchResults.length === 0) {
        return `<p class="friends-empty">Không có kết quả.</p>`;
      }
      return this.friendsSearchResults
        .map((r) => {
          const tier = getRankTier(r.rankPoints);
          let act = `<button type="button" class="gold friend-act-btn" data-do="pcard-friend-act" data-id="request:${esc(r.id)}">${icon('user-plus')} Kết bạn</button>`;
          if (r.relation === 'friends') act = `<span class="pcard-friend-chip">Bạn bè</span>`;
          else if (r.relation === 'outgoing_pending') act = `<button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="remove:${esc(r.id)}">Đã gửi · Hủy</button>`;
          else if (r.relation === 'incoming_pending') act = `<button type="button" class="gold friend-act-btn" data-do="pcard-friend-act" data-id="accept:${esc(r.id)}">Đồng ý</button>`;
          return `<div class="friend-row">
            <div class="friend-main">
              ${renderRankBadgeSVG(tier, { size: 30, animated: false })}
              <div class="friend-text">
                <strong>${this.renderInspectablePlayer(r.displayName, r.id, r.isAdmin)}</strong>
                <small>${r.username ? `@${esc(r.username)} · ` : ''}${esc(tier.name)} (${r.rankPoints} RP)</small>
              </div>
            </div>
            <div class="friend-actions">${act}</div>
          </div>`;
        })
        .join('');
    }

    if (this.friendsLoading && !ov) {
      return `<p class="friends-empty">Đang đồng bộ danh sách bạn bè…</p>`;
    }

    if (this.friendsTab === 'requests') {
      const inc = ov?.incoming ?? [];
      const out = ov?.outgoing ?? [];
      if (inc.length === 0 && out.length === 0) {
        return `<p class="friends-empty">Chưa có lời mời kết bạn.</p>`;
      }
      const incHtml = inc.map((f) => {
        const tier = getRankTier(f.rankPoints);
        return `<div class="friend-row">
          <div class="friend-main">
            ${renderRankBadgeSVG(tier, { size: 30, animated: false })}
            <div class="friend-text">
              <strong>${this.renderInspectablePlayer(f.displayName, f.id, f.isAdmin)}</strong>
              <small>${f.username ? `@${esc(f.username)} · ` : ''}Muốn kết bạn với bạn</small>
            </div>
          </div>
          <div class="friend-actions">
            <button type="button" class="gold friend-act-btn" data-do="pcard-friend-act" data-id="accept:${esc(f.id)}">${icon('check')} Đồng ý</button>
            <button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="remove:${esc(f.id)}">${icon('x')}</button>
          </div>
        </div>`;
      }).join('');
      const outHtml = out.length > 0
        ? `<div class="friends-subhead">Đã gửi (${out.length})</div>` +
          out.map((f) => {
            const tier = getRankTier(f.rankPoints);
            return `<div class="friend-row is-muted">
              <div class="friend-main">
                ${renderRankBadgeSVG(tier, { size: 28, animated: false })}
                <div class="friend-text">
                  <strong>${this.renderInspectablePlayer(f.displayName, f.id, f.isAdmin)}</strong>
                  <small>${f.username ? `@${esc(f.username)} · ` : ''}Đang chờ phản hồi</small>
                </div>
              </div>
              <div class="friend-actions">
                <button type="button" class="ghost-btn is-compact" data-do="pcard-friend-act" data-id="remove:${esc(f.id)}">Thu hồi</button>
              </div>
            </div>`;
          }).join('')
        : '';
      return incHtml + outHtml;
    }

    if (this.friendsTab === 'recent') {
      const rec = ov?.recentOpponents ?? [];
      if (rec.length === 0) {
        return `<p class="friends-empty">Chưa có đối thủ online gần đây.</p>`;
      }
      return rec.map((r) => {
        const tier = getRankTier(r.rankPoints);
        const mLabel = modes[r.lastMode] || r.lastMode;
        let act = `<button type="button" class="gold friend-act-btn" data-do="pcard-friend-act" data-id="request:${esc(r.id)}">${icon('user-plus')} Kết bạn</button>`;
        if (r.relation === 'friends') act = `<span class="pcard-friend-chip">Bạn bè</span>`;
        else if (r.relation === 'outgoing_pending') act = `<span class="pcard-friend-chip is-pending">Đã gửi</span>`;
        else if (r.relation === 'incoming_pending') act = `<button type="button" class="gold friend-act-btn" data-do="pcard-friend-act" data-id="accept:${esc(r.id)}">Đồng ý</button>`;
        return `<div class="friend-row">
          <div class="friend-main">
            ${renderRankBadgeSVG(tier, { size: 30, animated: false })}
            <div class="friend-text">
              <strong>${this.renderInspectablePlayer(r.displayName, r.id, r.isAdmin)}</strong>
              <small>${r.lastWon ? 'Bạn thắng' : 'Bạn thua'} · ${esc(mLabel)} · ${esc(this.formatRelativeTime(r.lastTs))}</small>
            </div>
          </div>
          <div class="friend-actions">${act}</div>
        </div>`;
      }).join('');
    }

    const list = ov?.friends ?? [];
    if (list.length === 0) {
      return `<p class="friends-empty">Chưa có bạn bè. Chọn tên cơ thủ bất kỳ hoặc tìm theo @ID.</p>`;
    }
    const canInviteRoom = Boolean(this.room && !this.room.isRanked && !this.spectator && this.seats.length < this.room.maxPlayers);
    const canInviteDuo = Boolean(this.page === 'ranked-stage' && this.rankQueueMode === '2v2' && this.rankParty && this.rankParty.members.length < 2);

    return list.map((f) => {
      const tier = getRankTier(f.rankPoints);
      const live = this.formatLiveStatusBadge(f.live, f.lastSeenAt ?? 0);
      let quickBtn = `<button type="button" class="ghost-btn is-compact" data-do="inspect-player" data-id="${esc(f.id)}">Hồ sơ</button>`;
      if (canInviteRoom && f.live.state !== 'offline') {
        quickBtn = `<button type="button" class="gold friend-act-btn" data-do="pcard-invite-room" data-id="${esc(f.id)}">${icon('send')} Mời bàn</button>`;
      } else if (canInviteDuo && f.live.state !== 'offline') {
        quickBtn = `<button type="button" class="gold friend-act-btn" data-do="pcard-invite-duo" data-id="${esc(f.id)}">${icon('users')} Mời 2v2</button>`;
      } else if (live.canJoinCode && live.canJoinCode !== this.room?.code) {
        quickBtn = `<button type="button" class="ghost-btn is-compact is-gold" data-do="accept-invite" data-id="${esc(live.canJoinCode)}">${live.joinAsSpectator ? 'Vào xem' : 'Vào bàn'}</button>`;
      }
      return `<div class="friend-row ${f.live.state !== 'offline' ? 'is-online' : ''}">
        <div class="friend-main">
          ${renderRankBadgeSVG(tier, { size: 32, animated: false })}
          <div class="friend-text">
            <strong>${this.renderInspectablePlayer(f.displayName, f.id, f.isAdmin)}</strong>
            ${live.html}
          </div>
        </div>
        <div class="friend-actions">${quickBtn}</div>
      </div>`;
    }).join('');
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
    const prevMembersSig = (this.rankParty?.members || []).map((m) => `${m.uid}:${m.champion}:${m.cue}:${m.showCue}`).join('|');
    const nextMembersSig = (party?.members || []).map((m) => `${m.uid}:${m.champion}:${m.cue}:${m.showCue}`).join('|');
    this.rankParty = party;
    const mine=party?.members.find(m=>m.uid===this.profileMgr?.getProfile().id);
    if(mine && (mine.showCue!==false)!==this.showLobbyCue)
      this.cb.onPartyCue?.(this.showLobbyCue);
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

  handleRankPartyEmote(slot: number, emote: string, idleSinceMs?: number) {
    const member = this.rankParty?.members[slot];
    if (member && idleSinceMs) member.idleSinceMs = idleSinceMs;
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
  private restoreCast() {
    if (this.cast.parentElement === this.pane.parentElement) return;
    this.pane.before(this.cast);
    if (this.page === 'online') this.preview.hide();
  }
  private open(id:string,title:string,body:string,submit:string) {
    this.restoreCast();
    this.dialog.innerHTML=`<form id="${id}" class="controls" novalidate>
      <header><h2 id="panel-title">${title}</h2><button type="button" data-do="close" aria-label="Đóng">${icon('x')}</button></header>
      <div class="dialog-scroll">
        ${body}
        <p class="form-error" data-form-error role="alert" hidden></p>
      </div>
      ${submit ? `<button class="gold">${submit}</button>` : ''}</form>`;
    icons();
    if (!this.dialog.open) this.dialog.showModal();
  }
  private settings(edit:boolean) {
    const cfg=this.room ?? this.config;
    const chalkChecked = this.room?.chalkEnabled !== false;
    this.open(edit?'edit':'create',edit?'Cài đặt bàn':'Tạo bàn',`
      ${edit?'':'<label>Tên bàn<input name="title" maxlength="42" value="Giao lưu"></label>'}
      <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
      <label>Bản đồ<select name="mapId">${options(MAP_LABELS,normalizeMapId(cfg.mapId))}</select></label>
      <label>Số người<select name="capacity"></select></label>
      ${edit?'':'<label class="world-invite-opt"><span>Mời kênh thế giới</span><input name="inviteWorld" type="checkbox" checked></label>'}
      <details ${edit?'open':''}><summary>Tùy chỉnh</summary>${this.rules(cfg)}
      <label>Tẹt cơ khi hết lơ<input name="chalkEnabled" type="checkbox" ${chalkChecked?'checked':''}></label>
      ${edit?'':'<label>Phòng riêng<input name="private" type="checkbox"></label><label>Mật khẩu<input name="pass" type="password" maxlength="24" autocomplete="new-password"></label>'}
      </details>`,edit?'Lưu':'Tạo bàn');
    this.capacity(cfg.gameMode,this.room?.maxPlayers ?? 2);
    if (!edit) {
      this.dialog.append(this.cast);
      this.preview.idleSmoking = true;
      void this.preview.show([this.equipped],1,this.showLobbyCue?this.equippedCue:undefined).catch(() => this.restoreCast());
    }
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
        chalkEnabled: this.room.chalkEnabled !== false,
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
      case 'accept-direct-invite':
        this.dismissWorldInvite();
        if (id) {
          void this.join(id, '', undefined, false, true);
        }
        break;
      case 'friends':
        this.openFriendsDialog();
        break;
      case 'mailbox':
        this.openMailboxDialog();
        break;
      case 'giftcode':
        this.openGiftcodeDialog();
        break;
      case 'mail-claim': {
        if (!id || !this.profileMgr) break;
        const pm = this.profileMgr;
        void (async () => {
          const res = await pm.mailAction('claim', id);
          if (!res.ok) this.showExitNotice(res.error || 'Không thể nhận quà.');
          else {
            this.showExitNotice(res.coinsAdded ? `Đã nhận +${res.coinsAdded.toLocaleString('vi-VN')} Xu` : 'Đã nhận quà từ hộp thư');
            await this.refreshMailbox();
          }
        })();
        break;
      }
      case 'mail-claim-all': {
        if (!this.profileMgr) break;
        const pm = this.profileMgr;
        void (async () => {
          const res = await pm.mailAction('claim_all');
          if (!res.ok) this.showExitNotice(res.error || 'Không thể nhận tất cả quà.');
          else {
            this.showExitNotice(res.coinsAdded ? `Đã nhận tổng +${res.coinsAdded.toLocaleString('vi-VN')} Xu` : 'Đã nhận toàn bộ quà');
            await this.refreshMailbox();
          }
        })();
        break;
      }
      case 'mail-delete': {
        if (!id || !this.profileMgr) break;
        const pm = this.profileMgr;
        void (async () => {
          const res = await pm.mailAction('delete', id);
          if (!res.ok) this.showExitNotice(res.error || 'Không thể xóa thư.');
          else await this.refreshMailbox();
        })();
        break;
      }
      case 'mail-clear-read': {
        if (!this.profileMgr) break;
        const pm = this.profileMgr;
        void (async () => {
          await pm.mailAction('clear_read');
          await this.refreshMailbox();
        })();
        break;
      }
      case 'admin-send-mail': {
        if (!this.profileMgr || !this.isStrictAdmin()) break;
        const pm = this.profileMgr;
        const box = this.pane.querySelector<HTMLElement>('[data-admin-mail-form]');
        const target = box?.querySelector<HTMLInputElement>('[name="mailTarget"]')?.value.trim() || '*';
        const title = box?.querySelector<HTMLInputElement>('[name="mailTitle"]')?.value.trim() || '';
        const body = box?.querySelector<HTMLInputElement>('[name="mailBody"]')?.value.trim() || '';
        const coins = Number(box?.querySelector<HTMLInputElement>('[name="mailCoins"]')?.value || 0);
        void (async () => {
          const res = await pm.adminSendMail({ target, title, body, coins });
          if (!res.ok) this.showExitNotice(res.error || 'Gửi thư thất bại.');
          else {
            this.showExitNotice(target === '*' ? 'Đã gửi thư tới toàn bộ người chơi' : `Đã gửi thư tới ${target}`);
            const tInp = box?.querySelector<HTMLInputElement>('[name="mailTitle"]');
            const bInp = box?.querySelector<HTMLInputElement>('[name="mailBody"]');
            if (tInp) tInp.value = '';
            if (bInp) bInp.value = '';
            void this.refreshUnreadMailBadge();
          }
        })();
        break;
      }
      case 'admin-create-gc': {
        if (!this.profileMgr || !this.isStrictAdmin()) break;
        const pm = this.profileMgr;
        const box = this.pane.querySelector<HTMLElement>('[data-admin-gc-form]');
        const code = box?.querySelector<HTMLInputElement>('[name="gcCode"]')?.value.trim() || '';
        const coins = Number(box?.querySelector<HTMLInputElement>('[name="gcCoins"]')?.value || 0);
        const maxUses = Number(box?.querySelector<HTMLInputElement>('[name="gcMaxUses"]')?.value || 0);
        const expiresInDays = Number(box?.querySelector<HTMLInputElement>('[name="gcDays"]')?.value || 0);
        const note = box?.querySelector<HTMLInputElement>('[name="gcNote"]')?.value.trim() || '';
        void (async () => {
          const res = await pm.adminCreateGiftcode({ code, coins, maxUses, expiresInDays, note });
          if (!res.ok) this.showExitNotice(res.error || 'Tạo Giftcode thất bại.');
          else {
            this.showExitNotice(`Đã tạo Giftcode ${code.toUpperCase()}`);
            const cInp = box?.querySelector<HTMLInputElement>('[name="gcCode"]');
            if (cInp) cInp.value = '';
            await this.refreshAdminGiftcodes();
          }
        })();
        break;
      }
      case 'admin-gc-toggle': {
        if (!id || !this.profileMgr || !this.isStrictAdmin()) break;
        const pm = this.profileMgr;
        const curActive = Boolean(this.adminGiftcodes.find((g) => g.code === id)?.isActive);
        void (async () => {
          await pm.adminToggleGiftcode(id, !curActive);
          await this.refreshAdminGiftcodes();
        })();
        break;
      }
      case 'admin-gc-delete': {
        if (!id || !this.profileMgr || !this.isStrictAdmin()) break;
        const pm = this.profileMgr;
        void (async () => {
          await pm.adminDeleteGiftcode(id);
          await this.refreshAdminGiftcodes();
        })();
        break;
      }
      case 'friends-tab':
        if (id === 'friends' || id === 'requests' || id === 'recent' || id === 'search') {
          this.friendsTab = id;
          this.renderFriendsDialog();
        }
        break;
      case 'friends-refresh':
        void this.refreshFriendsData(true);
        break;
      case 'inspect-player':
        if (id) void this.openPlayerCard(id);
        break;
      case 'copy-my-handle':
      case 'copy-pcard-handle': {
        if (!id) break;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(id).then(
            () => this.showExitNotice(`Đã sao chép ${id}`),
            () => this.showExitNotice(`ID: ${id}`)
          );
        } else {
          this.showExitNotice(`ID: ${id}`);
        }
        break;
      }
      case 'pcard-friend-act': {
        if (!this.profileMgr || this.inspectBusy) break;
        const sep = id.indexOf(':');
        if (sep <= 0) break;
        const act = id.slice(0, sep) as 'request' | 'accept' | 'remove' | 'block' | 'unblock';
        const targetUid = id.slice(sep + 1);
        if (!targetUid) break;
        this.inspectBusy = true;
        void this.profileMgr
          .friendAction(targetUid, act)
          .then(async (res) => {
            if (!res.ok) {
              this.showExitNotice(res.error || 'Không thể thực hiện thao tác.');
              return;
            }
            if (act === 'request') {
              this.showExitNotice(res.relation === 'friends' ? 'Đã kết bạn' : 'Đã gửi lời mời kết bạn');
            } else if (act === 'accept') {
              this.setPendingFriendCount(Math.max(0, this.pendingFriendCount - 1));
              this.showExitNotice('Đã chấp nhận lời mời kết bạn');
            } else if (act === 'remove') {
              this.showExitNotice('Đã cập nhật danh sách bạn bè');
            } else if (act === 'block') {
              this.showExitNotice('Đã chặn người chơi này');
            } else if (act === 'unblock') {
              this.showExitNotice('Đã bỏ chặn người chơi');
            }
            if (this.dialog.open && this.dialog.querySelector('form#player-card-dialog')) {
              await this.openPlayerCard(targetUid, true);
            } else if (this.dialog.open && this.dialog.querySelector('form#friends-dialog')) {
              if (this.friendsTab === 'search' && this.friendsSearchQuery.trim().length >= 2) {
                this.scheduleFriendSearch(this.friendsSearchQuery);
              } else {
                await this.refreshFriendsData(true);
              }
            }
          })
          .finally(() => {
            this.inspectBusy = false;
          });
        break;
      }
      case 'pcard-invite-room': {
        if (!id || !this.room || this.room.isRanked) break;
        const res = this.cb.onSendFriendInvite?.({
          targetUid: id,
          kind: 'room',
          code: this.room.code,
        });
        if (res && !res.ok && res.error) {
          this.showExitNotice(res.error);
        }
        break;
      }
      case 'pcard-invite-duo': {
        const code = this.rankParty?.code || '';
        if (!id || !code) break;
        const res = this.cb.onSendFriendInvite?.({
          targetUid: id,
          kind: 'duo',
          code,
        });
        if (res && !res.ok && res.error) {
          this.showExitNotice(res.error);
        }
        break;
      }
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
      case 'toggle-cue': {
        this.showLobbyCue=!this.showLobbyCue;
        save('showLobbyCue',this.showLobbyCue?'1':'0');
        const toggle=this.pane.querySelector('.cue-toggle');
        if(toggle) toggle.outerHTML=this.cueToggle();
        icons(this.pane);
        if(this.page==='room' && this.seat>=0) this.cb.send({type:'lobby_cue',visible:this.showLobbyCue});
        if(this.page==='ranked-stage' && this.rankParty) this.cb.onPartyCue?.(this.showLobbyCue);
        this.refreshModels();
        break;
      }
      case 'wardrobe':this.selected=this.equipped; this.selectedCue=this.equippedCue; this.selectedCloth=this.equippedCloth; this.go('wardrobe'); break;
      case 'wardrobe-tab': {
        const nextTab = id === 'cloth' ? 'cloth' : id === 'cue' ? 'cue' : 'champion';
        if (this.wardrobeTab !== nextTab) {
          this.wardrobeTab = nextTab;
          if (this.page === 'wardrobe') {
            this.pane.innerHTML = this.screen();
            this.refreshModels();
            icons();
          }
        }
        break;
      }
      case 'try-cloth': {
        this.selectedCloth = normalizeClothId(id);
        this.updateWardrobeSelection(this.selectedCloth);
        break;
      }
      case 'unlock-cloth': {
        if (!this.profileMgr) break;
        const clothId = this.selectedCloth;
        this.busy = true;
        const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="unlock-cloth"]');
        if (btn) btn.disabled = true;
        void this.profileMgr
          .unlockCloth(clothId, true)
          .then((res) => {
            if (!res.ok) {
              this.showExitNotice(res.error || 'Không thể mở khóa nỉ bàn.');
            } else {
              this.equippedCloth = clothId;
              this.config.clothId = clothId;
              save('cloth', clothId);
              this.showExitNotice(`Đã mở khóa & trang bị ${CLOTHS[clothId].name}`);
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
      case 'equip-cloth': {
        if (this.profileMgr && !this.profileMgr.hasUnlockedCloth(this.selectedCloth)) {
          this.showExitNotice('Hãy dùng Xu để mở khóa mẫu nỉ bàn này trước.');
          break;
        }
        this.equippedCloth = this.selectedCloth;
        this.config.clothId = this.equippedCloth;
        save('cloth', this.equippedCloth);
        void this.profileMgr?.saveProfile({ selectedCloth: this.equippedCloth });
        this.showExitNotice(`Đã trang bị ${CLOTHS[this.equippedCloth].name}`);
        this.go('home');
        break;
      }
      case 'try-cue': {
        this.selectedCue = normalizeCueId(id);
        this.updateWardrobeSelection(this.selectedCue);
        break;
      }
      case 'unlock-cue': {
        if (!this.profileMgr) break;
        const cueId = this.selectedCue;
        this.busy = true;
        const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="unlock-cue"]');
        if (btn) btn.disabled = true;
        void this.profileMgr
          .unlockCue(cueId, true)
          .then((res) => {
            if (!res.ok) {
              this.showExitNotice(res.error || 'Không thể mở khóa cơ bida.');
            } else {
              this.equippedCue = cueId;
              this.config.p1Cue = cueId;
              save('cue', cueId);
              this.showExitNotice(`Đã mở khóa & trang bị ${CUES[cueId].name}`);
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
      case 'equip-cue': {
        if (this.profileMgr && !this.profileMgr.hasUnlockedCue(this.selectedCue)) {
          const rankReq = getCueRankRequirement(this.selectedCue);
          this.showExitNotice(
            rankReq
              ? `Đạt Rank ${rankReq.tierName} (${rankReq.minRankPoints} RP) để mở khóa cây cơ này.`
              : 'Hãy dùng Xu để mở khóa cây cơ này trước.'
          );
          break;
        }
        this.equippedCue = this.selectedCue;
        this.config.p1Cue = this.equippedCue;
        save('cue', this.equippedCue);
        void this.profileMgr?.saveProfile({ selectedCue: this.equippedCue });
        this.showExitNotice(`Đã trang bị ${CUES[this.equippedCue].name}`);
        this.go('home');
        break;
      }
      case 'try': {
        this.selected=id as ChampionId;
        this.updateWardrobeSelection(this.selected);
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
      case 'room-kick-seat': {
        const seatIdx = Number(id);
        if (Number.isInteger(seatIdx) && seatIdx > 0 && this.seat === 0 && !this.room?.isRanked) {
          this.cb.onKickRoomSeat?.(seatIdx);
        }
        break;
      }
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
      case 'admin-tab':
        if (id === 'users' || id === 'shop' || id === 'rooms' || id === 'mail') {
          this.adminTab = id;
          const scroller = this.pane.querySelector<HTMLElement>('.admin-scroll');
          if (scroller) scroller.scrollTop = 0;
          this.renderAdminPanel();
          if (id === 'mail') void this.refreshAdminGiftcodes();
        }
        break;
      case 'admin-shop-preset': {
        if (!this.isStrictAdmin()) break;
        const pct = Math.max(0, Math.min(100, Math.round(Number(id) || 0)));
        const draft = this.ensureAdminShopDraft();
        for (const cid of champions) {
          if (FREE_CHAMPIONS.includes(cid)) continue;
          draft.champions[cid].discountPct = pct;
          draft.champions[cid].finalPrice = computeFinalShopPrice(draft.champions[cid].basePrice, pct);
        }
        for (const cueId of CUE_IDS) {
          if (FREE_CUES.includes(cueId) || getCueRankRequirement(cueId)) continue;
          draft.cues[cueId].discountPct = pct;
          draft.cues[cueId].finalPrice = computeFinalShopPrice(draft.cues[cueId].basePrice, pct);
        }
        for (const clothId of CLOTH_IDS) {
          if (FREE_CLOTHS.includes(clothId)) continue;
          draft.cloths[clothId].discountPct = pct;
          draft.cloths[clothId].finalPrice = computeFinalShopPrice(draft.cloths[clothId].basePrice, pct);
        }
        this.adminShopDirty = true;
        this.renderAdminShop();
        break;
      }
      case 'admin-shop-reset': {
        if (!this.isStrictAdmin()) break;
        this.adminShopDraft = buildDefaultShopCatalog();
        this.adminShopDirty = true;
        this.renderAdminShop();
        break;
      }
      case 'admin-shop-save': {
        if (!this.isStrictAdmin() || !this.profileMgr) break;
        const draft = this.ensureAdminShopDraft();
        this.busy = true;
        const saveBtn = this.pane.querySelector<HTMLButtonElement>('[data-do="admin-shop-save"]');
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Đang lưu…';
        }
        void this.profileMgr
          .adminUpdateShopCatalog(draft)
          .then((res) => {
            if (res.ok && res.shopCatalog) {
              this.adminShopDraft = normalizeShopCatalog(res.shopCatalog);
              this.adminShopDirty = false;
              if (this.adminOverview) this.adminOverview.shopCatalog = this.adminShopDraft;
              this.showExitNotice('Đã lưu bảng giá và đồng bộ toàn máy chủ');
              this.renderAdminPanel();
            } else {
              this.showExitNotice(res.error || 'Không thể lưu bảng giá.');
              if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.textContent = 'Lưu thay đổi giá';
              }
            }
          })
          .finally(() => {
            this.busy = false;
          });
        break;
      }
      case 'admin-refresh':
        this.adminShopDirty = false;
        void this.refreshAdminOverview();
        break;
      case 'admin-toggle-discord': {
        if (!this.isStrictAdmin() || !this.profileMgr) break;
        const cur = this.adminOverview?.discordWebhook;
        const nextEnabled = cur ? !cur.enabled : false;
        this.busy = true;
        const btn = this.pane.querySelector<HTMLButtonElement>('[data-admin-discord-btn]');
        if (btn) btn.disabled = true;
        void this.profileMgr
          .adminSetDiscordWebhookEnabled(nextEnabled)
          .then((res) => {
            if (res.ok && res.discordWebhook) {
              if (this.adminOverview) {
                this.adminOverview.discordWebhook = res.discordWebhook;
              }
              this.showExitNotice(
                res.discordWebhook.enabled
                  ? 'Đã bật đẩy lời mời phòng về Discord'
                  : 'Đã tạm tắt đẩy lời mời phòng về Discord'
              );
              this.renderAdminPanel();
            } else {
              this.showExitNotice(res.error || 'Không thể cập nhật Discord Webhook.');
            }
          })
          .finally(() => {
            this.busy = false;
            if (btn) btn.disabled = false;
          });
        break;
      }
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
          this.equippedCue=normalizeCueId(user.selectedCue);
          this.selectedCue=this.equippedCue;
          this.equippedCloth=normalizeClothId(user.selectedCloth);
          this.selectedCloth=this.equippedCloth;
          this.config.p1Name=this.nick;
          this.config.p1Champion=this.equipped;
          this.config.p1Cue=this.equippedCue;
          this.config.clothId=this.equippedCloth;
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
        else this.open('view','Luật bàn',`<p>${modes[this.room!.gameMode]} · ${this.room!.maxPlayers} chỗ · ${assists[this.room!.assistLevel]}${carom(this.room!.gameMode)?' · '+this.room!.targetScore+' điểm':''} · ${this.room!.isRanked || this.room!.chalkEnabled !== false ? 'Có tẹt cơ' : 'Không tẹt cơ'}</p>`,'Đóng');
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
        const cleanBio = value('bio').replace(/[\r\n\t<>&"]/g, '').trim().slice(0, 60);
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
          const res = await this.profileMgr?.saveProfile({
            displayName: this.nick,
            selectedChampion: this.equipped,
            bio: cleanBio,
          });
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
        Object.assign(this.config,{gameMode,mapId,assistLevel,autoChalk:this.config.matchMode==='practice',targetScore:validScore,aiDifficulty:value('level')||'medium',
          p1Name:this.nick,p1Champion:this.equipped,p1Cue:this.equippedCue,p1RankPoints:this.profile.rankPoints,seats:undefined});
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
      case 'giftcode-dialog': {
        const rawCode = value('giftcode').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        if (rawCode.length < 3) {
          this.setFormError(form, 'Vui lòng nhập mã Giftcode hợp lệ (3–24 ký tự).', ['giftcode']);
          return;
        }
        if (!this.profileMgr) return;
        const okEl = form.querySelector<HTMLElement>('[data-giftcode-ok]');
        if (okEl) okEl.hidden = true;
        this.setFormError(form, '');
        const submitBtn = form.querySelector<HTMLButtonElement>('button.gold');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await this.profileMgr.redeemGiftcode(rawCode);
          if (!res.ok) {
            this.setFormError(form, res.error || 'Mã Giftcode không hợp lệ.', ['giftcode']);
            return;
          }
          const parts: string[] = [];
          if (res.coinsAdded && res.coinsAdded > 0) parts.push(`+${res.coinsAdded.toLocaleString('vi-VN')} Xu`);
          if (res.itemUnlocked) parts.push(`mở khóa ${res.itemUnlocked.split(':')[1] || res.itemUnlocked}`);
          const msg = parts.length > 0 ? `Đổi mã ${res.code} thành công: ${parts.join(' · ')}` : `Đổi mã ${res.code} thành công`;
          if (okEl) {
            okEl.textContent = msg;
            okEl.hidden = false;
          }
          const inp = form.querySelector<HTMLInputElement>('input[name="giftcode"]');
          if (inp) inp.value = '';
          this.showExitNotice(msg);
        } finally {
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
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
        const chalkEnabled = data.has('chalkEnabled');
        this.config.autoChalk = !chalkEnabled;
        this.dialog.close();
        this.cb.onPreviewMap?.(mapId);
        this.cb.send({type:'table_settings',gameMode,mapId,maxPlayers,assistLevel,targetScore:validScore,chalkEnabled});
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
          const chalkEnabled = data.has('chalkEnabled');
          this.config.autoChalk = !chalkEnabled;
          const room = await this.cb.onCreateOnlineRoom({
            gameMode,
            mapId,
            maxPlayers,
            assistLevel,
            targetScore: validScore,
            chalkEnabled,
            hostName: this.nick,
            hostChampion: this.equipped,
            hostCue: this.equippedCue,
            hostCloth: this.equippedCloth,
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
      cfg.clothId = cfg.isRanked
        ? DEFAULT_CLOTH_ID
        : cfg.matchMode === 'online' && this.room
        ? normalizeClothId(this.room.clothId)
        : this.equippedCloth;
      await this.cb.onStartMatch(cfg);
    } catch { this.showExitNotice('Không thể bắt đầu. Hãy thử lại.'); }
    finally {this.busy=false; this.updateAction();}
  }
  private async join(code:string,password='',activeForm?:HTMLFormElement,spectate=false,claimInviteGrant=false): Promise<boolean> {
    this.busy=true;
    try {
      const res=await this.cb.onJoinOnlineRoom(code,password,spectate,claimInviteGrant);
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
    const seats: Seat[] = [{name:room.hostName,champion:room.hostChampion,cue:seat===0?this.equippedCue:'classic',ready:true,rankPoints:seat===0?this.profile.rankPoints:undefined}];
    if (seat > 0) seats.push({...this.profile,ready:false});
    this.setTable({type:'table_state',seat,spectator:seat<0,room,seats},false);
  }
  setTable(state:TableState,managed=true) {
    const {seat,seats,room}=state;
    if(managed && seat>=0 && seats[seat] && (seats[seat].showCue!==false)!==this.showLobbyCue && this.visible)
      this.cb.send({type:'lobby_cue',visible:this.showLobbyCue});
    this.serverTable=managed;
    this.room=room;this.seat=seat;this.seats=seats;
    this.spectator = Boolean(state.spectator || seat < 0);
    this.spectators = state.spectators ?? [];
    Object.assign(this.config,{matchMode:'online',gameMode:room.gameMode,assistLevel:room.assistLevel,
      targetScore:room.targetScore,roomName:room.name,seats,
      mapId:normalizeMapId(room.mapId),
      clothId:room.isRanked ? DEFAULT_CLOTH_ID : normalizeClothId(room.clothId),
      isRanked:Boolean(room.isRanked),teamSize:room.teamSize === 2 ? 2 : 1,
      autoChalk: room.isRanked ? false : room.chalkEnabled === false,
      p1Name:seats[0]?.name || room.hostName,p1Champion:seats[0]?.champion || room.hostChampion,
      p1Cue:normalizeCueId(seats[0]?.cue),
      p1RankPoints:seats[0]?.rankPoints,
      p2Name:seats[1]?.name || 'AI',p2Champion:seats[1]?.champion || 'ekko',
      p2Cue:normalizeCueId(seats[1]?.cue)});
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
      if (!s) {
        const plusAct = this.profileMgr?.isAuthenticated() ? 'friends' : 'copy';
        const plusTitle = this.profileMgr?.isAuthenticated() ? 'Mời bạn bè hoặc sao chép link bàn' : 'Sao chép link mời bạn';
        return `<div><button aria-label="${plusTitle}" title="${plusTitle}" data-do="${plusAct}">${icon('plus')}</button></div>`;
      }
      const frame = this.rankSeatFrameAttrs(s.rankPoints);
      const teamTag = isTeam2v2
        ? `<small class="seat-team-tag ${i % 2 === 0 ? 'is-a' : 'is-b'}">${i % 2 === 0 ? 'Đội A' : 'Đội B'}</small>`
        : !i
        ? '<small class="seat-host-tag">Chủ bàn</small>'
        : s.ready
        ? icon('check')
        : '';
      const rpTag = typeof s.rankPoints === 'number'
        ? `<span class="seat-rank-mini">${renderRankBadgeSVG(s.rankPoints, { size: 18, animated: false })} <span>${getRankTier(s.rankPoints).name}</span></span>`
        : '';
      const seatLabel = s.userId
        ? this.renderInspectablePlayer(s.name, s.userId, s.isAdmin)
        : this.renderNameWithCrown(s.name, s.isAdmin);
      const kickBtn =
        !isRanked && !this.spectator && this.seat === 0 && i > 0
          ? `<button type="button" class="seat-kick-btn" data-do="room-kick-seat" data-id="${i}" title="Mời ${esc(s.name)} khỏi phòng (khóa 30s)" aria-label="Mời ${esc(s.name)} khỏi phòng">${icon('x')}</button>`
          : '';
      return `<div><span class="${frame.cls}" style="${frame.style}">${teamTag}<span class="seat-name" title="${esc(s.name)}">${seatLabel}</span><em class="seat-voice-ind" data-voice-seat-ind="${i}" hidden>${icon('mic')}</em>${rpTag}${kickBtn}</span></div>`;
    }).join('');
    const specCount = this.spectators.length;
    const mapId = normalizeMapId(room.mapId);
    const mapLabel = MAP_LABELS[mapId];
    const canPickMap = !isRanked && !this.spectator && this.seat === 0;
    this.pane.querySelector('.summary')!.textContent =
      `${isRanked ? (isTeam2v2 ? 'RANK 2v2 · ' : 'RANK 1v1 · ') : ''}${modes[room.gameMode]}${canPickMap ? '' : ' · ' + mapLabel} · ${this.seats.length}/${n}`;
    const mapSel = this.pane.querySelector<HTMLSelectElement>('[data-room-map-select]');
    if (mapSel) {
      mapSel.hidden = !canPickMap;
      if (mapSel.value !== mapId) mapSel.value = mapId;
    }
    const specStrip = this.pane.querySelector<HTMLElement>('.spectator-strip');
    if (specStrip) {
      if (specCount > 0) {
        const names = this.spectators
          .map((s) => (s.userId ? this.renderInspectablePlayer(s.name, s.userId, s.isAdmin) : this.renderNameWithCrown(s.name, s.isAdmin)))
          .join(', ');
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
      this.pane.querySelector('footer > small')!.textContent =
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
      this.pane.querySelector('footer > small')!.textContent = statusText;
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
    this.pane.querySelector('footer > small')!.textContent=reason;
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
  leaveFromMatch() {
    this.visible = true;
    this.root.hidden = false;
    this.cb.onPresenceStateChange?.({ inMatch: false });
    this.leave();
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
  playGesture(seat:number,id:EmoteId, idleSinceMs?:number) {
    if (idleSinceMs && this.seats[seat]) {
      this.seats[seat].idleSinceMs = idleSinceMs;
      if (seat === this.seat) return; // The sender already started locally.
    }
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
    const columns = '<div class="room-columns"><span>Tên bàn</span><span>Chủ bàn</span><span>Loại bàn</span><span>Người chơi</span><span>Trạng thái</span></div>';
    list.innerHTML=(rooms.length ? columns : '') + rooms.map(r=>{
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
