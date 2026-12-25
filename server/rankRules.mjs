// Shared rank, coin reward, anti-abuse, and security helpers (used by Node server & Cloudflare Worker).

export const SOLE_ADMIN_USERNAME = 'sang_107';
export const COADMIN_SEED_USERNAMES = ['hoanglan', 'thanklan2004', 'dat_1234'];
export const COADMIN_PERM_KEYS = [
  'view_overview',
  'view_users',
  'view_rooms_halls',
  'free_shop',
  'grant_verified',
  'moderate_chat',
  'close_zombie_rooms',
  'hall_announce',
  'view_audit_logs',
];
export const DEFAULT_COADMIN_PERMS = {
  view_overview: true,
  view_users: true,
  view_rooms_halls: true,
  free_shop: true,
  grant_verified: false,
  moderate_chat: false,
  close_zombie_rooms: false,
  hall_announce: false,
  view_audit_logs: false,
};

export function normalizeCoAdminPerms(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) obj = {};
    else {
      try {
        obj = JSON.parse(trimmed);
      } catch {
        obj = {};
      }
    }
  }
  const src = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  const out = {};
  for (const key of COADMIN_PERM_KEYS) {
    out[key] = typeof src[key] === 'boolean' ? src[key] : Boolean(DEFAULT_COADMIN_PERMS[key]);
  }
  return out;
}

export function normalizeRole(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'admin') return 'admin';
  if (s === 'coadmin') return 'coadmin';
  return 'player';
}

export function normalizeDisplayNameKey(raw) {
  return stripInvisibleChars(raw)
    .replace(/[\r\n\t<>&"]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const ADMIN_COMPACT_ALIASES = new Set([
  'cầnthơ',
  'cantho',
  'sang_107',
  'sang107',
  'quantri',
  'quantrivien',
  'hethong',
]);

export function stripInvisibleChars(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '');
}

export function sanitizeDisplayName(raw, fallback = 'Cơ thủ') {
  const cleaned = stripInvisibleChars(raw)
    .replace(/[\r\n\t<>&"]/g, '')
    .trim();
  return (cleaned || fallback).slice(0, 22);
}

export function sanitizeCleanText(raw, maxLen = 160) {
  return stripInvisibleChars(raw)
    .replace(/[\r\n\t<>&"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeAdminAliasToken(raw) {
  const cleaned = stripInvisibleChars(raw)
    .trim()
    .toLowerCase();
  return cleaned.replace(/[\s._-]+/g, '');
}

export function isReservedAdminDisplayName(raw) {
  const stripped = stripInvisibleChars(raw)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const folded = stripped
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0111/g, 'd');
  const compact = stripped.replace(/[\s._-]+/g, '');
  const compactFolded = folded.replace(/[\s._-]+/g, '');
  return (
    stripped === 'cần thơ' ||
    folded === 'can tho' ||
    stripped === 'sang_107' ||
    ADMIN_COMPACT_ALIASES.has(compact) ||
    ADMIN_COMPACT_ALIASES.has(compactFolded)
  );
}

export function isValidEmail(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return true;
  return s.length <= 120 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(s);
}

export function normalizePairKey(a, b) {
  const idA = String(a ?? '').trim();
  const idB = String(b ?? '').trim();
  return idA <= idB ? `${idA}:${idB}` : `${idB}:${idA}`;
}

export function isStrictAdminAccount(acc) {
  if (!acc || acc.authProvider === 'guest' || acc.auth_provider === 'guest') return false;
  if (acc.role === 'admin') return true;
  return String(acc.username ?? '').trim().toLowerCase() === SOLE_ADMIN_USERNAME;
}

export function isCoAdminAccount(acc) {
  if (!acc || acc.authProvider === 'guest' || acc.auth_provider === 'guest') return false;
  if (isStrictAdminAccount(acc)) return false;
  return acc.role === 'coadmin';
}

export function hasCoAdminPerm(acc, perm) {
  if (isStrictAdminAccount(acc)) return true;
  if (!isCoAdminAccount(acc)) return false;
  const perms = normalizeCoAdminPerms(acc.coAdminPerms ?? acc.coadmin_perms);
  return perms[perm] === true;
}

export function isAllowedHttpOrigin(originHeader, requestOrigin, extraAllowedEnv = '') {
  const rawOrigin = String(originHeader || '').trim();
  if (!rawOrigin) return true;
  let parsed;
  let reqParsed;
  try {
    parsed = new URL(rawOrigin);
    reqParsed = new URL(String(requestOrigin || 'http://localhost'));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.origin === reqParsed.origin) return true;

  const isLocalHost = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  if (isLocalHost(parsed.hostname) && isLocalHost(reqParsed.hostname)) {
    return true;
  }

  if (extraAllowedEnv) {
    const extras = String(extraAllowedEnv)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (extras.includes(parsed.origin)) return true;
  }
  return false;
}

export const FREE_CHAMPIONS = ['redflame'];

export const CHAMPION_SALE_DISCOUNT_PCT = 0;

export const CHAMPION_ORIGINAL_PRICES = {
  redflame: 0,
  streetman: 1599,
  stallion: 1999,
  nguuma: 1999,
  mandan: 1999,
  mactuoc: 1999,
};

const mapLegacyChampionId = (raw) => {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'banhkha' ? 'streetman' : s;
};

export const CHAMPION_PRICES = { ...CHAMPION_ORIGINAL_PRICES };

export const FREE_CUES = ['classic'];

export const RANK_REWARD_CUES = {
  silverbolt: { minRankPoints: 100, tierId: 'silver', tierName: 'Bạc' },
  goldpearl: { minRankPoints: 250, tierId: 'gold', tierName: 'Vàng' },
  platcrystal: { minRankPoints: 450, tierId: 'platinum', tierName: 'Bạch Kim' },
  diamondice: { minRankPoints: 700, tierId: 'diamond', tierName: 'Kim Cương' },
  mastercrimson: { minRankPoints: 1000, tierId: 'master', tierName: 'Cao Thủ' },
};

export function getCueRankRequirement(id) {
  const key = String(id ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(RANK_REWARD_CUES, key) ? RANK_REWARD_CUES[key] : null;
}

export const CUE_ORIGINAL_PRICES = {
  classic: 0,
  pvc: 250,
  bamboo: 350,
  tube: 380,
  ruler: 420,
  mop: 450,
  katana: 750,
  phonglon: 1999,
  pointer: 1999,
  angler: 1999,
  dongson: 9999,
  recon: 1599,
  flux: 1999,
  carbon: 900,
  silverbolt: 0,
  goldpearl: 0,
  platcrystal: 0,
  diamondice: 0,
  mastercrimson: 0,
};

export const CUE_PRICES = { ...CUE_ORIGINAL_PRICES };

export const FREE_CLOTHS = ['navy'];

export const CLOTH_ORIGINAL_PRICES = {
  navy: 0,
  emerald: 220,
  slate: 280,
  burgundy: 340,
  camel: 360,
  charcoal: 420,
  royalpurple: 460,
  gitro_navy: 580,
  gitro_wine: 680,
  gitro_obsidian: 850,
};

export const CLOTH_PRICES = { ...CLOTH_ORIGINAL_PRICES };

export function computeFinalShopPrice(basePrice, discountPct) {
  const base = Math.max(0, Math.min(500_000, Math.round(Number(basePrice) || 0)));
  if (base <= 0) return 0;
  const pct = Math.max(0, Math.min(100, Math.round(Number(discountPct) || 0)));
  return Math.max(0, Math.round((base * (100 - pct)) / 100));
}

export function buildDefaultShopCatalog() {
  const champions = {};
  for (const [id, base] of Object.entries(CHAMPION_ORIGINAL_PRICES)) {
    champions[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  const cues = {};
  for (const [id, base] of Object.entries(CUE_ORIGINAL_PRICES)) {
    cues[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  const cloths = {};
  for (const [id, base] of Object.entries(CLOTH_ORIGINAL_PRICES)) {
    cloths[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  return { champions, cues, cloths, updatedAt: 0 };
}

export function normalizeShopCatalog(raw) {
  const fallback = buildDefaultShopCatalog();
  if (!raw || typeof raw !== 'object') return fallback;
  const rawChamps = raw.champions && typeof raw.champions === 'object' ? raw.champions : {};
  const rawCues = raw.cues && typeof raw.cues === 'object' ? raw.cues : {};
  const rawCloths = raw.cloths && typeof raw.cloths === 'object' ? raw.cloths : {};

  for (const [id, orig] of Object.entries(CHAMPION_ORIGINAL_PRICES)) {
    if (FREE_CHAMPIONS.includes(id)) {
      fallback.champions[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = rawChamps[id] ?? (id === 'streetman' ? rawChamps.banhkha : undefined);
    const parsedBase =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : 0;
    const base = parsedBase > 0 ? parsedBase : orig;
    const discountPct =
      entry && Number.isFinite(Number(entry.discountPct))
        ? Math.max(0, Math.min(100, Math.round(Number(entry.discountPct))))
        : 0;
    fallback.champions[id] = {
      basePrice: base,
      discountPct,
      finalPrice: computeFinalShopPrice(base, discountPct),
    };
  }

  for (const [id, orig] of Object.entries(CUE_ORIGINAL_PRICES)) {
    if (FREE_CUES.includes(id) || getCueRankRequirement(id)) {
      fallback.cues[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = rawCues[id];
    const parsedBase =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : 0;
    const base = parsedBase > 0 ? parsedBase : orig;
    const discountPct =
      entry && Number.isFinite(Number(entry.discountPct))
        ? Math.max(0, Math.min(100, Math.round(Number(entry.discountPct))))
        : 0;
    fallback.cues[id] = {
      basePrice: base,
      discountPct,
      finalPrice: computeFinalShopPrice(base, discountPct),
    };
  }

  for (const [id, orig] of Object.entries(CLOTH_ORIGINAL_PRICES)) {
    if (FREE_CLOTHS.includes(id)) {
      fallback.cloths[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = rawCloths[id];
    const parsedBase =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : 0;
    const base = parsedBase > 0 ? parsedBase : orig;
    const discountPct =
      entry && Number.isFinite(Number(entry.discountPct))
        ? Math.max(0, Math.min(100, Math.round(Number(entry.discountPct))))
        : 0;
    fallback.cloths[id] = {
      basePrice: base,
      discountPct,
      finalPrice: computeFinalShopPrice(base, discountPct),
    };
  }

  fallback.updatedAt = Number.isFinite(Number(raw.updatedAt))
    ? Math.max(0, Math.floor(Number(raw.updatedAt)))
    : 0;
  return fallback;
}

export const INITIAL_COINS = 100;
export const AI_DAILY_REWARD_CAP = 10;
export const AI_DAILY_STATS_CAP = 25;
export const AI_MIN_MATCH_INTERVAL_MS = 20_000;
export const AI_MAX_HIGHRUN_CLAIM = 25;
export const RANK_MIN_VALID_SHOTS = 3;
export const RANK_MIN_MATCH_DURATION_MS = 15_000;
export const RANK_PAIR_WINDOW_MS = 4 * 60 * 60_000;
export const RANK_PAIR_MAX_FULL_REWARDS = 2;
export const CASUAL_PAIR_MAX_REWARDS = 10;
export const RANK_SAME_IP_MAX_REWARDS = 1;
export const RANK_FEEDER_MAX_AGE_MS = 12 * 60 * 60_000;
export const RANK_FEEDER_MAX_MATCHES = 2;
export const RANK_FEEDER_DAILY_CAP = 2;
export const MAX_CONCURRENT_ACCOUNTS_PER_IP = 6;
export const MAX_CONCURRENT_SOCKETS_PER_IP = 10;

export function isLoopbackIp(rawIp) {
  const s = String(rawIp ?? '').trim().toLowerCase();
  return (
    !s ||
    s === 'local' ||
    s === 'localhost' ||
    s === '127.0.0.1' ||
    s === '::1' ||
    s === '::ffff:127.0.0.1' ||
    s.startsWith('127.')
  );
}

function expandIpv6(ip) {
  const zoneIdx = ip.indexOf('%');
  const clean = (zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip).toLowerCase();
  if (clean.startsWith('::ffff:')) {
    const v4 = clean.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return { isV4: true, v4 };
  }
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const groups = [
    ...left,
    ...Array(halves.length === 2 ? missing : 0).fill('0'),
    ...right,
  ];
  if (groups.length !== 8) return null;
  return {
    isV4: false,
    groups: groups.map((g) => g.padStart(4, '0').slice(-4)),
  };
}

export function normalizeClientIpKey(rawIp) {
  const s = String(rawIp ?? '').trim().toLowerCase();
  if (isLoopbackIp(s)) return 'loopback';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) {
    return `v4:${s}`;
  }
  const parsed = expandIpv6(s);
  if (parsed?.isV4) {
    return isLoopbackIp(parsed.v4) ? 'loopback' : `v4:${parsed.v4}`;
  }
  if (parsed?.groups) {
    return `v6:${parsed.groups.slice(0, 4).join(':')}/64`;
  }
  return s ? `raw:${s.slice(0, 48)}` : 'loopback';
}

export function normalizeClientSubnetKey(rawIp) {
  const key = normalizeClientIpKey(rawIp);
  if (key === 'loopback') return 'loopback';
  if (key.startsWith('v4:')) {
    const parts = key.slice(3).split('.');
    return `s4:${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  if (key.startsWith('v6:')) {
    const groups = key.slice(3).split('/');
    const g = groups[0].split(':');
    return `s6:${g.slice(0, 3).join(':')}/48`;
  }
  return key;
}

export function maskClientIpHint(rawIp) {
  const key = normalizeClientIpKey(rawIp);
  if (key === 'loopback') return 'local';
  if (key.startsWith('v4:')) {
    const p = key.slice(3).split('.');
    return `${p[0]}.${p[1]}.x.x`;
  }
  if (key.startsWith('v6:')) {
    return `${key.slice(3, 12)}::/64`;
  }
  return 'net';
}

export const COIN_REWARDS = {
  rank: { win: 50, loss: 20, forfeit: 0 },
  online: { win: 35, loss: 15, forfeit: 0 },
  ai: { win: 15, loss: 5 },
};

export const RANK_TIERS = [
  { id: 'bronze', name: 'Đồng', min: 0, max: 99, win: 25, loss: 0, color: '#d98348', glow: 'rgba(217, 131, 72, 0.42)' },
  { id: 'silver', name: 'Bạc', min: 100, max: 249, win: 25, loss: 10, color: '#cbd5e1', glow: 'rgba(203, 213, 225, 0.42)' },
  { id: 'gold', name: 'Vàng', min: 250, max: 449, win: 22, loss: 15, color: '#facc15', glow: 'rgba(250, 204, 21, 0.48)' },
  { id: 'platinum', name: 'Bạch Kim', min: 450, max: 699, win: 20, loss: 18, color: '#a5b4fc', glow: 'rgba(165, 180, 252, 0.48)' },
  { id: 'diamond', name: 'Kim Cương', min: 700, max: 999, win: 18, loss: 20, color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.55)' },
  { id: 'master', name: 'Cao Thủ', min: 1000, max: Infinity, win: 15, loss: 22, color: '#fb7185', glow: 'rgba(251, 113, 133, 0.62)' },
];

export function sanitizeRankPoints(raw) {
  const n = Math.floor(Number(raw) || 0);
  return Math.max(0, Math.min(99_999, Number.isFinite(n) ? n : 0));
}

export function sanitizeCoins(raw) {
  const n = Math.floor(Number(raw) || 0);
  return Math.max(0, Math.min(9_999_999, Number.isFinite(n) ? n : 0));
}

export function getRankTier(points) {
  const rp = sanitizeRankPoints(points);
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (rp >= RANK_TIERS[i].min) return RANK_TIERS[i];
  }
  return RANK_TIERS[0];
}

export function calcRankDelta(points, won) {
  const rp = sanitizeRankPoints(points);
  const tier = getRankTier(rp);
  if (won) return tier.win;
  const drop = Math.min(rp, tier.loss);
  return drop > 0 ? -drop : 0;
}

export function sanitizeUnlockedChampions(raw, selectedChampion = 'redflame') {
  const out = new Set(FREE_CHAMPIONS);
  const validAll = Object.keys(CHAMPION_PRICES);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = mapLegacyChampionId(item);
      if (validAll.includes(id)) out.add(id);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const id = mapLegacyChampionId(item);
          if (validAll.includes(id)) out.add(id);
        }
      }
    } catch {
      // ignore malformed json
    }
  }
  const sel = mapLegacyChampionId(selectedChampion);
  if (validAll.includes(sel)) out.add(sel);
  return Array.from(out);
}

export function sanitizeCue(raw, fallback = 'classic') {
  const id = String(raw ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(CUE_PRICES, id) ? id : fallback;
}

export function sanitizeUnlockedCues(raw, selectedCue = 'classic', rankPoints = 0) {
  const out = new Set(FREE_CUES);
  const validAll = Object.keys(CUE_PRICES);
  const rp = Math.max(0, Math.floor(Number(rankPoints) || 0));
  for (const [rewardCueId, rule] of Object.entries(RANK_REWARD_CUES)) {
    if (validAll.includes(rewardCueId) && rp >= rule.minRankPoints) {
      out.add(rewardCueId);
    }
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item || '').trim().toLowerCase();
      if (validAll.includes(id)) out.add(id);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const id = String(item || '').trim().toLowerCase();
          if (validAll.includes(id)) out.add(id);
        }
      }
    } catch {
      // ignore malformed json
    }
  }
  const sel = String(selectedCue || '').trim().toLowerCase();
  if (validAll.includes(sel)) out.add(sel);
  return Array.from(out);
}

export function sanitizeCloth(raw, fallback = 'navy') {
  const id = String(raw ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(CLOTH_PRICES, id) ? id : fallback;
}

export function sanitizeUnlockedCloths(raw, selectedCloth = 'navy') {
  const out = new Set(FREE_CLOTHS);
  const validAll = Object.keys(CLOTH_PRICES);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = String(item || '').trim().toLowerCase();
      if (validAll.includes(id)) out.add(id);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const id = String(item || '').trim().toLowerCase();
          if (validAll.includes(id)) out.add(id);
        }
      }
    } catch {
      // ignore malformed json
    }
  }
  const sel = String(selectedCloth || '').trim().toLowerCase();
  if (validAll.includes(sel)) out.add(sel);
  return Array.from(out);
}

export const MAX_FRIENDS_PER_USER = 100;
export const MAX_PENDING_FRIEND_REQUESTS = 20;
export const MAX_RECENT_MATCHES = 10;

export function sanitizeBio(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t<>]/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(?:www\.|discord\.gg\/)\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 60);
}

export function normalizeModeStats(raw) {
  let src = raw;
  if (typeof src === 'string' && src.trim()) {
    try {
      src = JSON.parse(src);
    } catch {
      src = null;
    }
  }
  const obj = src && typeof src === 'object' ? src : {};
  const p = obj.pool && typeof obj.pool === 'object' ? obj.pool : {};
  const c = obj.carom && typeof obj.carom === 'object' ? obj.carom : {};
  const clampInt = (v, cap = 999_999) =>
    Number.isFinite(Number(v)) ? Math.max(0, Math.min(cap, Math.floor(Number(v)))) : 0;
  const poolMatches = clampInt(p.matches);
  const poolWins = Math.min(poolMatches, clampInt(p.wins));
  const caromMatches = clampInt(c.matches);
  const caromWins = Math.min(caromMatches, clampInt(c.wins));
  return {
    pool: {
      matches: poolMatches,
      wins: poolWins,
      highRun: clampInt(p.highRun, 999),
    },
    carom: {
      matches: caromMatches,
      wins: caromWins,
      highRun: clampInt(c.highRun, 999),
    },
  };
}

export function appendModeStatOutcome(rawStats, gameMode, won, highRun = 0) {
  const next = normalizeModeStats(rawStats);
  const isCarom = gameMode === 'carom3c' || gameMode === 'libre';
  const bucket = isCarom ? next.carom : next.pool;
  const run = Number.isFinite(Number(highRun)) ? Math.max(0, Math.min(999, Math.floor(Number(highRun)))) : 0;
  bucket.matches += 1;
  if (won) bucket.wins += 1;
  if (run > bucket.highRun) bucket.highRun = run;
  return next;
}

export function normalizeRecentMatches(raw) {
  let list = raw;
  if (typeof list === 'string' && list.trim()) {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const validModes = new Set(['pool8', 'pool9', 'carom3c', 'libre']);
  const validChamps = new Set(Object.keys(CHAMPION_PRICES));
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const mode = validModes.has(item.mode) ? item.mode : 'pool8';
    const mappedOppChamp = mapLegacyChampionId(item.oppChampion);
    const oppChampion = validChamps.has(mappedOppChamp) ? mappedOppChamp : 'redflame';
    out.push({
      mode,
      isRanked: Boolean(item.isRanked),
      won: Boolean(item.won),
      oppUid: typeof item.oppUid === 'string' ? item.oppUid.slice(0, 48) : '',
      oppName: sanitizeDisplayName(item.oppName, 'Đối thủ'),
      oppChampion,
      highRun: Number.isFinite(Number(item.highRun))
        ? Math.max(0, Math.min(999, Math.floor(Number(item.highRun))))
        : 0,
      rpDelta: Number.isFinite(Number(item.rpDelta))
        ? Math.max(-500, Math.min(500, Math.trunc(Number(item.rpDelta))))
        : 0,
      coinsDelta: Number.isFinite(Number(item.coinsDelta))
        ? Math.max(-99999, Math.min(99999, Math.trunc(Number(item.coinsDelta))))
        : 0,
      ts: Number.isFinite(Number(item.ts)) ? Math.max(0, Math.floor(Number(item.ts))) : 0,
    });
    if (out.length >= MAX_RECENT_MATCHES) break;
  }
  return out;
}

export function prependRecentMatch(rawList, entry) {
  const prev = normalizeRecentMatches(rawList);
  return normalizeRecentMatches([entry, ...prev]).slice(0, MAX_RECENT_MATCHES);
}

export function canonicalFriendPair(uid1, uid2) {
  const a = String(uid1 || '').trim();
  const b = String(uid2 || '').trim();
  if (!a || !b || a === b) return null;
  return a < b
    ? { userA: a, userB: b, callerIsA: true }
    : { userA: b, userB: a, callerIsA: false };
}
