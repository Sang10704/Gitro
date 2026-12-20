import type { ChampionId } from './game';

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

export const FREE_CHAMPIONS: readonly ChampionId[] = ['braum', 'ekko'];

export const CHAMPION_SALE_DISCOUNT_PCT = 80;

export const CHAMPION_ORIGINAL_PRICES: Record<ChampionId, number> = {
  braum: 0,
  ekko: 0,
  nasus: 300,
  masteryi: 500,
  naruto: 800,
  spiderman: 1000,
};

export const CHAMPION_PRICES: Record<ChampionId, number> = {
  braum: 0,
  ekko: 0,
  nasus: Math.round((CHAMPION_ORIGINAL_PRICES.nasus * (100 - CHAMPION_SALE_DISCOUNT_PCT)) / 100),
  masteryi: Math.round((CHAMPION_ORIGINAL_PRICES.masteryi * (100 - CHAMPION_SALE_DISCOUNT_PCT)) / 100),
  naruto: Math.round((CHAMPION_ORIGINAL_PRICES.naruto * (100 - CHAMPION_SALE_DISCOUNT_PCT)) / 100),
  spiderman: Math.round((CHAMPION_ORIGINAL_PRICES.spiderman * (100 - CHAMPION_SALE_DISCOUNT_PCT)) / 100),
};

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
