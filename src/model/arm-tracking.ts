import type { Point } from "./body.ts";
import type { Joints, Side } from "./format.ts";
import { PARAMS, type Pose } from "./params.ts";
import type { FaceFrame } from "./tracking.ts";

export const SHAPES = ["relaxed", "open", "fist", "point", "peace"] as const;
export type HandShape = (typeof SHAPES)[number];
/** One arm in the picture. Degrees from hanging straight down, positive outward, so 180 is straight up. */
export type ArmFrame = {
  /** Null when it points at the camera, which says nothing about its direction. */
  upper: number | null;
  fore: number | null;
  /** How long it looks, from 0 to 1, where 1 is stretched out flat in the picture. */
  reach: number;
  hand?: number;
  shape?: HandShape;
  /** So low that it does not count as raised, but may go on if it already was. */
  low?: true;
};
/** The person's own left and right. An arm that hangs or is out of view is left out. `covers`: a hand is in front of the face. */
export type ArmsFrame = { left?: ArmFrame; right?: ArmFrame; covers?: true; /** Where a hand is that rests on the head or beside it, in shoulder widths from the nose, right and down in the picture. */ head?: [number, number] };
export type HandPoints = { points: Point[]; world: Point[] };

/** How arms are followed. Here is the place to change how it feels. */
export const ARMS = {
  /** A wrist lower than this share of the picture is a hand that rests or types. An arm that is already followed may go down to the second one. */
  lowest: 0.9, letGo: 0.95,
  /** The fastest a shoulder turns, in degrees per second, when it has to change from one of its limits to the other. */
  fastest: 1200,
  /** Seconds a wrist has to be seen before its arm is followed, may be missed, and the two movements take. */
  wait: 0.2, miss: 0.15, rise: 0.3, fall: 0.3,
  /** Shoulder widths that an arm measures in the picture before it counts as reaching toward the camera, and half an arm before it has a direction. */
  full: 1.4, stub: 0.2,
  /** Seconds a new hand shape has to last. */
  shape: 0.1,
  /** Fingers straighter than this are stretched, and more bent than the other one curled. 1 is a straight line. */
  straight: 0.93, curled: 0.75,
  /** Seconds the expression holds behind a hand. */
  hold: 1,
};

const SURE = 0.5, NOSE = 0, BODY = { left: [11, 13, 15], right: [12, 14, 16] } as const;
const SIDES = ["left", "right"] as const;
const deg = (rad: number) => (rad * 180) / Math.PI + 0;
/** The same direction between -180 and 180. */
const wrap = (a: number) => a - 360 * Math.round(a / 360);
const length = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);

/** What a hand shows, from its 21 points in meters. Null when it is unclear. */
export function shapeOf(world: Point[]): HandShape | null {
  if (world.length < 21) return null;
  const fingers = [5, 9, 13, 17].map((i) => length(world[i], world[i + 3]) / (length(world[i], world[i + 1]) + length(world[i + 1], world[i + 2]) + length(world[i + 2], world[i + 3])));
  if (!fingers.every(Number.isFinite)) return null;
  const up = fingers.map((f) => f >= ARMS.straight), down = fingers.map((f) => f <= ARMS.curled);
  if (up.every(Boolean)) return "open";
  if (down.every(Boolean)) return "fist";
  if (up[0] && down[2] && down[3]) return up[1] ? "peace" : down[1] ? "point" : null;
  return down.some(Boolean) ? null : "relaxed";
}

/** Read both arms from the body tracker's points, as shares of the picture, and the hands seen with them. The tracker's depth is too rough for arms. */
export function armsFrom(points: Point[], hands: HandPoints[], aspect: number): ArmsFrame {
  const out: ArmsFrame = {};
  if (points.length < 17) return out;
  const flatTo = (a: Point, b: Point) => Math.hypot((b.x - a.x) * aspect, b.y - a.y), width = flatTo(points[11], points[12]);
  const direction = (side: "left" | "right", a: Point, b: Point) => deg(Math.atan2((b.x - a.x) * aspect * (side === "left" ? 1 : -1), b.y - a.y));
  for (const side of SIDES) {
    const [s, e, w] = BODY[side], wrist = points[w];
    if (!(wrist.visibility >= SURE) || wrist.y > ARMS.letGo) continue;
    const upper = flatTo(points[s], points[e]), fore = flatTo(points[e], wrist), stub = ARMS.stub * width;
    out[side] = {
      upper: upper < stub ? null : direction(side, points[s], points[e]), fore: fore < stub ? null : direction(side, points[e], wrist),
      reach: Math.min(1, (upper + fore) / (ARMS.full * width || 1)), ...(wrist.y > ARMS.lowest && { low: true as const }),
    };
    // The palm and the fingers lie beyond the wrist.
    const beyond = (k: number) => ({ ...wrist, x: wrist.x + k * (wrist.x - points[e].x), y: wrist.y + k * (wrist.y - points[e].y) });
    if ([0, 0.3, 0.6].some((k) => flatTo(beyond(k), points[NOSE]) < 0.5 * width)) out.covers = true;
    // At the mouth or an eye it does something else, and further away it waves.
    const palm = beyond(0.3), dx = ((palm.x - points[NOSE].x) * aspect) / width, dy = (palm.y - points[NOSE].y) / width;
    if (dy < 0.25 && (Math.abs(dx) > 0.2 || dy < -0.35) && Math.hypot(dx, dy) < 0.8) out.head = [dx, dy];
  }
  // The hand tracker mixes up left and right, so every hand goes to the nearest wrist of the body.
  const far = (hand: HandPoints, side: "left" | "right") => (out[side] ? flatTo(hand.points[0], points[BODY[side][2]]) : Infinity);
  const near = hands.filter((h) => h.points.length >= 21).flatMap((hand) => SIDES.map((side) => ({ hand, side, away: far(hand, side) }))).filter((n) => n.away < 0.5 * width).sort((a, b) => a.away - b.away);
  const taken = new Set<unknown>();
  for (const { hand, side } of near) {
    if (taken.has(hand) || taken.has(side)) continue;
    taken.add(hand).add(side);
    const shape = shapeOf(hand.world);
    out[side] = { ...out[side]!, hand: direction(side, hand.points[0], hand.points[9]), ...(shape && { shape }) };
  }
  return out;
}

/** Check arms that came from another page. Whatever is broken is left out. */
export function checkArms(data: unknown): ArmsFrame | null {
  if (typeof data !== "object" || !data) return null;
  const d = data as Record<string, any>, out: ArmsFrame = {}, angle = (v: unknown): v is number => Number.isFinite(v) && Math.abs(v as number) <= 180.001;
  for (const side of SIDES) {
    const a = d[side];
    if (typeof a !== "object" || !a || !(a.upper === null || angle(a.upper)) || !(a.fore === null || angle(a.fore)) || !Number.isFinite(a.reach)) continue;
    out[side] = { upper: a.upper, fore: a.fore, reach: Math.min(1, Math.max(0, a.reach)), ...(angle(a.hand) && { hand: a.hand }), ...(SHAPES.includes(a.shape) && { shape: a.shape }), ...(a.low === true && { low: true as const }) };
  }
  if (d.covers === true) out.covers = true;
  if (Array.isArray(d.head) && d.head.length === 2 && d.head.every((v: unknown) => Number.isFinite(v) && Math.abs(v as number) <= 1)) out.head = [d.head[0], d.head[1]];
  return out;
}

type Followed = { pose: Partial<Pose>; hands: Partial<Record<Side, string>> };
type Limb = { seen: number; missed: number; on: boolean; share: number; upper: number; fore: number; bend: number; reach: number; shape: HandShape; next: HandShape; since: number; fresh: boolean; high: boolean; a: number; b: number };

/** Moves the character's arms like the person's. An arm that is lost or resting eases back to how it was drawn. */
export function createArms(): { step(body: { arms?: ArmsFrame } | null, rig: Record<Side, Joints> | undefined, mirror: boolean, smoothing: number, seconds: number, idle?: Pose): Followed } {
  const limb = (): Limb => ({ seen: 0, missed: 1, on: false, share: 0, upper: 0, fore: 0, bend: 0, reach: 1, shape: "relaxed", next: "relaxed", since: 0, fresh: true, high: false, a: 0, b: 0 });
  const limbs = { left: limb(), right: limb() };
  const follow = (l: Limb, found: ArmFrame | undefined, smoothing: number, dt: number) => {
    const arm = found?.low && !l.on ? undefined : found, fresh = (l.fresh = l.share === 0);
    l.missed = arm ? 0 : l.missed + dt;
    if (arm) l.seen += dt; else if (l.missed > 0.05) l.seen = 0;
    l.on = l.on ? l.missed <= ARMS.miss : l.seen >= ARMS.wait;
    if (arm) {
      const time = 0.14 * smoothing, k = fresh || !time ? 1 : 1 - Math.exp(-dt / time);
      if (arm.upper !== null) l.upper = wrap(l.upper + wrap(arm.upper - l.upper) * k);
      else if (fresh) l.upper = 0;
      if (arm.fore !== null) l.fore = wrap(l.fore + wrap(arm.fore - l.fore) * k);
      else if (fresh) l.fore = l.upper;
      l.reach += (arm.reach - l.reach) * k;
      if (arm.hand !== undefined && arm.fore !== null) l.bend += (Math.min(60, Math.max(-60, wrap(arm.hand - arm.fore))) - l.bend) * k;
      else l.bend *= fresh ? 0 : Math.exp(-dt / 0.4);
      if (!arm.shape || arm.shape === l.shape) { l.next = l.shape; l.since = 0; }
      else {
        l.since = arm.shape === l.next ? l.since + dt : dt;
        l.next = arm.shape;
        if (l.since >= ARMS.shape || fresh) l.shape = arm.shape;
      }
    } else if (fresh) l.shape = l.next = "relaxed";
    l.share = Math.min(1, Math.max(0, l.share + (l.on ? dt / ARMS.rise : -dt / ARMS.fall)));
  };
  return {
    step(body, rig, mirror, smoothing, seconds, idle) {
      const out: Followed = { pose: {}, hands: {} }, dt = Math.min(0.1, Math.max(0, seconds));
      for (const side of SIDES) {
        const l = limbs[side];
        follow(l, body?.arms?.[side], Math.min(1, Math.max(0, smoothing)), dt);
        if (!rig) continue;
        // In a mirror, the person's left is the character's right, which is at image left.
        const at: Side = (side === "left") === mirror ? "img_left" : "img_right", own = at === "img_left" ? "R" : "L", { shoulder, elbow, wrist } = rig[at];
        const drawn = (a: number[], b: number[]) => deg(Math.atan2((b[0] - a[0]) * (at === "img_left" ? -1 : 1), b[1] - a[1]));
        const { min, max } = PARAMS.ParamArmLA, share = l.share * l.share * (3 - 2 * l.share);
        const turn = wrap(l.upper - drawn(shoulder, elbow));
        // Inward beyond both limits the arm stays at the one it came from, until it is well past the other.
        l.high = turn >= min ? turn > (min + max) / 2 : l.high ? turn < min - 30 : turn < max - 360 + 30;
        const goal = turn >= min ? turn : l.high ? max : min, most = l.fresh ? Infinity : ARMS.fastest * dt;
        l.a += Math.min(most, Math.max(-most, goal - l.a));
        // The forearm keeps its own direction, also when the shoulder cannot go all the way. Straight back up is 180 and -180,
        // and while the arm eases in or out it must stay with one of them, or it would swing across the body.
        const bent = l.fore - drawn(elbow, wrist) - l.a;
        l.b = l.fresh || l.share === 1 ? wrap(bent) : l.b + wrap(bent - l.b);
        // Each arm eases back to its moving rest pose as the tracker loses sight of it.
        const mix = (rest: number, seen: number) => rest * (1 - share) + seen * share + 0;
        out.pose[`ParamArm${own}A`] = mix(idle?.[`ParamArm${own}A`] ?? 0, l.a);
        out.pose[`ParamArm${own}B`] = wrap(mix(idle?.[`ParamArm${own}B`] ?? 0, l.b));
        out.pose[`ParamHand${own}`] = mix(idle?.[`ParamHand${own}`] ?? 0, l.bend);
        out.pose[`ParamArm${own}Reach`] = mix(idle?.[`ParamArm${own}Reach`] ?? 1, Math.max(PARAMS.ParamArmLReach.min, l.reach));
        out.hands[at] = share > 0.5 ? l.shape : "relaxed";
      }
      return out;
    },
  };
}

/** Keeps the last face for a moment when a hand hides it. */
export function createHold(): { step(face: FaceFrame | null, covered: boolean, seconds: number): FaceFrame | null } {
  let last: FaceFrame | null = null, gone = 0;
  return {
    step(face, covered, seconds) {
      if (face) { gone = 0; return (last = face); }
      gone += Math.max(0, seconds);
      if (!covered || gone > ARMS.hold) last = null;
      return last;
    },
  };
}
