import type { CueId, EmoteId } from '../types/game';
import { MUSIC_PACKS, musicPack, type MusicPackId } from './MusicPacks';

export type UiClickVariant = 'tap' | 'confirm' | 'back';

const MUSIC_STORAGE_KEY = 'bida3d_music_pack';
const MUSIC_SHUFFLE_STORAGE_KEY = 'bida3d_music_shuffle';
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
  shrug: './assets/sounds/shrug.mp3',
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private equippedMusic: MusicPackId = 'default';
  private currentMusic: MusicPackId = 'default';
  private musicPreview = false;
  private musicShuffle = true;
  private shuffleQueue: MusicPackId[] = [];
  private beforePreviewMusic: MusicPackId | null = null;
  private onMusicChange: ((id: MusicPackId) => void) | null = null;
  private bgmSource: MediaElementAudioSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private cachedElementVolumeSupport: boolean | null = null;
  private bgmVolume = DEFAULT_BGM_VOLUME;
  private lastNonZeroBgmVolume = DEFAULT_BGM_VOLUME;
  private sfxVolume = DEFAULT_SFX_VOLUME;
  private lastNonZeroSfxVolume = DEFAULT_SFX_VOLUME;
  private muted = false;
  private userUnlocked = false;
  private bgmStartedOnce = false;
  private bgmPlayPending = false;
  private wasHidden = false;
  private kickedSinceResume = false;
  private contextWedged = false;
  private healthProbeTimer: number | null = null;
  private bgmFadeRaf: number | null = null;
  private lastStepTime = 0;
  private lastBallClackTime = 0;
  private lastCushionTime = 0;
  private lastPocketDropTime = 0;
  private recentBallClacks: number[] = [];
  private recentCushionHits: number[] = [];
  private lastUiClickTime = 0;
  private emoteRawBytes = new Map<EmoteId, Promise<ArrayBuffer | null>>();
  private emoteBuffers = new Map<EmoteId, AudioBuffer>();
  private emoteLoading = new Map<EmoteId, Promise<AudioBuffer | null>>();
  private activeEmoteSource: AudioBufferSourceNode | null = null;
  private emoteNonce = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedMusic = localStorage.getItem(MUSIC_STORAGE_KEY);
        const savedShuffle = localStorage.getItem(MUSIC_SHUFFLE_STORAGE_KEY);
        this.equippedMusic = musicPack(savedMusic || '').id;
        this.musicShuffle = savedShuffle === null ? true : savedShuffle === '1';
        if (this.musicShuffle && (!savedMusic || savedMusic === 'default') && MUSIC_PACKS.length > 1) {
          this.currentMusic = this.pickNextShuffleTrack();
        } else {
          this.currentMusic = this.equippedMusic;
        }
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
      window.addEventListener('focus', () => {
        if (!document.hidden) this.handleAppResume();
      });
      window.addEventListener('pageshow', (e) => {
        if (e.persisted || !document.hidden) this.handleAppResume();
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

  private configureAudioSession() {
    if (typeof navigator === 'undefined') return;
    try {
      const nav = navigator as Navigator & { audioSession?: { type?: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  private supportsElementVolume(): boolean {
    if (this.cachedElementVolumeSupport !== null) return this.cachedElementVolumeSupport;
    if (typeof Audio === 'undefined') {
      this.cachedElementVolumeSupport = true;
      return true;
    }
    try {
      const probe = new Audio();
      probe.volume = 0.37;
      this.cachedElementVolumeSupport = Math.abs(probe.volume - 0.37) < 0.05;
    } catch {
      this.cachedElementVolumeSupport = false;
    }
    return this.cachedElementVolumeSupport;
  }

  private createFreshRawContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      ctx.addEventListener?.('statechange', () => {
        if (this.ctx !== ctx) return;
        const st = ctx.state as string;
        if (st === 'interrupted' || st === 'suspended') {
          this.kickedSinceResume = false;
          if (!document.hidden && this.userUnlocked) {
            void ctx.resume().catch(() => {});
          }
        } else if (st === 'running') {
          this.contextWedged = false;
          this.syncMasterGain();
        } else if (st === 'closed') {
          this.contextWedged = true;
        }
      });
      return ctx;
    } catch {
      return null;
    }
  }

  private kickContext(ctx: AudioContext) {
    if (this.kickedSinceResume || (ctx.state as string) === 'closed') return;
    try {
      const buf = ctx.createBuffer(1, 1, Math.max(22050, ctx.sampleRate || 44100));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      this.kickedSinceResume = true;
    } catch {
      // ignore if browser blocks before user gesture
    }
  }

  private rebuildContext() {
    const oldCtx = this.ctx;
    const hadBgmGraph = Boolean(this.bgmSource || this.bgmGain);
    let savedBgmTime = 0;
    let wasBgmPlaying = false;
    if (hadBgmGraph && this.bgmAudio) {
      savedBgmTime = Number.isFinite(this.bgmAudio.currentTime) ? this.bgmAudio.currentTime : 0;
      wasBgmPlaying = !this.bgmAudio.paused;
      try {
        this.bgmAudio.pause();
      } catch {
        // ignore
      }
      try {
        this.bgmSource?.disconnect();
        this.bgmGain?.disconnect();
      } catch {
        // ignore
      }
      this.bgmAudio.removeAttribute('src');
      this.bgmAudio = null;
    }

    this.bgmSource = null;
    this.bgmGain = null;
    this.masterGain = null;
    this.masterCompressor = null;
    this.activeEmoteSource = null;
    this.emoteBuffers.clear();
    this.emoteLoading.clear();
    this.lastStepTime = 0;
    this.lastBallClackTime = 0;
    this.lastCushionTime = 0;
    this.lastPocketDropTime = 0;
    this.recentBallClacks = [];
    this.recentCushionHits = [];
    this.lastUiClickTime = 0;
    this.kickedSinceResume = false;
    this.contextWedged = false;
    this.ctx = null;

    if (oldCtx && oldCtx.state !== 'closed') {
      try {
        void oldCtx.close().catch(() => {});
      } catch {
        // ignore
      }
    }

    const fresh = this.createFreshRawContext();
    if (fresh && hadBgmGraph && this.bgmVolume > 0.001) {
      const freshAudio = this.ensureBgmElement();
      if (freshAudio && savedBgmTime > 0) {
        try {
          freshAudio.currentTime = savedBgmTime;
        } catch {
          freshAudio.addEventListener(
            'loadedmetadata',
            () => {
              try {
                freshAudio.currentTime = savedBgmTime;
              } catch {
                // ignore
              }
            },
            { once: true }
          );
        }
      }
      if (wasBgmPlaying) {
        this.startOrSyncBgm(false);
      }
    }
  }

  private scheduleHealthProbe(fromUserGesture = false) {
    if (typeof window === 'undefined' || !this.ctx || !this.userUnlocked || document.hidden) return;
    if (this.healthProbeTimer !== null) {
      window.clearTimeout(this.healthProbeTimer);
      this.healthProbeTimer = null;
    }
    const targetCtx = this.ctx;
    const t0 = targetCtx.currentTime;
    this.healthProbeTimer = window.setTimeout(() => {
      this.healthProbeTimer = null;
      if (this.ctx !== targetCtx || document.hidden || !this.userUnlocked) return;
      const st = targetCtx.state as string;
      const dt = targetCtx.currentTime - t0;
      const stalledAfterGesture = fromUserGesture && st === 'suspended';
      if (st === 'closed' || st === 'interrupted' || (st === 'running' && dt < 0.004) || stalledAfterGesture) {
        this.contextWedged = true;
        if (st !== 'closed') {
          void targetCtx.resume().catch(() => {});
        }
      }
    }, 260);
  }

  private ensureRawContext(allowCreate = false): AudioContext | null {
    this.configureAudioSession();
    if (this.ctx && (this.ctx.state as string) === 'closed') {
      this.contextWedged = true;
    }
    if (!this.ctx && (this.userUnlocked || allowCreate)) {
      this.createFreshRawContext();
    }
    if (this.ctx && this.ctx.state !== 'running' && (this.ctx.state as string) !== 'closed') {
      void this.ctx
        .resume()
        .then(() => {
          if (this.ctx && this.ctx.state === 'running') {
            this.contextWedged = false;
            this.kickContext(this.ctx);
            this.syncMasterGain();
          }
        })
        .catch(() => {});
    }
    return this.ctx;
  }

  private connectBgmGraph(audio: HTMLAudioElement): boolean {
    // Only pipe <audio> through Web Audio GainNode on iOS/iPadOS where HTMLMediaElement.volume is read-only.
    // On Desktop & Android, keeping <audio> native prevents AudioContext suspend/interrupt from killing BGM.
    if (this.supportsElementVolume()) {
      return false;
    }
    if (this.bgmGain && this.bgmSource && this.ctx && (this.ctx.state as string) !== 'closed') {
      return true;
    }
    const ctx = this.ensureRawContext(true);
    if (!ctx) return false;
    try {
      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(this.computeBgmGain(this.bgmVolume), ctx.currentTime);
      src.connect(gain).connect(ctx.destination);
      this.bgmSource = src;
      this.bgmGain = gain;
      // Keep HTMLMediaElement at 1.0 so GainNode controls volume smoothly on iOS Safari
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
      audio.loop = !this.musicShuffle || this.musicPreview;
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.volume = this.supportsElementVolume() ? this.computeBgmGain(this.bgmVolume) : 1.0;
      audio.src = musicPack(this.currentMusic).url;
      // Explicit ended handler: shuffle through all tracks in queue order without repeats when enabled
      audio.addEventListener('ended', () => {
        if (this.musicShuffle && !this.musicPreview && MUSIC_PACKS.length > 1) {
          const nextId = this.pickNextShuffleTrack(this.currentMusic);
          if (this.bgmVolume <= 0.001 || document.hidden) {
            this.currentMusic = nextId;
            return;
          }
          this.switchMusic(nextId);
          return;
        }
        if (this.bgmVolume <= 0.001 || document.hidden) return;
        audio.currentTime = 0;
        void audio.play().catch(() => {});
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
    audio.loop = !this.musicShuffle || this.musicPreview;
    const ctx = this.ensureRawContext(false);
    if (ctx && ctx.state !== 'running' && (ctx.state as string) !== 'closed') {
      ctx.resume().catch(() => {});
    }
    this.connectBgmGraph(audio);
    const targetGain = this.computeBgmGain(this.bgmVolume);
    const useFade = withFade && (!this.bgmGain || this.ctx?.state === 'running');

    if (audio.paused) {
      if (this.bgmPlayPending) return;
      if (audio.ended && this.musicShuffle && !this.musicPreview && MUSIC_PACKS.length > 1) {
        this.switchMusic(this.pickNextShuffleTrack(this.currentMusic));
        return;
      }
      this.bgmPlayPending = true;
      if (audio.error) {
        try {
          audio.load();
        } catch {
          // ignore
        }
      }
      if (useFade) {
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
              if (useFade) {
                this.fadeBgmVolume(this.computeBgmGain(this.bgmVolume), 420);
              } else {
                this.cancelBgmFade();
                this.applyBgmGain(this.computeBgmGain(this.bgmVolume), 0.02);
              }
            }
          })
          .catch(() => {
            this.bgmPlayPending = false;
            // Restore target gain so next user gesture play() never opens at 0 gain
            this.applyBgmGain(this.computeBgmGain(this.bgmVolume), 0);
          });
      } else {
        this.bgmPlayPending = false;
        this.bgmStartedOnce = true;
      }
    } else if (useFade) {
      this.fadeBgmVolume(targetGain, 260);
    } else {
      this.cancelBgmFade();
      this.applyBgmGain(targetGain, 0.02);
    }
  }

  private handleVisibilityChange() {
    if (document.hidden) {
      this.wasHidden = true;
      this.kickedSinceResume = false;
      this.cancelBgmFade();
      if (this.bgmAudio && !this.bgmAudio.paused) {
        this.bgmAudio.pause();
      }
      return;
    }
    this.handleAppResume();
  }

  handleAppResume() {
    if (typeof window === 'undefined' || document.hidden) return;
    this.configureAudioSession();
    if (this.ctx) {
      const st = this.ctx.state as string;
      if (st === 'closed' || st === 'interrupted') {
        this.contextWedged = true;
      }
      if (st !== 'closed') {
        this.kickedSinceResume = false;
        void this.ctx
          .resume()
          .then(() => {
            if (this.ctx && this.ctx.state === 'running') {
              this.contextWedged = false;
              this.kickContext(this.ctx);
              this.syncMasterGain();
            }
          })
          .catch(() => {});
      }
      if (this.wasHidden) {
        this.wasHidden = false;
        this.scheduleHealthProbe(false);
      }
    }
    if (this.userUnlocked && this.bgmVolume > 0.001) {
      this.startOrSyncBgm(false);
    }
  }

  private getOutput(ctx: AudioContext): AudioNode {
    if (!this.masterGain || this.masterGain.context !== ctx || !this.masterCompressor || this.masterCompressor.context !== ctx) {
      this.masterCompressor = ctx.createDynamicsCompressor();
      this.masterCompressor.threshold.value = -8;
      this.masterCompressor.knee.value = 12;
      this.masterCompressor.ratio.value = 8;
      this.masterCompressor.attack.value = 0.002;
      this.masterCompressor.release.value = 0.08;
      this.masterCompressor.connect(ctx.destination);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.computeSfxGain(this.sfxVolume);
      this.masterGain.connect(this.masterCompressor);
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
    if (!this.ctx && !this.userUnlocked) return null;
    const ctx = this.ensureRawContext(false);
    if (ctx) {
      this.getOutput(ctx);
    }
    return ctx;
  }

  private createExpNoiseBuffer(ctx: AudioContext, durSec: number, decaySec: number): AudioBuffer {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durSec));
    const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * decaySec));
    }
    return buf;
  }

  private fetchEmoteRaw(id: EmoteId, url: string): Promise<ArrayBuffer | null> {
    const inflight = this.emoteRawBytes.get(id);
    if (inflight) return inflight;
    if (typeof fetch !== 'function') return Promise.resolve(null);

    const job = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          this.emoteRawBytes.delete(id);
          return null;
        }
        return await res.arrayBuffer();
      } catch {
        this.emoteRawBytes.delete(id);
        return null;
      }
    })();

    this.emoteRawBytes.set(id, job);
    return job;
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
        const raw = await this.fetchEmoteRaw(id, url);
        if (!raw) return null;
        // Slice before decodeAudioData so the cached ArrayBuffer stays reusable if AudioContext rebuilds.
        const buf = await ctx.decodeAudioData(raw.slice(0));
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
    const tailFade = buf.duration > maxDur ? 0.32 : Math.min(0.08, dur * 0.2);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainLevel, now);
    if (dur > tailFade + 0.04) {
      g.gain.setValueAtTime(gainLevel, now + dur - tailFade);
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
    this.configureAudioSession();
    if (this.contextWedged || (this.ctx && ((this.ctx.state as string) === 'closed' || (this.ctx.state as string) === 'interrupted'))) {
      this.rebuildContext();
    }
    const ctx = this.ensureRawContext(true);
    if (ctx) {
      this.kickContext(ctx);
    }
    this.ensureContext();
    this.syncMasterGain();
    if (ctx && !document.hidden) {
      this.scheduleHealthProbe(true);
    }
    if (this.bgmVolume > 0.001 && (!this.bgmAudio || this.bgmAudio.paused)) {
      this.startOrSyncBgm(!this.bgmStartedOnce);
    } else if (this.bgmVolume > 0.001 && this.bgmAudio && !this.bgmAudio.paused) {
      this.applyBgmGain(this.computeBgmGain(this.bgmVolume), 0.02);
    }
  }

  getEquippedMusic(): MusicPackId { return this.equippedMusic; }
  getCurrentMusic(): MusicPackId { return this.currentMusic; }
  getPreviewMusic(): MusicPackId | null { return this.musicPreview ? this.currentMusic : null; }
  isMusicShuffle(): boolean { return this.musicShuffle; }
  setOnMusicChange(cb: ((id: MusicPackId) => void) | null) { this.onMusicChange = cb; }
  toggleMusicShuffle(): boolean {
    this.musicShuffle = !this.musicShuffle;
    try { localStorage.setItem(MUSIC_SHUFFLE_STORAGE_KEY, this.musicShuffle ? '1' : '0'); } catch { /* ignore */ }
    if (this.bgmAudio) {
      this.bgmAudio.loop = !this.musicShuffle || this.musicPreview;
    }
    this.onMusicChange?.(this.currentMusic);
    return this.musicShuffle;
  }
  private pickNextShuffleTrack(exclude?: MusicPackId): MusicPackId {
    if (MUSIC_PACKS.length <= 1) return MUSIC_PACKS[0].id;
    if (this.shuffleQueue.length === 0) {
      const ids = MUSIC_PACKS.map((p) => p.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      if (exclude && ids[0] === exclude && ids.length > 1) {
        const swapIdx = 1 + Math.floor(Math.random() * (ids.length - 1));
        [ids[0], ids[swapIdx]] = [ids[swapIdx], ids[0]];
      }
      this.shuffleQueue = ids;
    }
    let next = this.shuffleQueue.shift()!;
    if (exclude && next === exclude && this.shuffleQueue.length > 0) {
      const alt = this.shuffleQueue.shift()!;
      this.shuffleQueue.push(next);
      next = alt;
    }
    return next;
  }
  private switchMusic(id: MusicPackId) {
    this.currentMusic = musicPack(id).id;
    this.cancelBgmFade();
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.loop = !this.musicShuffle || this.musicPreview;
      this.bgmAudio.src = musicPack(this.currentMusic).url;
      this.bgmAudio.load();
    }
    this.bgmPlayPending = false;
    this.startOrSyncBgm(false);
    this.onMusicChange?.(this.currentMusic);
  }
  previewMusic(id: MusicPackId) {
    if (this.musicPreview && this.currentMusic === id) { this.stopMusicPreview(); return; }
    if (!this.musicPreview) {
      this.beforePreviewMusic = this.currentMusic;
    }
    this.musicPreview = true;
    this.userUnlocked = true;
    this.switchMusic(id);
  }
  stopMusicPreview() {
    if (!this.musicPreview) return;
    this.musicPreview = false;
    const restoreId = this.musicShuffle && this.beforePreviewMusic ? this.beforePreviewMusic : this.equippedMusic;
    this.beforePreviewMusic = null;
    this.switchMusic(restoreId);
  }
  equipMusic(id: MusicPackId) {
    this.equippedMusic = musicPack(id).id;
    try { localStorage.setItem(MUSIC_STORAGE_KEY, this.equippedMusic); } catch { /* storage unavailable */ }
    this.musicPreview = false;
    this.beforePreviewMusic = null;
    if (this.currentMusic !== this.equippedMusic) this.switchMusic(this.equippedMusic);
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

  /** Crisp subtle wood-metronome tick for final 5 seconds of shot clock. */
  playClockTick(secondsLeft: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const s = Math.max(1, Math.min(5, Math.round(secondsLeft)));
    const pitch = 840 + (5 - s) * 65; // 840Hz at 5s -> 1100Hz at 1s
    const vol = 0.085 + (5 - s) * 0.012;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.52, now + 0.032);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.0025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.038);

    osc.connect(g).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /** Escalating pitch combo chime: rises cleanly per combo step (x1 -> x7+). */
  playCombo(comboCount: number) {
    const ctx = this.ensureContext();
    if (!ctx || comboCount < 1) return;
    const now = ctx.currentTime;
    const n = Math.min(12, Math.max(1, Math.floor(comboCount)));
    // Ascending pentatonic-flavored semitone steps starting from C5 (523.25 Hz)
    const semitones = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26];
    const semi = semitones[n - 1] ?? 26;
    const baseFreq = 523.25 * Math.pow(2, semi / 12);
    const out = this.getOutput(ctx);

    // Core crisp tonal strike
    const osc = ctx.createOscillator();
    osc.type = n >= 4 ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(baseFreq * 0.96, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.025);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = n >= 7 ? 4200 : n >= 4 ? 2900 : 1900;

    const gain = ctx.createGain();
    const peak = Math.min(0.24, 0.11 + n * 0.014);
    const dur = n >= 7 ? 0.34 : n >= 4 ? 0.26 : 0.18;
    gain.gain.setValueAtTime(0.0008, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    osc.connect(lp).connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    // Tier 2+ (x2+): clean fifth overtone shimmer
    if (n >= 2) {
      const t2 = now + 0.028;
      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(baseFreq * 1.5, t2);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0008, t2);
      g2.gain.linearRampToValueAtTime(peak * 0.55, t2 + 0.008);
      g2.gain.exponentialRampToValueAtTime(0.0008, t2 + dur * 0.9);
      osc2.connect(g2).connect(out);
      osc2.start(t2);
      osc2.stop(t2 + dur + 0.02);
    }

    // Tier 4 (x7+): subtle sub-impact punch for table shake feel
    if (n >= 7) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145, now);
      sub.frequency.exponentialRampToValueAtTime(52, now + 0.16);
      const gs = ctx.createGain();
      gs.gain.setValueAtTime(0.001, now);
      gs.gain.linearRampToValueAtTime(0.18, now + 0.006);
      gs.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      sub.connect(gs).connect(out);
      sub.start(now);
      sub.stop(now + 0.21);
    }
  }

  playCueStrike(power: number, miscued = false, cueId?: CueId) {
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

    if (cueId === 'tube') {
      // 1. Hollow fluorescent-tube "bop" thump (low air-cavity pitch drop)
      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(175 + power * 85, now);
      thump.frequency.exponentialRampToValueAtTime(58, now + 0.085);
      const gThump = ctx.createGain();
      gThump.gain.setValueAtTime(vol * 0.92, now);
      gThump.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      thump.connect(gThump).connect(this.getOutput(ctx));
      thump.start(now);
      thump.stop(now + 0.105);

      // 2. Subtle crisp glass tube ring partials (~2.5kHz & ~4.3kHz)
      for (const [freq, amp, dur] of [
        [2540 + Math.random() * 140, 0.22, 0.052],
        [4280 + Math.random() * 200, 0.14, 0.036],
      ] as const) {
        const glassOsc = ctx.createOscillator();
        glassOsc.type = 'sine';
        glassOsc.frequency.setValueAtTime(freq, now);
        const gGlass = ctx.createGain();
        gGlass.gain.setValueAtTime(vol * amp, now);
        gGlass.gain.exponentialRampToValueAtTime(0.0008, now + dur);
        glassOsc.connect(gGlass).connect(this.getOutput(ctx));
        glassOsc.start(now);
        glassOsc.stop(now + dur + 0.005);
      }

      // 3. Faint short electrical ballast buzz/crackle tail
      const buzz = ctx.createOscillator();
      buzz.type = 'sawtooth';
      buzz.frequency.setValueAtTime(100, now);
      const buzzFilter = ctx.createBiquadFilter();
      buzzFilter.type = 'bandpass';
      buzzFilter.frequency.setValueAtTime(420, now);
      buzzFilter.Q.setValueAtTime(3.2, now);
      const gBuzz = ctx.createGain();
      gBuzz.gain.setValueAtTime(vol * 0.16, now + 0.006);
      gBuzz.gain.exponentialRampToValueAtTime(0.0008, now + 0.155);
      buzz.connect(buzzFilter).connect(gBuzz).connect(this.getOutput(ctx));
      buzz.start(now);
      buzz.stop(now + 0.165);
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
    // Hard minimum spacing prevents 10+ simultaneous break collisions from buzzing or distorting.
    if (now - this.lastBallClackTime < 0.018) return;
    this.recentBallClacks = this.recentBallClacks.filter((t) => now - t < 0.18);
    if (this.recentBallClacks.length >= 5) return;
    this.lastBallClackTime = now;
    this.recentBallClacks.push(now);

    const norm = Math.min(1, Math.max(0.04, impactSpeed / 7.5));
    const polyScale = 1 / Math.sqrt(1 + (this.recentBallClacks.length - 1) * 0.65);
    const vol = (0.07 + norm * 0.72) * polyScale;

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
    if (now - this.lastCushionTime < 0.032) return;
    this.recentCushionHits = this.recentCushionHits.filter((t) => now - t < 0.18);
    if (this.recentCushionHits.length >= 4) return;
    this.lastCushionTime = now;
    this.recentCushionHits.push(now);

    const norm = Math.min(1, Math.max(0.05, impactSpeed / 6.0));
    const polyScale = 1 / Math.sqrt(1 + (this.recentCushionHits.length - 1) * 0.5);
    const vol = (0.05 + norm * 0.42) * polyScale;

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
    if (now - this.lastPocketDropTime < 0.045) return;
    this.lastPocketDropTime = now;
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

  private lastIdleCue = -1;
  playIdleCue(kind: 'angler' | 'recon') {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || document.hidden) return;
    const now = ctx.currentTime;
    if (now - this.lastIdleCue < .12) return;
    this.lastIdleCue = now;
    const splash = kind === 'angler';
    const noise = ctx.createBufferSource();
    noise.buffer = this.createExpNoiseBuffer(ctx, splash ? .52 : .19, splash ? .15 : .045);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(splash ? 750 : 2200, now);
    filter.frequency.exponentialRampToValueAtTime(splash ? 4500 : 320, now + (splash ? .27 : .08));
    const gain = ctx.createGain();
    gain.gain.value = splash ? .13 : .17;
    noise.connect(filter).connect(gain).connect(this.getOutput(ctx));
    noise.start(now);
    if (splash) return;
    const body = ctx.createOscillator();
    body.frequency.setValueAtTime(155, now);
    body.frequency.exponentialRampToValueAtTime(55, now + .12);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(.105, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + .16);
    body.connect(envelope).connect(this.getOutput(ctx));
    body.start(now);
    body.stop(now + .17);
  }

  playFootstep() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastStepTime < 0.36) return;
    this.lastStepTime = now;

    const jitter = 0.94 + Math.random() * 0.12;

    // 1. Soft cushioned heel/sole thump on club carpet
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(92 * jitter, now);
    thump.frequency.exponentialRampToValueAtTime(46 * jitter, now + 0.065);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;
    const gThump = ctx.createGain();
    gThump.gain.setValueAtTime(0.0008, now);
    gThump.gain.linearRampToValueAtTime(0.058, now + 0.006);
    gThump.gain.exponentialRampToValueAtTime(0.0008, now + 0.072);
    thump.connect(lp).connect(gThump).connect(this.getOutput(ctx));
    thump.start(now);
    thump.stop(now + 0.078);

    // 2. Subtle leather-on-carpet brush transient
    const scuffDur = 0.055;
    const scuff = ctx.createBufferSource();
    scuff.buffer = this.createExpNoiseBuffer(ctx, scuffDur, 0.018);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 640 * jitter;
    bp.Q.value = 1.15;
    const gScuff = ctx.createGain();
    gScuff.gain.setValueAtTime(0.0008, now);
    gScuff.gain.linearRampToValueAtTime(0.045, now + 0.005);
    gScuff.gain.exponentialRampToValueAtTime(0.0008, now + scuffDur);
    scuff.connect(bp).connect(gScuff).connect(this.getOutput(ctx));
    scuff.start(now);
  }

  playChatPop() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    // Tactile muted cork/marimba bubble tap (no harsh sine sweep)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(380 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(520 * jitter, now + 0.042);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.068, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
    osc.connect(lp).connect(g).connect(this.getOutput(ctx));
    osc.start(now);
    osc.stop(now + 0.08);

    const puffDur = 0.016;
    const puff = ctx.createBufferSource();
    puff.buffer = this.createExpNoiseBuffer(ctx, puffDur, 0.0035);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1150;
    bp.Q.value = 1.0;
    const gPuff = ctx.createGain();
    gPuff.gain.setValueAtTime(0.026, now);
    gPuff.gain.exponentialRampToValueAtTime(0.0008, now + puffDur);
    puff.connect(bp).connect(gPuff).connect(this.getOutput(ctx));
    puff.start(now);
  }

  /**
   * Warm acoustic celesta/brass herald chime for lobby room invitations (respects SFX slider & mute).
   */
  playMegaphone() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [
      [587.33, 0, 0.19, 0.095],
      [880.0, 0.09, 0.34, 0.115],
    ].forEach(([freq, off, dur, peak]) => {
      const t = now + off;
      const body = ctx.createOscillator();
      body.type = 'triangle';
      body.frequency.setValueAtTime(freq, t);

      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freq * 2, t);

      const gOver = ctx.createGain();
      gOver.gain.setValueAtTime(0.28, t);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2100;
      lp.Q.value = 0.7;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);

      body.connect(lp);
      overtone.connect(gOver).connect(lp);
      lp.connect(g).connect(this.getOutput(ctx));

      body.start(t);
      body.stop(t + dur + 0.02);
      overtone.start(t);
      overtone.stop(t + dur * 0.65);
    });
  }

  playEmote(emote: EmoteId) {
    if (emote === 'wave' || emote === 'cue_flex') return;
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

    // Offline-only subtle muffled low brass fallback if shrug.mp3 has not cached yet
    [
      [311.13, 277.18, 0, 0.22],
      [261.63, 196.0, 0.24, 0.36],
    ].forEach(([f0, f1, off, dur]) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 920;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      osc.connect(lp).connect(g).connect(this.getOutput(ctx));
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }
}
