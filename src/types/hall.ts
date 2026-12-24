import type { AssistLevel, ChampionId, CueId, GameMode } from './game';

export type HallId = 'hongvan' | 'lamdien' | 'moccang';

export const HALL_MAX_PLAYERS = 12;
export const HALL_UNLOCK_THRESHOLD = 6; // 50% of 12 players
export const HALL_CLOSE_HYSTERESIS = 4; // Close secondary hall only when empty & previous <= 4

export interface HallCatalogDef {
  id: HallId;
  index: 1 | 2 | 3;
  name: string;
  subtitle: string;
  accent: string;
  cloth: string;
  codePrefix: string;
  tableCodes: readonly [string, string, string, string];
  defaultModes: readonly [GameMode, GameMode, GameMode, GameMode];
}

export const HALL_CATALOG: readonly HallCatalogDef[] = [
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
] as const;

export function getHallCatalogDef(id: string | null | undefined): HallCatalogDef | null {
  const clean = String(id || '').trim().toLowerCase();
  return HALL_CATALOG.find((h) => h.id === clean) ?? null;
}

export function parseHallTableCode(code: string | null | undefined): { hallId: HallId; tableIndex: number } | null {
  const up = String(code || '').trim().toUpperCase();
  for (const h of HALL_CATALOG) {
    const idx = h.tableCodes.indexOf(up);
    if (idx >= 0) return { hallId: h.id, tableIndex: idx };
  }
  return null;
}

export type HallAccessMode = 'auto' | 'open' | 'closed';

export interface HallPerPolicyConfig {
  mode: HallAccessMode;
  maxPlayers: number;
  notice: string;
}

export interface HallAdminPolicy {
  autoScaleEnabled: boolean;
  unlockThresholdPct: number;
  maxPlayersPerHall: number;
  halls: Record<HallId, HallPerPolicyConfig>;
  updatedAt: number;
}

export interface HallAdminDetail extends HallSummary {
  mode: HallAccessMode;
  notice: string;
  policy: HallPerPolicyConfig;
  visitors: Array<{
    cid: string;
    uid?: string;
    name: string;
    champion: ChampionId;
    cue: CueId;
    isAdmin?: boolean;
    seatChair: number;
    nearTable?: number;
    playingTable: number;
  }>;
  tables: HallTableSummary[];
}

export interface HallSummary {
  id: HallId;
  index: 1 | 2 | 3;
  name: string;
  subtitle: string;
  accent: string;
  cloth: string;
  unlocked: boolean;
  mode?: HallAccessMode;
  notice?: string;
  players: number;
  maxPlayers: number;
  activeTables: number;
}

export interface HallTableBallCompact {
  id: number;
  x: number;
  y: number;
  z: number;
  pocketed?: boolean;
}

export interface HallTableSeatSummary {
  cid?: string;
  name: string;
  champion: ChampionId;
  cue?: CueId;
  score: number;
  ready?: boolean;
  isAdmin?: boolean;
}

export interface HallTableSummary {
  index: number;
  roomCode: string;
  gameMode: GameMode;
  assistLevel: AssistLevel;
  targetScore: number;
  chalkEnabled: boolean;
  status: 'empty' | 'solo' | 'waiting' | 'playing';
  players: HallTableSeatSummary[];
  maxPlayers: number;
  spectators: number;
  activePlayerIndex: number;
  balls?: HallTableBallCompact[];
  matchState?: unknown;
  calloutText?: string;
  calloutUntil?: number;
  matchNum?: number;
}

export interface HallVisitorInfo {
  cid: string;
  uid?: string;
  name: string;
  champion: ChampionId;
  cue: CueId;
  isAdmin?: boolean;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  seatChair?: number; // -1 if standing, >= 0 stool/bench index
  nearTable?: number; // -1 or 0..3
  aimTable?: number;
  aimAngle?: number;
  elev?: number;
  pull?: number;
  tipX?: number;
  tipY?: number;
}

export interface HallEnterTableRequest {
  hallId: HallId;
  tableIndex: number;
  roomCode: string;
  gameMode: GameMode;
  assistLevel: AssistLevel;
  targetScore: number;
  chalkEnabled: boolean;
  spectate: boolean;
  soloPractice?: boolean;
  tableStatus: 'empty' | 'waiting' | 'playing';
}
