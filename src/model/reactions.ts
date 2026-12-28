import { clampPose, type Pose } from "./params.ts";
import type { FaceFrame } from "./tracking.ts";

export type Detail = { pupil: number; smirk: number; stretch: number; /** The mouth and jaw pushed to a side, from -1 to 1 on image right. */ aside?: number };
const unit = (x: number) => Math.min(1, Math.max(0, x));

/** A separate state for each player. Tracking always owns the eyes when a face is visible. */
export function createReactions() {
  let time = 0, pupil = 0, smirk = 0, stretch = 0, aside = 0, attention = 0, chest = 0, head = 0, ease = 0;
  return {
    step(pose: Pose, seconds: number, face: FaceFrame | null, zero: FaceFrame | null, mirror: boolean, idle = false) {
      const dt = Math.min(0.1, Math.max(0, seconds));
      const follow = (at: number, target: number, lag: number) => at + (target - at) * (1 - Math.exp(-dt / lag));
      const more = (key: "mouthSmileLeft" | "mouthSmileRight" | "mouthStretchLeft" | "mouthStretchRight") =>
        unit(((face?.shapes[key] ?? 0) - (zero?.shapes[key] ?? 0) - 0.06) / 0.94);
      const smile = unit(pose.ParamMouthForm), sad = unit(pose.ParamMouthFrown);
      const wide = unit(pose.ParamEyeLOpen + pose.ParamEyeROpen - 2);
      time += dt;
      smirk = follow(smirk, (mirror ? -1 : 1) * (more("mouthSmileLeft") - more("mouthSmileRight")), 0.075);
      stretch = follow(stretch, 0.5 * (more("mouthStretchLeft") + more("mouthStretchRight")) * unit(1 + pose.ParamMouthForm), 0.055);
      // Nobody's mouth is quite straight, so a little to a side does nothing.
      const off = (key: "mouthLeft" | "mouthRight" | "jawLeft" | "jawRight") => (face?.shapes[key] ?? 0) - (zero?.shapes[key] ?? 0);
      const pushed = off("mouthLeft") - off("mouthRight") + 0.8 * (off("jawLeft") - off("jawRight"));
      aside = follow(aside, (mirror ? -1 : 1) * Math.sign(pushed) * unit((Math.abs(pushed) - 0.12) / 0.7) + 0, 0.07);
      pupil = follow(pupil, 0.68 * smile - 0.8 * wide + 0.11 * Math.sin(1.7 * time), 0.24);
      attention = follow(attention, pose.ParamEyeBallX, 0.14);
      const next = { ...pose };
      const perk = 0.18 * smile + 0.2 * wide - 0.22 * sad;
      next.ParamEarL += (perk + 0.18 * attention) * (1 - Math.abs(pose.ParamEarL));
      next.ParamEarR += (perk - 0.18 * attention) * (1 - Math.abs(pose.ParamEarR));

      // A small second fixation. Leave the tracker, screen reading and held poses alone.
      ease = follow(ease, idle && !face ? 1 : 0, 0.25);
      if (idle && !face) {
        const phase = (time % 2.73) / 0.44;
        const glance = phase < 1 ? Math.sin(Math.PI * phase) ** 2 * Math.cos(time * 1.16) : 0;
        const visible = unit(Math.min(pose.ParamEyeLOpen, pose.ParamEyeROpen));
        next.ParamEyeBallX += ease * visible * 0.085 * glance;
        next.ParamEyeBallY -= ease * visible * 0.036 * glance;
      }
      // Let the chest lead, then the neck and head. Never add a second tracked body lean.
      chest = follow(chest, pose.ParamBreath - 0.5, 0.12);
      head = follow(head, chest, 0.22);
      next.ParamBodyAngleY += ease * 0.85 * chest;
      next.ParamAngleY += ease * 1.15 * head;
      return { pose: clampPose(next), detail: { pupil, smirk, stretch, aside } };
    },
  };
}
