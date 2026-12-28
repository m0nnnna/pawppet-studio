import type { Keys } from "./deform.ts";
import type { Pace } from "./format.ts";
import { clampPose, type ParamId, type Pose } from "./params.ts";

const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
/** Up in `rise` seconds, and down again just before `length`. */
const swell = (t: number, length: number, rise: number) => smooth(t / rise) * smooth((length - t) / rise);
const pulse = (t: number) => (t > 0 && t < 1 ? Math.sin(t * Math.PI) ** 2 : 0);

/** What a moment adds to the pose, and by how much it opens the eyes. */
type Added = { add: Partial<Pose>; lids?: number };
/** `quiet`: the typing stops. `mild`: it fits any expression. */
type Moment = { length: number; often: number; quiet?: true; mild?: true; at(t: number, away: number, acts: boolean): Added };

/** With `acts` the eyes are this much ahead of the head, in seconds. */
const LEAD = 0.2;

/** Small things somebody does now and then. `away` is the direction away from the screen: 1 is image right. */
const PLAY = {
  glance: { length: 2.4, often: 1.3, mild: true, at: (t, away, acts) => { const k = swell(t, 2.4, 0.35), eyes = acts ? swell(t, 2.4, 0.16) : k, head = acts ? swell(t - LEAD, 2.4 - LEAD, 0.4) : k; return { add: { ParamAngleX: away * 11 * head, ParamAngleY: 5 * head, ParamEyeBallX: away * 0.9 * eyes, ParamEyeBallY: 0.5 * eyes, ParamBrowLY: 0.3 * k, ParamBrowRY: 0.3 * k }, lids: 1 + 0.12 * k }; } },
  tilt: { length: 3, often: 1, mild: true, at: (t, away) => { const k = swell(t, 3, 0.6); return { add: { ParamAngleZ: away * 8 * k, ParamBrowLY: 0.35 * k, ParamEarL: 0.3 * k } }; } },
  "double blink": { length: 0.6, often: 0.8, mild: true, at: (t) => ({ add: {}, lids: 1 - pulse(t / 0.27) - pulse((t - 0.31) / 0.27) }) },
  sigh: { length: 3.2, often: 0.8, at: (t) => {
    const air = smooth(t / 0.9) * smooth((1.7 - t) / 0.7), out = smooth((t - 1.2) / 0.5) * smooth((3.2 - t) / 0.8), lift = swell(t, 3.2, 1.3);
    return { add: { ParamBodyAngleY: 4 * air - 3 * out, ParamArmLA: 3.5 * lift, ParamArmRA: 3.5 * lift, ParamAngleY: 4 * air - 6 * out, ParamMouthOpenY: 0.24 * out, ParamMouthForm: -0.4 * out, ParamBrowLForm: 0.3 * out, ParamBrowRForm: 0.3 * out, ParamEarL: -0.4 * out, ParamEarR: -0.4 * out }, lids: 1 - 0.45 * out };
  } },
  smile: { length: 3.4, often: 1, at: (t) => { const k = swell(t, 3.4, 0.5); return { add: { ParamMouthForm: 0.75 * k, ParamBrowLY: 0.25 * k, ParamBrowRY: 0.25 * k, ParamAngleZ: 3 * k, ParamEarL: 0.35 * k, ParamEarR: 0.35 * k } }; } },
  perk: { length: 1.9, often: 1, at: (t) => { const k = swell(t, 1.9, 0.2); return { add: { ParamEarL: k, ParamEarR: k, ParamBrowLY: 0.5 * k, ParamBrowRY: 0.5 * k, ParamAngleY: 4 * k }, lids: 1 + 0.2 * k }; } },
  doze: { length: 5.4, often: 0.45, quiet: true, at: (t) => {
    const awake = smooth((t - 3.5) / 0.2), sunk = smooth(t / 3) * (1 - awake), start = awake * smooth((5.4 - t) / 1.2);
    return { add: { ParamAngleY: -14 * sunk + 4 * start, ParamAngleZ: 5 * sunk, ParamAngleX: 3 * start * Math.sin((t - 3.5) * 17) * smooth((4.4 - t) / 0.8), ParamEarL: 0.8 * start - 0.5 * sunk, ParamEarR: 0.8 * start - 0.5 * sunk, ParamBrowLY: 0.6 * start, ParamBrowRY: 0.6 * start }, lids: 1 - 0.95 * sunk + 0.2 * start };
  } },
  stretch: { length: 4.4, often: 0.45, quiet: true, at: (t, away) => { const k = swell(t, 4.4, 1); return { add: { ParamArmLA: 7.5 * k, ParamArmRA: 7.5 * k, ParamBodyAngleY: 6 * k, ParamAngleY: 11 * k, ParamAngleZ: away * 6 * k, ParamMouthOpenY: 0.4 * k, ParamMouthForm: -0.45 * k, ParamEarL: -0.45 * k, ParamEarR: -0.45 * k }, lids: 1 - k }; } },
} satisfies Record<string, Moment>;
export type MomentName = keyof typeof PLAY;
export const MOMENTS = Object.keys(PLAY) as MomentName[];

/** How long the face that is followed takes to have the head, eyes and mouth to itself. */
const HANDOVER = 0.7;

/**
 * What somebody does without thinking: reading, typing, looking around, and now and then something bigger.
 * It adds to the pose. A followed face has its head, eyes and mouth to itself, and only the typing goes on.
 * While an `expression` is on, nothing else plays on the face. Without `types` only real key presses move its hands.
 */
export function createLife(random: () => number = Math.random, pace: Pace = { tilt: 1, tempo: 1, dwell: 1 }): { step(pose: Pose, seconds: number, tracked: boolean, screen?: "left" | "right", expression?: boolean, types?: boolean, acts?: boolean): Pose; moment(): MomentName | null; /** The hands on the keyboard, for characters that show them. */ keys(): Keys; /** Type only with `press`, for real key presses, instead of by itself. */ follow(on: boolean): void; /** A key was hit, by the hand at image left (0) or right (1). */ press(hand: 0 | 1): void } {
  const between = (a: number, b: number) => a + random() * (b - a);
  let time = random() * 100, share = 1;
  let current: MomentName | null = null, last: MomentName | null = null, since = 0, wait = between(2, 5), strength = 1;
  const eye = { x: 0, y: 0, toX: -0.8, toY: 0.3, hold: 0 }, head = { x: 0, y: 0 };
  let typing = false, spell = between(0.5, 1.5);
  // Most hands are out of the picture, so typing shows in shoulders that slowly shift. Quick taps would look like a twitch.
  const shoulders = { ParamArmLA: { goal: 0, hold: 0, near: 0, at: 0 }, ParamArmRA: { goal: 0, hold: 0, near: 0, at: 0 } };

  const fingers = Array.from({ length: 8 }, () => ({ up: 0, near: 0, at: 0 })), hands = [{ goal: 0, at: 0 }, { goal: 0, at: 0 }];
  let next = 0, left = true, followed = false, pressed = 0;

  const { tilt, tempo, dwell } = pace;
  const look = (dt: number, reads: boolean) => {
    eye.hold -= dt / dwell;
    if (eye.hold <= 0) {
      if (reads) {
        eye.toX += between(0.25, 0.5);
        eye.hold = random() < 0.08 ? between(0.9, 1.8) : between(0.22, 0.55);
        if (eye.toX > 0.9) { eye.toX = -0.9; eye.toY -= 0.16; }
        if (eye.toY < -0.45) eye.toY = between(0.2, 0.5);
      } else {
        const aside = random() < 0.35;
        [eye.toX, eye.toY] = aside ? [between(0.35, 0.8) * (random() < 0.5 ? -1 : 1), between(-0.3, 0.4)] : [between(-0.12, 0.12), between(-0.1, 0.1)];
        eye.hold = aside ? between(0.6, 1.6) : between(1.5, 4.5);
      }
    }
    // Eyes jump and then rest. The head comes after them, slowly.
    const far = Math.hypot(eye.toX - eye.x, eye.toY - eye.y), part = far ? Math.min(1, (12 * dt) / far) : 0, follow = 1 - Math.exp(-dt / 0.8);
    eye.x += (eye.toX - eye.x) * part;
    eye.y += (eye.toY - eye.y) * part;
    head.x += (eye.x - head.x) * follow;
    head.y += (eye.y - head.y) * follow;
  };

  const type = (dt: number, may: boolean, types: boolean) => {
    spell -= dt;
    if (followed) typing = pressed > 0;
    else if (!types) typing = false;
    else if (spell <= 0) { typing = !typing; spell = typing ? between(2.5, 6.5) : between(0.8, 3); }
    const on = typing && may, ease = 1 - Math.exp(-dt / 0.5);
    for (const one of Object.values(shoulders)) {
      one.hold -= dt;
      if (!on) one.goal = one.hold = 0;
      else if (one.hold <= 0) { one.goal = between(0.3, 4); one.hold = between(1, 2.4); }
      // Eased twice, so that it also starts softly.
      one.near += (one.goal - one.near) * ease;
      one.at += (one.near - one.at) * ease;
    }
  };

  /** One finger after another goes up and comes down on a key, mostly from one hand and then the other. */
  const tap = (dt: number, on: boolean) => {
    if (on && !followed && (next -= dt) <= 0) {
      if (random() < 0.7) left = !left;
      fingers[(left ? 0 : 4) + Math.floor(random() * 3.999)].up = 0.09;
      const hand = hands[left ? 0 : 1];
      if (random() < 0.3) hand.goal = between(-1, 1);
      next = random() < 0.12 ? between(0.35, 0.8) : between(0.12, 0.26);
    }
    // Eased twice, so that a finger does not jerk.
    const ease = 1 - Math.exp(-dt / 0.032);
    pressed -= dt;
    for (const f of fingers) {
      f.near += ((f.up > 0 ? 1 : 0) - f.near) * ease;
      f.at += (f.near - f.at) * ease;
      f.up -= dt;
    }
    for (const h of hands) h.at += ((on ? h.goal : 0) - h.at) * (1 - Math.exp(-dt / 0.25));
  };

  return {
    moment: () => current,
    follow(on) { followed = on; pressed = 0; },
    press(hand) {
      // The finger that has rested longest, or one of the others, so that quick typing goes through all of them.
      const mine = fingers.slice(hand * 4, hand * 4 + 4), free = mine.filter((f) => f.at < 0.3 && f.up <= 0), from = free.length ? free : mine;
      from[Math.floor(random() * from.length * 0.999)].up = 0.09;
      if (random() < 0.15) hands[hand].goal = between(-1, 1);
      pressed = 1;
    },
    keys: () => ({ fingers: fingers.map((f) => f.at), drift: [hands[0].at, hands[1].at] }),
    step(pose, seconds, tracked, screen, expression = false, types = true, acts = false) {
      const fits = (m: MomentName) => !expression || (PLAY[m] as Moment).mild === true;
      // A page that was asleep carries on where it was.
      const dt = Math.min(0.1, Math.max(0, seconds)), away = screen === "right" ? -1 : 1;
      time += dt;
      share = Math.min(1, Math.max(0, share + (tracked ? -dt : dt) / HANDOVER));
      if (current) {
        since += dt;
        if (!fits(current)) strength = Math.max(0, strength - dt / 0.35);
        if (since >= PLAY[current].length || !strength) { [last, current] = [current, null]; wait = between(3.2, 8); }
      } else if ((wait -= dt) <= 0) {
        const others = MOMENTS.filter((m) => m !== last && fits(m)), all = others.reduce((sum, m) => sum + PLAY[m].often, 0);
        let at = random() * all;
        current = others.find((m) => (at -= PLAY[m].often) < 0) ?? others[0];
        since = 0;
        strength = 1;
      }
      const moment: Moment | null = current && PLAY[current], now: Added = moment ? moment.at(since, away, acts) : { add: {} };
      look(dt, screen !== undefined);
      const may = screen !== undefined && !(moment?.quiet && share > 0);
      type(dt, may, types);
      tap(dt, followed ? pressed > 0 : may && typing);

      const k = smooth(share), out: Pose = { ...pose }, plus = (id: ParamId, v: number) => { if (v) out[id] += v; };
      plus("ParamAngleX", k * (2.6 * Math.sin(time * 0.43) + 1.5 * Math.sin(time * 0.97 + 1) + 2.4 * head.x));
      plus("ParamAngleY", k * (1.8 * Math.sin(time * 0.37 + 2) + 1.2 * Math.sin(time * 1.13) + 2.5 * head.y));
      plus("ParamAngleZ", k * tilt * (2.4 * Math.sin(time * tempo * 0.31 + 4) + 1.4 * Math.sin(time * tempo * 0.79)));
      plus("ParamEyeBallX", k * eye.x);
      plus("ParamEyeBallY", k * eye.y);
      for (const [id, v] of Object.entries(now.add) as [ParamId, number][]) plus(id, k * strength * v);
      const lids = Math.max(0, 1 + k * strength * ((now.lids ?? 1) - 1));
      out.ParamEyeLOpen *= lids;
      out.ParamEyeROpen *= lids;
      for (const id of ["ParamArmLA", "ParamArmRA"] as const) plus(id, shoulders[id].at);
      return clampPose(out);
    },
  };
}
