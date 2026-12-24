export type GameMode = 'pool8' | 'pool9' | 'carom3c' | 'libre';
export type MatchMode = 'ai' | 'online' | 'practice';
export type AIDifficulty = 'easy' | 'medium' | 'pro';
export type AssistLevel = 'full' | 'short' | 'realistic';
export type StrokeStyle = 'pullRelease' | 'realStroke';
export type CameraMode = 'walk' | 'aim';
export type ChampionId = 'braum' | 'ekko' | 'masteryi' | 'nasus' | 'spiderman' | 'naruto' | 'gentleman' | 'banhkha';
export type CueId =
  | 'classic'
  | 'carbon'
  | 'pvc'
  | 'bamboo'
  | 'mop'
  | 'tube'
  | 'ruler'
  | 'katana'
  | 'phonglon'
  | 'pointer'
  | 'angler'
  | 'dongson'
  | 'recon'
  | 'flux'
  | 'silverbolt'
  | 'goldpearl'
  | 'platcrystal'
  | 'diamondice'
  | 'mastercrimson';
export type EmoteId = 'laugh' | 'clap' | 'jump' | 'wave' | 'flex' | 'shrug' | 'cue_flex';
export type MapId = 'club' | 'football' | 'square' | 'modern' | 'intersection';
export type ClothId =
  | 'navy'
  | 'emerald'
  | 'slate'
  | 'burgundy'
  | 'camel'
  | 'charcoal'
  | 'royalpurple'
  | 'gitro_navy'
  | 'gitro_wine'
  | 'gitro_obsidian';

export const DEFAULT_CLOTH_ID: ClothId = 'navy';

export const CLOTH_IDS: readonly ClothId[] = [
  'navy',
  'emerald',
  'slate',
  'burgundy',
  'camel',
  'charcoal',
  'royalpurple',
  'gitro_navy',
  'gitro_wine',
  'gitro_obsidian',
] as const;

export function normalizeClothId(raw: unknown): ClothId {
  if (
    raw === 'navy' ||
    raw === 'emerald' ||
    raw === 'slate' ||
    raw === 'burgundy' ||
    raw === 'camel' ||
    raw === 'charcoal' ||
    raw === 'royalpurple' ||
    raw === 'gitro_navy' ||
    raw === 'gitro_wine' ||
    raw === 'gitro_obsidian'
  ) {
    return raw;
  }
  return DEFAULT_CLOTH_ID;
}

export interface ClothInfo {
  id: ClothId;
  name: string;
  shortName: string;
  subtitle: string;
  color: string;
  spotColor: string;
  logoStyle: 'none' | 'silver' | 'gold';
  logoOpacity: number;
  tagline: string;
}

export const CLOTHS: Record<ClothId, ClothInfo> = {
  navy: {
    id: 'navy',
    name: 'Nỉ Xanh Navy Giải Đấu',
    shortName: 'Xanh Navy',
    subtitle: 'Màu tiêu chuẩn · Tương phản chuẩn TV',
    color: '#12639b',
    spotColor: '#0b3857',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Nỉ dệt len mịn xanh Navy tiêu chuẩn giải đấu, áp dụng cố định trong Đấu Rank.',
  },
  emerald: {
    id: 'emerald',
    name: 'Nỉ Xanh Lục Bảo CLB',
    shortName: 'Lục Bảo',
    subtitle: 'Xanh lá truyền thống · Dịu mắt',
    color: '#0f6a4b',
    spotColor: '#083b29',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Sắc xanh lục bảo cổ điển của các câu lạc bộ bida truyền thống.',
  },
  slate: {
    id: 'slate',
    name: 'Nỉ Xám Đá Phiến',
    shortName: 'Xám Đá',
    subtitle: 'Xám lạnh trung tính · Tôn mọi màu bi',
    color: '#3f4a54',
    spotColor: '#dce5ec',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Tông xám đá phiến trung tính hiện đại, làm nổi rõ cả bi sáng lẫn bi số 8 đen.',
  },
  burgundy: {
    id: 'burgundy',
    name: 'Nỉ Đỏ Rượu Vang',
    shortName: 'Đỏ Vang',
    subtitle: 'Đỏ trầm cổ điển · Tách biệt bi đỏ',
    color: '#5e1d28',
    spotColor: '#ebd9c8',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Đỏ rượu vang trầm ấm, hạ độ chói để tách rõ đường nét với bi số 3 và bi đỏ Carom.',
  },
  camel: {
    id: 'camel',
    name: 'Nỉ Vàng Đồng Cát',
    shortName: 'Vàng Đồng',
    subtitle: 'Vàng cát trầm · Không lóa đèn bàn',
    color: '#785e2f',
    spotColor: '#f5ead6',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Sắc vàng đồng cát trầm dưới ánh đèn ấm, giữ rõ ranh giới bi số 1, bi số 9 và tia ngắm.',
  },
  charcoal: {
    id: 'charcoal',
    name: 'Nỉ Đen Than Chì',
    shortName: 'Đen Chì',
    subtitle: 'Than chì ánh kim · Tách viền bi 8',
    color: '#242a33',
    spotColor: '#cbd5e1',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Đen than chì nhám mịn, đủ độ sáng nền để tách rõ viền bi số 8 và bóng đổ tiếp xúc.',
  },
  royalpurple: {
    id: 'royalpurple',
    name: 'Nỉ Tím Hoàng Gia',
    shortName: 'Tím Trầm',
    subtitle: 'Tím mận sâu · Phong cách phòng VIP',
    color: '#3a2352',
    spotColor: '#e9d8fd',
    logoStyle: 'none',
    logoOpacity: 0,
    tagline: 'Sắc tím mận hoàng gia trầm sâu, tách biệt hoàn toàn với bi số 4 tím tươi.',
  },
  gitro_navy: {
    id: 'gitro_navy',
    name: 'Nỉ Gitro Pro Xanh Navy',
    shortName: 'Gitro Navy',
    subtitle: 'In chìm Logo Gitro bạc · Bản giải đấu',
    color: '#11588a',
    spotColor: '#cbe4f8',
    logoStyle: 'silver',
    logoOpacity: 0.16,
    tagline: 'Nỉ xanh Navy thẫm dệt chìm huy hiệu Gitro Billiards Club ánh bạc ở chính tâm bàn.',
  },
  gitro_wine: {
    id: 'gitro_wine',
    name: 'Nỉ Gitro Club Đỏ Vang',
    shortName: 'Gitro Đỏ',
    subtitle: 'In chìm Logo Gitro vàng · Bản phòng VIP',
    color: '#561923',
    spotColor: '#f3dec2',
    logoStyle: 'gold',
    logoOpacity: 0.18,
    tagline: 'Nỉ đỏ rượu vang sẫm in chìm huy hiệu Gitro ánh vàng đồng tại tâm bàn.',
  },
  gitro_obsidian: {
    id: 'gitro_obsidian',
    name: 'Nỉ Gitro Hoàng Kim Đen',
    shortName: 'Gitro Đen',
    subtitle: 'In chìm Logo Gitro vàng · Bản cao cấp',
    color: '#20262e',
    spotColor: '#f4d395',
    logoStyle: 'gold',
    logoOpacity: 0.19,
    tagline: 'Nỉ than chì Obsidian kết hợp huy hiệu Gitro mạ vàng mảnh dệt chìm giữa mặt bàn.',
  },
};

export const CUE_IDS: readonly CueId[] = [
  'classic',
  'pvc',
  'bamboo',
  'tube',
  'ruler',
  'mop',
  'katana',
  'phonglon',
  'pointer', 'angler',
  'dongson',
  'recon',
  'flux',
  'carbon',
  'silverbolt',
  'goldpearl',
  'platcrystal',
  'diamondice',
  'mastercrimson',
] as const;

export function normalizeCueId(raw: unknown): CueId {
  if (
    raw === 'carbon' ||
    raw === 'pvc' ||
    raw === 'bamboo' ||
    raw === 'mop' ||
    raw === 'tube' ||
    raw === 'ruler' ||
    raw === 'katana' ||
    raw === 'phonglon' ||
    raw === 'pointer' ||
    raw === 'angler' ||
    raw === 'dongson' ||
    raw === 'recon' ||
    raw === 'flux' ||
    raw === 'silverbolt' ||
    raw === 'goldpearl' ||
    raw === 'platcrystal' ||
    raw === 'diamondice' ||
    raw === 'mastercrimson' ||
    raw === 'classic'
  ) {
    return raw;
  }
  return 'classic';
}

export interface CueInfo {
  id: CueId;
  name: string;
  shortName: string;
  subtitle: string;
  accentColor: string;
  tagline: string;
}

export const CUES: Record<CueId, CueInfo> = {
  classic: {
    id: 'classic',
    name: 'Phong Mộc',
    shortName: 'Phong Mộc',
    subtitle: 'Ngọn gỗ phong · Chuôi cẩm 4 chĩa',
    accentColor: '#d9a45b',
    tagline: 'Ngọn gỗ phong Canada, khớp đồng thau, chuôi gỗ cẩm ghép 4 chĩa.',
  },
  carbon: {
    id: 'carbon',
    name: 'Hắc Vân',
    shortName: 'Hắc Vân',
    subtitle: 'Sợi carbon 3K · Khớp Titan',
    accentColor: '#06b6d4',
    tagline: 'Ngọn sợi carbon đan 3K, khớp nối Titan và tay cầm bọc da.',
  },
  pvc: {
    id: 'pvc',
    name: 'Thủy Quản',
    shortName: 'Thủy Quản',
    subtitle: 'Ống nhựa uPVC Ø27 · Măng sông nối',
    accentColor: '#6090b2',
    tagline: 'Ống uPVC Ø27 nối măng sông giữa thân, đầu thu băng keo đen và nắp bịt gân.',
  },
  bamboo: {
    id: 'bamboo',
    name: 'Thanh Trúc',
    shortName: 'Thanh Trúc',
    subtitle: 'Thân tre 7 đốt · Cổ quấn dây gai',
    accentColor: '#a8b848',
    tagline: 'Thân tre già 7 đốt nổi tự nhiên, cổ đầu cơ quấn dây gai.',
  },
  mop: {
    id: 'mop',
    name: 'Phất Trần',
    shortName: 'Phất Trần',
    subtitle: 'Ống inox tăng đưa · Ngàm nhựa xoắn',
    accentColor: '#14b8a6',
    tagline: 'Cán inox tháo bông lau, giữ đầu ren xoắn, khóa tăng đưa và mút cầm tay.',
  },
  tube: {
    id: 'tube',
    name: 'Huỳnh Quang',
    shortName: 'Huỳnh Quang',
    subtitle: 'Thủy tinh trắng mờ · Hai đầu bọc nhôm',
    accentColor: '#bfe6ff',
    tagline: 'Ống huỳnh quang 1m47 bọc nhôm cũ, nhấp nháy trắng lạnh khi ngắm và kêu bộp rè khi chọc bi.',
  },
  ruler: {
    id: 'ruler',
    name: 'Giới Xích',
    shortName: 'Giới Xích',
    subtitle: 'Gỗ vàng nhạt · Vạch chia cm/mm',
    accentColor: '#eab308',
    tagline: 'Thước gỗ bảng đen bản dài với vạch chia centimet in đậm và vết trầy phấn cũ.',
  },
  phonglon: {
    id: 'phonglon', name: 'Ngân Thương', shortName: 'Ngân Thương',
    subtitle: 'Thép xước · Cạnh bạc', accentColor: '#c6d6e5',
    tagline: 'Thân thép bạc liền trục, lưỡi cong một phía với cạnh sáng và mặt thép sẫm.',
  },
  pointer: {
    id: 'pointer', name: 'Ngọc Chỉ', shortName: 'Ngọc Chỉ',
    subtitle: 'Inox rút gọn · Xanh pastel', accentColor: '#8bcddc',
    tagline: 'Thu cơ, gãi bụng ba nhịp rồi bung cơ trở lại.',
  },
  angler: {
    id: 'angler', name: 'Hải Triều', shortName: 'Hải Triều',
    subtitle: 'Carbon xanh ngọc · Tay cầm bần', accentColor: '#6dd7c6',
    tagline: 'Cần câu máy viền đồng, dây xanh nhạt luồn qua sáu khoen thép.',
  },
  dongson: {
    id: 'dongson', name: 'Yên Trúc', shortName: 'Yên Trúc',
    subtitle: 'Tre già · Đồng khắc', accentColor: '#e9ac51',
    tagline: 'Cơ tre thu ngọn thành điếu cày khi đứng nghỉ.',
  },
  recon: {
    id: 'recon', name: 'Trinh Sát', shortName: 'Trinh Sát',
    subtitle: 'Ô-liu mờ · Hợp kim đen', accentColor: '#b6b18a',
    tagline: 'Thân khía rãnh, ống ngắm thu nhỏ và báng rỗng màu ô-liu.',
  },
  flux: {
    id: 'flux', name: 'Quang Kiếm', shortName: 'Quang Kiếm',
    subtitle: 'Lõi cyan · Chuôi titan', accentColor: '#69efff',
    tagline: 'Dải sáng xanh xoắn quanh lõi trong, chuôi thép viền đồng.',
  },
  katana: {
    id: 'katana',
    name: 'Ảnh Đao',
    shortName: 'Ảnh Đao',
    subtitle: 'Thép tôi · Chuôi quấn đỏ đen',
    accentColor: '#e11d48',
    tagline: 'Lưỡi thép cong nhẹ với đường vân tôi, chắn tay đồng và chuôi quấn chéo.',
  },
  silverbolt: {
    id: 'silverbolt',
    name: 'Ngân Tiễn',
    shortName: 'Ngân Tiễn',
    subtitle: 'Thưởng Rank Bạc · Hợp kim bạc phay',
    accentColor: '#cbd5e1',
    tagline: 'Ngọn gỗ tần bì xám khói, khớp thép chrome phay bóng và thân hợp kim bạc tối giản.',
  },
  goldpearl: {
    id: 'goldpearl',
    name: 'Hoàng Kim',
    shortName: 'Hoàng Kim',
    subtitle: 'Thưởng Rank Vàng · Gỗ mun khảm rồng',
    accentColor: '#f59e0b',
    tagline: 'Gỗ mun đen tuyền khảm rồng vàng đồng và xà cừ đổi sắc, tay cầm bọc da đỏ rượu vang.',
  },
  platcrystal: {
    id: 'platcrystal',
    name: 'Thiên Thanh',
    shortName: 'Thiên Thanh',
    subtitle: 'Thưởng Rank Bạch Kim · Lưới tinh thể',
    accentColor: '#a5b4fc',
    tagline: 'Ngọn trắng sứ phủ bóng, thân sơn mài indigo khảm tinh thể bạch kim và tay cầm da xanh đêm.',
  },
  diamondice: {
    id: 'diamondice',
    name: 'Lam Ngọc',
    shortName: 'Lam Ngọc',
    subtitle: 'Thưởng Rank Kim Cương · Giác cắt 8 cạnh',
    accentColor: '#38bdf8',
    tagline: 'Khớp bát giác cắt kim cương lam ngọc phát quang nhẹ trên nền sơn mài đại dương thẫm.',
  },
  mastercrimson: {
    id: 'mastercrimson',
    name: 'Huyết Long',
    shortName: 'Huyết Long',
    subtitle: 'Thưởng Rank Cao Thủ · Vương miện hồng ngọc',
    accentColor: '#fb7185',
    tagline: 'Sơn mài đen dung nham khảm vảy phượng hoàng vàng hồng, khớp vương miện phát sáng ruby.',
  },
};

export const MAP_IDS: readonly MapId[] = ['club', 'football', 'square', 'modern', 'intersection'] as const;

export const MAP_LABELS: Record<MapId, string> = {
  club: 'Gitro Gallery',
  football: 'Vân Đảo',
  square: 'Bích Hải',
  modern: 'Thiên Đài',
  intersection: 'Ngã Tư',
};

export function normalizeMapId(raw: unknown): MapId {
  if (raw === 'football' || raw === 'square' || raw === 'modern' || raw === 'club' || raw === 'intersection') {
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
  cueAction?: boolean;
  tagline?: string;
}

export const EMOTES: EmoteDef[] = [
  {
    id: 'cue_flex',
    label: 'Flex',
    cueAction: true,
    tagline: 'Kích hoạt hoạt ảnh đặc trưng của cây cơ đang trang bị (điếu cày, câu cá, bắn súng, gãi bụng, thả khói).',
  },
  { id: 'laugh', label: 'Cười bể bụng', tagline: 'Ôm bụng cười lớn sau những pha bi bất ngờ.' },
  { id: 'clap', label: 'Vỗ tay', tagline: 'Vỗ tay tán thưởng đường cơ đẹp mắt.' },
  { id: 'jump', label: 'Nhảy', tagline: 'Bật nhảy ăn mừng ngay cạnh bàn đấu.' },
  { id: 'wave', label: 'Vẫy tay', tagline: 'Vẫy tay chào hỏi đối thủ và khán giả.' },
  { id: 'flex', label: 'Gồng cơ', tagline: 'Tạo dáng gồng cơ thể hiện phong độ.' },
  { id: 'shrug', label: 'Bó tay', tagline: 'Nhún vai bó tay trước cú đánh khó tin.' },
];

export const MAX_EMOTE_SLOTS = 5;
export const DEFAULT_EMOTE_LOADOUT: readonly EmoteId[] = ['cue_flex', 'laugh', 'clap', 'wave', 'flex'] as const;
const EMOTE_LOADOUT_STORAGE_KEY = 'gitro_emote_loadout_v1';
export const EMOTE_LOADOUT_EVENT = 'gitro:emote-loadout-changed';

export function normalizeEmoteId(raw: unknown): EmoteId | null {
  if (
    raw === 'laugh' ||
    raw === 'clap' ||
    raw === 'jump' ||
    raw === 'wave' ||
    raw === 'flex' ||
    raw === 'shrug' ||
    raw === 'cue_flex'
  ) {
    return raw;
  }
  return null;
}

export function normalizeEmoteLoadout(raw: unknown): EmoteId[] {
  const out: EmoteId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = normalizeEmoteId(item);
      if (id && !out.includes(id)) {
        out.push(id);
        if (out.length >= MAX_EMOTE_SLOTS) break;
      }
    }
  }
  return out.length > 0 ? out : [...DEFAULT_EMOTE_LOADOUT];
}

export function loadEmoteLoadout(): EmoteId[] {
  try {
    const raw = localStorage.getItem(EMOTE_LOADOUT_STORAGE_KEY);
    if (!raw) return [...DEFAULT_EMOTE_LOADOUT];
    return normalizeEmoteLoadout(JSON.parse(raw));
  } catch {
    return [...DEFAULT_EMOTE_LOADOUT];
  }
}

export function saveEmoteLoadout(list: EmoteId[]): EmoteId[] {
  const clean = normalizeEmoteLoadout(list);
  try {
    localStorage.setItem(EMOTE_LOADOUT_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EMOTE_LOADOUT_EVENT, { detail: clean }));
  }
  return clean;
}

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
    modelPath: './assets/mixamo-champions/braum.fbx',
    cueHandOffset: { x: 0.28, y: 0.90, z: 0.20 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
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
    modelPath: './assets/mixamo-champions/ekko.fbx',
    cueHandOffset: { x: 0.22, y: 0.86, z: 0.20 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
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
    modelPath: './assets/mixamo-champions/masteryi.fbx',
    cueHandOffset: { x: 0.24, y: 0.88, z: 0.20 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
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
    modelPath: './assets/mixamo-champions/nasus.fbx',
    cueHandOffset: { x: 0.26, y: 0.92, z: 0.22 },
    scaleFactor: 1.0,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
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
  gentleman: {
    id: 'gentleman',
    name: 'Công Tử',
    title: 'Cơ thủ',
    region: 'Việt Nam',
    accentColor: '#bf4658',
    badgeText: 'Công Tử',
    tagline: '',
    heightMeters: 1.56,
    eyeHeight: 1.42,
    modelPath: './assets/mixamo-champions/gentleman.glb?v=3',
    cueHandOffset: { x: 0.22, y: 0.86, z: 0.20 },
    scaleFactor: 1,
    facingYawOffset: Math.PI,
    hasSkeleton: true,
    isNativeMixamo: true,
  },
  banhkha: {
    id: 'banhkha',
    name: 'Bánh Khả',
    title: 'Cơ thủ',
    region: 'Việt Nam',
    accentColor: '#88afce',
    badgeText: 'Bánh Khả',
    tagline: '',
    heightMeters: 1.56,
    eyeHeight: 1.42,
    modelPath: './assets/mixamo-champions/banhkha.glb?v=3',
    cueHandOffset: { x: 0.22, y: 0.86, z: 0.20 },
    scaleFactor: 1,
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

export interface ChalkSpot {
  x: number;
  z: number;
  yaw: number;
  uses?: number;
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
  miscued?: boolean;
  miscueYawDelta?: number;
  miscuePowerScale?: number;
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
  userId?: string;
  name: string;
  champion: ChampionId;
  cue?: CueId;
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
  isCoAdmin?: boolean;
  isVerified?: boolean;
  chalkCharges?: number;
  noChalkStreak?: number;
  afkWarnings?: number;
  eliminated?: boolean;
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
  chalkRemaining: number; // 0..3 safe shots before chalk runs out
  chalkSpot?: ChalkSpot | null;
  chalkSpots?: ChalkSpot[];
  balkline: BalklineZoneState;
  phase: 'aiming' | 'simulating' | 'aiThinking' | 'ballPlacement' | 'gameOver';
  isRanked?: boolean;
  teamSize?: 1 | 2;
  initialChalkSpot?: ChalkSpot | null;
  initialChalkSpots?: ChalkSpot[];
}

export interface RemoteAvatarState {
  idleSinceMs?: number;
  pitch?: number;
  lookYaw?: number;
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
  showCue?: boolean;
  idleSinceMs?: number;
  userId?: string;
  name: string;
  champion: ChampionId;
  cue?: CueId;
  ready: boolean;
  rankPoints?: number;
  teamIndex?: 0 | 1;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
}
export interface SpectatorProfile {
  cue?: CueId;
  showCue?: boolean;
  id: string;
  userId?: string;
  name: string;
  champion: ChampionId;
  isAdmin?: boolean;
  isCoAdmin?: boolean;
  isVerified?: boolean;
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
  code?: string;
  maxPlayers: number;
  roomName: string;
  hostName: string;
  hostChampion: ChampionId;
  hostCue?: CueId;
  hostCloth?: ClothId;
  hostRankPoints?: number;
  gameMode: GameMode;
  mapId?: MapId;
  clothId?: ClothId;
  assistLevel: AssistLevel;
  targetScore: number;
  isPublic: boolean;
  password?: string;
  isRanked?: boolean;
  teamSize?: 1 | 2;
  chalkEnabled?: boolean;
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
  clothId?: ClothId;
  assistLevel: AssistLevel;
  targetScore: number;
  chalkEnabled?: boolean;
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
  openingSeat?: number;
  seats?: Seat[];
  gameMode: GameMode;
  mapId?: MapId;
  clothId?: ClothId;
  matchMode: MatchMode;
  aiDifficulty: AIDifficulty;
  assistLevel: AssistLevel;
  strokeStyle: StrokeStyle;
  autoChalk: boolean;
  p1Champion: ChampionId;
  p2Champion: ChampionId;
  p1Cue?: CueId;
  p2Cue?: CueId;
  p1Name: string;
  p2Name: string;
  p1UserId?: string;
  p1RankPoints?: number;
  p1IsAdmin?: boolean;
  p1IsCoAdmin?: boolean;
  p1IsVerified?: boolean;
  targetScore: number;
  roomName?: string;
  isPublic?: boolean;
  hasPassword?: boolean;
  isRanked?: boolean;
  teamSize?: 1 | 2;
  initialChalkSpot?: ChalkSpot | null;
  initialChalkSpots?: ChalkSpot[];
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
  | { type: 'lobby_cue'; visible:boolean }
  | { type: 'seat_wardrobe'; champion?: ChampionId; cue?: CueId; clothId?: ClothId }
  | { type: 'lobby_emote'; emoteId: EmoteId; senderSeat?: number; spectatorId?: string; idleSinceMs?: number }
  | TableState
  | { type: 'table_settings'; gameMode: GameMode; mapId?: MapId; maxPlayers: number; assistLevel: AssistLevel; targetScore: number; chalkEnabled?: boolean }
  | { type: 'return_table' }
  | { type: 'lobby_sync'; config: MatchConfig; guestReady: boolean; guestChampion: ChampionId; guestName: string; roomName?: string }
  | { type: 'guest_join'; showCue?: boolean; champion: ChampionId; cue?: CueId; name: string; password?: string; rankPoints?: number }
  | { type: 'guest_pick'; showCue?: boolean; champion: ChampionId; cue?: CueId; name: string; ready: boolean; rankPoints?: number }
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
  | { type: 'chalk_cue'; seat: number; cubeIndex?: number; nextSpot: ChalkSpot }
  | { type: 'chat_ping'; text: string; sender?: string; isAdmin?: boolean; isCoAdmin?: boolean; isVerified?: boolean }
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
