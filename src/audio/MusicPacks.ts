export const MUSIC_PACKS = [
  { id: 'default', name: 'Late Cafe Swing', subtitle: 'Jazz Lounge · Mặc định', url: './assets/sounds/late-cafe-swing.mp3', art: 'cafe', tag: 'SWING' },
  { id: 'heist', name: 'The Great Heist', subtitle: 'Funk-Jazz Cổ Điển', url: './assets/sounds/the-great-heist.mp3', art: 'heist', tag: 'HEIST' },
  { id: 'neon', name: 'Neon Brawl', subtitle: 'Acid Jazz · 126 BPM', url: './assets/sounds/neon-brawl.mp3', art: 'neon', tag: 'NEON' },
  { id: 'funk', name: 'Funk Club Glow', subtitle: 'Nu-Disco · Sảnh Đêm', url: './assets/sounds/funk-club-glow.mp3', art: 'funk', tag: 'FUNK' },
  { id: 'minor', name: 'D Minor Deluxe', subtitle: 'Electro-Swing', url: './assets/sounds/d-minor-deluxe.mp3', art: 'minor', tag: 'DELUXE' },
] as const;
export type MusicPackId = typeof MUSIC_PACKS[number]['id'];
export const musicPack = (id: string) => MUSIC_PACKS.find(pack => pack.id === id) ?? MUSIC_PACKS[0];
