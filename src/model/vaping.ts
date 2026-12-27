import type { Side, VapeRig } from "./format.ts";
import { clampPose, type ParamId, type Pose } from "./params.ts";

const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
/** In seconds: the hand comes up, stays, and goes down. The vapour comes when the mouth is free again. */
const UP = 1.1, STAY = 1.7, DOWN = 1, OUT = UP + STAY + 0.75, BLOW = 1.9, CLOUD = 4.6;
/** From this share of the way on, the hand holds the vape. It changes while it moves fastest. */
const GRAB = 0.4;

/** `vapour` runs from 0 to 1 while the cloud is in the air. */
export type Vaping = { pose: Pose; hands: Partial<Record<Side, string>>; vapour?: number };

/** A hit of the vape, laid over the pose. Only for a character that has one. */
export function createVaping(): { hit(): void; step(pose: Pose, rig: VapeRig | undefined, seconds: number): Vaping } {
  let time = Infinity;
  return {
    hit() { if (time >= OUT + CLOUD) time = 0; },
    step(pose, rig, seconds) {
      time += Math.min(0.1, Math.max(0, seconds));
      if (!rig || time >= OUT + CLOUD) return { pose, hands: {} };
      const up = smooth(time / UP) * smooth((UP + STAY + DOWN - time) / DOWN), draw = smooth((time - UP) / 0.4) * smooth((UP + STAY + 0.3 - time) / 0.3);
      const blow = smooth((time - OUT + 0.15) / 0.3) * smooth((OUT + BLOW - time) / 0.6), out = { ...pose };
      const toward = (id: ParamId, to: number, share: number) => { out[id] += (to - out[id]) * share; };
      for (const [id, to] of Object.entries(rig.pose)) toward(id as ParamId, to!, up);
      // The face looks ahead, or the mouth would not be where the hand goes.
      for (const id of ["ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX", "ParamBodyAngleZ"] as const) toward(id, 0, up);
      toward("ParamMouthOpenY", 0, up);
      for (const id of ["ParamEyeLOpen", "ParamEyeROpen"] as const) out[id] *= 1 - 0.45 * draw - 0.3 * blow;
      toward("ParamMouthOpenY", 0.38, blow);
      toward("ParamMouthForm", -0.7, blow);
      out.ParamAngleY += 5 * blow;
      return { pose: clampPose(out), hands: up > GRAB ? { [rig.side]: rig.hand } : {}, ...(time >= OUT && { vapour: (time - OUT) / CLOUD }) };
    },
  };
}
