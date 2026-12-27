import { FOLLOW, type Lean } from "./body.ts";
import type { Tracking } from "./format.ts";
import { clampPose, neutral, PARAM_IDS, PARAMS, type ParamId, type Pose } from "./params.ts";

/** Apple's 52 face values. Both the iPhone and the webcam tracker use them. Left and Right are the person's own. */
export const ARKIT_SHAPES = [
  "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
  "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight", "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
  "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight", "eyeWideLeft", "eyeWideRight", "jawForward", "jawLeft", "jawOpen", "jawRight",
  "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft", "mouthLowerDownLeft",
  "mouthLowerDownRight", "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight", "mouthRollLower", "mouthRollUpper", "mouthShrugLower",
  "mouthShrugUpper", "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight",
  "noseSneerLeft", "noseSneerRight", "tongueOut",
] as const;
export type ArkitShape = (typeof ARKIT_SHAPES)[number];
export const isShape = (name: string): name is ArkitShape => (ARKIT_SHAPES as readonly string[]).includes(name);

export type FaceFrame = {
  /** 0 to 1. */
  shapes: Partial<Record<ArkitShape, number>>;
  /** Degrees: positive turns toward the person's own left, looks up, and tips toward their left shoulder. */
  yaw: number; pitch: number; roll: number;
  /** Milliseconds. */
  at: number;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => clamp01(v) ** 2 * (3 - 2 * clamp01(v));

/** Check a frame that came from another page. Unknown and broken values are dropped. */
export function checkFrame(data: unknown): FaceFrame | null {
  const f = data as FaceFrame | null;
  if (typeof f !== "object" || !f || ![f.yaw, f.pitch, f.roll, f.at].every(Number.isFinite) || typeof f.shapes !== "object" || !f.shapes) return null;
  const shapes = Object.fromEntries(Object.entries(f.shapes).filter(([name, v]) => isShape(name) && Number.isFinite(v)).map(([name, v]) => [name, clamp01(v)]));
  return { shapes, yaw: f.yaw, pitch: f.pitch, roll: f.roll, at: f.at };
}

/**
 * Turn a tracked face into a pose. `zero` is the face that should count as looking straight ahead. Without a `lean` from the
 * webcam, the body is guessed from the head.
 */
export function frameToPose(f: FaceFrame, zero: FaceFrame | null, t: Tracking, lean: Lean | null = null): Pose {
  const s = (name: ArkitShape) => f.shapes[name] ?? 0;
  const mean = (a: ArkitShape, b: ArkitShape) => (s(a) + s(b)) / 2;
  // In a mirror, the person's left is the character's right.
  const flip = t.mirror ? -1 : 1, [l, r] = t.mirror ? (["Right", "Left"] as const) : (["Left", "Right"] as const);
  // Trackers call an open eye up to a third shut, more so when it looks down. Only what goes beyond that closes it.
  const open = (side: "Left" | "Right") => {
    const usual = rest(`eyeBlink${side}`, 0.3), shut = clamp01((s(`eyeBlink${side}`) - usual) / (1 - usual));
    const lowered = 0.6 * Math.max(0, s(`eyeLookDown${side}`) - 0.2) * (1 - shut);
    return 1 - smooth((shut - lowered - 0.22) / 0.42);
  };
  const rest = (name: ArkitShape, most: number) => Math.min(most, zero?.shapes[name] ?? 0);
  const usualSmile = (rest("mouthSmileLeft", 0.4) + rest("mouthSmileRight", 0.4)) / 2;
  const smile = clamp01((mean("mouthSmileLeft", "mouthSmileRight") - usualSmile) / (1 - usualSmile));
  const squint = (side: "Left" | "Right") => clamp01(smile * 1.2 + s(`cheekSquint${side}`) * 0.3);
  // Moods show in how far the face is from its usual look, so small changes while talking leave them alone.
  const more = (name: ArkitShape) => Math.max(0, s(name) - rest(name, 0.4) - 0.08);
  const sad = clamp01(2.5 * (more("mouthFrownLeft") + more("mouthFrownRight")) / 2);
  const ear = (side: "Left" | "Right") => {
    const perk = 1.5 * more("browInnerUp") + 1.5 * more(`browOuterUp${side}`) + more(`eyeWide${side}`) + 0.3 * more(`mouthSmile${side}`);
    return Math.min(1, perk * (1 - sad)) - 2.5 * more(`browDown${side}`) - 1.5 * more(`noseSneer${side}`) - sad;
  };
  const anger = (side: "Left" | "Right") => clamp01(2.5 * more(`browDown${side}`) + 1.5 * more(`noseSneer${side}`));
  const wide = (side: "Left" | "Right") => clamp01(2 * more(`eyeWide${side}`) + 0.7 * more("browInnerUp") + 0.5 * more(`browOuterUp${side}`)) * (1 - anger(side));
  const lids = (side: "Left" | "Right") => open(side) * (1 - 0.22 * anger(side) + 0.5 * wide(side));
  const brow = (side: "Left" | "Right") => 0.9 * more("browInnerUp") + 1.1 * more(`browOuterUp${side}`) - 0.6 * anger(side);
  const browForm = (side: "Left" | "Right") => 1.2 * Math.max(0, more("browInnerUp") - more(`browOuterUp${side}`)) + 0.5 * sad - 1.1 * anger(side);
  const toLeft = (s("eyeLookOutLeft") + s("eyeLookInRight") - s("eyeLookInLeft") - s("eyeLookOutRight")) / 2;
  const x = flip * (f.yaw - (zero?.yaw ?? 0)), y = f.pitch - (zero?.pitch ?? 0), z = flip * (f.roll - (zero?.roll ?? 0));
  const share = lean?.share ?? 0, mix = (guess: number, seen: number) => guess + (seen - guess) * share;
  const { x: aside, y: rise, tilt, turn } = lean ?? { x: 0, y: 0, tilt: 0, turn: 0 };
  // The body stops tipping at its limit, and the head may only be put right by as much as the body really tips.
  const tip = flip * tilt * FOLLOW.tilt, { min, max } = PARAMS.ParamBodyAngleZ, tipped = Math.min(max, Math.max(min, tip * (t.gain.ParamBodyAngleZ ?? 1)));
  const pose: Partial<Pose> = {
    ParamAngleX: x, ParamAngleY: y, ParamAngleZ: z - tipped * FOLLOW.carried * share,
    // Without a body to follow, a turned or tipped head says nothing about the shoulders: they stay where they are.
    ParamBodyAngleX: mix(0, flip * (aside * FOLLOW.slide + turn * FOLLOW.turn)),
    ParamBodyAngleY: mix(y * 0.45, rise * FOLLOW.rise), ParamBodyAngleZ: mix(0, tip),
    ParamEyeLOpen: lids(l), ParamEyeROpen: lids(r), ParamEyeLSmile: squint(l), ParamEyeRSmile: squint(r),
    ParamEyeBallX: flip * toLeft * 1.4,
    ParamEyeBallY: (mean("eyeLookUpLeft", "eyeLookUpRight") - mean("eyeLookDownLeft", "eyeLookDownRight")) * 1.4,
    ParamBrowLY: brow(l), ParamBrowRY: brow(r), ParamBrowLForm: browForm(l), ParamBrowRForm: browForm(r),
    ParamMouthOpenY: clamp01(s("jawOpen") * 1.4 - s("mouthClose")),
    ParamMouthForm: smile - Math.max(s("mouthPucker"), s("mouthFunnel")),
    ParamMouthFrown: clamp01(sad + 0.35 * (anger("Left") + anger("Right"))) * (1 - smile),
    ParamCheek: s("cheekPuff"), ParamEarL: ear(l), ParamEarR: ear(r),
  };
  // Adding 0 turns -0 into 0.
  for (const [id, gain] of Object.entries(t.gain) as [ParamId, number][])
    if (pose[id] !== undefined) pose[id] = PARAMS[id].neutral + (pose[id] - PARAMS[id].neutral) * gain;
  for (const id of PARAM_IDS) if (pose[id] !== undefined) pose[id] += 0;
  return clampPose(pose);
}

/** Blinks and speech have to stay quick, so they are smoothed less than the head. */
const QUICK = /Eye|Mouth/;
/** The body alone, while there is no face to follow. */
export function bodyPose(t: Tracking, lean: Lean): Pose {
  const { ParamBodyAngleX, ParamBodyAngleY, ParamBodyAngleZ } = frameToPose({ shapes: {}, yaw: 0, pitch: 0, roll: 0, at: 0 }, null, t, lean);
  return { ...neutral(), ParamBodyAngleX, ParamBodyAngleY, ParamBodyAngleZ };
}

const RETURN = 0.2;

/**
 * Evens out jitter. Without a target the pose eases back to neutral. `amount` runs from 0, none, to 1. With `bodyOnly` there
 * is no face, so everything but the body eases back as it does without a target.
 */
export function createSmoother(): { step(target: Pose | null, amount: number, seconds: number, bodyOnly?: boolean): Pose } {
  let now: Pose = neutral();
  return {
    step(target, amount, seconds, bodyOnly = false) {
      const goal = target ?? neutral(), next = { ...now }, dt = Math.max(0, seconds);
      for (const id of PARAM_IDS) {
        const time = target && !(bodyOnly && !id.startsWith("ParamBodyAngle")) ? clamp01(amount) * (QUICK.test(id) ? 0.05 : 0.2) : RETURN;
        next[id] = time ? now[id] + (goal[id] - now[id]) * (1 - Math.exp(-dt / time)) : goal[id];
      }
      return (now = next);
    },
  };
}

/** Read the webcam tracker's result. `matrix` is its 4 by 4 head pose, columns first. */
export function fromMediapipe(categories: { categoryName: string; score: number }[], matrix: ArrayLike<number>, at: number): FaceFrame | null {
  const deg = (rad: number) => (rad * 180) / Math.PI + 0;
  return checkFrame({
    shapes: Object.fromEntries(categories.map((c) => [c.categoryName, c.score])),
    yaw: deg(Math.atan2(matrix[8], matrix[10])), pitch: deg(Math.asin(Math.min(1, Math.max(-1, matrix[9])))), roll: deg(-Math.atan2(matrix[1], matrix[0])), at,
  });
}
