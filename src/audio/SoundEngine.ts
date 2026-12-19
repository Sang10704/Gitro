import type { EmoteId } from '../types/game';

const EMOTE_MP3_URLS: Partial<Record<EmoteId, string>> = {
  laugh: './assets/sounds/laugh.mp3',
  clap: './assets/sounds/clap.mp3',
  flex: './assets/sounds/flex.mp3',
  jump: './assets/sounds/jump.mp3',
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private volume = 1.0;
  private lastNonZeroVolume = 0.8;
  private lastStepTime = 0;
  private lastBallClackTime = 0;
  private lastCushionTime = 0;
  private emoteBuffers = new Map<EmoteId, AudioBuffer>();
  private emoteLoading = new Map<EmoteId, Promise<AudioBuffer | null>>();
  private activeEmoteSource: AudioBufferSourceNode | null = null;
  private emoteNonce = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('bida3d_volume_pct');
        if (saved !== null && Number.isFinite(Number(saved))) {
          const v = Math.max(0, Math.min(1, Number(saved) / 100));
          this.volume = v;
          if (v > 0.01) this.lastNonZeroVolume = v;
          this.muted = v <= 0.001;
        }
      } catch {
        // ignore storage restrictions
      }
    }
  }

  private getOutput(ctx: AudioContext): AudioNode {
    if (!this.masterGain || this.masterGain.context !== ctx) {
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(ctx.destination);
    }
    return this.masterGain;
  }

  private syncMasterGain() {
    if (this.masterGain && this.ctx) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0.001) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx) {
      this.getOutput(this.ctx);
      this.preloadEmoteMp3s();
    }
    return this.ctx;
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
    this.ensureContext();
  }

  setVolume(vol01: number) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(vol01) ? vol01 : 1));
    this.volume = clamped;
    if (clamped > 0.01) {
      this.lastNonZeroVolume = clamped;
    }
    this.muted = clamped <= 0.001;
    this.syncMasterGain();
    try {
      localStorage.setItem('bida3d_volume_pct', String(Math.round(clamped * 100)));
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

  getVolume(): number {
    return this.muted ? 0 : this.volume;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (!muted && this.volume <= 0.001) {
      this.volume = this.lastNonZeroVolume > 0.01 ? this.lastNonZeroVolume : 0.8;
    }
    this.syncMasterGain();
    try {
      localStorage.setItem('bida3d_volume_pct', String(Math.round(this.getVolume() * 100)));
    } catch {
      // ignore
    }
    if (muted && this.activeEmoteSource) {
      try {
        this.activeEmoteSource.stop();
      } catch {
        // ignore
      }
      this.activeEmoteSource = null;
    }
  }

  isMuted(): boolean {
    return this.muted;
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
