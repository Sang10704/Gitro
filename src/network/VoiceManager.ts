export type VoiceContextKind = 'none' | 'room' | 'party';

export interface VoicePeerInfo {
  seatIndex: number;
  name: string;
  isSelf: boolean;
  isSpeaking: boolean;
  isMutedByMe: boolean;
  volume: number; // 0..1
  connected: boolean;
}

export interface VoiceSnapshot {
  kind: VoiceContextKind;
  canSpeak: boolean;
  isSpectator: boolean;
  micEnabled: boolean;
  micBusy: boolean;
  micError: string;
  localSeat: number;
  speakingSeats: number[];
  mutedSeats: number[];
  peers: VoicePeerInfo[];
  hasAudioBlocked: boolean;
}

export interface RoomVoiceSignalOut {
  type: 'voice_hello' | 'voice_bye' | 'voice_offer' | 'voice_answer' | 'voice_ice';
  to?: string;
  active?: boolean;
  listenOnly?: boolean;
  sdp?: { type: 'offer' | 'answer'; sdp: string };
  candidate?: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };
}

export interface RoomVoiceSignalIn {
  type: 'voice_hello' | 'voice_bye' | 'voice_offer' | 'voice_answer' | 'voice_ice';
  from: string;
  active?: boolean;
  listenOnly?: boolean;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface PartyVoiceSignalOut {
  kind: 'hello' | 'bye' | 'offer' | 'answer' | 'ice';
  active?: boolean;
  sdp?: { type: 'offer' | 'answer'; sdp: string };
  candidate?: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };
}

export interface PartyVoiceSignalIn {
  fromSlot: number;
  kind: 'hello' | 'bye' | 'offer' | 'answer' | 'ice';
  active?: boolean;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface VoiceTransport {
  sendRoomVoice: (packet: RoomVoiceSignalOut) => void;
  sendPartyVoice: (packet: PartyVoiceSignalOut) => void;
}

export interface VoiceContextInput {
  kind: VoiceContextKind;
  localSeat: number;
  isSpectator: boolean;
  seatNames: string[];
  spectatorIds?: string[];
  sessionKey?: string;
}

interface PeerEntry {
  key: string;
  seatIndex: number; // -1 for spectator
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  polite: boolean;
  pendingIce: RTCIceCandidateInit[];
  remoteStream: MediaStream | null;
  audioEl: HTMLAudioElement | null;
  analyser: AnalyserNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  gainNode: GainNode | null;
  speaking: boolean;
  lastVoiceAt: number;
  connected: boolean;
}

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const VAD_INTERVAL_MS = 120;
const VAD_RMS_THRESHOLD = 0.022;
const VAD_HOLD_MS = 380;
const VOICE_MAX_BITRATE = 24_000;

function parseSeatFromKey(key: string): number {
  if (key.startsWith('seat:')) {
    const n = Number(key.slice(5));
    return Number.isInteger(n) && n >= 0 ? n : -1;
  }
  if (key.startsWith('party:')) {
    const n = Number(key.slice(6));
    return Number.isInteger(n) && n >= 0 ? n : -1;
  }
  return -1;
}

export class VoiceManager {
  private transport: VoiceTransport;
  private listeners = new Set<(snap: VoiceSnapshot) => void>();

  private kind: VoiceContextKind = 'none';
  private sessionKey = '';
  private localSeat = -1;
  private isSpectator = false;
  private seatNames: string[] = [];
  private spectatorIds: string[] = [];

  private micEnabled = false;
  private micBusy = false;
  private micError = '';
  private localStream: MediaStream | null = null;
  private localTrack: MediaStreamTrack | null = null;
  private localSpeaking = false;
  private localLastVoiceAt = 0;

  private audioCtx: AudioContext | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private vadTimer: number | null = null;
  private vadBuf = new Uint8Array(256);

  private peers = new Map<string, PeerEntry>();
  private mutedSeats = new Set<number>();
  private seatVolumes = new Map<number, number>();
  private hasAudioBlocked = false;
  private announcedSessionKey = '';

  constructor(transport: VoiceTransport) {
    this.transport = transport;
  }

  subscribe(fn: (snap: VoiceSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => {
      this.listeners.delete(fn);
    };
  }

  getSnapshot(): VoiceSnapshot {
    const canSpeak = this.kind !== 'none' && !this.isSpectator && this.localSeat >= 0;
    const speakingSeats: number[] = [];
    if (canSpeak && this.micEnabled && this.localSpeaking) {
      speakingSeats.push(this.localSeat);
    }

    const peersOut: VoicePeerInfo[] = this.seatNames.map((name, idx) => {
      const isSelf = !this.isSpectator && idx === this.localSeat;
      const key = this.peerKeyForSeat(idx);
      const entry = this.peers.get(key);
      const isMutedByMe = !isSelf && this.mutedSeats.has(idx);
      const volume = this.seatVolumes.get(idx) ?? 1;
      const remoteSpeaking = Boolean(!isSelf && entry?.speaking && !isMutedByMe && volume > 0.001);
      if (remoteSpeaking) speakingSeats.push(idx);
      return {
        seatIndex: idx,
        name: name || `Cơ thủ ${idx + 1}`,
        isSelf,
        isSpeaking: isSelf ? Boolean(this.micEnabled && this.localSpeaking) : remoteSpeaking,
        isMutedByMe,
        volume,
        connected: isSelf ? this.micEnabled : Boolean(entry?.connected),
      };
    });

    return {
      kind: this.kind,
      canSpeak,
      isSpectator: this.isSpectator,
      micEnabled: this.micEnabled,
      micBusy: this.micBusy,
      micError: this.micError,
      localSeat: this.localSeat,
      speakingSeats,
      mutedSeats: [...this.mutedSeats],
      peers: peersOut,
      hasAudioBlocked: this.hasAudioBlocked,
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  private peerKeyForSeat(seatIndex: number): string {
    return this.kind === 'party' ? `party:${seatIndex}` : `seat:${seatIndex}`;
  }

  setContext(input: VoiceContextInput) {
    const nextSession = `${input.kind}:${input.sessionKey || ''}:${input.localSeat}:${input.isSpectator ? 'spec' : 'seat'}`;
    if (input.kind === 'none') {
      if (this.kind !== 'none') {
        this.sendBye();
      }
      this.teardownAll(true);
      this.kind = 'none';
      this.sessionKey = '';
      this.localSeat = -1;
      this.isSpectator = false;
      this.seatNames = [];
      this.spectatorIds = [];
      this.announcedSessionKey = '';
      this.emit();
      return;
    }

    const sessionChanged = nextSession !== this.sessionKey;
    if (sessionChanged) {
      if (this.kind !== 'none') {
        this.sendBye();
      }
      const sameRoomMatchTransition =
        this.kind === 'room' &&
        input.kind === 'room' &&
        Boolean(input.sessionKey) &&
        this.sessionKey.startsWith(`room:${input.sessionKey}:`);
      this.teardownAll(!sameRoomMatchTransition);
      this.kind = input.kind;
      this.sessionKey = nextSession;
      this.localSeat = input.isSpectator ? -1 : input.localSeat;
      this.isSpectator = input.isSpectator;
      this.announcedSessionKey = '';
    }

    this.seatNames = [...input.seatNames];
    this.spectatorIds = [...(input.spectatorIds || [])];

    // Prune peers no longer present in room/party
    const validKeys = new Set<string>();
    for (let i = 0; i < this.seatNames.length; i++) {
      if (!this.isSpectator && i === this.localSeat) continue;
      validKeys.add(this.peerKeyForSeat(i));
    }
    if (this.kind === 'room' && !this.isSpectator) {
      for (const spId of this.spectatorIds) validKeys.add(spId);
    }
    for (const [key] of this.peers) {
      if (!validKeys.has(key)) {
        this.closePeer(key);
      }
    }

    // Announce presence once per session so already-unmuted speakers send us their stream
    if (this.announcedSessionKey !== this.sessionKey && this.seatNames.length > 0) {
      this.announcedSessionKey = this.sessionKey;
      this.sendHello(this.micEnabled);
    }

    // If we currently have mic enabled, ensure offers go out to any newly arrived seat/spectator
    if (this.micEnabled && !this.isSpectator && this.localTrack) {
      for (const targetKey of validKeys) {
        if (!this.peers.has(targetKey)) {
          void this.connectToPeer(targetKey, true);
        }
      }
    }

    this.emit();
  }

  /**
   * Auto-mute self when entering an active match (while keeping incoming audio & per-peer settings).
   */
  forceMuteSelf() {
    if (!this.micEnabled && !this.localTrack && !this.micBusy) return;
    this.micEnabled = false;
    this.micBusy = false;
    this.micError = '';
    this.localSpeaking = false;
    this.releaseLocalMicTrack();
    if (this.kind !== 'none' && !this.isSpectator) {
      this.sendHello(false);
    }
    this.updateVadTimer();
    this.emit();
  }

  async toggleMic(): Promise<boolean> {
    if (this.kind === 'none' || this.isSpectator || this.localSeat < 0) return false;
    if (this.micBusy) return this.micEnabled;
    this.unlockAudioPlayback();
    if (this.micEnabled) {
      this.forceMuteSelf();
      return false;
    }
    return this.enableMic();
  }

  private async enableMic(): Promise<boolean> {
    if (this.kind === 'none' || this.isSpectator || this.localSeat < 0) return false;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.micError = 'Trình duyệt không hỗ trợ micro (cần HTTPS).';
      this.emit();
      return false;
    }

    this.micBusy = true;
    this.micError = '';
    const reqSession = this.sessionKey;
    this.emit();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });

      // Context might have closed or switched rooms while user was answering permission prompt
      if (!this.sessionKey || this.sessionKey !== reqSession || this.isSpectator) {
        stream.getTracks().forEach((t) => t.stop());
        this.micBusy = false;
        this.emit();
        return false;
      }

      const track = stream.getAudioTracks()[0] || null;
      if (!track) {
        stream.getTracks().forEach((t) => t.stop());
        this.micError = 'Không tìm thấy micro khả dụng.';
        this.micBusy = false;
        this.emit();
        return false;
      }

      this.localStream = stream;
      this.localTrack = track;
      this.micEnabled = true;
      this.micBusy = false;
      this.attachLocalVad(stream);

      // Attach track to all existing peers or create new peers for seated players + spectators
      const targets = this.getAllTargetKeys();
      for (const targetKey of targets) {
        await this.attachTrackAndNegotiate(targetKey);
      }

      this.sendHello(true);
      this.updateVadTimer();
      this.emit();
      return true;
    } catch (err) {
      this.micBusy = false;
      this.micEnabled = false;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.micError = 'Bạn đã từ chối quyền Micro.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.micError = 'Không tìm thấy thiết bị Micro.';
      } else {
        this.micError = 'Không thể bật Micro lúc này.';
      }
      this.emit();
      return false;
    }
  }

  private applyPeerOutputGain(entry: PeerEntry) {
    const rawVol = this.seatVolumes.get(entry.seatIndex) ?? 1;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(rawVol) ? rawVol : 1));
    const isMuted = this.mutedSeats.has(entry.seatIndex) || clamped <= 0.001;
    // Perceptual quadratic curve so dragging down attenuates smoothly on desktop & iOS Safari
    const targetGain = isMuted ? 0 : clamped * clamped;

    if (entry.gainNode && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      entry.gainNode.gain.cancelScheduledValues(now);
      if (this.audioCtx.state !== 'running') {
        entry.gainNode.gain.value = targetGain;
      } else {
        entry.gainNode.gain.setTargetAtTime(targetGain, now, 0.02);
      }
      // Keep hidden <audio> muted while Web Audio GainNode drives output (fixes iOS Safari read-only audio.volume & avoids double audio)
      if (entry.audioEl) {
        entry.audioEl.muted = true;
      }
      return;
    }

    if (entry.audioEl) {
      entry.audioEl.muted = isMuted;
      entry.audioEl.volume = targetGain;
    }
  }

  setPeerVolume(seatIndex: number, volume01: number) {
    if (!Number.isInteger(seatIndex) || seatIndex < 0) return;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume01) ? volume01 : 1));
    this.seatVolumes.set(seatIndex, clamped);
    const entry = this.peers.get(this.peerKeyForSeat(seatIndex));
    if (entry) {
      this.applyPeerOutputGain(entry);
      if (clamped <= 0.001) {
        entry.speaking = false;
      }
    }
    this.unlockAudioPlayback();
    this.emit();
  }

  togglePeerMuted(seatIndex: number) {
    if (!Number.isInteger(seatIndex) || seatIndex < 0) return;
    if (!this.isSpectator && seatIndex === this.localSeat) return;
    const nextMuted = !this.mutedSeats.has(seatIndex);
    if (nextMuted) {
      this.mutedSeats.add(seatIndex);
    } else {
      this.mutedSeats.delete(seatIndex);
    }
    const entry = this.peers.get(this.peerKeyForSeat(seatIndex));
    if (entry) {
      this.applyPeerOutputGain(entry);
      if (nextMuted) {
        entry.speaking = false;
      }
    }
    if (!nextMuted) this.unlockAudioPlayback();
    this.emit();
  }

  unlockAudioPlayback() {
    if (this.audioCtx && this.audioCtx.state !== 'running' && this.audioCtx.state !== 'closed') {
      void this.audioCtx.resume().catch(() => {});
    }
    let stillBlocked = false;
    for (const entry of this.peers.values()) {
      this.applyPeerOutputGain(entry);
      if (!entry.audioEl) continue;
      const p = entry.audioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          stillBlocked = true;
          this.hasAudioBlocked = true;
          this.emit();
        });
      }
    }
    if (!stillBlocked && this.hasAudioBlocked) {
      this.hasAudioBlocked = false;
      this.emit();
    }
  }

  handleRoomSignal(msg: RoomVoiceSignalIn) {
    if (this.kind !== 'room' || !msg.from) return;
    const myKey = this.isSpectator ? '' : `seat:${this.localSeat}`;
    if (myKey && msg.from === myKey) return;
    void this.handleIncomingSignal(msg.from, msg.type, msg.sdp, msg.candidate, msg.active, msg.listenOnly);
  }

  handlePartySignal(msg: PartyVoiceSignalIn) {
    if (this.kind !== 'party' || typeof msg.fromSlot !== 'number') return;
    if (msg.fromSlot === this.localSeat) return;
    const fromKey = `party:${msg.fromSlot}`;
    const mappedType =
      msg.kind === 'hello'
        ? 'voice_hello'
        : msg.kind === 'bye'
        ? 'voice_bye'
        : msg.kind === 'offer'
        ? 'voice_offer'
        : msg.kind === 'answer'
        ? 'voice_answer'
        : 'voice_ice';
    void this.handleIncomingSignal(fromKey, mappedType, msg.sdp, msg.candidate, msg.active, false);
  }

  private async handleIncomingSignal(
    fromKey: string,
    type: RoomVoiceSignalIn['type'],
    sdp?: RTCSessionDescriptionInit,
    candidate?: RTCIceCandidateInit,
    active?: boolean,
    listenOnly?: boolean
  ) {
    if (type === 'voice_bye') {
      this.closePeer(fromKey);
      this.emit();
      return;
    }

    if (type === 'voice_hello') {
      if (this.isSpectator) return;
      if (this.micEnabled && this.localTrack) {
        // New listener (seated or spectator) arrived while we are speaking -> send offer
        if (listenOnly || !this.peers.has(fromKey)) {
          await this.connectToPeer(fromKey, true);
        } else if (active) {
          await this.attachTrackAndNegotiate(fromKey);
        }
      }
      return;
    }

    if (type === 'voice_offer' && sdp) {
      // Spectators only accept offers from seated players
      if (this.isSpectator && !fromKey.startsWith('seat:')) return;
      const entry = this.ensurePeer(fromKey);
      const pc = entry.pc;
      try {
        const offerCollision = entry.makingOffer || pc.signalingState !== 'stable';
        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) return;

        if (offerCollision) {
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushPendingIce(entry);

        // If we are seated and our mic is currently on, attach our local track before answering
        if (!this.isSpectator && this.micEnabled && this.localTrack && this.localStream) {
          this.syncLocalTrackToPeer(entry);
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription?.sdp) {
          this.sendSignal(fromKey, 'answer', { type: 'answer', sdp: pc.localDescription.sdp });
        }
      } catch {
        // ignore transient SDP negotiation failure
      }
      return;
    }

    if (type === 'voice_answer' && sdp) {
      const entry = this.peers.get(fromKey);
      if (!entry) return;
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await this.flushPendingIce(entry);
        }
      } catch {
        // ignore
      }
      return;
    }

    if (type === 'voice_ice' && candidate) {
      const entry = this.peers.get(fromKey);
      if (!entry) return;
      try {
        if (entry.pc.remoteDescription) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          entry.pendingIce.push(candidate);
        }
      } catch {
        // ignore stale ICE
      }
    }
  }

  private getAllTargetKeys(): string[] {
    const keys: string[] = [];
    for (let i = 0; i < this.seatNames.length; i++) {
      if (!this.isSpectator && i === this.localSeat) continue;
      keys.push(this.peerKeyForSeat(i));
    }
    if (this.kind === 'room' && !this.isSpectator) {
      for (const spId of this.spectatorIds) keys.push(spId);
    }
    return keys;
  }

  private ensurePeer(peerKey: string): PeerEntry {
    const existing = this.peers.get(peerKey);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    const seatIndex = parseSeatFromKey(peerKey);
    const polite = this.isSpectator ? true : seatIndex >= 0 ? this.localSeat > seatIndex : false;

    const entry: PeerEntry = {
      key: peerKey,
      seatIndex,
      pc,
      audioSender: null,
      makingOffer: false,
      ignoreOffer: false,
      polite,
      pendingIce: [],
      remoteStream: null,
      audioEl: null,
      analyser: null,
      sourceNode: null,
      gainNode: null,
      speaking: false,
      lastVoiceAt: 0,
      connected: false,
    };

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !ev.candidate.candidate) return;
      this.sendSignal(peerKey, 'ice', undefined, {
        candidate: ev.candidate.candidate,
        sdpMid: ev.candidate.sdpMid ?? null,
        sdpMLineIndex: ev.candidate.sdpMLineIndex ?? null,
      });
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      const wasConnected = entry.connected;
      entry.connected = st === 'connected';
      if (st === 'failed' || st === 'closed') {
        this.closePeer(peerKey);
        this.emit();
        return;
      }
      if (wasConnected !== entry.connected) {
        this.emit();
      }
    };

    pc.ontrack = (ev) => {
      // Spectators never send audio; only play audio coming from seated players
      if (entry.seatIndex < 0) return;
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      this.attachRemoteStream(entry, stream);
      ev.track.onended = () => {
        entry.speaking = false;
        this.emit();
      };
      this.updateVadTimer();
      this.emit();
    };

    this.peers.set(peerKey, entry);
    return entry;
  }

  private syncLocalTrackToPeer(entry: PeerEntry) {
    if (this.isSpectator || !this.localTrack || !this.localStream) return;
    if (entry.audioSender) {
      void entry.audioSender.replaceTrack(this.localTrack).then(() => {
        this.applyBitrateCap(entry.audioSender);
      }).catch(() => {});
      return;
    }
    const existingSender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
    if (existingSender) {
      entry.audioSender = existingSender;
      void existingSender.replaceTrack(this.localTrack).then(() => {
        this.applyBitrateCap(existingSender);
      }).catch(() => {});
      return;
    }
    try {
      entry.audioSender = entry.pc.addTrack(this.localTrack, this.localStream);
      this.applyBitrateCap(entry.audioSender);
    } catch {
      // ignore
    }
  }

  private async attachTrackAndNegotiate(peerKey: string) {
    if (this.isSpectator || !this.localTrack) return;
    const existing = this.peers.get(peerKey);
    if (existing && existing.audioSender) {
      await existing.audioSender.replaceTrack(this.localTrack).catch(() => {});
      this.applyBitrateCap(existing.audioSender);
      // If transceiver direction was recvonly earlier, renegotiate so remote hears us
      const tr = existing.pc.getTransceivers().find((t) => t.sender === existing.audioSender);
      if (tr && tr.direction !== 'sendrecv' && tr.direction !== 'sendonly') {
        tr.direction = peerKey.startsWith('sp') ? 'sendonly' : 'sendrecv';
        await this.makeOffer(existing);
      }
      return;
    }
    await this.connectToPeer(peerKey, true);
  }

  private async connectToPeer(peerKey: string, sendOffer: boolean) {
    if (this.isSpectator) return;
    const entry = this.ensurePeer(peerKey);
    if (this.micEnabled && this.localTrack && this.localStream) {
      this.syncLocalTrackToPeer(entry);
    }
    if (sendOffer) {
      await this.makeOffer(entry);
    }
  }

  private async makeOffer(entry: PeerEntry) {
    if (entry.makingOffer) return;
    entry.makingOffer = true;
    try {
      const offer = await entry.pc.createOffer();
      if (entry.pc.signalingState !== 'stable') return;
      await entry.pc.setLocalDescription(offer);
      if (entry.pc.localDescription?.sdp) {
        this.sendSignal(entry.key, 'offer', {
          type: 'offer',
          sdp: entry.pc.localDescription.sdp,
        });
      }
    } catch {
      // ignore
    } finally {
      entry.makingOffer = false;
    }
  }

  private applyBitrateCap(sender: RTCRtpSender | null) {
    if (!sender || typeof sender.getParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = VOICE_MAX_BITRATE;
      void sender.setParameters(params).catch(() => {});
    } catch {
      // ignore unsupported browser
    }
  }

  private async flushPendingIce(entry: PeerEntry) {
    if (entry.pendingIce.length === 0) return;
    const queued = entry.pendingIce.splice(0, entry.pendingIce.length);
    for (const c of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.audioCtx && (this.audioCtx.state as string) !== 'closed') return this.audioCtx;
    this.audioCtx = null;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.audioCtx = new Ctor();
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private attachLocalVad(stream: MediaStream) {
    this.detachLocalVad();
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.4;
      src.connect(analyser);
      this.localSource = src;
      this.localAnalyser = analyser;
    } catch {
      // ignore
    }
  }

  private detachLocalVad() {
    try {
      this.localSource?.disconnect();
    } catch {
      // ignore
    }
    this.localSource = null;
    this.localAnalyser = null;
    this.localSpeaking = false;
  }

  private attachRemoteStream(entry: PeerEntry, stream: MediaStream) {
    if (entry.remoteStream === stream && entry.audioEl) return;
    entry.remoteStream = stream;

    if (!entry.audioEl) {
      const el = document.createElement('audio');
      el.autoplay = true;
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      el.setAttribute('playsinline', '');
      el.style.display = 'none';
      document.body.appendChild(el);
      entry.audioEl = el;
    }

    entry.audioEl.srcObject = stream;

    // Route remote stream through Web Audio GainNode (works on iOS Safari where HTMLAudioElement.volume is read-only)
    // while keeping <audio> element playing muted so Chrome WebRTC keeps pumping the remote track.
    try {
      entry.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      entry.gainNode?.disconnect();
    } catch {
      // ignore
    }
    entry.sourceNode = null;
    entry.analyser = null;
    entry.gainNode = null;

    const ctx = this.ensureAudioContext();
    if (ctx) {
      try {
        if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.4;
        const gainNode = ctx.createGain();
        src.connect(analyser);
        src.connect(gainNode);
        gainNode.connect(ctx.destination);
        entry.sourceNode = src;
        entry.analyser = analyser;
        entry.gainNode = gainNode;
      } catch {
        // ignore — fallback to audioEl volume
      }
    }

    this.applyPeerOutputGain(entry);
    const playRes = entry.audioEl.play();
    if (playRes && typeof playRes.catch === 'function') {
      playRes.catch(() => {
        this.hasAudioBlocked = true;
        this.emit();
      });
    }
  }

  private computeRms(analyser: AnalyserNode): number {
    analyser.getByteTimeDomainData(this.vadBuf);
    let sumSq = 0;
    for (let i = 0; i < this.vadBuf.length; i++) {
      const norm = (this.vadBuf[i] - 128) / 128;
      sumSq += norm * norm;
    }
    return Math.sqrt(sumSq / this.vadBuf.length);
  }

  private updateVadTimer() {
    const hasAnalysers =
      Boolean(this.localAnalyser && this.micEnabled) ||
      Array.from(this.peers.values()).some((p) => Boolean(p.analyser));
    if (hasAnalysers && this.vadTimer === null) {
      this.vadTimer = window.setInterval(() => this.pollVad(), VAD_INTERVAL_MS);
    } else if (!hasAnalysers && this.vadTimer !== null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
  }

  private pollVad() {
    const now = Date.now();
    let changed = false;

    if (this.micEnabled && this.localAnalyser) {
      const rms = this.computeRms(this.localAnalyser);
      if (rms >= VAD_RMS_THRESHOLD) {
        this.localLastVoiceAt = now;
      }
      const nextLocal = now - this.localLastVoiceAt <= VAD_HOLD_MS;
      if (nextLocal !== this.localSpeaking) {
        this.localSpeaking = nextLocal;
        changed = true;
      }
    } else if (this.localSpeaking) {
      this.localSpeaking = false;
      changed = true;
    }

    for (const entry of this.peers.values()) {
      if (!entry.analyser || entry.seatIndex < 0) {
        if (entry.speaking) {
          entry.speaking = false;
          changed = true;
        }
        continue;
      }
      const muted = this.mutedSeats.has(entry.seatIndex) || (this.seatVolumes.get(entry.seatIndex) ?? 1) <= 0.001;
      if (muted) {
        if (entry.speaking) {
          entry.speaking = false;
          changed = true;
        }
        continue;
      }
      const rms = this.computeRms(entry.analyser);
      if (rms >= VAD_RMS_THRESHOLD) {
        entry.lastVoiceAt = now;
      }
      const nextSpeaking = now - entry.lastVoiceAt <= VAD_HOLD_MS;
      if (nextSpeaking !== entry.speaking) {
        entry.speaking = nextSpeaking;
        changed = true;
      }
    }

    if (changed) this.emit();
  }

  private releaseLocalMicTrack() {
    this.detachLocalVad();
    for (const entry of this.peers.values()) {
      if (entry.audioSender) {
        void entry.audioSender.replaceTrack(null).catch(() => {});
      }
    }
    if (this.localTrack) {
      try {
        this.localTrack.stop();
      } catch {
        // ignore
      }
      this.localTrack = null;
    }
    if (this.localStream) {
      try {
        this.localStream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      this.localStream = null;
    }
  }

  private closePeer(key: string) {
    const entry = this.peers.get(key);
    if (!entry) return;
    this.peers.delete(key);
    try {
      entry.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      entry.gainNode?.disconnect();
    } catch {
      // ignore
    }
    if (entry.audioEl) {
      try {
        entry.audioEl.pause();
        entry.audioEl.srcObject = null;
        entry.audioEl.remove();
      } catch {
        // ignore
      }
    }
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // ignore
    }
    this.updateVadTimer();
  }

  private teardownAll(resetPerPeerPrefs: boolean) {
    this.micEnabled = false;
    this.micBusy = false;
    this.micError = '';
    this.hasAudioBlocked = false;
    this.releaseLocalMicTrack();
    for (const key of [...this.peers.keys()]) {
      this.closePeer(key);
    }
    if (this.vadTimer !== null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (resetPerPeerPrefs) {
      this.mutedSeats.clear();
      this.seatVolumes.clear();
    }
  }

  private sendHello(active: boolean) {
    if (this.kind === 'room') {
      this.transport.sendRoomVoice({
        type: 'voice_hello',
        active: this.isSpectator ? false : active,
        listenOnly: this.isSpectator,
      });
    } else if (this.kind === 'party') {
      this.transport.sendPartyVoice({ kind: 'hello', active });
    }
  }

  private sendBye() {
    if (this.kind === 'room') {
      this.transport.sendRoomVoice({ type: 'voice_bye' });
    } else if (this.kind === 'party') {
      this.transport.sendPartyVoice({ kind: 'bye' });
    }
  }

  private sendSignal(
    toKey: string,
    kind: 'offer' | 'answer' | 'ice',
    sdp?: { type: 'offer' | 'answer'; sdp: string },
    candidate?: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }
  ) {
    if (this.kind === 'room') {
      this.transport.sendRoomVoice({
        type: kind === 'offer' ? 'voice_offer' : kind === 'answer' ? 'voice_answer' : 'voice_ice',
        to: toKey,
        sdp,
        candidate,
      });
    } else if (this.kind === 'party') {
      this.transport.sendPartyVoice({ kind, sdp, candidate });
    }
  }
}
