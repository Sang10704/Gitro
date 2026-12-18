import * as THREE from 'three';
import {
  AssetLoader,
  poseChampionAvatar,
  type ChampionRig,
  type LoadedGameAssets,
} from '../assets/AssetLoader';
import type { ChampionId } from '../types/game';

export class ChampionPreview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig: ChampionRig | null = null;
  private assets: LoadedGameAssets;
  private loader = new AssetLoader();
  private rafId = 0;
  private active = true;
  private t = 0;
  private lastTime = performance.now();
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, assets: LoadedGameAssets) {
    this.assets = assets;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);

    this.camera = new THREE.PerspectiveCamera(40, 2, 0.1, 20);
    this.camera.position.set(0, 1.06, 2.75);
    this.camera.lookAt(0, 0.80, 0);

    const hemi = new THREE.HemisphereLight('#f4f4f5', '#18181b', 1.45);
    const key = new THREE.DirectionalLight('#ffffff', 2.2);
    key.position.set(2, 4, 3);
    const rim = new THREE.DirectionalLight('#d4d4d8', 1.05);
    rim.position.set(-2.5, 2.5, -2);
    this.scene.add(hemi, key, rim);

    // Single centered monochrome pedestal
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.66, 0.05, 32),
      new THREE.MeshStandardMaterial({
        color: '#18181b',
        emissive: '#fafafa',
        emissiveIntensity: 0.1,
        roughness: 0.45,
        metalness: 0.3,
      })
    );
    pedestal.position.set(0, -0.025, 0);
    this.scene.add(pedestal);

    const rimRing = new THREE.Mesh(
      new THREE.RingGeometry(0.61, 0.635, 48),
      new THREE.MeshBasicMaterial({ color: '#a1a1aa', side: THREE.DoubleSide })
    );
    rimRing.rotation.x = -Math.PI / 2;
    rimRing.position.set(0, 0.002, 0);
    this.scene.add(rimRing);

    this.resize(canvas);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize(canvas));
      this.resizeObserver.observe(canvas);
    }
    this.loop();
  }

  private selectionVersion = 0;

  async setChampion(id: ChampionId) {
    const ver = ++this.selectionVersion;
    if (!this.assets.championTemplates.has(id)) {
      await this.loader.ensureChampionLoaded(id, this.assets);
    }
    if (!this.active || ver !== this.selectionVersion) return;

    if (this.rig) this.scene.remove(this.rig.root);

    this.rig = this.loader.createChampionRig(
      id,
      this.assets.championTemplates,
      this.assets.cueTemplate,
      this.assets.mixamoData,
      this.assets.nativeMixamoChampions
    );
    this.rig.root.position.set(0, 0, 0);
    this.rig.root.rotation.y = Math.PI + 0.25;
    this.scene.add(this.rig.root);
  }

  resize(canvas: HTMLCanvasElement) {
    const w = Math.max(200, canvas.clientWidth || 340);
    const h = Math.max(150, canvas.clientHeight || 220);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private loop = () => {
    if (!this.active) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.t += dt;

    if (this.rig) {
      this.rig.root.rotation.y = Math.PI + Math.sin(this.t * 0.7) * 0.42;
      poseChampionAvatar(this.rig, { mode: 'idle', walkSpeed: 0, time: this.t, dt, showCue: true });
    }

    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame(this.loop);
  };

  dispose() {
    this.active = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.renderer.dispose();
  }
}
