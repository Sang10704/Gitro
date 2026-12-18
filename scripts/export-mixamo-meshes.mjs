import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outRoot = path.join(rootDir, 'mixamo-export');

const CHAMPIONS_TO_EXPORT = [
  {
    id: 'braum',
    daePath: path.join(rootDir, 'public', 'assets', 'champions', 'Braum', 'Braum_Base.dae'),
    texPath: path.join(rootDir, 'public', 'assets', 'champions', 'Braum', 'Braum_Base_TX_CM.png'),
    targetHeight: 1.78,
    stripMaterials: ['Material #37'],
  },
  {
    id: 'ekko',
    daePath: path.join(rootDir, 'public', 'assets', 'champions', 'Ekko', 'Ekko.dae'),
    texPath: path.join(rootDir, 'public', 'assets', 'champions', 'Ekko', 'Ekko_Base_TX_CM.png'),
    targetHeight: 1.68,
    stripMaterials: [],
  },
  {
    id: 'masteryi',
    daePath: path.join(rootDir, 'public', 'assets', 'champions', 'Master Yi', 'MasterYi.dae'),
    texPath: path.join(rootDir, 'public', 'assets', 'champions', 'Master Yi', 'MasterYi_2013_TX_CM.png'),
    targetHeight: 1.74,
    stripMaterials: [],
  },
  {
    id: 'nasus',
    daePath: path.join(rootDir, 'public', 'assets', 'champions', 'Nasus', 'Nasus.dae'),
    texPath: path.join(rootDir, 'public', 'assets', 'champions', 'Nasus', 'Nasus.png'),
    targetHeight: 1.82,
    stripMaterials: [],
  },
];

function parseFloatSources(meshXml) {
  const sources = new Map();
  const srcRegex = /<source\s+id="([^"]+)"[^>]*>[\s\S]*?<float_array[^>]*>([\s\S]*?)<\/float_array>[\s\S]*?<\/source>/gi;
  let m;
  while ((m = srcRegex.exec(meshXml)) !== null) {
    const id = m[1];
    const values = m[2].trim().split(/\s+/).map(Number);
    const strideMatch = m[0].match(/stride="(\d+)"/i);
    const stride = strideMatch ? Number(strideMatch[1]) : 3;
    sources.set(id, { values, stride });
  }
  return sources;
}

function parseVerticesMap(meshXml) {
  const map = new Map();
  const vRegex = /<vertices\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/vertices>/gi;
  let m;
  while ((m = vRegex.exec(meshXml)) !== null) {
    const posInput = m[2].match(/<input[^>]*semantic="POSITION"[^>]*source="#([^"]+)"/i);
    if (posInput) {
      map.set(m[1], posInput[1]);
    }
  }
  return map;
}

function exportChampionObj({ id, daePath, texPath, targetHeight, stripMaterials }) {
  const xml = fs.readFileSync(daePath, 'utf8');
  const meshMatch = xml.match(/<mesh>([\s\S]*?)<\/mesh>/i);
  if (!meshMatch) {
    throw new Error(`No <mesh> found in ${daePath}`);
  }
  const meshXml = meshMatch[1];
  const sources = parseFloatSources(meshXml);
  const verticesMap = parseVerticesMap(meshXml);

  const triRegex = /<triangles([^>]*)>([\s\S]*?)<\/triangles>/gi;
  const keptTriangles = [];
  let tm;
  while ((tm = triRegex.exec(meshXml)) !== null) {
    const attrs = tm[1];
    const body = tm[2];
    const matMatch = attrs.match(/material="([^"]*)"/i);
    const matName = matMatch ? matMatch[1] : '';
    if (stripMaterials.includes(matName) || matName.toLowerCase().includes('poro')) {
      continue;
    }

    const inputs = [];
    const inRegex = /<input\s+([^>]+)\/?>/gi;
    let im;
    while ((im = inRegex.exec(body)) !== null) {
      const a = im[1];
      const sem = a.match(/semantic="([^"]+)"/i)?.[1]?.toUpperCase();
      const src = a.match(/source="#([^"]+)"/i)?.[1];
      const off = Number(a.match(/offset="(\d+)"/i)?.[1] ?? 0);
      if (sem && src) inputs.push({ sem, src, off });
    }

    const pMatch = body.match(/<p>([\s\S]*?)<\/p>/i);
    if (!pMatch) continue;
    const indices = pMatch[1].trim().split(/\s+/).map(Number);
    const stride = inputs.reduce((mx, x) => Math.max(mx, x.off), 0) + 1;

    const vIn = inputs.find((i) => i.sem === 'VERTEX');
    const nIn = inputs.find((i) => i.sem === 'NORMAL');
    const tIn = inputs.find((i) => i.sem === 'TEXCOORD');

    const posSrcId = vIn ? (verticesMap.get(vIn.src) || vIn.src) : null;
    const posSrc = posSrcId ? sources.get(posSrcId) : null;
    const normSrc = nIn ? sources.get(nIn.src) : null;
    const uvSrc = tIn ? sources.get(tIn.src) : null;
    if (!posSrc) continue;

    keptTriangles.push({ matName, stride, indices, vIn, nIn, tIn, posSrc, normSrc, uvSrc });
  }

  if (keptTriangles.length === 0) {
    throw new Error(`No kept <triangles> found in ${daePath}`);
  }

  // First pass: measure tight bounding box of kept vertices only
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const grp of keptTriangles) {
    const { indices, stride, vIn, posSrc } = grp;
    for (let i = 0; i < indices.length; i += stride) {
      const vi = indices[i + vIn.off];
      const x = posSrc.values[vi * posSrc.stride];
      const y = posSrc.values[vi * posSrc.stride + 1];
      const z = posSrc.values[vi * posSrc.stride + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  const rawHeight = Math.max(1e-4, maxY - minY);
  const scale = targetHeight / rawHeight;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // Remap positions, UVs, and normals cleanly sequentially (1-indexed for OBJ)
  const vRemap = new Map();
  const vtRemap = new Map();
  const vnRemap = new Map();
  const vLines = [];
  const vtLines = [];
  const vnLines = [];
  const fLines = [];

  for (const grp of keptTriangles) {
    const { indices, stride, vIn, nIn, tIn, posSrc, normSrc, uvSrc } = grp;
    const totalCorners = Math.floor(indices.length / stride);
    for (let c = 0; c < totalCorners; c += 3) {
      const faceTokens = [];
      for (let k = 0; k < 3; k++) {
        const base = (c + k) * stride;
        const rawVi = indices[base + vIn.off];
        let objVi = vRemap.get(rawVi);
        if (!objVi) {
          const x = (posSrc.values[rawVi * posSrc.stride] - cx) * scale;
          const y = (posSrc.values[rawVi * posSrc.stride + 1] - minY) * scale;
          const z = (posSrc.values[rawVi * posSrc.stride + 2] - cz) * scale;
          vLines.push(`v ${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}`);
          objVi = vLines.length;
          vRemap.set(rawVi, objVi);
        }

        let objVti = '';
        if (tIn && uvSrc) {
          const rawTi = indices[base + tIn.off];
          let mappedTi = vtRemap.get(rawTi);
          if (!mappedTi) {
            const u = uvSrc.values[rawTi * uvSrc.stride];
            const v = uvSrc.values[rawTi * uvSrc.stride + 1];
            vtLines.push(`vt ${u.toFixed(6)} ${v.toFixed(6)}`);
            mappedTi = vtLines.length;
            vtRemap.set(rawTi, mappedTi);
          }
          objVti = String(mappedTi);
        }

        let objVni = '';
        if (nIn && normSrc) {
          const rawNi = indices[base + nIn.off];
          let mappedNi = vnRemap.get(rawNi);
          if (!mappedNi) {
            const nx = normSrc.values[rawNi * normSrc.stride];
            const ny = normSrc.values[rawNi * normSrc.stride + 1];
            const nz = normSrc.values[rawNi * normSrc.stride + 2];
            vnLines.push(`vn ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)}`);
            mappedNi = vnLines.length;
            vnRemap.set(rawNi, mappedNi);
          }
          objVni = String(mappedNi);
        }

        if (objVti && objVni) {
          faceTokens.push(`${objVi}/${objVti}/${objVni}`);
        } else if (objVti) {
          faceTokens.push(`${objVi}/${objVti}`);
        } else if (objVni) {
          faceTokens.push(`${objVi}//${objVni}`);
        } else {
          faceTokens.push(`${objVi}`);
        }
      }
      fLines.push(`f ${faceTokens.join(' ')}`);
    }
  }

  const champOutDir = path.join(outRoot, id);
  fs.mkdirSync(champOutDir, { recursive: true });

  const texFileName = path.basename(texPath);
  const objName = `${id}.obj`;
  const mtlName = `${id}.mtl`;

  const mtlContent = [
    `# Clean material for Mixamo Auto-Rig (${id})`,
    `newmtl ${id}_mat`,
    `Ka 0.0000 0.0000 0.0000`,
    `Kd 1.0000 1.0000 1.0000`,
    `Ks 0.0500 0.0500 0.0500`,
    `d 1.0`,
    `illum 2`,
    `map_Kd ${texFileName}`,
    '',
  ].join('\n');

  const objContent = [
    `# Clean Mixamo-ready mesh exported from ${path.basename(daePath)}`,
    `# Weapons & Poro stripped; upright Y-up, facing +Z, height=${targetHeight}m`,
    `mtllib ${mtlName}`,
    `o ${id}`,
    ...vLines,
    ...vtLines,
    ...vnLines,
    `usemtl ${id}_mat`,
    `s 1`,
    ...fLines,
    '',
  ].join('\n');

  const objPath = path.join(champOutDir, objName);
  const mtlPath = path.join(champOutDir, mtlName);
  const copiedTexPath = path.join(champOutDir, texFileName);

  fs.writeFileSync(mtlPath, mtlContent, 'utf8');
  fs.writeFileSync(objPath, objContent, 'utf8');
  fs.copyFileSync(texPath, copiedTexPath);

  const zipPath = path.join(outRoot, `${id}_mixamo_ready.zip`);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  // Create flat ZIP containing <id>.obj, <id>.mtl, <tex>.png for direct Mixamo upload
  const pyCmd = [
    'import zipfile, sys, os',
    'zip_path, folder = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:',
    '  for fn in sys.argv[3:]:',
    '    zf.write(os.path.join(folder, fn), arcname=fn)',
  ].join('\n');
  execFileSync('python', ['-c', pyCmd, zipPath, champOutDir, objName, mtlName, texFileName], {
    stdio: 'inherit',
  });

  console.log(
    `[export-mixamo] ${id}: ${vLines.length} verts, ${fLines.length} tris -> ${zipPath}`
  );
}

fs.mkdirSync(outRoot, { recursive: true });
for (const champ of CHAMPIONS_TO_EXPORT) {
  exportChampionObj(champ);
}

const guideText = `HUONG DAN AUTO-RIG TREN ADOBE MIXAMO (CHUAN 100%, KHONG LOI TAY CHAN)
=======================================================================

1. Upload tung file .zip sau len https://www.mixamo.com/ (nut "Upload Character"):
   - braum_mixamo_ready.zip
   - ekko_mixamo_ready.zip
   - masteryi_mixamo_ready.zip
   - nasus_mixamo_ready.zip
   (Hoac keo ca thu muc vao Reallusion AccuRIG neu dung ban offline)

2. Tren Mixamo Auto-Rigger:
   - Dat 6 diem khop theo huong dan (Chin, Wrists, Elbows, Knees, Groin).
   - Chon Skeleton LOD: Standard Skeleton (65).
   - Bam Next -> T-Pose -> Download:
     * Format: FBX Binary (.fbx)
     * Pose: T-Pose
     * Skin: With Skin (chon mac dinh)
   - Doi ten 4 file tai ve thanh:
     public/assets/mixamo-champions/braum.fbx
     public/assets/mixamo-champions/ekko.fbx
     public/assets/mixamo-champions/masteryi.fbx
     public/assets/mixamo-champions/nasus.fbx

3. Tai bo Animation dung chung (chi can tai 1 LAN cho TAT CA tuong):
   - Chon tim tren Mixamo cac hanh dong:
     * idle.fbx  (VD: "Idle" / "Standing Idle")
     * walk.fbx  (VD: "Walking" — nho tick "In Place")
     * aim.fbx   (tu chon, VD: tu the cui nguoi ngam bi)
     * shoot.fbx (tu chon)
     * Emote tuy chon: laugh.fbx, clap.fbx, jump.fbx, wave.fbx, flex.fbx, shrug.fbx
   - Khi Download Animation chon:
     * Format: FBX Binary (.fbx)
     * Skin: Without Skin (nhe, dung chung cho moi tuong!)
     * Frames per Second: 30
   - Chep tat ca vao thu muc:
     public/assets/mixamo-anims/

4. Chay lenh cap nhat va build:
   npm run sync-mixamo
   npm run build
`;

fs.writeFileSync(path.join(outRoot, 'HUONG_DAN_MIXAMO.txt'), guideText, 'utf8');
console.log(`Guide written to ${path.join(outRoot, 'HUONG_DAN_MIXAMO.txt')}`);
