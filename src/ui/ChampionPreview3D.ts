import * as THREE from 'three';
import { resetIdleSmoke } from '../assets/IdleSmoke';
import { AssetLoader, poseChampionAvatar, setChampionRigCue, type ChampionRig, type LoadedGameAssets } from '../assets/AssetLoader';
import { CUE_FLEX_DURATION } from '../assets/IdleSmoke';
import { CHAMPIONS, type ChampionId, type CueId, type EmoteId } from '../types/game';
import { getDeviceTier } from '../perf/DeviceTier';
import {
  getGraphicsDprCap,
  loadGraphicsSettings,
  onGraphicsSettingsChange,
} from '../perf/GraphicsSettings';

// A shared transparent scene keeps the lineup independent of the orbiting room camera.
export class ChampionPreview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1,1,1,-1,0.01,20);
  private loader = new AssetLoader();
  private cache = new Map<string, ChampionRig>();
  private pending = new Map<ChampionId, Promise<THREE.Group>>();
  private lineup: ChampionRig[] = [];
  private version = 0;
  private last = 0;
  private yaw = 0;
  private time = 0;
  private slots = 1;
  private gestures = new Map<number,{id:EmoteId; time:number}>();

  gesture(seat:number,id:EmoteId) {
    if (!this.lineup[seat] || this.gestures.get(seat)?.id === id) return;
    this.gestures.set(seat,{id,time:0});
  }

  clearGestures() {
    this.gestures.clear();
    for (const rig of this.lineup) resetIdleSmoke(rig);
  }
  idleSmoking = false;
  getIdleAge?: (seat:number) => number | undefined;
  private rafId = 0;

  private startLoop() {
    if (this.rafId || !this.active) return;
    this.last = 0;
    this.rafId = requestAnimationFrame(this.draw);
  }

  private stopLoop() {
    if (!this.rafId) return;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  hide() {
    this.version++;
    this.active = false;
    this.stopLoop();
    this.clearGestures();
    this.canvas.hidden = true;
    this.renderer.clear();
  }
  private portraits = new Map<ChampionId,string>();
  private shadow: THREE.Mesh;
  private cues: (CueId | undefined)[] = [];
  reduced = false;
  active = true;
  private lowEnd = false;
  private previewDpr = 1.6;

  constructor(private canvas: HTMLCanvasElement, private assets: LoadedGameAssets) {
    const tier = getDeviceTier();
    const gfx = loadGraphicsSettings();
    this.lowEnd = tier.lowEnd;
    this.previewDpr = Math.min(getGraphicsDprCap(gfx), 2);
    this.renderer = new THREE.WebGLRenderer({canvas, alpha:true, antialias:gfx.antialias});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.previewDpr));
    onGraphicsSettingsChange((next) => {
      this.previewDpr = Math.min(getGraphicsDprCap(next), 2);
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.previewDpr));
    });
    this.renderer.autoClear = false;
    const key = new THREE.DirectionalLight(0xffe5c2,2.4);
    key.position.set(-3,4,4);
    const rim = new THREE.DirectionalLight(0x94edff,3.4);
    rim.position.set(3,2,-3);
    this.scene.add(key,rim,new THREE.HemisphereLight(0xfff9ed,0x726359,1.6));
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64,64,0,64,64,64);
    g.addColorStop(0,'#000d'); g.addColorStop(1,'#0000');
    ctx.fillStyle = g; ctx.fillRect(0,0,128,128);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.65,0.22),
      new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false}));
    this.shadow.position.set(0,0,-0.65);
    this.scene.add(this.shadow);

    canvas.onpointerdown = e => {canvas.setPointerCapture(e.pointerId);};
    canvas.onpointermove = e => {
      if (canvas.hasPointerCapture(e.pointerId)) this.yaw += e.movementX * 0.014;
    };
    if (this.active) this.startLoop();
  }

  private async model(id:ChampionId, copy=0) {
    const key = id+copy;
    if (!this.assets.championTemplates.has(id)) {
      if (!this.pending.has(id)) this.pending.set(id,this.loader.ensureChampionLoaded(id,this.assets)
        .finally(()=>this.pending.delete(id)));
      await this.pending.get(id);
    }
    if (!this.cache.has(key)) {
      const a = this.assets;
      const rig = this.loader.createChampionRig(id,a.championTemplates,a.cueTemplate,a.mixamoData,a.nativeMixamoChampions);
      rig.cueAnchor.visible = false;
      rig.root.visible = false;
      this.scene.add(rig.root);
      this.cache.set(key,rig);
    }
    return this.cache.get(key)!;
  }

  async show(ids:ChampionId[], slots=1, wardrobeCue?: CueId, cues:(CueId|undefined)[]=[wardrobeCue]) {
    const version = ++this.version;
    const rigs = await Promise.all(ids.map((id,i)=>this.model(id,ids.slice(0,i).filter(c=>c===id).length)));
    if (version !== this.version) return;
    if (this.lineup[0] !== rigs[0] || !!this.cues[0] !== !!cues[0]) this.yaw = 0;
    this.cues = cues;
    rigs.forEach((rig,i)=>{ const id=cues[i]; if(id) setChampionRigCue(rig,id,this.assets.cueTemplates); });
    if (rigs.length !== this.lineup.length || rigs.some((rig,i)=>this.lineup[i]!==rig)) this.clearGestures();
    this.lineup = rigs;
    this.slots = slots;
    this.canvas.hidden = false;
    this.active = true;
    this.startLoop();
  }

  async portrait(id: ChampionId, img: HTMLImageElement) {
    const rig = await this.model(id);
    if (!img.isConnected) return;
    if (!this.portraits.has(id)) {
      const size = this.lowEnd ? 256 : 384;
      const target = new THREE.WebGLRenderTarget(size,size);
      target.texture.colorSpace = THREE.SRGBColorSpace;
      const half = .36;
      const camera = new THREE.OrthographicCamera(-half,half,half,-half,.01,10);
      camera.position.set(0, CHAMPIONS[id].heightMeters - half + .025, 4);
      rig.root.rotation.y = Math.PI + .18;
      poseChampionAvatar(rig,{mode:'idle',time:0,walkSpeed:0,showCue:false});
      rig.root.visible = true;
      this.renderer.setRenderTarget(target);
      this.renderer.setClearColor(0, 0);
      this.renderer.clear();
      this.renderer.render(this.scene,camera);
      this.renderer.setRenderTarget(null);
      rig.root.visible = false;
      const pixels = new Uint8Array(size*size*4);
      this.renderer.readRenderTargetPixels(target,0,0,size,size,pixels);
      target.dispose();
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d')!;
      const data = ctx.createImageData(size,size);
      for (let y=0;y<size;y++) data.data.set(pixels.subarray(y*size*4,(y+1)*size*4),(size-1-y)*size*4);
      ctx.putImageData(data,0,0);
      this.portraits.set(id,c.toDataURL());
    }
    img.src = this.portraits.get(id)!;
  }

  private draw = (now:number) => {
    this.rafId = 0;
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.draw);
    const w=this.canvas.clientWidth, h=this.canvas.clientHeight;
    const frameInterval = this.gestures.size ? 24 : this.reduced ? 80 : 24;
    if (!w || !h || document.hidden || now-this.last < frameInterval) return;
    const dt = Math.min(.05,(now-this.last)/1000);
    this.last = now;
    if (!this.reduced) this.time += dt;
    const r = this.renderer;
    if (this.canvas.width !== Math.floor(w*r.getPixelRatio()) || this.canvas.height !== Math.floor(h*r.getPixelRatio()))
      r.setSize(w,h,false);
    r.setViewport(0,0,w,h);
    r.clear();
    const columns = this.slots > 2 && matchMedia('(orientation: portrait)').matches ? 2 : this.slots;
    const rows = Math.ceil(this.slots/columns);
    const width = w/columns, height = h/rows;
    const cam = this.camera;
    const longGrip = this.cues.some(id=>id==='katana' || id==='flux' || id==='recon' || id==='angler');
    const span = Math.max(longGrip ? 2.32 : 2.02,1.38*height/width);
    cam.top = span/2; cam.bottom = -cam.top;
    cam.right = span*width/height/2; cam.left = -cam.right;
    cam.position.set(0,span*.45,4);
    cam.updateProjectionMatrix();
    this.lineup.forEach((rig,i)=>{
      const row = Math.floor(i/columns);
      r.setViewport((i%columns)*width,h-(row+1)*height,width,height);
      rig.root.visible = true;
      const facing = this.cues[i] ? -.24 : .25;
      rig.root.rotation.y = Math.PI + (this.slots===1 ? facing+this.yaw : .08*(i-1)) + Math.sin(this.time*.67+i)*.055;
      const gesture = this.gestures.get(i);
      const data = this.assets.mixamoData;
      const isCueFlex = gesture?.id === 'cue_flex';
      const playing = gesture && (isCueFlex || !data.pendingEmotes.has(gesture.id));
      const duration = gesture
        ? isCueFlex
          ? CUE_FLEX_DURATION
          : Math.min(5, data.clips[gesture.id]?.clip.duration || 2.5)
        : 0;
      if (playing) gesture.time += dt;
      const emote = playing && gesture.time < duration
        ? {id:gesture.id, time:gesture.time, progress:gesture.time/duration} : null;
      // Let the mixer finish fading back to idle even with reduced motion.
      if (playing && gesture.time >= duration + .22) this.gestures.delete(i);
      const showCueNow = !!this.cues[i] || Boolean(emote && isCueFlex);
      poseChampionAvatar(rig,{mode:'idle',walkSpeed:0,time:this.time+i,emote,
        showCue:showCueNow, wardrobe:showCueNow, reducedMotion:this.reduced,
        idleClock:this.idleSmoking && !this.reduced ? now/1000 : undefined,
        syncedIdleAge:this.getIdleAge?.(i),
        dt:playing ? dt : this.reduced ? 0 : dt*(.9+i*.05)});
      r.render(this.scene,cam);
      rig.root.visible = false;
    });
  };
}
