// Shared rank, coin reward, anti-abuse, and security helpers (used by Node server & Cloudflare Worker).

export const SOLE_ADMIN_USERNAME = 'sang_107';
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
  return String(acc.username ?? '').trim().toLowerCase() === SOLE_ADMIN_USERNAME;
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

export const FREE_CHAMPIONS = ['braum', 'ekko'];

export const CHAMPION_SALE_DISCOUNT_PCT = 80;

export const CHAMPION_ORIGINAL_PRICES = {
  braum: 0,
  ekko: 0,
  nasus: 300,
  masteryi: 500,
  naruto: 800,
  spiderman: 1000,
};

export const CHAMPION_PRICES = Object.fromEntries(
  Object.entries(CHAMPION_ORIGINAL_PRICES).map(([id, orig]) => [
    id,
    orig > 0 ? Math.max(1, Math.round((orig * (100 - CHAMPION_SALE_DISCOUNT_PCT)) / 100)) : 0,
  ])
);

export const INITIAL_COINS = 100;
export const AI_DAILY_REWARD_CAP = 10;
export const AI_DAILY_STATS_CAP = 25;
export const AI_MIN_MATCH_INTERVAL_MS = 20_000;
export const AI_MAX_HIGHRUN_CLAIM = 25;
export const RANK_MIN_VALID_SHOTS = 3;
export const RANK_MIN_MATCH_DURATION_MS = 15_000;
export const RANK_PAIR_WINDOW_MS = 4 * 60 * 60_000;
export const RANK_PAIR_MAX_FULL_REWARDS = 2;
export const RANK_SAME_IP_MAX_REWARDS = 1;
export const RANK_FEEDER_MAX_AGE_MS = 12 * 60 * 60_000;
export const RANK_FEEDER_MAX_MATCHES = 2;
export const RANK_FEEDER_DAILY_CAP = 2;
export const MAX_CONCURRENT_ACCOUNTS_PER_IP = 2;
export const MAX_CONCURRENT_SOCKETS_PER_IP = 4;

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
  online: { win: 35, loss: 15 },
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

export function sanitizeUnlockedChampions(raw, selectedChampion = 'braum') {
  const out = new Set(FREE_CHAMPIONS);
  const validAll = Object.keys(CHAMPION_PRICES);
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
  const sel = String(selectedChampion || '').trim().toLowerCase();
  if (validAll.includes(sel)) out.add(sel);
  return Array.from(out);
}
