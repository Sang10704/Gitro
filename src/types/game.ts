export type GameMode = 'pool8' | 'pool9' | 'carom3c' | 'libre';
export type MatchMode = 'ai' | 'online' | 'practice';
export type AIDifficulty = 'easy' | 'medium' | 'pro';
export type AssistLevel = 'full' | 'short' | 'realistic';
export type StrokeStyle = 'pullRelease' | 'realStroke';
export type CameraMode = 'walk' | 'aim';
export type ChampionId = 'braum' | 'ekko' | 'masteryi' | 'nasus' | 'spiderman' | 'naruto';
export type EmoteId = 'laugh' | 'clap' | 'jump' | 'wave' | 'flex' | 'shrug';
export type MapId = 'club' | 'football' | 'square' | 'modern';

export const MAP_IDS: readonly MapId[] = ['club', 'football', 'square', 'modern'] as const;

export const MAP_LABELS: Record<MapId, string> = {
  club: 'CLB Cổ điển',
  football: 'Sân banh',
  square: 'Phòng vuông',
  modern: 'Phòng Modern',
};

export function normalizeMapId(raw: unknown): MapId {
  if (raw === 'football' || raw === 'square' || raw === 'modern' || raw === 'club') {
    return raw;
  }
  return 'club';
}

export function pickRandomMapId(): MapId {
  return MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)] ?? 'club';
}

export const SOLE_ADMIN_USERNAME = 'sang_107';
const ADMIN_ALIASES = new Set(['cần thơ', 'can tho', 'cantho', 'can_tho', 'can-tho', 'sang_107']);

export function isStrictAdminUser(username?: string | null): boolean {
  return String(username ?? '').trim().toLowerCase() === SOLE_ADMIN_USERNAME;
}

export function isAdminAccount(name?: string | null, username?: string | null): boolean {
  if (isStrictAdminUser(username)) return true;
  for (const raw of [name, username]) {
    if (!raw) continue;
    const norm = String(raw).normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (ADMIN_ALIASES.has(norm)) return true;
  }
  return false;
}

export interface EmoteDef {
  id: EmoteId;
  label: string;
}

export const EMOTES: EmoteDef[] = [
  { id: 'laugh', label: 'Cười bể bụng' },
  { id: 'clap', label: 'Vỗ tay' },
  { id: 'jump', label: 'Nhảy' },
  { id: 'wave', label: 'Vẫy tay' },
  { id: 'flex', label: 'Gồng cơ' },
  { id: 'shrug', label: 'Bó tay' },
];

export interface ChampionInfo {
  id: ChampionId;
  name: string;
  title: string;
  region: string;
  accentColor: string;
  badgeText: string;
  tagline: string;
  heightMeters: number;
  eyeHeight: number;
  modelPath: string;
  cueHandOffset: { x: number; y: number; z: number };
  scaleFactor: number;
  facingYawOffset: number;
  hasSkeleton: boolean;
  isNativeMixamo?: boolean;
}

export const CHAMPIONS: Record<ChampionId, ChampionInfo> = {
  braum: {
    id: 'braum',
    name: 'Braum',
    title: 'Trái Tim Của Freljord',
    region: 'Freljord',
    accentColor: '#38bdf8',
    badgeText: 'Lực phá bi cực đại',
    tagline: 'Tay cơ lực sĩ với cú phá bi uy lực và phong thái điềm tĩnh.',
    heightMeters: 1.60,
    eyeHeight: 1.44,
    modelPath: './assets/champions/Braum/Braum_Base.dae',
    cueHandOffset: { x: 0.28, y: 0.90, z: 0.20 },
    scaleFactor: 0.01,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
  },
  ekko: {
    id: 'ekko',
    name: 'Ekko',
    title: 'Cậu Bé Đảo Lộn Thời Gian',
    region: 'Zaun',
    accentColor: '#34d399',
    badgeText: 'Ép-phê & Xoáy 3 Băng',
    tagline: 'Nhanh nhẹn, đọc đường bi 3 băng và tính toán góc chạm siêu chuẩn.',
    heightMeters: 1.48,
    eyeHeight: 1.34,
    modelPath: './assets/champions/Ekko/Ekko.dae',
    cueHandOffset: { x: 0.22, y: 0.86, z: 0.20 },
    scaleFactor: 0.0088,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
  },
  masteryi: {
    id: 'masteryi',
    name: 'Master Yi',
    title: 'Kiếm Sư Wuju',
    region: 'Ionia',
    accentColor: '#facc15',
    badgeText: 'Đường cơ chuẩn xác',
    tagline: 'Tập trung tuyệt đối với những cú đánh Líp gom bi mượt mà.',
    heightMeters: 1.54,
    eyeHeight: 1.40,
    modelPath: './assets/champions/Master Yi/MasterYi.dae',
    cueHandOffset: { x: 0.24, y: 0.88, z: 0.20 },
    scaleFactor: 0.0128,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
  },
  nasus: {
    id: 'nasus',
    name: 'Nasus',
    title: 'Nhà Thông Thái Sa Mạc',
    region: 'Shurima',
    accentColor: '#c084fc',
    badgeText: 'Chiến thuật & Phòng thủ',
    tagline: 'Uy nghiêm và điềm đạm, bậc thầy gài bi an toàn và thế khó.',
    heightMeters: 1.62,
    eyeHeight: 1.46,
    modelPath: './assets/champions/Nasus/Nasus.dae',
    cueHandOffset: { x: 0.26, y: 0.92, z: 0.22 },
    scaleFactor: 0.0096,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
  },
  spiderman: {
    id: 'spiderman',
    name: 'Spider-Man',
    title: 'Người Nhện Vũ Trụ',
    region: 'Queens',
    accentColor: '#ef4444',
    badgeText: 'Phản xạ & Cắt góc',
    tagline: 'Thăng bằng linh hoạt quanh bàn, xử lý các thế bi sát băng và góc hẹp.',
    heightMeters: 1.56,
    eyeHeight: 1.42,
    modelPath: './assets/mixamo-champions/spiderman.glb',
    cueHandOffset: { x: 0.24, y: 0.88, z: 0.20 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
  },
  naruto: {
    id: 'naruto',
    name: 'Naruto',
    title: 'Ninja Làng Lá',
    region: 'Konoha',
    accentColor: '#fb923c',
    badgeText: 'Tấn công trực diện',
    tagline: 'Nhịp ra cơ dứt khoát, ưu tiên các đường bi tấn công mở bàn nhanh.',
    heightMeters: 1.58,
    eyeHeight: 1.40,
    modelPath: './assets/mixamo-champions/naruto.glb',
    cueHandOffset: { x: 0.22, y: 0.86, z: 0.20 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
  },
};

export type BallKind = 'cue' | 'solid' | 'stripe' | 'eight' | 'caromWhite' | 'caromYellow' | 'caromRed';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface BallState {
  id: number; // 0 = cue/white, 1..15 = pool balls, 101 = yellow carom, 102 = red carom
  label: string;
  kind: BallKind;
  pos: Vec3;
  vel: Vec3;
  omega: Vec3; // angular velocity rad/s (x, y, z)
  quat: Quat;
  radius: number;
  mass: number;
  pocketed: boolean;
  pocketIndex: number; // -1 if on table
  inAir: boolean;
  offTable?: boolean;
}

export interface PocketDef {
  id: number;
  x: number;
  z: number;
  radius: number;
  isCorner: boolean;
}

export interface TableSpec {
  mode: GameMode;
  isCarom: boolean;
  halfLength: number; // X half-extent of playing surface (meters)
  halfWidth: number;  // Z half-extent of playing surface (meters)
  bedY: number;       // Y surface height (meters)
  ballRadius: number; // meters
  ballMass: number;   // kg
  cushionHeight: number;
  slideFriction: number;
  rollFriction: number;
  spinFriction: number;
  railRestitution: number;
  ballRestitution: number;
  pockets: PocketDef[];
  headStringX: number;
  footSpotX: number;
}

export interface ShotParams {
  cueBallId: number;
  aimAngle: number;      // radians in XZ plane (0 = +X, PI/2 = +Z)
  elevationDeg: number;  // 4..65 deg
  tipOffsetX: number;    // -0.85..0.85 (left/right english)
  tipOffsetY: number;    // -0.85..0.85 (bottom=draw, top=follow)
  power: number;         // 0.02..1.0 (maps to cue speed m/s)
  chalked: boolean;
  autoChalk: boolean;
}

export interface CushionEvent {
  ballId: number;
  rail: 'left' | 'right' | 'top' | 'bottom';
  x: number;
  z: number;
  time: number;
}

export interface ShotOutcome {
  cueBallId: number;
  firstHitBallId: number | null;
  hitOrder: number[]; // distinct object ball IDs touched by cue ball in order
  cushionsBeforeSecondBall: number; // critical for 3-cushion
  cushionsAfterFirstHit: number;
  totalCueCushions: number;
  allCushionEvents: CushionEvent[];
  pottedBallIds: number[];
  cueScratched: boolean;
  jumpedOffBallIds?: number[];
  cueJumpedOff?: boolean;
  miscued: boolean;
  anyRailAfterContact: boolean;
  duration: number;
}

export interface PlayerProfile {
  index: number;
  name: string;
  champion: ChampionId;
  isAI: boolean;
  isRemote: boolean;
  score: number;
  highRun: number;
  currentRun: number;
  poolGroup: 'none' | 'solid' | 'stripe';
  fouls: number;
  pottedBalls?: number[];
  teamIndex?: 0 | 1;
  rankPoints?: number;
  isAdmin?: boolean;
}

export interface BalklineZoneState {
  // For Libre carom: tracks consecutive shots with both object balls inside same corner zone
  zoneId: string | null; // 'TL' | 'TR' | 'BL' | 'BR' | null
  consecutiveShotsInZone: number;
}

export interface MatchState {
  gameMode: GameMode;
  matchMode: MatchMode;
  aiDifficulty: AIDifficulty;
  assistLevel: AssistLevel;
  strokeStyle: StrokeStyle;
  autoChalk: boolean;
  targetScore: number; // for carom3c (e.g. 12) and libre (e.g. 25)
  players: PlayerProfile[];
  activePlayerIndex: number;
  turnNumber: number;
  shotCount: number;
  isBreakShot: boolean;
  ballInHand: boolean;
  ballInHandBehindHeadString: boolean;
  gameOver: boolean;
  winnerIndex: number | null;
  winReason: string;
  statusBanner: string;
  lastOutcome: ShotOutcome | null;
  liveCueCushions: number;
  liveHitBalls: number[];
  chalkRemaining: number; // 0..10 shots before chalk wears low
  balkline: BalklineZoneState;
  phase: 'aiming' | 'simulating' | 'aiThinking' | 'ballPlacement' | 'gameOver';
  isRanked?: boolean;
  teamSize?: 1 | 2;
}

export interface RemoteAvatarState {
  x: number;
  z: number;
  yaw: number;
  mode: 'idle' | 'walk' | 'aim' | 'sit';
  speed?: number;
  sitSeat?: number; // 0..2 when seated on the map's long sofa, -1/undefined when standing
  aimAngle: number;
  tipX: number;
  tipY: number;
  elevationDeg: number;
  pullback: number;
  sentAtMs?: number;
  seq?: number;
}

export interface Seat {
  name: string;
  champion: ChampionId;
  ready: boolean;
  rankPoints?: number;
  teamIndex?: 0 | 1;
  isAdmin?: boolean;
}
export interface SpectatorProfile {
  id: string;
  name: string;
  champion: ChampionId;
  isAdmin?: boolean;
}
export interface TableState {
  type: 'table_state';
  seat: number;
  spectator?: boolean;
  spectatorId?: string;
  seats: Seat[];
  spectators?: SpectatorProfile[];
  room: RoomListing;
}

export interface RoomCreateOptions {
  maxPlayers: number;
  roomName: string;
  hostName: string;
  hostChampion: ChampionId;
  hostRankPoints?: number;
  gameMode: GameMode;
  mapId?: MapId;
  assistLevel: AssistLevel;
  targetScore: number;
  isPublic: boolean;
  password?: string;
  isRanked?: boolean;
  teamSize?: 1 | 2;
}

export interface RoomListing {
  code: string;
  name: string;
  hostName: string;
  hostChampion: ChampionId;
  guestName?: string;
  guestChampion?: ChampionId;
  gameMode: GameMode;
  mapId?: MapId;
  assistLevel: AssistLevel;
  targetScore: number;
  isPublic: boolean;
  hasPassword: boolean;
  status: 'waiting' | 'playing';
  players: number;
  maxPlayers: number;
  spectators?: number;
  isRanked?: boolean;
  teamSize?: 1 | 2;
  createdAt: number;
  updatedAt: number;
}

export interface MatchConfig {
  seats?: Seat[];
  gameMode: GameMode;
  mapId?: MapId;
  matchMode: MatchMode;
  aiDifficulty: AIDifficulty;
  assistLevel: AssistLevel;
  strokeStyle: StrokeStyle;
  autoChalk: boolean;
  p1Champion: ChampionId;
  p2Champion: ChampionId;
  p1Name: string;
  p2Name: string;
  p1RankPoints?: number;
  p1IsAdmin?: boolean;
  targetScore: number;
  roomName?: string;
  isPublic?: boolean;
  hasPassword?: boolean;
  isRanked?: boolean;
  teamSize?: 1 | 2;
}

export type LiveBallTuple = [
  id: number,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  wx: number,
  wy: number,
  wz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  flags: number,
];

export type NetPacket =
  | { type: 'lobby_emote'; emoteId: EmoteId; senderSeat?: number; spectatorId?: string }
  | TableState
  | { type: 'table_settings'; gameMode: GameMode; mapId?: MapId; maxPlayers: number; assistLevel: AssistLevel; targetScore: number }
  | { type: 'return_table' }
  | { type: 'lobby_sync'; config: MatchConfig; guestReady: boolean; guestChampion: ChampionId; guestName: string; roomName?: string }
  | { type: 'guest_join'; champion: ChampionId; name: string; password?: string; rankPoints?: number }
  | { type: 'guest_pick'; champion: ChampionId; name: string; ready: boolean; rankPoints?: number }
  | { type: 'room_rejected'; reason: string }
  | { type: 'start_match'; config: MatchConfig; balls: BallState[] }
  | { type: 'avatar_state'; senderSeat?: number; spectatorId?: string; state: RemoteAvatarState }
  | { type: 'take_shot'; shotId: number; strikeAtMs: number; shooterIndex: number; params: ShotParams; ballsBefore: BallState[] }
  | { type: 'live_balls'; shotId: number; tick: number; seq: number; balls: LiveBallTuple[]; liveCueCushions: number; liveHitBalls: number[] }
  | { type: 'place_cue_ball'; x: number; z: number; cueBallId?: number; keepBallInHand?: boolean }
  | { type: 'sync_after_shot'; shotId: number; totalTicks: number; balls: BallState[]; match: MatchState; shotClockSec?: number }
  | { type: 'match_resync'; config: MatchConfig; balls: BallState[]; match: MatchState | null; turn?: number; shotClockSec?: number }
  | { type: 'request_resync'; requesterSeat?: number }
  | { type: 'shot_rejected'; turn?: number; busy?: boolean }
  | { type: 'rematch'; config: MatchConfig; balls: BallState[] }
  | { type: 'rematch_request'; senderSeat?: number }
  | { type: 'shot_clock_extend'; seat?: number }
  | { type: 'chat_ping'; text: string; sender?: string; isAdmin?: boolean }
  | { type: 'emote'; emoteId: EmoteId; senderSeat?: number; spectatorId?: string; senderName?: string }
  | {
      type: 'rank_settled';
      earlyAborted?: boolean;
      results: Array<{
        userId: string;
        seat: number;
        won: boolean;
        forfeit?: boolean;
        coinsDelta: number;
        rankDelta: number;
        oldRankPoints: number;
        newRankPoints: number;
        coins: number;
      }>;
    }
  | {
      type: 'casual_settled';
      results: Array<{
        userId: string;
        seat: number;
        won: boolean;
        coinsDelta: number;
        coins: number;
        pairCapped?: boolean;
      }>;
    };
