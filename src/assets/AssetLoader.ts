import { disposeStroke } from './StrokeInk';
import { buildGitroClub } from './GitroClub';
import { buildGitroTable } from './GitroTables';
import { createTableSpec } from '../physics/BilliardsPhysics';
import { orientCue, type WorldCueLine } from '../scene/CueStroke';
import { resetIdleSmoke, restoreSmokePose, updateIdleSmoke } from './IdleSmoke';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CHAMPIONS, normalizeCueId, type ChampionId, type CueId, type MapId } from '../types/game';
import {
  buildProceduralCueTemplates,
  updateCueEffects,
  buildTournamentBalls,
  buildGitroChalkCube,
} from './ProceduralCueAndBalls';
import { getMapDefinition, type MapLightingPreset } from '../scene/MapConfig';
import {
  captureArmMetrics,
  captureRestBoneAxes,
  createNativeMixamoAnimator,
  loadMixamoAssets,
  updateNativeMixamoRig,
  wardrobeTip,
  updateSafeLegacyRig,
  type ActiveEmotePose,
  type MatchCarry,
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
  cueSlot: THREE.Group;
  cueId: CueId;
  extension: THREE.Mesh;
  lastAim: { direction: THREE.Vector3; grip: number };
  nativeMixamoAnim: NativeMixamoAnimator | null;
}

export interface LoadedGameAssets {
  room: THREE.Group;
  poolTable: THREE.Group;
  caromTable: THREE.Group;
  cueTemplate: THREE.Group;
  cueTemplates: Record<CueId, THREE.Group>;
  chalkTemplate: THREE.Group;
  ballGeometry: THREE.BufferGeometry;
  ballMaterials: Map<number, THREE.MeshStandardMaterial>;
  championTemplates: Map<ChampionId, THREE.Group>;
  nativeMixamoChampions: Set<ChampionId>;
  mixamoData: MixamoAssetData;
  envTexture: THREE.Texture;
}

/**
 * Strips the Poro pet mesh/material group (`Material #37` / `Braum_Base_Poro_TX_CM`)
 * from Braum's mesh so only Braum himself remains.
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

export function makeProceduralMapEnv(
  renderer: THREE.WebGLRenderer,
  preset?: MapLightingPreset
): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(preset?.envBgColor ?? '#131624');

  const lampRgb = preset?.envLampColor ?? [4.5, 4.1, 3.2];
  // Overhead pool lamp / sky bright softbox for authentic phenolic ball specular reflections
  const lampGeo = new THREE.PlaneGeometry(1.12, .57);
  const lampMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(lampRgb[0], lampRgb[1], lampRgb[2]),
    side: THREE.DoubleSide,
  });
  // Separate lamp reflections remain legible in the clearcoat at shallow angles.
  for (const x of [-.69, .69]) {
    const lamp = new THREE.Mesh(lampGeo, lampMat);
    lamp.position.set(x, 2.4, 0);
    lamp.rotation.x = Math.PI / 2;
    envScene.add(lamp);
  }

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

  async loadMapEnvironment(mapId: MapId, low = false): Promise<THREE.Group | null> {
    if (mapId === 'intersection') {
      const { buildIntersection } = await import('./IntersectionMap');
      return buildIntersection(low);
    }
    if (mapId === 'club') return null;
    const { buildOutdoor } = await import('./OutdoorMaps');
    return buildOutdoor(getMapDefinition(mapId),low);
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

  private loadMixamoModel(url: string): Promise<THREE.Group> {
    if (url.toLowerCase().endsWith('.fbx')) {
      return new Promise((resolve, reject) => {
        // FBX parsing finishes before embedded images decode. The wardrobe
        // caches its first render, so wait for this model's textures too.
        const manager = new THREE.LoadingManager();
        const loader = new FBXLoader(manager);
        manager.itemStart('model');
        loader.load(url, obj => {
          manager.onLoad = () => resolve(obj);
          manager.itemEnd('model');
        }, undefined, reject);
      });
    }
    return new Promise((resolve, reject) => {
      const loader = this.createGltfLoader();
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

    const mixamoData = await loadMixamoAssets();

    step(55, 'Đang dựng phòng bida, bàn 6 lỗ & bàn Carom...');
    const room = buildGitroClub();
    const poolTable = buildGitroTable(createTableSpec('pool8'));
    const caromTable = buildGitroTable(createTableSpec('carom3c'));

    // 3. Procedural PBR 3D Cue Collection (5 distinct cues aligned 0 -> 1.47m)
    const cueTemplates = buildProceduralCueTemplates(envTexture);
    const cueTemplate = cueTemplates.classic;

    // 4. Custom Gitro 'G' Billiard Chalk Cube (navy wrap, gold G, blue chalk dish)
    const chalkTemplate = buildGitroChalkCube(envTexture);

    // 5. High-Contrast Phenolic Tournament Balls (0..15 + Carom 100..102)
    const { ballGeometry, ballMaterials } = buildTournamentBalls(envTexture);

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
      cueTemplates,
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
          console.warn(`[Mixamo] Lỗi nạp file Mixamo ${customMixamoUrl}, thử đường dẫn dự phòng:`, err);
        }
      }

      const raw = await this.loadMixamoModel(info.modelPath);
      if (id === 'braum') {
        stripBraumPoro(raw);
      }
      enhanceTextures(raw, 4, true);
      const wrapper = this.normalizeCharacterWrapper(raw, info.heightMeters, Math.PI, true);
      wrapper.userData.tposeClip = raw.animations?.[0] || null;
      assets.championTemplates.set(id, wrapper);
      assets.nativeMixamoChampions.add(id);
      CHAMPIONS[id].isNativeMixamo = true;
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
    const cueSlot = new THREE.Group();
    cueSlot.add(cueTemplate.clone());
    cueAnchor.add(cueSlot);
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
      cueSlot,
      cueId: 'classic',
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

// A small, temporary neck turn lets the gaze lead the slower body rotation.
// Always remove it before the next mixer pass or the IK solver reads it back.
const gaze = new WeakMap<ChampionRig, {
  head:THREE.Quaternion; neck:THREE.Quaternion;
  yaw:number; pitch:number; roll:number;
}>();

// Rest changes use the same age as the idle actions. Leave the hands free
// for the ten-second cue performance and ease back to carrying when walking.
const restStates=new WeakMap<ChampionRig, MatchCarry & {elapsed:number}>();
function restPose(rig:ChampionRig,still:boolean,dt:number,age?:number,reduced=false){
  let p=restStates.get(rig);
  const first=!p;
  if(!p){
    if(!still)return;
    p={elapsed:0,tip:wardrobeTip.clone(),grounded:0,across:0,weight:1,sword:rig.cueId==='katana'};
    restStates.set(rig,p);
  }
  p.sword=rig.cueId==='katana';
  p.elapsed=still?(age && age>0?age:p.elapsed+dt):0;
  const t=p.elapsed;
  const smooth=THREE.MathUtils.smoothstep;
  const window=(time:number,start:number,end:number,ramp:number)=>
    smooth(time,start,start+ramp)*(1-smooth(time,end-ramp,end));
  // Overlap the release and catch slightly so the cue passes through
  // upright without pausing for an extra pose between the two holds.
  const cycle = Math.floor(t / 10);
  const rest = window(t % 10, 6.44, 9.96, .96);
  // Between performances, leave every other short break at rest.
  const ground = cycle === 0 ? window(t, 2.6, 6.65, 1.13) : cycle % 4 === 1 ? rest : 0;
  const across = cycle === 0 ? window(t, 6.42, 9.98, 1.24) : cycle % 4 === 3 ? rest : 0;
  const step=Math.min(1,Math.max(0,dt)*4);
  // Lift off the floor before letting the walk cycle swing the arm.
  const releasing=!still&&(p.grounded>0||p.across>0);
  if(!releasing)p.weight=THREE.MathUtils.clamp(p.weight+(still?step:-step),0,1);
  const approach=(value:number,target:number)=>{
    if(first)return target;
    const limit=dt*(still?2.1:1.65);
    return value+THREE.MathUtils.clamp(target-value,-limit,limit);
  };
  p.grounded=approach(p.grounded,still&&!reduced?ground:0);
  p.across=approach(p.across,still&&!reduced?across:0);
  p.tip.copy(wardrobeTip);
  if(p.sword && p.grounded>0){
    // Rest the point rather than sliding the hand past the guard.
    const angle=Math.atan(.19)+2.76*p.grounded;
    p.tip.set(Math.sin(angle),Math.cos(angle),-.14-.18*Math.sin(p.grounded*Math.PI)).normalize();
  }else if(p.grounded)p.tip.lerp(new THREE.Vector3(-.035,1,-.04),p.grounded).normalize();
  if(p.across)p.tip.lerp(new THREE.Vector3(-.856,.51,-.072),p.across).normalize();
  return p.weight>0?p:undefined;
}

export function poseChampionAvatar(
  rig: ChampionRig,
  opts: {
    mode: 'idle' | 'walk' | 'aim' | 'sit';
    walkSpeed: number;
    time: number;
    dt?: number;
    onIdleSound?: (kind:'recon'|'angler')=>void;
    idleClock?: number;
    syncedIdleAge?: number;
    lookYaw?: number;
    lookPitch?: number;
    aimYawOffset?: number;
    pullback?: number;
    strikeThrust?: number;
    elevationDeg?: number;
    showCue?: boolean;
    wardrobe?: boolean;
    matchCarry?: boolean;
    reducedMotion?: boolean;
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

  // Keep the reel and thick bamboo butt clear of the jacket and legs.
  const raisedGrip = opts.wardrobe || (showCue && (rig.cueId === 'pointer' || rig.cueId === 'phonglon' || rig.cueId === 'angler' || rig.cueId === 'recon' ||
    ((rig.info.id === 'gentleman'||rig.info.id==='banhkha') && rig.cueId === 'dongson')) && (mode === 'idle' || mode === 'walk'));
  restoreSmokePose(rig);
  const {head,neck} = rig.bones;
  const prior = gaze.get(rig);
  if (prior) {
    head?.quaternion.copy(prior.head);
    neck?.quaternion.copy(prior.neck);
  }
  const isCueFlex = emote?.id === 'cue_flex';
  const bodyEmote = isCueFlex ? null : emote;
  const canRest=opts.matchCarry && rig.nativeMixamoAnim && showCue && !emote && !worldCue && (mode==='idle'||mode==='walk');
  if(!canRest)restStates.delete(rig);
  const carry=canRest?restPose(rig,mode==='idle'&&walkSpeed<.08,dt,opts.syncedIdleAge,opts.reducedMotion):undefined;
  const aimCue = rig.nativeMixamoAnim
    ? updateNativeMixamoRig({
        root: rig.root,
        modelHolder: rig.modelHolder,
        anim: rig.nativeMixamoAnim,
        bones: rig.bones,
        armMetrics: rig.armMetrics,
        wardrobe: raisedGrip,
        matchCarry: carry,
        restFrames: rig.restFrames,
        mode,
        walkSpeed,
        pullback,
        strikeThrust,
        elevationDeg,
        dt,
        emote: bodyEmote,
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
        emote: bodyEmote,
      });

  if (head && Number.isFinite(opts.lookYaw) && opts.lookYaw !== undefined && !emote && mode !== 'aim') {
    const turn = prior ?? {head:new THREE.Quaternion(),neck:new THREE.Quaternion(),yaw:0,pitch:0,roll:0};
    turn.head.copy(head.quaternion);
    if (neck) turn.neck.copy(neck.quaternion);
    const delta = opts.lookYaw-rig.root.rotation.y;
    const target = THREE.MathUtils.clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-.95,.95);
    const pitch = Number.isFinite(opts.lookPitch) ? THREE.MathUtils.clamp(opts.lookPitch!,-.75,.45) : 0;
    turn.yaw = THREE.MathUtils.damp(turn.yaw,target,19,dt);
    turn.pitch = THREE.MathUtils.damp(turn.pitch,pitch*.84,16,dt);
    turn.roll = THREE.MathUtils.damp(turn.roll,-turn.yaw*.065,10,dt);
    // Mixamo heads look along local +Z. Positive camera pitch looks up.
    const applyLook = (bone:THREE.Object3D, part:number) => {
      bone.rotateY(turn.yaw*part);
      bone.rotateX(-turn.pitch*part);
      bone.rotateZ(turn.roll*part);
    };
    if (neck) applyLook(neck,.34);
    applyLook(head,neck ? .66 : 1);
    gaze.set(rig,turn);
  } else if (prior) gaze.delete(rig);
  const needsCue = rig.cueId === 'pointer' || rig.cueId === 'katana' || rig.cueId === 'phonglon' || rig.cueId === 'dongson' || rig.cueId === 'angler' || rig.cueId === 'recon';
  const idle = mode === 'idle' && walkSpeed < .08 && !bodyEmote && !worldCue;
  const forceCueActionTime = isCueFlex && mode !== 'aim' && mode !== 'sit' ? emote!.time : undefined;
  const actionControlsCue = updateIdleSmoke(
    rig,
    forceCueActionTime !== undefined || (idle && (showCue || !needsCue)) ? (opts.idleClock ?? performance.now() / 1000) : undefined,
    mode === 'walk' && !bodyEmote && forceCueActionTime === undefined ? dt : undefined,
    opts.syncedIdleAge,
    raisedGrip || !!carry,
    opts.onIdleSound,
    forceCueActionTime
  );
  const activeEmoteHidesCue = Boolean(bodyEmote && mode !== 'aim');
  rig.cueAnchor.visible = (showCue || isCueFlex) && !activeEmoteHidesCue && mode !== 'sit';
  if (!rig.cueAnchor.visible || actionControlsCue) return;
  updateCueEffects(rig.cueSlot.children[0], rig.cueId, performance.now(), opts.reducedMotion, mode==='aim'?pullback:0, mode==='aim'?strikeThrust:0);

  const action = rig.nativeMixamoAnim?.actions.aim;
  const blend = action?.enabled && action.isScheduled() ? action.getEffectiveWeight() : 0;
  if (mode === 'aim' && aimCue) {
    rig.lastAim.direction.copy(aimCue.buttDirRig);
    rig.lastAim.grip = aimCue.gripAt ?? 0.9;
    if (blend >= 0.999 || !rig.nativeMixamoAnim) {
      rig.cueAnchor.position.copy(aimCue.tipPosRig);
      if (rig.cueId === 'angler' || rig.cueId === 'phonglon') orientCue(rig.cueAnchor.quaternion, aimCue.buttDirRig, rig.cueId);
      else rig.cueAnchor.quaternion.setFromUnitVectors(_cueZAxis, aimCue.buttDirRig);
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
  if (raisedGrip) _carryTipDir.copy(wardrobeTip);
  if(carry)_carryTipDir.lerp(carry.tip,carry.weight).normalize();
  _carryButtDir.copy(_carryTipDir).negate();
  // Seat the palm on the wrapped handle, clear of the guard, emitter and optic.
  const carryGrip = rig.cueId === 'pointer' ? 1.313 : rig.cueId === 'phonglon' ? 1.025 : rig.cueId === 'katana' ? 1.202 : rig.cueId === 'flux' ? 1.218 : (rig.cueId === 'recon' || rig.cueId === 'angler') ? .975 : .90;
  // Slide the hand along the shaft instead of rescaling the cue to reach the floor.
  const floorGrip=1.47-(_handRig.y-.012)/Math.max(.01,_carryTipDir.y);
  const hold=carry?.sword?carryGrip+.14*carry.across*carry.weight:
    THREE.MathUtils.lerp(carryGrip,floorGrip,(carry?.grounded??0)*(carry?.weight??0));
  const gripFromTip = THREE.MathUtils.lerp(hold, rig.lastAim.grip, blend);
  _carryButtDir.lerp(rig.lastAim.direction, blend).normalize();
  updateExtension(rig, gripFromTip);

  rig.cueAnchor.position.copy(_handRig).addScaledVector(_carryButtDir, -gripFromTip);
  rig.cueAnchor.quaternion.setFromUnitVectors(_cueZAxis, _carryButtDir);
  if(carry && blend===0){
    // Transport the roll from the upright grip. A fresh +Z to -Y rotation
    // at every tilt would turn sword blades edge-on between poses.
    const down=wardrobeTip.clone().negate();
    rig.cueAnchor.quaternion.setFromUnitVectors(_cueZAxis,down)
      .premultiply(new THREE.Quaternion().setFromUnitVectors(down,_carryButtDir));
  }
  if ((rig.cueId === 'angler' || rig.cueId === 'phonglon') && blend > 0) {
    const aimRotation = new THREE.Quaternion();
    orientCue(aimRotation, _carryButtDir, rig.cueId);
    rig.cueAnchor.quaternion.slerp(aimRotation, blend);
  }
  if (rig.cueId === 'katana' || rig.cueId === 'recon') {
    rig.cueAnchor.rotateZ((1 - blend) * 1.25);
  }
}

export function setChampionRigCue(
  rig: ChampionRig,
  cueIdRaw: CueId | undefined,
  cueTemplates: Record<CueId, THREE.Group>
) {
  const targetId = normalizeCueId(cueIdRaw);
  if (rig.cueId === targetId && rig.cueSlot.children.length > 0) return;
  const tpl = cueTemplates[targetId] ?? cueTemplates.classic;
  resetIdleSmoke(rig);
  disposeStroke(rig.cueSlot.children[0]);
  rig.cueSlot.clear();
  rig.cueSlot.add(tpl.clone());
  rig.cueId = targetId;
}

function updateExtension(rig: ChampionRig, grip: number) {
  const extra = grip + 0.08 - 1.47;
  rig.extension.visible = extra > 0.001;
  if (rig.extension.visible) {
    rig.extension.scale.y = extra;
    rig.extension.position.z = 1.47 + extra / 2;
  }
}
