import * as THREE from 'three';
import {
  AssetLoader,
  poseChampionAvatar,
  type ChampionRig,
  type LoadedGameAssets,
} from '../assets/AssetLoader';
import type { ActiveEmotePose } from '../assets/MixamoRetargeter';
import { computeAimPreview } from '../physics/BilliardsPhysics';
import {
  clampAvatarPosition,
  computeStandingPosBehindCueBall,
} from '../physics/TableCollision';
import type {
  AssistLevel,
  BallState,
  CameraMode,
  ChampionId,
  GameMode,
  RemoteAvatarState,
  ShotParams,
  TableSpec,
} from '../types/game';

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

  // First-person / Aiming Cue Stick Rig
  private aimCueGroup = new THREE.Group();
  private aimCueMesh: THREE.Group | null = null;
  private aimTipGlow!: THREE.Mesh;

  // Aiming visual guides
  private guideGroup = new THREE.Group();
  private cueLine!: THREE.Line;
  private targetLine!: THREE.Line;
  private deflectLine!: THREE.Line;
  private ghostSphere!: THREE.Mesh;
  private placementRing!: THREE.Mesh;

  // Player & Opponent LoL Champion Avatars
  private p1Rig: ChampionRig | null = null;
  private p2Rig: ChampionRig | null = null;
  private p1Id: ChampionId = 'ekko';
  private p2Id: ChampionId = 'braum';

  // Table lamp prop
  private overheadLampGroup = new THREE.Group();
  private particles: ChalkParticle[] = [];
  private particleGeo = new THREE.SphereGeometry(0.0045, 6, 6);

  // Camera smoothing state
  private camTargetPos = new THREE.Vector3(0, 1.65, 2.4);
  private camTargetLook = new THREE.Vector3(0, 0.85, 0);
  private camInitialized = false;

  // Preallocated raycasting helpers (0 heap allocations)
  private raycaster = new THREE.Raycaster();
  private rayNdc = new THREE.Vector2();
  private bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
  private rayHit = new THREE.Vector3();

  // Viewport tracking for reliable Mobile portrait <-> landscape resizing
  private lastViewportW = 0;
  private lastViewportH = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const rawDpr = window.devicePixelRatio || 1;
    const maxDpr = window.innerWidth > 1280 ? 1.15 : 1.25;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: rawDpr <= 1.25,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(rawDpr, maxDpr));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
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

    this.scene.add(this.tableGroup);
    this.scene.add(this.ballsGroup);
    this.scene.add(this.chalkPropsGroup);
    this.scene.add(this.aimCueGroup);
    this.scene.add(this.guideGroup);
  }

  private setupLights() {
    const hemi = new THREE.HemisphereLight('#dce7ff', '#3a2419', 1.15);
    this.scene.add(hemi);

    // Dual overhead billiard table lights (1 primary shadow caster to keep 60fps smooth!)
    for (const lx of [-0.68, 0.68]) {
      const spot = new THREE.SpotLight('#fff3d6', 14.5, 9, Math.PI / 3.1, 0.48, 1.4);
      spot.position.set(lx, 2.38, 0);
      spot.target.position.set(lx * 0.65, 0.8, 0);
      if (lx < 0) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(512, 512);
        spot.shadow.bias = -0.0005;
      }
      this.scene.add(spot);
      this.scene.add(spot.target);
    }

    // Room ambient fill so LoL champions walking around the room are clearly lit
    const roomFill1 = new THREE.PointLight('#ffdca8', 6.5, 16, 1.3);
    roomFill1.position.set(0, 2.55, 2.4);
    this.scene.add(roomFill1);

    const roomFill2 = new THREE.PointLight('#a5c4ff', 5.2, 16, 1.3);
    roomFill2.position.set(0, 2.55, -2.4);
    this.scene.add(roomFill2);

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
    const bulbMat = new THREE.MeshBasicMaterial({ color: '#fff7d6' });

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
      new THREE.RingGeometry(0.032, 0.045, 28),
      new THREE.MeshBasicMaterial({
        color: '#34d399',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.placementRing.rotation.x = -Math.PI / 2;
    this.placementRing.visible = false;

    this.guideGroup.add(this.cueLine, this.targetLine, this.deflectLine, this.ghostSphere, this.placementRing);
  }

  async init(
    onProgress?: (pct: number, label: string) => void,
    initialChampion: ChampionId = 'ekko'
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
    const partnerChamp: ChampionId = initialChampion === 'braum' ? 'ekko' : 'braum';
    this.setChampions(initialChampion, partnerChamp);
    this.loader.preloadOtherChampions(this.assets, initialChampion);
    return this.assets;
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

  setTableMode(mode: GameMode) {
    this.tableGroup.clear();
    this.chalkPropsGroup.clear();

    const isCarom = mode === 'carom3c' || mode === 'libre';
    const tableObj = isCarom ? this.assets.caromTable : this.assets.poolTable;
    this.tableGroup.add(tableObj);

    if (isCarom) {
      const balk = tableObj.getObjectByName('libre_balklines');
      if (balk) balk.visible = mode === 'libre';
    }

    // Place Wolfenstein II Pool Chalk cubes on table rail corners
    const railX = isCarom ? 1.48 : 1.33;
    const railZ = isCarom ? 0.77 : 0.69;
    const railY = isCarom ? 0.855 : 0.852;
    const placements: [number, number, number][] = [
      [-railX, railZ, 0.35],
      [railX, -railZ, -0.5],
    ];
    for (const [x, z, rot] of placements) {
      const ch = this.assets.chalkTemplate.clone();
      ch.position.set(x, railY, z);
      ch.rotation.y = rot;
      this.chalkPropsGroup.add(ch);
    }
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

    const debugRig =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debugRig') === '1';
    if (debugRig) {
      this.p1SkelHelper = new THREE.SkeletonHelper(this.p1Rig.modelHolder);
      this.p2SkelHelper = new THREE.SkeletonHelper(this.p2Rig.modelHolder);
      this.scene.add(this.p1SkelHelper, this.p2SkelHelper);
    }
  }

  syncBalls(balls: BallState[], spec: TableSpec) {
    const aliveIds = new Set(balls.map((b) => b.id));
    for (const [id, mesh] of this.ballMeshes.entries()) {
      if (!aliveIds.has(id)) {
        this.ballsGroup.remove(mesh);
        this.ballMeshes.delete(id);
      }
    }

    for (const b of balls) {
      const matKey = b.kind === 'caromWhite' ? 100 : b.id;
      const mat = this.assets.ballMaterials.get(matKey) || this.assets.ballMaterials.get(0)!;
      let mesh = this.ballMeshes.get(b.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.assets.ballGeometry, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        this.ballsGroup.add(mesh);
        this.ballMeshes.set(b.id, mesh);
      } else if (mesh.material !== mat) {
        mesh.material = mat;
      }
      mesh.scale.setScalar(b.radius);
      mesh.visible = !(b.pocketed && b.pos.y <= spec.bedY - 0.11);
      mesh.position.set(b.pos.x, b.pos.y, b.pos.z);
      mesh.quaternion.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
    }
  }

  spawnChalkPuff(x: number, y: number, z: number, colorHex = '#38bdf8', count = 14) {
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
    placementPos: { x: number; z: number; valid: boolean } | null
  ) {
    this.placementRing.visible = ballInHand && placementPos !== null;
    if (ballInHand && placementPos) {
      this.placementRing.position.set(placementPos.x, spec.bedY + 0.004, placementPos.z);
      (this.placementRing.material as THREE.MeshBasicMaterial).color.set(
        placementPos.valid ? '#34d399' : '#ef4444'
      );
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
    pullbackDistance: number
  ) {
    this.aimCueGroup.visible = visible && !!cueBall && !cueBall.pocketed;
    if (!this.aimCueGroup.visible || !cueBall) return;

    const dirX = Math.cos(params.aimAngle);
    const dirZ = Math.sin(params.aimAngle);
    const rightX = -dirZ;
    const rightZ = dirX;

    // Offset tip contact point on cue ball surface
    const R = cueBall.radius;
    const contactLat = params.tipOffsetX * R * 0.72;
    const contactVert = params.tipOffsetY * R * 0.72;
    const gap = 0.022 + pullbackDistance;

    const tipX = cueBall.pos.x - dirX * (R + gap) + rightX * contactLat;
    const tipY = cueBall.pos.y + contactVert;
    const tipZ = cueBall.pos.z - dirZ * (R + gap) + rightZ * contactLat;

    this.aimCueGroup.position.set(tipX, tipY, tipZ);
    // Cue mesh extends along local +Z from tip (0,0,0) to butt (+1.47)
    // Point -Z along (dirX, 0, dirZ) => yaw = atan2(-dirX, -dirZ)
    const yaw = Math.atan2(-dirX, -dirZ);
    const elevRad = (params.elevationDeg * Math.PI) / 180;
    this.aimCueGroup.rotation.order = 'YXZ';
    this.aimCueGroup.rotation.set(-elevRad, yaw, 0);

    (this.aimTipGlow.material as THREE.MeshBasicMaterial).color.set('#38bdf8');
  }

  updateChampions(opts: {
    activeIndex: 0 | 1;
    localPlayerIndex: 0 | 1;
    cameraMode: CameraMode;
    thirdPerson: boolean;
    spec: TableSpec;
    localWalkPos: { x: number; z: number; yaw: number; speed: number };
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
      x: number;
      z: number;
      yaw: number;
      speed: number;
      mode: 'idle' | 'walk' | 'aim';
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

    const localRig = localPlayerIndex === 0 ? this.p1Rig : this.p2Rig;
    const oppRig = localPlayerIndex === 0 ? this.p2Rig : this.p1Rig;

    if (localRig) {
      if (thirdPerson) {
        localRig.root.visible = true;
        if (cameraMode === 'aim' && localAim.isAiming) {
          const stand = computeStandingPosBehindCueBall(
            localAim.cueBallPos,
            localAim.aimAngle,
            spec,
            showOpponent ? { x: opponentState.x, z: opponentState.z } : null
          );
          localRig.root.position.set(stand.x, 0, stand.z);
          localRig.root.rotation.y = stand.yaw;

          let worldCue: { tipWorld: THREE.Vector3; buttDirWorld: THREE.Vector3 } | null = null;
          if (this.aimCueGroup.visible) {
            this.aimCueGroup.updateMatrixWorld(true);
            const tipWorld = this.aimCueGroup.position.clone();
            const buttDirWorld = new THREE.Vector3(0, 0, 1)
              .applyQuaternion(this.aimCueGroup.quaternion)
              .normalize();
            worldCue = { tipWorld, buttDirWorld };
          }

          poseChampionAvatar(localRig, {
            mode: 'aim',
            walkSpeed: 0,
            time,
            dt,
            pullback: localAim.pullback,
            strikeThrust: localAim.strikeThrust,
            elevationDeg: localAim.elevationDeg,
            // Aiming cue is already rendered by this.aimCueGroup; avoid double cue sticks
            showCue: false,
            worldCue,
          });
        } else {
          const safe = clampAvatarPosition(localWalkPos.x, localWalkPos.z, spec, {
            otherPos: showOpponent ? { x: opponentState.x, z: opponentState.z } : null,
          });
          localRig.root.position.set(safe.x, 0, safe.z);
          localRig.root.rotation.y = localWalkPos.yaw;
          poseChampionAvatar(localRig, {
            mode: localWalkPos.speed > 0.08 ? 'walk' : 'idle',
            walkSpeed: localWalkPos.speed,
            time,
            dt,
            pullback: 0,
            strikeThrust: 0,
            elevationDeg: 5,
            showCue: true,
            emote: localEmote,
          });
        }
      } else {
        // First-Person: keep own avatar hidden so it never blocks camera sightline
        localRig.root.visible = false;
      }
    }

    if (oppRig) {
      oppRig.root.visible = showOpponent;
      if (showOpponent) {
        const oppSafe = clampAvatarPosition(opponentState.x, opponentState.z, spec);
        oppRig.root.position.set(oppSafe.x, 0, oppSafe.z);
        oppRig.root.rotation.y = opponentState.yaw;
        poseChampionAvatar(oppRig, {
          mode: opponentState.mode,
          walkSpeed: opponentState.speed,
          time,
          dt,
          pullback: opponentState.pullback,
          strikeThrust: opponentState.strikeThrust,
          elevationDeg: opponentState.elevationDeg,
          showCue: true,
          emote: opponentState.emote ?? null,
        });
      }
    }
  }

  snapCamera() {
    this.camInitialized = false;
  }

  updateCamera(opts: {
    cameraMode: CameraMode;
    thirdPerson: boolean;
    walkPos: { x: number; z: number; yaw: number; pitch: number; speed: number };
    eyeHeight: number;
    anchorBallPos: { x: number; y: number; z: number };
    aimAngle: number;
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
      walkPos,
      eyeHeight,
      anchorBallPos,
      aimAngle,
      elevationDeg,
      crouchedLow,
      peekUp,
      isSimulating,
      spec,
      time,
      dt,
    } = opts;

    const dirX = Math.cos(aimAngle);
    const dirZ = Math.sin(aimAngle);

    if (cameraMode === 'walk') {
      const forwardX = -Math.sin(walkPos.yaw) * Math.cos(walkPos.pitch);
      const forwardY = Math.sin(walkPos.pitch);
      const forwardZ = -Math.cos(walkPos.yaw) * Math.cos(walkPos.pitch);
      const standEye = Math.max(1.52, eyeHeight);

      if (thirdPerson) {
        // Over-the-shoulder Third-Person follow behind walking champion
        const camBack = 1.85;
        const cx = Math.max(-4.75, Math.min(4.75, walkPos.x - forwardX * camBack));
        const cz = Math.max(-3.45, Math.min(3.45, walkPos.z - forwardZ * camBack));
        this.camTargetPos.set(cx, 1.82 - walkPos.pitch * 0.45, cz);
        this.camTargetLook.set(
          walkPos.x + forwardX * 2.2,
          1.12 + forwardY * 1.4,
          walkPos.z + forwardZ * 2.2
        );
      } else {
        // First-Person Walking Camera at player's eye height with subtle stride bob
        const bobY =
          walkPos.speed > 0.08
            ? Math.sin(time * 8.5 * 2) * 0.016 * Math.min(1, walkPos.speed / 2.1)
            : 0;
        this.camTargetPos.set(walkPos.x, standEye + bobY, walkPos.z);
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
        const camX = Math.max(-4.65, Math.min(4.65, stand.x - dirX * (thirdPerson ? 1.35 : 0.95)));
        const camZ = Math.max(-3.35, Math.min(3.35, stand.z - dirZ * (thirdPerson ? 1.35 : 0.95)));
        this.camTargetPos.set(camX, thirdPerson ? 2.18 : 2.02, camZ);
        this.camTargetLook.set(0, spec.bedY + 0.03, 0);
      } else if (thirdPerson) {
        // Third-Person over-shoulder aiming camera: clearly shows full champion stance, bridge hand, & cue stroke!
        const rightX = -dirZ;
        const rightZ = dirX;
        const camX = Math.max(-4.75, Math.min(4.75, stand.x - dirX * 1.38 + rightX * 0.34));
        const camZ = Math.max(-3.45, Math.min(3.45, stand.z - dirZ * 1.38 + rightZ * 0.34));
        this.camTargetPos.set(camX, crouchedLow ? 1.36 : 1.56, camZ);
        this.camTargetLook.set(
          anchorBallPos.x + dirX * 0.55,
          anchorBallPos.y + 0.06,
          anchorBallPos.z + dirZ * 0.55
        );
      } else {
        // First-Person Aiming Camera anchored to the stationary pre-shot position (eyes right above cue!)
        const elevBoost = Math.max(0, (elevationDeg - 5) * 0.011);
        const backDist = crouchedLow ? 0.82 : peekUp ? 1.28 : 0.98;
        const heightOffset = crouchedLow ? 0.14 : peekUp ? 0.62 : 0.24;
        this.camTargetPos.set(
          anchorBallPos.x - dirX * backDist,
          anchorBallPos.y + heightOffset + elevBoost,
          anchorBallPos.z - dirZ * backDist
        );
        this.camTargetLook.set(
          anchorBallPos.x + dirX * (peekUp ? 1.2 : 0.85),
          anchorBallPos.y + (peekUp ? -0.04 : 0.015),
          anchorBallPos.z + dirZ * (peekUp ? 1.2 : 0.85)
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

    const dampSpeed = cameraMode === 'walk' ? 14 : isSimulating ? 5.5 : 8;
    const lerpAlpha = 1 - Math.exp(-dampSpeed * dt);
    this.camera.position.lerp(this.camTargetPos, lerpAlpha);
    // Smooth look target
    if (!this.camera.userData.currentLook) {
      this.camera.userData.currentLook = this.camTargetLook.clone();
    }
    const currentLook = this.camera.userData.currentLook as THREE.Vector3;
    currentLook.lerp(this.camTargetLook, lerpAlpha);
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

  resize() {
    const parent = this.renderer.domElement.parentElement;
    const w = Math.max(1, Math.round(parent?.clientWidth || window.visualViewport?.width || window.innerWidth));
    const h = Math.max(1, Math.round(parent?.clientHeight || window.visualViewport?.height || window.innerHeight));
    if (w === this.lastViewportW && h === this.lastViewportH) return;
    this.lastViewportW = w;
    this.lastViewportH = h;

    const rawDpr = window.devicePixelRatio || 1;
    const maxDpr = w > 1280 ? 1.15 : 1.25;
    this.renderer.setPixelRatio(Math.min(rawDpr, maxDpr));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  render() {
    const parent = this.renderer.domElement.parentElement;
    if (parent && (parent.clientWidth !== this.lastViewportW || parent.clientHeight !== this.lastViewportH)) {
      this.resize();
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.resizeObserver?.disconnect();
    window.visualViewport?.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('orientationchange', this.onOrientationChange);
    this.renderer.dispose();
  }
}
