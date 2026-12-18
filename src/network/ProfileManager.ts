import { CHAMPIONS, type ChampionId, type GameMode, type MatchMode } from '../types/game';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  selectedChampion: ChampionId;
  authProvider: 'guest' | 'google';
  matchesPlayed: number;
  wins: number;
  highRun: number;
  createdAt: number;
  updatedAt: number;
}

interface SessionResponse {
  ok?: boolean;
  error?: string;
  user?: UserProfile;
  sessionToken?: string;
  googleClientId?: string;
}

interface GoogleIdentityWindow extends Window {
  google?: {
    accounts?: {
      id?: {
        initialize: (cfg: {
          client_id: string;
          callback: (resp: { credential?: string }) => void;
          auto_select?: boolean;
          cancel_on_tap_outside?: boolean;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: {
            type?: 'standard' | 'icon';
            theme?: 'outline' | 'filled_blue' | 'filled_black';
            size?: 'large' | 'medium' | 'small';
            text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
            shape?: 'rectangular' | 'pill' | 'circle' | 'square';
            logo_alignment?: 'left' | 'center';
            width?: number;
          }
        ) => void;
        disableAutoSelect?: () => void;
      };
    };
  };
}

const SESSION_TOKEN_KEY = 'bida3d_session_token_v1';
const PROFILE_CACHE_KEY = 'bida3d_profile_cache_v1';
const NICK_KEY = 'bida3d_nick';
const CHAMP_KEY = 'bida3d_champ';

function getApiBase(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MP_HTTP_URL;
  return envUrl ? envUrl.replace(/\/$/, '') : '';
}

function buildApiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, val: string) {
  try {
    if (!val) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch {
    // ignore storage quota / privacy mode
  }
}

function validChampion(raw: unknown, fallback: ChampionId = 'braum'): ChampionId {
  const s = String(raw ?? '').trim().toLowerCase() as ChampionId;
  return s in CHAMPIONS ? s : fallback;
}

function buildInitialFallbackProfile(): UserProfile {
  try {
    const cachedRaw = readStorage(PROFILE_CACHE_KEY);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Partial<UserProfile>;
      if (parsed && typeof parsed.id === 'string') {
        return {
          id: parsed.id,
          email: String(parsed.email || ''),
          displayName: String(parsed.displayName || readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
          avatarUrl: String(parsed.avatarUrl || ''),
          selectedChampion: validChampion(parsed.selectedChampion || readStorage(CHAMP_KEY)),
          authProvider: parsed.authProvider === 'google' ? 'google' : 'guest',
          matchesPlayed: Number(parsed.matchesPlayed) || 0,
          wins: Number(parsed.wins) || 0,
          highRun: Number(parsed.highRun) || 0,
          createdAt: Number(parsed.createdAt) || Date.now(),
          updatedAt: Number(parsed.updatedAt) || Date.now(),
        };
      }
    }
  } catch {
    // ignore malformed cache
  }

  const now = Date.now();
  return {
    id: '',
    email: '',
    displayName: (readStorage(NICK_KEY) || 'Cơ thủ').slice(0, 22),
    avatarUrl: '',
    selectedChampion: validChampion(readStorage(CHAMP_KEY), 'braum'),
    authProvider: 'guest',
    matchesPlayed: 0,
    wins: 0,
    highRun: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export class ProfileManager {
  private user: UserProfile = buildInitialFallbackProfile();
  private sessionToken = readStorage(SESSION_TOKEN_KEY);
  private googleClientId =
    ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_CLIENT_ID || '').trim();
  private serverOnline = false;
  private listeners = new Set<(profile: UserProfile) => void>();
  private gsiLoadPromise: Promise<boolean> | null = null;
  private gsiInitializedFor = '';
  private lastRecordedMatchKey = '';

  getProfile(): UserProfile {
    return this.user;
  }

  getGoogleClientId(): string {
    return this.googleClientId;
  }

  isServerBacked(): boolean {
    return this.serverOnline && Boolean(this.user.id);
  }

  isRestrictedInAppWebView(): boolean {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger/i.test(ua);
  }

  subscribe(fn: (profile: UserProfile) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    for (const fn of this.listeners) {
      try {
        fn(this.user);
      } catch {
        // ignore listener failure
      }
    }
  }

  private applyServerResponse(data: SessionResponse) {
    if (typeof data.googleClientId === 'string' && data.googleClientId.trim()) {
      this.googleClientId = data.googleClientId.trim();
    }
    if (typeof data.sessionToken === 'string' && data.sessionToken) {
      this.sessionToken = data.sessionToken;
      writeStorage(SESSION_TOKEN_KEY, data.sessionToken);
    }
    if (data.user && typeof data.user.id === 'string') {
      const u = data.user;
      this.user = {
        id: u.id,
        email: String(u.email || ''),
        displayName: String(u.displayName || 'Cơ thủ').slice(0, 22),
        avatarUrl: String(u.avatarUrl || ''),
        selectedChampion: validChampion(u.selectedChampion, this.user.selectedChampion),
        authProvider: u.authProvider === 'google' ? 'google' : 'guest',
        matchesPlayed: Number(u.matchesPlayed) || 0,
        wins: Number(u.wins) || 0,
        highRun: Number(u.highRun) || 0,
        createdAt: Number(u.createdAt) || Date.now(),
        updatedAt: Number(u.updatedAt) || Date.now(),
      };
      this.serverOnline = true;
      writeStorage(NICK_KEY, this.user.displayName);
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
      writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
      this.emit();
    }
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.sessionToken) {
      headers['Authorization'] = `Bearer ${this.sessionToken}`;
    }
    return headers;
  }

  async initSession(): Promise<UserProfile> {
    const seedNick = encodeURIComponent(this.user.displayName || 'Cơ thủ');
    const seedChamp = encodeURIComponent(this.user.selectedChampion || 'braum');
    try {
      const res = await fetch(
        buildApiUrl(`/api/auth/session?nick=${seedNick}&champ=${seedChamp}`),
        {
          method: 'GET',
          headers: this.sessionToken ? { Authorization: `Bearer ${this.sessionToken}` } : undefined,
          credentials: 'include',
        }
      );
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.applyServerResponse(data);
      }
    } catch {
      // Offline / static preview fallback: keep cached local profile without blocking gameplay
      this.serverOnline = false;
    }
    return this.user;
  }

  async saveProfile(patch: {
    displayName?: string;
    selectedChampion?: ChampionId;
  }): Promise<{ ok: boolean; user: UserProfile; synced: boolean }> {
    if (patch.displayName !== undefined) {
      const cleanName = patch.displayName.replace(/[\r\n\t<>&"]/g, '').trim() || 'Cơ thủ';
      this.user = { ...this.user, displayName: cleanName.slice(0, 22), updatedAt: Date.now() };
      writeStorage(NICK_KEY, this.user.displayName);
    }
    if (patch.selectedChampion !== undefined) {
      const cleanChamp = validChampion(patch.selectedChampion, this.user.selectedChampion);
      this.user = { ...this.user, selectedChampion: cleanChamp, updatedAt: Date.now() };
      writeStorage(CHAMP_KEY, this.user.selectedChampion);
    }
    writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
    this.emit();

    try {
      const res = await fetch(buildApiUrl('/api/profile'), {
        method: 'PUT',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          displayName: this.user.displayName,
          selectedChampion: this.user.selectedChampion,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.applyServerResponse(data);
        return { ok: true, user: this.user, synced: true };
      }
    } catch {
      this.serverOnline = false;
    }
    return { ok: true, user: this.user, synced: false };
  }

  async recordMatchResult(params: {
    matchKey: string;
    matchMode: MatchMode;
    gameMode: GameMode;
    won: boolean;
    highRun: number;
  }): Promise<void> {
    if (params.matchMode !== 'online' && params.matchMode !== 'ai') return;
    if (params.matchKey && params.matchKey === this.lastRecordedMatchKey) return;
    this.lastRecordedMatchKey = params.matchKey;

    const clampedRun = Math.max(0, Math.min(150, Math.floor(params.highRun || 0)));

    // Optimistic local update first so offline / transient network drop still preserves stats locally
    this.user = {
      ...this.user,
      matchesPlayed: this.user.matchesPlayed + 1,
      wins: this.user.wins + (params.won ? 1 : 0),
      highRun: Math.max(this.user.highRun, clampedRun),
      updatedAt: Date.now(),
    };
    writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
    this.emit();

    try {
      const res = await fetch(buildApiUrl('/api/profile/match-result'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          matchMode: params.matchMode,
          gameMode: params.gameMode,
          won: params.won,
          highRun: clampedRun,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.applyServerResponse(data);
      }
    } catch {
      // Keep optimistic cached stats
    }
  }

  async signInWithGoogleCredential(
    credential: string
  ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> {
    try {
      const res = await fetch(buildApiUrl('/api/auth/google'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          credential,
          displayName: this.user.displayName,
          selectedChampion: this.user.selectedChampion,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SessionResponse;
      if (!res.ok || !data.ok || !data.user) {
        return { ok: false, error: data.error || 'Không thể xác thực tài khoản Google.' };
      }
      this.applyServerResponse(data);
      return { ok: true, user: this.user };
    } catch {
      return { ok: false, error: 'Không kết nối được máy chủ xác thực.' };
    }
  }

  async logout(): Promise<{ ok: boolean; user: UserProfile }> {
    const win = window as GoogleIdentityWindow;
    try {
      win.google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // ignore
    }

    try {
      const res = await fetch(buildApiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: this.authHeaders(),
        credentials: 'include',
      });
      if (res.ok) {
        const data = (await res.json()) as SessionResponse;
        this.applyServerResponse(data);
        return { ok: true, user: this.user };
      }
    } catch {
      // Fallback local reset
    }

    this.sessionToken = '';
    writeStorage(SESSION_TOKEN_KEY, '');
    const now = Date.now();
    this.user = {
      id: '',
      email: '',
      displayName: 'Cơ thủ',
      avatarUrl: '',
      selectedChampion: 'braum',
      authProvider: 'guest',
      matchesPlayed: 0,
      wins: 0,
      highRun: 0,
      createdAt: now,
      updatedAt: now,
    };
    writeStorage(NICK_KEY, this.user.displayName);
    writeStorage(CHAMP_KEY, this.user.selectedChampion);
    writeStorage(PROFILE_CACHE_KEY, JSON.stringify(this.user));
    this.emit();
    return { ok: true, user: this.user };
  }

  private loadGoogleScript(): Promise<boolean> {
    const win = window as GoogleIdentityWindow;
    if (win.google?.accounts?.id) return Promise.resolve(true);
    if (this.gsiLoadPromise) return this.gsiLoadPromise;

    this.gsiLoadPromise = new Promise<boolean>((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-bida-gsi="1"]'
      );
      if (existing) {
        existing.addEventListener('load', () => resolve(Boolean(win.google?.accounts?.id)), {
          once: true,
        });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.bidaGsi = '1';
      script.onload = () => resolve(Boolean(win.google?.accounts?.id));
      script.onerror = () => {
        this.gsiLoadPromise = null;
        resolve(false);
      };
      document.head.appendChild(script);
    });
    return this.gsiLoadPromise;
  }

  async mountGoogleButton(
    container: HTMLElement,
    onResult: (res: { ok: boolean; error?: string }) => void
  ): Promise<void> {
    const clientId = this.googleClientId;
    if (!clientId || this.isRestrictedInAppWebView()) return;

    const loaded = await this.loadGoogleScript();
    if (!loaded || !container.isConnected) {
      if (container.isConnected) {
        container.textContent = 'Không tải được dịch vụ Google Sign-In.';
      }
      return;
    }

    const win = window as GoogleIdentityWindow;
    const gsi = win.google?.accounts?.id;
    if (!gsi) return;

    if (this.gsiInitializedFor !== clientId) {
      gsi.initialize({
        client_id: clientId,
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: (resp) => {
          if (!resp?.credential) {
            onResult({ ok: false, error: 'Đăng nhập Google đã bị hủy.' });
            return;
          }
          void this.signInWithGoogleCredential(resp.credential).then(onResult);
        },
      });
      this.gsiInitializedFor = clientId;
    }

    container.innerHTML = '';
    gsi.renderButton(container, {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      text: 'signin_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: 280,
    });
  }
}
