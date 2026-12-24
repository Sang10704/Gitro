import { getDeviceTier } from './DeviceTier';

export type GraphicsPreset = 'auto' | 'low' | 'medium' | 'high' | 'ultra' | 'custom';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  /** Render resolution percentage of the DPR cap (50-100). */
  renderScale: number;
  /** Maximum devicePixelRatio used by WebGL renderers (1-3). */
  maxDpr: number;
  shadows: boolean;
  bloom: boolean;
  neon: boolean;
  antialias: boolean;
  particles: boolean;
  blur: boolean;
  adaptiveQuality: boolean;
}

export const GRAPHICS_DPR_OPTIONS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
export const GRAPHICS_EVENT = 'gitro:graphics-changed';

const STORAGE_KEY = 'bida3d_graphics_v1';
const PRESETS: GraphicsPreset[] = ['auto', 'low', 'medium', 'high', 'ultra', 'custom'];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function graphicsPixelRatio(settings: GraphicsSettings, deviceRatio: number): number {
  return Math.max(.5, Math.min(deviceRatio, settings.maxDpr) * settings.renderScale / 100);
}

export function getGraphicsPresetSettings(preset: GraphicsPreset): GraphicsSettings {
  switch (preset) {
    case 'low':
      return {
        preset: 'low',
        neon: false,
        bloom: false,
        renderScale: 60,
        maxDpr: 1.25,
        shadows: false,
        antialias: false,
        particles: false,
        blur: false,
        adaptiveQuality: true,
      };
    case 'medium':
      return {
        preset: 'medium',
        neon: false,
        bloom: false,
        renderScale: 80,
        maxDpr: 1.5,
        shadows: true,
        antialias: true,
        particles: true,
        blur: false,
        adaptiveQuality: true,
      };
    case 'high':
      return {
        preset: 'high',
        neon: false,
        bloom: true,
        renderScale: 100,
        maxDpr: 1.75,
        shadows: true,
        antialias: true,
        particles: true,
        blur: true,
        adaptiveQuality: true,
      };
    case 'ultra':
      return {
        preset: 'ultra',
        neon: false,
        bloom: true,
        renderScale: 100,
        maxDpr: 3,
        shadows: true,
        antialias: true,
        particles: true,
        blur: true,
        adaptiveQuality: false,
      };
    case 'custom':
      return {
        preset: 'custom',
        neon: false,
        bloom: false,
        renderScale: 100,
        maxDpr: 1.75,
        shadows: true,
        antialias: true,
        particles: true,
        blur: true,
        adaptiveQuality: true,
      };
    case 'auto':
    default: {
      const tier = getDeviceTier();
      const memory = typeof navigator === 'undefined' ? 0 : (navigator as Navigator & {deviceMemory?: number}).deviceMemory;
      const weak = tier.lowEnd || (tier.mobile && !!memory && memory <= 3);
      return { ...getGraphicsPresetSettings(weak ? 'low' : 'medium'), preset: 'auto' };
    }
  }
}

function sanitizeCustom(raw: Record<string, unknown>): GraphicsSettings {
  const dprRaw = Number(raw.maxDpr);
  const maxDpr = GRAPHICS_DPR_OPTIONS.reduce((best, candidate) =>
    Math.abs(candidate - dprRaw) < Math.abs(best - dprRaw) ? candidate : best
  , 1.75);
  const bool = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;
  return {
    preset: 'custom',
    renderScale: Math.round(clampNumber(raw.renderScale, 50, 100, 100) / 5) * 5,
    maxDpr,
    neon: bool(raw.neon, false),
    bloom: bool(raw.bloom, false),
    shadows: bool(raw.shadows, true),
    antialias: bool(raw.antialias, true),
    particles: bool(raw.particles, true),
    blur: bool(raw.blur, true),
    adaptiveQuality: bool(raw.adaptiveQuality, true),
  };
}

export function loadGraphicsSettings(): GraphicsSettings {
  if (typeof window === 'undefined') return getGraphicsPresetSettings('auto');
  try {
    const rawText = localStorage.getItem(STORAGE_KEY);
    if (!rawText) return getGraphicsPresetSettings('auto');
    const raw = JSON.parse(rawText) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return getGraphicsPresetSettings('auto');
    const preset = PRESETS.includes(raw.preset as GraphicsPreset)
      ? (raw.preset as GraphicsPreset)
      : 'auto';
    if (preset === 'custom') return sanitizeCustom(raw);
    return { ...getGraphicsPresetSettings(preset), neon: raw.neon === true };
  } catch {
    return getGraphicsPresetSettings('auto');
  }
}

// Require sustained headroom before enabling HDR. Never promote again
// after throttling in this session, even if a lightweight menu runs at 60 Hz.
export class AutoGraphics {
  private fastSeconds = 0;
  private slowSeconds = 0;
  private throttled = false;
  private readonly strongDesktop = !getDeviceTier().mobile && typeof navigator !== 'undefined'
    && navigator.hardwareConcurrency >= 8
    && ((navigator as Navigator & {deviceMemory?: number}).deviceMemory ?? 8) >= 8;

  sample(settings: GraphicsSettings, fps: number, seconds: number, playing = true) {
    if (settings.preset !== 'auto' || !settings.shadows) return;
    this.fastSeconds = playing && fps >= 56 ? this.fastSeconds + seconds : 0;
    this.slowSeconds = fps < (settings.bloom ? 45 : 27) ? this.slowSeconds + seconds : 0;
    let target: GraphicsPreset;
    if (this.slowSeconds >= 2.4) {
      this.throttled = true;
      target = settings.bloom ? 'medium' : 'low';
    } else if (!this.throttled && this.strongDesktop && !settings.bloom && this.fastSeconds >= 7) {
      target = 'high';
    } else return;
    this.fastSeconds = this.slowSeconds = 0;
    return { ...getGraphicsPresetSettings(target), preset: 'auto' as const, neon: settings.neon };
  }
}

export function getGraphicsDprCap(settings: GraphicsSettings = loadGraphicsSettings()): number {
  const scale = clampNumber(settings.renderScale, 50, 100, 100) / 100;
  return Math.max(0.5, clampNumber(settings.maxDpr, 1, 3, 1.75) * scale);
}

export function applyGraphicsSettings(settings: GraphicsSettings = loadGraphicsSettings()): GraphicsSettings {
  if (typeof document === 'undefined') return settings;
  const root = document.documentElement;
  const tier = getDeviceTier();
  // On Auto, truly weak hardware keeps the lightweight CSS visual treatment.
  // Choosing a manual preset lets the user's detail controls win.
  root.classList.toggle('low-end-device', tier.lowEnd && settings.preset === 'auto');
  root.classList.toggle('gfx-no-blur', !settings.blur);
  root.classList.toggle('gfx-no-shadows', !settings.shadows);
  root.classList.toggle('gfx-no-particles', !settings.particles);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<GraphicsSettings>(GRAPHICS_EVENT, { detail: settings }));
  }
  return settings;
}

export function saveGraphicsSettings(settings: GraphicsSettings): GraphicsSettings {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Storage may be unavailable in private mode; still apply for this session.
    }
  }
  return applyGraphicsSettings(settings);
}

export function onGraphicsSettingsChange(handler: (settings: GraphicsSettings) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<GraphicsSettings>).detail;
    handler(detail || loadGraphicsSettings());
  };
  window.addEventListener(GRAPHICS_EVENT, listener);
  return () => window.removeEventListener(GRAPHICS_EVENT, listener);
}
