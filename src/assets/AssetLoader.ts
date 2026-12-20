import type { WorldCueLine } from '../scene/CueStroke';
import * as THREE from 'three';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CHAMPIONS, type ChampionId, type MapId } from '../types/game';
import { getMapDefinition, type MapLightingPreset } from '../scene/MapConfig';
import {
  captureArmMetrics,
  captureRestBoneAxes,
  createNativeMixamoAnimator,
  loadMixamoAssets,
  updateNativeMixamoRig,
  updateSafeLegacyRig,
  type ActiveEmotePose,
  type ArmMetrics,
  type BoneRestFrame,
  type HumanoidBones,
  type MixamoAssetData,
  type NativeMixamoAnimator,
  palmOffset,
} from './MixamoRetargeter';

export interface ChampionRig {
  root: THREE.Group;
  modelHolder: THREE.Group;
  info: (typeof CHAMPIONS)[ChampionId];
  isNativeMixamo: boolean;
  bones: HumanoidBones;
  armMetrics: ArmMetrics;
  restFrames: Map<THREE.Object3D, BoneRestFrame>;
  cueAnchor: THREE.Group;
  extension: THREE.Mesh;
  lastAim: { direction: THREE.Vector3; grip: number };
  nativeMixamoAnim: NativeMixamoAnimator | null;
}

export interface LoadedGameAssets {
  room: THREE.Group;
  poolTable: THREE.Group;
  caromTable: THREE.Group;
  cueTemplate: THREE.Group;
  chalkTemplate: THREE.Group;
  ballGeometry: THREE.BufferGeometry;
  ballMaterials: Map<number, THREE.MeshStandardMaterial>;
  championTemplates: Map<ChampionId, THREE.Group>;
  nativeMixamoChampions: Set<ChampionId>;
  mixamoData: MixamoAssetData;
  envTexture: THREE.Texture;
}

function stripColladaExtras(obj: THREE.Object3D) {
  const toRemove: THREE.Object3D[] = [];
  obj.traverse((ch) => {
    if (ch instanceof THREE.Light || ch instanceof THREE.Camera) {
      toRemove.push(ch);
    }
  });
  for (const r of toRemove) r.parent?.remove(r);
}

/**
 * Strips the Poro pet mesh/material group (`Material #37` / `Braum_Base_Poro_TX_CM`)
 * from Braum_Base.dae so only Braum himself remains.
 */
function stripBraumPoro(obj: THREE.Object3D) {
  obj.traverse((ch) => {
    if (!(ch instanceof THREE.Mesh)) return;
    const srcGeo = ch.geometry as THREE.BufferGeometry;
    const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
    const groups = srcGeo.groups as Array<{ start: number; count: number; materialIndex?: number }>;
    if (!groups || groups.length <= 1) return;

    const isPoroMat = (m: THREE.Material | undefined): boolean => {
      if (!m) return false;
      const name = (m.name || '').toLowerCase();
      if (name.includes('poro') || name.includes('37')) return true;
      if ('map' in m && m.map instanceof THREE.Texture) {
        const img = m.map.image as { src?: string } | undefined;
        if (img?.src && img.src.toLowerCase().includes('poro')) return true;
      }
      return false;
    };

    const nonIdx = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
    const nonIdxGroups = nonIdx.groups as Array<{ start: number; count: number; materialIndex?: number }>;
    const keepGroups = nonIdxGroups.filter((g) => !isPoroMat(mats[g.materialIndex ?? 0]));
    if (keepGroups.length === 0 || keepGroups.length === nonIdxGroups.length) return;

    const keepCount = keepGroups.reduce((sum: number, g) => sum + g.count, 0);
    const nextGeo = new THREE.BufferGeometry();

    for (const [attrName, attr] of Object.entries(nonIdx.attributes)) {
      if (!(attr instanceof THREE.BufferAttribute)) continue;
      const itemSize = attr.itemSize;
      const SrcArray = attr.array.constructor as new (len: number) => THREE.TypedArray;
      const dst = new SrcArray(keepCount * itemSize);
      let writeOffset = 0;
      for (const g of keepGroups) {
        const start = g.start * itemSize;
        const end = (g.start + g.count) * itemSize;
        const slice = (attr.array as Float32Array).subarray(start, end);
        (dst as Float32Array).set(slice, writeOffset);
        writeOffset += slice.length;
      }
      nextGeo.setAttribute(attrName, new THREE.BufferAttribute(dst, itemSize, attr.normalized));
    }

    nextGeo.computeBoundingBox();
    nextGeo.computeBoundingSphere();
    ch.geometry = nextGeo;

    const firstKeptMatIdx = keepGroups[0].materialIndex ?? 0;
    ch.material = mats[firstKeptMatIdx] || mats[0];
  });
}

function enhanceTextures(obj: THREE.Object3D, maxAnisotropy = 4, forceOpaque = false) {
  obj.traverse((ch) => {
    if (!(ch instanceof THREE.Mesh)) return;
    ch.castShadow = false;
    ch.receiveShadow = false;
    if (ch instanceof THREE.SkinnedMesh) {
      ch.frustumCulled = false;
    }
    const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
    for (const m of mats) {
      if (!m) continue;
      if ('map' in m && m.map instanceof THREE.Texture) {
        m.map.colorSpace = THREE.SRGBColorSpace;
        m.map.anisotropy = maxAnisotropy;
        m.map.needsUpdate = true;
      }
      if (forceOpaque && m instanceof THREE.Material) {
        m.transparent = false;
        m.opacity = 1.0;
        m.depthWrite = true;
        m.side = THREE.DoubleSide;
        if ('color' in m && m.color instanceof THREE.Color && m.color.r + m.color.g + m.color.b < 0.05) {
          m.color.setHex(0xffffff);
        }
        m.needsUpdate = true;
      }
    }
  });
}

function makeStripeBallTexture(num: number, colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Warm phenolic ivory/cream base matching Wii Play ball.0.png..ball.9.png
  ctx.fillStyle = '#fde4af';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Horizontal stripe band (matches ball.9.png equatorial band)
  ctx.fillStyle = colorHex;
  ctx.fillRect(0, canvas.height * 0.24, canvas.width, canvas.height * 0.52);

  // Two opposing number circles along equator (u = 0.25 and u = 0.75)
  for (const cx of [canvas.width * 0.25, canvas.width * 0.75]) {
    const cy = canvas.height * 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.fillStyle = '#fdf0d2';
    ctx.fill();

    ctx.fillStyle = '#151518';
    ctx.font = 'bold 42px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), cx, cy + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeCaromBallTexture(baseColor: string, dotColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 6 Pro-Cup style spots so spin (top/draw/english) is crystal clear in 3D
  const spots: [number, number][] = [
    [128, 128],
    [384, 128],
    [256, 62],
    [256, 194],
    [64, 62],
    [448, 194],
  ];
  ctx.fillStyle = dotColor;
  for (const [x, y] of spots) {
    ctx.beginPath();
    ctx.arc(x, y, 13, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

export function makeProceduralMapEnv(
  renderer: THREE.WebGLRenderer,
  preset?: MapLightingPreset
): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(preset?.envBgColor ?? '#131624');

  const lampRgb = preset?.envLampColor ?? [4.5, 4.1, 3.2];
  // Overhead pool lamp / sky bright softbox for authentic phenolic ball specular reflections
  const lampGeo = new THREE.PlaneGeometry(2.6, 0.9);
  const lampMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(lampRgb[0], lampRgb[1], lampRgb[2]),
    side: THREE.DoubleSide,
  });
  const lamp = new THREE.Mesh(lampGeo, lampMat);
  lamp.position.set(0, 2.4, 0);
  lamp.rotation.x = Math.PI / 2;
  envScene.add(lamp);

  const wallGeo = new THREE.PlaneGeometry(8, 4);
  const wallMat1 = new THREE.MeshBasicMaterial({
    color: preset?.envWall1Color ?? '#2b1e17',
    side: THREE.DoubleSide,
  });
  const wall1 = new THREE.Mesh(wallGeo, wallMat1);
  wall1.position.set(0, 1, -4);
  envScene.add(wall1);

  const wallMat2 = new THREE.MeshBasicMaterial({
    color: preset?.envWall2Color ?? '#1b263b',
    side: THREE.DoubleSide,
  });
  const wall2 = new THREE.Mesh(wallGeo, wallMat2);
  wall2.position.set(0, 1, 4);
  envScene.add(wall2);

  const rt = pmrem.fromScene(envScene, 0.03);
  lampGeo.dispose();
  lampMat.dispose();
  wallGeo.dispose();
  wallMat1.dispose();
  wallMat2.dispose();
  pmrem.dispose();
  return rt;
}

function makeProceduralRoomEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  return makeProceduralMapEnv(renderer).texture;
}

export function disposeObject3D(root: THREE.Object3D) {
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry && !seenGeos.has(obj.geometry)) {
      seenGeos.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || seenMats.has(m)) continue;
      seenMats.add(m);
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture && !seenTex.has(val)) {
          seenTex.add(val);
          val.dispose();
        }
      }
      m.dispose();
    }
  });
}

export class AssetLoader {
  private texLoader = new THREE.TextureLoader();
  private inFlightChamps = new Map<ChampionId, Promise<THREE.Group>>();
  private sofaTemplatePromise: Promise<THREE.Group> | null = null;

  private createGltfLoader(): GLTFLoader {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    return loader;
  }

  /**
   * Lazy-loads a compressed map GLB (Meshopt + WebP) on demand so low-end devices
   * never download or keep unused map geometry/textures in VRAM.
   */
  async loadMapEnvironment(mapId: MapId): Promise<THREE.Group | null> {
    const def = getMapDefinition(mapId);
    if (!def.modelUrl) return null;
    const url = def.modelUrl;
    const raw = await new Promise<THREE.Group>((resolve, reject) => {
      const loader = this.createGltfLoader();
      loader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
    });

    raw.traverse((ch) => {
      if (!(ch instanceof THREE.Mesh)) return;
      ch.castShadow = false;
      ch.receiveShadow = false;
      const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
      for (const m of mats) {
        if (!m) continue;
        if ('map' in m && m.map instanceof THREE.Texture) {
          m.map.colorSpace = THREE.SRGBColorSpace;
          m.map.anisotropy = 4;
          m.map.needsUpdate = true;
        }
      }
    });

    const wrapper = new THREE.Group();
    wrapper.name = `map_env_${mapId}`;
    raw.scale.set(def.scale[0], def.scale[1], def.scale[2]);
    raw.position.set(def.offset[0], def.offset[1], def.offset[2]);
    wrapper.add(raw);
    return wrapper;
  }

  /**
   * Lazy-loads the shared 128 KB long vintage sofa once and normalizes it to:
   * width 2.60m, base on y = 0, centered on X/Z, facing +Z toward the billiard table.
   */
  loadSofaTemplate(): Promise<THREE.Group> {
    if (!this.sofaTemplatePromise) {
      this.sofaTemplatePromise = new Promise<THREE.Group>((resolve, reject) => {
        const loader = this.createGltfLoader();
        loader.load(
          './assets/maps/sofa.glb',
          (gltf) => {
            const raw = gltf.scene;
            enhanceTextures(raw, 4, false);
            raw.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(raw);
            const size = new THREE.Vector3();
            box.getSize(size);
            const scaleXZ = size.x > 0.01 ? 2.35 / size.x : 0.65;
            // Real-world lounge proportions (~0.74m deep, cushion top ~0.42m) so all champions' knees & shins clear the front edge cleanly
            const scaleY = scaleXZ * 0.84;
            const scaleZ = scaleXZ * 0.70;
            raw.scale.set(raw.scale.x * scaleXZ, raw.scale.y * scaleY, raw.scale.z * scaleZ);
            raw.updateMatrixWorld(true);
            const finalBox = new THREE.Box3().setFromObject(raw);
            const center = finalBox.getCenter(new THREE.Vector3());
            raw.position.set(-center.x, -finalBox.min.y, -center.z);

            const wrap = new THREE.Group();
            wrap.name = 'shared_long_sofa';
            wrap.add(raw);
            resolve(wrap);
          },
          undefined,
          (err) => {
            this.sofaTemplatePromise = null;
            reject(err);
          }
        );
      });
    }
    return this.sofaTemplatePromise;
  }

  private loadTex(path: string, srgb = true): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.texLoader.load(
        path,
        (tex) => {
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = 4;
          resolve(tex);
        },
        undefined,
        reject
      );
    });
  }

  private loadCollada(path: string, resourcePath?: string): Promise<THREE.Group> {
    return new Promise((resolve, reject) => {
      const loader = new ColladaLoader();
      if (resourcePath) loader.setResourcePath(resourcePath);
      loader.load(
        path,
        (collada) => {
          stripColladaExtras(collada.scene);
          const group = new THREE.Group();
          group.add(collada.scene);
          resolve(group);
        },
        undefined,
        reject
      );
    });
  }

  private loadMixamoModel(url: string): Promise<THREE.Group> {
    if (url.toLowerCase().endsWith('.fbx')) {
      return new Promise((resolve, reject) => {
        const loader = new FBXLoader();
        loader.load(url, (obj) => resolve(obj), undefined, reject);
      });
    }
    return new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      loader.load(
        url,
        (gltf) => {
          gltf.scene.animations = gltf.animations;
          resolve(gltf.scene);
        },
        undefined,
        reject
      );
    });
  }

  private normalizeCharacterWrapper(
    raw: THREE.Object3D,
    targetHeight: number,
    facingYawOffset: number,
    centerByPelvis: boolean
  ): THREE.Group {
    raw.rotation.y = facingYawOffset;
    raw.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(raw);
    const size = new THREE.Vector3();
    box.getSize(size);

    if (size.y > 0.001) {
      const norm = targetHeight / size.y;
      raw.scale.multiplyScalar(norm);
      raw.updateMatrixWorld(true);
    }

    const finalBox = new THREE.Box3().setFromObject(raw);
    let offsetX = (finalBox.min.x + finalBox.max.x) * 0.5;
    let offsetZ = (finalBox.min.z + finalBox.max.z) * 0.5;
    if (centerByPelvis) {
      const rootNode =
        raw.getObjectByName('mixamorigHips') ||
        raw.getObjectByName('mixamorig:Hips') ||
        raw.getObjectByName('Pelvis') ||
        raw.getObjectByName('Root');
      if (rootNode) {
        const wp = new THREE.Vector3();
        rootNode.getWorldPosition(wp);
        offsetX = wp.x;
        offsetZ = wp.z;
      }
    }
    raw.position.set(-offsetX, -finalBox.min.y, -offsetZ);

    const wrapper = new THREE.Group();
    wrapper.add(raw);
    return wrapper;
  }

  private loadOBJWithMTL(objPath: string, mtlPath: string, resourcePath: string): Promise<THREE.Group> {
    return new Promise((resolve, reject) => {
      const mtlLoader = new MTLLoader();
      mtlLoader.setResourcePath(resourcePath);
      mtlLoader.load(
        mtlPath,
        (materials) => {
          materials.preload();
          const objLoader = new OBJLoader();
          objLoader.setMaterials(materials);
          objLoader.load(objPath, (obj) => resolve(obj), undefined, reject);
        },
        undefined,
        reject
      );
    });
  }

  async loadAll(
    renderer: THREE.WebGLRenderer,
    onProgress?: (pct: number, label: string) => void,
    initialChampion: ChampionId = 'ekko'
  ): Promise<LoadedGameAssets> {
    const step = (pct: number, label: string) => onProgress?.(pct, label);

    step(5, 'Đang tạo bản đồ ánh sáng & tải song song tài nguyên 3D...');
    const envTexture = makeProceduralRoomEnv(renderer);

    // Parallel HTTP/2+3 download of room, table, cue, chalk, balls, textures, and Mixamo Mo-Cap driver
    const ballTexPromises = Array.from({ length: 10 }, (_, i) =>
      this.loadTex(`./assets/balls_wii/ball.${i}.png`, true)
    );

    const [
      roomRaw,
      poolTableObj,
      tableMaps,
      cueRaw,
      cueNorm,
      chalkRaw,
      ballDae,
      ballTextures,
      mixamoData,
    ] = await Promise.all([
      this.loadCollada('./assets/room/Billiards Room/Billiards Room.dae', './assets/room/Billiards Room/'),
      this.loadOBJWithMTL(
        './assets/table_hitman/PROP_Furniture_Pool Table/PROP_Furniture_Pool Table.obj',
        './assets/table_hitman/PROP_Furniture_Pool Table/PROP_Furniture_Pool Table.mtl',
        './assets/table_hitman/PROP_Furniture_Pool Table/'
      ),
      Promise.all([
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_WoodA_NORM.png', false),
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_WoodB_NORM.png', false),
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_Pocket_NORM.png', false),
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_Velvet_DIFF.png', true),
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_WoodA_DIFF.png', true),
        this.loadTex('./assets/table_hitman/PROP_Furniture_Pool Table/PoolTable_WoodB_DIFF.png', true),
      ]),
      this.loadOBJWithMTL('./assets/cue/Pool Cue/Pool Cue.obj', './assets/cue/Pool Cue/Pool Cue.mtl', './assets/cue/Pool Cue/'),
      this.loadTex('./assets/cue/Pool Cue/BowlingAlley_Pooltable_Norm.png', false),
      this.loadOBJWithMTL(
        './assets/chalk/pool_chalk_977de03af93efb9e/pool_chalk_977de03af93efb9e.obj',
        './assets/chalk/pool_chalk_977de03af93efb9e/pool_chalk_977de03af93efb9e.mtl',
        './assets/chalk/pool_chalk_977de03af93efb9e/'
      ),
      this.loadCollada('./assets/balls_wii/bad_ball.dae', './assets/balls_wii/'),
      Promise.all(ballTexPromises),
      loadMixamoAssets(),
    ]);

    step(55, 'Đang dựng phòng bida, bàn 6 lỗ & bàn Carom...');
    const [woodANorm, woodBNorm, pocketNorm, velvetDiff, woodADiff, woodBDiff] = tableMaps;

    // 1. Luigi's Mansion Billiards Room (shadows disabled on room walls for high FPS!)
    const room = new THREE.Group();
    roomRaw.scale.setScalar(0.06);
    roomRaw.updateMatrixWorld(true);
    const roomBox = new THREE.Box3().setFromObject(roomRaw);
    const roomCenter = new THREE.Vector3();
    roomBox.getCenter(roomCenter);

    let floorY = roomBox.min.y + 0.30;
    roomRaw.traverse((ch) => {
      if (ch instanceof THREE.Mesh && ch.name.includes('Batch_8')) {
        const b = new THREE.Box3().setFromObject(ch);
        floorY = b.min.y;
      }
    });
    roomRaw.position.set(-roomCenter.x, -floorY, -roomCenter.z);
    enhanceTextures(roomRaw, 4, false);
    roomRaw.traverse((ch) => {
      if (ch instanceof THREE.Mesh) {
        ch.castShadow = false;
        ch.receiveShadow = false;
        const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhongMaterial || m instanceof THREE.MeshLambertMaterial) {
            m.side = THREE.DoubleSide;
          }
        }
      }
    });
    room.add(roomRaw);

    // 2. Hitman Pool Table + PBR Maps (only Velvet cloth receives ball shadows)
    poolTableObj.traverse((ch) => {
      if (!(ch instanceof THREE.Mesh)) return;
      ch.castShadow = false;
      const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
      let hasVelvet = false;
      const nextMats = mats.map((m) => {
        const name = m?.name || '';
        if (name.includes('Velvet')) {
          hasVelvet = true;
          velvetDiff.wrapS = velvetDiff.wrapT = THREE.RepeatWrapping;
          velvetDiff.repeat.set(4, 2);
          return new THREE.MeshStandardMaterial({
            name,
            map: velvetDiff,
            color: new THREE.Color('#247a4d'),
            roughness: 0.88,
            metalness: 0.02,
          });
        }
        if (name.includes('WoodA')) {
          return new THREE.MeshStandardMaterial({
            name,
            map: woodADiff,
            normalMap: woodANorm,
            roughness: 0.36,
            metalness: 0.08,
            envMap: envTexture,
            envMapIntensity: 0.65,
          });
        }
        if (name.includes('WoodB')) {
          return new THREE.MeshStandardMaterial({
            name,
            map: woodBDiff,
            normalMap: woodBNorm,
            roughness: 0.28,
            metalness: 0.1,
            envMap: envTexture,
            envMapIntensity: 0.75,
          });
        }
        return new THREE.MeshStandardMaterial({
          name,
          map: (m as THREE.MeshPhongMaterial).map || null,
          normalMap: pocketNorm,
          color: new THREE.Color('#3b2c26'),
          roughness: 0.55,
          metalness: 0.12,
        });
      });
      ch.receiveShadow = hasVelvet;
      ch.material = Array.isArray(ch.material) ? nextMats : nextMats[0];
    });

    poolTableObj.scale.set(2.54 / 3.64, 0.8 / 0.94, 1.27 / 1.64);
    const poolTable = new THREE.Group();
    poolTable.add(poolTableObj);

    const caromTable = this.buildCaromTable(poolTableObj, velvetDiff, woodADiff, woodANorm, woodBDiff, woodBNorm, envTexture);

    // 3. Rec Room Pool Cue
    cueRaw.traverse((ch) => {
      if (ch instanceof THREE.Mesh) {
        ch.castShadow = false;
        const m = ch.material as THREE.MeshPhongMaterial;
        ch.material = new THREE.MeshStandardMaterial({
          map: m?.map || null,
          normalMap: cueNorm,
          roughness: 0.28,
          metalness: 0.12,
          envMap: envTexture,
          envMapIntensity: 0.7,
        });
        if (ch.material.map) {
          ch.material.map.colorSpace = THREE.SRGBColorSpace;
          ch.material.map.anisotropy = 4;
        }
      }
    });
    const cueTemplate = new THREE.Group();
    const cueBounds = new THREE.Box3().setFromObject(cueRaw);
    const cueScale = 1.47 / (cueBounds.max.y - cueBounds.min.y);
    cueRaw.scale.set(cueScale * 0.72, cueScale, cueScale * 0.72);
    cueRaw.rotation.x = -Math.PI / 2;
    cueRaw.updateMatrixWorld(true);
    const cb = new THREE.Box3().setFromObject(cueRaw);
    const cCenter = new THREE.Vector3();
    cb.getCenter(cCenter);
    cueRaw.position.set(-cCenter.x, -cCenter.y, -cb.min.z);
    cueTemplate.add(cueRaw);

    // 4. Wolfenstein II Pool Chalk
    enhanceTextures(chalkRaw, 4, false);
    const chalkTemplate = new THREE.Group();
    chalkRaw.scale.setScalar(0.9);
    const chBox = new THREE.Box3().setFromObject(chalkRaw);
    chalkRaw.position.y = -chBox.min.y;
    chalkTemplate.add(chalkRaw);

    // 5. Wii Play Billiard Balls + Extended 10-15 & Carom Spotted Balls (fast glossy StandardMaterial)
    let foundBallGeo: THREE.BufferGeometry | undefined;
    ballDae.traverse((ch) => {
      if (ch instanceof THREE.Mesh && !foundBallGeo) {
        foundBallGeo = ch.geometry.clone();
      }
    });
    let ballGeometry: THREE.BufferGeometry;
    if (!foundBallGeo) {
      ballGeometry = new THREE.SphereGeometry(1, 24, 18);
    } else {
      ballGeometry = foundBallGeo;
      ballGeometry.computeBoundingBox();
      const bb = ballGeometry.boundingBox!;
      const rad = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) * 0.5;
      if (rad > 0) {
        ballGeometry.scale(1 / rad, 1 / rad, 1 / rad);
      }
    }

    const ballMaterials = new Map<number, THREE.MeshStandardMaterial>();
    const makeBallMat = (tex: THREE.Texture) =>
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.12,
        metalness: 0.04,
        envMap: envTexture,
        envMapIntensity: 1.15,
      });

    for (let i = 0; i <= 9; i++) {
      const tex = ballTextures[i];
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      ballMaterials.set(i, makeBallMat(tex));
    }

    const stripeColors: Record<number, string> = {
      10: '#1d4ed8',
      11: '#dc2626',
      12: '#7e22ce',
      13: '#ea580c',
      14: '#15803d',
      15: '#7f1d1d',
    };
    for (const [idStr, col] of Object.entries(stripeColors)) {
      const id = Number(idStr);
      ballMaterials.set(id, makeBallMat(makeStripeBallTexture(id, col)));
    }

    ballMaterials.set(100, makeBallMat(makeCaromBallTexture('#fdf1d4', '#dc2626')));
    ballMaterials.set(101, makeBallMat(makeCaromBallTexture('#facc15', '#dc2626')));
    ballMaterials.set(102, makeBallMat(makeCaromBallTexture('#dc2626', '#fdf1d4')));

    // 6. Fast-boot character setup: load user's starting champion + cinema partner immediately;
    // remaining champions load lazily in background or on click so Mobile boots fast!
    step(78, 'Đang chuẩn bị tướng khởi đầu...');
    const championTemplates = new Map<ChampionId, THREE.Group>();
    const nativeMixamoChampions = new Set<ChampionId>();

    const assets: LoadedGameAssets = {
      room,
      poolTable,
      caromTable,
      cueTemplate,
      chalkTemplate,
      ballGeometry,
      ballMaterials,
      championTemplates,
      nativeMixamoChampions,
      mixamoData,
      envTexture,
    };

    const startId: ChampionId = initialChampion in CHAMPIONS ? initialChampion : 'ekko';
    const partnerId: ChampionId = startId === 'braum' ? 'ekko' : 'braum';
    await Promise.all([
      this.ensureChampionLoaded(startId, assets),
      this.ensureChampionLoaded(partnerId, assets),
    ]);

    step(100, 'Hoàn tất!');
    return assets;
  }

  ensureChampionLoaded(id: ChampionId, assets: LoadedGameAssets): Promise<THREE.Group> {
    const existing = assets.championTemplates.get(id);
    if (existing) return Promise.resolve(existing);

    const pending = this.inFlightChamps.get(id);
    if (pending) return pending;

    const job = (async () => {
      const info = CHAMPIONS[id];
      const customMixamoUrl = assets.mixamoData.manifest.champions[id];

      if (customMixamoUrl) {
        try {
          const raw = await this.loadMixamoModel(customMixamoUrl);
          if (id === 'braum') {
            stripBraumPoro(raw);
          }
          // Auto-apply Riot diffuse texture if FBX/GLB from Mixamo arrived untextured
          let hasDiffuseMap = false;
          raw.traverse((ch) => {
            if (!(ch instanceof THREE.Mesh)) return;
            const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
            if (mats.some((m) => m && 'map' in m && Boolean((m as THREE.MeshStandardMaterial).map))) {
              hasDiffuseMap = true;
            }
          });
          if (!hasDiffuseMap) {
            const fallbackTexMap: Partial<Record<ChampionId, string>> = {
              braum: './assets/champions/Braum/Braum_Base_TX_CM.png',
              ekko: './assets/champions/Ekko/Ekko_Base_TX_CM.png',
              masteryi: './assets/champions/Master Yi/MasterYi_2013_TX_CM.png',
              nasus: './assets/champions/Nasus/Nasus.png',
            };
            const texUrl = fallbackTexMap[id];
            if (texUrl) {
              try {
                const tex = await this.loadTex(texUrl, true);
                raw.traverse((ch) => {
                  if (!(ch instanceof THREE.Mesh)) return;
                  ch.material = new THREE.MeshStandardMaterial({
                    map: tex,
                    roughness: 0.72,
                    metalness: 0.08,
                    side: THREE.DoubleSide,
                  });
                });
              } catch {
                // Keep Mixamo default material if texture fallback fails
              }
            }
          }
          enhanceTextures(raw, 4, true);
          const wrapper = this.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
          wrapper.userData.tposeClip = raw.animations?.[0] || null;
          assets.championTemplates.set(id, wrapper);
          assets.nativeMixamoChampions.add(id);
          CHAMPIONS[id].isNativeMixamo = true;
          return wrapper;
        } catch (err) {
          console.warn(`[Mixamo] Lỗi nạp file Mixamo ${customMixamoUrl}, dùng mô hình DAE dự phòng:`, err);
        }
      }

      if (info.modelPath.toLowerCase().endsWith('.glb') || info.modelPath.toLowerCase().endsWith('.fbx')) {
        const raw = await this.loadMixamoModel(info.modelPath);
        enhanceTextures(raw, 4, true);
        const wrapper = this.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
        wrapper.userData.tposeClip = raw.animations?.[0] || null;
        assets.championTemplates.set(id, wrapper);
        assets.nativeMixamoChampions.add(id);
        CHAMPIONS[id].isNativeMixamo = true;
        return wrapper;
      }

      const folder = info.modelPath.substring(0, info.modelPath.lastIndexOf('/') + 1);
      const raw = await this.loadCollada(info.modelPath, folder);
      if (id === 'braum') {
        stripBraumPoro(raw);
      }
      enhanceTextures(raw, 4, true);

      const wrapper = this.normalizeCharacterWrapper(
        raw,
        info.heightMeters,
        info.facingYawOffset,
        id !== 'braum'
      );
      assets.championTemplates.set(id, wrapper);
      return wrapper;
    })().finally(() => {
      this.inFlightChamps.delete(id);
    });

    this.inFlightChamps.set(id, job);
    return job;
  }

  preloadOtherChampions(assets: LoadedGameAssets, excludeId?: ChampionId) {
    const ids = (Object.keys(CHAMPIONS) as ChampionId[]).filter(
      (cid) => cid !== excludeId && !assets.championTemplates.has(cid)
    );
    let idx = 0;
    const stepNext = () => {
      if (idx >= ids.length) return;
      const cid = ids[idx++];
      void this.ensureChampionLoaded(cid, assets)
        .catch(() => {})
        .finally(() => {
          window.setTimeout(stepNext, 350);
        });
    };
    window.setTimeout(stepNext, 500);
  }

  private autoRigStaticBraum(wrapper: THREE.Group, h: number) {
    wrapper.updateMatrixWorld(true);
    let sourceMesh: THREE.Mesh | null = null;
    wrapper.traverse((ch) => {
      if (ch instanceof THREE.Mesh && !sourceMesh) sourceMesh = ch;
    });
    if (!sourceMesh) return;
    const mesh = sourceMesh as THREE.Mesh;

    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);

    const pos = geo.getAttribute('position');
    const n = pos.count;
    const skinIndices = new Uint16Array(n * 4);
    const skinWeights = new Float32Array(n * 4);

    // Build full 25-bone Riot-compatible hierarchy for Braum (Root -> Pelvis + Spine1 -> Clavicles/Neck/Feet/Toes)
    const root = new THREE.Bone(); root.name = 'Root'; root.position.set(0, h * 0.50, 0);
    const pelvis = new THREE.Bone(); pelvis.name = 'Pelvis'; pelvis.position.set(0, -h * 0.02, 0);
    const spine1 = new THREE.Bone(); spine1.name = 'Spine1'; spine1.position.set(0, h * 0.06, 0);
    const spine2 = new THREE.Bone(); spine2.name = 'Spine2'; spine2.position.set(0, h * 0.11, 0);
    const spine3 = new THREE.Bone(); spine3.name = 'Spine3'; spine3.position.set(0, h * 0.12, 0);
    const neck = new THREE.Bone(); neck.name = 'Neck'; neck.position.set(0, h * 0.07, -h * 0.01);
    const head = new THREE.Bone(); head.name = 'Head'; head.position.set(0, h * 0.07, -h * 0.02);

    const lClavicle = new THREE.Bone(); lClavicle.name = 'L_Clavicle'; lClavicle.position.set(-h * 0.08, h * 0.03, 0);
    const lShoulder = new THREE.Bone(); lShoulder.name = 'L_Shoulder'; lShoulder.position.set(-h * 0.13, -h * 0.01, h * 0.01);
    const lElbow = new THREE.Bone(); lElbow.name = 'L_Elbow'; lElbow.position.set(-h * 0.12, -h * 0.14, -h * 0.01);
    const lHand = new THREE.Bone(); lHand.name = 'L_Hand'; lHand.position.set(-h * 0.09, -h * 0.15, -h * 0.05);
    const lMiddle = new THREE.Bone(); lMiddle.name = 'L_Middle1'; lMiddle.position.set(-h * 0.04, -h * 0.06, -h * 0.02);

    const rClavicle = new THREE.Bone(); rClavicle.name = 'R_Clavicle'; rClavicle.position.set(h * 0.08, h * 0.03, 0);
    const rShoulder = new THREE.Bone(); rShoulder.name = 'R_Shoulder'; rShoulder.position.set(h * 0.13, -h * 0.01, h * 0.01);
    const rElbow = new THREE.Bone(); rElbow.name = 'R_Elbow'; rElbow.position.set(h * 0.12, -h * 0.14, -h * 0.01);
    const rHand = new THREE.Bone(); rHand.name = 'R_Hand'; rHand.position.set(h * 0.09, -h * 0.15, -h * 0.05);
    const rMiddle = new THREE.Bone(); rMiddle.name = 'R_Middle1'; rMiddle.position.set(h * 0.04, -h * 0.06, -h * 0.02);

    const lHip = new THREE.Bone(); lHip.name = 'L_Hip'; lHip.position.set(-h * 0.085, -h * 0.04, 0);
    const lKnee = new THREE.Bone(); lKnee.name = 'L_KneeLower'; lKnee.position.set(0, -h * 0.21, 0);
    const lFoot = new THREE.Bone(); lFoot.name = 'L_Foot'; lFoot.position.set(0, -h * 0.20, h * 0.01);
    const lToe = new THREE.Bone(); lToe.name = 'L_Toe'; lToe.position.set(0, -h * 0.03, -h * 0.09);

    const rHip = new THREE.Bone(); rHip.name = 'R_Hip'; rHip.position.set(h * 0.085, -h * 0.04, 0);
    const rKnee = new THREE.Bone(); rKnee.name = 'R_KneeLower'; rKnee.position.set(0, -h * 0.21, 0);
    const rFoot = new THREE.Bone(); rFoot.name = 'R_Foot'; rFoot.position.set(0, -h * 0.20, h * 0.01);
    const rToe = new THREE.Bone(); rToe.name = 'R_Toe'; rToe.position.set(0, -h * 0.03, -h * 0.09);

    root.add(pelvis, spine1);
    pelvis.add(lHip, rHip);
    spine1.add(spine2);
    spine2.add(spine3);
    spine3.add(neck, lClavicle, rClavicle);
    neck.add(head);
    lClavicle.add(lShoulder);
    lShoulder.add(lElbow);
    lElbow.add(lHand);
    lHand.add(lMiddle);
    rClavicle.add(rShoulder);
    rShoulder.add(rElbow);
    rElbow.add(rHand);
    rHand.add(rMiddle);
    lHip.add(lKnee);
    lKnee.add(lFoot);
    lFoot.add(lToe);
    rHip.add(rKnee);
    rKnee.add(rFoot);
    rFoot.add(rToe);

    const bones = [
      root, pelvis, spine1, spine2, spine3, neck, head,
      lClavicle, lShoulder, lElbow, lHand, lMiddle,
      rClavicle, rShoulder, rElbow, rHand, rMiddle,
      lHip, lKnee, lFoot, lToe,
      rHip, rKnee, rFoot, rToe,
    ];
    root.updateMatrixWorld(true);

    // Precompute world capsule endpoints for smooth distance-heat skinning
    const bPos = bones.map((b) => {
      const v = new THREE.Vector3();
      b.getWorldPosition(v);
      return v;
    });
    const ptSegDistSq = (px: number, py: number, pz: number, a: THREE.Vector3, b: THREE.Vector3) => {
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const len2 = abx * abx + aby * aby + abz * abz;
      let t = 0;
      if (len2 > 1e-8) {
        t = ((px - a.x) * abx + (py - a.y) * aby + (pz - a.z) * abz) / len2;
        t = Math.max(0, Math.min(1, t));
      }
      const dx = px - (a.x + abx * t);
      const dy = py - (a.y + aby * t);
      const dz = pz - (a.z + abz * t);
      return dx * dx + dy * dy + dz * dz;
    };

    type CapsuleDef = { boneIdx: number; aIdx: number; bIdx: number; radius: number };
    const torsoCaps: CapsuleDef[] = [
      { boneIdx: 1, aIdx: 1, bIdx: 2, radius: h * 0.14 },  // Pelvis
      { boneIdx: 2, aIdx: 2, bIdx: 3, radius: h * 0.14 },  // Spine1
      { boneIdx: 3, aIdx: 3, bIdx: 4, radius: h * 0.16 },  // Spine2
      { boneIdx: 4, aIdx: 4, bIdx: 5, radius: h * 0.15 },  // Spine3 (chest)
      { boneIdx: 5, aIdx: 5, bIdx: 6, radius: h * 0.08 },  // Neck
      { boneIdx: 6, aIdx: 6, bIdx: 6, radius: h * 0.12 },  // Head
      { boneIdx: 7, aIdx: 7, bIdx: 8, radius: h * 0.10 },  // L_Clavicle
      { boneIdx: 12, aIdx: 12, bIdx: 13, radius: h * 0.10 }, // R_Clavicle
    ];
    const leftArmCaps: CapsuleDef[] = [
      { boneIdx: 7, aIdx: 7, bIdx: 8, radius: h * 0.10 },  // L_Clavicle
      { boneIdx: 8, aIdx: 8, bIdx: 9, radius: h * 0.09 },  // L_Shoulder
      { boneIdx: 9, aIdx: 9, bIdx: 10, radius: h * 0.09 }, // L_Elbow
      { boneIdx: 10, aIdx: 10, bIdx: 11, radius: h * 0.09 }, // L_Hand/Gauntlet
    ];
    const rightArmCaps: CapsuleDef[] = [
      { boneIdx: 12, aIdx: 12, bIdx: 13, radius: h * 0.10 }, // R_Clavicle
      { boneIdx: 13, aIdx: 13, bIdx: 14, radius: h * 0.09 }, // R_Shoulder
      { boneIdx: 14, aIdx: 14, bIdx: 15, radius: h * 0.09 }, // R_Elbow
      { boneIdx: 15, aIdx: 15, bIdx: 16, radius: h * 0.09 }, // R_Hand/Gauntlet
    ];
    const legCaps: CapsuleDef[] = [
      { boneIdx: 1, aIdx: 1, bIdx: 2, radius: h * 0.12 },  // Pelvis
      { boneIdx: 17, aIdx: 17, bIdx: 18, radius: h * 0.09 }, // L_Hip
      { boneIdx: 18, aIdx: 18, bIdx: 19, radius: h * 0.08 }, // L_Knee
      { boneIdx: 19, aIdx: 19, bIdx: 20, radius: h * 0.08 }, // L_Foot
      { boneIdx: 21, aIdx: 21, bIdx: 22, radius: h * 0.09 }, // R_Hip
      { boneIdx: 22, aIdx: 22, bIdx: 23, radius: h * 0.08 }, // R_Knee
      { boneIdx: 23, aIdx: 23, bIdx: 24, radius: h * 0.08 }, // R_Foot
    ];

    for (let i = 0; i < n; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = y / h;
      const nx = x / h;
      const absNx = Math.abs(nx);

      // Partition anatomical zones cleanly so gauntlets/hands NEVER blend into hips/legs!
      let caps: CapsuleDef[];
      if (ny >= 0.34 && ny <= 0.92 && absNx >= 0.165) {
        caps = nx < 0 ? leftArmCaps : rightArmCaps;
      } else if (ny < 0.46) {
        caps = legCaps;
      } else {
        caps = torsoCaps;
      }

      let bestB0 = caps[0].boneIdx;
      let bestW0 = -1;
      let bestB1 = caps[0].boneIdx;
      let bestW1 = -1;

      for (const c of caps) {
        const d2 = ptSegDistSq(x, y, z, bPos[c.aIdx], bPos[c.bIdx]);
        const w = Math.exp(-d2 / (2 * c.radius * c.radius));
        if (w > bestW0) {
          bestW1 = bestW0;
          bestB1 = bestB0;
          bestW0 = w;
          bestB0 = c.boneIdx;
        } else if (w > bestW1) {
          bestW1 = w;
          bestB1 = c.boneIdx;
        }
      }

      const sum = bestW0 + Math.max(0, bestW1);
      const w0 = sum > 1e-8 ? bestW0 / sum : 1;
      const w1 = sum > 1e-8 ? Math.max(0, bestW1) / sum : 0;

      skinIndices[i * 4] = bestB0;
      skinIndices[i * 4 + 1] = bestB1;
      skinWeights[i * 4] = w0;
      skinWeights[i * 4 + 1] = w1;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const skinned = new THREE.SkinnedMesh(geo, mesh.material);
    skinned.castShadow = false;
    skinned.receiveShadow = false;
    skinned.frustumCulled = false;

    const skeleton = new THREE.Skeleton(bones);
    skinned.add(root);
    skinned.bind(skeleton);

    wrapper.clear();
    wrapper.add(skinned);
  }

  private buildCaromTable(
    poolBase: THREE.Group,
    velvetDiff: THREE.Texture,
    woodADiff: THREE.Texture,
    woodANorm: THREE.Texture,
    woodBDiff: THREE.Texture,
    woodBNorm: THREE.Texture,
    envTexture: THREE.Texture
  ): THREE.Group {
    const group = new THREE.Group();
    const halfL = 1.42;
    const halfW = 0.71;
    const bedY = 0.80;

    // Clone Hitman wooden base/legs only (PoolTable_WoodA) scaled to 10ft carom footprint
    const baseClone = poolBase.clone();
    baseClone.scale.set(2.84 / 3.64, 0.79 / 0.94, 1.42 / 1.64);
    baseClone.traverse((ch) => {
      if (!(ch instanceof THREE.Mesh)) return;
      const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
      const hasWoodA = mats.some((m) => m?.name?.includes('WoodA'));
      if (!hasWoodA) {
        ch.visible = false;
      }
    });
    group.add(baseClone);

    // Tournament Blue Simonis cloth bed
    const blueCloth = velvetDiff.clone();
    blueCloth.wrapS = blueCloth.wrapT = THREE.RepeatWrapping;
    blueCloth.repeat.set(5, 2.5);
    blueCloth.needsUpdate = true;
    const feltMat = new THREE.MeshStandardMaterial({
      map: blueCloth,
      color: new THREE.Color('#196cb8'),
      roughness: 0.84,
      metalness: 0.02,
    });

    const bed = new THREE.Mesh(new THREE.BoxGeometry(halfL * 2 + 0.14, 0.04, halfW * 2 + 0.14), feltMat);
    bed.position.set(0, bedY - 0.02, 0);
    bed.receiveShadow = true;
    group.add(bed);

    // Continuous pocketless cushion rubber + mahogany rail aprons
    const railWoodMat = new THREE.MeshStandardMaterial({
      map: woodBDiff,
      normalMap: woodBNorm,
      color: new THREE.Color('#7a4326'),
      roughness: 0.28,
      metalness: 0.1,
      envMap: envTexture,
      envMapIntensity: 0.85,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      map: woodADiff,
      normalMap: woodANorm,
      roughness: 0.36,
      metalness: 0.08,
    });
    const cushionFeltMat = new THREE.MeshStandardMaterial({
      map: blueCloth,
      color: new THREE.Color('#165ea0'),
      roughness: 0.82,
    });

    const railH = 0.068;
    const railThick = 0.11;
    const cushionThick = 0.045;
    const cushionH = 0.042;

    // Top/Bottom long rails & cushions
    for (const sign of [-1, 1]) {
      const cushion = new THREE.Mesh(
        new THREE.BoxGeometry(halfL * 2, cushionH, cushionThick),
        cushionFeltMat
      );
      cushion.position.set(0, bedY + cushionH * 0.5, sign * (halfW + cushionThick * 0.5));
      cushion.castShadow = false;
      cushion.receiveShadow = false;
      group.add(cushion);

      const woodRail = new THREE.Mesh(
        new THREE.BoxGeometry(halfL * 2 + railThick * 2 + cushionThick * 2, railH, railThick),
        railWoodMat
      );
      woodRail.position.set(0, bedY + railH * 0.5 - 0.015, sign * (halfW + cushionThick + railThick * 0.5));
      woodRail.castShadow = false;
      woodRail.receiveShadow = false;
      group.add(woodRail);

      const apron = new THREE.Mesh(
        new THREE.BoxGeometry(halfL * 2 + railThick * 2, 0.12, 0.05),
        apronMat
      );
      apron.position.set(0, bedY - 0.07, sign * (halfW + cushionThick + railThick * 0.6));
      group.add(apron);
    }

    // Left/Right short rails & cushions
    for (const sign of [-1, 1]) {
      const cushion = new THREE.Mesh(
        new THREE.BoxGeometry(cushionThick, cushionH, halfW * 2 + cushionThick * 2),
        cushionFeltMat
      );
      cushion.position.set(sign * (halfL + cushionThick * 0.5), bedY + cushionH * 0.5, 0);
      cushion.castShadow = false;
      cushion.receiveShadow = false;
      group.add(cushion);

      const woodRail = new THREE.Mesh(
        new THREE.BoxGeometry(railThick, railH, halfW * 2 + cushionThick * 2),
        railWoodMat
      );
      woodRail.position.set(sign * (halfL + cushionThick + railThick * 0.5), bedY + railH * 0.5 - 0.015, 0);
      woodRail.castShadow = false;
      woodRail.receiveShadow = false;
      group.add(woodRail);
    }

    // Crisp White Pearl Diamond Sights (7 along long rails, 3 along short rails — real Carom 3-Băng!)
    const diamondGeo = new THREE.BoxGeometry(0.014, 0.004, 0.014);
    const diamondMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.2,
      emissive: '#334155',
      emissiveIntensity: 0.25,
    });
    for (let i = 1; i <= 7; i++) {
      const x = -halfL + (i / 8) * (halfL * 2);
      for (const sign of [-1, 1]) {
        const d = new THREE.Mesh(diamondGeo, diamondMat);
        d.position.set(x, bedY + railH - 0.013, sign * (halfW + cushionThick + railThick * 0.45));
        d.rotation.y = Math.PI / 4;
        group.add(d);
      }
    }
    for (let i = 1; i <= 3; i++) {
      const z = -halfW + (i / 4) * (halfW * 2);
      for (const sign of [-1, 1]) {
        const d = new THREE.Mesh(diamondGeo, diamondMat);
        d.position.set(sign * (halfL + cushionThick + railThick * 0.45), bedY + railH - 0.013, z);
        d.rotation.y = Math.PI / 4;
        group.add(d);
      }
    }

    // Subtle Libre Corner Balkline lines (toggled by Scene when mode === 'libre')
    const balkGroup = new THREE.Group();
    balkGroup.name = 'libre_balklines';
    const lineMat = new THREE.LineBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.55 });
    const corner = 0.35;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pts = [
          new THREE.Vector3(sx * (halfL - corner), bedY + 0.0015, sz * halfW),
          new THREE.Vector3(sx * halfL, bedY + 0.0015, sz * (halfW - corner)),
        ];
        balkGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      }
    }
    group.add(balkGroup);

    return group;
  }

  createChampionRig(
    id: ChampionId,
    templates: Map<ChampionId, THREE.Group>,
    cueTemplate: THREE.Group,
    mixamoData: MixamoAssetData,
    nativeMixamoChampions?: Set<ChampionId>
  ): ChampionRig {
    const fallbackEntry = templates.entries().next().value as [ChampionId, THREE.Group];
    const resolvedId: ChampionId = templates.has(id) ? id : fallbackEntry[0];
    const template = templates.get(resolvedId)!;
    const cloned = cloneSkeleton(template) as THREE.Group;

    const root = new THREE.Group();
    const modelHolder = new THREE.Group();
    modelHolder.add(cloned);
    root.add(modelHolder);

    const isNativeMixamo =
      nativeMixamoChampions?.has(resolvedId) || Boolean(CHAMPIONS[resolvedId].isNativeMixamo);

    const findBone = (...names: string[]) => {
      for (const n of names) {
        const obj = modelHolder.getObjectByName(n);
        if (obj) return obj;
      }
      // Fallback case-insensitive suffix search for mixamorig1:* variants
      let matched: THREE.Object3D | undefined;
      const lowers = names.map((s) => s.toLowerCase());
      modelHolder.traverse((obj) => {
        if (matched || !obj.name) return;
        const low = obj.name.toLowerCase();
        if (lowers.some((n) => low === n || low.endsWith(n))) {
          matched = obj;
        }
      });
      return matched;
    };

    const bones: HumanoidBones = isNativeMixamo
      ? {
          root: findBone('mixamorigHips', 'mixamorig:Hips', 'Hips', 'CC_Base_Hip'),
          pelvis: findBone('mixamorigHips', 'mixamorig:Hips', 'Hips', 'CC_Base_Hip'),
          spine1: findBone('mixamorigSpine', 'mixamorig:Spine', 'Spine', 'CC_Base_Waist'),
          spine2: findBone('mixamorigSpine1', 'mixamorig:Spine1', 'Spine1', 'CC_Base_Spine01'),
          spine3: findBone('mixamorigSpine2', 'mixamorig:Spine2', 'Spine2', 'CC_Base_Spine02'),
          neck: findBone('mixamorigNeck', 'mixamorig:Neck', 'Neck', 'CC_Base_NeckTwist01'),
          head: findBone('mixamorigHead', 'mixamorig:Head', 'Head', 'CC_Base_Head'),
          lClavicle: findBone('mixamorigLeftShoulder', 'mixamorig:LeftShoulder', 'LeftShoulder', 'CC_Base_L_Clavicle'),
          lShoulder: findBone('mixamorigLeftArm', 'mixamorig:LeftArm', 'LeftArm', 'CC_Base_L_Upperarm'),
          lElbow: findBone('mixamorigLeftForeArm', 'mixamorig:LeftForeArm', 'LeftForeArm', 'CC_Base_L_Forearm'),
          lHand: findBone('mixamorigLeftHand', 'mixamorig:LeftHand', 'LeftHand', 'CC_Base_L_Hand'),
          rClavicle: findBone('mixamorigRightShoulder', 'mixamorig:RightShoulder', 'RightShoulder', 'CC_Base_R_Clavicle'),
          rShoulder: findBone('mixamorigRightArm', 'mixamorig:RightArm', 'RightArm', 'CC_Base_R_Upperarm'),
          rElbow: findBone('mixamorigRightForeArm', 'mixamorig:RightForeArm', 'RightForeArm', 'CC_Base_R_Forearm'),
          rHand: findBone('mixamorigRightHand', 'mixamorig:RightHand', 'RightHand', 'CC_Base_R_Hand'),
          lHip: findBone('mixamorigLeftUpLeg', 'mixamorig:LeftUpLeg', 'LeftUpLeg', 'CC_Base_L_Thigh'),
          lKnee: findBone('mixamorigLeftLeg', 'mixamorig:LeftLeg', 'LeftLeg', 'CC_Base_L_Calf'),
          lFoot: findBone('mixamorigLeftFoot', 'mixamorig:LeftFoot', 'LeftFoot', 'CC_Base_L_Foot'),
          lToe: findBone('mixamorigLeftToeBase', 'mixamorig:LeftToeBase', 'LeftToeBase', 'CC_Base_L_ToeBase'),
          rHip: findBone('mixamorigRightUpLeg', 'mixamorig:RightUpLeg', 'RightUpLeg', 'CC_Base_R_Thigh'),
          rKnee: findBone('mixamorigRightLeg', 'mixamorig:RightLeg', 'RightLeg', 'CC_Base_R_Calf'),
          rFoot: findBone('mixamorigRightFoot', 'mixamorig:RightFoot', 'RightFoot', 'CC_Base_R_Foot'),
          rToe: findBone('mixamorigRightToeBase', 'mixamorig:RightToeBase', 'RightToeBase', 'CC_Base_R_ToeBase'),
        }
      : {
          root: findBone('Root'),
          pelvis: findBone('Pelvis', 'Root'),
          spine1: findBone('Spine1'),
          spine2: findBone('Spine2'),
          spine3: findBone('Spine3'),
          neck: findBone('Neck'),
          head: findBone('Head'),
          lClavicle: findBone('L_Clavicle'),
          lShoulder: findBone('L_Shoulder'),
          lElbow: findBone('L_Elbow'),
          lHand: findBone('L_Hand'),
          lIndex: findBone('L_Index1'),
          lPinky: findBone('L_Pinky1'),
          rClavicle: findBone('R_Clavicle'),
          rShoulder: findBone('R_Shoulder'),
          rElbow: findBone('R_Elbow'),
          rHand: findBone('R_Hand'),
          rIndex: findBone('R_Index1'),
          rPinky: findBone('R_Pinky1'),
          lHip: findBone('L_Hip'),
          lKnee: findBone('L_KneeUpper', 'L_KneeLower'),
          lFoot: findBone('L_Foot'),
          lToe: findBone('L_Toe'),
          rHip: findBone('R_Hip'),
          rKnee: findBone('R_KneeUpper', 'R_KneeLower'),
          rFoot: findBone('R_Foot'),
          rToe: findBone('R_Toe'),
        };

    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.updateMatrixWorld(true);

    const restFrames = captureRestBoneAxes(root, bones);
    const armMetrics = captureArmMetrics(root, bones);

    // Attach pool cue anchor on champion for walking, 3rd person & opponent viewing
    const cueAnchor = new THREE.Group();
    const cueClone = cueTemplate.clone();
    cueAnchor.add(cueClone);
    // Telescopic butt for shots beyond the standard 1.47 m shaft.
    const extension = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 1, 16),
      new THREE.MeshStandardMaterial({ color: 0x292831, roughness: 0.44 })
    );
    extension.rotation.x = Math.PI / 2;
    extension.visible = false;
    cueAnchor.add(extension);
    root.add(cueAnchor);

    const nativeMixamoAnim = isNativeMixamo
      ? createNativeMixamoAnimator(
          resolvedId,
          modelHolder,
          mixamoData,
          (template.userData?.tposeClip as THREE.AnimationClip | null) ?? null
        )
      : null;

    return {
      root,
      modelHolder,
      info: CHAMPIONS[resolvedId],
      isNativeMixamo,
      bones,
      armMetrics,
      restFrames,
      cueAnchor,
      extension,
      lastAim: { direction: new THREE.Vector3(0, 0, 1), grip: 0.9 },
      nativeMixamoAnim,
    };
  }
}

const _handWorld = new THREE.Vector3();
const _handRig = new THREE.Vector3();
const _cueZAxis = new THREE.Vector3(0, 0, 1);
const _carryTipDir = new THREE.Vector3();
const _carryButtDir = new THREE.Vector3();

export function poseChampionAvatar(
  rig: ChampionRig,
  opts: {
    mode: 'idle' | 'walk' | 'aim' | 'sit';
    walkSpeed: number;
    time: number;
    dt?: number;
    aimYawOffset?: number;
    pullback?: number;
    strikeThrust?: number;
    elevationDeg?: number;
    showCue?: boolean;
    emote?: ActiveEmotePose | null;
    worldCue?: WorldCueLine | null;
  }
) {
  const {
    mode,
    walkSpeed,
    time,
    dt = 0.016,
    pullback = 0,
    strikeThrust = 0,
    elevationDeg = 5,
    showCue = true,
    emote = null,
    worldCue = null,
  } = opts;

  const aimCue = rig.nativeMixamoAnim
    ? updateNativeMixamoRig({
        root: rig.root,
        modelHolder: rig.modelHolder,
        anim: rig.nativeMixamoAnim,
        bones: rig.bones,
        armMetrics: rig.armMetrics,
        restFrames: rig.restFrames,
        mode,
        walkSpeed,
        pullback,
        strikeThrust,
        elevationDeg,
        dt,
        emote,
        worldCue,
      })
    : updateSafeLegacyRig({
        root: rig.root,
        modelHolder: rig.modelHolder,
        restFrames: rig.restFrames,
        mode,
        walkSpeed,
        time,
        pullback,
        strikeThrust,
        elevationDeg,
        emote,
      });

  const activeEmoteHidesCue = Boolean(emote && mode !== 'aim');
  rig.cueAnchor.visible = showCue && !activeEmoteHidesCue && mode !== 'sit';
  if (!rig.cueAnchor.visible) return;

  const action = rig.nativeMixamoAnim?.actions.aim;
  const blend = action?.enabled && action.isScheduled() ? action.getEffectiveWeight() : 0;
  if (mode === 'aim' && aimCue) {
    rig.lastAim.direction.copy(aimCue.buttDirRig);
    rig.lastAim.grip = aimCue.gripAt ?? 0.9;
    if (blend >= 0.999 || !rig.nativeMixamoAnim) {
      rig.cueAnchor.position.copy(aimCue.tipPosRig);
      rig.cueAnchor.quaternion.setFromUnitVectors(_cueZAxis, aimCue.buttDirRig);
      updateExtension(rig, rig.lastAim.grip);
      return;
    }
  }

  // Pivot the cue around the moving palm when entering/leaving the stance.
  rig.root.updateMatrixWorld(true);
  const off = rig.info.cueHandOffset;
  const gripBone = rig.bones.rHand ?? rig.bones.rElbow;
  if (gripBone) {
    gripBone.getWorldPosition(_handWorld);
    if (rig.isNativeMixamo && rig.bones.rHand) {
      _handWorld.add(palmOffset(gripBone, false).applyQuaternion(gripBone.getWorldQuaternion(new THREE.Quaternion())));
    } else {
      _handWorld.y -= 0.045;
    }
    _handRig.copy(_handWorld);
    rig.root.worldToLocal(_handRig);
  } else {
    _handRig.set(off.x, off.y, -0.1);
  }

  const swing = mode === 'walk' ? Math.sin(time * 6.8) * Math.min(1, walkSpeed / 2.0) * 0.06 : 0;
  // Tip leans cleanly UP, slightly FORWARD (-Z), and slightly OUTWARD (+X) so it NEVER clips the shoulder or face!
  _carryTipDir.set(0.08, 0.97, -0.22 + swing).normalize();
  _carryButtDir.copy(_carryTipDir).negate();
  const gripFromTip = THREE.MathUtils.lerp(0.90, rig.lastAim.grip, blend);
  _carryButtDir.lerp(rig.lastAim.direction, blend).normalize();
  updateExtension(rig, gripFromTip);

  rig.cueAnchor.position.copy(_handRig).addScaledVector(_carryButtDir, -gripFromTip);
  rig.cueAnchor.quaternion.setFromUnitVectors(_cueZAxis, _carryButtDir);
}

function updateExtension(rig: ChampionRig, grip: number) {
  const extra = grip + 0.08 - 1.47;
  rig.extension.visible = extra > 0.001;
  if (rig.extension.visible) {
    rig.extension.scale.y = extra;
    rig.extension.position.z = 1.47 + extra / 2;
  }
}
