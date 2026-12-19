import './menu.css';
import { ArrowLeft, Check, ChevronDown, ChevronUp, Copy, Crown, Eye, Globe, Lock, LogOut, MessageCircle, Plus, RefreshCw, Send, Settings, Smile, User, X, createIcons } from 'lucide';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import type { WorldChatMessage } from '../network/MultiplayerManager';
import type { ProfileManager, UserProfile } from '../network/ProfileManager';
import { CHAMPIONS, EMOTES, isAdminAccount, type EmoteId, type ChampionId, type GameMode, type MatchConfig, type NetPacket,
  type RoomCreateOptions, type RoomListing, type Seat, type SpectatorProfile, type TableState } from '../types/game';
import { ChampionPreview3D } from './ChampionPreview3D';

interface MenuCallbacks {
  onStartMatch: (config:MatchConfig) => Promise<void>;
  onFetchPublicRooms: (filter:string) => Promise<{rooms:RoomListing[]; backendOnline:boolean}>;
  onFetchRoomInfo?: (code:string) => Promise<RoomListing | null>;
  onCreateOnlineRoom: (opts:RoomCreateOptions) => Promise<RoomListing>;
  onJoinOnlineRoom: (code:string,password?:string,spectate?:boolean) => Promise<{ok:boolean;error?:string;room?:RoomListing;spectate?:boolean}>;
  onLeaveOnlineRoom: () => void;
  onSetLobbyWatch: (active:boolean) => void;
  isLobbyStreamLive: () => boolean;
  onPresenceStateChange?: (patch: { userId?: string; inMatch?: boolean }) => void;
  onSendWorldChat?: (sender: string, text: string) => { ok: boolean; error?: string };
  onSendWorldInvite?: (opts: {
    code: string;
    roomName: string;
    hostName: string;
    gameMode: GameMode;
    players: number;
    maxPlayers: number;
    hasPassword: boolean;
  }) => { ok: boolean; waitSec?: number; error?: string };
  send: (packet:NetPacket) => void;
  mute: (value:boolean) => void;
}
type Page = 'auth'|'home'|'wardrobe'|'profile'|'settings'|'offline'|'setup'|'online'|'room';
const modes = {pool8:'8 bi',pool9:'9 bi',libre:'Líp',carom3c:'3 băng'};
const assists = {short:'Ngắn',full:'Đầy đủ',realistic:'Không tia'};
const champions = Object.keys(CHAMPIONS) as ChampionId[];
const carom = (mode:GameMode) => mode === 'libre' || mode === 'carom3c';
const esc = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icon = (name:string) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const icons = () => createIcons({icons:{ArrowLeft,Check,ChevronDown,ChevronUp,Copy,Crown,Eye,Globe,Lock,LogOut,MessageCircle,Plus,RefreshCw,Send,Settings,Smile,User,X}});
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
  private equipped = champions.find(c=>c===get('champ')) ?? 'braum';
  private selected = this.equipped;
  private nick = get('nick') || 'Cơ thủ';
  private muted = get('muted') === '1';
  private reduced = get('motion') ? get('motion') === 'off' : matchMedia('(prefers-reduced-motion: reduce)').matches;
  private rooms:RoomListing[] = [];
  private filter = 'all';
  private search = '';
  private loading = false;
  private room?: RoomListing;
  private roomMessages: Array<{ sender: string; text: string }> = [];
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
  private worldInviteToast!: HTMLElement;
  private worldMessages: WorldChatMessage[] = [];
  private worldChatCollapsed =
    get('wchat_collapsed') === '1' ||
    (get('wchat_collapsed') === '' && typeof window !== 'undefined' && window.innerHeight <= 540);
  private roomChatOpen = false;
  private chatChannel: 'world' | 'room' = 'world';
  private worldUnread = 0;
  private roomUnread = 0;
  private worldHintTimer = 0;
  private inviteToastTimer = 0;
  seat = 0;
  spectator = false;
  config:MatchConfig = {
    gameMode:'pool8',matchMode:'online',aiDifficulty:'medium',assistLevel:'short',
    strokeStyle:'pullRelease',autoChalk:false,p1Champion:this.equipped,p2Champion:'ekko',
    p1Name:this.nick,p2Name:'AI',targetScore:12,
  };

  constructor(private root:HTMLElement, assets:LoadedGameAssets, private cb:MenuCallbacks, code='', private profileMgr?: ProfileManager) {
    this.pendingRoomCode = code;
    root.innerHTML = `<div class="club"><canvas class="cast"></canvas><main></main>
      <aside class="wchat-dock" data-wchat-dock hidden></aside>
      <aside class="winv-toast" data-winv-toast role="status" aria-live="polite" hidden></aside>
      <dialog aria-labelledby="panel-title"></dialog><output role="status"></output></div>`;
    this.worldChatDock = root.querySelector('[data-wchat-dock]')!;
    this.worldInviteToast = root.querySelector('[data-winv-toast]')!;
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
        userId: authedNow && initial.authProvider !== 'guest' ? initial.id : '',
        inMatch: false,
      });
    } else {
      this.cb.onPresenceStateChange?.({ inMatch: false });
    }
    this.preview = new ChampionPreview3D(root.querySelector('canvas')!,assets);
    this.preview.reduced = this.reduced;
    this.cb.mute(this.muted);
    this.pane = root.querySelector('main')!;
    this.toast = root.querySelector('output')!;
    this.dialog = root.querySelector('dialog')!;
    root.onclick = e => {
      const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-do]');
      if (button && !button.disabled) this.action(button.dataset.do!,button.dataset.id || '');
    };
    root.onsubmit = e => {
      e.preventDefault();
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      void this.submit(e.target as HTMLFormElement, submitter);
    };
    root.onchange = e => this.changed(e.target as HTMLSelectElement);
    root.oninput = e => {
      const input = e.target as HTMLInputElement;
      if (!(input instanceof HTMLInputElement)) return;
      if (input.name==='search') { this.search=input.value; this.rows(); }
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
      if (!['ArrowDown','ArrowUp'].includes(e.key) || !['home','offline'].includes(this.page)) return;
      const buttons = [...this.pane.querySelectorAll<HTMLButtonElement>('nav button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
      e.preventDefault();
    });
    const authed = this.profileMgr ? this.profileMgr.isAuthenticated() : true;
    if (!authed) {
      this.go('auth');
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
  get profile() { return {name:this.nick,champion:this.equipped}; }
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
    this.root.hidden = true;
    this.preview.hide();
    this.watch(false);
    this.cb.onPresenceStateChange?.({ inMatch: true });
  }
  private renderNameWithCrown(name: string, username?: string | null): string {
    const crown = isAdminAccount(name, username)
      ? `<span class="admin-crown" title="Admin">${icon('crown')}</span>`
      : '';
    return `${crown}${esc(name)}`;
  }
  private isDockExpanded(): boolean {
    return this.page === 'room' ? this.roomChatOpen : !this.worldChatCollapsed;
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
          <input name="wchat" maxlength="140" autocomplete="off" placeholder="Nhắn kênh thế giới…">
          <button type="submit" class="wchat-send" aria-label="Gửi tin nhắn">${icon('send')}</button>
        </form>
        <small class="wchat-hint" data-wchat-hint hidden></small>
      </div>
    `;
    this.syncWorldChatVisibility();
  }
  private syncWorldChatVisibility() {
    const isHome = this.visible && this.page === 'home';
    const isRoom = this.visible && this.page === 'room';
    if (isHome) {
      this.chatChannel = 'world';
    }
    const showDock = isHome || (isRoom && this.roomChatOpen);
    const expanded = this.isDockExpanded();

    this.worldChatDock.hidden = !showDock;
    this.worldChatDock.classList.toggle('is-room-mode', isRoom);
    this.worldChatDock.classList.toggle('is-collapsed', !expanded);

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
    const input = this.worldChatDock.querySelector<HTMLInputElement>('input[name="wchat"]');

    if (head) head.setAttribute('aria-expanded', String(expanded));
    if (headLabel) headLabel.textContent = isRoom ? 'Trò chuyện' : 'Kênh thế giới';
    if (headIcon) headIcon.innerHTML = icon(isRoom ? 'message-circle' : 'globe');
    if (body) body.hidden = !expanded;
    if (chev) chev.innerHTML = icon(isRoom ? 'x' : expanded ? 'chevron-down' : 'chevron-up');
    if (input) {
      input.placeholder =
        isRoom && this.chatChannel === 'room' ? 'Nhắn trong phòng chờ…' : 'Nhắn kênh thế giới…';
    }

    if (showDock && expanded) {
      if (this.chatChannel === 'room') {
        this.roomUnread = 0;
      } else {
        this.worldUnread = 0;
      }
    }

    this.renderWorldChatList();
    icons();

    if (!this.visible || this.page === 'auth' || this.page === 'room') {
      this.dismissWorldInvite();
    }
  }
  private toggleWorldChat() {
    if (this.page === 'room') {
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
      const totalRoomUnread = this.roomUnread + this.worldUnread;
      if (this.page === 'room' && !this.roomChatOpen && totalRoomUnread > 0) {
        roomFooterBadge.textContent = totalRoomUnread > 9 ? '9+' : String(totalRoomUnread);
        roomFooterBadge.hidden = false;
      } else {
        roomFooterBadge.hidden = true;
      }
    }
    const roomFooterBtn = this.pane?.querySelector<HTMLButtonElement>('button[data-do="chat"]');
    if (roomFooterBtn) {
      roomFooterBtn.classList.toggle('is-active', this.page === 'room' && this.roomChatOpen);
    }
  }
  setWorldChatNotice(errorText: string) {
    if (!this.visible) return;
    if ((this.page === 'home' && !this.worldChatCollapsed) || (this.page === 'room' && this.roomChatOpen)) {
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
  setWorldChatHistory(messages: WorldChatMessage[]) {
    this.worldMessages = messages.slice(-28);
    this.renderWorldChatList();
    icons();
  }
  appendWorldChatMessage(message: WorldChatMessage, isSelf = false) {
    if (!message || !message.id) return;
    if (!this.worldMessages.some((m) => m.id === message.id)) {
      this.worldMessages.push(message);
      if (this.worldMessages.length > 28) {
        this.worldMessages.splice(0, this.worldMessages.length - 28);
      }
    }
    const activelyViewingWorld =
      this.visible &&
      ((this.page === 'home' && !this.worldChatCollapsed) ||
        (this.page === 'room' && this.roomChatOpen && this.chatChannel === 'world'));
    if (!activelyViewingWorld) {
      if (!isSelf) this.worldUnread = Math.min(99, this.worldUnread + 1);
    } else {
      this.worldUnread = 0;
    }
    this.renderWorldChatList();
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
  private renderWorldChatList() {
    const list = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-list]');
    const snippet = this.worldChatDock?.querySelector<HTMLElement>('[data-wchat-snippet]');
    this.syncWorldChatBadge();
    const last = this.worldMessages[this.worldMessages.length - 1];
    if (snippet) {
      if (last) {
        const previewText =
          last.kind === 'invite' && last.invite
            ? `${last.sender} mời bàn ${last.invite.roomName}`
            : `${last.sender}: ${last.text}`;
        snippet.textContent = previewText;
      } else {
        snippet.textContent = 'Nhấn để mở trò chuyện';
      }
    }
    if (!list) return;

    const showingRoom = this.page === 'room' && this.chatChannel === 'room';
    if (showingRoom) {
      if (this.roomMessages.length === 0) {
        list.innerHTML = `<p class="wchat-empty">Chưa có tin nhắn trong phòng chờ.</p>`;
        return;
      }
      list.innerHTML = this.roomMessages
        .map(
          (m) =>
            `<div class="wchat-row"><span class="wchat-line"><b>${this.renderNameWithCrown(m.sender)}</b>: ${esc(m.text)}</span></div>`
        )
        .join('');
      list.scrollTop = list.scrollHeight;
      return;
    }

    if (this.worldMessages.length === 0) {
      list.innerHTML = `<p class="wchat-empty">Chưa có tin nhắn trên kênh thế giới.</p>`;
      return;
    }
    const currentRoomCode = this.room?.code || '';
    list.innerHTML = this.worldMessages
      .map((m) => {
        if (m.kind === 'invite' && m.invite) {
          const inv = m.invite;
          const modeLabel = modes[inv.gameMode] || inv.gameMode;
          const canQuickJoin = this.page !== 'room' || inv.code !== currentRoomCode;
          return `<div class="wchat-row is-invite">
            <span class="wchat-line"><b>${this.renderNameWithCrown(m.sender)}</b> mời bàn <em>${esc(inv.roomName)}</em> <small>(${esc(modeLabel)} · ${inv.players}/${inv.maxPlayers})</small></span>
            ${canQuickJoin ? `<button type="button" class="wchat-join" data-do="accept-invite" data-id="${esc(inv.code)}">Vào</button>` : ''}
          </div>`;
        }
        return `<div class="wchat-row"><span class="wchat-line"><b>${this.renderNameWithCrown(m.sender)}</b>: ${esc(m.text)}</span></div>`;
      })
      .join('');
    list.scrollTop = list.scrollHeight;
  }
  private showWorldInvitePopup(msg: WorldChatMessage) {
    const inv = msg.invite;
    if (!inv || !this.visible || this.page === 'auth' || this.page === 'room') return;
    window.clearTimeout(this.inviteToastTimer);
    const modeLabel = modes[inv.gameMode] || inv.gameMode;
    this.worldInviteToast.hidden = false;
    this.worldInviteToast.innerHTML = `
      <div class="winv-head">
        <span class="winv-label">${icon('globe')}<span>Lời mời kênh thế giới</span></span>
        <button type="button" class="winv-close" data-do="dismiss-invite" aria-label="Đóng thông báo">${icon('x')}</button>
      </div>
      <p class="winv-body"><strong>${this.renderNameWithCrown(msg.sender)}</strong> mời vào bàn <b>${esc(inv.roomName)}</b></p>
      <div class="winv-foot">
        <span class="winv-meta">${esc(modeLabel)} · ${inv.players}/${inv.maxPlayers}${inv.hasPassword ? ' · Có mật khẩu' : ''}</span>
        <button type="button" class="gold winv-cta" data-do="accept-invite" data-id="${esc(inv.code)}">Vào bàn</button>
      </div>
      <span class="winv-timer" aria-hidden="true"><i></i></span>
    `;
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
    this.dialog.close();
    this.preview.clearGestures();
    const prevPage = this.page;
    this.page=page;
    if (page === 'room' && prevPage !== 'room') {
      this.chatChannel = 'room';
    }
    this.root.firstElementChild!.setAttribute('data-page',page);
    this.root.classList.toggle('still',this.reduced);
    this.pane.scrollTop=0;
    this.pane.innerHTML=this.screen();
    if (page==='online') this.rows();
    if (page==='profile' || page==='auth') this.mountGoogleAuthIfNeeded();
    this.watch(page==='online');
    this.syncWorldChatVisibility();
    this.refreshModels();
    icons();
  }
  private enterAfterAuth() {
    this.authError = '';
    const roomCode = this.pendingRoomCode;
    this.pendingRoomCode = '';
    if (roomCode) {
      this.go('online');
      void this.promptJoinRoom(roomCode);
    } else {
      this.go('home');
    }
  }
  private onProfileSynced(u: UserProfile, authed = this.profileMgr?.isAuthenticated() ?? true) {
    this.cb.onPresenceStateChange?.({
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
      const pill = this.pane.querySelector<HTMLElement>('[data-account-pill]');
      if (pill) {
        pill.outerHTML = this.accountPill();
        icons();
      }
      if (champChanged) this.refreshModels();
    } else if (this.page === 'profile') {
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
  private googleMarkSvg() {
    return `<svg class="google-g" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.03H12z"/>
      <path fill="#34A853" d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2l-3.41 2.64C4.57 19.74 8.01 22 12 22z"/>
      <path fill="#FBBC05" d="M6.3 13.75A5.98 5.98 0 0 1 5.98 12c0-.61.11-1.2.32-1.75L2.89 7.61A9.98 9.98 0 0 0 2 12c0 1.61.39 3.13 1.08 4.39l3.22-2.64z"/>
      <path fill="#4285F4" d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 2.99 14.75 2 12 2 8.01 2 4.57 4.26 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"/>
    </svg>`;
  }
  private accountPill() {
    const u = this.profileMgr?.getProfile();
    const isGoogle = u?.authProvider === 'google';
    const isAdmin = isAdminAccount(this.nick, u?.username);
    const avatar = u?.avatarUrl
      ? `<img class="acct-avatar" src="${esc(u.avatarUrl)}" alt="" referrerpolicy="no-referrer">`
      : icon('user');
    const sub = isAdmin ? 'Admin' : isGoogle ? 'Google' : 'Hồ sơ';
    return `<button type="button" class="account-pill ${isAdmin ? 'is-admin' : ''}" data-do="profile" data-account-pill aria-label="Hồ sơ tài khoản">
      ${avatar}<span class="acct-name">${this.renderNameWithCrown(this.nick, u?.username)}</span><small class="acct-tag">${sub}</small></button>`;
  }
  private refreshModels() {
    const page = this.page;
    const version = ++this.modelVersion;
    const show = ['home','wardrobe','profile','offline','settings','setup','room'].includes(page);
    if (!show) {
      this.preview.hide();
      return;
    }
    this.preview.active = true;
    this.modelsReady = false;
    const ids = page==='room' ? this.seats.map(s=>s.champion) : [page==='wardrobe'?this.selected:this.equipped];
    const btn = this.pane.querySelector<HTMLButtonElement>('[data-do="equip"]');
    if (btn) btn.disabled=true;
    this.preview.show(ids,page==='room'?this.room?.maxPlayers:1).then(()=>{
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
        </section>`;
      }
      case 'home': return `<section class="front">
        <div class="front-brand">
          <h1 aria-label="Gitro">GITRO</h1>
          ${this.presencePill()}
        </div>
        <nav><button data-do="online">Online</button><button data-do="offline">Offline</button>
        <button data-do="wardrobe">Nhân vật</button><button data-do="settings">Cài đặt</button></nav>
        ${this.accountPill()}
        </section>`;
      case 'profile': {
        const u = this.profileMgr?.getProfile();
        const matches = u?.matchesPlayed ?? 0;
        const wins = u?.wins ?? 0;
        const highRun = u?.highRun ?? 0;
        const winRate = matches > 0 ? `${Math.round((wins / matches) * 100)}%` : '—';
        const isGoogle = u?.authProvider === 'google';
        const synced = this.profileMgr?.isServerBacked() ?? false;
        const restrictedWebView = this.profileMgr?.isRestrictedInAppWebView() ?? false;
        const hasGoogleId = Boolean(this.profileMgr?.getGoogleClientId());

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
          const adminLabel = isAdminAccount(this.nick, u.username) ? ' · Quản trị viên (Admin)' : '';
          authBlock = `<div class="profile-auth">
            <div class="auth-row">${icon('user')}<div><strong>${isAdminAccount(this.nick, u.username) ? `<span class="admin-crown">${icon('crown')}</span>` : ''}@${esc(u.username || u.displayName)}</strong><small>${synced ? 'Tài khoản Gitro · Đã đồng bộ máy chủ' : 'Tài khoản Gitro'}${adminLabel}</small></div></div>
            <button type="button" class="ghost-btn" data-do="logout">${icon('log-out')} Đăng xuất</button>
          </div>`;
        } else {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
            <div class="profile-google-locked">
              <span class="google-btn-main">${this.googleMarkSvg()}<span>Liên kết Google</span></span>
              <span class="coming-soon-badge">Coming soon</span>
            </div>
          </div>`;
        }

        return `${this.head('Hồ sơ')}<form id="profile" class="controls profile-panel" novalidate>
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
      case 'wardrobe':return `${this.head('Nhân vật')}<section class="choices">
        <div class="faces">${champions.map(id=>`<button data-do="try" data-id="${id}" aria-pressed="${id===this.selected}">
        <img data-face="${id}" alt=""><span>${CHAMPIONS[id].name}</span></button>`).join('')}</div>
        <button class="gold" data-do="equip">Chọn</button></section>`;
      case 'settings':return `${this.head('Cài đặt')}<form id="settings" class="controls" novalidate>
        <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22"></label>
        <label>Âm thanh<input type="checkbox" name="sound" ${this.muted?'':'checked'}></label>
        <label>Giảm chuyển động<input type="checkbox" name="motion" ${this.reduced?'checked':''}></label>
        <p class="form-error" data-form-error role="alert" hidden></p>
        <button class="gold">Lưu</button></form>`;
      case 'setup':return `${this.head(cfg.matchMode==='ai'?'Đấu với AI':'Tập luyện')}
        <form class="controls" id="setup" novalidate>
        <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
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
      case 'room':return `<section class="stage">${this.head(esc(this.room!.name))}
        <div class="stage-tools"><span class="summary"></span>
        <button type="button" data-do="invite-world" data-world-invite-btn hidden>${icon('globe')} <span>Mời thế giới</span></button>
        <button data-do="copy">#${esc(this.room!.code)} ${icon('copy')}</button>
        <button data-do="rules" aria-label="Cài đặt bàn">${icon('settings')}</button></div>
        <div class="spectator-strip" hidden></div>
        <div class="seats"></div><footer><button type="button" class="room-chat-btn" data-do="chat" aria-label="Trò chuyện">${icon('message-circle')}<b class="wchat-badge is-btn-badge" data-room-chat-btn-badge hidden>0</b></button>
        <button data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
        <small></small><button class="gold" data-do="play"></button></footer></section>`;
    }
  }
  private rules(cfg:Pick<MatchConfig,'gameMode'|'targetScore'|'assistLevel'>) {
    return `<label>Tia ngắm<select name="assist">${options(assists,cfg.assistLevel)}</select></label>
      <label class="points" ${carom(cfg.gameMode)?'':'hidden'}>Điểm thắng<input type="text" inputmode="numeric" name="score" maxlength="2" value="${cfg.targetScore}"></label>`;
  }
  private back() {
    if(this.busy || this.page==='auth') return;
    if(this.page==='room') {
      this.open(
        'leave',
        this.seat===0 ? 'Đóng bàn cho tất cả?' : this.spectator ? 'Rời chế độ khán giả?' : 'Rời bàn?',
        '',
        this.seat===0 ? 'Đóng bàn' : 'Rời bàn'
      );
    } else this.go(this.page==='setup'?'offline':'home');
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
  private changed(input:HTMLSelectElement | HTMLInputElement) {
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
      case 'toggle-wchat':this.toggleWorldChat(); break;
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
      case 'try':
        this.selected=id as ChampionId;
        this.pane.querySelectorAll<HTMLElement>('[data-do="try"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));
        this.refreshModels();break;
      case 'equip':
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
      case 'profile':case 'settings':case 'offline':case 'online':this.go(action);break;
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
      case 'gesture': {
        this.dialog.close();
        const emoteId=id as EmoteId;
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
        this.muted = !data.has('sound');
        this.reduced = data.has('motion');
        this.preview.reduced = this.reduced;
        this.cb.mute(this.muted);
        save('nick', this.nick);
        save('muted', this.muted ? '1' : '0');
        save('motion', this.reduced ? 'off' : 'on');
        void this.profileMgr?.saveProfile({ displayName: this.nick });
        this.go('home');
        break;
      }
      case 'setup': {
        const validScore = this.validateCaromScore(form, gameMode);
        if (validScore === null) return;
        Object.assign(this.config,{gameMode,assistLevel,targetScore:validScore,aiDifficulty:value('level')||'medium',
          p1Name:this.nick,p1Champion:this.equipped,seats:undefined});
        await this.start();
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
        this.dialog.close();
        this.cb.send({type:'table_settings',gameMode,maxPlayers,assistLevel,targetScore:validScore});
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
          const shouldInviteWorld = data.has('inviteWorld') && maxPlayers >= 2;
          const room = await this.cb.onCreateOnlineRoom({
            gameMode,
            maxPlayers,
            assistLevel,
            targetScore: validScore,
            hostName: this.nick,
            hostChampion: this.equipped,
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
    const seats=[{name:room.hostName,champion:room.hostChampion,ready:true}];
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
      p1Name:seats[0]?.name || room.hostName,p1Champion:seats[0]?.champion || room.hostChampion,
      p2Name:seats[1]?.name || 'AI',p2Champion:seats[1]?.champion || 'ekko'});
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
    const grid=this.pane.querySelector<HTMLElement>('.seats')!;
    grid.style.setProperty('--slots',String(n));
    grid.dataset.count=String(n);
    this.root.firstElementChild!.setAttribute('data-count',String(n));
    grid.innerHTML=Array.from({length:n},(_,i)=>{
      const s=this.seats[i];
      if (!s) return `<div><button aria-label="Mời bạn" data-do="copy">${icon('plus')}</button></div>`;
      const seatPrefix = !i ? '<small class="seat-host-tag">Chủ bàn</small>' : s.ready ? icon('check') : '';
      return `<div><span>${seatPrefix}${this.renderNameWithCrown(s.name)}</span></div>`;
    }).join('');
    const specCount = this.spectators.length;
    this.pane.querySelector('.summary')!.textContent =
      `${modes[room.gameMode]} · ${this.seats.length}/${n}${specCount > 0 ? ` · ${specCount} khán giả` : ''}`;
    const specStrip = this.pane.querySelector<HTMLElement>('.spectator-strip');
    if (specStrip) {
      if (specCount > 0) {
        const names = this.spectators.map(s => this.renderNameWithCrown(s.name)).join(', ');
        specStrip.innerHTML = `${icon('eye')}<span>Khán giả (${specCount}): ${names}</span>`;
        specStrip.hidden = false;
      } else {
        specStrip.hidden = true;
        specStrip.innerHTML = '';
      }
    }
    const gesturesBtn = this.pane.querySelector<HTMLButtonElement>('[data-do=gestures]');
    if (gesturesBtn) gesturesBtn.hidden = this.spectator;
    const worldInvBtn = this.pane.querySelector<HTMLButtonElement>('[data-world-invite-btn]');
    if (worldInvBtn) {
      worldInvBtn.hidden = this.spectator || this.seat !== 0 || n < 2 || this.seats.length >= n;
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
  }
  status(connected:boolean) {this.connected=connected; this.updateAction();}
  private clearRoom() {
    this.room=undefined;this.seats=[];this.spectators=[];this.roomMessages=[];this.roomUnread=0;this.roomChatOpen=false;this.chatChannel='world';this.seat=0;this.spectator=false;
    this.config.seats=undefined;this.connected=false;this.serverTable=false;
    this.root.firstElementChild?.removeAttribute('data-count');
    if(location.search.includes('room=')) history.replaceState(null,'',location.pathname);
  }
  leave() {
    if (this.seat === 0 && this.room?.code) {
      const closingCode = this.room.code;
      this.recentlyClosed.set(closingCode, Date.now() + 4000);
      this.rooms = this.rooms.filter(r => r.code !== closingCode);
    }
    this.cb.onLeaveOnlineRoom();this.clearRoom();this.go('online');
  }
  playGesture(seat:number,id:EmoteId) {
    if (this.visible && this.page==='room' && this.seats[seat] && EMOTES.some(e=>e.id===id))
      this.preview.gesture(seat,id);
  }
  appendChat(sender:string,text:string,isSelf=false) {
    const cleanText = text.trim();
    if (!cleanText) return;
    this.roomMessages.push({ sender: sender || 'Cơ thủ', text: cleanText });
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
