import { TableBloom } from '../scene/TableBloom';
import * as T from 'three';
import type { LoadedGameAssets } from '../assets/AssetLoader';
import { buildHall } from './buildHall';
import { halls, move, type Rack, type Point } from './layout';
import { createRackDisplay, type RackInventory } from './cueRack';
import { CUES, CUE_IDS, type CueId } from '../types/game';
import { getCueCardThumbnailDataUrl } from '../assets/ProceduralCueAndBalls';
import './tour.css';
import { getDeviceTier } from '../perf/DeviceTier';
import { graphicsPixelRatio, loadGraphicsSettings } from '../perf/GraphicsSettings';

export class HallTour {
  readonly dispose: () => void;
  constructor(assets: LoadedGameAssets, exit: () => void, inventory: RackInventory) {
    const root = document.createElement('dialog');
    root.className = 'hall-tour';
    root.setAttribute('aria-label', 'Tham quan sảnh');
    root.innerHTML = `<nav><button aria-label="Trở lại">←</button></nav>
 <div class="ht-pad"><i></i></div><button class="ht-use" hidden></button>
 <small>WASD di chuyển · Kéo để nhìn · E tương tác</small>
 <section class="ht-closet" aria-label="Tủ cơ" hidden>
 <header>Tủ cơ<button aria-label="Đóng tủ cơ">×</button></header>
 <div class="ht-list"></div><output aria-live="polite"></output><button class="ht-equip"></button></section>`;
    const closet = root.querySelector<HTMLElement>('.ht-closet')!;
    const list = closet.querySelector<HTMLElement>('.ht-list')!;
    const status = closet.querySelector('output')!;
    const equip = closet.querySelector<HTMLButtonElement>('.ht-equip')!;
    let display: ReturnType<typeof createRackDisplay> | undefined;
    let nearby: Rack | undefined,
      active: Rack | undefined,
      selected: CueId = inventory.equipped(),
      saving = false;
    const deviceTier = getDeviceTier();
    const gfx = loadGraphicsSettings();
    const renderer = new T.WebGLRenderer({
      antialias: gfx.antialias,
      powerPreference: gfx.preset === 'low' || deviceTier.lowEnd ? 'default' : 'high-performance',
    });
    const aaPass = TableBloom.create(renderer, gfx.preset === 'ultra', gfx.antialias, false);
    const canvas = renderer.domElement;
    root.prepend(canvas);
    const camera = new T.PerspectiveCamera(65, 1, 0.04, 50);
    const buttons = root.querySelectorAll('nav button');
    const use = root.querySelector<HTMLButtonElement>('.ht-use')!;
    const pad = root.querySelector<HTMLElement>('.ht-pad')!;
    const knob = pad.querySelector('i')!;
    const abort = new AbortController(),
      opts = { signal: abort.signal };
    const keys = new Set<string>();
    const hall = halls[0];
    let room: ReturnType<typeof buildHall> | undefined;
    let pos: Point = { x: 0, z: 0 },
      seat: Point | undefined,
      near: Point | undefined;
    let yaw = 0,
      pitch = 0,
      joyX = 0,
      joyZ = 0,
      frame = 0,
      last = 0;
    let lookId = -1,
      padId = -1,
      mx = 0,
      my = 0;
    const eye = new T.Vector3();
    function draw() {
      if (!frame) frame = requestAnimationFrame(tick);
    }
    function reset() {
      keys.clear();
      joyX = joyZ = 0;
      lookId = padId = -1;
      knob.style.transform = '';
    }
    function place(index: number) {
      reset();
      seat = undefined;
      root.focus();
      pos = { ...hall.slots[index] };
      const table = hall.tables[Math.floor(index / 3)];
      yaw = table ? Math.atan2(pos.x - table.x, pos.z - table.z) : index === 12 ? hall.yaw : 0;
      pitch = table ? -0.33 : index === 12 ? -0.11 : -0.19;
      camera.position.set(pos.x, 1.61, pos.z);
      draw();
    }
    function refreshList() {
      list.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.id === selected));
        b.classList.toggle('worn', b.dataset.id === inventory.equipped());
        b.disabled = saving;
      });
      equip.disabled = saving || selected === inventory.equipped();
      equip.textContent = saving ? 'Đang lưu…' : equip.disabled ? 'Đang trang bị' : 'Trang bị';
      draw();
    }
    function closeRack() {
      active = undefined;
      closet.hidden = true;
      camera.clearViewOffset();
      reset();
      root.focus();
      draw();
    }
    function interact() {
      if (!nearby || seat || near) {
        toggleSeat();
        return;
      }
      reset();
      active = nearby;
      closet.hidden = false;
      status.textContent = '';
      const owned = CUE_IDS.filter((id) => inventory.owns(id));
      selected = owned.includes(inventory.equipped()) ? inventory.equipped() : owned[0];
      list.replaceChildren();
      for (const id of owned) {
        const b = document.createElement('button');
        b.dataset.id = id;
        const img = document.createElement('img');
        img.alt = '';
        img.src = getCueCardThumbnailDataUrl(id);
        b.append(img, CUES[id].name);
        b.onclick = () => {
          selected = id;
          status.textContent = '';
          refreshList();
        };
        list.append(b);
      }
      refreshList();
      const chosen = list.querySelector<HTMLButtonElement>('[aria-pressed=true]');
      chosen?.focus();
      chosen?.scrollIntoView({ block: 'nearest' });
    }
    closet.querySelector('header button')!.addEventListener('click', closeRack);
    equip.onclick = async () => {
      if (saving || !active) return;
      saving = true;
      refreshList();
      try {
        status.textContent = await inventory.equip(selected);
      } catch {
        status.textContent = 'Không lưu được cơ.';
      } finally {
        saving = false;
        if (!abort.signal.aborted) refreshList();
      }
    };
    function mountHall() {
      display?.dispose();
      room?.dispose();
      room = buildHall(hall, assets, draw, { sharpBoards: gfx.preset === 'ultra' || gfx.preset === 'high' || gfx.maxDpr > 2 });
      display = createRackDisplay(hall, room.scene, assets, renderer);
      nearby = undefined;
      near = undefined;
      place(12);
    }
    function toggleSeat() {
      if (seat) seat = undefined;
      else if (near) {
        seat = near;
        yaw = 0;
        pitch = -0.08;
      }
      reset();
      root.focus();
      draw();
    }
    function tick(time: number) {
      frame = 0;
      const dt = Math.min(0.05, (time - last) * 0.001);
      last = time;
      const axis = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
      const f = axis('KeyW', 'ArrowUp') - axis('KeyS', 'ArrowDown') - joyZ;
      const r = axis('KeyD', 'ArrowRight') - axis('KeyA', 'ArrowLeft') + joyX;
      const dist = Math.hypot(f, r),
        step = (3.25 * dt) / Math.max(1, dist);
      if (!active && !seat && dist) {
        const c = Math.cos(yaw),
          s = Math.sin(yaw);
        move(hall, pos, (r * c - f * s) * step, (-f * c - r * s) * step);
        draw();
      }
      let best = 1.55;
      near = undefined;
      for (const p of hall.stools) {
        const d = Math.hypot(pos.x - p.x, pos.z - p.z);
        if (d < best) {
          near = p;
          best = d;
        }
      }
      nearby = display?.update(pos, active ? selected : inventory.equipped(), active);
      use.hidden = !!active || !(seat || near || nearby);
      const label = seat ? 'Đứng dậy' : near ? 'Ngồi ghế' : 'Mở tủ cơ';
      if (use.textContent !== label) use.textContent = label;
      if (active) {
        const w = root.clientWidth,
          h = root.clientHeight,
          panel = closet.offsetWidth;
        const distance = Math.max(1.51, (0.65 * h) / Math.max(1, w - panel));
        camera.setViewOffset(w, h, panel / 2, 0, w, h);
        camera.position.set(active.x + active.nx * distance, 1.29, active.z + active.nz * distance);
        camera.rotation.set(0, active.yaw, 0, 'YXZ');
        if (room) {
        if (aaPass) aaPass.render(renderer, room.scene, camera);
        else renderer.render(room.scene, camera);
      }
        return;
      }
      eye.set(seat?.x ?? pos.x, seat ? 1.37 : 1.61, seat?.z ?? pos.z);
      camera.position.lerp(eye, 1 - Math.exp(-11 * dt));
      if (camera.position.distanceToSquared(eye) > 0.000001) draw();
      camera.rotation.set(pitch, yaw, 0, 'YXZ');
      if (room) {
        if (aaPass) aaPass.render(renderer, room.scene, camera);
        else renderer.render(room.scene, camera);
      }
    }
    buttons[0].addEventListener('click', exit);
    use.onclick = interact;
    function back() {
      if (active) closeRack();
      else if (seat) toggleSeat();
      else exit();
    }
    root.oncancel = (e) => {
      e.preventDefault();
      back();
    };
    root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        e.preventDefault();
        if (!e.repeat) back();
        return;
      }
      if (active) {
        if (e.code === 'KeyE' && !e.repeat) closeRack();
        return;
      }
      if (e.code === 'KeyE' && !e.repeat) interact();
      if (/^(Key[WASD]|Arrow(Left|Right|Up|Down))$/.test(e.code)) {
        e.preventDefault();
        keys.add(e.code);
        draw();
      }
    });
    window.addEventListener('keyup', (e) => keys.delete(e.code), opts);
    window.addEventListener('blur', reset, opts);
    canvas.onpointerdown = (e) => {
      if (active || lookId !== -1) return;
      lookId = e.pointerId;
      mx = e.clientX;
      my = e.clientY;
      canvas.setPointerCapture(lookId);
    };
    canvas.onpointermove = (e) => {
      if (e.pointerId !== lookId) return;
      yaw -= (e.clientX - mx) * 0.005;
      pitch = T.MathUtils.clamp(pitch - (e.clientY - my) * 0.005, -1.35, 1.2);
      mx = e.clientX;
      my = e.clientY;
      draw();
    };
    canvas.onlostpointercapture = () => {
      lookId = -1;
    };
    pad.onpointerdown = (e) => {
      padId = e.pointerId;
      pad.setPointerCapture(padId);
      stick(e);
    };
    function stick(e: PointerEvent) {
      if (padId !== e.pointerId) return;
      const b = pad.getBoundingClientRect();
      const x = e.clientX - b.left - b.width / 2,
        z = e.clientY - b.top - b.height / 2;
      const len = Math.max(32, Math.hypot(x, z));
      joyX = x / len;
      joyZ = z / len;
      knob.style.transform = `translate(${joyX * 32}px,${joyZ * 32}px)`;
      draw();
    }
    pad.onpointermove = stick;
    pad.onlostpointercapture = () => {
      padId = -1;
      joyX = joyZ = 0;
      knob.style.transform = '';
    };
    function resize() {
      const w = root.clientWidth,
        h = root.clientHeight;
      renderer.setPixelRatio(graphicsPixelRatio(gfx, devicePixelRatio));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    }
    this.dispose = () => {
      abort.abort();
      cancelAnimationFrame(frame);
      display?.dispose();
      room?.dispose();
      aaPass?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.close();
      root.remove();
    };
    try {
      document.body.append(root);
      root.showModal();
      resize();
      window.addEventListener('resize', resize, opts);
      mountHall();
    } catch (e) {
      this.dispose();
      throw e;
    }
  }
}
