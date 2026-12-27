import type { Model } from "./format.ts";

const SIDES = 0.14, TOP = 0.06;
const apart = ([ax, ay]: number[], [bx, by]: number[]) => Math.hypot(ax - bx, ay - by);

/**
 * The drawing with room beside and above it, so that a tail that swings or an arm that reaches out is not cut off.
 * It still stands on the lower edge, in the middle. A scene has its own room, and its desk has to reach the edges.
 */
export function roomAround({ canvas: { width, height }, rig, parts }: Pick<Model, "canvas" | "rig" | "parts">) {
  if (rig.scene) {
    // Only a tall hat needs more when the head tilts. It counts while it is off too, or the picture would jump when it goes on.
    const over = Math.max(0, height * TOP - Math.min(...parts.filter((p) => p.prop).map((p) => p.box.y)));
    return { width, height: height + over, left: 0, top: over };
  }
  let left = width * SIDES, top = height * TOP;
  for (const side of ["img_left", "img_right"] as const) {
    const joints = rig.arms?.[side];
    if (!joints) continue;
    const { shoulder, elbow, wrist } = joints;
    const hand = Math.max(0, ...parts.filter((p) => p.role === "hand" && p.side === side).map(({ box: b }) => Math.max(...[b.x, b.x + b.w].flatMap((x) => [b.y, b.y + b.h].map((y) => apart(wrist, [x, y]))))));
    const reach = apart(shoulder, elbow) + apart(elbow, wrist) + hand;
    left = Math.max(left, reach - (side === "img_left" ? shoulder[0] : width - shoulder[0]));
    top = Math.max(top, reach - shoulder[1]);
  }
  return { width: width + 2 * left, height: height + top, left, top };
}
