import { clampPose, type ParamId, type Pose } from "./params.ts";

const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
/** Starts and stops more softly than `smooth`. */
const glide = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * t * (t * (6 * t - 15) + 10); };

/** How far everything goes with the weight fully on one leg. Here is the place to change how it feels. */
const LEAN = { hips: 4.6, chest: 4.5, head: 7, turn: 3, dip: 2.2 };
/** How much further the chest and the shoulders rise with a breath. */
const AIR = { chest: 3, shoulders: 1.6 };
/** Slowly closing the eyes, in seconds. */
const CLOSE = 0.45, OPEN = 0.6;
const HANDOVER = 0.7;

export type Stand = { followThrough?: boolean; tracked?: boolean; /** Asleep, or in a held pose: only the breathing goes on. */ quiet?: boolean; expression?: boolean; /** Its arms are parts of their own. */ arms?: boolean };

/**
 * Standing as somebody really stands: the weight rests on one leg for a while and then goes over to the other. The hips
 * lead, the chest follows, and the head stays behind and tilts back. It adds to the pose, and a followed face stops it.
 */
export function createStanding(random: () => number = Math.random): { step(pose: Pose, seconds: number, how?: Stand): Pose } {
  const between = (a: number, b: number) => a + random() * (b - a);
  let time = random() * 100, share = 1, calm = 1, own = 1;
  // Where the weight comes from and goes to: -1 is fully image left.
  let from = 0, to = 0, since = 0, length = 1, rest = between(0.3, 1), side = random() < 0.5 ? -1 : 1;
  let chest = 0, head = 0, late = 0, eyes = between(4, 8), shut = 0, closing = 0;

  const shift = (dt: number) => {
    since += dt;
    if (since > length + rest) {
      from = to;
      since = 0;
      // Mostly to the other leg. Now and then it only settles somewhere near the middle.
      if (random() < 0.78) { to = side * between(0.65, 1); side = -side; } else to = between(-0.3, 0.3);
      length = between(0.9, 1.3) + 0.35 * Math.abs(to - from);
      rest = between(1.6, 4.6);
    }
    return from + (to - from) * glide(since / length);
  };

  /** 0 is open and 1 is shut. */
  const lids = (dt: number) => {
    if ((eyes -= dt) <= 0) { shut = between(0.6, 1.5); closing = 0; eyes = CLOSE + shut + OPEN + between(5, 12); }
    if (!shut) return 0;
    closing += dt;
    if (closing > CLOSE + shut + OPEN) { shut = 0; return 0; }
    return smooth(closing / CLOSE) * smooth((CLOSE + shut + OPEN - closing) / OPEN);
  };

  return {
    step(pose, seconds, { followThrough = false, tracked = false, quiet = false, expression = false, arms = false } = {}) {
      // A page that was asleep carries on where it was.
      const dt = Math.min(0.1, Math.max(0, seconds)), toward = (now: number, on: boolean, long: number) => Math.min(1, Math.max(0, now + (on ? dt : -dt) / long));
      time += dt;
      share = toward(share, !tracked, HANDOVER);
      calm = toward(calm, !quiet, 1.2);
      own = toward(own, !expression, 0.35);
      const weight = shift(dt), follow = (now: number, goal: number, lag: number) => now + (goal - now) * (1 - Math.exp(-dt / lag));
      chest = follow(chest, weight, 0.16);
      late = follow(late, weight, 0.2);
      head = follow(head, late, 0.25);
      const all = smooth(share), k = all * smooth(calm), breath = pose.ParamBreath - 0.5, closed = lids(dt), out = { ...pose };
      const plus = (id: ParamId, v: number) => { if (v) out[id] += v; };
      plus("ParamBodyAngleZ", k * LEAN.hips * weight);
      plus("ParamBodyAngleX", k * LEAN.chest * chest);
      if (followThrough && since < length) {
        // Load the supporting leg briefly, then counterbalance as the weight arrives.
        const phase = since / length, travel = (to - from) * k * smooth(own);
        const pulse = (start: number, end: number) => Math.sin(Math.PI * Math.max(0, Math.min(1, (phase - start) / (end - start)))) ** 2;
        const load = pulse(0, 0.28), settle = pulse(0.63, 1);
        plus("ParamBodyAngleZ", travel * (-0.52 * load + 0.36 * settle));
        plus("ParamBodyAngleY", -Math.abs(travel) * (0.42 * load + 0.32 * settle));
        plus("ParamAngleZ", travel * (0.55 * load - 0.72 * settle));
      }
      // On its way over, the body sinks a little.
      const passing = since < length ? Math.min(1, Math.abs(to - from)) * Math.sin(Math.PI * glide(since / length)) : 0;
      plus("ParamBodyAngleY", all * AIR.chest * breath - k * LEAN.dip * passing);
      plus("ParamAngleZ", -k * LEAN.head * head);
      plus("ParamAngleX", k * LEAN.turn * head);
      const wave = (speed: number, at: number) => Math.sin(time * speed + at) + 0.5 * Math.sin(time * speed * 1.73 + at * 2);
      if (arms) {
        // They hang loosely: the elbows give more than the shoulders, and each arm goes its own way.
        plus("ParamArmLA", k * (1.6 * wave(0.53, 0) + 2 * chest));
        plus("ParamArmRA", k * (1.6 * wave(0.61, 2) - 2 * chest));
        plus("ParamArmLB", k * 2.6 * wave(0.67, 4));
        plus("ParamArmRB", k * 2.6 * wave(0.59, 1));
      } else for (const id of ["ParamArmLA", "ParamArmRA"] as const) plus(id, all * AIR.shoulders * breath);
      const open = 1 - k * smooth(own) * closed;
      out.ParamEyeLOpen *= open;
      out.ParamEyeROpen *= open;
      return clampPose(out);
    },
  };
}
