import { clampPose, type ParamId, type Pose } from "./params.ts";

/** Small things he can be asked to do. */
export const CUES = ["listen", "nod", "look_left", "look_right", "look_camera"] as const;
export type Cue = (typeof CUES)[number];
export const ACTS = ["wag", "startle", "vape", ...CUES] as const;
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
export function createActing(): Record<Cue, () => void> & {
  step(pose: Pose, seconds: number, blocked?: boolean): Pose; sleep(on: boolean): void; wag(): void; startle(): void;
  /** A beat was heard, and the next is expected this many seconds later. */ beat(seconds: number): void;
  /** How gladly the tail wags, from 0 to 1. */ joy(): number; asleep(): boolean;
} {
  let sleeping = false, share = 0, time = 0, wag = 0, start = Infinity;
  // Gaze and nod run independently so an acknowledgement can keep eye contact.
  let target = 0, focus = 0, listen = 0, nod = Infinity;
  let eyes = 0, neck = 0, interest = 0, direction = 0, turn = 0;
  function clear() {
    focus = listen = eyes = neck = interest = direction = turn = 0;
    nod = Infinity;
  }
  function look(x: number) {
    if (sleeping || share) return;
    target = x;
    focus = 2.2;
    listen = 0;
  }
  const music = { period: 0.5, phase: 0, left: 0, share: 0 };
  return {
    sleep(on) { sleeping = on; if (on) clear(); },
    look_left() { look(-1); },
    look_right() { look(1); },
    look_camera() { look(0); },
    listen() {
      if (sleeping || share) return;
      look(0);
      listen = focus = 2.8;
      nod = -0.7;
    },
    nod() { if (!sleeping && !share && (nod < 0 || nod >= .85)) nod = 0; },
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
    step(pose, seconds, blocked = false) {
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
      if (blocked || start < START) clear();
      const attending = focus > 0 || eyes > .001 || neck > .001 || interest > .001;
      const dipping = nod < .85;
      if (!share && !music.share && start >= START && !attending && !dipping) return pose;

      const out = { ...pose };
      if (attending) {
        const ease = (v: number, to: number, lag: number) => v + (to - v) * (1 - Math.exp(-dt / lag));
        const active = focus > 0;
        eyes = ease(eyes, +active, active ? .06 : .14);
        neck = ease(neck, +active, active ? .32 : .3);
        direction = ease(direction, active ? target : 0, active ? .06 : .14);
        turn = ease(turn, active ? target : 0, active ? .32 : .3);
        interest = ease(interest, +(listen > 0), listen > 0 ? .18 : .32);
        focus -= dt;
        listen -= dt;
        out.ParamEyeBallX = (1 - eyes) * pose.ParamEyeBallX + .64 * direction;
        out.ParamEyeBallY *= 1 - eyes * .85;
        out.ParamAngleX = (1 - neck * .8) * pose.ParamAngleX + 7 * turn;
        out.ParamBodyAngleX += 1.6 * turn;
        // Let a frown soften the curious tilt and brow lift as the expression changes.
        const warmth = interest * (1 - .8 * Math.max(0, pose.ParamMouthFrown));
        out.ParamAngleZ += 4 * warmth;
        out.ParamBrowLY += .23 * warmth;
        out.ParamBrowRY += .13 * warmth;
        out.ParamEarL += .26 * warmth;
        out.ParamEarR += .16 * warmth;
      }
      if (dipping) {
        nod += dt;
        const pulse = (t: number, length: number) => t > 0 && t < length ? Math.sin(Math.PI * t / length) ** 2 : 0;
        out.ParamAngleY += -6 * pulse(nod,.52) + 1.3 * pulse(nod - .4,.45);
        out.ParamBodyAngleY -= 1.4 * pulse(nod - .08,.62);
      }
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
