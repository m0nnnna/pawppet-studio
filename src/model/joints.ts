import type { Model, Part } from "./format.ts";
import { wearing } from "./outfits.ts";

/** Which joints these parts miss: an arm needs an upper arm, a forearm and a hand, each a piece of its own. One piece that bends in the middle is no elbow. */
export function jointsMissingIn(parts: Part[]): string[] {
  return ["left", "right"].flatMap((name, side) => {
    const ends = parts.flatMap(({ moves }) => (moves?.limb?.side === side ? [moves.limb.joints.at(-1)!.bend] : [])), arm = ends.filter((bend) => bend < 2).length;
    return [...(arm ? [] : ["shoulder"]), ...(arm > 1 && ends.includes(1) ? [] : ["elbow"]), ...(ends.includes(3) ? [] : ["wrist"])].map((joint) => `${name} ${joint}`);
  });
}

/** The clothes in which this character still has stiff arms. Left and right are as you see them. Arms made for a desk or drawn apart have their own joints. */
export function missingJoints(model: Model): { outfit: string | null; label: string; missing: string[] }[] {
  const { arms, mouse, holds } = model.rig;
  if (arms || mouse || holds || model.parts.some((p) => p.typing) || !model.parts.some((p) => p.role === "body")) return [];
  const { outfit: _, ...bare } = model;
  return [{ outfit: null, label: "usual clothes" }, ...(model.outfits ?? []).map((o) => ({ outfit: o.id, label: o.label }))]
    .map((o) => ({ ...o, missing: jointsMissingIn(wearing(o.outfit === null ? bare : { ...bare, outfit: o.outfit }).parts) })).filter((o) => o.missing.length);
}
