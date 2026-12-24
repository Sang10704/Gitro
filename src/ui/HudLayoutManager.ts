export type HudDeviceProfile = 'desktop' | 'mobile';

export type HudControlId =
  | 'scorebar'
  | 'tools'
  | 'chatBtn'
  | 'joystick'
  | 'emote'
  | 'cueFace'
  | 'power'
  | 'enterAim'
  | 'chalkBtn'
  | 'sofaBtn';

export interface HudControlTransform {
  dx: number;
  dy: number;
  scale: number;
}

export type HudLayoutMap = Record<HudControlId, HudControlTransform>;

interface HudLayoutStorage {
  version: 1;
  desktop: Partial<HudLayoutMap>;
  mobile: Partial<HudLayoutMap>;
}

interface HudControlMeta {
  id: HudControlId;
  label: string;
  short: string;
  origin: string;
  selectors: string[];
  desktopDefault: boolean;
  mobileDefault: boolean;
  phase: 'both' | 'aim' | 'walk';
}

const STORAGE_KEY = 'gitro_hud_layout_v1';
const MIN_SCALE = 0.65;
const MAX_SCALE = 1.6;
const DEFAULT_TX: HudControlTransform = { dx: 0, dy: 0, scale: 1 };

export const HUD_CONTROL_DEFS: HudControlMeta[] = [
  {
    id: 'scorebar',
    label: 'Bảng điểm & Đồng hồ',
    short: 'Điểm',
    origin: 'top center',
    selectors: ['.hud-center-stack', '[data-hud-slot="scorebar"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'both',
  },
  {
    id: 'tools',
    label: 'Nút Menu (≡)',
    short: 'Menu',
    origin: 'top right',
    selectors: ['.hud-tools', '[data-hud-slot="tools"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'both',
  },
  {
    id: 'chatBtn',
    label: 'Nút Chat bàn',
    short: 'Chat',
    origin: 'top right',
    selectors: ['#hud-chat-btn', '[data-hud-slot="chatBtn"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'both',
  },
  {
    id: 'joystick',
    label: 'Cần di chuyển',
    short: 'Di chuyển',
    origin: 'bottom left',
    selectors: ['#walk-joystick', '[data-hud-slot="joystick"]'],
    desktopDefault: false,
    mobileDefault: true,
    phase: 'walk',
  },
  {
    id: 'emote',
    label: 'Nút Biểu cảm',
    short: 'Emote',
    origin: 'bottom left',
    selectors: ['#hud-emote-btn', '[data-hud-slot="emote"]'],
    desktopDefault: false,
    mobileDefault: true,
    phase: 'both',
  },
  {
    id: 'cueFace',
    label: 'Điểm chạm bi cái',
    short: 'Áp phê',
    origin: 'bottom right',
    selectors: ['#cue-ball-face', '[data-hud-slot="cueFace"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'aim',
  },
  {
    id: 'power',
    label: 'Thanh lực đánh',
    short: 'Lực đánh',
    origin: 'bottom right',
    selectors: ['#hud-charge-bar', '[data-hud-slot="power"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'aim',
  },
  {
    id: 'enterAim',
    label: 'Nút Ngắm cơ',
    short: 'Ngắm cơ',
    origin: 'bottom right',
    selectors: ['#hud-enter-aim', '[data-hud-slot="enterAim"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'walk',
  },
  {
    id: 'chalkBtn',
    label: 'Nút Bôi lơ',
    short: 'Bôi lơ',
    origin: 'bottom right',
    selectors: ['#hud-chalk-btn', '[data-hud-slot="chalkBtn"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'walk',
  },
  {
    id: 'sofaBtn',
    label: 'Nút Ngồi / Đứng',
    short: 'Sofa',
    origin: 'bottom right',
    selectors: ['#hud-sofa-btn', '[data-hud-slot="sofaBtn"]'],
    desktopDefault: true,
    mobileDefault: true,
    phase: 'walk',
  },
];

function clampScale(s: number): number {
  if (!Number.isFinite(s)) return 1;
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(s * 100) / 100));
}

function clampOffset(v: number, limit = 1600): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-limit, Math.min(limit, Math.round(v)));
}

function normalizeTransform(raw: Partial<HudControlTransform> | undefined): HudControlTransform {
  return {
    dx: clampOffset(raw?.dx ?? 0),
    dy: clampOffset(raw?.dy ?? 0),
    scale: clampScale(raw?.scale ?? 1),
  };
}

export function createDefaultHudLayout(): HudLayoutMap {
  return {
    scorebar: { ...DEFAULT_TX },
    tools: { ...DEFAULT_TX },
    chatBtn: { ...DEFAULT_TX },
    joystick: { ...DEFAULT_TX },
    emote: { ...DEFAULT_TX },
    cueFace: { ...DEFAULT_TX },
    power: { ...DEFAULT_TX },
    enterAim: { ...DEFAULT_TX },
    chalkBtn: { ...DEFAULT_TX },
    sofaBtn: { ...DEFAULT_TX },
  };
}

function readStorage(): HudLayoutStorage {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, desktop: {}, mobile: {} };
    const parsed = JSON.parse(raw) as Partial<HudLayoutStorage>;
    return {
      version: 1,
      desktop: parsed && typeof parsed.desktop === 'object' && parsed.desktop ? parsed.desktop : {},
      mobile: parsed && typeof parsed.mobile === 'object' && parsed.mobile ? parsed.mobile : {},
    };
  } catch {
    return { version: 1, desktop: {}, mobile: {} };
  }
}

export function getHudProfile(isDesktop: boolean): HudDeviceProfile {
  return isDesktop ? 'desktop' : 'mobile';
}

export function loadHudLayout(profile: HudDeviceProfile): HudLayoutMap {
  const store = readStorage();
  const saved = store[profile] || {};
  const out = createDefaultHudLayout();
  for (const def of HUD_CONTROL_DEFS) {
    if (saved[def.id]) {
      out[def.id] = normalizeTransform(saved[def.id]);
    }
  }
  return out;
}

export function saveHudLayout(profile: HudDeviceProfile, layout: HudLayoutMap): void {
  const store = readStorage();
  const clean: Partial<HudLayoutMap> = {};
  for (const def of HUD_CONTROL_DEFS) {
    clean[def.id] = normalizeTransform(layout[def.id]);
  }
  store[profile] = clean;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

export function resetHudLayout(profile: HudDeviceProfile): HudLayoutMap {
  const store = readStorage();
  store[profile] = {};
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
  return createDefaultHudLayout();
}

export function getJoystickScale(profile: HudDeviceProfile): number {
  return loadHudLayout(profile).joystick.scale;
}

export function applyHudLayoutToRoot(root: HTMLElement, profile: HudDeviceProfile): void {
  const layout = loadHudLayout(profile);
  for (const def of HUD_CONTROL_DEFS) {
    const tx = layout[def.id];
    const isDefault = tx.dx === 0 && tx.dy === 0 && tx.scale === 1;
    for (const sel of def.selectors) {
      const el = root.querySelector(sel) as HTMLElement | null;
      if (!el) continue;
      if (isDefault) {
        el.style.removeProperty('transform');
        el.style.removeProperty('transform-origin');
      } else {
        el.style.transformOrigin = def.origin;
        el.style.transform = `translate3d(${tx.dx}px, ${tx.dy}px, 0) scale(${tx.scale})`;
      }
    }
  }
}

export interface HudEditorOptions {
  profile: HudDeviceProfile;
  onSave?: (layout: HudLayoutMap) => void;
  onClose?: () => void;
}

let activeEditorCleanup: (() => void) | null = null;

export function isHudLayoutEditorOpen(): boolean {
  return activeEditorCleanup !== null;
}

export function closeHudLayoutEditor(): void {
  activeEditorCleanup?.();
}

/**
 * Opens a clean, zero-slop fullscreen HUD Layout Editor directly over the current 3D view.
 * Users can drag controls to any spot inside the viewport, resize with slider / - / +,
 * Save to localStorage, Reset to default, or Exit without saving.
 */
export function openHudLayoutEditor(opts: HudEditorOptions): void {
  activeEditorCleanup?.();

  const profile = opts.profile;
  const draft: HudLayoutMap = loadHudLayout(profile);
  const visibleDefs = HUD_CONTROL_DEFS.filter((d) =>
    profile === 'desktop' ? d.desktopDefault : d.mobileDefault
  );
  let activePhase: 'walk' | 'aim' = 'walk';
  let selectedId: HudControlId = visibleDefs.some((d) => d.id === 'joystick')
    ? 'joystick'
    : visibleDefs[0].id;

  const overlay = document.createElement('div');
  overlay.id = 'hud-layout-editor';
  overlay.className = `hud-editor-overlay is-${profile}`;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Chỉnh sửa bố cục điều khiển');

  const grid = document.createElement('div');
  grid.className = 'hud-editor-grid';
  grid.setAttribute('aria-hidden', 'true');
  overlay.appendChild(grid);

  const toolbar = document.createElement('div');
  toolbar.className = 'hud-editor-bar';
  toolbar.innerHTML = `
    <div class="hud-editor-bar-top">
      <span class="hud-editor-title">Bố cục ${profile === 'mobile' ? 'Mobile' : 'PC'}</span>
      <div class="hud-editor-phases" role="tablist" aria-label="Chế độ xem trước">
        <button type="button" class="hud-ed-phase is-active" data-ed-phase="walk">Đi bộ</button>
        <button type="button" class="hud-ed-phase" data-ed-phase="aim">Ngắm cơ</button>
      </div>
      <div class="hud-editor-bar-actions">
        <button type="button" class="hud-ed-btn" data-ed-reset>Đặt lại</button>
        <button type="button" class="hud-ed-btn" data-ed-exit>Thoát</button>
        <button type="button" class="hud-ed-btn is-primary" data-ed-save>Lưu</button>
      </div>
    </div>
    <div class="hud-editor-bar-scale">
      <strong class="hud-editor-selected" data-ed-name></strong>
      <button type="button" class="hud-ed-step" data-ed-minus aria-label="Thu nhỏ">−</button>
      <input type="range" class="hud-ed-range" data-ed-range min="65" max="160" step="1" value="100" aria-label="Tỉ lệ kích thước control" />
      <button type="button" class="hud-ed-step" data-ed-plus aria-label="Phóng to">+</button>
      <span class="hud-ed-scale-val" data-ed-val>100%</span>
      <span class="hud-ed-pos-val" data-ed-pos>0, 0</span>
    </div>
  `;
  overlay.appendChild(toolbar);

  const itemEls = new Map<HudControlId, HTMLDivElement>();

  const nameEl = toolbar.querySelector<HTMLElement>('[data-ed-name]')!;
  const rangeEl = toolbar.querySelector<HTMLInputElement>('[data-ed-range]')!;
  const valEl = toolbar.querySelector<HTMLElement>('[data-ed-val]')!;
  const posEl = toolbar.querySelector<HTMLElement>('[data-ed-pos]')!;

  const syncToolbar = () => {
    const def = HUD_CONTROL_DEFS.find((d) => d.id === selectedId)!;
    const tx = draft[selectedId];
    const pct = Math.round(tx.scale * 100);
    nameEl.textContent = def.label;
    rangeEl.value = String(pct);
    rangeEl.style.setProperty('--pct', `${((pct - 65) / 95) * 100}%`);
    valEl.textContent = `${pct}%`;
    posEl.textContent = `${tx.dx >= 0 ? '+' : ''}${tx.dx}, ${tx.dy >= 0 ? '+' : ''}${tx.dy}`;
    for (const [id, el] of itemEls.entries()) {
      const m = HUD_CONTROL_DEFS.find((d) => d.id === id)!;
      const shown = m.phase === 'both' || m.phase === activePhase;
      el.hidden = !shown;
      el.classList.toggle('is-selected', id === selectedId);
    }
    toolbar.querySelectorAll<HTMLButtonElement>('[data-ed-phase]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.edPhase === activePhase);
    });
  };

  const applyItemVisual = (id: HudControlId) => {
    const el = itemEls.get(id);
    if (!el) return;
    const tx = draft[id];
    el.style.transform = `translate3d(${tx.dx}px, ${tx.dy}px, 0) scale(${tx.scale})`;
  };

  const clampItemInsideViewport = (id: HudControlId) => {
    const el = itemEls.get(id);
    if (!el) return;
    const tx = draft[id];
    const pad = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    el.style.transform = `translate3d(${tx.dx}px, ${tx.dy}px, 0) scale(${tx.scale})`;
    const rect = el.getBoundingClientRect();
    let fixX = 0;
    let fixY = 0;
    if (rect.left < pad) fixX = pad - rect.left;
    else if (rect.right > vw - pad) fixX = vw - pad - rect.right;
    if (rect.top < pad) fixY = pad - rect.top;
    else if (rect.bottom > vh - pad) fixY = vh - pad - rect.bottom;
    if (fixX !== 0 || fixY !== 0) {
      tx.dx = Math.round(tx.dx + fixX);
      tx.dy = Math.round(tx.dy + fixY);
      el.style.transform = `translate3d(${tx.dx}px, ${tx.dy}px, 0) scale(${tx.scale})`;
    }
  };

  for (const def of visibleDefs) {
    const el = document.createElement('div');
    el.className = `hud-ed-item is-ctrl-${def.id}`;
    el.style.transformOrigin = def.origin;
    el.dataset.ctrlId = def.id;
    el.innerHTML = `<span class="hud-ed-label">${def.short}</span>`;
    overlay.appendChild(el);
    itemEls.set(def.id, el);
    applyItemVisual(def.id);

    let dragging = false;
    let pid: number | null = null;
    let startX = 0;
    let startY = 0;
    let baseDx = 0;
    let baseDy = 0;

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      selectedId = def.id;
      syncToolbar();
      dragging = true;
      pid = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      baseDx = draft[def.id].dx;
      baseDy = draft[def.id].dy;
      el.classList.add('is-dragging');
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pid) return;
      e.preventDefault();
      draft[def.id].dx = Math.round(baseDx + (e.clientX - startX));
      draft[def.id].dy = Math.round(baseDy + (e.clientY - startY));
      clampItemInsideViewport(def.id);
      syncToolbar();
    });

    const endDrag = (e: PointerEvent) => {
      if (!dragging || (pid !== null && e.pointerId !== pid)) return;
      dragging = false;
      pid = null;
      el.classList.remove('is-dragging');
      try {
        if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('lostpointercapture', endDrag);
  }

  const updateSelectedScale = (nextPct: number) => {
    const clamped = Math.max(65, Math.min(160, Math.round(nextPct)));
    draft[selectedId].scale = clamped / 100;
    clampItemInsideViewport(selectedId);
    syncToolbar();
  };

  rangeEl.addEventListener('input', () => updateSelectedScale(Number(rangeEl.value)));
  toolbar.querySelectorAll<HTMLButtonElement>('[data-ed-phase]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = btn.dataset.edPhase === 'aim' ? 'aim' : 'walk';
      if (next === activePhase) return;
      activePhase = next;
      const curMeta = HUD_CONTROL_DEFS.find((d) => d.id === selectedId);
      if (curMeta && curMeta.phase !== 'both' && curMeta.phase !== activePhase) {
        const firstInPhase = visibleDefs.find((d) => d.phase === activePhase) ?? visibleDefs[0];
        if (firstInPhase) selectedId = firstInPhase.id;
      }
      syncToolbar();
    });
  });
  toolbar.querySelector('[data-ed-minus]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    updateSelectedScale(Math.round(draft[selectedId].scale * 100) - 5);
  });
  toolbar.querySelector('[data-ed-plus]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    updateSelectedScale(Math.round(draft[selectedId].scale * 100) + 5);
  });

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    activeEditorCleanup = null;
    opts.onClose?.();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
    }
  };
  window.addEventListener('keydown', onKeyDown, true);

  toolbar.querySelector('[data-ed-reset]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const fresh = createDefaultHudLayout();
    for (const def of HUD_CONTROL_DEFS) {
      draft[def.id] = { ...fresh[def.id] };
      applyItemVisual(def.id);
    }
    syncToolbar();
  });

  toolbar.querySelector('[data-ed-exit]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanup();
  });

  toolbar.querySelector('[data-ed-save]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    saveHudLayout(profile, draft);
    opts.onSave?.(draft);
    cleanup();
  });

  document.body.appendChild(overlay);
  activeEditorCleanup = cleanup;
  syncToolbar();
}
