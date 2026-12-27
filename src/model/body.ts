import { type ArmsFrame, checkArms } from "./arm-tracking.ts";

/**
 * The upper body as the webcam sees it. Lengths are in shoulder widths, so coming closer changes nothing. Degrees, as in
 * a FaceFrame: positive goes to the person's own left, tips toward their left shoulder, turns to their left, and rises.
 */
export type BodyFrame = {
  x: number; y: number; tilt: number; turn: number;
  /** Shoulder width as a share of the picture's height. */
  width: number;
  /** Milliseconds. */
  at: number;
  /** Only while arms are followed. */
  arms?: ArmsFrame;
};
export type Point = { x: number; y: number; z: number; visibility: number };
/** How far the body is from neutral, and how much it counts, from 0 to 1. */
export type Lean = { x: number; y: number; tilt: number; turn: number; share: number };

/** How strongly the character follows. Here is the place to change how it feels. */
export const FOLLOW = {
  /** Per shoulder width sideways, per degree of turning, per shoulder width up, and per degree of tilt. */
  slide: 18, turn: 0.14, rise: 18, tilt: 0.7,
  /** How much of the character's own body tilt its head already gets by sitting on the body. */
  carried: 0.86,
};

/** Turned further than this, the shoulders cover each other, and the numbers mean little. */
const EDGE_ON = 65;
const LEFT = 11, RIGHT = 12, SURE = 0.5;
const deg = (rad: number) => (rad * 180) / Math.PI + 0;

/** Read the body tracker's result: `points` as shares of the picture, `world` in meters. Null unless both shoulders show. */
export function fromPoseLandmarks(points: Point[], world: Point[], aspect: number, at: number): BodyFrame | null {
  const [l, r, wl, wr] = [points[LEFT], points[RIGHT], world[LEFT], world[RIGHT]];
  if (!l || !r || !wl || !wr || !(Math.min(l.visibility, r.visibility) >= SURE)) return null;
  const dx = (l.x - r.x) * aspect, dy = l.y - r.y;
  if (dx <= 0) return null; // seen from behind, or mixed up
  const turn = deg(Math.atan2(wl.z - wr.z, Math.max(0.01, wl.x - wr.x)));
  if (Math.abs(turn) > EDGE_ON) return null;
  // Turned shoulders look narrower, which must not look like moving away.
  const width = Math.hypot(dx, dy) / Math.max(0.75, Math.cos((turn * Math.PI) / 180));
  return checkBody({ x: (((l.x + r.x) / 2 - 0.5) * aspect) / width, y: (0.5 - (l.y + r.y) / 2) / width, tilt: deg(Math.atan2(dy, dx)), turn, width, at });
}

/** Check a frame that came from another page. */
export function checkBody(data: unknown): BodyFrame | null {
  const b = data as BodyFrame | null;
  if (typeof b !== "object" || !b || ![b.x, b.y, b.tilt, b.turn, b.width, b.at].every(Number.isFinite)) return null;
  if (b.width < 0.02 || Math.max(Math.abs(b.x), Math.abs(b.y)) > 50 || Math.max(Math.abs(b.tilt), Math.abs(b.turn)) > 90) return null;
  const arms = checkArms(b.arms);
  return { x: b.x + 0, y: b.y + 0, tilt: b.tilt, turn: b.turn, width: b.width, at: b.at, ...(arms && { arms }) };
}

const TAKES_OVER = 0.5;
/** In shoulder widths. More than this is a misreading, or a person walking off. */
const furthest = (v: number) => Math.min(1, Math.max(-1, v));
/** Follows the body, and hands over gently when it appears or gets lost. */
export function createLean(): { step(body: BodyFrame | null, zero: BodyFrame | null, seconds: number): Lean | null } {
  let last: Omit<Lean, "share"> | null = null, amount = 0;
  return {
    step(body, zero, seconds) {
      const seen = body && zero, change = Math.max(0, seconds) / TAKES_OVER;
      if (seen) last = { x: furthest(body.x - zero.x), y: furthest(body.y - zero.y), tilt: body.tilt - zero.tilt, turn: body.turn - zero.turn };
      amount = Math.min(1, Math.max(0, amount + (seen ? change : -change)));
      return last && amount ? { ...last, share: amount * amount * (3 - 2 * amount) } : null;
    },
  };
}

const STEADY = 1000, FIDGET = { x: 0.15, y: 0.15, tilt: 6 };
/** Finds a neutral by itself: the average of the first second in which the body holds still. */
export function createSettler(): { add(b: BodyFrame, now: number): BodyFrame | null; reset(): void } {
  let kept: BodyFrame[] = [], since = 0;
  return {
    reset() { kept = []; },
    add(b, now) {
      const first = kept[0];
      if (!first || (["x", "y", "tilt"] as const).some((k) => Math.abs(b[k] - first[k]) > FIDGET[k])) [kept, since] = [[], now];
      kept.push(b);
      if (now - since < STEADY) return null;
      const mean = (k: Exclude<keyof BodyFrame, "arms">) => kept.reduce((sum, f) => sum + f[k], 0) / kept.length;
      return { x: mean("x"), y: mean("y"), tilt: mean("tilt"), turn: mean("turn"), width: mean("width"), at: b.at };
    },
  };
}
