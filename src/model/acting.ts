import { clampPose, type ParamId, type Pose } from "./params.ts";

/** Small things he can be asked to do. */
export const ACTS = ["wag", "startle", "vape"] as const;
export type ActName = (typeof ACTS)[number];

const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
/** How long it takes to fall asleep and to wake up. */
const SINK = 2.6, WAKE = 1.2;
const WAG = 4, START = 1.6;
/** How far he nods to music, in degrees. */
const NOD = 4;

/**
 * What he does when asked, laid over the pose, wherever that comes from: sleeping, wagging, hearing a noise and nodding to music.
 * With nothing asked, the pose stays exactly as it is.
 */
export function createActing(): {
  step(pose: Pose, seconds: number): Pose; sleep(on: boolean): void; wag(): void; startle(): void;
  /** A beat was heard, and the next is expected this many seconds later. */ beat(seconds: number): void;
  /** How gladly the tail wags, from 0 to 1. */ joy(): number; asleep(): boolean;
} {
  let sleeping = false, share = 0, time = 0, wag = 0, start = Infinity;
  const music = { period: 0.5, phase: 0, left: 0, share: 0 };
  return {
    sleep(on) { sleeping = on; },
    asleep: () => sleeping,
    wag() { wag = WAG; },
    startle() { if (!sleeping && start >= START) start = 0; },
    beat(seconds) {
      if (sleeping) return;
      if (!music.share) music.phase = 0;
      // Drawn toward the beat instead of set to it, so that his head does not jerk.
      music.phase -= (music.phase - Math.round(music.phase)) * 0.35;
      music.period += (seconds - music.period) * (music.share ? 0.3 : 1);
      music.left = seconds * 2.2;
    },
    joy: () => (wag > 0 && !sleeping ? 1 : 0),
    step(pose, seconds) {
      const dt = Math.min(0.1, Math.max(0, seconds));
      time += dt;
      wag = Math.max(0, wag - dt);
      start += dt;
      share = Math.min(1, Math.max(0, share + (sleeping ? dt / SINK : -dt / WAKE)));
      music.left -= dt;
      music.phase += dt / music.period;
      const wanted = music.left > 0 && !sleeping ? 1 : 0;
      music.share += (wanted - music.share) * (1 - Math.exp(-dt / 0.5));
      if (!wanted && music.share < 0.003) music.share = 0;
      if (!share && !music.share && start >= START) return pose;

      const out = { ...pose };
      if (music.share) {
        const down = music.share * (0.5 + 0.5 * Math.cos(music.phase * 2 * Math.PI));
        out.ParamAngleY -= NOD * down;
        out.ParamBodyAngleY -= 1.2 * down;
      }
      if (start < START) {
        const k = smooth(start / 0.14) * smooth((START - start) / 0.9);
        for (const [id, v] of [["ParamEarL", 1], ["ParamEarR", 1], ["ParamBrowLY", 0.6], ["ParamBrowRY", 0.6], ["ParamAngleY", 3]] as [ParamId, number][]) out[id] += k * v;
        out.ParamEyeLOpen *= 1 + 0.25 * k;
        out.ParamEyeROpen *= 1 + 0.25 * k;
      }
      if (share) {
        const k = smooth(share), breath = Math.sin((time / 5) * 2 * Math.PI);
        const asleep: Pose = {
          ...clampPose({}), ParamBreath: pose.ParamBreath, ParamEyeLOpen: 0, ParamEyeROpen: 0, ParamAngleY: -13 + 1.6 * breath, ParamAngleZ: 6 + 0.8 * Math.sin(time * 0.4), ParamBodyAngleY: -2 + 1.2 * breath,
          ParamBodyAngleX: 0.8 * Math.sin(time * 0.31), ParamBrowLY: -0.2, ParamBrowRY: -0.2, ParamEarL: -0.4, ParamEarR: -0.4,
        };
        for (const id of Object.keys(out) as ParamId[]) out[id] += (asleep[id] - out[id]) * k;
      }
      return clampPose(out);
    },
  };
}
