import type { ChampionId, ClothId, CueId } from './game';

export type RankTierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'master';

export interface RankTierDef {
  id: RankTierId;
  name: string;
  min: number;
  max: number;
  win: number;
  loss: number;
  color: string;
  glow: string;
}

export const FREE_CHAMPIONS: readonly ChampionId[] = ['redflame'];

export const CHAMPION_SALE_DISCOUNT_PCT = 0;

export const CHAMPION_ORIGINAL_PRICES: Record<ChampionId, number> = {
  redflame: 0,
  streetman: 1599,
  stallion: 1999,
  nguuma: 1999,
  mandan: 1999,
  mactuoc: 1999,
};

export const CHAMPION_PRICES: Record<ChampionId, number> = {
  ...CHAMPION_ORIGINAL_PRICES,
};

export const FREE_CUES: readonly CueId[] = ['classic'];

export interface RankRewardRequirement {
  minRankPoints: number;
  tierId: RankTierId;
  tierName: string;
}

export const RANK_REWARD_CUES: Partial<Record<CueId, RankRewardRequirement>> = {
  silverbolt: { minRankPoints: 100, tierId: 'silver', tierName: 'Bạc' },
  goldpearl: { minRankPoints: 250, tierId: 'gold', tierName: 'Vàng' },
  platcrystal: { minRankPoints: 450, tierId: 'platinum', tierName: 'Bạch Kim' },
  diamondice: { minRankPoints: 700, tierId: 'diamond', tierName: 'Kim Cương' },
  mastercrimson: { minRankPoints: 1000, tierId: 'master', tierName: 'Cao Thủ' },
};

export function getCueRankRequirement(id: CueId): RankRewardRequirement | null {
  return RANK_REWARD_CUES[id] ?? null;
}

export type CueQualityId = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface CueQualityDef {
  id: CueQualityId;
  label: string;
}

export const CUE_QUALITIES: Record<CueQualityId, CueQualityDef> = {
  common: { id: 'common', label: 'Phổ thông' },
  uncommon: { id: 'uncommon', label: 'Tinh xảo' },
  rare: { id: 'rare', label: 'Hiếm' },
  epic: { id: 'epic', label: 'Sử thi' },
  legendary: { id: 'legendary', label: 'Huyền thoại' },
};

/**
 * Determine cue quality strictly from basePrice (original price, ignoring any discount).
 * Rank-reward cues (basePrice = 0) inherit quality from their rank tier.
 */
export function getCueQuality(basePrice: number, rankReq?: RankRewardRequirement | null): CueQualityDef {
  if (rankReq) {
    if (rankReq.tierId === 'master') return CUE_QUALITIES.legendary;
    if (rankReq.tierId === 'diamond' || rankReq.tierId === 'platinum') return CUE_QUALITIES.epic;
    if (rankReq.tierId === 'gold') return CUE_QUALITIES.rare;
    return CUE_QUALITIES.uncommon;
  }
  const base = Math.max(0, Math.round(Number(basePrice) || 0));
  if (base >= 5000) return CUE_QUALITIES.legendary;
  if (base >= 1500) return CUE_QUALITIES.epic;
  if (base >= 700) return CUE_QUALITIES.rare;
  if (base >= 300) return CUE_QUALITIES.uncommon;
  return CUE_QUALITIES.common;
}

export const CUE_ORIGINAL_PRICES: Record<CueId, number> = {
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

export const CUE_PRICES: Record<CueId, number> = {
  ...CUE_ORIGINAL_PRICES,
};

export const FREE_CLOTHS: readonly ClothId[] = ['navy'];

export const CLOTH_ORIGINAL_PRICES: Record<ClothId, number> = {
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

export const CLOTH_PRICES: Record<ClothId, number> = {
  ...CLOTH_ORIGINAL_PRICES,
};

export interface ShopItemPricing {
  basePrice: number;
  discountPct: number;
  finalPrice: number;
}

export interface ShopCatalogConfig {
  champions: Record<ChampionId, ShopItemPricing>;
  cues: Record<CueId, ShopItemPricing>;
  cloths: Record<ClothId, ShopItemPricing>;
  updatedAt: number;
}

export function computeFinalShopPrice(basePrice: number, discountPct: number): number {
  const base = Math.max(0, Math.min(500_000, Math.round(Number(basePrice) || 0)));
  if (base <= 0) return 0;
  const pct = Math.max(0, Math.min(100, Math.round(Number(discountPct) || 0)));
  return Math.max(0, Math.round((base * (100 - pct)) / 100));
}

export function buildDefaultShopCatalog(): ShopCatalogConfig {
  const champions = {} as Record<ChampionId, ShopItemPricing>;
  for (const [id, base] of Object.entries(CHAMPION_ORIGINAL_PRICES) as Array<[ChampionId, number]>) {
    champions[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  const cues = {} as Record<CueId, ShopItemPricing>;
  for (const [id, base] of Object.entries(CUE_ORIGINAL_PRICES) as Array<[CueId, number]>) {
    cues[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  const cloths = {} as Record<ClothId, ShopItemPricing>;
  for (const [id, base] of Object.entries(CLOTH_ORIGINAL_PRICES) as Array<[ClothId, number]>) {
    cloths[id] = { basePrice: base, discountPct: 0, finalPrice: base };
  }
  return { champions, cues, cloths, updatedAt: 0 };
}

export function normalizeShopCatalog(raw: unknown): ShopCatalogConfig {
  const fallback = buildDefaultShopCatalog();
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Record<string, unknown>;
  const rawChamps = (src.champions && typeof src.champions === 'object' ? src.champions : {}) as Record<string, unknown>;
  const rawCues = (src.cues && typeof src.cues === 'object' ? src.cues : {}) as Record<string, unknown>;
  const rawCloths = (src.cloths && typeof src.cloths === 'object' ? src.cloths : {}) as Record<string, unknown>;

  for (const id of Object.keys(CHAMPION_ORIGINAL_PRICES) as ChampionId[]) {
    if (FREE_CHAMPIONS.includes(id)) {
      fallback.champions[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = (rawChamps[id] ?? (id === 'streetman' ? rawChamps.banhkha : undefined)) as Record<string, unknown> | undefined;
    const parsedBase =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : 0;
    const base = parsedBase > 0 ? parsedBase : CHAMPION_ORIGINAL_PRICES[id];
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

  for (const id of Object.keys(CUE_ORIGINAL_PRICES) as CueId[]) {
    if (FREE_CUES.includes(id) || getCueRankRequirement(id)) {
      fallback.cues[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = rawCues[id] as Record<string, unknown> | undefined;
    const base =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : CUE_ORIGINAL_PRICES[id];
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

  for (const id of Object.keys(CLOTH_ORIGINAL_PRICES) as ClothId[]) {
    if (FREE_CLOTHS.includes(id)) {
      fallback.cloths[id] = { basePrice: 0, discountPct: 0, finalPrice: 0 };
      continue;
    }
    const entry = rawCloths[id] as Record<string, unknown> | undefined;
    const base =
      entry && Number.isFinite(Number(entry.basePrice))
        ? Math.max(0, Math.min(500_000, Math.round(Number(entry.basePrice))))
        : CLOTH_ORIGINAL_PRICES[id];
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

  fallback.updatedAt = Number.isFinite(Number(src.updatedAt)) ? Math.max(0, Math.floor(Number(src.updatedAt))) : 0;
  return fallback;
}

export const RANK_TIERS: readonly RankTierDef[] = [
  { id: 'bronze', name: 'Đồng', min: 0, max: 99, win: 25, loss: 0, color: '#d98348', glow: 'rgba(217, 131, 72, 0.42)' },
  { id: 'silver', name: 'Bạc', min: 100, max: 249, win: 25, loss: 10, color: '#cbd5e1', glow: 'rgba(203, 213, 225, 0.42)' },
  { id: 'gold', name: 'Vàng', min: 250, max: 449, win: 22, loss: 15, color: '#facc15', glow: 'rgba(250, 204, 21, 0.48)' },
  { id: 'platinum', name: 'Bạch Kim', min: 450, max: 699, win: 20, loss: 18, color: '#a5b4fc', glow: 'rgba(165, 180, 252, 0.48)' },
  { id: 'diamond', name: 'Kim Cương', min: 700, max: 999, win: 18, loss: 20, color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.55)' },
  { id: 'master', name: 'Cao Thủ', min: 1000, max: Infinity, win: 15, loss: 22, color: '#fb7185', glow: 'rgba(251, 113, 133, 0.62)' },
];

export interface LeaderboardEntry {
  rank: number;
  id: string;
  username?: string;
  displayName: string;
  selectedChampion: ChampionId;
  rankPoints: number;
  rankWins: number;
  rankLosses: number;
  matchesPlayed: number;
  wins: number;
  highRun?: number;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
}

export interface CasualSettleEntry {
  userId: string;
  seat: number;
  won: boolean;
  coinsDelta: number;
  coins: number;
  pairCapped?: boolean;
}

export interface RankSettleEntry {
  userId: string;
  seat: number;
  won: boolean;
  forfeit?: boolean;
  coinsDelta: number;
  rankDelta: number;
  oldRankPoints: number;
  newRankPoints: number;
  coins: number;
}

export interface MatchRewardSummary {
  isRanked: boolean;
  won: boolean;
  coinsDelta: number;
  rankDelta: number;
  oldRankPoints: number;
  newRankPoints: number;
  oldTier: RankTierDef;
  newTier: RankTierDef;
  promoted: boolean;
  demoted: boolean;
  pairCapped?: boolean;
}

export function getRankTier(points: number): RankTierDef {
  const rp = Math.max(0, Math.floor(Number(points) || 0));
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (rp >= RANK_TIERS[i].min) return RANK_TIERS[i];
  }
  return RANK_TIERS[0];
}

export function getNextRankTier(points: number): RankTierDef | null {
  const curr = getRankTier(points);
  const idx = RANK_TIERS.findIndex((t) => t.id === curr.id);
  return idx >= 0 && idx < RANK_TIERS.length - 1 ? RANK_TIERS[idx + 1] : null;
}

export function getTierProgress(points: number): {
  tier: RankTierDef;
  next: RankTierDef | null;
  pct: number;
  remaining: number;
} {
  const rp = Math.max(0, Math.floor(Number(points) || 0));
  const tier = getRankTier(rp);
  const next = getNextRankTier(rp);
  if (!next) {
    return { tier, next: null, pct: 100, remaining: 0 };
  }
  const span = Math.max(1, next.min - tier.min);
  const pct = Math.max(0, Math.min(100, Math.round(((rp - tier.min) / span) * 100)));
  return { tier, next, pct, remaining: Math.max(0, next.min - rp) };
}
