// Shared Hall catalog, auto-scaling rules (50% unlock + hysteresis), and table code mapping
// Used identically by Cloudflare Worker (worker/index.ts) and local Node server (server/index.mjs).

export const HALL_MAX_PLAYERS = 12;
export const HALL_UNLOCK_THRESHOLD = 6; // 50% of 12
export const HALL_CLOSE_HYSTERESIS = 4; // Keep secondary hall open until empty & previous <= 4

const VALID_HALL_CHAMPS = new Set(['redflame', 'streetman', 'stallion', 'nguuma', 'mandan', 'mactuoc']);
const VALID_HALL_CUES = new Set([
  'classic', 'carbon', 'pvc', 'bamboo', 'mop', 'tube', 'ruler', 'katana',
  'phonglon', 'pointer', 'angler', 'dongson', 'recon', 'flux',
  'silverbolt', 'goldpearl', 'platcrystal', 'diamondice', 'mastercrimson',
]);

export function validHallChamp(raw) {
  const mapped = String(raw || '').trim().toLowerCase();
  const s = mapped === 'banhkha' ? 'streetman' : mapped;
  return VALID_HALL_CHAMPS.has(s) ? s : 'redflame';
}

export function validHallCue(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return VALID_HALL_CUES.has(s) ? s : 'classic';
}

export const HALL_CATALOG = [
  {
    id: 'hongvan',
    index: 1,
    name: 'Hồng Vân',
    subtitle: 'Sảnh 1 · CLB Cổ Điển',
    accent: '#ff5e47',
    cloth: '#b72d40',
    codePrefix: 'HV',
    tableCodes: ['HV01', 'HV02', 'HV03', 'HV04'],
    defaultModes: ['pool8', 'pool9', 'libre', 'carom3c'],
  },
  {
    id: 'lamdien',
    index: 2,
    name: 'Lam Điện',
    subtitle: 'Sảnh 2 · Giải Đấu Xanh',
    accent: '#ffa536',
    cloth: '#1c62d4',
    codePrefix: 'LD',
    tableCodes: ['LD01', 'LD02', 'LD03', 'LD04'],
    defaultModes: ['pool8', 'pool9', 'libre', 'carom3c'],
  },
  {
    id: 'moccang',
    index: 3,
    name: 'Mộc Cảng',
    subtitle: 'Sảnh 3 · Phòng Gỗ VIP',
    accent: '#67ecff',
    cloth: '#0a85a2',
    codePrefix: 'MC',
    tableCodes: ['MC01', 'MC02', 'MC03', 'MC04'],
    defaultModes: ['pool8', 'pool9', 'libre', 'carom3c'],
  },
];

export function getHallDef(id) {
  const clean = String(id || '').trim().toLowerCase();
  return HALL_CATALOG.find((h) => h.id === clean) || null;
}

export function parseHallTableCode(code) {
  const up = String(code || '').trim().toUpperCase();
  for (const h of HALL_CATALOG) {
    const idx = h.tableCodes.indexOf(up);
    if (idx >= 0) return { hallId: h.id, tableIndex: idx, hallDef: h };
  }
  return null;
}

export function createDefaultHallTables(hallId) {
  const def = getHallDef(hallId) || HALL_CATALOG[0];
  return def.tableCodes.map((roomCode, index) => ({
    index,
    roomCode,
    gameMode: def.defaultModes[index] || 'pool8',
    assistLevel: 'short',
    targetScore: 12,
    chalkEnabled: true,
    status: 'empty',
    players: [],
    maxPlayers: 2,
    spectators: 0,
    activePlayerIndex: 0,
    balls: undefined,
    calloutText: '',
    calloutUntil: 0,
  }));
}

const VALID_HALL_MODES = new Set(['auto', 'open', 'closed']);

export function createDefaultHallPolicy() {
  return {
    autoScaleEnabled: true,
    unlockThresholdPct: 50,
    maxPlayersPerHall: HALL_MAX_PLAYERS,
    halls: {
      hongvan: { mode: 'auto', maxPlayers: 0, notice: '' },
      lamdien: { mode: 'auto', maxPlayers: 0, notice: '' },
      moccang: { mode: 'auto', maxPlayers: 0, notice: '' },
    },
    updatedAt: 0,
  };
}

export function normalizeHallPolicy(raw) {
  const def = createDefaultHallPolicy();
  if (!raw || typeof raw !== 'object') return def;
  const autoScaleEnabled = typeof raw.autoScaleEnabled === 'boolean' ? raw.autoScaleEnabled : true;
  const unlockThresholdPct = Math.max(
    10,
    Math.min(100, Math.round(Number(raw.unlockThresholdPct) || 50))
  );
  const maxPlayersPerHall = Math.max(
    4,
    Math.min(24, Math.round(Number(raw.maxPlayersPerHall) || HALL_MAX_PLAYERS))
  );
  const halls = {};
  const srcHalls = raw.halls && typeof raw.halls === 'object' ? raw.halls : {};
  for (const h of HALL_CATALOG) {
    const entry = srcHalls[h.id] && typeof srcHalls[h.id] === 'object' ? srcHalls[h.id] : {};
    const rawMode = String(entry.mode || 'auto').trim().toLowerCase();
    const mode = VALID_HALL_MODES.has(rawMode) ? rawMode : 'auto';
    const rawCap = Math.round(Number(entry.maxPlayers) || 0);
    const maxPlayers = rawCap > 0 ? Math.max(4, Math.min(24, rawCap)) : 0;
    const notice = String(entry.notice || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
    halls[h.id] = { mode, maxPlayers, notice };
  }
  return {
    autoScaleEnabled,
    unlockThresholdPct,
    maxPlayersPerHall,
    halls,
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

export function getHallEffectiveMaxPlayers(policy, hallId) {
  const p = normalizeHallPolicy(policy);
  const custom = p.halls?.[hallId]?.maxPlayers || 0;
  return custom > 0 ? custom : p.maxPlayersPerHall;
}

/**
 * Computes auto-scaling + Admin override unlock state:
 * - Per-hall Admin mode: 'open' (force open), 'closed' (maintenance/locked), 'auto' (threshold scaling)
 * - In 'auto' mode: Hall 1 always open; Hall 2 opens at Hall 1 >= threshold%; Hall 3 opens when Hall 1 & 2 >= threshold%
 * @param {Record<string, { players?: number; activeTables?: number }>} statsByHall
 * @param {{ lamdien?: boolean; moccang?: boolean }} [prevUnlocked]
 * @param {any} [rawPolicy]
 */
export function computeHallDirectory(
  statsByHall,
  prevUnlocked = { lamdien: false, moccang: false },
  rawPolicy = undefined
) {
  const policy = normalizeHallPolicy(rawPolicy);
  const cap1 = getHallEffectiveMaxPlayers(policy, 'hongvan');
  const cap2 = getHallEffectiveMaxPlayers(policy, 'lamdien');
  const cap3 = getHallEffectiveMaxPlayers(policy, 'moccang');

  const thresh1 = Math.max(1, Math.ceil((cap1 * policy.unlockThresholdPct) / 100));
  const thresh2 = Math.max(1, Math.ceil((cap2 * policy.unlockThresholdPct) / 100));
  const hyst1 = Math.max(0, thresh1 - 2);
  const hyst2 = Math.max(0, thresh2 - 2);

  const c1 = Math.max(0, Math.floor(Number(statsByHall?.hongvan?.players) || 0));
  const c2 = Math.max(0, Math.floor(Number(statsByHall?.lamdien?.players) || 0));
  const c3 = Math.max(0, Math.floor(Number(statsByHall?.moccang?.players) || 0));

  const m1 = policy.halls.hongvan.mode;
  const m2 = policy.halls.lamdien.mode;
  const m3 = policy.halls.moccang.mode;

  const u1 = m1 !== 'closed';

  let u2 = Boolean(prevUnlocked?.lamdien);
  if (m2 === 'open') {
    u2 = true;
  } else if (m2 === 'closed') {
    u2 = false;
  } else if (!policy.autoScaleEnabled) {
    u2 = c2 > 0;
  } else if (c1 >= thresh1 || c2 > 0) {
    u2 = true;
  } else if (c2 === 0 && c1 <= hyst1) {
    u2 = false;
  }

  let u3 = Boolean(prevUnlocked?.moccang);
  if (m3 === 'open') {
    u3 = true;
  } else if (m3 === 'closed') {
    u3 = false;
  } else if (!policy.autoScaleEnabled) {
    u3 = c3 > 0;
  } else if ((c1 >= thresh1 && c2 >= thresh2) || c3 > 0) {
    u3 = true;
  } else if (c3 === 0 && (c1 <= hyst1 || c2 <= hyst2)) {
    u3 = false;
  }

  const nextUnlocked = { lamdien: u2, moccang: u3 };
  const summaries = HALL_CATALOG.map((def) => {
    const st = statsByHall?.[def.id] || { players: 0, activeTables: 0 };
    const cap = def.id === 'hongvan' ? cap1 : def.id === 'lamdien' ? cap2 : cap3;
    const unlocked = def.id === 'hongvan' ? u1 : def.id === 'lamdien' ? u2 : u3;
    const cfg = policy.halls[def.id];
    return {
      id: def.id,
      index: def.index,
      name: def.name,
      subtitle: def.subtitle,
      accent: def.accent,
      cloth: def.cloth,
      unlocked,
      mode: cfg.mode,
      notice: cfg.notice || undefined,
      players: Math.max(0, Math.min(cap, Math.floor(Number(st.players) || 0))),
      maxPlayers: cap,
      activeTables: Math.max(0, Math.min(4, Math.floor(Number(st.activeTables) || 0))),
    };
  });

  return { summaries, unlocked: nextUnlocked };
}
