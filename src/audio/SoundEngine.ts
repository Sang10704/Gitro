import type { EmoteId } from '../types/game';

export type UiClickVariant = 'tap' | 'confirm' | 'back';

const BGM_URL = './assets/sounds/late-cafe-swing.mp3';
const BGM_STORAGE_KEY = 'bida3d_bgm_vol_pct';
const SFX_STORAGE_KEY = 'bida3d_sfx_vol_pct';
const LEGACY_VOL_KEY = 'bida3d_volume_pct';
const LEGACY_MUTE_KEY = 'bida3d_muted';

const DEFAULT_BGM_VOLUME = 0.55;
const DEFAULT_SFX_VOLUME = 0.85;
// Max effective BGM gain at 100% slider so jazz swing sits warmly under cue/ball clacks
const BGM_MAX_GAIN = 0.78;

const EMOTE_MP3_URLS: Partial<Record<EmoteId, string>> = {
  laugh: './assets/sounds/laugh.mp3',
  clap: './assets/sounds/clap.mp3',
  flex: './assets/sounds/flex.mp3',
  jump: './assets/sounds/jump.mp3',
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private bgmSource: MediaElementAudioSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmVolume = DEFAULT_BGM_VOLUME;
  private lastNonZeroBgmVolume = DEFAULT_BGM_VOLUME;
  private sfxVolume = DEFAULT_SFX_VOLUME;
  private lastNonZeroSfxVolume = DEFAULT_SFX_VOLUME;
  private muted = false;
  private userUnlocked = false;
  private bgmStartedOnce = false;
  private bgmPlayPending = false;
  private bgmFadeRaf: number | null = null;
  private lastStepTime = 0;
  private lastBallClackTime = 0;
  private lastCushionTime = 0;
  private lastUiClickTime = 0;
  private emoteBuffers = new Map<EmoteId, AudioBuffer>();
  private emoteLoading = new Map<EmoteId, Promise<AudioBuffer | null>>();
  private activeEmoteSource: AudioBufferSourceNode | null = null;
  private emoteNonce = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedBgm = localStorage.getItem(BGM_STORAGE_KEY);
        if (savedBgm !== null && Number.isFinite(Number(savedBgm))) {
          const bv = Math.max(0, Math.min(1, Number(savedBgm) / 100));
          this.bgmVolume = bv;
          if (bv > 0.01) this.lastNonZeroBgmVolume = bv;
        }

        const savedSfx = localStorage.getItem(SFX_STORAGE_KEY);
        if (savedSfx !== null && Number.isFinite(Number(savedSfx))) {
          const sv = Math.max(0, Math.min(1, Number(savedSfx) / 100));
          this.sfxVolume = sv;
          if (sv > 0.01) this.lastNonZeroSfxVolume = sv;
        } else {
          // One-time migration from legacy single volume / mute settings
          const legacyVol = localStorage.getItem(LEGACY_VOL_KEY);
          const legacyMuted = localStorage.getItem(LEGACY_MUTE_KEY);
          if (legacyVol !== null && Number.isFinite(Number(legacyVol))) {
            const sv = Math.max(0, Math.min(1, Number(legacyVol) / 100));
            this.sfxVolume = sv;
            if (sv > 0.01) this.lastNonZeroSfxVolume = sv;
          } else if (legacyMuted === '1') {
            this.sfxVolume = 0;
            this.bgmVolume = 0;
          }
        }
        this.muted = this.sfxVolume <= 0.001;
      } catch {
        // ignore storage restrictions
      }

      document.addEventListener('visibilitychange', () => {
        this.handleVisibilityChange();
      });
    }
  }

  private computeBgmGain(vol01: number): number {
    const clamped = Math.max(0, Math.min(1, vol01));
    if (clamped <= 0.001) return 0;
    // Perceptual quadratic curve (~-12 dB at 50%, ~-24 dB at 25%) so sliding feels smooth & responsive
    return Math.min(1, clamped * clamped * BGM_MAX_GAIN);
  }

  private computeSfxGain(vol01: number): number {
    const clamped = Math.max(0, Math.min(1, vol01));
    if (clamped <= 0.001) return 0;
    return clamped * clamped;
  }

  private ensureRawContext(): AudioContext | null {
    if (!this.ctx && typeof window !== 'undefined') {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private connectBgmGraph(audio: HTMLAudioElement): boolean {
    if (this.bgmGain && this.bgmSource && this.ctx) {
      return true;
    }
    const ctx = this.ensureRawContext();
    if (!ctx) return false;
    try {
      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      src.connect(gain).connect(ctx.destination);
      this.bgmSource = src;
      this.bgmGain = gain;
      // Keep HTMLMediaElement at 1.0 so GainNode controls volume smoothly on iOS Safari & Desktop alike
      audio.volume = 1.0;
      return true;
    } catch {
      return false;
    }
  }

  private applyBgmGain(targetGain: number, rampSec = 0.025) {
    const clampedTarget = Math.max(0, Math.min(1, targetGain));
    if (this.bgmGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.bgmGain.gain.cancelScheduledValues(now);
      if (this.ctx.state !== 'running') {
        this.bgmGain.gain.value = clampedTarget;
      } else if (rampSec <= 0.005) {
        this.bgmGain.gain.setValueAtTime(clampedTarget, now);
      } else {
        this.bgmGain.gain.setTargetAtTime(clampedTarget, now, rampSec);
      }
      return;
    }
    if (this.bgmAudio) {
      this.bgmAudio.volume = clampedTarget;
    }
  }

  private cancelBgmFade() {
    if (this.bgmFadeRaf !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.bgmFadeRaf);
      this.bgmFadeRaf = null;
    }
  }

  private fadeBgmVolume(targetGain: number, durationMs: number) {
    const audio = this.bgmAudio;
    if (!audio || typeof window === 'undefined') return;
    this.cancelBgmFade();
    const clampedTarget = Math.max(0, Math.min(1, targetGain));
    if (this.bgmGain && this.ctx) {
      const now = this.ctx.currentTime;
      const durSec = Math.max(0.02, durationMs / 1000);
      this.bgmGain.gain.cancelScheduledValues(now);
      this.bgmGain.gain.setValueAtTime(this.bgmGain.gain.value, now);
      this.bgmGain.gain.linearRampToValueAtTime(clampedTarget, now + durSec);
      return;
    }
    if (durationMs <= 16) {
      audio.volume = clampedTarget;
      return;
    }
    const startVol = audio.volume;
    const startedAt = performance.now();
    const step = (now: number) => {
      if (!this.bgmAudio) {
        this.bgmFadeRaf = null;
        return;
      }
      const t = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - t, 2);
      this.bgmAudio.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));
      if (t < 1) {
        this.bgmFadeRaf = window.requestAnimationFrame(step);
      } else {
        this.bgmFadeRaf = null;
      }
    };
    this.bgmFadeRaf = window.requestAnimationFrame(step);
  }

  private ensureBgmElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (!this.bgmAudio) {
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.volume = 1.0;
      audio.src = BGM_URL;
      // Explicit loop fallback for mobile browsers that occasionally stop on `ended`
      audio.addEventListener('ended', () => {
        if (this.bgmVolume > 0.001 && !document.hidden) {
          audio.currentTime = 0;
          void audio.play().catch(() => {});
        }
      });
      this.bgmAudio = audio;
    }
    return this.bgmAudio;
  }

  private startOrSyncBgm(withFade = false) {
    if (typeof window === 'undefined') return;
    if (this.bgmVolume <= 0.001) {
      this.cancelBgmFade();
      this.applyBgmGain(0, 0.015);
      if (this.bgmAudio && !this.bgmAudio.paused) {
        this.bgmAudio.pause();
      }
      return;
    }
    if (document.hidden || !this.userUnlocked) return;

    const audio = this.ensureBgmElement();
    if (!audio) return;
    audio.loop = true;
    const ctx = this.ensureRawContext();
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume().catch(() => {});
    }
    this.connectBgmGraph(audio);
    const targetGain = this.computeBgmGain(this.bgmVolume);

    if (audio.paused) {
      if (this.bgmPlayPending) return;
      this.bgmPlayPending = true;
      if (withFade) {
        this.applyBgmGain(0, 0);
      } else {
        this.cancelBgmFade();
        this.applyBgmGain(targetGain, 0.015);
      }
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            this.bgmPlayPending = false;
            this.bgmStartedOnce = true;
            if (this.bgmVolume > 0.001 && !document.hidden) {
              if (withFade) {
                this.fadeBgmVolume(this.computeBgmGain(this.bgmVolume), 520);
              } else {
                this.cancelBgmFade();
                this.applyBgmGain(this.computeBgmGain(this.bgmVolume), 0.02);
              }
            }
          })
          .catch(() => {
            this.bgmPlayPending = false;
            // Autoplay blocked until next explicit user gesture
          });
      } else {
        this.bgmPlayPending = false;
        this.bgmStartedOnce = true;
      }
    } else if (withFade) {
      this.fadeBgmVolume(targetGain, 260);
    } else {
      this.cancelBgmFade();
      this.applyBgmGain(targetGain, 0.02);
    }
  }

  private handleVisibilityChange() {
    if (!this.bgmAudio) return;
    if (document.hidden) {
      this.cancelBgmFade();
      if (!this.bgmAudio.paused) {
        this.bgmAudio.pause();
      }
    } else if (this.userUnlocked && this.bgmVolume > 0.001) {
      this.startOrSyncBgm(true);
    }
  }

  private getOutput(ctx: AudioContext): AudioNode {
    if (!this.masterGain || this.masterGain.context !== ctx) {
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.computeSfxGain(this.sfxVolume);
      this.masterGain.connect(ctx.destination);
    }
    return this.masterGain;
  }

  private syncMasterGain() {
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      const target = this.muted ? 0 : this.computeSfxGain(this.sfxVolume);
      this.masterGain.gain.cancelScheduledValues(now);
      if (this.ctx.state !== 'running') {
        this.masterGain.gain.value = target;
      } else {
        this.masterGain.gain.setTargetAtTime(target, now, 0.015);
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.sfxVolume <= 0.001) return null;
    const ctx = this.ensureRawContext();
    if (ctx) {
      this.getOutput(ctx);
      this.preloadEmoteMp3s();
    }
    return ctx;
  }

  private preloadEmoteMp3s() {
    for (const [id, url] of Object.entries(EMOTE_MP3_URLS) as Array<[EmoteId, string]>) {
      if (!this.emoteBuffers.has(id) && !this.emoteLoading.has(id)) {
        void this.loadEmoteMp3(id, url);
      }
    }
  }

  private loadEmoteMp3(id: EmoteId, url: string): Promise<AudioBuffer | null> {
    const cached = this.emoteBuffers.get(id);
    if (cached) return Promise.resolve(cached);
    const inflight = this.emoteLoading.get(id);
    if (inflight) return inflight;

    const job = (async () => {
      try {
        const ctx = this.ctx;
        if (!ctx) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const buf = await ctx.decodeAudioData(arr);
        this.emoteBuffers.set(id, buf);
        return buf;
      } catch {
        return null;
      } finally {
        this.emoteLoading.delete(id);
      }
    })();

    this.emoteLoading.set(id, job);
    return job;
  }

  private playBufferWithFade(ctx: AudioContext, buf: AudioBuffer, maxDur = 4.2, gainLevel = 0.72) {
    if (this.activeEmoteSource) {
      try {
        this.activeEmoteSource.stop();
      } catch {
        // already stopped
      }
      this.activeEmoteSource = null;
    }
    const now = ctx.currentTime;
    const dur = Math.min(buf.duration, maxDur);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainLevel, now);
    if (dur > 0.35) {
      g.gain.setValueAtTime(gainLevel, now + dur - 0.3);
      g.gain.linearRampToValueAtTime(0.001, now + dur);
    }
    src.connect(g).connect(this.getOutput(ctx));
    src.start(now);
    src.stop(now + dur + 0.02);
    this.activeEmoteSource = src;
    src.onended = () => {
      if (this.activeEmoteSource === src) this.activeEmoteSource = null;
    };
  }

  unlock() {
    this.userUnlocked = true;
    this.ensureRawContext();
    this.ensureContext();
    if (this.bgmVolume > 0.001 && (!this.bgmAudio || this.bgmAudio.paused)) {
      this.startOrSyncBgm(!this.bgmStartedOnce);
    } else if (this.bgmVolume > 0.001 && this.bgmAudio && !this.bgmAudio.paused) {
      this.applyBgmGain(this.computeBgmGain(this.bgmVolume), 0.02);
    }
  }

  setBgmVolume(vol01: number) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(vol01) ? vol01 : DEFAULT_BGM_VOLUME));
    this.bgmVolume = clamped;
    if (clamped > 0.01) {
      this.lastNonZeroBgmVolume = clamped;
    }
    try {
      localStorage.setItem(BGM_STORAGE_KEY, String(Math.round(clamped * 100)));
    } catch {
      // ignore
    }
    if (clamped > 0.001) {
      this.userUnlocked = true;
    }
    this.startOrSyncBgm(false);
  }

  getBgmVolume(): number {
    return this.bgmVolume;
  }

  toggleBgmMute(): number {
    if (this.bgmVolume > 0.001) {
      this.setBgmVolume(0);
    } else {
      this.setBgmVolume(this.lastNonZeroBgmVolume > 0.01 ? this.lastNonZeroBgmVolume : DEFAULT_BGM_VOLUME);
    }
    return this.bgmVolume;
  }

  setSfxVolume(vol01: number) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(vol01) ? vol01 : DEFAULT_SFX_VOLUME));
    this.sfxVolume = clamped;
    if (clamped > 0.01) {
      this.lastNonZeroSfxVolume = clamped;
    }
    this.muted = clamped <= 0.001;
    this.syncMasterGain();
    try {
      const pct = String(Math.round(clamped * 100));
      localStorage.setItem(SFX_STORAGE_KEY, pct);
      localStorage.setItem(LEGACY_VOL_KEY, pct);
    } catch {
      // ignore
    }
    if (this.muted && this.activeEmoteSource) {
      try {
        this.activeEmoteSource.stop();
      } catch {
        // ignore
      }
      this.activeEmoteSource = null;
    } else if (!this.muted) {
      this.ensureContext();
    }
  }

  getSfxVolume(): number {
    return this.muted ? 0 : this.sfxVolume;
  }

  toggleSfxMute(): number {
    if (this.getSfxVolume() > 0.001) {
      this.setSfxVolume(0);
    } else {
      this.setSfxVolume(this.lastNonZeroSfxVolume > 0.01 ? this.lastNonZeroSfxVolume : DEFAULT_SFX_VOLUME);
    }
    return this.getSfxVolume();
  }

  // Backward-compatible aliases routed to SFX volume
  setVolume(vol01: number) {
    this.setSfxVolume(vol01);
  }

  getVolume(): number {
    return this.getSfxVolume();
  }

  setMuted(muted: boolean) {
    if (muted) {
      this.setSfxVolume(0);
    } else if (this.sfxVolume <= 0.001) {
      this.setSfxVolume(this.lastNonZeroSfxVolume > 0.01 ? this.lastNonZeroSfxVolume : DEFAULT_SFX_VOLUME);
    } else {
      this.muted = false;
      this.syncMasterGain();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /**
   * Subtle, tactile wooden/felt click for UI buttons (no synthetic arcade beeps).
   */
  playUiClick(variant: UiClickVariant = 'tap') {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastUiClickTime < 0.038) return;
    this.lastUiClickTime = now;

    // Gentle ±3% organic pitch variation so repeated presses never feel robotic
    const jitter = 0.97 + Math.random() * 0.06;

    const baseFreq =
      variant === 'confirm' ? 430 * jitter : variant === 'back' ? 320 * jitter : 390 * jitter;
    const endFreq =
      variant === 'confirm' ? 210 * jitter : variant === 'back' ? 165 * jitter : 195 * jitter;
    const bodyGain = variant === 'confirm' ? 0.11 : variant === 'back' ? 0.08 : 0.095;
    const bodyDur = variant === 'confirm' ? 0.028 : 0.022;

    // 1. Soft damped warm wooden body impulse
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + bodyDur);

    const lpBody = ctx.createBiquadFilter();
    lpBody.type = 'lowpass';
    lpBody.frequency.value = variant === 'back' ? 760 : 1050;
    lpBody.Q.value = 0.7;

    const gBody = ctx.createGain();
    gBody.gain.setValueAtTime(0.0008, now);
    gBody.gain.linearRampToValueAtTime(bodyGain, now + 0.0025);
    gBody.gain.exponentialRampToValueAtTime(0.0008, now + bodyDur);

    osc.connect(lpBody).connect(gBody).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + bodyDur + 0.006);

    // 2. Micro felt-tap air transient (ultra short, heavily low-passed)
    const tapDur = 0.011;
    const tapBuf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * tapDur)), ctx.sampleRate);
    const ch = tapBuf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.0022));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = tapBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = variant === 'back' ? 920 : 1280;
    bp.Q.value = 0.9;

    const gTap = ctx.createGain();
    gTap.gain.setValueAtTime(bodyGain * 0.42, now);
    gTap.gain.exponentialRampToValueAtTime(0.0008, now + tapDur);
    noise.connect(bp).connect(gTap).connect(this.getOutput(ctx));
    noise.start(now);

    // 3. For primary confirm buttons, a delicate soft second warm tap 18ms later
    if (variant === 'confirm') {
      const t2 = now + 0.018;
      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(540 * jitter, t2);
      osc2.frequency.exponentialRampToValueAtTime(340 * jitter, t2 + 0.026);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0008, t2);
      g2.gain.linearRampToValueAtTime(0.06, t2 + 0.003);
      g2.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.028);
      osc2.connect(g2).connect(this.getOutput(ctx));
      osc2.start(t2);
      osc2.stop(t2 + 0.032);
    }
  }

  playCueStrike(power: number, miscued = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(0.85, 0.18 + power * 0.65);

    if (miscued) {
      // Dry grazing crunch + high ping
      const dur = 0.09;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.018));
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3400;
      bp.Q.value = 2.4;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * 0.75, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(bp).connect(gain).connect(this.getOutput(ctx));
      src.start(now);
      return;
    }

    // Leather tip thump + wooden shaft click
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340 + power * 240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.045);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(vol, now);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g1).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.06);

    // Crisp transient burst
    const dur = 0.035;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.006));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.value = 1800;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(vol * 0.4, now);
    g2.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(lp).connect(g2).connect(this.getOutput(ctx));
    noise.start(now);
  }

  playBallHit(impactSpeed: number) {
    if (!Number.isFinite(impactSpeed)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastBallClackTime < 0.012 && impactSpeed < 1.2) return;
    this.lastBallClackTime = now;

    const norm = Math.min(1, Math.max(0.04, impactSpeed / 7.5));
    const vol = 0.07 + norm * 0.72;

    // Phenolic resin clack: two sharp resonant modes (~2.4kHz & ~4.1kHz)
    const freqs = [2350 + Math.random() * 220, 4050 + Math.random() * 350];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.025);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * (idx === 0 ? 0.6 : 0.35), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      osc.connect(gain).connect(this.getOutput(ctx));
      osc.start(now);
      osc.stop(now + 0.036);
    });
  }

  playCushionHit(impactSpeed: number) {
    if (!Number.isFinite(impactSpeed)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastCushionTime < 0.025) return;
    this.lastCushionTime = now;

    const norm = Math.min(1, Math.max(0.05, impactSpeed / 6.0));
    const vol = 0.05 + norm * 0.42;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140 + norm * 45, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.065);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.075);
  }

  playPocketDrop(speed: number) {
    if (!Number.isFinite(speed)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(0.65, 0.25 + speed * 0.08);

    // Leather cup rattle + low wooden drop thump
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(185, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.17);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(115, now + 0.11);
    osc2.frequency.exponentialRampToValueAtTime(52, now + 0.24);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(vol * 0.7, now + 0.11);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc2.connect(g2).connect(this.getOutput(ctx));
    osc2.start(now + 0.11);
    osc2.stop(now + 0.26);
  }

  playChalk() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.22;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const env = Math.sin((i / data.length) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2800;
    bp.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.01, now + dur);
    src.connect(bp).connect(g).connect(this.getOutput(ctx));
    src.start(now);
  }

  playFootstep() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastStepTime < 0.36) return;
    this.lastStepTime = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98 + Math.random() * 18, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.075);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.085);
  }

  playChatPop() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.055);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /**
   * Classic crisp Gunny-style lobby megaphone herald chime (respects SFX slider & mute).
   */
  playMegaphone() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [
      [587.33, 0, 0.14, 0.12],
      [880.0, 0.08, 0.28, 0.15],
    ].forEach(([freq, off, dur, peak]) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(lp).connect(g).connect(this.getOutput(ctx));
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  playEmote(emote: EmoteId) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const myNonce = ++this.emoteNonce;

    const mp3Url = EMOTE_MP3_URLS[emote];
    if (mp3Url) {
      const cached = this.emoteBuffers.get(emote);
      if (cached) {
        this.playBufferWithFade(ctx, cached);
        return;
      }
      void this.loadEmoteMp3(emote, mp3Url).then((buf) => {
        if (!buf || this.muted || this.emoteNonce !== myNonce || !this.ctx) return;
        this.playBufferWithFade(this.ctx, buf);
      });
      return;
    }

    if (emote === 'laugh') {
      // Rhythmic 5-burst cheerful "ha-ha-ha-ha-ha" chuckle
      const pitches = [420, 460, 410, 385, 340];
      pitches.forEach((f, idx) => {
        const t = now + idx * 0.13;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.095);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1100;
        bp.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.32, t + 0.018);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        osc.connect(bp).connect(g).connect(this.getOutput(ctx));
        osc.start(t);
        osc.stop(t + 0.115);
      });
      return;
    }

    if (emote === 'clap') {
      // 6 crisp applause clap transients
      for (let k = 0; k < 6; k++) {
        const t = now + k * 0.145;
        const dur = 0.075;
        const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.015));
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1650 + (k % 2) * 320;
        bp.Q.value = 1.1;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.42, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        src.connect(bp).connect(g).connect(this.getOutput(ctx));
        src.start(t);
      }
      return;
    }

    if (emote === 'jump') {
      // Double spring bounce + landing thump
      [0, 0.44].forEach((offset) => {
        const t = now + offset;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(210, t);
        osc.frequency.exponentialRampToValueAtTime(610, t + 0.16);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(g).connect(this.getOutput(ctx));
        osc.start(t);
        osc.stop(t + 0.23);

        const thump = ctx.createOscillator();
        thump.type = 'triangle';
        thump.frequency.setValueAtTime(125, t + 0.28);
        thump.frequency.exponentialRampToValueAtTime(48, t + 0.37);
        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.22, t + 0.28);
        g2.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
        thump.connect(g2).connect(this.getOutput(ctx));
        thump.start(t + 0.28);
        thump.stop(t + 0.39);
      });
      return;
    }

    if (emote === 'wave') {
      // Warm upbeat 3-note greeting chime
      [523.25, 659.25, 783.99].forEach((f, idx) => {
        const t = now + idx * 0.085;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(g).connect(this.getOutput(ctx));
        osc.start(t);
        osc.stop(t + 0.23);
      });
      return;
    }

    if (emote === 'flex') {
      // Powerful brass-like champion chord swell
      [130.81, 196.0, 261.63].forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(320, now);
        lp.frequency.exponentialRampToValueAtTime(1600, now + 0.16);
        lp.frequency.exponentialRampToValueAtTime(650, now + 0.55);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.11, now + 0.06);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
        osc.connect(lp).connect(g).connect(this.getOutput(ctx));
        osc.start(now);
        osc.stop(now + 0.6);
      });
      return;
    }

    // shrug: playful descending slide-whistle "wah-wah"
    [
      [440, 350, 0, 0.22],
      [330, 210, 0.24, 0.34],
    ].forEach(([f0, f1, off, dur]) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g).connect(this.getOutput(ctx));
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }
}
