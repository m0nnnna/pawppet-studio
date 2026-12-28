import type { Feeling } from "./feelings.ts";
import type { Model } from "./format.ts";
import { clampPose, type ParamId, type Pose } from "./params.ts";

/**
 * A look that stays on until it is taken off. `add` goes on top of the pose, `lids` multiplies how far the eyes are open,
 * so that blinking goes on (the character's own left first), and `jaw` opens the mouth as far as it is not open yet.
 */
export type Expression = { id: string; label: string; add: Partial<Pose>; lids?: [left: number, right: number]; jaw?: number; /** Which feeling of the tracked face brings it out by itself, "none" for never. Left out, its name decides: see feelings.ts. */ feels?: Feeling | "none"; /** Without a windup of the head. Never saved: see `gently`. */ gentle?: true };
/** Whether something can be the name of an expression. Which ones there are depends on the character. */
export const isMood = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,40}$/.test(v);

const both = (id: "Brow_Y" | "Brow_Form" | "Eye_Smile" | "Ear_", v: number): Partial<Pose> => ({ [`Param${id.replace("_", "L")}`]: v, [`Param${id.replace("_", "R")}`]: v });
/**
 * What a character has that does not bring its own, in the order of their keys. Ears fold back only halfway: hair that was
 * drawn behind an ear can still show its outline.
 */
export const EXPRESSIONS: Expression[] = [
  { id: "happy", label: "Happy", add: { ParamMouthForm: 0.9, ParamAngleZ: 3, ParamCheek: 0.6, ...both("Eye_Smile", 1), ...both("Brow_Y", 0.35), ...both("Ear_", 0.5) }, lids: [0.9, 0.9] },
  { id: "angry", label: "Angry", add: { ParamMouthFrown: 0.7, ParamMouthForm: -0.15, ParamAngleY: -3, ...both("Brow_Form", -0.95), ...both("Brow_Y", -0.5), ...both("Ear_", -0.45) }, lids: [0.85, 0.85] },
  { id: "sad", label: "Sad", add: { ParamMouthFrown: 0.9, ParamAngleY: -6, ParamAngleZ: -3, ParamEyeBallY: -0.3, ...both("Brow_Form", 0.9), ...both("Brow_Y", 0.15), ...both("Ear_", -0.45) }, lids: [0.75, 0.75] },
  { id: "surprised", label: "Surprised", add: { ParamMouthForm: -0.45, ParamAngleY: 4, ...both("Brow_Y", 1), ...both("Ear_", 1) }, lids: [1.45, 1.45], jaw: 0.35 },
  { id: "smug", label: "Smug", add: { ParamMouthForm: 0.6, ParamAngleZ: 5, ParamAngleY: 4, ParamBrowLY: 0.8, ParamBrowRY: -0.35, ParamBrowRForm: -0.3, ParamEarL: 0.4, ParamEarR: -0.2 }, lids: [0.66, 0.58] },
  { id: "sleepy", label: "Sleepy", add: { ParamAngleY: -5, ParamAngleZ: 4, ParamMouthForm: -0.1, ...both("Brow_Y", -0.3), ...both("Brow_Form", 0.3), ...both("Ear_", -0.35) }, lids: [0.45, 0.45] },
  { id: "wink", label: "Wink", add: { ParamMouthForm: 0.8, ParamAngleZ: 6, ParamEyeLSmile: 1, ParamBrowRY: 0.5, ParamBrowLY: -0.2, ParamEarR: 0.5 }, lids: [0, 1.05] },
];
export const expressionsOf = (model: Pick<Model, "rig">): Expression[] => model.rig.alive?.expressions ?? EXPRESSIONS;
const EASE = 0.3;

/**
 * Who comes when, as in a real change of mood: the eyes first, then the face and ears, the head after them and the body last. `after` is in seconds, and a
 * `bounce` below 1 goes a little too far before it settles.
 */
const TURNS = {
  eyes: { after: 0, stiffness: 900, bounce: 1 },
  face: { after: 0.07, stiffness: 420, bounce: 1 },
  ears: { after: 0.1, stiffness: 260, bounce: 0.45 },
  head: { after: 0.17, stiffness: 110, bounce: 0.6 },
  body: { after: 0.34, stiffness: 48, bounce: 0.65 },
} as const;
type Turn = keyof typeof TURNS;
const turnOf = (id: string): Turn => (/^ParamEyeBall|^lid/.test(id) ? "eyes" : /^ParamAngle/.test(id) ? "head" : /^ParamBody|^ParamArm|^ParamHand/.test(id) ? "body" : /^ParamEar/.test(id) ? "ears" : "face");
/** How much of what the head does the body does too. */
const BODY = [["ParamAngleX", "ParamBodyAngleX", 0.29], ["ParamAngleY", "ParamBodyAngleY", 0.26], ["ParamAngleZ", "ParamBodyAngleZ", 0.2]] as const;
/**
 * Before the head comes up it dips, for `until` seconds, and then it is thrown a little further, until `thrown`. In degrees. The body takes `body` times that,
 * because its slow spring only gets part of the way. Where the head goes down, it is the other way round.
 */
const WIND = { until: 0.17, thrown: 0.36, dip: 9, throw: 6, body: 1.6 };
const SMALL = 0.0005, FINE = 1 / 120;

/** Everything an expression wants to reach, with the share of the body and how far it opens lids and jaw. */
function wants(mood: Expression | null): Record<string, number> {
  if (!mood) return {};
  const to: Record<string, number> = { ...mood.add, lidL: (mood.lids?.[0] ?? 1) - 1, lidR: (mood.lids?.[1] ?? 1) - 1, jaw: mood.jaw ?? 0 };
  for (const [head, body, share] of BODY) to[body] = (to[body] ?? 0) + share * (to[head] ?? 0);
  return to;
}

/** Moves from one expression to the next as somebody who means it. Everything hangs on a spring, so it can change its mind halfway. */
function createActor(): (pose: Pose, mood: Expression | null, seconds: number) => Pose {
  const springs = new Map<string, { at: number; speed: number }>(), now = Object.fromEntries(Object.keys(TURNS).map((t) => [t, {}])) as Record<Turn, Record<string, number>>;
  let wanted: Expression | null = null, goal: Record<string, number> = {}, since = Infinity, way = 1;
  return (pose, mood, seconds) => {
    if (mood?.id !== wanted?.id || mood?.gentle !== wanted?.gentle) {
      [wanted, since, goal] = [mood, 0, wants(mood)];
      way = (mood?.add.ParamAngleY ?? 0) < -2 ? -1 : 1;
      for (const id of Object.keys(goal)) if (!springs.has(id)) springs.set(id, { at: 0, speed: 0 });
      if (mood) for (const id of ["ParamAngleY", "ParamBodyAngleY"]) if (!springs.has(id)) springs.set(id, { at: 0, speed: 0 });
    }
    if (!springs.size) return pose;
    const long = Math.min(0.1, Math.max(0, seconds)), steps = Math.ceil(long / FINE - 1e-9), dt = long / Math.max(1, steps);
    for (let i = 0; i < steps; i++) {
      since += dt;
      for (const turn of Object.keys(TURNS) as Turn[]) if (since >= TURNS[turn].after) now[turn] = goal;
      const wind = !wanted || wanted.gentle ? 0 : since < WIND.until ? -way * WIND.dip : since < WIND.thrown ? way * WIND.throw : 0;
      for (const [id, s] of springs) {
        const { stiffness, bounce } = TURNS[turnOf(id)], extra = id === "ParamAngleY" ? wind : id === "ParamBodyAngleY" ? wind * WIND.body : 0;
        s.speed += (stiffness * ((now[turnOf(id)][id] ?? 0) + extra - s.at) - 2 * bounce * Math.sqrt(stiffness) * s.speed) * dt;
        s.at += s.speed * dt;
      }
    }
    if (!wanted && since > 1) for (const [id, s] of springs) if (Math.abs(s.at) < SMALL && Math.abs(s.speed) < SMALL * 10) springs.delete(id);
    const out = { ...pose }, at = (id: string) => springs.get(id)?.at ?? 0;
    for (const [id, s] of springs) if (id in out) out[id as ParamId] += s.at;
    out.ParamEyeLOpen *= Math.max(0, 1 + at("lidL"));
    out.ParamEyeROpen *= Math.max(0, 1 + at("lidR"));
    out.ParamMouthOpenY += Math.max(0, at("jaw")) * (1 - out.ParamMouthOpenY);
    return clampPose(out);
  };
}

/** Lays the chosen expression over the pose, whatever that comes from, and eases from one to the next. With `acts` it is acted out: see `TURNS`. */
export function createMoods(): { step(pose: Pose, mood: Expression | null, seconds: number, acts?: boolean): Pose; /** How far each expression is on, from 0 to 1. */ shares(): Record<string, number> } {
  const shares = new Map<string, { look: Expression; share: number }>(), actor = createActor();
  return {
    shares: () => Object.fromEntries([...shares].map(([id, { share: s }]) => [id, s * s * (3 - 2 * s)])),
    step(pose, mood, seconds, acts = false) {
      const by = Math.min(0.1, Math.max(0, seconds)) / EASE;
      if (mood) shares.set(mood.id, { look: mood, share: shares.get(mood.id)?.share ?? 0 });
      for (const [id, one] of shares) {
        one.share = Math.min(1, one.share + (id === mood?.id ? by : -by));
        if (one.share <= 0) shares.delete(id);
      }
      if (acts) return actor(pose, mood, seconds);
      if (!shares.size) return pose;
      const out = { ...pose };
      for (const { look, share } of shares.values()) {
        const k = share * share * (3 - 2 * share), { add, lids: [l, r] = [1, 1], jaw = 0 } = look;
        for (const [param, v] of Object.entries(add) as [ParamId, number][]) out[param] += k * v;
        out.ParamEyeLOpen *= 1 + k * (l - 1);
        out.ParamEyeROpen *= 1 + k * (r - 1);
        out.ParamMouthOpenY += k * jaw * (1 - out.ParamMouthOpenY);
      }
      return clampPose(out);
    },
  };
}
