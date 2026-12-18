import './menu.css';
import { ArrowLeft, Check, Copy, Crown, Lock, LogOut, MessageCircle, Plus, RefreshCw, Settings, Smile, User, X, createIcons } from 'lucide';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import type { ProfileManager, UserProfile } from '../network/ProfileManager';
import { CHAMPIONS, EMOTES, type EmoteId, type ChampionId, type GameMode, type MatchConfig, type NetPacket,
  type RoomCreateOptions, type RoomListing, type Seat, type TableState } from '../types/game';
import { ChampionPreview3D } from './ChampionPreview3D';

interface MenuCallbacks {
  onStartMatch: (config:MatchConfig) => Promise<void>;
  onFetchPublicRooms: (filter:string) => Promise<{rooms:RoomListing[]; backendOnline:boolean}>;
  onCreateOnlineRoom: (opts:RoomCreateOptions) => Promise<RoomListing>;
  onJoinOnlineRoom: (code:string,password?:string) => Promise<{ok:boolean;error?:string;room?:RoomListing}>;
  onLeaveOnlineRoom: () => void;
  onSetLobbyWatch: (active:boolean) => void;
  isLobbyStreamLive: () => boolean;
  send: (packet:NetPacket) => void;
  mute: (value:boolean) => void;
}
type Page = 'home'|'wardrobe'|'profile'|'settings'|'offline'|'setup'|'online'|'room';
const modes = {pool8:'8 bi',pool9:'9 bi',libre:'Líp',carom3c:'3 băng'};
const assists = {short:'Ngắn',full:'Đầy đủ',realistic:'Không tia'};
const champions = Object.keys(CHAMPIONS) as ChampionId[];
const carom = (mode:GameMode) => mode === 'libre' || mode === 'carom3c';
const esc = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icon = (name:string) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const icons = () => createIcons({icons:{ArrowLeft,Check,Copy,Crown,Lock,LogOut,MessageCircle,Plus,RefreshCw,Settings,Smile,User,X}});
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
  private messages:string[] = [];
  private seats:Seat[] = [];
  private modelVersion = 0;
  private modelsReady = false;
  private serverTable = false;
  private connected = false;
  private recentlyClosed = new Map<string, number>();
  seat = 0;
  config:MatchConfig = {
    gameMode:'pool8',matchMode:'online',aiDifficulty:'medium',assistLevel:'short',
    strokeStyle:'pullRelease',autoChalk:false,p1Champion:this.equipped,p2Champion:'ekko',
    p1Name:this.nick,p2Name:'AI',targetScore:12,
  };

  constructor(private root:HTMLElement, assets:LoadedGameAssets, private cb:MenuCallbacks, code='', private profileMgr?: ProfileManager) {
    root.innerHTML = `<div class="club"><canvas class="cast"></canvas><main></main>
      <dialog aria-labelledby="panel-title"></dialog><output role="status"></output></div>`;
    if (this.profileMgr) {
      const initial = this.profileMgr.getProfile();
      if (initial.displayName) this.nick = initial.displayName;
      if (champions.includes(initial.selectedChampion)) {
        this.equipped = initial.selectedChampion;
        this.selected = initial.selectedChampion;
      }
      this.config.p1Name = this.nick;
      this.config.p1Champion = this.equipped;
      this.profileMgr.subscribe((u) => this.onProfileSynced(u));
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
      void this.submit(e.target as HTMLFormElement);
    };
    root.onchange = e => this.changed(e.target as HTMLSelectElement);
    root.oninput = e => {
      const input = e.target as HTMLInputElement;
      if (input.name==='search') { this.search=input.value; this.rows(); }
    };
    window.addEventListener('keydown',e=>{
      if (!this.visible || this.dialog.open) return;
      if (e.key==='Escape') {e.preventDefault(); this.back();}
      if (!['ArrowDown','ArrowUp'].includes(e.key) || !['home','offline'].includes(this.page)) return;
      const buttons = [...this.pane.querySelectorAll<HTMLButtonElement>('nav button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
      e.preventDefault();
    });
    this.go(code?'online':'home');
    if (code) this.join(code);
  }

  get cameraSpeed() { return this.reduced ? 0 : this.page==='home' ? 1 : .25; }
  get managed() { return this.serverTable; }
  get profile() { return {name:this.nick,champion:this.equipped}; }
  show() {
    this.visible = true;
    this.root.hidden = false;
    this.go(this.room?'room':'home');
  }
  hide() {
    this.visible = false;
    this.dialog.close();
    this.root.hidden = true;
    this.preview.hide();
    this.watch(false);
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
    this.dialog.close();
    this.preview.clearGestures();
    this.page=page;
    this.root.firstElementChild!.setAttribute('data-page',page);
    this.root.classList.toggle('still',this.reduced);
    this.pane.scrollTop=0;
    this.pane.innerHTML=this.screen();
    if (page==='online') this.rows();
    if (page==='profile') this.mountGoogleAuthIfNeeded();
    this.watch(page==='online');
    this.refreshModels();
    icons();
  }
  private onProfileSynced(u: UserProfile) {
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
      if (!editingNick) {
        this.pane.innerHTML = this.screen();
        this.mountGoogleAuthIfNeeded();
        icons();
      }
      if (champChanged) this.refreshModels();
    }
  }
  private mountGoogleAuthIfNeeded() {
    if (!this.profileMgr) return;
    const slot = this.pane.querySelector<HTMLElement>('[data-google-slot]');
    if (!slot) return;
    void this.profileMgr.mountGoogleButton(slot, (res) => {
      if (res.ok) {
        this.showExitNotice('Đã liên kết tài khoản Google');
      } else if (res.error) {
        this.showExitNotice(res.error);
      }
    });
  }
  private accountPill() {
    const u = this.profileMgr?.getProfile();
    const isGoogle = u?.authProvider === 'google';
    const avatar = u?.avatarUrl
      ? `<img class="acct-avatar" src="${esc(u.avatarUrl)}" alt="" referrerpolicy="no-referrer">`
      : icon('user');
    const sub = isGoogle ? 'Google' : 'Hồ sơ';
    return `<button type="button" class="account-pill" data-do="profile" data-account-pill aria-label="Hồ sơ tài khoản">
      ${avatar}<span class="acct-name">${esc(this.nick)}</span><small class="acct-tag">${sub}</small></button>`;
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
      case 'home': return `<section class="front">
        <h1 aria-label="Bida 3D">BIDA<span>3D</span></h1>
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
        } else if (restrictedWebView) {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
            <p class="auth-note">Trình duyệt nhúng chặn đăng nhập Google. Mở bằng Safari hoặc Chrome để liên kết tài khoản.</p>
            <button type="button" class="ghost-btn" data-do="copy-site">${icon('copy')} Sao chép liên kết trang</button>
          </div>`;
        } else if (hasGoogleId) {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
            <div class="google-slot" data-google-slot></div>
          </div>`;
        } else {
          authBlock = `<div class="profile-auth">
            <small class="auth-status">${synced ? 'Hồ sơ cơ bản · Đã lưu trên máy chủ' : 'Hồ sơ cơ bản trên thiết bị'}</small>
            <p class="auth-note">Hồ sơ tự động lưu theo phiên máy chủ. Liên kết Google sẽ bật khi khai báo GOOGLE_CLIENT_ID.</p>
          </div>`;
        }

        return `${this.head('Hồ sơ')}<form id="profile" class="controls profile-panel">
          <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22" required></label>
          <div class="profile-meta"><span>Nhân vật đang chọn</span><strong>${esc(CHAMPIONS[this.equipped].name)}</strong></div>
          <div class="profile-stats" aria-label="Thành tích cơ bản">
            <div><strong>${matches}</strong><span>Số ván</span></div>
            <div><strong>${wins}</strong><span>Thắng</span></div>
            <div><strong>${winRate}</strong><span>Tỷ lệ</span></div>
            <div><strong>${highRun}</strong><span>Cơ cao</span></div>
          </div>
          ${authBlock}
          <button class="gold">Lưu hồ sơ</button></form>`;
      }
      case 'offline':return `${this.head('Offline')}<nav class="branch">
        <button data-do="ai">Đấu với AI</button><button data-do="practice">Tập luyện</button></nav>`;
      case 'wardrobe':return `${this.head('Nhân vật')}<section class="choices">
        <div class="faces">${champions.map(id=>`<button data-do="try" data-id="${id}" aria-pressed="${id===this.selected}">
        <img data-face="${id}" alt=""><span>${CHAMPIONS[id].name}</span></button>`).join('')}</div>
        <button class="gold" data-do="equip">Chọn</button></section>`;
      case 'settings':return `${this.head('Cài đặt')}<form id="settings" class="controls">
        <label>Tên trong game<input name="nick" value="${esc(this.nick)}" maxlength="22" required></label>
        <label>Âm thanh<input type="checkbox" name="sound" ${this.muted?'':'checked'}></label>
        <label>Giảm chuyển động<input type="checkbox" name="motion" ${this.reduced?'checked':''}></label>
        <button class="gold">Lưu</button></form>`;
      case 'setup':return `${this.head(cfg.matchMode==='ai'?'Đấu với AI':'Tập luyện')}
        <form class="controls" id="setup">
        <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
        ${cfg.matchMode==='ai'?`<label>Độ khó<select name="level">${options({easy:'Dễ',medium:'Trung bình',pro:'Cao thủ'},cfg.aiDifficulty)}</select></label>`:''}
        ${this.rules(cfg)}<button class="gold">Chơi</button></form>`;
      case 'online':return `<section class="browser">${this.head('Online')}
        <div class="filters"><input name="search" placeholder="Tìm bàn hoặc chủ bàn" value="${esc(this.search)}">
        <select name="filter" aria-label="Loại bàn">${options({all:'Tất cả',...modes},this.filter)}</select>
        <button data-do="refresh" aria-label="Làm mới">${icon('refresh-cw')}</button>
        <button data-do="code">Nhập mã</button><button class="gold" data-do="create">${icon('plus')} Tạo bàn</button></div>
        <div class="list"></div></section>`;
      case 'room':return `<section class="stage">${this.head(esc(this.room!.name))}
        <div class="stage-tools"><span class="summary"></span>
        <button data-do="copy">#${esc(this.room!.code)} ${icon('copy')}</button>
        <button data-do="rules" aria-label="Cài đặt bàn">${icon('settings')}</button></div>
        <div class="seats"></div><footer><button data-do="chat" aria-label="Trò chuyện">${icon('message-circle')}</button>
        <button data-do="gestures" aria-label="Hành động" title="Hành động">${icon('smile')}</button>
        <small></small><button class="gold" data-do="play"></button></footer></section>`;
    }
  }
  private rules(cfg:Pick<MatchConfig,'gameMode'|'targetScore'|'assistLevel'>) {
    return `<label>Tia ngắm<select name="assist">${options(assists,cfg.assistLevel)}</select></label>
      <label class="points" ${carom(cfg.gameMode)?'':'hidden'}>Điểm thắng<input type="number" name="score" min="5" max="50" value="${cfg.targetScore}"></label>`;
  }
  private back() {
    if(this.busy) return;
    if(this.page==='room') {
      this.open('leave',this.seat===0?'Đóng bàn cho tất cả?':'Rời bàn?', '',this.seat===0?'Đóng bàn':'Rời bàn');
    } else this.go(this.page==='setup'?'offline':'home');
  }
  private open(id:string,title:string,body:string,submit:string) {
    this.dialog.innerHTML=`<form id="${id}" class="controls">
      <header><h2 id="panel-title">${title}</h2><button type="button" data-do="close" aria-label="Đóng">${icon('x')}</button></header>
      ${body}<button class="gold">${submit}</button></form>`;
    icons();
    this.dialog.showModal();
  }
  private settings(edit:boolean) {
    const cfg=this.room ?? this.config;
    this.open(edit?'edit':'create',edit?'Cài đặt bàn':'Tạo bàn',`
      ${edit?'':'<label>Tên bàn<input name="title" maxlength="42" required value="Giao lưu"></label>'}
      <label>Loại bàn<select name="gameMode">${options(modes,cfg.gameMode)}</select></label>
      <label>Số người<select name="capacity"></select></label>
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
  private changed(input:HTMLSelectElement) {
    if(input.name==='filter') {this.filter=input.value; this.rows();}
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
      case 'profile':case 'settings':case 'offline':case 'online':this.go(action);break;
      case 'logout':
        this.busy=true;
        void this.profileMgr?.logout().then(({user})=>{
          this.nick=user.displayName;
          this.equipped=user.selectedChampion;
          this.selected=this.equipped;
          this.config.p1Name=this.nick;
          this.config.p1Champion=this.equipped;
          this.showExitNotice('Đã đăng xuất về hồ sơ khách');
          this.go('profile');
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
        if (!this.seat && this.serverTable) this.settings(true);
        else this.open('view','Luật bàn',`<p>${modes[this.room!.gameMode]} · ${this.room!.maxPlayers} chỗ · ${assists[this.room!.assistLevel]}${carom(this.room!.gameMode)?' · '+this.room!.targetScore+' điểm':''}</p>`,'Đóng');
        break;
      case 'code':this.open('join','Vào bằng mã','<input aria-label="Mã bàn" name="code" required placeholder="Mã bàn" maxlength="16">','Vào bàn');break;
      case 'join':
        if(this.rooms.find(r=>r.code===id)?.hasPassword) this.password(id);
        else void this.join(id);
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
        this.playGesture(this.seat,emoteId);
        this.cb.send({type:'lobby_emote',emoteId});
        break;
      }
      case 'chat':
        this.open('chat','Trò chuyện','<div class="chat-lines"></div><input aria-label="Tin nhắn" name="message" maxlength="160" required>','Gửi');
        this.chatLines();break;
      case 'play':
        if (this.seat) {
          const ready=!this.seats[this.seat].ready;
          this.cb.send({type:'guest_pick',...this.profile,ready});
          if (!this.serverTable) { this.seats[this.seat].ready=ready;this.updateAction(); }
        } else void this.start();
        break;
    }
  }
  private password(code:string) {
    this.open('join','Bàn có mật khẩu',`<input type="hidden" name="code" value="${esc(code)}"><input name="pass" type="password" placeholder="Mật khẩu" required maxlength="24">`,'Vào bàn');
  }
  private async submit(form:HTMLFormElement) {
    if(this.busy) return;
    const data=new FormData(form);
    const value=(key:string)=>String(data.get(key)??'').trim();
    const gameMode=value('gameMode') as GameMode;
    const assistLevel=value('assist') as MatchConfig['assistLevel'];
    const targetScore=Number(value('score'))||12;
    const maxPlayers=Number(value('capacity'));
    if(form.id==='chat') {
      const text=value('message');
      if(text) {this.cb.send({type:'chat_ping',text,sender:this.nick});this.appendChat(this.nick,text);}
      form.reset(); return;
    }
    this.dialog.close();
    switch(form.id) {
      case 'profile': {
        this.nick=value('nick').replace(/[<>&]/g,'') || 'Cơ thủ';
        this.config.p1Name=this.nick;
        save('nick',this.nick);
        const res = await this.profileMgr?.saveProfile({displayName:this.nick,selectedChampion:this.equipped});
        this.showExitNotice(res?.synced ? 'Đã lưu hồ sơ lên máy chủ' : 'Đã lưu hồ sơ trên thiết bị');
        this.go('home');
        break;
      }
      case 'settings':
        this.nick=value('nick').replace(/[<>&]/g,'') || 'Cơ thủ';
        this.config.p1Name=this.nick;
        this.muted=!data.has('sound');this.reduced=data.has('motion');
        this.preview.reduced=this.reduced;
        this.cb.mute(this.muted);
        save('nick',this.nick);save('muted',this.muted?'1':'0');save('motion',this.reduced?'off':'on');
        void this.profileMgr?.saveProfile({displayName:this.nick});
        this.go('home');break;
      case 'setup':
        Object.assign(this.config,{gameMode,assistLevel,targetScore,aiDifficulty:value('level')||'medium',
          p1Name:this.nick,p1Champion:this.equipped,seats:undefined});
        await this.start(); break;
      case 'join':await this.join(value('code'),value('pass'));break;
      case 'leave':this.leave();break;
      case 'edit':this.cb.send({type:'table_settings',gameMode,maxPlayers,assistLevel,targetScore});break;
      case 'create':
        this.busy=true;
        try {
          const room=await this.cb.onCreateOnlineRoom({gameMode,maxPlayers,assistLevel,targetScore,
            hostName:this.nick,hostChampion:this.equipped,roomName:value('title'),
            isPublic:!data.has('private'),password:value('pass')});
          if(!this.serverTable) this.fallback(room,0);
        } catch(e) {this.showExitNotice(String(e));this.go('online');}
        finally {this.busy=false;this.updateAction();}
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
  private async join(code:string,password='') {
    this.busy=true;
    try {
      const res=await this.cb.onJoinOnlineRoom(code,password);
      if (!res.ok || !res.room) {
        this.showExitNotice(res.error||'Không thể vào bàn');
        if(/mật khẩu/i.test(res.error||'')) this.password(code);
        return;
      }
      if(!this.serverTable) this.fallback(res.room,1);
    } finally {this.busy=false;this.updateAction();}
  }
  private fallback(room:RoomListing,seat:number) {
    const seats=[{name:room.hostName,champion:room.hostChampion,ready:true}];
    if (seat) seats.push({...this.profile,ready:false});
    this.setTable({type:'table_state',seat,room,seats},false);
  }
  setTable(state:TableState,managed=true) {
    const {seat,seats,room}=state;
    this.serverTable=managed;
    this.room=room;this.seat=seat;this.seats=seats;
    Object.assign(this.config,{matchMode:'online',gameMode:room.gameMode,assistLevel:room.assistLevel,
      targetScore:room.targetScore,roomName:room.name,seats,
      p1Name:seats[0].name,p1Champion:seats[0].champion,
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
      return s?`<div><span>${!i?icon('crown'):s.ready?icon('check'):''}${esc(s.name)}</span></div>`:
        `<div><button aria-label="Mời bạn" data-do="copy">${icon('plus')}</button></div>`;
    }).join('');
    this.pane.querySelector('.summary')!.textContent=`${modes[room.gameMode]} · ${this.seats.length}/${n}`;
    const play=this.pane.querySelector<HTMLButtonElement>('[data-do=play]')!;
    play.textContent=this.seat?(this.seats[this.seat]?.ready?'Hủy sẵn sàng':'Sẵn sàng'):n===1?'Chơi':'Bắt đầu';
    const reason=this.busy||!this.modelsReady?'Đang tải…':n===1?'':this.seats.length<2?'Chờ người chơi':
      !this.connected?'Đang kết nối…':!this.seat && this.seats.some(s=>!s.ready)?'Chờ sẵn sàng':'';
    this.pane.querySelector('small')!.textContent=reason;
    play.disabled=!!reason;
    icons();
  }
  status(connected:boolean) {this.connected=connected; this.updateAction();}
  private clearRoom() {
    this.room=undefined;this.seats=[];this.messages=[];this.seat=0;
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
  appendChat(sender:string,text:string) {
    this.messages.push(sender+' · '+text);
    this.messages=this.messages.slice(-50);
    this.chatLines();
  }
  private chatLines() {
    const el=this.dialog.querySelector<HTMLElement>('.chat-lines');
    if(el) {el.textContent=this.messages.join('\n'); el.scrollTop=el.scrollHeight;}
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
    list.innerHTML=rooms.map(r=>`<button class="entry" data-do="join" data-id="${esc(r.code)}"
      ${r.players>=r.maxPlayers||r.status==='playing'?'disabled':''}>
      <strong>${esc(r.name)} ${r.hasPassword?icon('lock'):''}</strong><span>${esc(r.hostName)}</span>
      <span>${modes[r.gameMode]}</span><span>${r.players}/${r.maxPlayers}</span>
      <b>${r.status==='playing'?'Đang chơi':r.players>=r.maxPlayers?'Đầy':'Vào →'}</b></button>`).join('') ||
      `<p>${this.loading?'Đang tìm bàn…':this.rooms.length?'Không có kết quả':'Chưa có bàn công khai'}</p>`;
    list.scrollTop=scroll;
    icons();
  }
}
