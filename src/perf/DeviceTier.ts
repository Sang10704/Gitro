export interface DeviceTier {
  /** True only for genuinely constrained hardware (<=2GB RAM or <=2 CPU cores). */
  lowEnd: boolean;
  reducedMotion: boolean;
  mobile: boolean;
  /** Upper bound for renderer devicePixelRatio on this device. */
  maxDpr: number;
}

let cachedTier: DeviceTier | null = null;

export function getDeviceTier(): DeviceTier {
  if (cachedTier) return cachedTier;
  if (typeof window === 'undefined') {
    cachedTier = { lowEnd: false, reducedMotion: false, mobile: false, maxDpr: 1.6 };
    return cachedTier;
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const memory = Number(nav.deviceMemory || 0);
  const cores = Number(nav.hardwareConcurrency || 0);
  const ua = nav.userAgent || '';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || coarse;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  // Do not flag modern phones just for being mobile/high-DPI: capping their DPR
  // and disabling MSAA made the game blurry/jagged. Only degrade truly weak
  // hardware; everyone else keeps crisp rendering with original DPR caps.
  const lowEnd = (memory > 0 && memory <= 2) || (cores > 0 && cores <= 2);
  // The .low-end-device CSS class is managed by applyGraphicsSettings so the
  // player's explicit graphics preset can override the automatic heuristic.

  cachedTier = {
    lowEnd,
    reducedMotion,
    mobile,
    maxDpr: lowEnd ? 1 : 1.75,
  };

  return cachedTier;
}
