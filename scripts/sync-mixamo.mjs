import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const champsDir = path.join(rootDir, 'public', 'assets', 'mixamo-champions');
const animsDir = path.join(rootDir, 'public', 'assets', 'mixamo-anims');

fs.mkdirSync(champsDir, { recursive: true });
fs.mkdirSync(animsDir, { recursive: true });

const coreChampionIds = ['braum', 'ekko', 'masteryi', 'nasus'];
const animKeys = [
  'idle',
  'walk',
  'aim',
  'shoot',
  'laugh',
  'clap',
  'jump',
  'wave',
  'flex',
  'shrug',
];

const isModelFile = (f) => {
  const low = f.toLowerCase();
  return low.endsWith('.fbx') || low.endsWith('.glb') || low.endsWith('.gltf');
};

const manifest = {
  champions: {},
  anims: {},
};

// Prioritize .glb/.gltf over .fbx when both exist for the same champion/anim
const sortPreferred = (files) =>
  [...files].sort((a, b) => {
    const score = (n) => (n.toLowerCase().endsWith('.glb') ? 0 : n.toLowerCase().endsWith('.gltf') ? 1 : 2);
    return score(a) - score(b);
  });

const champFiles = sortPreferred(fs.readdirSync(champsDir).filter(isModelFile));
for (const cid of coreChampionIds) {
  const found = champFiles.find((f) => f.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(cid));
  if (found) {
    manifest.champions[cid] = `./assets/mixamo-champions/${found}`;
  }
}

// Auto-discover any extra future champion models dropped into mixamo-champions/
for (const f of champFiles) {
  const baseId = path.basename(f, path.extname(f)).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!baseId) continue;
  const alreadyMapped = Object.values(manifest.champions).some(
    (p) => p.endsWith(`/${f}`)
  );
  if (!alreadyMapped && !manifest.champions[baseId]) {
    manifest.champions[baseId] = `./assets/mixamo-champions/${f}`;
  }
}

const animFiles = sortPreferred(fs.readdirSync(animsDir).filter(isModelFile));
for (const key of animKeys) {
  const found = animFiles.find((f) => f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(key));
  if (found) {
    manifest.anims[key] = `./assets/mixamo-anims/${found}`;
  }
}

const outPath = path.join(champsDir, 'manifest.json');
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Synced Mixamo manifest:', outPath);
console.log(JSON.stringify(manifest, null, 2));
