import {
  Check,
  Copy,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Send,
  X,
  createIcons,
} from 'lucide';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import {
  CHAMPIONS,
  type AIDifficulty,
  type AssistLevel,
  type ChampionId,
  type GameMode,
  type MatchConfig,
  type MatchMode,
  type RoomCreateOptions,
  type RoomListing,
} from '../types/game';
import { ChampionPreview3D } from './ChampionPreview3D';

export interface MenuCallbacks {
  onStartMatch: (config: MatchConfig) => void;
  onFetchPublicRooms: (modeFilter: string) => Promise<{ rooms: RoomListing[]; backendOnline: boolean }>;
  onCreateOnlineRoom: (opts: RoomCreateOptions) => Promise<RoomListing>;
  onJoinOnlineRoom: (code: string, password?: string) => Promise<{ ok: boolean; error?: string; room?: RoomListing }>;
  onLeaveOnlineRoom: () => void;
  onOnlineConfigChange: (config: MatchConfig) => void;
  onGuestPickChange: (champ: ChampionId, name: string, ready: boolean) => void;
  onSendChat: (sender: string, text: string) => void;
  onRefreshApp: () => void;
  onExitApp: () => void;
}

const MODE_LABELS: Record<GameMode, string> = {
  pool8: '8-Ball',
  pool9: '9-Ball',
  carom3c: '3 Băng',
  libre: 'Líp',
};

const ASSIST_LABELS: Record<AssistLevel, string> = {
  full: 'Đầy đủ',
  short: 'Ngắn',
  realistic: 'Không tia',
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class MenuOverlay {
  private root: HTMLElement;
  private cb: MenuCallbacks;
  private preview: ChampionPreview3D | null = null;
  private assets: LoadedGameAssets;

  // Player's own character selected directly in the lobby (persists across modes & room creation)
  private myChampion: ChampionId = 'ekko';

  config: MatchConfig = {
    gameMode: 'pool8',
    matchMode: 'online',
    aiDifficulty: 'medium',
    assistLevel: 'short',
    strokeStyle: 'pullRelease',
    autoChalk: false,
    p1Champion: 'ekko',
    p2Champion: 'braum',
    p1Name: 'Cơ thủ',
    p2Name: 'AI',
    targetScore: 12,
    roomName: '',
    isPublic: true,
    hasPassword: false,
  };

  private visible = true;

  // Online lobby browser state
  private rooms: RoomListing[] = [];
  private backendOnline = false;
  private lobbyFilter: 'all' | GameMode = 'all';
  private lobbySearch = '';
  private quickCodeInput = '';
  private playerNickname = 'Cơ thủ';
  private lobbyError = '';
  private pollTimer: number | null = null;

  // Active room staging state
  private roomCode = '';
  private activeRoom: RoomListing | null = null;
  private onlineRole: 'none' | 'host' | 'guest' = 'none';
  private onlineStatus = '';
  private onlineConnected = false;
  private guestReady = false;
  private copied = false;
  private chatMessages: Array<{ sender: string; text: string }> = [];

  // Create-room modal draft (room settings ONLY — character comes from lobby selector!)
  private draftRoomName = 'Bàn 01 · Giao lưu';
  private draftGameMode: GameMode = 'pool8';
  private draftAssist: AssistLevel = 'short';
  private draftTargetScore = 12;
  private draftIsPublic = true;
  private draftPassword = '';

  // Password join modal target
  private pendingLockedRoom: RoomListing | null = null;
  private exitNotice = '';

  constructor(
    root: HTMLElement,
    assets: LoadedGameAssets,
    cb: MenuCallbacks,
    initialJoinCode = ''
  ) {
    this.root = root;
    this.assets = assets;
    this.cb = cb;

    const savedName = this.loadStorage('bida3d_nick');
    if (savedName) {
      this.playerNickname = savedName;
      this.config.p1Name = savedName;
    }

    const savedChamp = this.loadStorage('bida3d_champ') as ChampionId;
    if (savedChamp && savedChamp in CHAMPIONS) {
      this.myChampion = savedChamp;
      this.config.p1Champion = savedChamp;
    }

    if (initialJoinCode) {
      this.config.matchMode = 'online';
      this.quickCodeInput = initialJoinCode.toUpperCase();
    }

    this.render();
    this.startLobbyPolling();
  }

  private loadStorage(key: string): string {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }

  private saveStorage(key: string, val: string) {
    try {
      localStorage.setItem(key, val);
    } catch {
      // ignore
    }
  }

  show() {
    this.visible = true;
    this.render();
    this.startLobbyPolling();
  }

  hide() {
    this.visible = false;
    this.stopLobbyPolling();
    this.preview?.dispose();
    this.preview = null;
    this.root.innerHTML = '';
  }

  private startLobbyPolling() {
    this.stopLobbyPolling();
    void this.refreshRooms();
    this.pollTimer = window.setInterval(() => {
      if (this.visible && this.config.matchMode === 'online' && this.onlineRole === 'none') {
        void this.refreshRooms();
      }
    }, 3000);
  }

  private stopLobbyPolling() {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async refreshRooms() {
    if (!this.visible) return;
    const prevHash = JSON.stringify(this.rooms);
    const { rooms, backendOnline } = await this.cb.onFetchPublicRooms('all');
    this.rooms = rooms;
    this.backendOnline = backendOnline;
    const nextHash = JSON.stringify(this.rooms);

    if (
      this.visible &&
      this.config.matchMode === 'online' &&
      this.onlineRole === 'none' &&
      prevHash !== nextHash
    ) {
      this.updateLobbyTableDOM();
    } else if (this.visible && this.config.matchMode === 'online' && this.onlineRole === 'none') {
      const badge = this.root.querySelector('#lobby-srv-badge');
      if (badge) {
        badge.textContent = this.backendOnline
          ? `Trực tuyến · ${this.rooms.length} bàn`
          : `Nội bộ · ${this.rooms.length} bàn`;
      }
    }
  }

  appendChat(sender: string, text: string) {
    this.chatMessages.push({ sender, text });
    if (this.chatMessages.length > 30) this.chatMessages.shift();
    if (this.visible && this.onlineRole !== 'none') {
      const log = this.root.querySelector('#room-chat-log');
      if (log) {
        log.innerHTML = this.renderChatLines();
        log.scrollTop = log.scrollHeight;
      }
    }
  }

  setOnlineState(opts: {
    role?: 'none' | 'host' | 'guest';
    roomCode?: string;
    room?: RoomListing | null;
    status?: string;
    connected?: boolean;
    guestReady?: boolean;
    p2Champion?: ChampionId;
    p2Name?: string;
    syncedConfig?: MatchConfig;
    error?: string;
  }) {
    if (opts.role !== undefined) this.onlineRole = opts.role;
    if (opts.roomCode !== undefined) this.roomCode = opts.roomCode;
    if (opts.room !== undefined) this.activeRoom = opts.room;
    if (opts.status !== undefined) this.onlineStatus = opts.status;
    if (opts.connected !== undefined) this.onlineConnected = opts.connected;
    if (opts.guestReady !== undefined) this.guestReady = opts.guestReady;
    if (opts.p2Champion) this.config.p2Champion = opts.p2Champion;
    if (opts.p2Name) this.config.p2Name = opts.p2Name;
    if (opts.error !== undefined) this.lobbyError = opts.error;
    if (opts.syncedConfig) {
      this.config = { ...opts.syncedConfig };
      if (this.onlineRole === 'guest') {
        this.config.p2Champion = this.myChampion;
      }
    }
    if (this.visible) this.render();
  }

  private getFilteredRooms(): RoomListing[] {
    const q = this.lobbySearch.trim().toLowerCase();
    return this.rooms.filter((r) => {
      if (this.lobbyFilter !== 'all' && r.gameMode !== this.lobbyFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.hostName.toLowerCase().includes(q)
      );
    });
  }

  private renderLobbyRowsHTML(): string {
    const filtered = this.getFilteredRooms();
    if (filtered.length === 0) {
      return `
        <div class="empty-lobby">
          <div>${this.rooms.length === 0 ? 'Chưa có bàn nào đang mở.' : 'Không có bàn phù hợp bộ lọc.'}</div>
          <button type="button" class="btn-primary" id="btn-empty-create">
            <i data-lucide="plus" style="width:15px;height:15px;"></i> Tạo bàn mới
          </button>
        </div>
      `;
    }

    return `
      <table class="lobby-table">
        <thead>
          <tr>
            <th scope="col">Bàn</th>
            <th scope="col">Thể loại</th>
            <th scope="col">Chủ bàn</th>
            <th scope="col">Người chơi</th>
            <th scope="col">Trạng thái</th>
            <th scope="col" style="text-align:right;">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((r) => {
              const modeTxt =
                r.gameMode === 'carom3c' || r.gameMode === 'libre'
                  ? `${MODE_LABELS[r.gameMode]} · ${r.targetScore}đ`
                  : MODE_LABELS[r.gameMode];
              const isFull = r.players >= r.maxPlayers || r.status === 'playing';
              const hostChampName = CHAMPIONS[r.hostChampion]?.name || r.hostChampion;
              return `
                <tr>
                  <th scope="row" class="lobby-col-room">
                    <div class="lobby-room-title-row">
                      ${r.hasPassword ? '<i data-lucide="lock" class="lobby-lock-ico" aria-label="Có mật khẩu"></i>' : ''}
                      <span class="lobby-room-name">${escapeHtml(r.name)}</span>
                    </div>
                    <div class="lobby-room-sub mono">
                      #${escapeHtml(r.code)} · Tia: ${ASSIST_LABELS[r.assistLevel]}
                    </div>
                  </th>
                  <td class="lobby-col-mode">${modeTxt}</td>
                  <td class="lobby-col-host">
                    <div class="lobby-host-name">${escapeHtml(r.hostName)}</div>
                    <div class="lobby-host-champ">${escapeHtml(hostChampName)}</div>
                  </td>
                  <td class="lobby-col-players mono">${r.players}/${r.maxPlayers}</td>
                  <td class="lobby-col-status">
                    <span class="status-tag ${isFull ? '' : 'is-open'}">
                      ${isFull ? 'Đang đấu' : 'Đang chờ'}
                    </span>
                  </td>
                  <td class="lobby-col-action">
                    <button
                      type="button"
                      class="${isFull ? 'btn-ghost' : 'btn-primary'} lobby-join-btn"
                      data-join-code="${escapeHtml(r.code)}"
                      ${isFull ? 'disabled' : ''}
                    >
                      ${isFull ? 'Đủ người' : 'Vào bàn'}
                    </button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  showExitNotice(msg: string) {
    this.exitNotice = msg;
    if (this.visible) this.render();
  }

  private updateLobbyTableDOM() {
    const wrap = this.root.querySelector('#lobby-table-wrap');
    if (!wrap) return;
    wrap.innerHTML = this.renderLobbyRowsHTML();
    const badge = this.root.querySelector('#lobby-srv-badge');
    if (badge) {
      badge.textContent = this.backendOnline
        ? `Trực tuyến · ${this.rooms.length} bàn`
        : `Nội bộ · ${this.rooms.length} bàn`;
    }
    createIcons({ icons: { Check, Copy, Lock, LogOut, Plus, RefreshCw, Send, X } });
    this.bindLobbyRowEvents();
  }

  private renderChatLines(): string {
    if (this.chatMessages.length === 0) {
      return '<div style="color:var(--text-dim);">Chưa có tin nhắn trong bàn.</div>';
    }
    return this.chatMessages
      .map((m) => `<div><strong>${escapeHtml(m.sender)}:</strong> ${escapeHtml(m.text)}</div>`)
      .join('');
  }

  private renderCharacterPanel(): string {
    const current = CHAMPIONS[this.myChampion];
    return `
      <aside class="lobby-character-panel" aria-label="Chọn nhân vật của bạn">
        <div class="block-head">
          <p class="section-title">Nhân vật của bạn</p>
          <span id="preview-champ-tag" class="status-tag mono">
            ${this.assets.nativeMixamoChampions.has(this.myChampion) ? 'Mixamo' : current.region}
          </span>
        </div>

        <div class="preview-stage-wrap">
          <canvas id="champ-preview-canvas" class="preview-canvas"></canvas>
          <div class="preview-labels">
            <strong id="preview-champ-name">${current.name}</strong>
            <span>${current.badgeText}</span>
          </div>
        </div>

        <div class="champ-grid" id="lobby-champ-grid">
          ${Object.values(CHAMPIONS)
            .map((c) => {
              const isSel = this.myChampion === c.id;
              const tag = this.assets.nativeMixamoChampions.has(c.id) ? 'Mixamo' : c.region;
              return `
                <button type="button" class="champ-btn ${isSel ? 'is-selected' : ''}" data-my-champ="${c.id}">
                  <span class="champ-btn-name">${c.name}</span>
                  <span class="champ-btn-tag">${tag}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </aside>
    `;
  }

  private renderOnlineLeft(): string {
    if (this.onlineRole !== 'none') {
      return this.renderRoomStagingLeft();
    }

    return `
      <div class="lobby-left">
        <div class="lobby-toolbar lobby-toolbar-top">
          <div class="seg-row lobby-filter-row" role="group" aria-label="Lọc thể loại bida">
            ${(['all', 'pool8', 'pool9', 'carom3c', 'libre'] as const)
              .map(
                (f) => `
                  <button type="button" class="seg-btn ${this.lobbyFilter === f ? 'is-active' : ''}" data-lobby-filter="${f}">
                    ${f === 'all' ? 'Tất cả' : MODE_LABELS[f]}
                  </button>
                `
              )
              .join('')}
          </div>

          <div class="lobby-search-row">
            <input
              type="search"
              id="lobby-search"
              class="field-input lobby-search-input"
              placeholder="Tìm tên bàn / mã..."
              value="${escapeHtml(this.lobbySearch)}"
              aria-label="Tìm tên bàn hoặc mã phòng"
            />
            <button type="button" id="btn-refresh-rooms" class="btn-secondary lobby-compact-btn" title="Làm mới danh sách bàn">
              <i data-lucide="refresh-cw" style="width:14px;height:14px;"></i>
              <span class="hide-compact-label">Làm mới</span>
            </button>
            <button type="button" id="btn-open-create-dialog" class="btn-primary lobby-compact-btn">
              <i data-lucide="plus" style="width:15px;height:15px;"></i>
              <span>Tạo bàn</span>
            </button>
          </div>
        </div>

        ${this.lobbyError ? `<div class="error-inline" role="alert">${escapeHtml(this.lobbyError)}</div>` : ''}

        <div tabindex="0" role="region" aria-label="Danh sách bàn đang mở" class="lobby-table-wrap" id="lobby-table-wrap">
          ${this.renderLobbyRowsHTML()}
        </div>

        <div class="lobby-toolbar lobby-toolbar-bottom">
          <div class="lobby-nick-row">
            <label class="lobby-nick-label">
              <span>Tên bạn:</span>
              <input
                type="text"
                id="input-player-nick"
                class="field-input lobby-nick-input"
                maxlength="24"
                value="${escapeHtml(this.playerNickname)}"
              />
            </label>
            <span id="lobby-srv-badge" class="status-tag mono">
              ${this.backendOnline ? `Trực tuyến · ${this.rooms.length} bàn` : `Nội bộ · ${this.rooms.length} bàn`}
            </span>
          </div>

          <div class="lobby-quick-row">
            <input
              type="text"
              id="input-quick-code"
              class="field-input mono lobby-quick-code"
              placeholder="Mã bàn..."
              maxlength="10"
              value="${escapeHtml(this.quickCodeInput)}"
              aria-label="Nhập mã bàn để vào trực tiếp"
            />
            <button type="button" id="btn-quick-join" class="btn-secondary">Vào mã</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderRoomStagingLeft(): string {
    const isHost = this.onlineRole === 'host';
    const isCarom = this.config.gameMode === 'carom3c' || this.config.gameMode === 'libre';
    const roomTitle = this.activeRoom?.name || this.config.roomName || `Bàn #${this.roomCode}`;
    const isPublic = this.activeRoom ? this.activeRoom.isPublic : this.config.isPublic !== false;
    const hasPwd = this.activeRoom ? this.activeRoom.hasPassword : Boolean(this.config.hasPassword);

    return `
      <div class="lobby-left lobby-staging-left">
        <div class="room-header-bar">
          <div class="room-head-info">
            <div class="room-title-row">
              <strong class="room-title-text">${escapeHtml(roomTitle)}</strong>
              <span class="status-tag mono">#${escapeHtml(this.roomCode)}</span>
              <span class="status-tag">${isPublic ? 'Công khai' : 'Riêng tư'}</span>
              ${hasPwd ? '<span class="status-tag"><i data-lucide="lock" style="width:11px;height:11px;"></i> Mật khẩu</span>' : ''}
            </div>
            <div class="room-status-sub">
              ${escapeHtml(this.onlineStatus || (this.onlineConnected ? 'Đã đủ 2 người chơi' : 'Đang chờ đối thủ vào bàn...'))}
            </div>
          </div>

          <div class="room-head-actions">
            <button type="button" id="btn-copy-link" class="btn-secondary">
              <i data-lucide="${this.copied ? 'check' : 'copy'}" style="width:14px;height:14px;"></i>
              <span>${this.copied ? 'Đã sao chép' : 'Link mời'}</span>
            </button>
            <button type="button" id="btn-leave-room" class="btn-ghost">Rời bàn</button>
          </div>
        </div>

        <div class="seat-grid">
          <div class="seat-card is-ready">
            <div class="block-head">
              <span class="section-title">Chủ bàn (P1)</span>
              <span class="status-tag is-open">Sẵn sàng</span>
            </div>
            <div class="seat-player-name">${escapeHtml(this.config.p1Name)}</div>
            <div id="seat-p1-champ" class="seat-champ-line">Tướng: ${CHAMPIONS[this.config.p1Champion].name}</div>
          </div>

          <div class="seat-card ${this.onlineConnected && this.guestReady ? 'is-ready' : ''}">
            <div class="block-head">
              <span class="section-title">Khách (P2)</span>
              <span class="status-tag ${this.onlineConnected && this.guestReady ? 'is-open' : ''}">
                ${!this.onlineConnected ? 'Trống' : this.guestReady ? 'Sẵn sàng' : 'Chưa sẵn sàng'}
              </span>
            </div>
            <div class="seat-player-name">${this.onlineConnected ? escapeHtml(this.config.p2Name) : 'Đang chờ đối thủ...'}</div>
            <div id="seat-p2-champ" class="seat-champ-line">
              ${this.onlineConnected ? `Tướng: ${CHAMPIONS[this.config.p2Champion].name}` : 'Bàn đã hiện trên sảnh công khai'}
            </div>
          </div>
        </div>

        <div class="block">
          <div class="block-head">
            <p class="section-title">Luật bàn</p>
            ${!isHost ? '<span style="font-size:0.72rem;color:var(--text-dim);">Do chủ bàn điều chỉnh</span>' : ''}
          </div>
          <div class="seg-row">
            ${(['pool8', 'pool9', 'carom3c', 'libre'] as GameMode[])
              .map(
                (m) => `
                  <button
                    type="button"
                    class="seg-btn ${this.config.gameMode === m ? 'is-active' : ''}"
                    data-game-mode="${m}"
                    ${!isHost ? 'disabled' : ''}
                  >
                    ${MODE_LABELS[m]}
                  </button>
                `
              )
              .join('')}
          </div>
          <div class="form-grid-2">
            <label class="field-label">
              <span>Tia ngắm</span>
              <select id="sel-assist" class="field-select" ${!isHost ? 'disabled' : ''}>
                <option value="full" ${this.config.assistLevel === 'full' ? 'selected' : ''}>Đầy đủ</option>
                <option value="short" ${this.config.assistLevel === 'short' ? 'selected' : ''}>Ngắn</option>
                <option value="realistic" ${this.config.assistLevel === 'realistic' ? 'selected' : ''}>Không tia</option>
              </select>
            </label>
            ${
              isCarom
                ? `<label class="field-label">
                     <span>Điểm thắng</span>
                     <select id="target-pts" class="field-select" ${!isHost ? 'disabled' : ''}>
                       ${[10, 12, 15, 20, 25]
                         .map((n) => `<option value="${n}" ${this.config.targetScore === n ? 'selected' : ''}>${n} điểm</option>`)
                         .join('')}
                     </select>
                   </label>`
                : `<div class="field-label"><span>Đấu trường</span><div style="padding:0.45rem 0;color:var(--text);">Bàn 6 lỗ tiêu chuẩn</div></div>`
            }
          </div>
        </div>

        <div class="chat-box">
          <div class="chat-log" id="room-chat-log">${this.renderChatLines()}</div>
          <form id="room-chat-form" style="display:flex;gap:0.4rem;">
            <input type="text" id="room-chat-input" class="field-input" placeholder="Nhắn tin trong bàn..." maxlength="120" />
            <button type="submit" class="btn-secondary" aria-label="Gửi tin nhắn">
              <i data-lucide="send" style="width:14px;height:14px;"></i>
            </button>
          </form>
        </div>

        ${
          isHost
            ? `<button type="button" id="btn-start-match" class="btn-primary" style="width:100%;padding:0.75rem;" ${!this.onlineConnected ? 'disabled' : ''}>
                 ${!this.onlineConnected ? 'Đang chờ đối thủ vào bàn...' : 'Bắt đầu trận đấu'}
               </button>`
            : `<button type="button" id="btn-guest-ready" class="${this.guestReady ? 'btn-secondary' : 'btn-primary'}" style="width:100%;padding:0.75rem;">
                 ${this.guestReady ? 'Đã sẵn sàng · Chờ chủ bàn bắt đầu' : 'Xác nhận sẵn sàng'}
               </button>`
        }
      </div>
    `;
  }

  private renderOfflineLeft(): string {
    const isCarom = this.config.gameMode === 'carom3c' || this.config.gameMode === 'libre';
    const isAI = this.config.matchMode === 'ai';

    return `
      <div class="lobby-left lobby-offline-left">
        <div class="lobby-offline-main">
          <div class="block">
            <p class="section-title">Thể loại</p>
            <div class="seg-row">
              ${(['pool8', 'pool9', 'carom3c', 'libre'] as GameMode[])
                .map(
                  (m) => `
                    <button type="button" class="seg-btn ${this.config.gameMode === m ? 'is-active' : ''}" data-game-mode="${m}">
                      ${MODE_LABELS[m]}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="block">
            <p class="section-title">Thiết lập</p>
            <div class="${isAI && isCarom ? 'form-grid-3' : 'form-grid-2'}">
              <label class="field-label">
                <span>Tia ngắm</span>
                <select id="sel-assist" class="field-select">
                  <option value="full" ${this.config.assistLevel === 'full' ? 'selected' : ''}>Đầy đủ</option>
                  <option value="short" ${this.config.assistLevel === 'short' ? 'selected' : ''}>Ngắn</option>
                  <option value="realistic" ${this.config.assistLevel === 'realistic' ? 'selected' : ''}>Không tia</option>
                </select>
              </label>

              ${
                isAI
                  ? `<label class="field-label">
                       <span>Trình độ AI</span>
                       <select id="ai-diff" class="field-select">
                         <option value="easy" ${this.config.aiDifficulty === 'easy' ? 'selected' : ''}>Dễ</option>
                         <option value="medium" ${this.config.aiDifficulty === 'medium' ? 'selected' : ''}>Trung bình</option>
                         <option value="pro" ${this.config.aiDifficulty === 'pro' ? 'selected' : ''}>Cao thủ</option>
                       </select>
                     </label>`
                  : isCarom
                  ? `<label class="field-label">
                       <span>Điểm thắng</span>
                       <select id="target-pts" class="field-select">
                         ${[10, 12, 15, 20, 25]
                           .map((n) => `<option value="${n}" ${this.config.targetScore === n ? 'selected' : ''}>${n} điểm</option>`)
                           .join('')}
                       </select>
                     </label>`
                  : `<div class="field-label"><span>Chế độ</span><div class="field-static-val">Tự do · Có hoàn tác</div></div>`
              }

              ${
                isAI && isCarom
                  ? `<label class="field-label">
                       <span>Điểm thắng</span>
                       <select id="target-pts" class="field-select">
                         ${[10, 12, 15, 20, 25]
                           .map((n) => `<option value="${n}" ${this.config.targetScore === n ? 'selected' : ''}>${n} điểm</option>`)
                           .join('')}
                       </select>
                     </label>`
                  : ''
              }
            </div>

            ${
              isAI
                ? `<div class="offline-hint">Đối thủ AI được chọn ngẫu nhiên khi bắt đầu trận.</div>`
                : ''
            }
          </div>
        </div>

        <button type="button" id="btn-start-match" class="btn-primary lobby-start-cta">
          Vào bàn
        </button>
      </div>
    `;
  }

  private renderDialogs(): string {
    const isCaromDraft = this.draftGameMode === 'carom3c' || this.draftGameMode === 'libre';
    return `
      <!-- Native <dialog> Modal: Tạo bàn chi tiết (không chọn sẵn nhân vật trong dialog) -->
      <dialog id="dlg-create-room" class="bw-dialog" closedby="any" aria-labelledby="dlg-create-title">
        <div class="dialog-head">
          <h1 id="dlg-create-title" class="dialog-title">Tạo bàn Multiplayer</h1>
          <button type="button" class="btn-ghost dialog-close-btn" data-close-dialog="dlg-create-room" aria-label="Đóng">
            <i data-lucide="x" style="width:16px;height:16px;"></i>
          </button>
        </div>
        <form id="form-create-room">
          <div class="dialog-body">
            <div class="form-grid-2">
              <label class="field-label">
                <span>Tên bàn</span>
                <input type="text" id="cr-name" class="field-input" required maxlength="42" value="${escapeHtml(this.draftRoomName)}" autofocus />
              </label>
              <label class="field-label">
                <span>Tên chủ bàn</span>
                <input type="text" id="cr-host-name" class="field-input" required maxlength="24" value="${escapeHtml(this.playerNickname)}" />
              </label>
            </div>

            <div class="field-label">
              <span>Thể loại bida</span>
              <div class="seg-row" id="cr-mode-group">
                ${(['pool8', 'pool9', 'carom3c', 'libre'] as GameMode[])
                  .map(
                    (m) => `
                      <button type="button" class="seg-btn ${this.draftGameMode === m ? 'is-active' : ''}" data-cr-mode="${m}">
                        ${MODE_LABELS[m]}
                      </button>
                    `
                  )
                  .join('')}
              </div>
            </div>

            <div class="form-grid-2">
              <label class="field-label">
                <span>Tia ngắm</span>
                <select id="cr-assist" class="field-select">
                  <option value="full" ${this.draftAssist === 'full' ? 'selected' : ''}>Đầy đủ</option>
                  <option value="short" ${this.draftAssist === 'short' ? 'selected' : ''}>Ngắn</option>
                  <option value="realistic" ${this.draftAssist === 'realistic' ? 'selected' : ''}>Không tia</option>
                </select>
              </label>

              <label class="field-label" id="cr-target-wrap" style="${isCaromDraft ? '' : 'display:none;'}">
                <span>Điểm thắng</span>
                <select id="cr-target" class="field-select">
                  ${[10, 12, 15, 20, 25]
                    .map((n) => `<option value="${n}" ${this.draftTargetScore === n ? 'selected' : ''}>${n} điểm</option>`)
                    .join('')}
                </select>
              </label>
            </div>

            <div class="form-grid-2">
              <label class="field-label">
                <span>Hiển thị trên sảnh</span>
                <select id="cr-visibility" class="field-select">
                  <option value="public" ${this.draftIsPublic ? 'selected' : ''}>Công khai (mọi người thấy bàn)</option>
                  <option value="private" ${!this.draftIsPublic ? 'selected' : ''}>Riêng tư (chỉ vào bằng mã/link)</option>
                </select>
              </label>

              <label class="field-label">
                <span>Mật khẩu bàn (tuỳ chọn)</span>
                <input type="text" id="cr-password" class="field-input" maxlength="24" placeholder="Để trống nếu không khóa" value="${escapeHtml(this.draftPassword)}" />
              </label>
            </div>
          </div>

          <div class="dialog-foot">
            <button type="button" class="btn-ghost" data-close-dialog="dlg-create-room">Hủy</button>
            <button type="submit" class="btn-primary">Tạo bàn & Mở phòng</button>
          </div>
        </form>
      </dialog>

      <!-- Native <dialog> Modal: Nhập mật khẩu vào bàn -->
      <dialog id="dlg-room-password" class="bw-dialog" closedby="any" aria-labelledby="dlg-pwd-title" style="width:min(380px, calc(100vw - 2rem));">
        <div class="dialog-head">
          <h1 id="dlg-pwd-title" class="dialog-title">Nhập mật khẩu bàn</h1>
          <button type="button" class="btn-ghost dialog-close-btn" data-close-dialog="dlg-room-password" aria-label="Đóng">
            <i data-lucide="x" style="width:16px;height:16px;"></i>
          </button>
        </div>
        <form id="form-room-password">
          <div class="dialog-body">
            <div id="dlg-pwd-room-name" style="font-size:0.84rem;color:var(--text-muted);"></div>
            <label class="field-label">
              <span>Mật khẩu</span>
              <input type="password" id="input-room-pwd" class="field-input" required autofocus />
            </label>
            <div id="dlg-pwd-error" class="error-inline" style="display:none;"></div>
          </div>
          <div class="dialog-foot">
            <button type="button" class="btn-ghost" data-close-dialog="dlg-room-password">Hủy</button>
            <button type="submit" class="btn-primary">Vào bàn</button>
          </div>
        </form>
      </dialog>
    `;
  }

  private render() {
    if (!this.visible) return;
    this.preview?.dispose();
    this.preview = null;

    const tabs: Array<{ id: MatchMode; label: string }> = [
      { id: 'online', label: 'Multiplayer' },
      { id: 'ai', label: 'Đấu AI' },
      { id: 'practice', label: 'Tập luyện' },
    ];

    this.root.innerHTML = `
      <div class="menu-backdrop">
        <div class="menu-shell">
          <header class="menu-topbar">
            <div class="brand-mark">
              <h1 class="brand-title">BIDA 3D</h1>
              <span class="brand-meta">6 Lỗ · 3 Băng · Líp</span>
            </div>

            <div class="menu-topbar-right">
              <div class="mode-tablist" role="tablist" aria-label="Chế độ chơi">
                ${tabs
                  .map(
                    (t) => `
                      <button
                        type="button"
                        role="tab"
                        class="mode-tab"
                        aria-selected="${this.config.matchMode === t.id ? 'true' : 'false'}"
                        data-match-mode="${t.id}"
                      >
                        ${t.label}
                      </button>
                    `
                  )
                  .join('')}
              </div>

              <div class="menu-sys-actions" role="group" aria-label="Điều khiển ứng dụng">
                <button type="button" id="btn-app-refresh" class="sys-icon-btn" title="Làm mới ứng dụng" aria-label="Làm mới ứng dụng">
                  <i data-lucide="refresh-cw" aria-hidden="true"></i>
                </button>
                <button type="button" id="btn-app-exit" class="sys-icon-btn" title="Thoát ứng dụng" aria-label="Thoát ứng dụng">
                  <i data-lucide="log-out" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          </header>

          <main class="menu-body">
            ${
              this.exitNotice
                ? `<div class="menu-exit-notice" role="status">
                     <span>${escapeHtml(this.exitNotice)}</span>
                     <button type="button" id="btn-dismiss-exit-notice" class="btn-ghost" style="padding:0.2rem 0.5rem;font-size:0.76rem;">Đóng</button>
                   </div>`
                : ''
            }
            <div class="split-grid">
              ${this.config.matchMode === 'online' ? this.renderOnlineLeft() : this.renderOfflineLeft()}
              ${this.renderCharacterPanel()}
            </div>
          </main>
        </div>
        ${this.renderDialogs()}
      </div>
    `;

    createIcons({ icons: { Check, Copy, Lock, LogOut, Plus, RefreshCw, Send, X } });

    const previewCanvas = this.root.querySelector('#champ-preview-canvas') as HTMLCanvasElement | null;
    if (previewCanvas) {
      this.preview = new ChampionPreview3D(previewCanvas, this.assets);
      this.preview.setChampion(this.myChampion);
    }

    this.bindEvents();
  }

  private applyMyChampionSelection(cid: ChampionId) {
    this.myChampion = cid;
    this.saveStorage('bida3d_champ', cid);

    const isGuest = this.config.matchMode === 'online' && this.onlineRole === 'guest';
    if (isGuest) {
      this.config.p2Champion = cid;
      const guestName = this.playerNickname.trim() || CHAMPIONS[cid].name;
      this.config.p2Name = guestName;
      this.cb.onGuestPickChange(cid, guestName, this.guestReady);
      const seatP2 = this.root.querySelector('#seat-p2-champ');
      if (seatP2) seatP2.textContent = `Tướng: ${CHAMPIONS[cid].name}`;
    } else {
      this.config.p1Champion = cid;
      this.config.p1Name = this.playerNickname.trim() || CHAMPIONS[cid].name;
      if (this.config.matchMode === 'online' && this.onlineRole === 'host') {
        const seatP1 = this.root.querySelector('#seat-p1-champ');
        if (seatP1) seatP1.textContent = `Tướng: ${CHAMPIONS[cid].name}`;
        this.notifyLobbySync();
      }
    }

    // Update 3D model on pedestal & buttons cleanly in-place (zero full-page flash!)
    this.preview?.setChampion(cid);
    const nameEl = this.root.querySelector('#preview-champ-name');
    const tagEl = this.root.querySelector('#preview-champ-tag');
    if (nameEl) nameEl.textContent = CHAMPIONS[cid].name;
    if (tagEl) {
      tagEl.textContent = this.assets.nativeMixamoChampions.has(cid)
        ? 'Mixamo'
        : CHAMPIONS[cid].region;
    }
    this.root.querySelectorAll('[data-my-champ]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.getAttribute('data-my-champ') === cid);
    });
  }

  private bindLobbyRowEvents() {
    this.root.querySelector('#btn-empty-create')?.addEventListener('click', () => this.openCreateDialog());
    this.root.querySelectorAll('[data-join-code]').forEach((el) => {
      el.addEventListener('click', () => {
        const code = el.getAttribute('data-join-code') || '';
        const room = this.rooms.find((r) => r.code === code) || null;
        if (room?.hasPassword) {
          this.openPasswordDialog(room);
        } else {
          void this.performJoin(code, '');
        }
      });
    });
  }

  private openCreateDialog() {
    const dlg = this.root.querySelector('#dlg-create-room') as HTMLDialogElement | null;
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
  }

  private openPasswordDialog(room: RoomListing) {
    this.pendingLockedRoom = room;
    const dlg = this.root.querySelector('#dlg-room-password') as HTMLDialogElement | null;
    const lbl = this.root.querySelector('#dlg-pwd-room-name');
    const errEl = this.root.querySelector('#dlg-pwd-error') as HTMLElement | null;
    const inp = this.root.querySelector('#input-room-pwd') as HTMLInputElement | null;
    if (lbl) lbl.textContent = `${room.name} (#${room.code})`;
    if (errEl) errEl.style.display = 'none';
    if (inp) inp.value = '';
    if (dlg && !dlg.open) dlg.showModal();
  }

  private async performJoin(code: string, password: string): Promise<boolean> {
    this.lobbyError = '';
    this.config.p2Champion = this.myChampion;
    this.config.p2Name = this.playerNickname.trim() || CHAMPIONS[this.myChampion].name;
    const res = await this.cb.onJoinOnlineRoom(code, password);
    if (!res.ok) {
      this.lobbyError = res.error || 'Không thể vào bàn này.';
      if (this.visible && this.onlineRole === 'none') this.render();
      return false;
    }
    this.onlineRole = 'guest';
    this.roomCode = code.trim().toUpperCase();
    this.activeRoom = res.room || null;
    this.chatMessages = [];
    this.render();
    return true;
  }

  private setupDialogLightDismissFallback(dlg: HTMLDialogElement) {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dlg.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) dlg.close();
    });
  }

  private bindEvents() {
    const isGuest = this.config.matchMode === 'online' && this.onlineRole === 'guest';

    this.root.querySelector('#btn-app-refresh')?.addEventListener('click', () => {
      this.cb.onRefreshApp();
    });

    this.root.querySelector('#btn-app-exit')?.addEventListener('click', () => {
      this.cb.onExitApp();
    });

    this.root.querySelector('#btn-dismiss-exit-notice')?.addEventListener('click', () => {
      this.exitNotice = '';
      this.render();
    });

    // Top mode tabs
    this.root.querySelectorAll('[data-match-mode]').forEach((el) => {
      el.addEventListener('click', () => {
        const next = el.getAttribute('data-match-mode') as MatchMode;
        if (this.config.matchMode === next) return;
        if (this.config.matchMode === 'online' && this.onlineRole !== 'none') {
          this.cb.onLeaveOnlineRoom();
          this.onlineRole = 'none';
          this.roomCode = '';
          this.activeRoom = null;
          this.onlineConnected = false;
          this.guestReady = false;
          this.chatMessages = [];
        }
        this.config.matchMode = next;
        this.config.p1Champion = this.myChampion;
        this.lobbyError = '';
        this.render();
        if (next === 'online') void this.refreshRooms();
      });
    });

    // Direct 3D Character selector in lobby
    this.root.querySelectorAll('[data-my-champ]').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = el.getAttribute('data-my-champ') as ChampionId;
        this.applyMyChampionSelection(cid);
      });
    });

    // Lobby browser controls
    this.root.querySelectorAll('[data-lobby-filter]').forEach((el) => {
      el.addEventListener('click', () => {
        this.lobbyFilter = (el.getAttribute('data-lobby-filter') || 'all') as 'all' | GameMode;
        this.root.querySelectorAll('[data-lobby-filter]').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-lobby-filter') === this.lobbyFilter);
        });
        this.updateLobbyTableDOM();
      });
    });

    const searchEl = this.root.querySelector('#lobby-search') as HTMLInputElement | null;
    searchEl?.addEventListener('input', () => {
      this.lobbySearch = searchEl.value;
      this.updateLobbyTableDOM();
    });

    const nickEl = this.root.querySelector('#input-player-nick') as HTMLInputElement | null;
    nickEl?.addEventListener('input', () => {
      this.playerNickname = nickEl.value;
      this.config.p1Name = nickEl.value.trim() || 'Cơ thủ';
      this.saveStorage('bida3d_nick', this.playerNickname);
    });

    const quickCodeEl = this.root.querySelector('#input-quick-code') as HTMLInputElement | null;
    quickCodeEl?.addEventListener('input', () => {
      this.quickCodeInput = quickCodeEl.value.toUpperCase();
    });

    this.root.querySelector('#btn-refresh-rooms')?.addEventListener('click', () => {
      void this.refreshRooms();
    });

    this.root.querySelector('#btn-open-create-dialog')?.addEventListener('click', () => {
      this.openCreateDialog();
    });

    this.root.querySelector('#btn-quick-join')?.addEventListener('click', () => {
      const code = this.quickCodeInput.trim().toUpperCase();
      if (!code) return;
      const known = this.rooms.find((r) => r.code === code);
      if (known?.hasPassword) {
        this.openPasswordDialog(known);
      } else {
        void this.performJoin(code, '');
      }
    });

    this.bindLobbyRowEvents();

    // Native <dialog> close buttons & fallbacks
    this.root.querySelectorAll('dialog.bw-dialog').forEach((d) => {
      this.setupDialogLightDismissFallback(d as HTMLDialogElement);
    });
    this.root.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-close-dialog') || '';
        const dlg = this.root.querySelector(`#${id}`) as HTMLDialogElement | null;
        dlg?.close();
      });
    });

    // Create Room dialog interactions (room settings only)
    this.root.querySelectorAll('[data-cr-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.draftGameMode = btn.getAttribute('data-cr-mode') as GameMode;
        if (this.draftGameMode === 'carom3c') this.draftTargetScore = 12;
        if (this.draftGameMode === 'libre') this.draftTargetScore = 25;
        this.root.querySelectorAll('[data-cr-mode]').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-cr-mode') === this.draftGameMode);
        });
        const tw = this.root.querySelector('#cr-target-wrap') as HTMLElement | null;
        const ts = this.root.querySelector('#cr-target') as HTMLSelectElement | null;
        const isCarom = this.draftGameMode === 'carom3c' || this.draftGameMode === 'libre';
        if (tw) tw.style.display = isCarom ? '' : 'none';
        if (ts) ts.value = String(this.draftTargetScore);
      });
    });

    this.root.querySelector('#form-create-room')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameIn = (this.root.querySelector('#cr-name') as HTMLInputElement).value.trim();
      const hostIn = (this.root.querySelector('#cr-host-name') as HTMLInputElement).value.trim();
      const assistIn = (this.root.querySelector('#cr-assist') as HTMLSelectElement).value as AssistLevel;
      const targetIn = Number((this.root.querySelector('#cr-target') as HTMLSelectElement).value) || 12;
      const visIn = (this.root.querySelector('#cr-visibility') as HTMLSelectElement).value === 'public';
      const pwdIn = (this.root.querySelector('#cr-password') as HTMLInputElement).value.trim();

      this.draftRoomName = nameIn || 'Bàn Bida 3D';
      this.playerNickname = hostIn || 'Chủ bàn';
      this.saveStorage('bida3d_nick', this.playerNickname);
      this.draftAssist = assistIn;
      this.draftTargetScore = targetIn;
      this.draftIsPublic = visIn;
      this.draftPassword = pwdIn;

      // Take the character currently selected in the lobby selector!
      this.config.gameMode = this.draftGameMode;
      this.config.assistLevel = this.draftAssist;
      this.config.targetScore = this.draftTargetScore;
      this.config.p1Champion = this.myChampion;
      this.config.p1Name = this.playerNickname;
      this.config.roomName = this.draftRoomName;
      this.config.isPublic = this.draftIsPublic;
      this.config.hasPassword = Boolean(this.draftPassword);

      const dlg = this.root.querySelector('#dlg-create-room') as HTMLDialogElement | null;
      dlg?.close();

      const listing = await this.cb.onCreateOnlineRoom({
        roomName: this.draftRoomName,
        hostName: this.playerNickname,
        hostChampion: this.myChampion,
        gameMode: this.draftGameMode,
        assistLevel: this.draftAssist,
        targetScore: this.draftTargetScore,
        isPublic: this.draftIsPublic,
        password: this.draftPassword,
      });

      this.onlineRole = 'host';
      this.roomCode = listing.code;
      this.activeRoom = listing;
      this.onlineConnected = false;
      this.guestReady = false;
      this.chatMessages = [];
      this.render();
    });

    // Password modal submit
    this.root.querySelector('#form-room-password')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.pendingLockedRoom) return;
      const pwd = (this.root.querySelector('#input-room-pwd') as HTMLInputElement).value;
      const ok = await this.performJoin(this.pendingLockedRoom.code, pwd);
      if (ok) {
        const dlg = this.root.querySelector('#dlg-room-password') as HTMLDialogElement | null;
        dlg?.close();
      } else {
        const errEl = this.root.querySelector('#dlg-pwd-error') as HTMLElement | null;
        if (errEl) {
          errEl.textContent = this.lobbyError || 'Mật khẩu phòng không chính xác.';
          errEl.style.display = 'block';
        }
      }
    });

    // Room staging controls
    this.root.querySelector('#btn-leave-room')?.addEventListener('click', () => {
      this.cb.onLeaveOnlineRoom();
      this.onlineRole = 'none';
      this.roomCode = '';
      this.activeRoom = null;
      this.onlineConnected = false;
      this.guestReady = false;
      this.chatMessages = [];
      this.render();
      void this.refreshRooms();
    });

    this.root.querySelector('#btn-copy-link')?.addEventListener('click', () => {
      const url = `${window.location.origin}${window.location.pathname}?room=${this.roomCode}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      this.copied = true;
      this.render();
      window.setTimeout(() => {
        this.copied = false;
        if (this.visible) this.render();
      }, 1800);
    });

    this.root.querySelector('#room-chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = this.root.querySelector('#room-chat-input') as HTMLInputElement | null;
      const text = inp?.value.trim() || '';
      if (!text) return;
      const sender = this.onlineRole === 'host' ? this.config.p1Name : this.config.p2Name;
      this.cb.onSendChat(sender, text);
      this.appendChat(sender, text);
      if (inp) inp.value = '';
    });

    // Shared game mode & settings controls
    this.root.querySelectorAll('[data-game-mode]').forEach((el) => {
      el.addEventListener('click', () => {
        if (isGuest) return;
        this.config.gameMode = el.getAttribute('data-game-mode') as GameMode;
        if (this.config.gameMode === 'carom3c') this.config.targetScore = 12;
        if (this.config.gameMode === 'libre') this.config.targetScore = 25;
        this.notifyLobbySync();
        this.render();
      });
    });

    this.root.querySelector('#ai-diff')?.addEventListener('change', (e) => {
      this.config.aiDifficulty = (e.target as HTMLSelectElement).value as AIDifficulty;
    });
    this.root.querySelector('#target-pts')?.addEventListener('change', (e) => {
      this.config.targetScore = Number((e.target as HTMLSelectElement).value);
      this.notifyLobbySync();
    });
    this.root.querySelector('#sel-assist')?.addEventListener('change', (e) => {
      this.config.assistLevel = (e.target as HTMLSelectElement).value as AssistLevel;
      this.notifyLobbySync();
    });

    this.root.querySelector('#btn-guest-ready')?.addEventListener('click', () => {
      this.guestReady = !this.guestReady;
      const guestName = this.playerNickname.trim() || CHAMPIONS[this.myChampion].name;
      this.cb.onGuestPickChange(this.myChampion, guestName, this.guestReady);
      this.render();
    });

    this.root.querySelector('#btn-start-match')?.addEventListener('click', () => {
      this.config.p1Champion = this.myChampion;
      this.cb.onStartMatch({ ...this.config });
    });
  }

  private notifyLobbySync() {
    if (this.config.matchMode === 'online' && this.onlineRole === 'host') {
      this.cb.onOnlineConfigChange({ ...this.config });
    }
  }
}
