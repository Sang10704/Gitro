import * as THREE from 'three';
import {
  AssetLoader,
  disposeObject3D,
  poseChampionAvatar,
  setChampionRigCue,
  type ChampionRig,
  type LoadedGameAssets,
} from '../assets/AssetLoader';
import { buildGitroClub } from '../assets/GitroClub';
import { applyTableCloth, buildGitroTable } from '../assets/GitroTables';
import { updateCueEffects } from '../assets/ProceduralCueAndBalls';
import { buildHall } from '../halls/buildHall';
import { halls } from '../halls/layout';
import {
  FIXED_PHYSICS_DT,
  applyCueStrike,
  createInitialBalls,
  createTableSpec,
  stepPhysicsSubstep,
} from '../physics/BilliardsPhysics';
import { computeStandingPosBehindCueBall } from '../physics/TableCollision';
import { cueLine, cueTravel } from '../scene/CueStroke';
import type { BallState, ChampionId, ClothId, CueId, TableSpec } from '../types/game';

declare global {
  interface Window {
    __trailer?: {
      ready: boolean;
      error?: string;
      setupScene: (sceneId: string) => Promise<void>;
      renderAt: (t: number) => void;
    };
  }
}

interface CueShowcaseDef {
  champ: 'streetman' | 'redflame';
  cue: CueId;
  accent: number;
  cloth: ClothId;
  flexStart: number;
  flexSpeed: number;
}

// ONLY the 5 Epic Cues with custom signature character animations (playCueAction / pipePose)
const CUE_SHOWCASE: readonly CueShowcaseDef[] = [
  { champ: 'streetman', cue: 'angler', accent: 0x6dd7c6, cloth: 'gitro_navy', flexStart: 1.15, flexSpeed: 1.65 },
  { champ: 'redflame', cue: 'dongson', accent: 0xe9ac51, cloth: 'gitro_wine', flexStart: 1.45, flexSpeed: 1.55 },
  { champ: 'streetman', cue: 'katana', accent: 0xe11d48, cloth: 'gitro_obsidian', flexStart: 1.10, flexSpeed: 1.75 },
  { champ: 'redflame', cue: 'phonglon', accent: 0xc6d6e5, cloth: 'slate', flexStart: 1.10, flexSpeed: 1.75 },
  { champ: 'streetman', cue: 'recon', accent: 0xb6b18a, cloth: 'emerald', flexStart: 1.25, flexSpeed: 1.60 },
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export async function bootTrailerDirector() {
  document.documentElement.style.background = '#05070a';
  document.body.innerHTML = '';
  document.body.style.margin = '0';
  document.body.style.padding = '0';
  document.body.style.overflow = 'hidden';
  document.body.style.background = '#05070a';

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(1920, 1080, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = '100vw';
  renderer.domElement.style.height = '100vh';
  renderer.domElement.style.display = 'block';
  document.body.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(46, 1920 / 1080, 0.05, 80);

  const loader = new AssetLoader();
  let assets: LoadedGameAssets;
  try {
    // Load ONLY original Gitro characters (streetman & redflame) — zero copyrighted characters.
    assets = await loader.loadAll(renderer, undefined, 'streetman');
    await loader.ensureChampionLoaded('redflame', assets);
  } catch (err) {
    window.__trailer = {
      ready: false,
      error: String(err),
      setupScene: async () => {},
      renderAt: () => {},
    };
    throw err;
  }

  let activeScene: THREE.Scene | null = null;
  let activeCleanup: (() => void) | null = null;
  let activeUpdater: ((t: number) => void) | null = null;

  const clearScene = () => {
    if (activeCleanup) {
      try {
        activeCleanup();
      } catch {
        // ignore
      }
      activeCleanup = null;
    }
    activeScene = null;
    activeUpdater = null;
  };

  function spawnOriginalRig(id: 'streetman' | 'redflame', cueId: CueId): ChampionRig {
    const rig = loader.createChampionRig(
      id,
      assets.championTemplates,
      assets.cueTemplate,
      assets.mixamoData,
      assets.nativeMixamoChampions
    );
    setChampionRigCue(rig, cueId, assets.cueTemplates);
    return rig;
  }

  function buildClubStage(clothId: ClothId, gameMode: 'pool8' | 'pool9' = 'pool8') {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090c12');
    scene.fog = new THREE.FogExp2('#090c12', 0.032);
    scene.environment = assets.envTexture;

    const hemi = new THREE.HemisphereLight(0xfff5e6, 0x1e2536, 0.98);
    const key = new THREE.DirectionalLight(0xfff1d6, 1.9);
    key.position.set(1.8, 5.2, 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 14;
    const d = 3.2;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;

    const rimL = new THREE.PointLight(0x69efff, 1.4, 10);
    rimL.position.set(-2.6, 2.4, -1.8);
    const rimR = new THREE.PointLight(0xffb56b, 1.4, 10);
    rimR.position.set(2.6, 2.2, 1.8);
    const overhead = new THREE.PointLight(0xfff3dd, 2.2, 8.5);
    overhead.position.set(0, 2.35, 0);
    scene.add(hemi, key, rimL, rimR, overhead);

    const room = buildGitroClub();
    scene.add(room);

    const spec: TableSpec = createTableSpec(gameMode);
    const table = buildGitroTable(spec, clothId);
    scene.add(table);

    const balls: BallState[] = createInitialBalls(gameMode, spec);
    const ballMeshes = new Map<number, THREE.Mesh>();
    const ballGroup = new THREE.Group();
    for (const b of balls) {
      const mat = assets.ballMaterials.get(b.id) ?? assets.ballMaterials.get(0)!;
      const mesh = new THREE.Mesh(assets.ballGeometry, mat);
      mesh.scale.setScalar(b.radius);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(b.pos.x, b.pos.y, b.pos.z);
      ballGroup.add(mesh);
      ballMeshes.set(b.id, mesh);
    }
    scene.add(ballGroup);

    const syncBalls = () => {
      for (const b of balls) {
        const m = ballMeshes.get(b.id);
        if (!m) continue;
        m.visible = !b.pocketed;
        m.position.set(b.pos.x, b.pos.y, b.pos.z);
        m.quaternion.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
      }
    };
    syncBalls();

    return {
      scene,
      spec,
      table,
      balls,
      syncBalls,
      lights: { hemi, key, rimL, rimR, overhead },
      cleanup: () => {
        disposeObject3D(room);
        disposeObject3D(table);
        scene.clear();
      },
    };
  }

  async function setupScene(sceneId: string) {
    clearScene();

    // 1. INTRO: Smooth dramatic push-in through Hồng Vân Hall entrance
    if (sceneId === '01_intro') {
      const hall = buildHall(halls[0], assets, undefined, { sharpBoards: true });
      hall.scene.environment = assets.envTexture;
      activeScene = hall.scene;
      activeCleanup = () => hall.dispose();
      camera.fov = 48;
      camera.updateProjectionMatrix();
      activeUpdater = (t) => {
        const u = easeOutCubic(t / 3.9);
        camera.position.set(
          lerp(1.25, 0.0, u),
          lerp(2.05, 1.56, u),
          lerp(11.1, 5.4, u)
        );
        camera.lookAt(lerp(0.15, 0.0, u), lerp(1.15, 1.02, u), lerp(2.0, -3.2, u));
      };
      return;
    }

    // 2. LOBBY: Smooth gentle orbit in Mộc Cảng social hall with Bánh Khả & Quý Ông
    if (sceneId === '02_lobby') {
      const hall = buildHall(halls[2], assets, undefined, { sharpBoards: true });
      hall.scene.environment = assets.envTexture;
      const rig1 = spawnOriginalRig('streetman', 'angler');
      const rig2 = spawnOriginalRig('redflame', 'dongson');
      rig1.root.position.set(-1.35, 0, -1.45);
      rig1.root.rotation.y = 0.65;
      rig2.root.position.set(1.45, 0, 2.05);
      rig2.root.rotation.y = -2.35;
      hall.scene.add(rig1.root, rig2.root);

      activeScene = hall.scene;
      activeCleanup = () => {
        disposeObject3D(rig1.root);
        disposeObject3D(rig2.root);
        hall.dispose();
      };
      camera.fov = 48;
      camera.updateProjectionMatrix();
      let prevT = 0;
      activeUpdater = (t) => {
        const dt = Math.max(1 / 120, Math.min(0.05, t - prevT || 1 / 60));
        prevT = t;
        poseChampionAvatar(rig1, { mode: 'idle', walkSpeed: 0, time: t, dt, showCue: true, matchCarry: true });
        poseChampionAvatar(rig2, { mode: 'idle', walkSpeed: 0, time: t + 1.1, dt, showCue: true, matchCarry: true });
        const u = smoothstep(t / 4.2);
        const angle = lerp(-0.42, 0.32, u);
        const radius = lerp(6.8, 5.7, u);
        camera.position.set(
          Math.sin(angle) * radius,
          lerp(2.25, 1.78, u),
          Math.cos(angle) * radius + 0.5
        );
        camera.lookAt(lerp(-0.3, 0.25, u), 1.06, lerp(0.4, -0.3, u));
      };
      return;
    }

    // 3. TABLES: Orbit 3 distinct table styles synced to beats (Classic -> Neon -> Casual)
    if (sceneId === '03_tables') {
      const stage = buildClubStage('gitro_navy', 'pool8');
      activeScene = stage.scene;
      activeCleanup = stage.cleanup;
      camera.fov = 42;
      camera.updateProjectionMatrix();
      let currentStyle = -1;
      activeUpdater = (t) => {
        const styleIdx = t < 1.65 ? 0 : t < 3.30 ? 1 : 2;
        if (styleIdx !== currentStyle) {
          currentStyle = styleIdx;
          if (styleIdx === 0) {
            applyTableCloth(stage.table, 'gitro_navy');
            stage.lights.rimL.color.setHex(0xffd08a);
            stage.lights.rimR.color.setHex(0xffb56b);
            stage.lights.rimL.intensity = 1.4;
            stage.lights.rimR.intensity = 1.4;
            stage.lights.overhead.color.setHex(0xfff3dd);
          } else if (styleIdx === 1) {
            applyTableCloth(stage.table, 'gitro_obsidian');
            stage.lights.rimL.color.setHex(0x00f0ff);
            stage.lights.rimR.color.setHex(0xff2e97);
            stage.lights.rimL.intensity = 3.8;
            stage.lights.rimR.intensity = 3.6;
            stage.lights.overhead.color.setHex(0xd6f6ff);
          } else {
            applyTableCloth(stage.table, 'gitro_wine');
            stage.lights.rimL.color.setHex(0xffc978);
            stage.lights.rimR.color.setHex(0x6dd7c6);
            stage.lights.rimL.intensity = 1.8;
            stage.lights.rimR.intensity = 1.6;
            stage.lights.overhead.color.setHex(0xfff0d9);
          }
        }
        const u = t / 5.1;
        const angle = lerp(-0.78, 1.18, smoothstep(u));
        const r = lerp(2.48, 2.18, Math.sin(u * Math.PI));
        camera.position.set(Math.sin(angle) * r, lerp(1.88, 1.54, Math.sin(u * Math.PI)), Math.cos(angle) * r);
        camera.lookAt(0, stage.spec.bedY + 0.04, 0);
      };
      return;
    }

    // 4. EPIC CUE SHOWCASE (04_cue_0 .. 04_cue_4):
    // ONLY the 5 Epic Cues with custom signature animations (`cue_flex` locked to right hand -> ZERO floating cue!)
    if (sceneId.startsWith('04_cue_')) {
      const idx = Math.max(0, Math.min(CUE_SHOWCASE.length - 1, Number(sceneId.slice(7)) || 0));
      const cfg = CUE_SHOWCASE[idx];
      const stage = buildClubStage(cfg.cloth, 'pool8');
      stage.lights.rimL.color.setHex(cfg.accent);
      stage.lights.rimL.intensity = 3.6;
      stage.lights.rimR.color.setHex(0xffe0b2);
      stage.lights.rimR.intensity = 2.0;

      const rig = spawnOriginalRig(cfg.champ, cfg.cue);
      const standX = -1.62;
      const standZ = 0.0;
      rig.root.position.set(standX, 0, standZ);
      // Face +X toward the table & camera (character local forward is -Z -> yaw = -PI/2 faces +X)
      rig.root.rotation.y = -Math.PI / 2 + (idx % 2 === 0 ? 0.16 : -0.16);
      stage.scene.add(rig.root);

      activeScene = stage.scene;
      activeCleanup = () => {
        disposeObject3D(rig.root);
        stage.cleanup();
      };
      camera.fov = 36;
      camera.updateProjectionMatrix();

      let prevT = 0;
      activeUpdater = (t) => {
        const dt = Math.max(1 / 120, Math.min(0.05, t - prevT || 1 / 60));
        prevT = t;
        const u = clamp01(t / 1.35);
        const flexT = cfg.flexStart + t * cfg.flexSpeed;
        poseChampionAvatar(rig, {
          mode: 'idle',
          walkSpeed: 0,
          time: t + idx * 0.5,
          dt,
          showCue: true,
          wardrobe: true,
          emote: { id: 'cue_flex', time: flexT, progress: clamp01(flexT / 6.4) },
        });
        updateCueEffects(rig.cueSlot.children[0], cfg.cue, t * 1000, false, 0, 0);

        // Heroic front 3/4 medium-closeup showcasing both the character & their custom animated cue in-hand
        const sideSign = idx % 2 === 0 ? 1 : -1;
        camera.position.set(
          lerp(standX + 1.95, standX + 1.62, easeOutCubic(u)),
          lerp(1.22, 1.34, smoothstep(u)),
          standZ + sideSign * lerp(0.86, 0.54, easeOutCubic(u))
        );
        camera.lookAt(standX + 0.08, 1.24, standZ);
      };
      return;
    }

    // 5. RANKED MODE: Real 8-ball break shot with FULL 2-hand worldCue IK (ZERO floating cue!)
    if (sceneId === '05_ranked') {
      const stage = buildClubStage('gitro_navy', 'pool8');
      stage.lights.rimL.color.setHex(0xfb7185);
      stage.lights.rimL.intensity = 2.6;
      stage.lights.rimR.color.setHex(0x38bdf8);
      stage.lights.rimR.intensity = 2.4;

      const rig = spawnOriginalRig('redflame', 'katana');
      const cueBall = stage.balls.find((b) => b.id === 0)!;
      const aimAngle = 0.008;
      const stand = computeStandingPosBehindCueBall(cueBall.pos, aimAngle, stage.spec);
      rig.root.position.set(stand.x, 0, stand.z);
      rig.root.rotation.y = stand.yaw;
      stage.scene.add(rig.root);

      activeScene = stage.scene;
      activeCleanup = () => {
        disposeObject3D(rig.root);
        stage.cleanup();
      };
      camera.fov = 44;
      camera.updateProjectionMatrix();

      // Cue ball anchor saved before impact so worldCue IK stays rock-solid through the stroke
      const anchorPos = { x: cueBall.pos.x, y: cueBall.pos.y, z: cueBall.pos.z };
      const impactTime = 0.85;
      let struck = false;
      let simTime = 0;
      let prevT = 0;

      activeUpdater = (t) => {
        const dt = Math.max(1 / 120, Math.min(0.05, t - prevT || 1 / 60));
        prevT = t;

        if (!struck && t >= impactTime) {
          struck = true;
          applyCueStrike(stage.balls, stage.spec, {
            cueBallId: 0,
            aimAngle,
            power: 0.96,
            tipOffsetX: 0.0,
            tipOffsetY: 0.14,
            elevationDeg: 4,
            chalked: true,
            autoChalk: true,
          });
        }
        if (struck) {
          const targetSim = t - impactTime;
          while (simTime + FIXED_PHYSICS_DT <= targetSim) {
            stepPhysicsSubstep(stage.balls, stage.spec);
            simTime += FIXED_PHYSICS_DT;
          }
          stage.syncBalls();
        }

        const pull = t < impactTime ? smoothstep(t / (impactTime * 0.86)) * 0.9 : 0;
        const thrust =
          t >= impactTime
            ? clamp01((t - impactTime) / 0.10) * Math.max(0, 1 - (t - impactTime - 0.16) * 1.4)
            : 0;
        const inStroke = t < impactTime + 0.55;
        const wCue = inStroke
          ? cueLine(
              { pos: anchorPos, radius: cueBall.radius },
              { aimAngle, elevationDeg: 4, tipOffsetX: 0, tipOffsetY: 0.14 },
              cueTravel(pull, thrust)
            )
          : null;

        poseChampionAvatar(rig, {
          mode: inStroke ? 'aim' : 'idle',
          walkSpeed: 0,
          time: t,
          dt,
          pullback: pull,
          strikeThrust: thrust,
          elevationDeg: 4,
          showCue: true,
          worldCue: wCue,
        });

        // Dramatic low angle showing Quý Ông gripping cue & breaking, then gliding smoothly over the explosion
        if (t < impactTime) {
          const u = smoothstep(t / impactTime);
          camera.position.set(
            lerp(anchorPos.x + 0.95, anchorPos.x + 0.62, u),
            lerp(stage.spec.bedY + 0.36, stage.spec.bedY + 0.28, u),
            lerp(0.78, 0.56, u)
          );
          camera.lookAt(lerp(anchorPos.x - 0.28, anchorPos.x + 0.15, u), stage.spec.bedY + 0.18, 0);
        } else {
          const u = easeOutCubic((t - impactTime) / 4.2);
          camera.position.set(
            lerp(anchorPos.x + 0.62, 0.28, u),
            lerp(stage.spec.bedY + 0.28, stage.spec.bedY + 1.46, u),
            lerp(0.56, 2.08, u)
          );
          camera.lookAt(lerp(anchorPos.x + 0.15, 0.10, u), stage.spec.bedY + 0.03, 0);
        }
      };
      return;
    }

    // 6. OUTRO: Slow, majestic, unhurried crane pull-back in Mộc Cảng VIP hall (NEVER rushed!)
    if (sceneId === '06_outro') {
      const hall = buildHall(halls[2], assets, undefined, { sharpBoards: true });
      hall.scene.environment = assets.envTexture;
      const rig1 = spawnOriginalRig('streetman', 'angler');
      const rig2 = spawnOriginalRig('redflame', 'katana');
      rig1.root.position.set(-1.55, 0, -1.6);
      rig1.root.rotation.y = 0.65;
      rig2.root.position.set(1.55, 0, -1.6);
      rig2.root.rotation.y = -0.65;
      hall.scene.add(rig1.root, rig2.root);

      activeScene = hall.scene;
      activeCleanup = () => {
        disposeObject3D(rig1.root);
        disposeObject3D(rig2.root);
        hall.dispose();
      };
      camera.fov = 48;
      camera.updateProjectionMatrix();
      let prevT = 0;
      activeUpdater = (t) => {
        const dt = Math.max(1 / 120, Math.min(0.05, t - prevT || 1 / 60));
        prevT = t;
        poseChampionAvatar(rig1, { mode: 'idle', walkSpeed: 0, time: t, dt, showCue: true, matchCarry: true });
        poseChampionAvatar(rig2, { mode: 'idle', walkSpeed: 0, time: t + 0.9, dt, showCue: true, matchCarry: true });
        // Gentle, slow 1.35m pull-back over 4.7s so it feels calm, cinematic & luxurious
        const u = easeOutCubic(t / 4.7);
        camera.position.set(
          lerp(-0.18, 0.0, u),
          lerp(1.62, 2.18, u),
          lerp(2.45, 3.80, u)
        );
        camera.lookAt(0, lerp(1.06, 1.02, u), -1.85);
      };
      return;
    }
  }

  window.__trailer = {
    ready: true,
    setupScene,
    renderAt: (t: number) => {
      if (!activeScene || !activeUpdater) return;
      activeUpdater(t);
      renderer.render(activeScene, camera);
    },
  };
}
