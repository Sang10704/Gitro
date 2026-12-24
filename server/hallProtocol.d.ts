export type HallId = 'hongvan' | 'lamdien' | 'moccang';

export const HALL_MAX_PLAYERS: number;
export const HALL_UNLOCK_THRESHOLD: number;
export const HALL_CLOSE_HYSTERESIS: number;

export interface HallCatalogEntry {
  id: HallId;
  index: 1 | 2 | 3;
  name: string;
  subtitle: string;
  accent: string;
  cloth: string;
  codePrefix: string;
  tableCodes: [string, string, string, string];
  defaultModes: ['pool8' | 'pool9' | 'libre' | 'carom3c', 'pool8' | 'pool9' | 'libre' | 'carom3c', 'pool8' | 'pool9' | 'libre' | 'carom3c', 'pool8' | 'pool9' | 'libre' | 'carom3c'];
}

export interface HallTableRecord {
  index: number;
  roomCode: string;
  gameMode: string;
  assistLevel: string;
  targetScore: number;
  chalkEnabled: boolean;
  status: 'empty' | 'solo' | 'waiting' | 'playing';
  players: Array<{ cid?: string; name: string; champion: string; cue?: string; score: number; ready?: boolean; isAdmin?: boolean }>;
  maxPlayers: number;
  spectators: number;
  activePlayerIndex: number;
  balls?: Array<{ id: number; x: number; y: number; z: number; pocketed?: boolean }>;
  matchState?: unknown;
  calloutText?: string;
  calloutUntil?: number;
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

export interface HallSummaryRecord {
  id: HallId;
  index: 1 | 2 | 3;
  name: string;
  subtitle: string;
  accent: string;
  cloth: string;
  unlocked: boolean;
  mode: HallAccessMode;
  notice?: string;
  players: number;
  maxPlayers: number;
  activeTables: number;
}

export const HALL_CATALOG: HallCatalogEntry[];
export function validHallChamp(raw: unknown): string;
export function validHallCue(raw: unknown): string;
export function getHallDef(id: string | null | undefined): HallCatalogEntry | null;
export function parseHallTableCode(
  code: string | null | undefined
): { hallId: HallId; tableIndex: number; hallDef: HallCatalogEntry } | null;
export function createDefaultHallTables(hallId: string): HallTableRecord[];
export function createDefaultHallPolicy(): HallAdminPolicy;
export function normalizeHallPolicy(raw: unknown): HallAdminPolicy;
export function getHallEffectiveMaxPlayers(policy: unknown, hallId: string): number;
export function computeHallDirectory(
  statsByHall: Record<string, { players: number; activeTables: number }>,
  prevUnlocked?: { lamdien: boolean; moccang: boolean },
  rawPolicy?: unknown
): { summaries: HallSummaryRecord[]; unlocked: { lamdien: boolean; moccang: boolean } };
