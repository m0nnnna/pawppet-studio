import type { Joints, Model, Side } from "./format.ts";
import type { Pose } from "./params.ts";

type Point = [number, number];
type Move = (x: number, y: number) => Point;
/** Where the three pieces of one arm go. `up` says that the wrist or the fingertips are above the shoulder, `across` that the forearm is folded in front of the body. */
export type Arm = { upper: Move; fore: Move; hand: Move; up: boolean; across: boolean };

/** An arm turned further than this, in degrees, is held up by its owner and no longer dangles. */
const HELD = 25;

/** An elbow bent inward by more than the first, in degrees, or nearly all the way back up, brings the forearm in front of the upper arm. */
const FOLDED = -90, BACK_UP = 165;

/** The wrist bends over this share of the forearm, to each side of the joint. */
const BEND = 0.15;

/** Turn around `from` and end up around `to`, after shrinking along the bone, never across it. */
function bone(from: Point, end: Point, to: Point, angle: number, reach: number): Move {
  const length = Math.hypot(end[0] - from[0], end[1] - from[1]) || 1, ux = (end[0] - from[0]) / length, uy = (end[1] - from[1]) / length;
  const c = Math.cos(angle), s = Math.sin(angle);
  return (x, y) => {
    const along = ((x - from[0]) * ux + (y - from[1]) * uy) * (reach - 1), dx = x - from[0] + along * ux, dy = y - from[1] + along * uy;
    return [to[0] + dx * c - dy * s, to[1] + dx * s + dy * c];
  };
}

/** One arm in a pose, before the body carries it along, or null for a character without arms. Positive angles raise it outward. */
export function armMotion({ rig, canvas, parts }: Model, pose: Pose, side: Side, dangle = 0): Arm | null {
  const joints: Joints | undefined = rig.arms?.[side];
  if (!joints) return null;
  const left = side === "img_right", way = ((left ? -1 : 1) * Math.PI) / 180; // the character's own left is at image right
  const [a, b, h, reach] = left
    ? [pose.ParamArmLA, pose.ParamArmLB, pose.ParamHandL, pose.ParamArmLReach] : [pose.ParamArmRA, pose.ParamArmRB, pose.ParamHandR, pose.ParamArmRReach];
  const { shoulder, elbow, wrist } = joints;
  const upper = bone(shoulder, elbow, shoulder, a * way, reach);
  const straight = bone(elbow, wrist, upper(...elbow), (a + b) * way, reach), at = straight(...wrist);
  const length = Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]) || 1, ux = (wrist[0] - elbow[0]) / length, uy = (wrist[1] - elbow[1]) / length;
  // Forearm and hand overlap at the wrist. Both bend there over a short stretch, so that neither end sticks out.
  const bend = (move: Move): Move => (x, y) => {
    const t = Math.min(1, Math.max(0, ((x - wrist[0]) * ux + (y - wrist[1]) * uy) / (BEND * length) / 2 + 0.5)), turn = h * way * t * t * (3 - 2 * t);
    const [mx, my] = move(x, y), dx = mx - at[0], dy = my - at[1], c = Math.cos(turn), s = Math.sin(turn);
    return [at[0] + dx * c - dy * s, at[1] + dx * s + dy * c];
  };
  const fore = bend(straight), hand = bend(bone(wrist, wrist, at, (a + b) * way, 1));
  const fingers = Math.max(0, ...parts.filter((p) => p.role === "hand" && p.side === side).map((p) => p.box.y + p.box.h - wrist[1]));
  const top = Math.min(at[1], hand(wrist[0] + ux * fingers, wrist[1] + uy * fingers)[1]);
  const loose = dangle * 0.16 * rig.head.rx * Math.max(0, 1 - Math.max(Math.abs(a), Math.abs(b)) / HELD);
  const hang = (move: Move): Move => (!loose ? move : (x, y) => {
    const [mx, my] = move(x, y), t = Math.min(1, Math.max(0, (my - shoulder[1]) / (0.4 * canvas.height)));
    return [mx + loose * t * t * (3 - 2 * t), my];
  });
  return { upper: hang(upper), fore: hang(fore), hand: hang(hand), up: top < shoulder[1], across: b < FOLDED || b > BACK_UP };
}
