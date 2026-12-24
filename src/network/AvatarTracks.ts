import type { RemoteAvatarState as Pose } from '../types/game';

type Sample = { pose: Pose; time: number };
type Track = {
  samples: Sample[];
  arrival: number;
  interval: number;
  renderedAt: number;
  visual: Pose;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const turn = (a: number, b: number, t: number) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

// Wall-clock seconds, independent of the capped game simulation delta.
// Sender timestamps provide spacing only. Peers need not share a clock.
export class AvatarTracks<K> {
  private readonly tracks = new Map<K, Track>();
  readonly visual = new Map<K, Pose>();

  delete(key: K) {
    this.tracks.delete(key);
    this.visual.delete(key);
  }

  clear() {
    this.tracks.clear();
    this.visual.clear();
  }

  push(key: K, state: Pose, now: number, cadence: number): boolean {
    if (!state || ![state.x, state.z, state.yaw].every(Number.isFinite)) return false;
    const track = this.tracks.get(key);
    const last = track?.samples[track.samples.length-1];
    const elapsed = track ? now - track.arrival : 0;
    const sent = ((state.sentAtMs ?? 0) - (last?.pose.sentAtMs ?? 0)) / 1000;
    // Unordered WebRTC or a delayed frame when switching transports.
    if (last && elapsed < 1 && state.seq != null && last.pose.seq != null &&
        state.seq <= last.pose.seq && sent <= 0) return false;

    const pose = { ...state };
    pose.speed = pose.mode === 'walk' ? clamp(pose.speed ?? 1.8, 0, 5) : 0;
    if (pose.mode === 'walk' && pose.speed < .08) pose.mode = 'idle';
    pose.tipX ??= 0;
    pose.tipY ??= 0;
    pose.pitch ??= 0;
    pose.lookYaw ??= pose.yaw;
    if (!track || !last || Math.hypot(pose.x-last.pose.x, pose.z-last.pose.z) > 2.2 ||
        (pose.mode === 'sit') !== (last.pose.mode === 'sit')) {
      const visual = { ...pose };
      this.tracks.set(key, { samples: [{pose,time:now}], arrival:now, interval:cadence, renderedAt:now, visual });
      this.visual.set(key, visual);
      return true;
    }

    let time = now;
    const staleGap = Math.max(.45, cadence * 2.6);
    if (elapsed > staleGap) {
      // Do not interpolate a new step over the entire stationary period.
      track.samples = [{ pose: track.visual.mode === 'idle' ? {...track.visual} : last.pose, time: now-cadence }];
      track.interval = cadence;
    } else {
      const gap = sent > 0 && sent < staleGap ? sent : elapsed;
      if (gap > .025) track.interval = mix(track.interval, clamp(gap, cadence*.7, cadence*1.35), .25);
      // Absorb delivery jitter without accumulating clock drift.
      time = Math.max(last.time+.001, clamp(mix(last.time+gap, now, .18), now-.09, now+.045));
    }
    track.samples.push({pose,time});
    if (track.samples.length > 8) track.samples.shift();
    track.arrival = now;
    return true;
  }

  sample(now: number, dt: number) {
    for (const track of this.tracks.values()) {
      const queue = track.samples;
      const last = queue[queue.length-1];
      const lag = clamp(track.interval*.86+.016, .055, .26);
      const time = Math.max(track.renderedAt, now-lag);
      track.renderedAt = time;
      while (queue.length > 2 && queue[1].time <= time) queue.shift();
      const a = queue[0], b = queue[1] ?? a;
      const span = Math.max(.001, b.time-a.time);
      const t = a === b ? 1 : clamp((time-a.time)/span, 0, 1);
      const p = a.pose, q = b.pose;
      const out = track.visual;
      const mode = t < (p.mode === 'walk' ? .9 : .35) ? p.mode : q.mode;
      let x = mix(p.x,q.x,t), z = mix(p.z,q.z,t);
      if (time > last.time && q.mode === 'walk' && p.mode === 'walk') {
        // Continue only along measured travel, including strafing/backpedalling.
        const dx = q.x-p.x, dz = q.z-p.z;
        const ahead = Math.min(.075, time-last.time);
        const distance = Math.hypot(dx,dz);
        const factor = Math.min(ahead/span, (q.speed ?? 0)*ahead / Math.max(.001,distance), 1);
        x += dx*factor;
        z += dz*factor;
      }
      const stale = now-track.arrival > Math.max(.45, track.interval * 2.6);
      const follow = 1-Math.exp(-34*dt);
      out.x = mix(out.x,stale ? q.x : x,follow);
      out.z = mix(out.z,stale ? q.z : z,follow);
      out.yaw = turn(out.yaw,turn(p.yaw,q.yaw,t),follow);
      out.lookYaw = turn(out.lookYaw ?? out.yaw,turn(p.lookYaw ?? p.yaw,q.lookYaw ?? q.yaw,t),follow);
      out.pitch = mix(out.pitch ?? 0, mix(p.pitch ?? 0,q.pitch ?? 0,t),follow);
      out.mode = stale && mode === 'walk' ? 'idle' : mode;
      out.speed = out.mode === 'walk' ? mix(p.speed ?? 0,q.speed ?? 0,t) : 0;
      out.idleSinceMs = q.idleSinceMs;
      out.sitSeat = q.sitSeat;
      out.aimAngle = turn(p.aimAngle,q.aimAngle,t);
      out.pullback = mix(p.pullback,q.pullback,t);
      out.elevationDeg = mix(p.elevationDeg,q.elevationDeg,t);
      out.tipX = mix(p.tipX,q.tipX,t);
      out.tipY = mix(p.tipY,q.tipY,t);
    }
    return this.visual;
  }
}

// Slow down only predictable motion on the relay. Aiming and changes in
// direction keep their original cadence. Mode changes bypass this timer.
export function avatarInterval(spectator: boolean, direct: boolean, body: boolean, steadyWalk: boolean) {
  if (direct) return .048;
  if (spectator) return steadyWalk ? .30 : .25;
  if (!body) return .16;
  return steadyWalk ? .125 : .095;
}
