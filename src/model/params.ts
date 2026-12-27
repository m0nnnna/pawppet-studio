/** Everything that can move, named as in Live2D, which has no ears: those fold back at -1 and perk up at 1. Arms: A turns the shoulder and B the elbow, in degrees from how they are drawn, and positive raises outward. Reach shortens an arm that points at the viewer. Eyes open wider than usual above 1. L and R mean the character's own left and right. */
export const PARAMS = {
  ParamAngleX: { min: -30, max: 30, neutral: 0 },
  ParamAngleY: { min: -30, max: 30, neutral: 0 },
  ParamAngleZ: { min: -30, max: 30, neutral: 0 },
  ParamBodyAngleX: { min: -10, max: 10, neutral: 0 },
  ParamBodyAngleY: { min: -10, max: 10, neutral: 0 },
  ParamBodyAngleZ: { min: -10, max: 10, neutral: 0 },
  ParamBreath: { min: 0, max: 1, neutral: 0 },
  ParamEyeLOpen: { min: 0, max: 1.5, neutral: 1 },
  ParamEyeROpen: { min: 0, max: 1.5, neutral: 1 },
  ParamEyeLSmile: { min: 0, max: 1, neutral: 0 },
  ParamEyeRSmile: { min: 0, max: 1, neutral: 0 },
  ParamEyeBallX: { min: -1, max: 1, neutral: 0 },
  ParamEyeBallY: { min: -1, max: 1, neutral: 0 },
  ParamBrowLY: { min: -1, max: 1, neutral: 0 },
  ParamBrowRY: { min: -1, max: 1, neutral: 0 },
  ParamBrowLForm: { min: -1, max: 1, neutral: 0 },
  ParamBrowRForm: { min: -1, max: 1, neutral: 0 },
  ParamMouthOpenY: { min: 0, max: 1, neutral: 0 },
  ParamMouthForm: { min: -1, max: 1, neutral: 0 },
  ParamMouthFrown: { min: 0, max: 1, neutral: 0 },
  ParamCheek: { min: 0, max: 1, neutral: 0 },
  ParamEarL: { min: -1, max: 1, neutral: 0 },
  ParamEarR: { min: -1, max: 1, neutral: 0 },
  ParamArmLA: { min: -45, max: 180, neutral: 0 },
  ParamArmLB: { min: -180, max: 180, neutral: 0 },
  ParamHandL: { min: -90, max: 90, neutral: 0 },
  ParamArmLReach: { min: 0.6, max: 1, neutral: 1 },
  ParamArmRA: { min: -45, max: 180, neutral: 0 },
  ParamArmRB: { min: -180, max: 180, neutral: 0 },
  ParamHandR: { min: -90, max: 90, neutral: 0 },
  ParamArmRReach: { min: 0.6, max: 1, neutral: 1 },
} as const;

export type ParamId = keyof typeof PARAMS;
export type Pose = Record<ParamId, number>;
export const PARAM_IDS = Object.keys(PARAMS) as ParamId[];

/** A complete pose: gaps and broken numbers become neutral, the rest is kept in range. */
export function clampPose(p: Partial<Pose>): Pose {
  const pose = {} as Pose;
  for (const id of PARAM_IDS) {
    const { min, max, neutral } = PARAMS[id];
    const v = p[id];
    pose[id] = v === undefined || Number.isNaN(v) ? neutral : Math.min(max, Math.max(min, v));
  }
  return pose;
}

export const neutral = (): Pose => clampPose({});

/** How far someone at a screen goes toward it. They are drawn leaning that way already: any further pulls the head off its neck. */
const TOWARD = { ParamAngleX: 0.8, ParamAngleZ: 0.4, ParamBodyAngleX: 0.5, ParamBodyAngleZ: 0.5 };
/** The pose for a character that looks at a screen on this side of the picture. Away from it, everything goes as far as usual. */
export function besideScreen(pose: Pose, screen?: "left" | "right"): Pose {
  if (!screen) return pose;
  const out = { ...pose };
  for (const [id, share] of Object.entries(TOWARD) as [keyof typeof TOWARD, number][]) if (out[id] > 0 === (screen === "right")) out[id] *= share;
  return out;
}
