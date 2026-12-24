import * as THREE from 'three';
import { buildGitroClub } from '../assets/GitroClub';
import { buildGitroTable } from '../assets/GitroTables';
import {
  buildGitroChalkCube,
  buildProceduralCueTemplates,
  buildTournamentBalls,
  updateCueEffects,
} from '../assets/ProceduralCueAndBalls';
import {
  FIXED_PHYSICS_DT,
  applyCueStrike,
  computeAimPreview,
  createInitialBalls,
  createTableSpec,
  stepPhysicsSubstep,
} from '../physics/BilliardsPhysics';
import { cueLine as computeCueLine, cueTravel } from '../scene/CueStroke';
import type { BallState, TableSpec } from '../types/game';

declare global {
  interface Window {
    __guideCapture?: {
      ready: boolean;
      error?: string;
      setupScene: (sceneId: string) => Promise<void>;
      renderAt: (t: number) => void;
    };
  }
}

const W = 720;
const H = 406;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function makeSimpleEnvTexture(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#131b26');
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.1, 3.2) });
  const panel1 = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 1.4), lampMat);
  panel1.position.set(0, 3.2, 0);
  panel1.rotation.x = Math.PI / 2;
  envScene.add(panel1);
  const wall1 = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 4),
    new THREE.MeshBasicMaterial({ color: '#2b1e17' })
  );
  wall1.position.set(0, 1.5, -5);
  envScene.add(wall1);
  const wall2 = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 4),
    new THREE.MeshBasicMaterial({ color: '#1b263b' })
  );
  wall2.position.set(0, 1.5, 5);
  wall2.rotation.y = Math.PI;
  envScene.add(wall2);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

function makeLine(color: string, opacity: number, maxVerts = 24): THREE.Line {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3));
  geo.setDrawRange(0, 0);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  return line;
}

function setLinePts(line: THREE.Line, pts: Array<{ x: number; y: number; z: number }>) {
  const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
  const count = Math.min(attr.count, pts.length);
  for (let i = 0; i < count; i++) attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
  attr.needsUpdate = true;
  line.geometry.setDrawRange(0, count);
}

function buildChalkCube(): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.025, 0.025),
    new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.72, metalness: 0.04 })
  );
  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.002, 20),
    new THREE.MeshStandardMaterial({ color: '#3b82f6', roughness: 0.92 })
  );
  top.position.y = 0.0125;
  const paper = new THREE.Mesh(
    new THREE.BoxGeometry(0.0262, 0.016, 0.0262),
    new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.85 })
  );
  paper.position.y = -0.004;
  g.add(base, paper, top);
  return g;
}

export async function bootGuideCaptureDirector() {
  document.documentElement.style.background = '#05070a';
  document.body.innerHTML = '';
  document.body.style.margin = '0';
  document.body.style.overflow = 'hidden';
  document.body.style.background = '#05070a';

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = `${W}px`;
  renderer.domElement.style.height = `${H}px`;
  renderer.domElement.style.display = 'block';
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0f1a');
  scene.fog = new THREE.FogExp2('#0c0f1a', 0.032);

  const camera = new THREE.PerspectiveCamera(42, W / H, 0.04, 50);

  const envTex = makeSimpleEnvTexture(renderer);
  scene.environment = envTex;

  const hemi = new THREE.HemisphereLight('#dce7ff', '#3a2419', 1.25);
  scene.add(hemi);

  const spot = new THREE.SpotLight('#fff3d6', 18, 12, Math.PI * 0.42, 0.55, 1.35);
  spot.position.set(0, 2.75, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0004;
  scene.add(spot);

  const fill1 = new THREE.DirectionalLight('#ffdca8', 1.45);
  fill1.position.set(-3.2, 2.8, 2.6);
  scene.add(fill1);

  const fill2 = new THREE.DirectionalLight('#a5c4ff', 1.15);
  fill2.position.set(3.2, 2.2, -2.8);
  scene.add(fill2);

  const spec: TableSpec = createTableSpec('pool8');
  const club = buildGitroClub();
  scene.add(club);

  const table = buildGitroTable(spec, 'gitro_navy');
  scene.add(table);

  const { ballGeometry, ballMaterials } = buildTournamentBalls(envTex);
  const ballMeshes = new Map<number, THREE.Mesh>();
  const ballShadows = new Map<number, THREE.Mesh>();
  const shadowGeo = new THREE.CircleGeometry(spec.ballRadius * 1.18, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#02060a',
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });

  const makeBallVisual = (id: number) => {
    const mat = ballMaterials.get(id) ?? ballMaterials.get(1)!;
    const mesh = new THREE.Mesh(ballGeometry, mat);
    mesh.scale.setScalar(spec.ballRadius);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    scene.add(mesh);
    ballMeshes.set(id, mesh);

    const sh = new THREE.Mesh(shadowGeo, shadowMat);
    sh.visible = false;
    scene.add(sh);
    ballShadows.set(id, sh);
  };
  for (let id = 0; id <= 15; id++) makeBallVisual(id);

  const cueTemplates = buildProceduralCueTemplates(envTex);
  const cueHolder = new THREE.Group();
  const cueModel = cueTemplates.classic.clone(true);
  cueHolder.add(cueModel);
  scene.add(cueHolder);

  const cueLine = makeLine('#f8fafc', 0.9, 24);
  const targetLine = makeLine('#f4d395', 0.9, 24);
  const deflectLine = makeLine('#7dd3fc', 0.78, 24);
  scene.add(cueLine, targetLine, deflectLine);

  const ghostSphere = new THREE.Mesh(
    new THREE.SphereGeometry(spec.ballRadius, 20, 14),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, wireframe: true })
  );
  ghostSphere.visible = false;
  scene.add(ghostSphere);

  const placeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.036, 0.052, 36),
    new THREE.MeshBasicMaterial({ color: '#34d399', side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
  );
  placeRing.rotation.x = -Math.PI / 2;
  placeRing.visible = false;
  scene.add(placeRing);

  const headString = makeLine('#f4d395', 0.65, 2);
  scene.add(headString);

  const chalkCube = buildGitroChalkCube(envTex);
  chalkCube.scale.setScalar(1.25);
  chalkCube.visible = false;
  scene.add(chalkCube);

  const spinIndicator = new THREE.Mesh(
    new THREE.SphereGeometry(0.0046, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#ef4444' })
  );
  spinIndicator.visible = false;
  scene.add(spinIndicator);

  const zAxis = new THREE.Vector3(0, 0, 1);

  const syncBalls = (balls: BallState[]) => {
    for (let id = 0; id <= 15; id++) {
      const m = ballMeshes.get(id)!;
      const sh = ballShadows.get(id)!;
      const b = balls.find((x) => x.id === id);
      if (!b || (b.pocketed && b.pos.y < spec.bedY - 0.12)) {
        m.visible = false;
        sh.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(b.pos.x, b.pos.y, b.pos.z);
      m.quaternion.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);
      if (!b.pocketed) {
        sh.visible = true;
        const h = Math.max(0, b.pos.y - (spec.bedY + b.radius));
        sh.position.set(b.pos.x, spec.bedY + 0.0012, b.pos.z);
        sh.scale.setScalar(Math.max(0.5, 1 - h * 1.4));
      } else {
        sh.visible = false;
      }
    }
  };

  const resetOverlays = () => {
    cueHolder.visible = false;
    cueLine.visible = false;
    targetLine.visible = false;
    deflectLine.visible = false;
    ghostSphere.visible = false;
    placeRing.visible = false;
    headString.visible = false;
    chalkCube.visible = false;
    spinIndicator.visible = false;
  };

  const placeCue = (
    cuePos: { x: number; y: number; z: number },
    aimAngle: number,
    elevDeg: number,
    tipX: number,
    tipY: number,
    pull: number,
    thrust: number
  ) => {
    const travel = cueTravel(pull, thrust);
    const line = computeCueLine(
      { pos: cuePos, radius: spec.ballRadius },
      { aimAngle, elevationDeg: elevDeg, tipOffsetX: tipX, tipOffsetY: tipY },
      travel
    );
    cueHolder.visible = true;
    cueHolder.position.copy(line.tipWorld);
    cueHolder.quaternion.setFromUnitVectors(zAxis, line.buttDirWorld);
    updateCueEffects(cueModel, 'classic', performance.now(), false, pull, thrust);
  };

  const drawAimGuides = (balls: BallState[], aimAngle: number, elevDeg = 5, tipX = 0, tipY = 0) => {
    const preview = computeAimPreview(
      balls,
      spec,
      {
        cueBallId: 0,
        aimAngle,
        power: 0.62,
        tipOffsetX: tipX,
        tipOffsetY: tipY,
        elevationDeg: elevDeg,
        chalked: true,
        autoChalk: true,
      },
      true
    );
    const ly = spec.bedY + spec.ballRadius;
    if (preview.cuePath.length >= 2) {
      setLinePts(cueLine, preview.cuePath.map((p) => ({ x: p.x, y: ly, z: p.z })));
      cueLine.visible = true;
    } else {
      cueLine.visible = false;
    }
    if (preview.ghostPos) {
      ghostSphere.position.set(preview.ghostPos.x, ly, preview.ghostPos.z);
      ghostSphere.visible = true;
    } else {
      ghostSphere.visible = false;
    }
    if (preview.targetPath.length >= 2) {
      setLinePts(targetLine, preview.targetPath.map((p) => ({ x: p.x, y: ly, z: p.z })));
      targetLine.visible = true;
    } else {
      targetLine.visible = false;
    }
    if (preview.cueDeflectPath.length >= 2) {
      setLinePts(deflectLine, preview.cueDeflectPath.map((p) => ({ x: p.x, y: ly, z: p.z })));
      deflectLine.visible = true;
    } else {
      deflectLine.visible = false;
    }
  };

  const makeBall = (id: number, x: number, z: number): BallState => ({
    id,
    label: id === 0 ? '' : String(id),
    kind: id === 0 ? 'cue' : id === 8 ? 'eight' : id <= 7 ? 'solid' : 'stripe',
    pos: { x, y: spec.bedY + spec.ballRadius, z },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    quat: { x: 0, y: 0, z: 0, w: 1 },
    radius: spec.ballRadius,
    mass: spec.ballMass,
    pocketed: false,
    pocketIndex: -1,
    inAir: false,
    offTable: false,
  });

  const simSnapshot = (initial: BallState[], params: Parameters<typeof applyCueStrike>[2], maxSec: number): BallState[][] => {
    const frames: BallState[][] = [];
    const cur = initial.map((b) => ({
      ...b,
      pos: { ...b.pos },
      vel: { ...b.vel },
      omega: { ...b.omega },
      quat: { ...b.quat },
    }));
    applyCueStrike(cur, spec, params);
    const fps = 30;
    const totalFrames = Math.ceil(maxSec * fps);
    const subPerFrame = Math.round((1 / fps) / FIXED_PHYSICS_DT);
    for (let f = 0; f <= totalFrames; f++) {
      frames.push(
        cur.map((b) => ({
          ...b,
          pos: { ...b.pos },
          vel: { ...b.vel },
          omega: { ...b.omega },
          quat: { ...b.quat },
        }))
      );
      for (let s = 0; s < subPerFrame; s++) {
        stepPhysicsSubstep(cur, spec);
      }
    }
    return frames;
  };

  let activeUpdater: ((t: number) => void) | null = null;

  const setupScene = async (id: string) => {
    resetOverlays();

    if (id === 'aim-camera') {
      const balls = [
        makeBall(0, -0.52, 0.14),
        makeBall(1, 0.48, -0.18),
        makeBall(2, 0.72, 0.15),
        makeBall(8, 0.85, -0.4),
        makeBall(9, 0.25, -0.35),
      ];
      syncBalls(balls);
      activeUpdater = (t) => {
        const u = clamp01(t / 4.0);
        const sweep = Math.sin(u * Math.PI * 2) * 0.22;
        const aim = -0.31 + sweep * 0.65;
        const zoom = lerp(1.06, 0.8, Math.sin(u * Math.PI));
        placeCue(balls[0].pos, aim, 5.5, 0, 0, 0, 0);
        drawAimGuides(balls, aim, 5.5, 0, 0);
        const dx = Math.cos(aim);
        const dz = Math.sin(aim);
        camera.position.set(
          balls[0].pos.x - dx * 0.92 * zoom,
          spec.bedY + lerp(0.58, 0.42, Math.sin(u * Math.PI)),
          balls[0].pos.z - dz * 0.92 * zoom
        );
        camera.lookAt(balls[0].pos.x + dx * 0.55, spec.bedY + 0.04, balls[0].pos.z + dz * 0.55);
      };
      return;
    }

    if (id === 'power-shot') {
      const initBalls = [
        makeBall(0, -0.48, 0.08),
        makeBall(3, 0.72, -0.28),
        makeBall(11, 0.2, 0.34),
        makeBall(5, 0.92, 0.24),
      ];
      const aimAngle = Math.atan2(-0.56 - 0.08, 1.18 - -0.48);
      const frames = simSnapshot(
        initBalls,
        {
          cueBallId: 0,
          aimAngle,
          power: 0.76,
          tipOffsetX: 0,
          tipOffsetY: 0.15,
          elevationDeg: 5,
          chalked: true,
          autoChalk: true,
        },
        2.6
      );
      activeUpdater = (t) => {
        const strikeAt = 1.45;
        if (t < strikeAt) {
          syncBalls(initBalls);
          const pullPhase = smoothstep(t / 1.22);
          const thrustPhase = t > 1.22 ? smoothstep((t - 1.22) / 0.23) : 0;
          const pull = t <= 1.22 ? pullPhase * 0.85 : lerp(0.85, 0, thrustPhase);
          const thrust = t > 1.22 ? thrustPhase : 0;
          placeCue(initBalls[0].pos, aimAngle, 5, 0, 0.15, pull, thrust);
          drawAimGuides(initBalls, aimAngle, 5, 0, 0.15);
          const dx = Math.cos(aimAngle);
          const dz = Math.sin(aimAngle);
          camera.position.set(
            initBalls[0].pos.x - dx * 0.86,
            spec.bedY + 0.56,
            initBalls[0].pos.z - dz * 0.86 + 0.16
          );
          camera.lookAt(0.32, spec.bedY + 0.04, -0.14);
        } else {
          const ft = Math.min(frames.length - 1, Math.floor((t - strikeAt) * 30));
          syncBalls(frames[ft]);
          cueHolder.visible = t < strikeAt + 0.35;
          cueLine.visible = false;
          targetLine.visible = false;
          deflectLine.visible = false;
          ghostSphere.visible = false;
          const follow = smoothstep((t - strikeAt) / 1.4);
          camera.position.set(lerp(-1.24, -0.35, follow), spec.bedY + lerp(0.56, 1.05, follow), lerp(0.52, 0.95, follow));
          camera.lookAt(lerp(0.32, 0.65, follow), spec.bedY + 0.03, lerp(-0.14, -0.25, follow));
        }
      };
      return;
    }

    if (id === 'chalk') {
      const initBalls = [
        makeBall(0, -0.35, 0.22),
        makeBall(2, 0.45, -0.1),
        makeBall(6, 0.65, 0.18),
      ];
      const aimAngle = -0.34;
      syncBalls(initBalls);
      chalkCube.visible = true;
      activeUpdater = (t) => {
        const u = clamp01(t / 4.0);
        const railPos = new THREE.Vector3(-0.35, spec.bedY + 0.056, 0.675);
        const spinPhase = smoothstep(clamp01((t - 0.6) / 2.2));
        chalkCube.position.set(
          railPos.x + Math.sin(u * Math.PI * 2) * 0.015 * spinPhase,
          railPos.y + 0.03 + Math.sin(spinPhase * Math.PI) * 0.12,
          railPos.z
        );
        chalkCube.rotation.set(spinPhase * Math.PI * 2.2, t * 2.8, Math.sin(t * 2.2) * 0.25);

        const pull = 0.08 + Math.sin(u * Math.PI * 2) * 0.06;
        placeCue(initBalls[0].pos, aimAngle, 6, 0, 0, pull, 0);
        drawAimGuides(initBalls, aimAngle, 6, 0, 0);

        camera.position.set(lerp(-0.92, -0.62, Math.sin(u * Math.PI)), spec.bedY + 0.46, lerp(1.08, 0.94, Math.sin(u * Math.PI)));
        camera.lookAt(-0.28, spec.bedY + 0.09, 0.42);
      };
      return;
    }

    if (id === 'spin-elevate') {
      const initBalls = [
        makeBall(0, -0.45, 0.02),
        makeBall(4, -0.05, 0.02),
        makeBall(1, 0.56, 0.02),
        makeBall(8, 0.88, -0.22),
      ];
      const aimAngle = 0;
      const frames = simSnapshot(
        initBalls,
        {
          cueBallId: 0,
          aimAngle: 0,
          power: 0.72,
          tipOffsetX: 0.35,
          tipOffsetY: -0.4,
          elevationDeg: 44,
          chalked: true,
          autoChalk: true,
        },
        1.8
      );
      spinIndicator.visible = true;
      activeUpdater = (t) => {
        const strikeAt = 2.15;
        if (t < strikeAt) {
          syncBalls(initBalls);
          const elevT = smoothstep(clamp01(t / 1.4));
          const elev = lerp(6, 44, elevT);
          const tipX = lerp(0, 0.45, elevT);
          const tipY = lerp(0, -0.45, elevT);
          const pull = t > 1.4 ? smoothstep((t - 1.4) / 0.5) * 0.55 : 0;
          const thrust = t > 1.9 ? smoothstep((t - 1.9) / 0.25) : 0;
          placeCue(initBalls[0].pos, aimAngle, elev, tipX, tipY, pull * (1 - thrust), thrust);
          drawAimGuides(initBalls, aimAngle, elev, tipX, tipY);

          const c = initBalls[0].pos;
          spinIndicator.position.set(c.x - spec.ballRadius * 0.96, c.y + tipY * spec.ballRadius * 0.58, c.z - tipX * spec.ballRadius * 0.58);
          camera.position.set(lerp(-0.98, -0.78, elevT), spec.bedY + lerp(0.32, 0.52, elevT), lerp(0.68, 0.82, elevT));
          camera.lookAt(-0.1, spec.bedY + 0.08, 0.02);
        } else {
          spinIndicator.visible = false;
          const ft = Math.min(frames.length - 1, Math.floor((t - strikeAt) * 30));
          syncBalls(frames[ft]);
          cueHolder.visible = false;
          cueLine.visible = false;
          targetLine.visible = false;
          deflectLine.visible = false;
          ghostSphere.visible = false;
          camera.position.set(-0.62, spec.bedY + 0.58, 0.92);
          camera.lookAt(0.18, spec.bedY + 0.06, 0.0);
        }
      };
      return;
    }

    if (id === 'ball-hall') {
      const initBalls = [
        makeBall(0, spec.headStringX - 0.12, -0.22),
        makeBall(1, 0.55, 0.04),
        makeBall(7, 0.82, -0.28),
        makeBall(10, 0.42, 0.34),
      ];
      placeRing.visible = true;
      headString.visible = true;
      setLinePts(headString, [
        { x: spec.headStringX, y: spec.bedY + 0.004, z: -spec.halfWidth + 0.02 },
        { x: spec.headStringX, y: spec.bedY + 0.004, z: spec.halfWidth - 0.02 },
      ]);
      activeUpdater = (t) => {
        const u = clamp01(t / 4.0);
        const move = Math.sin(u * Math.PI * 1.5);
        const bx = spec.headStringX - 0.15 - Math.cos(u * Math.PI) * 0.12;
        const bz = lerp(-0.28, 0.24, (move + 1) * 0.5);
        initBalls[0].pos.x = bx;
        initBalls[0].pos.z = bz;
        syncBalls(initBalls);
        placeRing.position.set(bx, spec.bedY + 0.005, bz);
        placeRing.scale.setScalar(1 + Math.sin(t * 5) * 0.07);
        const aim = Math.atan2(initBalls[1].pos.z - bz, initBalls[1].pos.x - bx);
        drawAimGuides(initBalls, aim, 5, 0, 0);
        camera.position.set(lerp(-0.95, -0.55, u), spec.bedY + 1.95, lerp(1.15, 1.35, u));
        camera.lookAt(-0.15, spec.bedY, 0.02);
      };
      return;
    }

    // rules-combo: real 8-ball break scattering across Gitro Pro navy table
    const rack = createInitialBalls('pool8', spec);
    const breakFrames = simSnapshot(
      rack,
      {
        cueBallId: 0,
        aimAngle: 0.015,
        power: 0.96,
        tipOffsetX: 0,
        tipOffsetY: 0.12,
        elevationDeg: 4,
        chalked: true,
        autoChalk: true,
      },
      3.6
    );
    activeUpdater = (t) => {
      const strikeAt = 0.55;
      if (t < strikeAt) {
        syncBalls(rack);
        const pull = t < 0.35 ? smoothstep(t / 0.35) * 0.9 : lerp(0.9, 0, smoothstep((t - 0.35) / 0.2));
        placeCue(rack[0].pos, 0.015, 4, 0, 0.12, pull, t > 0.35 ? smoothstep((t - 0.35) / 0.2) : 0);
        drawAimGuides(rack, 0.015, 4, 0, 0.12);
      } else {
        const ft = Math.min(breakFrames.length - 1, Math.floor((t - strikeAt) * 30));
        syncBalls(breakFrames[ft]);
        cueHolder.visible = false;
        cueLine.visible = false;
        targetLine.visible = false;
        deflectLine.visible = false;
        ghostSphere.visible = false;
      }
      const u = clamp01(t / 4.0);
      const ang = lerp(-0.55, 0.38, smoothstep(u));
      camera.position.set(Math.sin(ang) * 2.15, spec.bedY + lerp(1.38, 1.56, u), Math.cos(ang) * 2.18);
      camera.lookAt(0.18, spec.bedY + 0.02, 0);
    };
  };

  window.__guideCapture = {
    ready: true,
    setupScene,
    renderAt: (t: number) => {
      activeUpdater?.(t);
      renderer.render(scene, camera);
    },
  };
}
