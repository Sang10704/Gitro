import {
  CHAMPION_PRICES,
  CUE_PRICES,
  CLOTH_PRICES,
  sanitizeUnlockedChampions,
  sanitizeUnlockedCues,
  sanitizeUnlockedCloths,
} from './rankRules.mjs';

const kinds = {
  champion: [CHAMPION_PRICES, 'Champion', 'redflame', sanitizeUnlockedChampions],
  cue: [CUE_PRICES, 'Cue', 'classic', sanitizeUnlockedCues],
  cloth: [CLOTH_PRICES, 'Cloth', 'navy', sanitizeUnlockedCloths],
};

function aliasItemKey(key) {
  return key === 'champion:banhkha' ? 'champion:streetman' : key;
}

function valid(key) {
  if (typeof key !== 'string') return false;
  const [kind, id, ...extra] = key.split(':');
  return !extra.length && Object.hasOwn(kinds, kind) && Object.hasOwn(kinds[kind][0], id);
}

// Existing mail/code fields also accept a bundle. Legacy singles
// remain permanent. The admin client submits item keys, never expiry dates.
export function encodeReward(body) {
  const days = body.rewardDays ?? 0;
  const keys =
    body.rewardItems ??
    (body.rewardType || body.rewardItemId ? [body.rewardType + ':' + body.rewardItemId] : []);
  if (![0, 1, 3, 7].includes(days) || !Array.isArray(keys) || keys.length > 100 || !keys.every(valid))
    return null;
  const items = [...new Set(keys)];
  return items.length
    ? { rewardType: 'bundle', rewardItemId: JSON.stringify({ items, days }) }
    : { rewardType: '', rewardItemId: '' };
}

export function decodeReward(type, id) {
  if (type === 'bundle') {
    try {
      const { items, days } = JSON.parse(id);
      if (Array.isArray(items) && [0, 1, 3, 7].includes(days))
        return { items: [...new Set(items.map(aliasItemKey).filter(valid))], days };
    } catch {
      /* an invalid attachment grants nothing */
    }
  }
  const key = aliasItemKey(type + ':' + id);
  return { items: valid(key) ? [key] : [], days: 0 };
}

function expiries(user) {
  const raw = user.item_expiries ? JSON.parse(user.item_expiries) : { ...user.itemExpiries };
  if (raw && typeof raw === 'object' && 'champion:banhkha' in raw && !('champion:streetman' in raw)) {
    raw['champion:streetman'] = raw['champion:banhkha'];
  }
  return raw;
}

// Selected gear was historically added by the sanitizers. Never use a rental
// as that legacy ownership hint, even after it expires or rank is recalculated.
export function permanent(user, kind, rank = user.rankPoints ?? user.rank_points) {
  const [, name, fallback, sanitize] = kinds[kind];
  const rawSelected = user['selected' + name] ?? user['selected_' + kind];
  const selected = kind === 'champion' && rawSelected === 'banhkha' ? 'streetman' : rawSelected;
  const raw = user['unlocked' + name + 's'] ?? user['unlocked_' + kind + 's'];
  return sanitize(raw, expiries(user)[kind + ':' + selected] ? fallback : selected, rank);
}

export function inventory(user, now = Date.now()) {
  const times = expiries(user);
  /** @type {Record<string,any>} */
  const out = { itemExpiries: {} };
  for (const [kind, [, name, fallback]] of Object.entries(kinds)) {
    const owned = permanent(user, kind);
    for (const [key, end] of Object.entries(times)) {
      if (end <= now || !valid(key) || !key.startsWith(kind + ':')) continue;
      const id = key.split(':')[1];
      if (!owned.includes(id)) {
        owned.push(id);
        out.itemExpiries[key] = end;
      }
    }
    const rawCurrent = user['selected' + name] ?? user['selected_' + kind];
    const current = kind === 'champion' && rawCurrent === 'banhkha' ? 'streetman' : rawCurrent;
    out['selected' + name] = owned.includes(current) ? current : fallback;
    out['unlocked' + name + 's'] = owned;
  }
  return out;
}

export function grantItems(user, type, id, now) {
  const { items, days } = decodeReward(type, id);
  const times = expiries(user);
  /** @type {Record<string,any>} */
  const out = { itemExpiries: times };
  for (const [kind, [, name]] of Object.entries(kinds)) out['unlocked' + name + 's'] = permanent(user, kind);
  const granted = [];
  for (const key of items) {
    const [kind, item] = key.split(':');
    const owned = out['unlocked' + kinds[kind][1] + 's'];
    if (owned.includes(item)) continue;
    if (days) times[key] = Math.max(now, times[key] || 0) + days * 86400000;
    else {
      owned.push(item);
      delete times[key];
    }
    granted.push(key);
  }
  return { patch: out, granted };
}
