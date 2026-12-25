import { TableBloom } from './TableBloom';
import { getDeviceTier } from '../perf/DeviceTier';
import { disposeStroke } from '../assets/StrokeInk';
import { applyTableCloth } from '../assets/GitroTables';
import { railTopY } from '../physics/TableDimensions';
import { orientCue, cueLine, poseTable, type WorldCueLine } from './CueStroke';
import * as THREE from 'three';
import {
  AssetLoader,
  disposeObject3D,
  makeProceduralMapEnv,
  poseChampionAvatar,
  setChampionRigCue,
  type ChampionRig,
  type LoadedGameAssets,
} from '../assets/AssetLoader';
import { updateCueEffects } from '../assets/ProceduralCueAndBalls';
import type { ActiveEmotePose } from '../assets/MixamoRetargeter';
import { resetIdleSmoke } from '../assets/IdleSmoke';
import { computeAimPreview } from '../physics/BilliardsPhysics';
import {
  PLAYER_AIM_CLEARANCE,
  clampAvatarPosition,
  computeStandingPosBehindCueBall,
  setActiveMapCollision,
} from '../physics/TableCollision';
import { getMapDefinition, type MapDefinition } from './MapConfig';
import {
  AutoGraphics,
  graphicsPixelRatio,
  loadGraphicsSettings,
  onGraphicsSettingsChange,
  type GraphicsSettings,
} from '../perf/GraphicsSettings';
import {
  DEFAULT_CLOTH_ID,
  normalizeClothId,
  normalizeCueId,
  normalizeMapId,
  type AssistLevel,
  type BallState,
  type CameraMode,
  type ChalkSpot,
  type ChampionId,
  type ClothId,
  type CueId,
  type GameMode,
  type MapId,
  type RemoteAvatarState,
  type ShotParams,
  type SpectatorProfile,
  type TableSpec,
} from '../types/game';
import { getRankTier } from '../types/rank';

interface ChalkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class BilliardsScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private assets!: LoadedGameAssets;
  private loader = new AssetLoader();

  private ballMeshes = new Map<number, THREE.Mesh>();
  private ballsGroup = new THREE.Group();
  private tableGroup = new THREE.Group();
  private chalkPropsGroup = new THREE.Group();
  private nameplatesGroup = new THREE.Group();
  private rigNameplates = new Map<
    ChampionRig,
    { sprite: THREE.Sprite; key: string; aspect: number }
  >();
  private tmpHeadWorldPos = new THREE.Vector3();

  // First-person / Aiming Cue Stick Rig
  private aimLine: WorldCueLine | null = null;
  private aimCueGroup = new THREE.Group();
  private aimCueMesh: THREE.Group | null = null;
  private currentAimCueId: CueId = 'classic';
  private aimTipGlow!: THREE.Mesh;

  // Aiming visual guides
  private guideGroup = new THREE.Group();
  private cueLine!: THREE.Line;
  private targetLine!: THREE.Line;
  private deflectLine!: THREE.Line;
  private ghostSphere!: THREE.Mesh;
  private placementRing!: THREE.Mesh;
  private headStringLine!: THREE.Line;

  // Player & Opponent LoL Champion Avatars
  private p1Rig: ChampionRig | null = null;
  private p2Rig: ChampionRig | null = null;
  private p1Id: ChampionId = 'redflame';
  private p2Id: ChampionId = 'streetman';

  // Table lamp prop & dynamic map environments
  private overheadLampGroup = new THREE.Group();
  private hemiLight!: THREE.HemisphereLight;
  private spotLights: THREE.SpotLight[] = [];
  private fill1Light!: THREE.PointLight;
  private fill2Light!: THREE.PointLight;
  private activeMapId: MapId = 'club';
  private activeClothId: ClothId = DEFAULT_CLOTH_ID;
  private activeMapDef: MapDefinition = getMapDefinition('club');
  private activeMapGroup: THREE.Group | null = null;
  private mapGroupCache = new Map<MapId, THREE.Group>();
  private mapEnvCache = new Map<MapId, THREE.WebGLRenderTarget>();
  private mapRevision = 0;
  private cachedMapsLowQuality: boolean | null = null;
  private sofaGroup = new THREE.Group();
  private sofaLoaded = false;
  private mapLoadNonce = 0;
  private particles: ChalkParticle[] = [];
  private particleGeo = new THREE.SphereGeometry(0.0045, 6, 6);
  private chalkSlots: Array<{
    mesh: THREE.Group;
    spot: ChalkSpot;
    pendingSpot: ChalkSpot | null;
    spinElapsed: number;
    spinDuration: number;
  }> = [];
  private chalkRailY = railTopY(false);

  // Camera smoothing state
  private camTargetPos = new THREE.Vector3(0, 1.65, 2.4);
  private camTargetLook = new THREE.Vector3(0, 0.85, 0);
  private camInitialized = false;

  // Preallocated raycasting & interpolation helpers (0 heap allocations)
  private raycaster = new THREE.Raycaster();
  private rayNdc = new THREE.Vector2();
  private bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
  private rayHit = new THREE.Vector3();
  private interpQuatA = new THREE.Quaternion();
  private interpQuatB = new THREE.Quaternion();

  // Viewport tracking for reliable Mobile portrait <-> landscape resizing
  private lastViewportW = 0;
  private lastViewportH = 0;
  private resizeObserver: ResizeObserver | null = null;
  private bloom: TableBloom | null = null;
  private readonly autoGraphics = new AutoGraphics();
  private readonly cueShadow = new THREE.Mesh(
    new THREE.CylinderGeometry(.016, .006, 1.47, 10).rotateX(Math.PI / 2).translate(0, 0, .735),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  );
  private readonly contacts = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `varying vec2 p;
        void main(){p = uv*2.-1.; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;
        void main(){float f=max(0.,1.-dot(p,p)); gl_FragColor=vec4(0.,0.,0.,.54*f*f);}`,
    }), 16,
  );
  private readonly contactMatrix = new THREE.Matrix4();
  private baseDpr = 1;
  private gfx: GraphicsSettings = loadGraphicsSettings();
  private unsubscribeGfx?: () => void;
  private qualityScale = 1.0;
  private frameDtAccum = 0;
  private frameSampleCount = 0;
  private qualityCooldownSec = 0;
  private rollingFps = 60;
  private lastCueShadowPos = new THREE.Vector3(999, 999, 999);
  private lastCueShadowDir = new THREE.Vector3(0, 0, 1);
  private cueShadowTmpPos = new THREE.Vector3();
  private cueShadowTmpDir = new THREE.Vector3();
  private cueShadowTmpQuat = new THREE.Quaternion();
  private gpuSuspended = false;

  constructor(canvas: HTMLCanvasElement) {
    this.gfx = loadGraphicsSettings();
    const rawDpr = window.devicePixelRatio || 1;
    this.baseDpr = graphicsPixelRatio(this.gfx, rawDpr);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.gfx.antialias,
      powerPreference: this.gfx.preset === 'low' ? 'default' : 'high-performance',
    });
    this.renderer.setPixelRatio(this.effectivePixelRatio());
    this.renderer.shadowMap.enabled = this.gfx.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.unsubscribeGfx = onGraphicsSettingsChange((next) => this.applyGraphicsSettings(next));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c0f1a');
    this.scene.fog = new THREE.FogExp2('#0c0f1a', 0.032);

    this.camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.04, 45);
    this.resize();

    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas.parentElement);
    }
    window.visualViewport?.addEventListener('resize', this.onViewportChange);
    window.addEventListener('orientationchange', this.onOrientationChange);

    this.setupLights();
    this.setupAimGuides();

    this.scene.add(this.sofaGroup);
    this.scene.add(this.tableGroup);
    this.scene.add(this.ballsGroup);
    this.contacts.count = 0;
    this.contacts.frustumCulled = false;
    this.ballsGroup.add(this.contacts);
    this.cueShadow.matrixAutoUpdate = false;
    this.cueShadow.castShadow = true;
    this.cueShadow.visible = false;
    this.scene.add(this.cueShadow);
    this.scene.add(this.chalkPropsGroup);
    this.scene.add(this.aimCueGroup);
    this.scene.add(this.guideGroup);
    this.scene.add(this.nameplatesGroup);
  }

  private setupLights() {
    this.hemiLight = new THREE.HemisphereLight('#dce7ff', '#3a2419', 1.15);
    this.scene.add(this.hemiLight);

    // Ultra uses both lights for shadows. Other tiers use at most one.
    this.spotLights = [];
    for (const lx of [-0.68, 0.68]) {
      const spot = new THREE.SpotLight('#fff3d6', 14.5, 9, Math.PI / 3.1, 0.48, 1.4);
      spot.position.set(lx, 2.38, 0);
      spot.target.position.set(lx * 0.65, 0.8, 0);
      if (lx < 0) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.bias = -0.0005;
      }
      this.spotLights.push(spot);
      this.scene.add(spot);
      this.scene.add(spot.target);
    }

    // Room ambient fill so LoL champions walking around the room are clearly lit
    this.fill1Light = new THREE.PointLight('#ffdca8', 6.5, 16, 1.3);
    this.fill1Light.position.set(0, 2.55, 2.4);
    this.scene.add(this.fill1Light);

    this.fill2Light = new THREE.PointLight('#a5c4ff', 5.2, 16, 1.3);
    this.fill2Light.position.set(0, 2.55, -2.4);
    this.scene.add(this.fill2Light);

    // Classic brass & emerald billiard shade lamps suspended above the table
    const shadeMat = new THREE.MeshStandardMaterial({
      color: '#14532d',
      roughness: 0.25,
      metalness: 0.35,
      side: THREE.DoubleSide,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#d4af37',
      roughness: 0.22,
      metalness: 0.88,
    });
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.4, 4.2) });

    const rodBar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.6, 12), brassMat);
    rodBar.rotation.z = Math.PI / 2;
    rodBar.position.set(0, 2.42, 0);
    this.overheadLampGroup.add(rodBar);

    for (const x of [-0.68, 0.68]) {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.7, 8), brassMat);
      stem.position.set(x, 2.77, 0);
      this.overheadLampGroup.add(stem);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.16, 20, 1, true), shadeMat);
      cone.position.set(x, 2.34, 0);
      this.overheadLampGroup.add(cone);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), bulbMat);
      bulb.position.set(x, 2.29, 0);
      this.overheadLampGroup.add(bulb);
    }
    this.scene.add(this.overheadLampGroup);
  }

  private makePreallocatedLine(mat: THREE.LineBasicMaterial): THREE.Line {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
    geo.setDrawRange(0, 0);
    return new THREE.Line(geo, mat);
  }

  private setPreallocatedLinePoints(line: THREE.Line, pts: { x: number; y: number; z: number }[]) {
    const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const count = Math.min(32, pts.length);
    for (let i = 0; i < count; i++) {
      attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    }
    attr.needsUpdate = true;
    line.geometry.setDrawRange(0, count);
    line.geometry.computeBoundingSphere();
  }

  private setupAimGuides() {
    const cueMat = new THREE.LineBasicMaterial({ color: '#f8fafc', transparent: true, opacity: 0.85 });
    const targetMat = new THREE.LineBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.9 });
    const deflectMat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.75 });

    this.cueLine = this.makePreallocatedLine(cueMat);
    this.targetLine = this.makePreallocatedLine(targetMat);
    this.deflectLine = this.makePreallocatedLine(deflectMat);

    this.ghostSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.0285, 20, 16),
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.32,
        wireframe: true,
      })
    );
    this.ghostSphere.visible = false;

    this.placementRing = new THREE.Mesh(
      new THREE.RingGeometry(0.036, 0.058, 36),
      new THREE.MeshBasicMaterial({
        color: '#34d399',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      })
    );
    this.placementRing.rotation.x = -Math.PI / 2;
    this.placementRing.visible = false;

    this.headStringLine = this.makePreallocatedLine(
      new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.52,
      })
    );

    this.guideGroup.add(
      this.cueLine,
      this.targetLine,
      this.deflectLine,
      this.ghostSphere,
      this.placementRing,
      this.headStringLine
    );
  }

  async init(
    onProgress?: (pct: number, label: string) => void,
    initialChampion: ChampionId = 'redflame'
  ): Promise<LoadedGameAssets> {
    this.assets = await this.loader.loadAll(this.renderer, onProgress, initialChampion);
    this.scene.environment = this.assets.envTexture;
    this.scene.add(this.assets.room);

    // Setup aim cue
    this.aimCueMesh = this.assets.cueTemplate.clone();
    this.aimCueGroup.add(this.aimCueMesh);

    this.aimTipGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.0055, 10, 10),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.85 })
    );
    this.aimCueGroup.add(this.aimTipGlow);

    this.setTableMode('pool8');
    const partnerChamp: ChampionId = initialChampion === 'redflame' ? 'streetman' : 'redflame';
    this.setChampions(initialChampion, partnerChamp);
    this.applyMapMetadata('club');
    void this.ensureSofaMounted();
    this.loader.preloadOtherChampions(this.assets, initialChampion);
    return this.assets;
  }

  getActiveMapId(): MapId {
    return this.activeMapId;
  }

  getMapRevision(): number {
    return this.mapRevision;
  }

  getActiveClothId(): ClothId {
    return this.activeClothId;
  }

  setTableCloth(rawClothId?: ClothId | string | null) {
    const nextId = normalizeClothId(rawClothId);
    this.activeClothId = nextId;
    if (!this.assets) return;
    applyTableCloth(this.assets.poolTable, nextId);
    applyTableCloth(this.assets.caromTable, nextId);
    this.renderer.shadowMap.needsUpdate = true;
  }

  private async ensureSofaMounted() {
    if (this.sofaLoaded) {
      this.positionSofaForActiveMap();
      return;
    }
    try {
      const sofa = await this.loader.loadSofaTemplate();
      if (!this.sofaLoaded) {
        this.sofaLoaded = true;
        this.sofaGroup.add(sofa.clone());
      }
      this.positionSofaForActiveMap();
    } catch {
      // Sofa is optional; map remains fully playable without it
    }
  }

  private positionSofaForActiveMap() {
    const { sofa } = this.activeMapDef;
    this.sofaGroup.position.set(sofa.x, 0, sofa.z);
    this.sofaGroup.rotation.y = sofa.yaw;
    this.sofaGroup.visible = !this.activeMapDef.isOutdoor;
  }

  private applyMapMetadata(mapId: MapId) {
    const def = getMapDefinition(mapId);
    this.activeMapId = def.id;
    this.activeMapDef = def;

    setActiveMapCollision(def.roomHalfX, def.roomHalfZ, [
      def.sofa.obstacle,
      ...(def.extraObstacles ?? []),
    ]);
    this.positionSofaForActiveMap();

    const L = def.lighting;
    this.scene.background = new THREE.Color(L.bgColor);
    this.scene.fog = new THREE.FogExp2(L.fogColor, L.fogDensity);
    this.renderer.toneMappingExposure = L.exposure;

    this.hemiLight.color.set(L.hemiSky);
    this.hemiLight.groundColor.set(L.hemiGround);
    this.hemiLight.intensity = L.hemiIntensity;
    for (const sp of this.spotLights) {
      sp.color.set(L.spotColor);
      sp.intensity = L.spotIntensity;
    }
    this.fill1Light.color.set(L.fill1Color);
    this.fill1Light.intensity = L.fill1Intensity;
    this.fill2Light.color.set(L.fill2Color);
    this.fill2Light.intensity = L.fill2Intensity;

    if (this.camera.far !== def.cameraFar) {
      this.camera.far = def.cameraFar;
      this.camera.updateProjectionMatrix();
    }

    this.overheadLampGroup.visible = def.showOverheadLamp;

    // Reuse cached lightweight PMREM reflection map for phenolic balls per map
    if (def.id === 'club' && this.assets?.envTexture) {
      this.scene.environment = this.assets.envTexture;
    } else {
      let rt = this.mapEnvCache.get(def.id);
      if (!rt) {
        rt = makeProceduralMapEnv(this.renderer, L);
        this.mapEnvCache.set(def.id, rt);
      }
      this.scene.environment = rt.texture;
    }
    this.configureTableLighting();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /**
   * Switches the active 3D map cleanly: lazy-loads outdoor assets on demand,
   * caches built groups/PMREM targets for instant lag-free repeat switching,
   * and swaps scene visibility & lighting atomically.
   */
  async setMap(rawMapId?: MapId | null): Promise<void> {
    const nextId = normalizeMapId(rawMapId);
    if (!this.assets) {
      this.activeMapId = nextId;
      return;
    }
    if (
      nextId === this.activeMapId &&
      (nextId === 'club'
        ? this.assets.room.visible
        : this.activeMapGroup?.name === 'map_env_' + nextId && this.activeMapGroup.visible)
    ) {
      return;
    }
    const nonce = ++this.mapLoadNonce;

    if (nextId === 'club') {
      if (this.activeMapGroup) {
        this.activeMapGroup.visible = false;
        this.activeMapGroup = null;
      }
      this.assets.room.visible = true;
      this.applyMapMetadata('club');
      void this.ensureSofaMounted();
      this.mapRevision++;
      this.renderer.shadowMap.needsUpdate = true;
      return;
    }

    const low = this.gfx.preset === 'low';
    if (this.cachedMapsLowQuality !== null && this.cachedMapsLowQuality !== low) {
      for (const grp of this.mapGroupCache.values()) {
        this.scene.remove(grp);
        disposeObject3D(grp);
      }
      this.mapGroupCache.clear();
      this.activeMapGroup = null;
    }
    this.cachedMapsLowQuality = low;

    try {
      let targetGroup = this.mapGroupCache.get(nextId) ?? null;
      if (!targetGroup) {
        const sunShadowSize = this.gfx.preset === 'ultra' ? 2048 : (this.gfx.bloom || this.gfx.preset === 'high') ? 1536 : 1024;
        const loadedGroup = await this.loader.loadMapEnvironment(nextId, low, sunShadowSize);
        if (loadedGroup) {
          loadedGroup.visible = false;
          this.scene.add(loadedGroup);
          this.mapGroupCache.set(nextId, loadedGroup);
        }
        if (nonce !== this.mapLoadNonce) {
          return;
        }
        targetGroup = loadedGroup;
      }

      if (this.activeMapGroup && this.activeMapGroup !== targetGroup) {
        this.activeMapGroup.visible = false;
      }
      if (targetGroup) {
        this.assets.room.visible = false;
        targetGroup.visible = true;
        this.activeMapGroup = targetGroup;
        const sun = targetGroup.userData.sunLight;
        if (sun instanceof THREE.DirectionalLight) {
          const sunSize = this.gfx.preset === 'ultra' ? 2048 : (this.gfx.bloom || this.gfx.preset === 'high') ? 1536 : 1024;
          sun.castShadow = this.gfx.shadows && !low;
          if (sun.shadow.map && (!sun.castShadow || sun.shadow.mapSize.x !== sunSize)) {
            sun.shadow.map.dispose();
            sun.shadow.map = null;
          }
          sun.shadow.mapSize.set(sunSize, sunSize);
          sun.shadow.needsUpdate = true;
        }
      } else {
        this.assets.room.visible = true;
        this.activeMapGroup = null;
      }
      // Cap outdoor map VRAM on mobile / low-end devices: keep only active map cached.
      const tier = getDeviceTier();
      if (tier.lowEnd || tier.mobile) {
        for (const [cid, grp] of Array.from(this.mapGroupCache.entries())) {
          if (cid !== nextId) {
            this.scene.remove(grp);
            disposeObject3D(grp);
            this.mapGroupCache.delete(cid);
          }
        }
      }
      this.applyMapMetadata(nextId);
      void this.ensureSofaMounted();
      this.mapRevision++;
      this.renderer.shadowMap.needsUpdate = true;
    } catch (error) {
      if (nonce === this.mapLoadNonce) {
        console.warn('Map load failed', nextId, error);
        await this.setMap('club');
      }
    }
  }

  private matchRigs: ChampionRig[] = [];
  private localSpectatorRig: ChampionRig | null = null;
  private localSpectatorShowCue = true;
  private remoteSpectatorRigs = new Map<string, { showCue: boolean; champion: ChampionId; name: string; isAdmin?: boolean; rig: ChampionRig }>();
  private spectatorSyncSeq = 0;

  private removeRigNameplate(rig: ChampionRig) {
    const entry = this.rigNameplates.get(rig);
    if (!entry) return;
    this.nameplatesGroup.remove(entry.sprite);
    const mat = entry.sprite.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.dispose();
    this.rigNameplates.delete(rig);
  }

  private buildNameplateTexture(
    displayName: string,
    isAdmin: boolean,
    rankPoints?: number,
    isCoAdmin = false,
    isVerified = false
  ): { texture: THREE.CanvasTexture; aspect: number } | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const font = '600 28px "Noto Sans Variable", "Inter", system-ui, sans-serif';
    ctx.font = font;
    const label = displayName.trim().slice(0, 24) || 'Cơ thủ';
    const textW = Math.ceil(ctx.measureText(label).width);
    const tier = typeof rankPoints === 'number' && Number.isFinite(rankPoints) ? getRankTier(rankPoints) : null;
    const gemW = tier ? 18 : 0;
    const gemGap = tier ? 10 : 0;
    const badgeRole = isAdmin ? 'admin' : isCoAdmin ? 'coadmin' : 'none';
    const crownW = badgeRole !== 'none' ? 28 : 0;
    const crownGap = badgeRole !== 'none' ? 10 : 0;
    const verifiedW = isVerified ? 22 : 0;
    const verifiedGap = isVerified ? 8 : 0;
    const padX = 24;
    const height = 66;
    const width = Math.max(96, textW + gemW + gemGap + crownW + crownGap + verifiedW + verifiedGap + padX * 2);

    canvas.width = width;
    canvas.height = height;

    // Redraw after resize
    ctx.clearRect(0, 0, width, height);
    const r = height / 2;
    const bx = 2;
    const by = 4;
    const bw = width - 4;
    const bh = height - 8;

    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, r);
    if (tier) {
      const grad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
      grad.addColorStop(0, `${tier.color}38`);
      grad.addColorStop(1, 'rgba(5, 14, 17, 0.86)');
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = isAdmin ? 'rgba(8, 19, 22, 0.58)' : 'rgba(7, 17, 20, 0.42)';
    }
    ctx.fill();
    ctx.lineWidth = tier ? 2.4 : 1.6;
    ctx.strokeStyle = tier
      ? `${tier.color}cc`
      : isAdmin
      ? 'rgba(244, 211, 149, 0.46)'
      : 'rgba(255, 255, 255, 0.14)';
    ctx.stroke();

    let cursorX = padX;
    const centerY = height * 0.5;

    if (tier) {
      const gx = cursorX + gemW * 0.5;
      const gy = centerY;
      const hr = gemW * 0.44;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(gx, gy - hr);
      ctx.lineTo(gx + hr, gy);
      ctx.lineTo(gx, gy + hr);
      ctx.lineTo(gx - hr, gy);
      ctx.closePath();
      ctx.shadowColor = tier.color;
      ctx.shadowBlur = 10;
      ctx.fillStyle = tier.color;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.stroke();
      ctx.restore();
      cursorX += gemW + gemGap;
    }

    if (isAdmin) {
      // Crisp geometric 5-point vector crown in Gitro gold (#f4d395)
      const cx = cursorX;
      const cy = centerY - 10;
      const cw = 24;
      const ch = 18;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy + ch);
      ctx.lineTo(cx, cy + 4);
      ctx.lineTo(cx + cw * 0.27, cy + ch * 0.56);
      ctx.lineTo(cx + cw * 0.5, cy);
      ctx.lineTo(cx + cw * 0.73, cy + ch * 0.56);
      ctx.lineTo(cx + cw, cy + 4);
      ctx.lineTo(cx + cw - 2, cy + ch);
      ctx.closePath();
      ctx.fillStyle = '#f4d395';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255, 248, 225, 0.92)';
      ctx.stroke();

      // Base band
      ctx.fillStyle = '#d4a85c';
      ctx.fillRect(cx + 2.5, cy + ch - 3.2, cw - 5, 2.4);
      ctx.restore();

      cursorX += crownW + crownGap;
    } else if (isCoAdmin) {
      // Crisp geometric shield badge in Co-Admin blue (#60a5fa)
      const cx = cursorX + 12;
      const cy = centerY - 10;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + 10, cy + 4);
      ctx.lineTo(cx + 9, cy + 12);
      ctx.quadraticCurveTo(cx + 5, cy + 19, cx, cy + 21);
      ctx.quadraticCurveTo(cx - 5, cy + 19, cx - 9, cy + 12);
      ctx.lineTo(cx - 10, cy + 4);
      ctx.closePath();
      ctx.fillStyle = '#60a5fa';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.92)';
      ctx.stroke();
      ctx.restore();

      cursorX += crownW + crownGap;
    }

    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = isAdmin || isCoAdmin || tier ? 'rgba(255, 249, 237, 0.96)' : 'rgba(238, 245, 243, 0.84)';
    ctx.fillText(label, cursorX, centerY + 0.5);
    cursorX += textW;

    if (isVerified) {
      const vx = cursorX + verifiedGap + verifiedW * 0.5;
      const vy = centerY;
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.beginPath();
      ctx.arc(vx, vy, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(vx - 4.2, vy + 0.2);
      ctx.lineTo(vx - 1.1, vy + 3.4);
      ctx.lineTo(vx + 4.5, vy - 3.0);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return { texture, aspect: width / height };
  }

  private syncRigNameplate(
    rig: ChampionRig | null,
    rawName: string | undefined,
    visible: boolean,
    rankPoints?: number,
    isAdminFlag?: boolean,
    isCoAdminFlag?: boolean,
    isVerifiedFlag?: boolean
  ) {
    if (!rig) return;
    const cleanName = (rawName || '').trim();
    if (!visible || !rig.root.visible || !cleanName) {
      const existing = this.rigNameplates.get(rig);
      if (existing) existing.sprite.visible = false;
      return;
    }

    const isAdmin = isAdminFlag === true;
    const isCoAdmin = !isAdmin && isCoAdminFlag === true;
    const isVerified = isVerifiedFlag === true;
    const tierId = typeof rankPoints === 'number' && Number.isFinite(rankPoints) ? getRankTier(rankPoints).id : 'none';
    const key = `${tierId}:${isAdmin ? '1' : '0'}:${isCoAdmin ? '1' : '0'}:${isVerified ? '1' : '0'}:${cleanName}`;
    let entry = this.rigNameplates.get(rig);

    if (!entry || entry.key !== key) {
      const built = this.buildNameplateTexture(cleanName, isAdmin, rankPoints, isCoAdmin, isVerified);
      if (!built) return;
      const targetOpacity = tierId !== 'none' || isAdmin || isCoAdmin ? 0.92 : 0.72;
      if (!entry) {
        const mat = new THREE.SpriteMaterial({
          map: built.texture,
          transparent: true,
          opacity: targetOpacity,
          depthTest: true,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        sprite.renderOrder = 6;
        this.nameplatesGroup.add(sprite);
        entry = { sprite, key, aspect: built.aspect };
        this.rigNameplates.set(rig, entry);
      } else {
        const mat = entry.sprite.material as THREE.SpriteMaterial;
        mat.map?.dispose();
        mat.map = built.texture;
        mat.opacity = targetOpacity;
        mat.needsUpdate = true;
        entry.key = key;
        entry.aspect = built.aspect;
      }
    }

    const worldHeight = isAdmin ? 0.145 : 0.132;
    entry.sprite.scale.set(worldHeight * entry.aspect, worldHeight, 1);

    rig.root.updateMatrixWorld(true);
    if (rig.bones.head) {
      rig.bones.head.getWorldPosition(this.tmpHeadWorldPos);
    } else {
      this.tmpHeadWorldPos.set(
        rig.root.position.x,
        rig.root.position.y + rig.info.heightMeters * 0.9,
        rig.root.position.z
      );
    }
    const extraTop = 0.28;
    entry.sprite.position.set(
      this.tmpHeadWorldPos.x,
      Math.max(0.95, this.tmpHeadWorldPos.y + extraTop),
      this.tmpHeadWorldPos.z
    );
    entry.sprite.visible = true;
  }

  setAimCue(cueId?: CueId) {
    if (!this.assets) return;
    const normalized = normalizeCueId(cueId);
    if (this.aimCueMesh && this.currentAimCueId === normalized) return;
    const prevVisible = this.aimCueMesh ? this.aimCueMesh.visible : true;
    if (this.aimCueMesh) {
      disposeStroke(this.aimCueMesh);
      this.aimCueGroup.remove(this.aimCueMesh);
    }
    const tpl = this.assets.cueTemplates?.[normalized] ?? this.assets.cueTemplate;
    this.aimCueMesh = tpl.clone(true);
    this.aimCueMesh.visible = prevVisible;
    this.currentAimCueId = normalized;
    this.aimCueGroup.add(this.aimCueMesh);
  }

  async setMatchPlayers(
    ids: ChampionId[],
    local: number,
    localSpectatorChampion?: ChampionId,
    cues?: CueId[],
    spectator?: { cue?: CueId; showCue?: boolean }
  ) {
    const toLoad =
      local < 0 && localSpectatorChampion ? [...ids, localSpectatorChampion] : ids;
    await Promise.all(
      [...new Set(toLoad)].map((id) => this.loader.ensureChampionLoaded(id, this.assets))
    );
    for (const rig of this.matchRigs) {
      resetIdleSmoke(rig, true);
      this.removeRigNameplate(rig);
      this.scene.remove(rig.root);
    }
    if (this.localSpectatorRig) {
      resetIdleSmoke(this.localSpectatorRig, true);
      this.removeRigNameplate(this.localSpectatorRig);
      this.scene.remove(this.localSpectatorRig.root);
      this.localSpectatorRig = null;
    }
    this.setChampions(ids[0], ids[1] ?? ids[0]);
    this.matchRigs = [this.p1Rig!, this.p2Rig!];
    for (const id of ids.slice(2)) {
      const a = this.assets;
      const rig = this.loader.createChampionRig(
        id,
        a.championTemplates,
        a.cueTemplate,
        a.mixamoData,
        a.nativeMixamoChampions
      );
      this.scene.add(rig.root);
      this.matchRigs.push(rig);
    }
    for (let i = 0; i < this.matchRigs.length; i++) {
      setChampionRigCue(this.matchRigs[i], cues?.[i] ?? 'classic', this.assets.cueTemplates);
    }
    this.setAimCue(local >= 0 ? (cues?.[local] ?? cues?.[0] ?? 'classic') : (cues?.[0] ?? 'classic'));
    if (local >= 0 && this.matchRigs[local]) {
      this.matchRigs[local].root.visible = false;
    } else if (local < 0 && localSpectatorChampion) {
      const a = this.assets;
      this.localSpectatorRig = this.loader.createChampionRig(
        localSpectatorChampion,
        a.championTemplates,
        a.cueTemplate,
        a.mixamoData,
        a.nativeMixamoChampions
      );
      this.localSpectatorShowCue = spectator?.showCue !== false;
      setChampionRigCue(this.localSpectatorRig, spectator?.cue, this.assets.cueTemplates);
      this.localSpectatorRig.root.visible = false;
      this.scene.add(this.localSpectatorRig.root);
    }
  }

  async syncSpectators(spectators: SpectatorProfile[], localSpectatorId = '') {
    const seq = ++this.spectatorSyncSeq;
    const remoteList = spectators.filter((s) => s.id && s.id !== localSpectatorId);
    const neededIds = new Set(remoteList.map((s) => s.id));
    for (const [id, entry] of this.remoteSpectatorRigs.entries()) {
      if (!neededIds.has(id)) {
        this.removeRigNameplate(entry.rig);
        this.scene.remove(entry.rig.root);
        this.remoteSpectatorRigs.delete(id);
      }
    }
    if (remoteList.length === 0) return;
    await Promise.all(
      [...new Set(remoteList.map((s) => s.champion))].map((ch) =>
        this.loader.ensureChampionLoaded(ch, this.assets)
      )
    );
    if (seq !== this.spectatorSyncSeq) return;
    const a = this.assets;
    for (const s of remoteList) {
      const existing = this.remoteSpectatorRigs.get(s.id);
      if (existing && existing.champion === s.champion) {
        existing.showCue = s.showCue !== false;
        setChampionRigCue(existing.rig, s.cue, a.cueTemplates);
        existing.name = s.name;
        existing.isAdmin = s.isAdmin === true;
        continue;
      }
      if (existing) {
        this.removeRigNameplate(existing.rig);
        this.scene.remove(existing.rig.root);
      }
      const rig = this.loader.createChampionRig(
        s.champion,
        a.championTemplates,
        a.cueTemplate,
        a.mixamoData,
        a.nativeMixamoChampions
      );
      setChampionRigCue(rig, s.cue, a.cueTemplates);
      rig.root.position.set(0, 0, 2.05);
      this.scene.add(rig.root);
      this.remoteSpectatorRigs.set(s.id, { showCue: s.showCue !== false, champion: s.champion, name: s.name, isAdmin: s.isAdmin === true, rig });
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  hideMatchPlayers() {
    if (this.p1Rig) this.p1Rig.root.visible = false;
    if (this.p2Rig) this.p2Rig.root.visible = false;
    for (const rig of this.matchRigs) rig.root.visible = false;
    if (this.localSpectatorRig) this.localSpectatorRig.root.visible = false;
    for (const entry of this.remoteSpectatorRigs.values()) {
      entry.rig.root.visible = false;
    }
    for (const np of this.rigNameplates.values()) {
      np.sprite.visible = false;
    }
  }

  async setChampionsAsync(p1: ChampionId, p2: ChampionId) {
    await Promise.all([
      this.loader.ensureChampionLoaded(p1, this.assets),
      this.loader.ensureChampionLoaded(p2, this.assets),
    ]);
    this.setChampions(p1, p2);
  }

  getAssets(): LoadedGameAssets {
    return this.assets;
  }

  setTableMode(mode: GameMode, chalkSpots: ChalkSpot | ChalkSpot[] | null = null) {
    this.tableGroup.clear();
    this.chalkPropsGroup.clear();
    this.chalkSlots = [];

    const isCarom = mode === 'carom3c' || mode === 'libre';
    const tableObj = isCarom ? this.assets.caromTable : this.assets.poolTable;
    applyTableCloth(tableObj, this.activeClothId);
    this.tableGroup.add(tableObj);

    this.chalkRailY = railTopY(isCarom);
    const list = Array.isArray(chalkSpots) ? chalkSpots : chalkSpots ? [chalkSpots] : null;
    this.setChalkSpots(mode, list);
    this.renderer.shadowMap.needsUpdate = true;
  }

  setChalkSpot(mode: GameMode, spot: ChalkSpot | null) {
    this.setChalkSpots(mode, spot ? [spot] : null);
  }

  setChalkSpots(mode: GameMode, spots: ChalkSpot[] | null) {
    const isCarom = mode === 'carom3c' || mode === 'libre';
    this.chalkRailY = railTopY(isCarom);
    if (!spots || spots.length === 0) {
      this.chalkPropsGroup.clear();
      this.chalkSlots = [];
      return;
    }
    if (this.chalkSlots.length !== spots.length) {
      this.chalkPropsGroup.clear();
      this.chalkSlots = spots.map((spot) => {
        const ch = this.assets.chalkTemplate.clone();
        ch.scale.setScalar(1.22);
        ch.position.set(spot.x, this.chalkRailY, spot.z);
        ch.rotation.set(0, spot.yaw, 0);
        this.chalkPropsGroup.add(ch);
        return {
          mesh: ch,
          spot: { ...spot },
          pendingSpot: null,
          spinElapsed: 0,
          spinDuration: 0,
        };
      });
      return;
    }
    for (let i = 0; i < spots.length; i++) {
      const slot = this.chalkSlots[i];
      const spot = spots[i];
      slot.spot = { ...spot };
      slot.pendingSpot = null;
      if (slot.spinDuration <= 0) {
        slot.mesh.position.set(spot.x, this.chalkRailY, spot.z);
        slot.mesh.rotation.set(0, spot.yaw, 0);
      }
    }
  }

  playChalkSpinVisual(
    mode: GameMode,
    fromSpot: ChalkSpot | null | undefined,
    nextSpot: ChalkSpot | null,
    cubeIndex = 0
  ) {
    const isCarom = mode === 'carom3c' || mode === 'libre';
    this.chalkRailY = railTopY(isCarom);
    const idx = Math.max(0, cubeIndex);
    while (this.chalkSlots.length <= idx) {
      const seed = fromSpot ?? nextSpot;
      if (!seed) return;
      const ch = this.assets.chalkTemplate.clone();
      ch.scale.setScalar(1.22);
      ch.position.set(seed.x, this.chalkRailY, seed.z);
      ch.rotation.set(0, seed.yaw, 0);
      this.chalkPropsGroup.add(ch);
      this.chalkSlots.push({
        mesh: ch,
        spot: { ...seed },
        pendingSpot: null,
        spinElapsed: 0,
        spinDuration: 0,
      });
    }
    const slot = this.chalkSlots[idx];
    const start = fromSpot ?? slot.spot ?? nextSpot;
    if (!start) return;
    slot.mesh.position.set(start.x, this.chalkRailY, start.z);
    slot.mesh.rotation.set(0, start.yaw, 0);
    slot.spot = { ...start };
    slot.pendingSpot = nextSpot ? { ...nextSpot } : null;
    slot.spinElapsed = 0;
    slot.spinDuration = 0.82;
    this.spawnChalkPuff(start.x, this.chalkRailY + 0.06, start.z, '#38bdf8', 16);
  }

  private p1SkelHelper: THREE.SkeletonHelper | null = null;
  private p2SkelHelper: THREE.SkeletonHelper | null = null;

  setChampions(p1: ChampionId, p2: ChampionId) {
    if (this.p1Rig) this.scene.remove(this.p1Rig.root);
    if (this.p2Rig) this.scene.remove(this.p2Rig.root);
    if (this.p1SkelHelper) {
      this.scene.remove(this.p1SkelHelper);
      this.p1SkelHelper = null;
    }
    if (this.p2SkelHelper) {
      this.scene.remove(this.p2SkelHelper);
      this.p2SkelHelper = null;
    }
    this.p1Id = p1;
    this.p2Id = p2;
    this.p1Rig = this.loader.createChampionRig(
      p1,
      this.assets.championTemplates,
      this.assets.cueTemplate,
      this.assets.mixamoData,
      this.assets.nativeMixamoChampions
    );
    this.p2Rig = this.loader.createChampionRig(
      p2,
      this.assets.championTemplates,
      this.assets.cueTemplate,
      this.assets.mixamoData,
      this.assets.nativeMixamoChampions
    );
    this.scene.add(this.p1Rig.root);
    this.scene.add(this.p2Rig.root);
    this.renderer.shadowMap.needsUpdate = true;

    const debugRig =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debugRig') === '1';
    if (debugRig) {
      this.p1SkelHelper = new THREE.SkeletonHelper(this.p1Rig.modelHolder);
      this.p2SkelHelper = new THREE.SkeletonHelper(this.p2Rig.modelHolder);
      this.scene.add(this.p1SkelHelper, this.p2SkelHelper);
    }
  }

  syncBalls(
    balls: BallState[],
    spec: TableSpec,
    prevBalls?: BallState[] | null,
    interpAlpha = 1,
    visualOffsets?: Map<number, { x: number; z: number }> | null,
    allowFallingDrop = false
  ) {
    const aliveIds = new Set(balls.map((b) => b.id));
    this.contacts.count = 0;
    let shadowDirty = false;
    for (const [id, mesh] of this.ballMeshes.entries()) {
      if (!aliveIds.has(id)) {
        this.ballsGroup.remove(mesh);
        this.ballMeshes.delete(id);
        shadowDirty = true;
      }
    }

    const useInterp = Boolean(prevBalls && prevBalls.length === balls.length && interpAlpha < 0.999);
    const alpha = Math.max(0, Math.min(1, interpAlpha));

    for (let idx = 0; idx < balls.length; idx++) {
      const b = balls[idx];
      const matKey = b.kind === 'caromWhite' ? 100 : b.id;
      const mat = this.assets.ballMaterials.get(matKey) || this.assets.ballMaterials.get(0)!;
      let mesh = this.ballMeshes.get(b.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.assets.ballGeometry, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        this.ballsGroup.add(mesh);
        this.ballMeshes.set(b.id, mesh);
        shadowDirty = true;
      } else if (mesh.material !== mat) {
        mesh.material = mat;
      }
      mesh.scale.setScalar(b.radius);

      let px = b.pos.x;
      let py = b.pos.y;
      let pz = b.pos.z;
      const pb = useInterp ? prevBalls![idx] : null;

      if (pb && pb.id === b.id && pb.pocketed === b.pocketed) {
        px = pb.pos.x + (b.pos.x - pb.pos.x) * alpha;
        py = pb.pos.y + (b.pos.y - pb.pos.y) * alpha;
        pz = pb.pos.z + (b.pos.z - pb.pos.z) * alpha;
        this.interpQuatA.set(pb.quat.x, pb.quat.y, pb.quat.z, pb.quat.w);
        this.interpQuatB.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
        mesh.quaternion.slerpQuaternions(this.interpQuatA, this.interpQuatB, alpha);
      } else {
        mesh.quaternion.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
      }

      const off = visualOffsets?.get(b.id);
      if (off) {
        px += off.x;
        pz += off.z;
      }

      const nextVisible = b.pocketed
        ? allowFallingDrop && py > spec.bedY - 0.085
        : true;
      if (
        mesh.visible !== nextVisible ||
        Math.abs(px - mesh.position.x) + Math.abs(py - mesh.position.y) + Math.abs(pz - mesh.position.z) > 1e-4
      ) {
        shadowDirty = true;
      }
      mesh.visible = nextVisible;
      mesh.position.set(px, py, pz);
      if (nextVisible && !b.pocketed && py < spec.bedY + b.radius * 1.4 && this.contacts.count < 16) {
        const size = b.radius * 2.48;
        this.contacts.setMatrixAt(this.contacts.count++, this.contactMatrix.makeScale(size, 1, size)
          .setPosition(px, spec.bedY + .00045, pz));
      }
    }
    this.contacts.instanceMatrix.needsUpdate = true;

    if (shadowDirty) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  spawnChalkPuff(x: number, y: number, z: number, colorHex = '#38bdf8', count = 14) {
    if (!this.gfx.particles) return;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.85,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 0.75,
          0.25 + Math.random() * 0.65,
          (Math.random() - 0.5) * 0.75
        ),
        life: 0,
        maxLife: 0.38 + Math.random() * 0.25,
      });
    }
  }

  updateParticles(dt: number) {
    for (const slot of this.chalkSlots) {
      if (slot.spinDuration <= 0) continue;
      slot.spinElapsed += dt;
      if (slot.spinElapsed >= slot.spinDuration) {
        slot.spinDuration = 0;
        slot.spinElapsed = 0;
        const dest = slot.pendingSpot ?? slot.spot;
        slot.pendingSpot = null;
        slot.spot = dest;
        slot.mesh.position.set(dest.x, this.chalkRailY, dest.z);
        slot.mesh.rotation.set(0, dest.yaw, 0);
      } else {
        const u = slot.spinElapsed / slot.spinDuration;
        const lift = Math.sin(u * Math.PI) * 0.095;
        slot.mesh.position.set(
          slot.spot.x,
          this.chalkRailY + lift,
          slot.spot.z
        );
        slot.mesh.rotation.set(
          Math.sin(u * Math.PI) * 0.36,
          slot.spot.yaw + u * Math.PI * 5,
          Math.sin(u * Math.PI * 2) * 0.14
        );
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= 1.8 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const alpha = 1 - p.life / p.maxLife;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = alpha * 0.85;
    }
  }

  updateAimGuides(
    visible: boolean,
    balls: BallState[],
    spec: TableSpec,
    shotParams: ShotParams,
    assistLevel: AssistLevel,
    ballInHand: boolean,
    placementPos: { x: number; z: number; valid: boolean } | null,
    behindHeadString = false
  ) {
    this.placementRing.visible = ballInHand && placementPos !== null;
    if (ballInHand && placementPos) {
      this.placementRing.position.set(placementPos.x, spec.bedY + 0.004, placementPos.z);
      (this.placementRing.material as THREE.MeshBasicMaterial).color.set(
        placementPos.valid ? '#34d399' : '#ef4444'
      );
    }

    if (ballInHand && behindHeadString) {
      this.setPreallocatedLinePoints(this.headStringLine, [
        { x: spec.headStringX, y: spec.bedY + 0.003, z: -spec.halfWidth + 0.01 },
        { x: spec.headStringX, y: spec.bedY + 0.003, z: spec.halfWidth - 0.01 },
      ]);
      this.headStringLine.visible = true;
    } else {
      this.headStringLine.visible = false;
    }

    if (!visible || assistLevel === 'realistic') {
      this.cueLine.visible = false;
      this.targetLine.visible = false;
      this.deflectLine.visible = false;
      this.ghostSphere.visible = false;
      return;
    }

    const preview = computeAimPreview(balls, spec, shotParams, assistLevel === 'full');
    const y = spec.bedY + spec.ballRadius;

    if (preview.cuePath.length >= 2) {
      const pts = preview.cuePath.map((p) => ({ x: p.x, y, z: p.z }));
      if (assistLevel === 'short' && pts.length >= 2) {
        const dx = pts[1].x - pts[0].x;
        const dz = pts[1].z - pts[0].z;
        const d = Math.hypot(dx, dz);
        if (d > 0.45) {
          const s = 0.45 / d;
          pts[1] = { x: pts[0].x + dx * s, y, z: pts[0].z + dz * s };
        }
        pts.length = 2;
      }
      this.setPreallocatedLinePoints(this.cueLine, pts);
      this.cueLine.visible = true;
    } else {
      this.cueLine.visible = false;
    }

    if (assistLevel === 'full' && preview.ghostPos) {
      this.ghostSphere.position.set(preview.ghostPos.x, y, preview.ghostPos.z);
      this.ghostSphere.scale.setScalar(spec.ballRadius / 0.0285);
      this.ghostSphere.visible = true;
    } else {
      this.ghostSphere.visible = false;
    }

    if (assistLevel === 'full' && preview.targetPath.length >= 2) {
      this.setPreallocatedLinePoints(
        this.targetLine,
        preview.targetPath.map((p) => ({ x: p.x, y, z: p.z }))
      );
      this.targetLine.visible = true;
    } else {
      this.targetLine.visible = false;
    }

    if (assistLevel === 'full' && preview.cueDeflectPath.length >= 2) {
      this.setPreallocatedLinePoints(
        this.deflectLine,
        preview.cueDeflectPath.map((p) => ({ x: p.x, y, z: p.z }))
      );
      this.deflectLine.visible = true;
    } else {
      this.deflectLine.visible = false;
    }
  }

  updateCueStick(
    visible: boolean,
    cueBall: BallState | undefined,
    params: ShotParams,
    pullbackDistance: number,
    pull = 0, thrust = 0
  ) {
    if (this.aimCueMesh) this.aimCueMesh.visible = true;
    this.aimCueGroup.visible = visible && !!cueBall && !cueBall.pocketed;
    if (this.aimCueMesh && this.aimCueGroup.visible) {
      updateCueEffects(this.aimCueMesh, this.currentAimCueId, performance.now(), false, pull, thrust);
    }
    this.aimLine = this.aimCueGroup.visible && cueBall ? cueLine(cueBall, params, pullbackDistance) : null;
    if (!this.aimLine) return;
    this.aimCueGroup.position.copy(this.aimLine.tipWorld);
    if (this.currentAimCueId === 'angler' || this.currentAimCueId === 'phonglon') orientCue(this.aimCueGroup.quaternion, this.aimLine.buttDirWorld, this.currentAimCueId);
    else this.aimCueGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.aimLine.buttDirWorld);

    (this.aimTipGlow.material as THREE.MeshBasicMaterial).color.set('#38bdf8');
  }

  private leaveStance(rig: ChampionRig, position: { x: number; z: number }, yaw: number, dt: number, remote = false, idle = false) {
    // Walking uses a wider clearance than aiming. Ease back from the rail
    // while the mixer fades out the shot pose instead of jumping sideways.
    const aim = rig.nativeMixamoAnim?.actions.aim;
    const leaving = aim?.enabled && aim.isScheduled() && aim.getEffectiveWeight() > 0;
    const t = leaving || remote ? 1 - Math.exp(-(remote ? 45 : 22) * dt) : 1;
    rig.root.position.x += (position.x - rig.root.position.x) * t;
    rig.root.position.z += (position.z - rig.root.position.z) * t;
    const delta = yaw - rig.root.rotation.y;
    const error = Math.atan2(Math.sin(delta), Math.cos(delta));
    // Let small glances move just the head; feet follow larger turns.
    const slack = idle && !leaving ? .34 : 0;
    const turn = (error-THREE.MathUtils.clamp(error,-slack,slack)) * (1 - Math.exp(-13 * dt));
    rig.root.rotation.y += THREE.MathUtils.clamp(turn,-8*dt,8*dt);
  }

  emotePending(id: ActiveEmotePose['id']) {
    return this.assets.mixamoData.pendingEmotes.has(id);
  }

  updateChampions(opts: {
    serverNowMs?: number;
    onIdleSound?: (kind:'recon'|'angler')=>void;
    localIdleSinceMs?: number;
    activeIndex: number;
    remotePoses: Map<number,RemoteAvatarState>;
    remoteEmotes?: Map<number, ActiveEmotePose>;
    spectatorPoses?: Map<string, RemoteAvatarState>;
    spectatorEmotes?: Map<string, ActiveEmotePose>;
    playerNames?: string[];
    playerRankPoints?: Array<number | undefined>;
    playerIsAdmins?: boolean[];
    playerIsCoAdmins?: boolean[];
    playerIsVerified?: boolean[];
    localSpectatorName?: string;
    localSpectatorRankPoints?: number;
    localSpectatorIsAdmin?: boolean;
    localSpectatorIsCoAdmin?: boolean;
    localSpectatorIsVerified?: boolean;
    localPlayerIndex: number;
    cameraMode: CameraMode;
    thirdPerson: boolean;
    localApproaching?: boolean;
    localSeated?: boolean;
    spec: TableSpec;
    localWalkPos: { x: number; z: number; yaw: number; speed: number; pitch:number; lookYaw:number };
    localAim: {
      cueBallPos: { x: number; y: number; z: number };
      aimAngle: number;
      pullback: number;
      strikeThrust: number;
      elevationDeg: number;
      isAiming: boolean;
    };
    localEmote?: ActiveEmotePose | null;
    opponentState: {
      worldCue: WorldCueLine | null;
      approaching: boolean;
      x: number;
      z: number;
      yaw: number;
      speed: number;
      mode: 'idle' | 'walk' | 'aim' | 'sit';
      pullback: number;
      strikeThrust: number;
      elevationDeg: number;
      emote?: ActiveEmotePose | null;
    };
    showOpponent: boolean;
    time: number;
    dt: number;
  }) {
    const {
      localPlayerIndex,
      cameraMode,
      thirdPerson,
      spec,
      localWalkPos,
      localAim,
      localEmote = null,
      opponentState,
      showOpponent,
      time,
      dt,
    } = opts;

    if (this.aimLine) this.aimLine.table = poseTable(spec);
    if (opponentState.worldCue) opponentState.worldCue.table = poseTable(spec);
    const idleClock = performance.now() / 1000;
    const age = (since?:number) => opts.serverNowMs === undefined ? undefined :
      since && Number.isFinite(since) ? (opts.serverNowMs-since)/1000 : 0;
    const isLocalSpectator = localPlayerIndex < 0;
    const localRig = isLocalSpectator
      ? this.localSpectatorRig
      : (this.matchRigs[localPlayerIndex] ?? null);
    const oppRig = this.matchRigs[opts.activeIndex];
    const focusedPose = opts.remotePoses.get(opts.activeIndex);
    this.matchRigs.forEach((rig,i)=>{
      if (rig===localRig || rig===oppRig) return;
      rig.root.visible=showOpponent;
      if (!showOpponent) return;
      const pose=opts.remotePoses.get(i);
      const isSit = pose?.mode === 'sit';
      const x=pose?.x ?? (i%2 ? 2.2 : -2.2);
      const z=pose?.z ?? (i>1 ? -1.4 : 1.4);
      const safe=clampAvatarPosition(x, z, spec, { ignoreObstacles: isSit });
      const yaw=pose?.yaw ?? Math.atan2(-safe.x,-safe.z);
      this.leaveStance(rig,safe,yaw,dt,true,pose?.mode==='idle');
      poseChampionAvatar(rig,{
        matchCarry: true,
        lookYaw:pose?.lookYaw ?? yaw,
        lookPitch:pose?.pitch,
        syncedIdleAge:age(pose?.idleSinceMs),
        onIdleSound: opts.onIdleSound,
        idleClock: pose?.mode === 'idle' ? idleClock : undefined,
        mode: isSit ? 'sit' : pose?.mode==='walk' ? 'walk' : 'idle',
        walkSpeed: isSit ? 0 : (pose?.speed??0),
        time,
        dt,
        showCue: !isSit,
        emote: isSit ? null : (opts.remoteEmotes?.get(i) ?? null),
      });
    });

    if (localRig) {
      const showLocalBody = thirdPerson || Boolean(opts.localApproaching);
      if (showLocalBody) {
        const wasHidden = !localRig.root.visible;
        localRig.root.visible = true;
        if (!isLocalSpectator && !opts.localApproaching && !opts.localSeated && cameraMode === 'aim' && localAim.isAiming) {
          const stand = computeStandingPosBehindCueBall(
            localAim.cueBallPos,
            localAim.aimAngle,
            spec,
            showOpponent && opts.serverNowMs === undefined ? { x: opponentState.x, z: opponentState.z } : null
          );
          localRig.root.position.set(stand.x, 0, stand.z);
          localRig.root.rotation.y = stand.yaw;

          // In third person the rig also draws the transition and any butt extension.
          const rigCue = localRig.isNativeMixamo && !!this.aimLine;
          if (this.aimCueMesh) this.aimCueMesh.visible = !rigCue;
          poseChampionAvatar(localRig, {
            matchCarry: true,
            mode: 'aim',
            walkSpeed: 0,
            time,
            dt,
            pullback: localAim.pullback,
            strikeThrust: localAim.strikeThrust,
            elevationDeg: localAim.elevationDeg,
            showCue: rigCue,
            worldCue: this.aimLine,
          });
        } else {
          if (this.aimCueMesh) this.aimCueMesh.visible = true;
          const isSeated = Boolean(opts.localSeated);
          const safe = opts.localApproaching || isSeated
            ? localWalkPos
            : clampAvatarPosition(localWalkPos.x, localWalkPos.z, spec, {
                otherPos: showOpponent ? { x: opponentState.x, z: opponentState.z } : null,
              });
          if (wasHidden || isSeated) {
            localRig.root.position.set(safe.x, 0, safe.z);
            localRig.root.rotation.y = localWalkPos.yaw;
          } else {
            this.leaveStance(localRig, safe, localWalkPos.yaw, dt,false,!opts.localApproaching && localWalkPos.speed<=.08);
          }
          poseChampionAvatar(localRig, {
            matchCarry: true,
            lookYaw: localWalkPos.lookYaw,
            lookPitch: localWalkPos.pitch,
            syncedIdleAge: age(opts.localIdleSinceMs),
            onIdleSound: opts.onIdleSound,
            idleClock: localAim.isAiming || opts.localApproaching ? undefined : idleClock,
            mode: isSeated ? 'sit' : localWalkPos.speed > 0.08 ? 'walk' : 'idle',
            walkSpeed: isSeated ? 0 : localWalkPos.speed,
            time,
            dt,
            pullback: 0,
            strikeThrust: 0,
            elevationDeg: 5,
            wardrobe: isLocalSpectator && this.localSpectatorShowCue && !isSeated,
            showCue: !isSeated && (!isLocalSpectator || this.localSpectatorShowCue),
            emote: isSeated ? null : localEmote,
          });
        }
      } else {
        if (this.aimCueMesh) this.aimCueMesh.visible = true;
        // First-Person: keep own avatar hidden so it never blocks camera sightline
        resetIdleSmoke(localRig);
        localRig.root.visible = false;
      }
    }

    let specIdx = 0;
    for (const [specId, entry] of this.remoteSpectatorRigs.entries()) {
      const rig = entry.rig;
      rig.root.visible = showOpponent;
      if (!showOpponent) continue;
      const pose = opts.spectatorPoses?.get(specId);
      const isSit = pose?.mode === 'sit';
      const fallbackX = (specIdx % 2 === 0 ? 1 : -1) * (0.65 + Math.floor(specIdx / 2) * 0.65);
      const rawX = pose?.x ?? fallbackX;
      const rawZ = pose?.z ?? 2.05;
      const safe = clampAvatarPosition(rawX, rawZ, spec, { ignoreObstacles: isSit });
      const yaw = pose?.yaw ?? Math.atan2(-safe.x, -safe.z);
      this.leaveStance(rig, safe, yaw, dt, true,pose?.mode==='idle');
      const spd = pose?.mode === 'walk' ? (pose.speed ?? 1.6) : 0;
      poseChampionAvatar(rig, {
        matchCarry: true,
        lookYaw:pose?.lookYaw ?? yaw,
        lookPitch:pose?.pitch,
        onIdleSound: opts.onIdleSound,
        idleClock:pose?.mode === 'idle' ? idleClock : undefined,
        syncedIdleAge:age(pose?.idleSinceMs),
        mode: isSit ? 'sit' : spd > 0.08 ? 'walk' : 'idle',
        walkSpeed: isSit ? 0 : spd,
        time,
        dt,
        pullback: 0,
        strikeThrust: 0,
        elevationDeg: 5,
        wardrobe: !isSit && entry.showCue,
        showCue: !isSit && entry.showCue,
        emote: isSit ? null : (opts.spectatorEmotes?.get(specId) ?? null),
      });
      specIdx += 1;
    }

    if (oppRig) {
      oppRig.root.visible = showOpponent;
      if (showOpponent) {
        const isOppSit = opponentState.mode === 'sit';
        const line = isOppSit ? null : opponentState.worldCue;
        const stand = line && computeStandingPosBehindCueBall(
          line.ballCenter, Math.atan2(-line.buttDirWorld.z, -line.buttDirWorld.x), spec
        );
        if (stand) {
          oppRig.root.position.set(stand.x, 0, stand.z);
          oppRig.root.rotation.y = stand.yaw;
        } else {
          // AI or approaching remote player follows a checked route, including its closer final step.
          const safe = opponentState.approaching
            ? clampAvatarPosition(opponentState.x, opponentState.z, spec, { clearance: PLAYER_AIM_CLEARANCE })
            : clampAvatarPosition(opponentState.x, opponentState.z, spec, { ignoreObstacles: isOppSit });
          this.leaveStance(oppRig, safe, opponentState.yaw, dt,false,opponentState.mode==='idle');
        }
        poseChampionAvatar(oppRig, {
          matchCarry: true,
          lookYaw: focusedPose?.lookYaw ?? focusedPose?.yaw ?? opponentState.yaw,
          lookPitch: focusedPose?.pitch,
          syncedIdleAge: age(focusedPose?.idleSinceMs),
          onIdleSound: opts.onIdleSound,
          idleClock: opponentState.approaching ? undefined : idleClock,
          mode: opponentState.mode,
          worldCue: isOppSit ? null : opponentState.worldCue,
          walkSpeed: isOppSit ? 0 : opponentState.speed,
          time,
          dt,
          pullback: isOppSit ? 0 : opponentState.pullback,
          strikeThrust: isOppSit ? 0 : opponentState.strikeThrust,
          elevationDeg: opponentState.elevationDeg,
          showCue: !isOppSit,
          emote: isOppSit ? null : (opponentState.emote ?? null),
        });
      }
    }

    // Update subtle 3D overhead player nameplates (highlighted by Rank tier + Admin crown)
    const names = opts.playerNames ?? [];
    const rps = opts.playerRankPoints ?? [];
    const admins = opts.playerIsAdmins ?? [];
    const coadmins = opts.playerIsCoAdmins ?? [];
    const verifieds = opts.playerIsVerified ?? [];
    for (let i = 0; i < this.matchRigs.length; i++) {
      const rig = this.matchRigs[i];
      this.syncRigNameplate(
        rig,
        names[i],
        rig.root.visible,
        rps[i],
        Boolean(admins[i]),
        Boolean(coadmins[i]),
        Boolean(verifieds[i])
      );
    }
    if (this.localSpectatorRig) {
      this.syncRigNameplate(
        this.localSpectatorRig,
        opts.localSpectatorName,
        this.localSpectatorRig.root.visible,
        opts.localSpectatorRankPoints,
        Boolean(opts.localSpectatorIsAdmin),
        Boolean(opts.localSpectatorIsCoAdmin),
        Boolean(opts.localSpectatorIsVerified)
      );
    }
    for (const entry of this.remoteSpectatorRigs.values()) {
      this.syncRigNameplate(entry.rig, entry.name, entry.rig.root.visible, undefined, Boolean(entry.isAdmin));
    }
  }

  snapCamera() {
    this.camInitialized = false;
  }

  private currentCameraZoom = 1.0;
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeIntensity = 0;

  triggerCameraShake(intensity = 0.018, duration = 0.26) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  updateCamera(opts: {
    cameraMode: CameraMode;
    thirdPerson: boolean;
    approaching?: boolean;
    seated?: boolean;
    placementTopView?: boolean;
    isDraggingCueBall?: boolean;
    behindHeadString?: boolean;
    walkPos: { x: number; z: number; yaw: number; pitch: number; speed: number };
    eyeHeight: number;
    anchorBallPos: { x: number; y: number; z: number };
    aimAngle: number;
    cameraZoom?: number;
    elevationDeg: number;
    crouchedLow: boolean;
    peekUp: boolean;
    isSimulating: boolean;
    spec: TableSpec;
    time: number;
    dt: number;
  }) {
    const {
      cameraMode,
      thirdPerson,
      approaching = false,
      placementTopView = false,
      isDraggingCueBall = false,
      behindHeadString = false,
      walkPos,
      eyeHeight,
      anchorBallPos,
      aimAngle,
      cameraZoom = 1.0,
      elevationDeg,
      crouchedLow,
      peekUp,
      isSimulating,
      spec,
      time,
      dt,
    } = opts;

    const targetZoom = Math.max(0.55, Math.min(1.55, cameraZoom));
    this.currentCameraZoom += (targetZoom - this.currentCameraZoom) * (1 - Math.exp(-12 * dt));
    const zoom = this.currentCameraZoom;

    // Dolly Zoom perspective compensation: moving camera in slightly widens FOV, pulling out narrows slightly
    const targetFov = Math.max(40, Math.min(62, 50 + (1 - zoom) * 14));
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    this.overheadLampGroup.visible =
      this.activeMapDef.showOverheadLamp && !(placementTopView && cameraMode !== 'walk' && !isSimulating);

    const clampX = this.activeMapDef.cameraClampX;
    const clampZ = this.activeMapDef.cameraClampZ;

    const dirX = Math.cos(aimAngle);
    const dirZ = Math.sin(aimAngle);

    if (approaching) {
      // Over-the-shoulder approach glide behind walking champion while keeping cue ball centered in view
      const awayX = walkPos.x - anchorBallPos.x;
      const awayZ = walkPos.z - anchorBallPos.z;
      const awayDist = Math.hypot(awayX, awayZ);
      const ux = awayDist > 0.05 ? awayX / awayDist : -dirX;
      const uz = awayDist > 0.05 ? awayZ / awayDist : -dirZ;
      const camX = Math.max(-clampX, Math.min(clampX, walkPos.x + ux * 1.32));
      const camZ = Math.max(-clampZ, Math.min(clampZ, walkPos.z + uz * 1.32));
      this.camTargetPos.set(camX, 1.72, camZ);
      this.camTargetLook.set(anchorBallPos.x, anchorBallPos.y + 0.08, anchorBallPos.z);
    } else if (cameraMode === 'walk') {
      const forwardX = -Math.sin(walkPos.yaw) * Math.cos(walkPos.pitch);
      const forwardY = Math.sin(walkPos.pitch);
      const forwardZ = -Math.cos(walkPos.yaw) * Math.cos(walkPos.pitch);
      const standEye = opts.seated ? 1.14 : Math.max(1.52, eyeHeight);

      if (thirdPerson) {
        // Over-the-shoulder Third-Person follow behind walking/seated champion
        const camBack = (opts.seated ? 1.55 : 1.85) * zoom;
        const cx = Math.max(-clampX, Math.min(clampX, walkPos.x - forwardX * camBack));
        const cz = Math.max(-clampZ, Math.min(clampZ, walkPos.z - forwardZ * camBack));
        this.camTargetPos.set(cx, (opts.seated ? 1.48 : 1.82) - walkPos.pitch * 0.45, cz);
        this.camTargetLook.set(
          walkPos.x + forwardX * 2.2,
          (opts.seated ? 0.92 : 1.12) + forwardY * 1.4,
          walkPos.z + forwardZ * 2.2
        );
      } else {
        // First-Person Walking / Seated Camera at player's eye height
        const bobY =
          !opts.seated && walkPos.speed > 0.08
            ? Math.sin(time * 8.5 * 2) * 0.016 * Math.min(1, walkPos.speed / 2.1)
            : 0;
        const dollyOffset = (1 - zoom) * 0.42;
        const fx = Math.max(-clampX, Math.min(clampX, walkPos.x + forwardX * dollyOffset));
        const fz = Math.max(-clampZ, Math.min(clampZ, walkPos.z + forwardZ * dollyOffset));
        this.camTargetPos.set(fx, standEye + bobY, fz);
        this.camTargetLook.set(
          walkPos.x + forwardX * 2.5,
          standEye + bobY + forwardY * 2.5,
          walkPos.z + forwardZ * 2.5
        );
      }
    } else {
      const stand = computeStandingPosBehindCueBall(anchorBallPos, aimAngle, spec);
      if (isSimulating) {
        // Elevated clear shot-observation view from behind shooter's side so full table, ball paths & pockets are clear
        const simDist = (thirdPerson ? 1.35 : 0.95) * zoom;
        const camX = Math.max(-clampX, Math.min(clampX, stand.x - dirX * simDist));
        const camZ = Math.max(-clampZ, Math.min(clampZ, stand.z - dirZ * simDist));
        this.camTargetPos.set(camX, (thirdPerson ? 2.18 : 2.02) * (0.82 + zoom * 0.18), camZ);
        this.camTargetLook.set(0, spec.bedY + 0.03, 0);
      } else if (placementTopView) {
        // Clear elevated bird's-eye view safely below room ceiling & lamp fixture
        const focusX = behindHeadString ? spec.headStringX * 0.32 : 0;
        const topZoom = Math.max(0.75, Math.min(1.22, zoom));
        this.camTargetPos.set(focusX, 2.26 * topZoom, 1.26 * topZoom);
        this.camTargetLook.set(focusX, spec.bedY + 0.02, 0);
      } else if (thirdPerson) {
        // Third-Person over-shoulder aiming camera: rises smoothly as cue butt elevates for jump shots
        const elevNorm = Math.max(0, Math.min(1, (elevationDeg - 5) / 60));
        const dragBoost = isDraggingCueBall ? 0.34 : 0;
        const rightX = -dirZ;
        const rightZ = dirX;
        const camBack = 1.38 * zoom + dragBoost * 0.65 - elevNorm * 0.22;
        const camX = Math.max(-clampX, Math.min(clampX, stand.x - dirX * camBack + rightX * 0.34));
        const camZ = Math.max(-clampZ, Math.min(clampZ, stand.z - dirZ * camBack + rightZ * 0.34));
        this.camTargetPos.set(camX, (crouchedLow ? 1.36 : 1.56) + elevNorm * 0.38 + dragBoost + (zoom - 1) * 0.16, camZ);
        this.camTargetLook.set(
          anchorBallPos.x + dirX * (0.55 - elevNorm * 0.25),
          anchorBallPos.y + 0.06 - elevNorm * 0.03,
          anchorBallPos.z + dirZ * (0.55 - elevNorm * 0.25)
        );
      } else {
        // First-Person Aiming Camera: tilts & rises above the elevated cue butt when swiping down
        const elevNorm = Math.max(0, Math.min(1, (elevationDeg - 5) / 60));
        const elevBoost = Math.max(0, (elevationDeg - 5) * 0.0115);
        const dragBoost = isDraggingCueBall ? 0.34 : 0;
        const baseBack = ((crouchedLow ? 0.82 : peekUp ? 1.28 : 0.98) + (isDraggingCueBall ? 0.26 : 0)) * zoom;
        const backDist = baseBack * (1 - elevNorm * 0.26);
        const heightOffset = (crouchedLow ? 0.14 : peekUp ? 0.62 : 0.24) * (0.8 + zoom * 0.2) + dragBoost;
        const lookDist = (peekUp ? 1.2 : 0.85) * (1 - elevNorm * 0.52);
        this.camTargetPos.set(
          anchorBallPos.x - dirX * backDist,
          anchorBallPos.y + heightOffset + elevBoost,
          anchorBallPos.z - dirZ * backDist
        );
        this.camTargetLook.set(
          anchorBallPos.x + dirX * lookDist,
          anchorBallPos.y + (peekUp ? -0.04 : 0.015 - elevNorm * 0.025),
          anchorBallPos.z + dirZ * lookDist
        );
      }
    }

    if (!this.camInitialized) {
      this.camera.position.copy(this.camTargetPos);
      this.camera.userData.currentLook = this.camTargetLook.clone();
      this.camera.lookAt(this.camTargetLook);
      this.camInitialized = true;
      return;
    }

    const dampSpeed = approaching ? 7.5 : cameraMode === 'walk' ? 14 : isSimulating ? 5.5 : 8;
    const lerpAlpha = 1 - Math.exp(-dampSpeed * dt);
    this.camera.position.lerp(this.camTargetPos, lerpAlpha);
    // Smooth look target
    if (!this.camera.userData.currentLook) {
      this.camera.userData.currentLook = this.camTargetLook.clone();
    }
    const currentLook = this.camera.userData.currentLook as THREE.Vector3;
    currentLook.lerp(this.camTargetLook, lerpAlpha);
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const decay = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
      const amp = this.shakeIntensity * decay * decay;
      const sx = Math.sin(time * 58) * amp;
      const sy = Math.cos(time * 73) * amp * 0.7;
      const sz = Math.sin(time * 47 + 1.3) * amp;
      this.camera.position.x += sx;
      this.camera.position.y += sy;
      this.camera.position.z += sz;
      if (this.shakeTime === 0) {
        this.shakeIntensity = 0;
        this.shakeDuration = 0;
      }
    }
    this.camera.lookAt(currentLook);
  }

  setCinematicCamera(
    pos: { x: number; y: number; z: number },
    look: { x: number; y: number; z: number },
    dt: number,
    smoothSpeed = 2.6
  ) {
    this.camTargetPos.set(pos.x, pos.y, pos.z);
    this.camTargetLook.set(look.x, look.y, look.z);

    if (!this.camInitialized) {
      this.camera.position.copy(this.camTargetPos);
      this.camera.userData.currentLook = this.camTargetLook.clone();
      this.camera.lookAt(this.camTargetLook);
      this.camInitialized = true;
      return;
    }

    const alpha = 1 - Math.exp(-smoothSpeed * dt);
    this.camera.position.lerp(this.camTargetPos, alpha);
    if (!this.camera.userData.currentLook) {
      this.camera.userData.currentLook = this.camTargetLook.clone();
    }
    const currentLook = this.camera.userData.currentLook as THREE.Vector3;
    currentLook.lerp(this.camTargetLook, alpha);
    this.camera.lookAt(currentLook);
  }

  setAvatarShowcasePair(opts: {
    worldCue: WorldCueLine;
    p1: {
      x: number;
      z: number;
      yaw: number;
      speed: number;
      mode: 'idle' | 'walk' | 'aim';
      pullback: number;
      strikeThrust: number;
      elevationDeg: number;
    };
    p2: {
      x: number;
      z: number;
      yaw: number;
      speed: number;
      mode: 'idle' | 'walk' | 'aim';
      pullback: number;
      strikeThrust: number;
      elevationDeg: number;
    };
    time: number;
    dt: number;
  }) {
    if (this.p1Rig) {
      this.p1Rig.root.visible = true;
      this.p1Rig.root.position.set(opts.p1.x, 0, opts.p1.z);
      this.p1Rig.root.rotation.y = opts.p1.yaw;
      poseChampionAvatar(this.p1Rig, {
        mode: opts.p1.mode,
        worldCue: opts.worldCue,
        walkSpeed: opts.p1.speed,
        time: opts.time,
        dt: opts.dt,
        pullback: opts.p1.pullback,
        strikeThrust: opts.p1.strikeThrust,
        elevationDeg: opts.p1.elevationDeg,
        showCue: true,
      });
    }
    if (this.p2Rig) {
      this.p2Rig.root.visible = true;
      this.p2Rig.root.position.set(opts.p2.x, 0, opts.p2.z);
      this.p2Rig.root.rotation.y = opts.p2.yaw;
      poseChampionAvatar(this.p2Rig, {
        mode: opts.p2.mode,
        worldCue: opts.worldCue,
        walkSpeed: opts.p2.speed,
        time: opts.time,
        dt: opts.dt,
        pullback: opts.p2.pullback,
        strikeThrust: opts.p2.strikeThrust,
        elevationDeg: opts.p2.elevationDeg,
        showCue: true,
      });
    }
  }

  raycastTableBed(ndcX: number, ndcY: number, bedY: number): { x: number; z: number } | null {
    this.rayNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.rayNdc, this.camera);
    this.bedPlane.constant = -bedY;
    const ok = this.raycaster.ray.intersectPlane(this.bedPlane, this.rayHit);
    return ok ? { x: this.rayHit.x, z: this.rayHit.z } : null;
  }

  raycastCueBallClicked(ndcX: number, ndcY: number, cueBallId: number): boolean {
    const mesh = this.ballMeshes.get(cueBallId);
    if (!mesh || !mesh.visible) return false;
    this.rayNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.rayNdc, this.camera);
    const hits = this.raycaster.intersectObject(mesh, false);
    return hits.length > 0;
  }

  private onViewportChange = () => {
    this.resize();
  };

  private onOrientationChange = () => {
    window.setTimeout(() => this.resize(), 80);
    window.setTimeout(() => this.resize(), 280);
  };

  private effectivePixelRatio(): number {
    const rawDpr = window.devicePixelRatio || 1;
    const floorDpr = this.gfx.preset === 'auto' ? .5
      : !this.gfx.antialias ? .55 : rawDpr >= 1.5 ? 1.25 : .8;
    const appliedFloor = Math.min(this.baseDpr, floorDpr);
    const target = Math.max(appliedFloor, this.baseDpr * this.qualityScale);
    if (this.gfx.preset !== 'auto') return target;
    const pixels = Math.max(1, this.lastViewportW * this.lastViewportH);
    const budget = this.gfx.bloom ? 2304000 : this.gfx.shadows ? 1600000 : 921600;
    return Math.min(target, Math.sqrt(budget / pixels));
  }

  private applyRendererQuality() {
    const rawDpr = window.devicePixelRatio || 1;
    this.baseDpr = graphicsPixelRatio(this.gfx, rawDpr);
    this.renderer.setPixelRatio(this.effectivePixelRatio());
    if (this.lastViewportW > 0 && this.lastViewportH > 0) {
      this.renderer.setSize(this.lastViewportW, this.lastViewportH, false);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private configureTableLighting() {
    const { shadows, bloom, preset, neon, antialias } = this.gfx;
    const ultra = preset === 'ultra';
    const detailed = bloom || preset === 'high' || ultra;
    const L = this.activeMapDef.lighting;
    this.renderer.toneMappingExposure = L.exposure * .9;
    this.hemiLight.intensity = L.hemiIntensity * .82;
    this.fill1Light.intensity = L.fill1Intensity * .84;
    this.fill2Light.intensity = L.fill2Intensity * .83;
    this.spotLights.forEach((spot, i) => {
      spot.intensity = L.spotIntensity * .94;
      spot.angle = .87;
      spot.penumbra = .48;
      spot.castShadow = shadows && (i === 0 || ultra);
      const size = ultra ? 2048 : detailed ? 1024 : 512;
      const shadow = spot.shadow;
      if (shadow.map && (!spot.castShadow || shadow.mapSize.x !== size)) {
        shadow.map.dispose();
        shadow.map = null;
      }
      shadow.mapSize.set(size, size);
      shadow.camera.near = .35;
      shadow.normalBias = .00065;
      shadow.bias = -.00016;
      shadow.radius = ultra ? 3.2 : detailed ? 1.8 : 1.05;
    });
    this.renderer.shadowMap.needsUpdate = true;
    if (this.assets) {
      for (const mat of this.assets.ballMaterials.values()) {
        const ball = mat as THREE.MeshPhysicalMaterial;
        ball.envMap = this.scene.environment;
        ball.envMapIntensity = detailed ? 1.28 : 1.05;
        ball.reflectivity = .53;
        ball.roughness = detailed ? .155 : .2;
        ball.clearcoat = detailed ? .94 : .65;
        ball.clearcoatRoughness = ultra ? .058 : .093;
      }
      for (const table of [this.assets.poolTable, this.assets.caromTable]) {
        const inlay = table.getObjectByName('rail-inlay') as THREE.Mesh | undefined;
        if (inlay?.material instanceof THREE.MeshStandardMaterial) {
          inlay.material.emissive.set(neon ? '#45dfff' : '#000000');
          inlay.material.emissiveIntensity = neon ? 4.4 : 0;
        }
      }
    }
    this.bloom?.dispose();
    this.bloom = this.gpuSuspended ? null : TableBloom.create(this.renderer, ultra, antialias, bloom);
    const activeSun = this.activeMapGroup?.userData.sunLight;
    if (activeSun instanceof THREE.DirectionalLight) {
      const sunSize = ultra ? 2048 : detailed ? 1536 : 1024;
      activeSun.castShadow = shadows && preset !== 'low';
      if (activeSun.shadow.map && (!activeSun.castShadow || activeSun.shadow.mapSize.x !== sunSize)) {
        activeSun.shadow.map.dispose();
        activeSun.shadow.map = null;
      }
      activeSun.shadow.mapSize.set(sunSize, sunSize);
      activeSun.shadow.needsUpdate = activeSun.castShadow && !this.gpuSuspended;
    }
  }

  /** Free heavy render targets & shadow maps while the 3D Hall WebGL context is active. */
  suspendGpuTargets() {
    if (this.gpuSuspended) return;
    this.gpuSuspended = true;
    this.bloom?.dispose();
    this.bloom = null;
    for (const spot of this.spotLights) {
      if (spot.shadow.map) {
        spot.shadow.map.dispose();
        spot.shadow.map = null;
      }
    }
    const sun = this.activeMapGroup?.userData.sunLight;
    if (sun instanceof THREE.DirectionalLight && sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
  }

  /** Restore render targets & bake shadows again when returning from the 3D Hall. */
  resumeGpuTargets() {
    if (!this.gpuSuspended) return;
    this.gpuSuspended = false;
    this.configureTableLighting();
    this.applyRendererQuality();
  }

  // A single tapered caster follows the visible cue, including remote shots.
  // Translucent particles and ribbons must never cast shadows on the cloth.
  private updateCueShadow() {
    const caster = this.cueShadow;
    let source: THREE.Object3D | undefined;
    if (this.gfx.shadows && !this.gpuSuspended) {
      if (this.aimLine && this.aimCueGroup.visible) source = this.aimCueGroup;
      else {
        const rigs = this.matchRigs.length ? this.matchRigs : [this.p1Rig, this.p2Rig];
        for (const rig of rigs) {
          if (!rig?.root.visible || !rig.cueAnchor.visible) continue;
          rig.cueAnchor.updateWorldMatrix(true, false);
          const m = rig.cueAnchor.matrixWorld.elements;
          if (Math.abs(m[13] - .85) < .24 && Math.abs(m[12]) < 1.8 && Math.abs(m[14]) < 1.1) {
            source = rig.cueAnchor;
            break;
          }
        }
      }
    }
    if (source) {
      source.updateWorldMatrix(true, false);
      const wasHidden = !caster.visible;
      source.matrixWorld.decompose(this.cueShadowTmpPos, this.cueShadowTmpQuat, this.cueShadowTmpDir);
      this.cueShadowTmpDir.set(0, 0, 1).applyQuaternion(this.cueShadowTmpQuat).normalize();
      const movedSq = this.cueShadowTmpPos.distanceToSquared(this.lastCueShadowPos);
      const dirDot = this.cueShadowTmpDir.dot(this.lastCueShadowDir);
      if (wasHidden || movedSq > 1e-6 || dirDot < 0.999995) {
        caster.matrix.copy(source.matrixWorld);
        caster.matrixWorldNeedsUpdate = true;
        this.lastCueShadowPos.copy(this.cueShadowTmpPos);
        this.lastCueShadowDir.copy(this.cueShadowTmpDir);
        this.renderer.shadowMap.needsUpdate = true;
      }
    } else if (caster.visible) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    caster.visible = !!source;
  }

  private applyGraphicsSettings(next: GraphicsSettings) {
    const shadowsChanged = this.gfx.shadows !== next.shadows;
    this.gfx = next;
    this.renderer.shadowMap.enabled = next.shadows;
    this.configureTableLighting();
    if (shadowsChanged) {
      // Three.js bakes shadow sampling into each material's shader program,
      // so existing materials must recompile when shadows are toggled live.
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const mat of mats) mat.needsUpdate = true;
      });
    }
    this.qualityScale = 1.0;
    if (!next.particles) {
      for (const p of this.particles) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
      this.particles = [];
    }
    this.applyRendererQuality();
  }

  resize() {
    const parent = this.renderer.domElement.parentElement;
    const w = Math.max(1, Math.round(parent?.clientWidth || window.visualViewport?.width || window.innerWidth));
    const h = Math.max(1, Math.round(parent?.clientHeight || window.visualViewport?.height || window.innerHeight));
    if (w === this.lastViewportW && h === this.lastViewportH) return;
    this.lastViewportW = w;
    this.lastViewportH = h;

    this.applyRendererQuality();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.needsUpdate = true;
  }

  recordFrameDelta(rawDtSec: number, playing = true) {
    if (rawDtSec <= 0 || rawDtSec > 0.25) return;
    this.qualityCooldownSec = Math.max(0, this.qualityCooldownSec - rawDtSec);
    this.frameDtAccum += rawDtSec;
    this.frameSampleCount += 1;
    if (this.frameSampleCount < 36) return;

    const avgDt = this.frameDtAccum / this.frameSampleCount;
    this.rollingFps = Math.round(1 / Math.max(0.001, avgDt));
    this.frameDtAccum = 0;
    this.frameSampleCount = 0;

    if (!this.gfx.adaptiveQuality || this.qualityCooldownSec > 0) return;

    const next = this.autoGraphics.sample(this.gfx, this.rollingFps, avgDt * 36, playing);
    if (next) {
      this.qualityScale = 1;
      this.qualityCooldownSec = 3;
      this.applyGraphicsSettings(next);
      return;
    }
    // Step down smoothly on sustained drops below ~38 FPS (desktop) or ~25 FPS (mobile/low-end 30Hz cap)
    // without turning off shadows, lighting, or cue effects.
    const tier = getDeviceTier();
    const downDt = tier.lowEnd || tier.mobile ? 1 / 25 : 1 / 38;
    const upDt = tier.lowEnd || tier.mobile ? 1 / 29 : 1 / 50;
    const minScale = this.gfx.preset === 'high' ? 0.78 : !this.gfx.antialias ? 0.65 : 0.7;
    if (avgDt > downDt && this.qualityScale > minScale) {
      this.qualityScale = Math.max(minScale, Number((this.qualityScale - 0.08).toFixed(2)));
      this.renderer.setPixelRatio(this.effectivePixelRatio());
      if (this.lastViewportW > 0 && this.lastViewportH > 0) {
        this.renderer.setSize(this.lastViewportW, this.lastViewportH, false);
      }
      this.qualityCooldownSec = 3.0;
    } else if (avgDt < upDt && this.qualityScale < 1.0) {
      this.qualityScale = Math.min(1.0, Number((this.qualityScale + 0.06).toFixed(2)));
      this.renderer.setPixelRatio(this.effectivePixelRatio());
      if (this.lastViewportW > 0 && this.lastViewportH > 0) {
        this.renderer.setSize(this.lastViewportW, this.lastViewportH, false);
      }
      this.qualityCooldownSec = 4.0;
    }
  }

  getRollingFps(): number {
    return this.rollingFps;
  }

  getQualityScale(): number {
    return this.qualityScale;
  }

  render() {
    if (this.gpuSuspended) return;
    this.activeMapGroup?.userData.animate?.(performance.now() / 1000);
    const parent = this.renderer.domElement.parentElement;
    if (parent && (parent.clientWidth !== this.lastViewportW || parent.clientHeight !== this.lastViewportH)) {
      this.resize();
    }
    this.updateCueShadow();
    if (this.bloom) this.bloom.render(this.renderer, this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.unsubscribeGfx?.();
    this.resizeObserver?.disconnect();
    window.visualViewport?.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('orientationchange', this.onOrientationChange);
    this.bloom?.dispose();
    this.cueShadow.geometry.dispose();
    this.cueShadow.material.dispose();
    this.contacts.geometry.dispose();
    this.contacts.material.dispose();
    this.contacts.dispose();
    this.spotLights.forEach(light => light.dispose());
    for (const grp of this.mapGroupCache.values()) {
      this.scene.remove(grp);
      disposeObject3D(grp);
    }
    this.mapGroupCache.clear();
    for (const rt of this.mapEnvCache.values()) {
      rt.dispose();
    }
    this.mapEnvCache.clear();
    this.renderer.dispose();
  }
}
