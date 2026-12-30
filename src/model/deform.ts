import { armMotion } from "./arms.ts";
import type { Box, Charm, Hold, Lid, Model, Moves, Part, Side, Swung, Turned } from "./format.ts";
import { clampPose, type Pose } from "./params.ts";
import { fitOf } from "./props.ts";

/** Sideways sway from -1 to 1: hair at image left, middle and image right, and whatever hangs behind the body. */
export type Swing = {
  detail?: import("./reactions.ts").Detail;
  hair: [number, number, number]; behind: number;
  /** The ends of the hair, which come after the rest. */
  tips?: [number, number, number];
  /** For parted hair: how far each spring has swung, and the end of a lock on it. Added to all of the above. */
  locks?: [number, number][];
  /** Hair ends thrown up by a nod. */
  lift?: number;
  /** What stands up on top of the head. */
  crown?: number;
  /** How far the ears are from where the pose wants them, the character's own left first, and how far their tips trail. */
  ears?: [number, number]; earLag?: number;
  /** How far the body is from where the pose wants it: turn, lean and tilt, in the pose's own units. */
  body?: [number, number, number];
  /** How far the chest has turned after the head and come up, and how far the hips have turned, from -1 to 1. */
  chest?: { turn: number; rise: number; hips: number };
  /** Hanging arms that trail behind the body, sideways from -1 to 1. */
  arms?: number;
  /** What dangles from the clothes, and from the head, sideways from -1 to 1. */
  charms?: [number, number];
  /** For a body in pieces: cloth, sideways from -1 to 1, and both arms, image left first: how far the shoulder, elbow, cuff and wrist turn, in degrees. */
  loose?: { cloth: number[]; hem?: number[]; limbs: [number[], number[]] };
  /** How far each joint of a long tail has swung, from the root to the tip. */
  tail?: number[];
  /** How much of a cloud of vapour has gone by, from 0 to 1. Left out without one. */
  vapour?: number;
  /** How far each expression is on, for the drawings that only show with one. */
  looks?: Record<string, number>;
  /** Hands on a keyboard. */
  keys?: Keys;
  /** The hand that goes between the keys and a mouse. */
  mouse?: Mouse;
  /** An arm on its way to a pose it rests in, or there. */
  hold?: Held;
  /** Seconds of breeze. Without it the air is still. */
  wind?: number;
};
/** How far each finger is up, from 0 to 1: four on image left and then four on image right. And how far each hand has drifted, from -1 to 1. */
export type Keys = { fingers: number[]; drift: [number, number] };
/** `held`: from 0, on the keys, to 1, on the mouse. `x` and `y`: where the mouse is in its room, from -1 to 1. `press`: how far down each button is. */
export type Mouse = { held: number; x: number; y: number; press: [number, number] };
/** `up`: from 0, on the keys, to 1, in the pose. `x` and `y`: how far the hand is shifted there, from -1 to 1. `turn`: how far it is turned at the wrist, in degrees. */
export type Held = { id: string; up: number; x: number; y: number; turn: number };
export type Drawn = {
  id: string;
  /** Without opacity these are only worked out when they are read, so leave them alone if nothing needs them. */
  vertices: Float32Array; opacity: number;
  /** Drawn after everything that is not, such as a hand held up to the face. */
  front?: true;
  /** Drawn right before the part with this id, such as a forearm folded over its sleeve. */
  under?: string;
  /** Mix in the part as repainted for these looks. What the amounts leave, up to 1, is its own image. */
  turns?: { side: Turned; amount: number }[];
};
type Point = [number, number];
/**
 * `shift` is added before the head tilts and the body carries it along. These run for tens of thousands of points in every frame. So what they give
 * is read with [0] and [1]: unpacking it with [x, y] = or ... takes most of the time of a frame.
 */
type Move = (x: number, y: number, shift?: Point) => Point;
/** The angle that turned drawings are taken to show. */
const DRAWN_ANGLE = 30;
const NONE: Point = [0, 0];

export const still: Swing = { hair: [0, 0, 0], behind: 0 };

/** Below this an eye shows its closed drawing. */
const SHUT = 0.2;
/**
 * With lids of its own an eye really shuts, from `from` on faster, until it is shut at `shut` and the closed drawing shows. By then the upper lashes are thinner by
 * `thin`, as they are drawn there, and the lower lid is tucked under them by `tuck`, a share of the lash's height, so that no sliver of the eye is left.
 */
const LIDS = { from: 0.4, shut: 0.15, thin: 0.15, tuck: 0.05 };
/** How far the shine goes along with the iris. It is the light of the room, which hardly moves, but much less than this and it slips off the iris. */
const SHINE = 0.6;
const MOUTH_FALLBACK = ["open", "a", "o", "e", "i", "u"];

const rad = (deg: number) => (deg * Math.PI) / 180;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => { const c = clamp01(v); return c * c * (3 - 2 * c); };
/** Most angles here are small, and for those a few terms are as exact as Math.sin and Math.cos and take far less time. */
const SMALL = 0.2;
const sine = (a: number) => { if (a > SMALL || a < -SMALL) return Math.sin(a); const q = a * a; return a * (1 - q / 6 * (1 - q / 20 * (1 - q / 42 * (1 - q / 72)))); };
const cosine = (a: number) => { if (a > SMALL || a < -SMALL) return Math.cos(a); const q = a * a; return 1 - q / 2 * (1 - q / 12 * (1 - q / 30 * (1 - q / 56 * (1 - q / 90)))); };
/** Positive angles tip the top toward image right. */
const rotate = (p: Point, around: Point, angle: number): Point => spin(p[0], p[1], around, angle);
function spin(x: number, y: number, around: Point, angle: number): Point {
  const c = cosine(angle), s = sine(angle), px = around[0], py = around[1], dx = x - px, dy = y - py;
  return [px + dx * c - dy * s, py + dx * s + dy * c];
}
/** The same for many points and one angle. */
function turning([px, py]: Point, angle: number): (x: number, y: number) => Point {
  const c = Math.cos(angle), s = Math.sin(angle);
  return (x, y) => { const dx = x - px, dy = y - py; return [px + dx * c - dy * s, py + dx * s + dy * c]; };
}

/** From here on a closed mouth uses the smiling drawing. Before that the closed line itself curves a little. */
const SMILES = 0.2;
/** By here the closed smile has taken over completely. It is close by, so that no expression rests in between. */
const SMILED = 0.23;
/** Below this the mouth is closed: a relaxed jaw is never tracked as quite shut. */
const LIPS_PART = 0.1;
/** How tall each mouth is drawn, compared with the wide open one. */
const MOUTH_HEIGHT: Record<string, number> = { open: 1, a: 0.88, o: 0.73, e: 0.7, u: 0.6, i: 0.42 };
const mouthHeight = (open: number) => clamp01((open - LIPS_PART) / (1 - LIPS_PART));
/** For a character with the sizes of its mouths: how far an opening mouth has faded in, over a small part of the way. */
const PARTED = 0.05;
const parted = (open: number) => smooth(mouthHeight(open) / PARTED);
/** The thinnest that an open mouth gets, as a share of the head's height: any thinner and its outline breaks up. */
const THINNEST = 0.036;
/** Over how much of the way a taller mouth grows from the size of the one before it to its own. */
const TAKES_OVER = 0.25;

/**
 * Which mouth drawing fits, or null for the one on the character sheet. `form` runs from pursed -1 to smiling 1.
 * Each is used up to the height it is drawn at and then handed to a taller one, so the opening never jumps.
 */
const mouthsFor = (form: number): [string, string] => (form > 0.35 ? ["i", "open"] : form < -0.35 ? ["u", "o"] : ["e", "open"]);
export function pickMouth(open: number, form: number): string | null {
  const height = mouthHeight(open), [small, tall] = mouthsFor(form);
  if (!height) return form > SMILES ? "smile" : null;
  return height <= MOUTH_HEIGHT[small] ? small : tall;
}

/** For a character that `speaks`: how round a mouth is and how much its teeth are together, from 0 to 1. The size changes over a longer way. The drawing is
 * swapped quickly, near its own size: halfway, two outlines show through each other. */
const roundness = (form: number) => ({ size: smooth((-0.1 - form) / 0.5), drawing: smooth((-0.4 - form) / 0.07) });
const toothy = (form: number) => ({ size: smooth((form - 0.2) / 0.35), drawing: smooth((form - 0.34) / 0.06) });
const FAMILIES = { round: ["u", "o"], plain: ["e", "open"], teeth: ["i", "open"] } as const;

/** How much of each drawing shows in the open mouth. Together they make 1. */
function mouthShares(open: number, form: number): Record<string, number> {
  const height = mouthHeight(open), round = roundness(form).drawing, teeth = toothy(form).drawing, shares: Record<string, number> = {};
  for (const [kind, much] of [["round", round], ["plain", 1 - round - teeth], ["teeth", teeth]] as const) {
    const [small, big] = FAMILIES[kind], over = smooth((height - MOUTH_HEIGHT[small]) / 0.04);
    for (const [state, share] of [[small, much * (1 - over)], [big, much * over]] as const) if (share > 0) shares[state] = (shares[state] ?? 0) + share;
  }
  return shares;
}

/** How wide a mouth is that has just opened, as a share of its drawing: as wide as the closed one, when that was measured. */
const startOf = (sizes: Record<string, [number, number, number]> | undefined, state: string, usual: number) => (sizes?.closed && sizes[state] ? sizes.closed[1] / sizes[state][1] : usual);
/** The same for a smile and for teeth, which are wider the more it smiles. */
const grinOf = (sizes: Record<string, [number, number, number]> | undefined, state: string, smiling: number) => { const from = startOf(sizes, state, 0.48); return from + (sizes?.closed ? Math.max(0, 0.92 - from) : 0.24) * smiling; };

/** The width and height of the open mouth, the same for all drawings that show at once. */
function mouthSize(sizes: Record<string, [number, number, number]>, open: number, form: number, thinnest: number): [number, number] {
  const height = mouthHeight(open), growing = clamp01(height / 0.35), smiling = clamp01((form - SMILES) / (1 - SMILES)), grin = grinOf(sizes, "i", smiling);
  const from = (state: string, usual: number) => { const at = startOf(sizes, state, usual); return at + (1 - at) * growing; };
  const wide = { round: from("u", 1), plain: from("e", 0.5), teeth: grin + (0.84 - grin) * growing }, round = roundness(form).size, teeth = toothy(form).size;
  const of = (kind: keyof typeof FAMILIES): [number, number] => {
    const [small, big] = FAMILIES[kind], from = MOUTH_HEIGHT[small], [, w, h] = sizes[small], [, bw, bh] = sizes[big], k = smooth((height - from) / TAKES_OVER);
    const own: [number, number] = [w * wide[kind], Math.max(thinnest, h * Math.min(1, height / from))];
    return [own[0] + (bw - own[0]) * k, own[1] + (bh * height - own[1]) * k];
  };
  const all = ([["round", round], ["plain", 1 - round - teeth], ["teeth", teeth]] as const).map(([kind, much]) => of(kind).map((v) => v * much));
  return [all.reduce((sum, [w]) => sum + w, 0), all.reduce((sum, [, h]) => sum + h, 0)];
}

/** Once it has folded flat, the closed line also gets narrower: its corners would stick out beside a small open mouth as single dots. */
const tucked = (flat: number) => clamp01((flat - 0.9) / 0.1);

/**
 * The closed mouth is only a line, which curves up a little before a smile and down in a frown. The nose stays.
 * Once another drawing is `covered` over it, it folds flat and is gone: a thin mouth that has just opened would not hide it.
 */
function lips(model: Model, pose: Pose, part: Part, covered: boolean): Move | null {
  const { mouthSizes: sizes } = model.rig, gone = !covered ? 0 : sizes ? Math.max(parted(pose.ParamMouthOpenY), smooth((pose.ParamMouthForm - SMILES) / (SMILED - SMILES))) : 1;
  const curve = covered && !sizes ? 0 : pose.ParamMouthFrown - 0.4 * clamp01(pose.ParamMouthForm / SMILES), { mouthLine: line, head: { rx, ry } } = model.rig;
  const height = mouthHeight(pose.ParamMouthOpenY), away = covered && !sizes ? clamp01(height ? height / 0.12 : (pose.ParamMouthForm - SMILES) / 0.15) : 0;
  if ((!curve && !covered) || line === undefined) return null;
  // A face drawn from the side has a narrower mouth, and its nose reaches closer to it.
  const aside = model.rig.mouthMiddle !== undefined, middle = model.rig.mouthMiddle?.[0] ?? part.box.x + part.box.w / 2, half = sizes?.closed ? sizes.closed[1] * 0.43 : (aside ? 0.078 : 0.1) * rx;
  // A frown with a depth of its own leans along the face, with its top toward the side that sits lower: that side is further away.
  const depth = curve > 0 ? model.rig.frown ?? 1 : 1, lean = curve > 0 && model.rig.frown !== undefined ? Math.tan(slantOf(model)) : 0, peak = 0.9 * lean * half;
  return (x, y) => {
    const u = Math.min(1.4, Math.abs(x - middle - peak) / half);
    // The line lies within 0.04 of the head's height, and the nose starts at 0.14.
    const c = clamp01((0.085 - (line - y) / ry) / 0.025), soft = c * c * (3 - 2 * c), flat = gone * soft;
    const near = Math.exp(-(((y - line) / (0.07 * ry)) ** 2) / 2) * (aside ? soft : 1), bend = curve * near * (0.04 * ry * depth * (u * u - 0.4) + lean * 0.8 * Math.max(-1.4 * half, Math.min(1.4 * half, x - middle)));
    return [middle + (x - middle) * (1 + 0.25 * Math.max(0, curve) * near) * (1 - 0.65 * away * flat) * (sizes ? 1 - 0.6 * tucked(flat) : 1), line + (y - line + bend) * (1 - flat)];
  };
}

const middleOf = (part?: Part): Point | null => part ? [part.box.x + part.box.w / 2, part.box.y + part.box.h / 2] : null;

/** How far a laugh lifts the corners of the mouth and lowers the middle of its top, in shares of the head's height, and how much wider it gets. */
const LAUGH = { lift: 0.045, dip: 0.012, wide: 0.05 };

/** How far the face is drawn tilted, from one eye to the other. */
function slantOf(model: Model): number {
  const eye = (side: Side) => middleOf(model.parts.find((p) => p.role === "eye_white" && p.side === side)), [a, b] = [eye("img_left"), eye("img_right")];
  return a && b ? Math.atan2(b[1] - a[1], b[0] - a[0]) : 0;
}

/** A smile pulls up the corners of an open mouth, along the slant of the face. The drawings with their teeth together smile by themselves. */
function laugh(model: Model, part: Part, amount: number): Move | null {
  const middle = model.rig.laughs;
  if (middle === undefined || !amount || part.state === "i") return null;
  const slant = slantOf(model), c = Math.cos(slant), s = Math.sin(slant);
  const line = model.rig.mouthLine ?? part.box.y + part.box.h * 0.35, { ry } = model.rig.head, half = part.box.w * 0.3;
  return (x, y) => {
    const along = (x - middle) * c + (y - line) * s, u = Math.min(1.5, Math.abs(along) / half), top = clamp01(1 - (y - line) / (0.1 * ry));
    const up = amount * ry * (LAUGH.lift * u * u - LAUGH.dip * top * Math.max(0, 1 - u * u)), out = amount * LAUGH.wide * along;
    return [x + out * c + up * s, y + out * s - up * c];
  };
}

/** One mouth that stretches, for a character whose drawings of a mouth were not measured. Measured ones know better. */
const flexible = ({ rig }: Model) => !!rig.faceMotion && !rig.mouthSizes;

/** An open mouth grows out of the closed line, instead of appearing at full size. */
function opening(model: Model, pose: Pose, part: Part): Move | null {
  const natural = MOUTH_HEIGHT[part.state!], height = mouthHeight(pose.ParamMouthOpenY), form = pose.ParamMouthForm;
  const line = model.rig.mouthLine ?? part.box.y + part.box.h * 0.35, middle = part.box.x + part.box.w / 2, { rx, ry } = model.rig.head;
  // The smiling drawings are very wide, so they start near the width of the closed mouth and stop short of their own.
  const smiling = clamp01((form - SMILES) / (1 - SMILES)), grin = grinOf(model.rig.mouthSizes, part.state!, smiling);
  if (part.state === "smile" && ((height && !model.rig.mouthSizes) || form <= SMILES)) return null;
  if (part.state === "smile") return (x, y) => [middle + (x - middle) * grin, line + (y - line) * (0.35 + 0.4 * smiling)];
  if (!natural || !height) return null;
  if (flexible(model) && part.state === "open") {
    // Keep teeth and tongue registered while the jaw and lip corners move.
    const spread = Math.max(0, form), round = Math.max(0, -form);
    const wide = (0.58 + 0.42 * smooth(height / 0.55)) * (1 + 0.12 * spread - 0.46 * round);
    const tall = Math.max(0.045, height * (1 - 0.18 * spread));
    // Scale height relative to the tilted lip line and restore it at the new width.
    const slant = (model.rig.mouthSlope ?? 0) * (wide - tall);
    const bend = (pose.ParamMouthFrown - spread) * 0.035 * ry * smooth(height / 0.25);
    return (x, y) => {
      const u = Math.min(1, Math.abs(x - middle) / (0.2 * rx));
      return [middle + (x - middle) * wide, line + (y - line) * tall + slant * (x - middle) + bend * u * u];
    };
  }
  const tall = Math.min(1.25, Math.max(0.08, height / natural)), growing = clamp01(height / 0.35);
  const wide = part.state === "i" ? grin + (0.84 - grin) * growing : form < -0.35 ? 1 : 0.5 + 0.5 * growing;
  const droop = pose.ParamMouthFrown * (model.rig.frown === undefined ? 0.03 : 0.055) * ry * growing, lowest = model.rig.mouthMiddle?.[1] ?? middle;
  const merry = laugh(model, part, smiling * growing);
  const sizes = model.rig.mouthSizes, size = sizes?.[part.state!];
  if (sizes && size) {
    const [center, w, h] = size, [small, big] = mouthsFor(form), before = sizes[small], from = MOUTH_HEIGHT[small];
    let across = wide, up = Math.max(tall, (THINNEST * ry) / h);
    if (model.rig.speaks) { const [width, high] = mouthSize(sizes, pose.ParamMouthOpenY, form, THINNEST * ry); across = width / w; up = high / h; }
    else if (part.state === big && height > from && before) {
      const k = smooth((height - from) / TAKES_OVER), was = before[1] * (small === "i" ? 0.84 : 1);
      across = (was + (w * across - was) * k) / w;
      up = (before[2] + (h * up - before[2]) * k) / h;
    }
    // Teeth that have just come out lie along the curve of the closed smile, and along the slant of a face drawn from the side.
    const tilt = Math.tan(slantOf(model)), toothed = model.rig.speaks ? toothy(form).size : part.state === "i" ? 1 : 0, curved = sizes.smile ? toothed * Math.max(0, sizes.smile[2] - Math.abs(tilt) * sizes.smile[1]) * (0.35 + 0.4 * smiling) * (1 - growing) : 0, reach = (w * across) / 2, slope = toothed * tilt * 0.6 * (1 - growing);
    return (x, y) => {
      const u = Math.min(1.3, Math.abs(x - center) / (w / 2)), sags = Math.min(1.2, Math.abs(x - center) / Math.max(w / 2, 0.2 * rx)), aside = (x - center) * across, to: Point = [center + aside, line + (y - line) * up + droop * sags * sags - curved * u * u + slope * Math.max(-reach, Math.min(reach, aside))];
      return merry ? merry(...to) : to;
    };
  }
  return (x, y) => {
    const u = Math.min(1.2, Math.abs(x - lowest) / (0.2 * rx)), to: Point = [middle + (x - middle) * wide, line + (y - line) * tall + droop * u * u];
    return merry ? merry(...to) : to;
  };
}

/** How far a turn carries the whole head, and how much further what sits on the front of the face. In half-widths. */
const TRAVEL = 0.2, NECK_FOLLOWS = 0.4, FEATURE_LIFT = 0.05, FEATURE_CURVE = 0.3, HAIR_CURVE = 0.1;
/** At a full turn, how much the leading side of the head narrows. The other side keeps its size. */
const NARROWING = 0.16;

/** One direction of a turn. `s` is the sine of the angle, `u` the position across the head from -1 to 1. */
const surface = (u: number, s: number): number => {
  const k = NARROWING * Math.min(1, Math.abs(s) / 0.42), lead = Math.min(1.3, Math.max(-1.3, u * Math.sign(s)));
  // The slope runs evenly from 1 on the trailing side to 1 - k on the leading side.
  return u - Math.sign(s) * k * (lead / 2 + lead * lead / 4);
};

/**
 * Turning the head, built the way a drawn turn works. The skull and hair travel as a whole and only narrow on
 * the side that turns away. Eyes, brows, mouth and ears keep their shape and slide across that surface.
 */
function headMotion(model: Model, pose: Pose): (part: Part) => Move {
  const { rig, parts } = model, { cx, cy, rx, ry } = rig.head;
  const a = rad(pose.ParamAngleX) * 0.85, b = rad(-pose.ParamAngleY) * 0.6, tilt = rad(pose.ParamAngleZ) * 0.6;
  const sx = Math.sin(a), sy = Math.sin(b), tilted = turning(rig.neckPivot, tilt);
  const dome = (u: number, v: number) => Math.sqrt(1 - 0.8 * Math.min(1, u * u + v * v));

  const skull = (depth: number, curve: number): Move => (x, y) => {
    const u = (x - cx) / rx, v = (y - cy) / ry;
    // A curve bunches the leading side but would stretch the trailing one, so there it is held level.
    const rise = (lead: number) => curve * dome(Math.max(0, lead), 0);
    return [
      cx + rx * (surface(u, sx) + sx * (TRAVEL + depth + rise(u * Math.sign(sx)))),
      cy + ry * (surface(v, sy) + sy * (TRAVEL + depth + rise(v * Math.sign(sy)))),
    ];
  };

  /** Move a whole feature by where its middle goes, narrowing it evenly. */
  const feature = (middle: Point): Move => {
    const u = (middle[0] - cx) / rx, v = (middle[1] - cy) / ry, z = FEATURE_CURVE * dome(u, v);
    const to: Point = [
      cx + rx * (u * Math.cos(a) + sx * (TRAVEL + FEATURE_LIFT + z)), cy + ry * (v * Math.cos(b) + sy * (TRAVEL + FEATURE_LIFT + z)),
    ];
    const slope = (at: number, sine: number, cosine: number) => Math.min(1, Math.max(0.6, cosine - at * sine * 0.45));
    const w = slope(u, sx, Math.cos(a)), h = slope(v, sy, Math.cos(b));
    return (x, y) => [to[0] + (x - middle[0]) * w, to[1] + (y - middle[1]) * h];
  };
  const find = (role: Part["role"], side?: Side) => parts.find((p) => p.role === role && p.side === side);

  const turn = (part: Part): Move => {
    if (part.role === "neck") {
      const chin = skull(0, 0);
      return (x, y) => { const to = chin(x, y); return [x + (to[0] - x) * NECK_FOLLOWS, y + (to[1] - y) * NECK_FOLLOWS]; };
    }
    if (["eye_white", "iris", "shine", "lash", "brow", "eye_state"].includes(part.role))
      return feature(middleOf(find("lash", part.side) ?? find("eye_white", part.side) ?? part)!);
    if (part.role === "mouth" || part.role === "mouth_state") return feature(middleOf(find("mouth") ?? part)!);
    if (part.role === "ear") {
      // Ears are rooted in the hair, so they go where the hair under them goes.
      const hair = skull(find("front_hair")?.depth ?? part.depth, HAIR_CURVE), m = middleOf(part)!, to = hair(...m);
      return (x, y) => [to[0] + x - m[0], to[1] + y - m[1]];
    }
    return skull(part.depth, part.role === "front_hair" ? HAIR_CURVE : 0);
  };
  return (part) => {
    const move = turn(part);
    return (x, y, shift = NONE) => { const to = move(x, y); return tilted(to[0] + shift[0], to[1] + shift[1]); };
  };
}

/**
 * Nodding for a head with drawn turns but no drawn looks up and down. Its parts are painted to fit together exactly, so here they all move as
 * one, with the middle of the face going slightly further.
 */
function sharedNod(model: Model, pose: Pose, drawn: boolean): (part: Part) => Move {
  const { cx, cy, rx, ry } = model.rig.head, s = drawn ? 0 : Math.sin(rad(-pose.ParamAngleY) * 0.6), tilted = turning(model.rig.neckPivot, rad(pose.ParamAngleZ) * 0.6);
  return (part) => {
    if (!s) return (x, y, shift = NONE) => tilted(x + shift[0], y + shift[1]);
    const share = part.role === "neck" ? NECK_FOLLOWS : 1;
    return (x, y, shift = NONE) => {
      const u = (x - cx) / rx, v = (y - cy) / ry;
      const to = cy + ry * (surface(v, s) + s * (TRAVEL + 0.12 * Math.exp(-u * u - v * v)));
      return tilted(x + shift[0], y + (to - y) * share + shift[1]);
    };
  };
}

/**
 * The body bends from its lower edge, which never moves. It curves instead of tipping like a board: the hips give way to
 * the other side, and the shoulder it leans toward drops.
 */
function bodyMotion({ rig, canvas }: Model, pose: Pose, { body: [ex, ey, ez] = [0, 0, 0] }: Swing): Move {
  const [px, py] = rig.bodyPivot, { rx, ry } = rig.head, neck = rig.neckPivot[1], { width, height } = rig.scene ?? canvas, tall = rig.scene?.height ?? py;
  const turn = (pose.ParamBodyAngleX + ex) / 10, lean = (pose.ParamBodyAngleY + ey) / 10, tilt = pose.ParamBodyAngleZ + ez;
  const drop = 0.1 * rx * (turn + 0.6 * (tilt / 10));
  return (x, y) => {
    const up = clamp01((py - y) / tall), side = Math.min(1.6, Math.max(-1.6, (x - px) / rx));
    const raised = smooth(up * 1.6), lift = (pose.ParamBreath * 0.008 + lean * 0.011) * height * raised;
    const angle = rad(tilt) * 0.8 * up, c = cosine(angle), s = sine(angle), dx = x - px, dy = y - py, bx = px + dx * c - dy * s, by = py + dx * s + dy * c;
    const curve = 0.055 * up * up - (turn && up < 0.5 ? 0.016 * Math.sin(Math.PI * (up / 0.5)) : 0);
    return [bx + turn * width * curve, by - lift + drop * side * raised * smooth((y - neck) / (0.6 * ry))];
  };
}

/** How far the front of the chest goes to a side as it turns, and up as the head looks up, in half widths of the head. */
const CHEST = { turn: 0.21, rise: 0.06, hips: 0.17 };
/**
 * The chest turns on the spot, like a barrel: its front goes to the side, and the shoulders stay where they are. So nothing leans, and the head on top does not
 * notice. It starts below the collar, and the hips turn less. The lowest edge of the picture holds still.
 */
function chestMotion({ rig }: Model, { chest }: Swing): Move | null {
  const amount = rig.depth?.body; if (!amount || !chest || (!chest.turn && !chest.rise && !chest.hips)) return null;
  const { cy, rx, ry } = rig.head, [px, py] = rig.bodyPivot, own = rig.depth?.chest, chin = own?.from ?? cy + ry, half = own?.half ?? 2.1 * rx, unit = own ? half / 2.1 : rx, waist = chin + 0.5 * (py - chin);
  return (x, y) => {
    const round = Math.cos((Math.PI / 2) * Math.min(1, Math.abs(x - px) / half)), on = smooth((y - chin) / (0.9 * ry)) * smooth((py - y) / (0.3 * (py - chin)));
    const low = smooth((y - chin - 0.6 * ry) / (waist - chin)), by = amount * unit * round * on;
    return [x + by * (CHEST.turn * chest.turn * (1 - low) + CHEST.hips * chest.hips * low), y - by * CHEST.rise * chest.rise * (1 - low)];
  };
}

/** How far the chin drops with a wide open mouth, in half heights of the head, and how far mouth and chin go to a side, in half widths. */
const JAW = { drop: 0.075, mouth: 0.1, chin: 0.07 };
/** The chin goes along with the mouth. Cheeks, nose and everything above the lips stay. */
function jaw({ rig }: Model, pose: Pose, aside: number): Move | null {
  const amount = rig.depth?.jaw, line = rig.mouthLine, open = mouthHeight(pose.ParamMouthOpenY);
  if (!amount || line === undefined || (!open && !aside)) return null;
  const { cx, cy, rx, ry } = rig.head, middle = rig.mouthMiddle?.[1] ?? cx, long = cy + ry - line;
  return (x, y) => {
    const share = amount * smooth((y - line) / long) * (1 - smooth((Math.abs(x - middle) / rx - 0.3) / 0.55));
    return share ? [x + share * JAW.chin * rx * aside, y + share * JAW.drop * ry * open] : [x, y];
  };
}

/** On a diagonal the chin of a tipped head leads and its crown trails. For heads whose drawn turns are this round. */
const DIAGONAL = 0.4;
function corner({ rig: { depth, head } }: Model, pose: Pose): Move | null {
  const by = (depth?.head ?? 0) * DIAGONAL * Math.sin(rad(pose.ParamAngleX * 0.83)) * Math.sin(rad(pose.ParamAngleY * 0.67));
  return by ? (x, y) => [x + by * (y - head.cy), y] : null;
}

/** Arms hang from the shoulders. They are part of the body's picture, so the swing fades in away from the chest. */
function dangle({ rig, canvas, parts }: Model, { arms = 0 }: Swing): Move | null {
  if (!arms) return null;
  const { rx, ry } = rig.head, top = rig.neckPivot[1] + 0.6 * ry, half = Math.max(...parts.filter((p) => p.role === "body").map((p) => p.box.w)) / 2;
  return (x, y) => [x + arms * 0.16 * rx * smooth((Math.abs(x - rig.bodyPivot[0]) / half - 0.42) / 0.26) * smooth((y - top) / (0.4 * canvas.height)), y];
}

/** Loose cloth stays where it is held, and the lower it is, the further it swings. */
function drape({ rig: { bodyPivot: [middle] } }: Model, { moves }: Part, { loose, wind }: Swing): Move | null {
  if (!moves?.cloth) return null;
  const { from, to, spring, far, lift = 0, ripple = 0 } = moves.cloth, all = loose?.cloth ?? [], swung = all[spring % (all.length || 1)] ?? 0, tall = to - from, breeze = wind ?? 0;
  return (x, y) => {
    const down = Math.min(1.2, Math.max(0, (y - from) / tall)), side = (x - middle) / tall, fold = wind === undefined ? 0 : ripple * down * down;
    const hem = loose?.hem, tip = hem?.[spring % hem.length] ?? swung;
    const bend = swung + 0.72 * smooth(down) * (tip - swung);
    const wave = hem ? 1.7 * down + 0.6 * (tip - swung) : 0;
    return [x + far * bend * down ** 1.6 + fold * Math.sin(x / 38 + breeze * 1.7 - wave),
      y - lift * bend * side * down * down + 0.6 * fold * Math.sin(x / 45 - breeze * 1.3 + wave)];
  };
}

/**
 * An arm in pieces hangs from its shoulder, which goes along with the body. It turns at its joints, and never gets longer.
 * A bare shoulder shows where it was cut: with `soft` at the first joint the arm starts out as the body moves, and hangs freely that many pixels down.
 */
function hang({ side, joints }: NonNullable<Moves["limb"]>, carry: Move, { loose }: Swing): Move {
  const bends = loose?.limbs[side] ?? [], { at: root, soft: held = 0 } = joints[0], [rx, ry] = carry(...root), lean = Math.atan2((rx - root[0]) * 0.3, 420);
  // From the hand up, so that every joint is still where it was drawn when its turn comes.
  const turns = [...joints].reverse().map(({ at, bend, soft = 0 }) => ({ at, angle: rad(bends[bend] ?? 0), soft: at !== root ? soft : 0 })).filter((t) => t.angle);
  return (x, y) => {
    let to: Point = [x, y];
    for (let i = 0; i < turns.length; i++) {
      const t = turns[i], share = t.soft ? smooth((y - t.at[1] + t.soft) / (2 * t.soft)) : 1;
      if (share) to = rotate(to, t.at, t.angle * share);
    }
    to = rotate(to, root, lean);
    const hung: Point = [to[0] + rx - root[0], to[1] + ry - root[1]], free = held ? smooth((y - root[1]) / held) : 1;
    if (free === 1) return hung;
    const along = carry(x, y);
    return [along[0] + (hung[0] - along[0]) * free, along[1] + (hung[1] - along[1]) * free];
  };
}

type Eye = { open: number; line: number; squash: number; patch: string | null; box?: Box; /** Where the lids take a point at this place. */ lids?: (x: number, y: number) => number };

/** The upper lid comes down and the lower one a little up, until they meet at the line of the shut drawing. `gap` is how much of the opening is left, from 0 to 1. */
function closing({ upper, lower, closed, smile }: Lid, { x: bx, y: by, w, h }: Box, gap: number, smiles: number): (x: number, y: number) => number {
  const down = 1 - gap, glad = smooth((smiles - 0.3) / 0.4);
  const row = (of: number[], x: number) => { const at = clamp01((x - bx) / w) * (of.length - 1), i = Math.min(of.length - 2, Math.floor(at)); return by + h * (of[i] + (of[i + 1] - of[i]) * (at - i)); };
  return (x, y) => {
    const top = row(upper, x), bottom = Math.max(top + 0.01 * h, row(lower, x)), meet = row(closed, x) + (row(smile, x) - row(closed, x)) * glad;
    const above = (meet - top) * down, below = (meet - LIDS.tuck * h * down * down - bottom) * down;
    return y + above + (below - above) * clamp01((y - top) / (bottom - top)) + LIDS.thin * down * Math.max(0, top - y);
  };
}

/** Comes up from nothing, goes past its own size and settles there. */
function popped({ box: { x, y, w, h }, mesh }: Part, share: number): number[] {
  const left = share - 1, size = Math.max(0, 1 + 2.7 * left ** 3 + 1.7 * left ** 2), middle = [x + w / 2, y + h / 2];
  return mesh.vertices.map((v, i) => middle[i % 2] + (v - middle[i % 2]) * size);
}

function eyeOf(model: Model, pose: Pose, side: Side, looks: Record<string, number> = {}): Eye {
  // The character's own left is on image right.
  const [asked, smile] = side === "img_right" ? [pose.ParamEyeLOpen, pose.ParamEyeLSmile] : [pose.ParamEyeROpen, pose.ParamEyeRSmile];
  // Lids lowered toward a screen have little to give: opened further, they would show the underside of the eye.
  const open = model.rig.screen && asked > 1 ? 1 + (asked - 1) / 2 : asked;
  const on = (role: Part["role"], state?: string) => model.parts.find((p) => p.side === side && p.role === role && !p.look && (!state || p.state === state));
  const wanted = smile > 0.5 ? ["smile", "closed"] : ["closed", "smile"];
  // Some expressions shut the eyes in a way of their own, such as > <.
  const special = model.parts.find((p) => p.side === side && p.role === "eye_state" && p.look !== undefined && (looks[p.look] ?? 0) >= 0.5);
  const patch = special?.id ?? wanted.map((s) => on("eye_state", s)?.id).find(Boolean) ?? null;
  const box: Box | undefined = (on("lash") ?? on("eye_white"))?.box, lid = open < 1 && box ? model.rig.lids?.[side] : undefined;
  // Down to there a half-shut look is as high as without lids, because the expressions were tuned that way.
  const usual = (at: number) => 0.25 + 0.75 * at, gap = lid && (open >= LIDS.from ? usual(open) : usual(LIDS.from) * clamp01((open - LIDS.shut) / (LIDS.from - LIDS.shut)));
  return {
    open,
    line: box ? box.y + box.h * 0.7 : 0,
    ...(lid && { lids: closing(lid, box!, gap!, smile) }),
    squash: gap !== undefined ? gap : open > 1 ? 1 + 1.15 * (open - 1) : patch ? 0.25 + 0.75 * open : 0.08 + 0.92 * open,
    box,
    patch: open < (lid ? LIDS.shut : SHUT) ? patch : null,
  };
}

/** What of a point's sway depends on where it is drawn, and so is the same in every frame. */
const SWAYS = 9;
type Strands = { from: number[]; vertices: number[]; table: Float64Array };
const strands = new WeakMap<Part, Strands>();

/**
 * Hair tips sway, roots hold still. Left, middle and right blend into each other, every lock goes a little further
 * or less far than the next, and a strand standing up on top sways by itself.
 */
function sway({ rig, parts }: Model, part: Part, { hair, tips = hair, lift = 0, crown = 0, wind }: Swing): Move {
  // Locks sway as the one piece of hair they were parted from.
  const all = part.lock ? parts.filter((p) => p.lock && p.role === part.role) : [part];
  const bx = Math.min(...all.map((p) => p.box.x)), by = Math.min(...all.map((p) => p.box.y));
  const w = Math.max(...all.map((p) => p.box.x + p.box.w)) - bx, h = Math.max(...all.map((p) => p.box.y + p.box.h)) - by;
  const { cx, cy, rx, ry } = rig.head, power = rx * rig.swing.hair;
  const reach = (part.role === "back_hair" ? 0.08 : 0.15) * power;
  const across = (of: [number, number, number], u: number) => of[1] * (1 - Math.abs(u)) + of[0] * Math.max(0, -u) + of[2] * Math.max(0, u);
  const top = cy - ry * 1.05, tall = ry * 0.4;
  const measure = (x: number, y: number, to: Float64Array, k: number) => {
    const down = clamp01((y - by) / h), slow = (x / rx) * 1.6 + down * 1.5, quick = (x / rx) * 2.7;
    // Next to the jaw the ends stay close, or the background would show between them and the neck.
    const held = 1 - 0.9 * smooth((y - cy - 0.25 * ry) / (0.4 * ry)) * (1 - smooth((Math.abs(x - cx) / rx - 0.45) / 0.65));
    to[k] = clamp01((x - bx) / w) * 2 - 1; to[k + 1] = down; to[k + 2] = clamp01((top - y) / tall); to[k + 3] = 1 + 0.22 * Math.sin((x / rx) * 7.3); to[k + 4] = held;
    to[k + 5] = Math.sin(slow); to[k + 6] = Math.cos(slow); to[k + 7] = Math.sin(quick); to[k + 8] = Math.cos(quick);
  };
  const { vertices } = part.mesh, from = [bx, by, w, h, cx, cy, rx, ry];
  let known = strands.get(part);
  if (!known || known.vertices !== vertices || known.from.some((v, i) => v !== from[i])) {
    known = { from, vertices, table: new Float64Array((vertices.length / 2) * SWAYS) };
    for (let i = 0; i < vertices.length; i += 2) measure(vertices[i], vertices[i + 1], known.table, (i / 2) * SWAYS);
    strands.set(part, known);
  }
  const { table } = known, moved = new Float64Array(SWAYS), gust = wind ?? 0, blows = wind === undefined ? 0 : 0.13;
  const slowSin = Math.sin(gust * 1.5), slowCos = Math.cos(gust * 1.5), quickSin = Math.sin(gust * 2.6), quickCos = Math.cos(gust * 2.6);
  // Points come in the order of the mesh. One that something has moved before is not in the table, and is measured here.
  let next = 0;
  return (x, y) => {
    const i = next;
    next = i + 2 < vertices.length ? i + 2 : 0;
    let t = table, k = (i / 2) * SWAYS;
    if (vertices[i] !== x || vertices[i + 1] !== y) measure(x, y, (t = moved), (k = 0));
    const u = t[k], down = t[k + 1], up = t[k + 2], lock = t[k + 3];
    const breeze = blows * (slowSin * t[k + 6] - slowCos * t[k + 5] + 0.6 * (quickSin * t[k + 8] + quickCos * t[k + 7]));
    const swung = reach * down * down * t[k + 4];
    const bend = across(hair, u) * (1 - down) + across(tips, u) * down;
    return [
      x + (bend * lock + breeze) * swung + (crown + breeze) * 0.16 * power * up * up,
      y - lift * lock * 0.6 * swung,
    ];
  };
}

/** A lock bends by itself, more toward its tip. Near the root it holds still, so locks do not come apart there. */
function swish({ rig }: Model, { lock, role }: Part, { locks, wind }: Swing): Move | null {
  const swung = lock && locks?.length ? locks[lock.spring % locks.length] : null;
  if (!swung) return null;
  const { root, tip, spring, give = 1 } = lock!, long = Math.hypot(tip[0] - root[0], tip[1] - root[1]), dir: Point = [(tip[0] - root[0]) / long, (tip[1] - root[1]) / long];
  // Strong swings are held back, or the bangs would cover an eye and the background would show beside the cheek.
  const [middle, end] = swung.map((v) => (1.3 * v) / (1 + 1.1 * Math.abs(v)));
  const breeze = wind === undefined ? 0 : 0.07 * (Math.sin(wind * 1.3 + spring * 2.4) + 0.6 * Math.sin(wind * 2.3 + spring * 4.1));
  const most = rad(role === "back_hair" ? 4 : 7) * rig.swing.hair * give;
  return (x, y) => {
    const along = ((x - root[0]) * dir[0] + (y - root[1]) * dir[1]) / long, share = smooth((along - 0.25) / 0.85);
    return share ? spin(x, y, root, -most * share * (middle * (1 - share) + end * share + breeze)) : [x, y];
  };
}

/** An ear turns around where it is rooted in the hair, and its tip goes furthest. */
function perk({ rig }: Model, part: Part, pose: Pose, { ears = [0, 0], earLag = 0 }: Swing): Move | null {
  const right = part.side === "img_right", { x: bx, y: by, w, h } = part.box; // the character's own left is on image right
  const set = Math.min(1.2, Math.max(-1.2, right ? pose.ParamEarL + ears[0] : pose.ParamEarR + ears[1])), lag = earLag * rig.swing.hair;
  if (!set && !lag) return null;
  const root: Point = [bx + w * (right ? 0.32 : 0.68), by + h * 0.6], tip: Point = [right ? bx + w : bx, by], out = right ? 1 : -1;
  const length = Math.hypot(tip[0] - root[0], tip[1] - root[1]), dir: Point = [(tip[0] - root[0]) / length, (tip[1] - root[1]) / length];
  // Folding back takes an ear much further than perking up.
  const angle = rad(-out * set * (set < 0 ? 30 : 11) + lag * 9), short = set < 0 ? 1 + 0.12 * set : 1 + 0.05 * set;
  return (x, y) => {
    const along = ((x - root[0]) * dir[0] + (y - root[1]) * dir[1]) / length, share = smooth(along * 1.25);
    const size = 1 + (short - 1) * share;
    return rotate([root[0] + (x - root[0]) * size, root[1] + (y - root[1]) * size], root, angle * share);
  };
}

/** Eyes that rest on a screen only glance away from it, and even less past it. */
const GLANCE = { away: 0.6, past: 0.35, height: 0.6 };
function gaze({ rig: { screen, glance: [across, up] = [1, 1] } }: Model, pose: Pose): Point {
  const x = pose.ParamEyeBallX * across, y = pose.ParamEyeBallY * up;
  return screen ? [x * (x > 0 === (screen === "right") ? GLANCE.past : GLANCE.away), y * GLANCE.height] : [x, y];
}

/** Where the picture cuts a part off, it may not leave the edge, or a gap would show. `near` is a share of the canvas. */
function heldAtEdges({ rig: { cut }, canvas: { width } }: Model, move: Move, near: number): Move {
  if (!cut) return move;
  return (x, y) => {
    const free = (cut.left ? smooth(x / (near * width)) : 1) * (cut.right ? smooth((width - x) / (near * width)) : 1), to = move(x, y);
    return [x + (to[0] - x) * free, y + (to[1] - y) * free];
  };
}

/** A tail that comes near the side of the picture is pressed together there, so that it is never cut off. */
function softEdges({ rig, canvas: { width } }: Model, move: Move): Move {
  if (!rig.alive?.stands) return move;
  const near = 0.06 * width, soft = (d: number) => (d < near ? near * Math.exp((d - near) / near) : d);
  return (x, y, shift) => { const to = move(x, y, shift); return [to[0] < width / 2 ? soft(to[0]) : width - soft(width - to[0]), to[1]]; };
}

/** Raised shoulders take the sleeves along. The lower edge of the picture stays closed. */
function shrug({ rig, canvas }: Model, { ParamArmLA: left, ParamArmRA: right }: Pose): Move | null {
  if (!rig.alive || rig.arms || (!left && !right)) return null;
  const { rx, ry } = rig.head, middle = rig.neckPivot[0], height = rig.scene?.height ?? canvas.height, bottom = rig.scene ? rig.bodyPivot[1] : height;
  return (x, y) => {
    const aside = (x - middle) / rx, raised = (aside > 0 ? left : right) / 10;
    return [x, y - 0.06 * ry * raised * smooth((Math.abs(aside) - 0.4) / 0.7) * smooth((bottom - y) / (0.3 * height))];
  };
}

/** Everything that dangles on a part swings around where it hangs, and what is drawn around it gives way. */
function dangling({ rig, parts }: Model, part: Part, { charms: [onBody, onHead] = [0, 0], wind }: Swing): Move | null {
  const mine = rig.alive?.charms?.filter((c) => c.parts.includes(part.id)) ?? [];
  if (!mine.length) return null;
  const hair = (c: Charm) => parts.some((p) => c.parts.includes(p.id) && (p.role === "front_hair" || p.role === "back_hair" || p.role === "ear"));
  const swings = mine.map((c) => {
    const [fx, fy] = c.from, long = Math.hypot(c.to[0] - fx, c.to[1] - fy), dir: Point = [(c.to[0] - fx) / long, (c.to[1] - fy) / long];
    const breeze = wind === undefined ? 0 : 0.05 * (Math.sin(wind * 1.9 + fx) + 0.5 * Math.sin(wind * 3.1 + fy));
    // Any further and the picture beside it would fold over.
    const most = 0.3 * c.width, far = Math.min(most, Math.max(-most, long * (0.22 * (hair(c) ? onHead : onBody) + breeze)));
    return (x: number, y: number): Point | null => {
      const along = ((x - fx) * dir[0] + (y - fy) * dir[1]) / long, aside = Math.abs((x - fx) * dir[1] - (y - fy) * dir[0]);
      if (along <= 0 || along >= 1.8 || aside >= c.width) return null;
      const by = far * smooth(along < 1 ? along : 1 - (along - 1) / 0.8) * smooth((c.width - aside) / (0.6 * c.width));
      return [by * dir[1], -by * dir[0]];
    };
  });
  return (x, y) => {
    let to: Point = [x, y];
    for (const swing of swings) { const by = swing(x, y); if (by) to = [to[0] + by[0], to[1] + by[1]]; }
    return to;
  };
}

/** How far a tail turns at its tip when its last joint has swung to 1, in degrees. */
const TAIL_TURNS = 34;
/** Into how many short pieces a tail is divided. */
const PIECES = 28;
type Spine = { points: Point[]; long: number; near: Map<Part, Float32Array> };
const spines = new WeakMap<Point[], Spine>();

/** A tail's middle line in even steps, and which of them each point of its mesh goes with. Worked out once. */
function spineOf(line: Point[], part: Part): { spine: Spine; near: Float32Array } {
  let spine = spines.get(line);
  if (!spine) {
    const parts = line.slice(1).map(([x, y], i) => Math.hypot(x - line[i][0], y - line[i][1])), all = parts.reduce((a, b) => a + b, 0), points: Point[] = [];
    for (let k = 0; k <= PIECES; k++) {
      let left = (all * k) / PIECES, i = 0;
      while (i < parts.length - 1 && left > parts[i]) left -= parts[i++];
      const t = Math.min(1, left / parts[i]);
      points.push([line[i][0] + (line[i + 1][0] - line[i][0]) * t, line[i][1] + (line[i + 1][1] - line[i][1]) * t]);
    }
    spines.set(line, (spine = { points, long: all, near: new Map() }));
  }
  let near = spine.near.get(part);
  if (!near) {
    const v = part.mesh.vertices, n = PIECES + 1, reach = 2 * (1.5 * spine.long / PIECES) ** 2;
    near = new Float32Array((v.length / 2) * n);
    for (let i = 0; i < v.length / 2; i++) {
      const far = spine.points.map(([x, y]) => (x - v[i * 2]) ** 2 + (y - v[i * 2 + 1]) ** 2), least = Math.min(...far);
      const share = far.map((d) => Math.exp(-(d - least) / reach)).map((s) => (s < 1e-3 ? 0 : s)), sum = share.reduce((a, b) => a + b, 0);
      share.forEach((s, k) => (near![i * n + k] = s / sum));
    }
    spine.near.set(part, near);
  }
  return { spine, near };
}

/** A long tail bends along its middle line. Every piece turns a little further than the one before, so the tip goes furthest. */
function lash({ rig }: Model, part: Part, { tail }: Swing): Float32Array | null {
  if (!rig.tail || !tail?.length) return null;
  const { spine: { points }, near } = spineOf(rig.tail, part), n = points.length;
  const turn = points.map((_, k) => {
    const along = k / (n - 1), at = along * (tail.length - 1), i = Math.min(tail.length - 2, Math.floor(at)), a = tail[Math.max(0, i)], b = tail[i + 1] ?? a;
    return rad(TAIL_TURNS) * rig.swing.behind * along ** 0.8 * (a + (b - a) * (at - i));
  });
  const to: Point[] = [points[0]];
  for (let k = 1; k < n; k++) {
    const step = rotate([points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]], NONE, (turn[k] + turn[k - 1]) / 2);
    to.push([to[k - 1][0] + step[0], to[k - 1][1] + step[1]]);
  }
  const cos = turn.map(Math.cos), sin = turn.map(Math.sin), v = part.mesh.vertices, out = new Float32Array(v.length);
  for (let i = 0; i < v.length / 2; i++) {
    let x = 0, y = 0;
    for (let k = 0; k < n; k++) {
      const w = near[i * n + k];
      if (!w) continue;
      const dx = v[i * 2] - points[k][0], dy = v[i * 2 + 1] - points[k][1];
      x += w * (to[k][0] + dx * cos[k] - dy * sin[k]);
      y += w * (to[k][1] + dx * sin[k] + dy * cos[k]);
    }
    out[i * 2] = x;
    out[i * 2 + 1] = y;
  }
  return out;
}

/** A hand on the keys: it drifts past the wrist, and its fingers go up one by one. */
function press({ typing, side }: Part, { keys }: Swing): Move | null {
  if (!typing || !keys) return null;
  const { wrist, fingers, width } = typing, right = side === "img_right", ups = keys.fingers.slice(right ? 4 : 0, right ? 8 : 4), drift = keys.drift[right ? 1 : 0];
  // Toward the fingers from the wrist. Everything on the other side of it is sleeve.
  const mean = (k: 0 | 1) => fingers.reduce((sum, f) => sum + f[k], 0) / fingers.length - wrist[k], ahead: Point = [mean(0), mean(1)], reach = Math.hypot(...ahead) || 1;
  return (x, y) => {
    const free = smooth((((x - wrist[0]) * ahead[0] + (y - wrist[1]) * ahead[1]) / reach ** 2 - 0.15) / 0.7);
    let up = 0;
    fingers.forEach(([fx, fy], i) => { up += (ups[i] ?? 0) * smooth(1.4 - Math.abs(x - fx) / width) * smooth(1 - (fy - y) / (3.2 * width)); });
    return [x + drift * 0.35 * width * free, y - (0.6 * up + 0.12 * Math.abs(drift)) * width * free];
  };
}

/** How much of the way the arm usually goes as it was drawn for the keys. */
const TAKEOVER = 0.35;

/** The arm on its way between keys and mouse, the mouse itself, and the arm that holds it. */
function mousing({ rig }: Model, { id }: Part, { mouse }: Swing): { seen: boolean; move: Move | null } | null {
  const m = rig.mouse;
  if (!m || ![m.alone, m.typing.part, m.holding.part].includes(id)) return null;
  const { held, x: mx, y: my, press: [first, second] } = mouse ?? { held: 0, x: 0, y: 0, press: [0, 0] };
  const { left, right, up, down } = m.room, to: Point = [mx * (mx < 0 ? left : right), my * (my < 0 ? up : down)];
  if (id === m.alone) return { seen: !m.covered || held > 0 || Math.hypot(...to) > 1, move: (x, y) => [x + to[0], y + to[1]] };
  // The arm on the keys sets off, and before its sleeve has to fold much the other drawing takes over and arrives.
  const holds = id === m.holding.part, reach = holds ? m.holding : m.typing, go = smooth(held), way: Point = [m.holding.hand[0] + to[0] - m.typing.hand[0], m.holding.hand[1] + to[1] - m.typing.hand[1]];
  const share = holds ? go - 1 : go, lift = 0.08 * Math.abs(way[0]) * Math.sin(Math.PI * go), dx = way[0] * share + (holds ? to[0] : 0), dy = way[1] * share + (holds ? to[1] : 0) - lift;
  return { seen: holds === go > (m.takes ?? TAKEOVER), move: (x, y) => {
    const k = smooth((reach.still[1] - Math.hypot(x - reach.hand[0], y - reach.hand[1])) / (reach.still[1] - reach.still[0]));
    let low = 0;
    if (holds) m.buttons.forEach(([bx, by], i) => { low += [first, second][i] * smooth(1.5 - Math.abs(x - bx) / m.width) * smooth(1.6 - Math.abs(y - by) / (2 * m.width)); });
    return [x + dx * k, y + dy * k + 0.6 * m.width * low];
  } };
}

/**
 * A drawn forearm that swings up from the keys until its wrist is at `to`. The elbow rests on the desk and never moves. On the keys the forearm
 * points toward the viewer, so there it is shorter, but the hand always keeps its size.
 */
function raised({ elbow: e, wrist: w, from }: Swung, { up, turn }: Pick<Held, "up" | "turn">, to: Point): Move {
  const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI)), aim = (p: Point) => Math.atan2(p[1] - e[1], p[0] - e[0]), far = (p: Point) => Math.hypot(p[0] - e[0], p[1] - e[1]);
  const long = far(w), drawn = aim(w), ux = (w[0] - e[0]) / long, uy = (w[1] - e[1]) / long, go = smooth(up), low = wrap(aim(from) - drawn), high = wrap(aim(to) - drawn);
  const angle = low + (high - low) * go, reach = far(from) + (far(to) - far(from)) * go, c = Math.cos(angle), s = Math.sin(angle);
  return (x, y) => {
    const past = ((x - w[0]) * ux + (y - w[1]) * uy) / long, [px, py] = turn && past > 0 ? rotate([x, y], w, rad(turn) * smooth(past / 0.2)) : [x, y];
    const along = (px - e[0]) * ux + (py - e[1]) * uy, shorter = Math.min(long, Math.max(0, along)) * (reach / long - 1), dx = px - e[0] + shorter * ux, dy = py - e[1] + shorter * uy;
    return [e[0] + dx * c - dy * s, e[1] + dx * s + dy * c];
  };
}

/** How far into it the hand on the keys is out of sight. Only then does its arm come forward, or he would have three hands. */
const GONE = 0.3;
/** On its way the hand of that arm hangs from the wrist, in degrees, and goes a little higher than where it lands, in half head widths. */
const HANGS = 15, OVER = 0.45;

/** How a character leans back into a pose of its whole body, and where each part of it goes then. */
function leaning(hold: Hold, { up, turn }: Held, body: Move, neck: Point, size: number) {
  const { around, lean, head } = hold.back!, go = smooth(up), back = (p: Point, share: number) => rotate(p, around, rad(lean) * share), at = body(...neck);
  /** The arms are drawn as they lie when he has leaned back, so they are taken upright first, and lean with him from there. */
  const arm = ({ elbow, wrist, from, starts }: Swung, late: number, turned: number): Move => {
    const e = back(elbow, -1), w = back(wrist, -1), [dx, dy]: Point = starts ? [starts[0] - e[0], starts[1] - e[1]] : [0, 0], own = clamp01((up - late) / (late ? 1 - late : 0.75)), left = 1 - smooth(own), midway = late ? Math.sin(Math.PI * own) : 0;
    const swing = raised({ arm: "", elbow: e, wrist: w, from: [from[0] - dx, from[1] - dy] }, { up: own, turn: turned + HANGS * midway }, [w[0], w[1] - OVER * size * midway]);
    return (x, y) => { const [ax, ay] = swing(...back([x, y], -1)); return back(body(ax + dx * left, ay + dy * left), go); };
  };
  return {
    first: arm(hold, 0, 0), second: hold.second ? arm(hold.second, GONE, turn) : null,
    carried: (move: Move, onHead: boolean): Move => (x, y, shift) => { const p = move(x, y, shift); return back(onHead ? rotate(p, at, rad(-head) * go) : p, go); },
    away: ([bx, by]: Point): Move => (x, y) => [x + bx * smooth(up / GONE), y + by * smooth(up / GONE)],
  };
}

/** The bit of hair a hand on the head lies on, so that it goes where that goes. */
const touching = new WeakMap<Hold, { part: Part; at: number } | null>();
function touched(model: Model, hold: Hold): { part: Part; at: number } | null {
  let found = touching.get(hold);
  if (found === undefined) {
    const [x, y] = hold.wrist;
    let least = Infinity;
    found = null;
    for (const part of model.parts) {
      if (part.prop || (part.role !== "front_hair" && part.role !== "face")) continue;
      for (let at = 0; at < part.mesh.vertices.length; at += 2) {
        const far = Math.hypot(part.mesh.vertices[at] - x, part.mesh.vertices[at + 1] - y);
        if (far < least) [least, found] = [far, { part, at }];
      }
    }
    touching.set(hold, found);
  }
  return found;
}

/** A tail bends more the further it is from where it holds on. */
function wag({ rig }: Model, part: Part, swing: Swing): Move | null {
  const pivot = rig.behindPivot;
  if (!pivot) return null;
  const { x: bx, y: by, w, h } = part.box;
  const length = Math.max(...[[bx, by], [bx + w, by], [bx, by + h], [bx + w, by + h]].map(([x, y]) => Math.hypot(x - pivot[0], y - pivot[1])));
  const { wind } = swing, curls = rig.alive && wind !== undefined;
  return (x, y) => {
    const out = Math.hypot(x - pivot[0], y - pivot[1]) / length;
    // A wave that runs from the root to the tip.
    const curl = curls ? 6 * Math.sin(wind * 1.15 - 2.6 * out) + 2.5 * Math.sin(wind * 0.53 - 1.2 * out) : 0;
    return spin(x, y, pivot, rad(8 * swing.behind + curl) * rig.swing.behind * out);
  };
}

/** How far below the chin the collar ends and the shoulders begin, in half head heights. */
const COLLAR = 0.26;

/** The order to draw in. */
export function backToFront<T extends Pick<Drawn, "id" | "front" | "under">>(drawn: T[]): T[] {
  const placed = drawn.filter((d) => !d.under).flatMap((d) => [...drawn.filter((u) => u.under === d.id), d]);
  return [...placed.filter((d) => !d.front), ...placed.filter((d) => d.front)];
}

/** Where every part's mesh goes for a pose, in the model's part order. */
export function deform(model: Model, wanted: Pose, swing: Swing = still, hands: Partial<Record<Side, string>> = {}): Drawn[] {
  const pose = clampPose(wanted);
  const worn = new Map((model.props ?? []).filter((p) => p.on).map((p) => [p.id, { prop: p, fit: fitOf(model, p) }])), covered = new Set([...worn.values()].flatMap((w) => w.prop.hides ?? []));
  const tucks = [...worn.values()].flatMap((w) => w.fit.tuck ?? []), wornBy = (part: Part) => (part.prop ? worn.get(part.prop) : undefined);
  /** A prop on the head has no turned drawings, but goes along with those under it. */
  const turnedOf = (part: Part): Part["turned"] => (part.prop ? wornBy(part)?.fit.turned.get(part.id) : part.turned);
  const across: Turned = pose.ParamAngleX < 0 ? "left" : "right", along: Turned = pose.ParamAngleY < 0 ? "down" : "up";
  // Only with both directions drawn, or the head would jump as it passes the middle.
  const turns = (part: Part) => !!(turnedOf(part)?.left && turnedOf(part)!.right);
  const nods = (part: Part) => turns(part) && !!(turnedOf(part)!.up && turnedOf(part)!.down);
  /**
   * On a round head a point goes sideways with the sine of the angle and toward the middle with its cosine. Half the difference between
   * the two drawn turns is the first and half their sum the second, so both turns still end exactly where they were drawn.
   */
  const rounded = ({ left, right }: NonNullable<Part["turned"]>): ArrayLike<number> | null => {
    const share = Math.abs(pose.ParamAngleX) / DRAWN_ANGLE;
    if (!model.rig.round || !share) return null;
    const angle = rad(pose.ParamAngleX), full = rad(DRAWN_ANGLE);
    const sideways = Math.sin(angle) / Math.sin(full) / share / 2, inward = (1 - Math.cos(angle)) / (1 - Math.cos(full)) / share / 2;
    const l = left!.offsets, r = right!.offsets, offsets = new Float64Array(r.length);
    for (let i = 0; i < r.length; i++) offsets[i] = (r[i] - l[i]) * sideways + (r[i] + l[i]) * inward;
    return offsets;
  };
  /** `offsets` takes work, so ask for it once, and only for what is seen. */
  const looks = (part: Part): { side: Turned; share: number; offsets: () => ArrayLike<number>; file?: string }[] => {
    const turned = turnedOf(part);
    return [
      ...(turns(part) ? [{ side: across, share: Math.abs(pose.ParamAngleX) / DRAWN_ANGLE, file: turned![across]!.file, offsets: () => rounded(turned!) ?? turned![across]!.offsets }] : []),
      ...(nods(part) ? [{ side: along, share: Math.abs(pose.ParamAngleY) / DRAWN_ANGLE, file: turned![along]!.file, offsets: () => turned![along]!.offsets }] : []),
    ];
  };
  const calculated = headMotion(model, pose), nodding = sharedNod(model, pose, false), drawnNod = sharedNod(model, pose, true);
  const cornered = corner(model, pose), head = (part: Part): Move => {
    const move = (nods(part) ? drawnNod : turns(part) ? nodding : calculated)(part);
    return cornered && nods(part) && part.role !== "neck" ? (x, y, shift) => { const to = cornered(x, y); return move(to[0], to[1], shift); } : move;
  };
  const body = bodyMotion(model, pose, swing), turnedChest = chestMotion(model, swing);
  /** What sits on the chest, instead of on the neck. */
  const torso: Move = turnedChest ? (x, y) => { const to = turnedChest(x, y); return body(to[0], to[1]); } : body;
  const holding = swing.hold && swing.hold.up > 0 ? model.rig.holds?.find((h) => h.id === swing.hold!.id) : undefined, waiting = new Set(model.rig.holds?.flatMap((h) => (h === holding ? [] : [h.arm, ...(h.second ? [h.second.arm] : []), ...h.shows])));
  /** The hand of the arm that is up goes along with the head it rests at, and so with the body under it. */
  const heldArm = (): Move => {
    const hold = holding!, state = swing.hold!, on = touched(model, hold), to: Point = [hold.wrist[0] + state.x * 0.15 * model.rig.head.rx, hold.wrist[1] + state.y * 0.15 * model.rig.head.rx];
    if (on) {
      const { part, at } = on, x = part.mesh.vertices[at], y = part.mesh.vertices[at + 1], shift: Point = [0, 0];
      for (const look of looks(part)) { const { share } = look, offsets = look.offsets(); shift[0] += offsets[at] * share; shift[1] += offsets[at + 1] * share; }
      const [hx, hy] = body(...head(part)(x, y, shift));
      to[0] += hx - x; to[1] += hy - y;
    }
    return raised(hold, state, to);
  };
  const leant = holding?.back ? leaning(holding, swing.hold!, body, model.rig.neckPivot, model.rig.head.rx) : null;
  const arms = { img_left: armMotion(model, pose, "img_left", swing.arms), img_right: armMotion(model, pose, "img_right", swing.arms) };
  const armOf = (part: Part) => (part.side && ["upper_arm", "forearm", "hand"].includes(part.role) ? arms[part.side] : null);
  const shape = (side: Side) => model.parts.find((p) => p.role === "hand" && p.side === side && p.state === hands[side])?.state ?? "relaxed";
  const { ry } = model.rig.head;
  const eyes = { img_left: eyeOf(model, pose, "img_left", swing.looks), img_right: eyeOf(model, pose, "img_right", swing.looks) };
  const mouths = model.parts.filter((p) => p.role === "mouth_state").map((p) => p.state!);
  const picked = flexible(model) && mouthHeight(pose.ParamMouthOpenY) && mouths.includes("open") ? "open" : pickMouth(pose.ParamMouthOpenY, pose.ParamMouthForm);
  const mouth = picked === null || mouths.includes(picked) ? picked
    : picked === "smile" ? null : MOUTH_FALLBACK.find((s) => mouths.includes(s)) ?? null;

  const inPieces = model.parts.some((p) => p.moves);
  /** What a part does by itself, before the head or body carries it along. */
  const own = (part: Part): Move | null => {
    if (part.role === "front_hair" || part.role === "back_hair") {
      const together = sway(model, part, swing), alone = swish(model, part, swing);
      const swung: Move = alone ? (x, y) => { const a = alone(x, y), t = together(x, y); return [a[0] + t[0] - x, a[1] + t[1] - y]; } : together;
      return tucks.reduce<Move>((move, tuck) => (x, y) => { const to = move(x, y); return tuck(to[0], to[1]); }, swung);
    }
    if (part.role === "body" && inPieces) {
      const raise = shrug(model, pose), swings = drape(model, part, swing);
      return raise && swings ? (x, y) => { const to = swings(x, y); return raise(to[0], to[1]); } : raise ?? swings;
    }
    if (part.role === "body") return model.rig.arms || model.rig.screen ? shrug(model, pose) : dangle(model, swing);
    if (part.role === "behind_body") return model.rig.tail ? null : wag(model, part, swing);
    if (part.role === "face" || part.role === "shade") {
      const drops = jaw(model, pose, swing.detail?.aside ?? 0);
      if (part.role === "shade" || !(pose.ParamCheek > 0)) return drops;
      // A small outward push below the eyes. The mouth, chin and neck stay put.
      const { cx, cy, rx } = model.rig.head, puff = 0.055 * rx * pose.ParamCheek;
      return (x, y) => {
        const u = (x - cx) / rx, v = (y - cy) / ry;
        const weight = smooth((Math.abs(u) - 0.18) / 0.58) * smooth((v - 0.12) / 0.34) * smooth((0.95 - v) / 0.4);
        const to = drops?.(x, y) ?? [x, y];
        return [to[0] + Math.sign(u) * puff * weight, to[1]];
      };
    }
    if (part.role === "mouth") return lips(model, pose, part, mouth !== null);
    if (part.role === "mouth_state") return opening(model, pose, part);
    if (part.role === "ear" && part.side) return perk(model, part, pose, swing);
    if (!part.side) return null;
    if (part.role === "brow") {
      const [height, form] = part.side === "img_right" ? [pose.ParamBrowLY, pose.ParamBrowLForm] : [pose.ParamBrowRY, pose.ParamBrowRForm];
      const { x: bx, w } = part.box;
      return (x, y) => {
        const inner = part.side === "img_left" ? (x - bx) / w : 1 - (x - bx) / w;
        return [x, y - ry * (height * 0.075 + form * 0.075 * (inner - 0.3))];
      };
    }
    if (!["eye_white", "iris", "shine", "lash"].includes(part.role)) return null;
    const { open, line, squash, box, lids } = eyes[part.side], form = part.side === "img_right" ? pose.ParamBrowLForm : pose.ParamBrowRForm;
    const white = model.parts.find((p) => p.role === "eye_white" && p.side === part.side)?.box.w ?? part.box.w;
    const [lookX, lookY] = gaze(model, pose), stays = part.role === "shine" ? SHINE : 1, round = part.role === "iris" || part.role === "shine", [gx, gy] = round ? [stays * lookX * 0.22 * white, stays * -lookY * 0.12 * white] : [0, 0];
    const middle = [part.box.x + part.box.w / 2, part.box.y + part.box.h / 2];
    // Surprise shrinks the iris inside the wider eye. An angry upper lid slants down toward the nose, a sad one away from it.
    if (round && open > 1) {
      const size = 1 - 0.24 * (open - 1), rise = 0.2 * (open - 1) * part.box.h; // it stays in the middle of the taller eye
      return (x, y) => [middle[0] + (x - middle[0]) * size + gx, middle[1] + (y - middle[1]) * size + gy - rise];
    }
    if (lids && round) return (x, y) => [x + gx, y + gy];
    const { x: bx, w, h } = box ?? part.box, calm = Math.min(1, squash);
    return (x, y) => {
      const outer = clamp01((x - bx) / w), inner = part.side === "img_left" ? outer : 1 - outer, top = round ? 0 : clamp01((line - y) / (0.7 * h));
      const slant = form < 0 ? -form * (0.42 * inner - 0.08) : form * (0.22 * (1 - inner) - 0.06);
      return [x + gx, (lids ? lids(x, y) : line + (y + gy - line) * squash) + slant * h * top * calm];
    };
  };

  const shares = model.rig.speaks && pose.ParamMouthOpenY > LIPS_PART ? mouthShares(pose.ParamMouthOpenY, pose.ParamMouthForm) : null;
  /** Drawings lie on top of each other, so each covers those below it by its share of them all together. */
  const covers = (part: Part): number => {
    const own = shares?.[part.state!] ?? 0; let below = 0;
    if (own) for (const p of model.parts) { if (p.role === "mouth_state") below += shares![p.state!] ?? 0; if (p === part) break; }
    return own && own / below;
  };
  /** A closed smile stays until the mouth that opens has faded in over it. */
  const fades = (part: Part): number => {
    const { ParamMouthOpenY: open, ParamMouthForm: form } = pose;
    if (part.role !== "mouth_state" || !model.rig.mouthSizes) return 1;
    return part.state === "smile" ? smooth((form - SMILES) / (SMILED - SMILES)) * (1 - parted(open)) : parted(open) * (shares ? covers(part) : 1);
  };
  const shown = (part: Part): number => (part.role === "mouth_state" ? fades(part) : part.look === undefined || part.role === "eye_state" ? 1 : swing.looks?.[part.look] ?? 0);
  const visible = (part: Part): boolean => {
    if (part.look !== undefined && (!shown(part) || (part.role === "mouth" && mouth !== null))) return false;
    if (part.prop ? !worn.has(part.prop) : covered.has(part.id)) return false;
    if (waiting.has(part.id) || holding?.hides.includes(part.id)) return false;
    // With the arm up, nothing covers the mouse.
    if (holding && part.id === model.rig.mouse?.alone) return true;
    if (part.role === "prop") return mousing(model, part, swing)?.seen ?? true;
    if (part.role === "mouth_state") return (shares ? (shares[part.state!] ?? 0) > 0 : part.state === mouth) || (part.state === "smile" && !!model.rig.mouthSizes && fades(part) > 0);
    if (part.role === "hand" && part.side) return part.state === shape(part.side);
    if (part.role === "eye_state") return eyes[part.side!]?.patch === part.id;
    if (["eye_white", "iris", "shine", "lash"].includes(part.role) && part.side) return eyes[part.side].patch === null;
    return true;
  };

  const place = (part: Part): Move => {
    const move = placed(part), swings = dangling(model, part, swing);
    const whole: Move = swings ? (x, y, shift) => { const to = swings(x, y); return move(to[0], to[1], shift); } : move, follows = wornBy(part)?.prop.follows;
    // The desk and what stands on it stay where they are.
    if (!leant || follows === "scene" || (part.role === "prop" && !follows)) return whole;
    return leant.carried(whole, follows ? follows !== "body" : !["body", "behind_body", "neck", "upper_arm", "forearm", "hand"].includes(part.role));
  };
  const placed = (part: Part): Move => {
    const wears = wornBy(part);
    if (wears) {
      const { prop: { follows }, fit } = wears, twitch = own(part), at = (x: number, y: number) => { if (!twitch) return fit.place(x, y); const to = twitch(x, y); return fit.place(to[0], to[1]); };
      if (follows === "scene") return at;
      if (follows === "body") return (x, y) => { const to = at(x, y); return torso(to[0], to[1]); };
      const carried = head({ ...part, role: "plain" }); // ear tips go where their cap goes
      return (x, y, shift) => { const on = at(x, y), to = carried(on[0], on[1], shift); return body(to[0], to[1]); };
    }
    if (part.id === holding?.arm) return leant?.first ?? heldArm();
    if (leant && part.id === holding!.second?.arm) return leant.second!;
    if (leant && part.id === holding!.away?.part) return leant.away(holding!.away.by);
    if (part.role === "prop") {
      const typed = press(part, swing) ?? ((x: number, y: number): Point => [x, y]), carried = mousing(model, part, swing)?.move;
      return !carried ? typed : (x, y) => { const t = typed(x, y), c = carried(x, y); return [t[0] + c[0] - x, t[1] + c[1] - y]; };
    }
    const arm = armOf(part);
    if (arm) {
      const bent = arm[part.role === "upper_arm" ? "upper" : part.role === "forearm" ? "fore" : "hand"];
      return (x, y) => { const to = bent(x, y); return torso(to[0], to[1]); };
    }
    if (part.moves?.limb) {
      const raise = shrug(model, pose);
      return hang(part.moves.limb, raise ? (x, y) => { const to = raise(x, y); return torso(to[0], to[1]); } : torso, swing);
    }
    const base = own(part), detail = swing.detail;
    let alone = base;
    if (detail && part.role === "iris" && detail.pupil) {
      // Expand the inner rings only. The iris rim, clipping mask and catchlight stay put.
      const { x: bx, y: by, w, h } = part.box;
      alone = (x, y) => {
        const dx = x - bx - w / 2, dy = y - by - h / 2;
        const k = 0.21 * detail.pupil * smooth(1 - 4 * ((dx / w) ** 2 + (dy / h) ** 2));
        const u = x + dx * k, v = y + dy * k;
        return base ? base(u, v) : [u, v];
      };
    }
    if (detail && (detail.smirk || detail.stretch || detail.aside) && (part.role === "mouth_state" || part.role === "mouth") && model.rig.mouthLine !== undefined) {
      const line = model.rig.mouthLine, { rx } = model.rig.head;
      const center = model.rig.mouthSizes?.[part.state ?? "closed"]?.[0] ?? part.box.x + part.box.w / 2;
      // Release the nose layer as the closed line folds or a large turn compresses it.
      const closed = (1 - parted(pose.ParamMouthOpenY)) * (1 - smooth((pose.ParamMouthForm - SMILES) / (SMILED - SMILES)));
      const front = 1 - smooth(Math.abs(pose.ParamAngleX) / 24);
      alone = (x, y) => {
        const [u, v] = base ? base(x, y) : [x, y];
        const weight = part.role === "mouth" ? closed * front * smooth((v - line + 0.09 * ry) / (0.08 * ry)) : 1;
        const corner = Math.min(1, Math.max(-1, (u - center) / (0.16 * rx)));
        return [u + weight * ((u - center) * 0.16 * detail.stretch + JAW.mouth * rx * (model.rig.depth?.jaw ?? 0) * (detail.aside ?? 0)), v - weight * corner * 0.035 * ry * detail.smirk];
      };
    }
    // A tail hangs behind the hips, so it does not go along with their front.
    const carries = part.role === "body" ? torso : body;
    if (part.role === "body" || part.role === "behind_body") return heldAtEdges(model, alone ? (x, y) => { const to = alone(x, y); return carries(to[0], to[1]); } : carries, part.role === "body" ? 0.15 : 0.07);
    if (part.role === "neck") {
      // The lower part of the drawing is chest and shoulders, which stay with the clothes around them. A model can say where its shoulders begin.
      // Otherwise someone at a screen has them below the neck's own width, and seen from the front they start under the collar. There a drawn turn
      // fits the face exactly down to the chin, and only settles below that.
      const { y: top } = part.box, { screen, shoulders, neckPivot, head: { cy } } = model.rig, chin = cy + ry, collar = chin + COLLAR * ry, bends = (neckPivot[1] + chin) / 2, lean = head(part);
      const known = shoulders !== undefined ? shoulders - top : screen ? Math.min(part.box.h, part.box.w) : null;
      const settles = (y: number) => (known !== null ? smooth((y - top) / known) : smooth((y - bends) / Math.max(1, collar - bends)));
      return (x, y, [dx, dy] = NONE) => {
        const [hx, hy] = lean(x, y), t = settles(y), turned = known !== null ? 1 : 1 - smooth((y - chin) / (collar - chin));
        const [bx, by] = turnedChest?.(x, y) ?? [x, y];
        return body(hx + (x - hx) * t + dx * turned + bx - x, hy + (y - hy) * t + dy * turned + by - y);
      };
    }
    const turned = head(part);
    if (model.rig.faceMotion && pose.ParamAngleX) {
      // Keep the mask, lashes and iris on one axis. The nose travels farther than the eyes.
      const yaw = pose.ParamAngleX / DRAWN_ANGLE, depth = model.rig.head.rx * yaw * (model.rig.screen ? 0.55 : 1);
      const eye = part.side && ["lash", "iris", "shine", "eye_white", "eye_state", "brow"].includes(part.role) ? eyes[part.side].box : undefined;
      if (eye || part.role === "mouth" || part.role === "mouth_state") {
        const pivot = eye ? eye.x + eye.w / 2 : model.rig.head.cx, far = (yaw > 0) === (part.side === "img_right");
        const squeeze = yaw * yaw * (eye ? (far ? 0.09 : 0) : 0.055), travel = depth * (eye ? 0.045 : 0.09);
        return (x, y, shift) => { const own = alone?.(x, y), ox = own ? own[0] : x, to = turned(ox + travel - (ox - pivot) * squeeze, own ? own[1] : y, shift); return body(to[0], to[1]); };
      }
    }
    if (!alone) return (x, y, shift) => { const to = turned(x, y, shift); return body(to[0], to[1]); };
    return (x, y, shift) => { const own = alone(x, y), to = turned(own[0], own[1], shift); return body(to[0], to[1]); };
  };

  /** A puff leaves the mouth, drifts up and to the side, grows and fades. */
  const cloud = (part: Part): Drawn => {
    const life = 0.55, age = swing.vapour === undefined ? 0 : (swing.vapour - part.vapour! * (1 - life)) / life, vertices = new Float32Array(part.mesh.vertices);
    if (age <= 0 || age >= 1) return { id: part.id, vertices, opacity: 0 };
    const { x, y, w, h } = part.box, middle: Point = [x + w / 2, y + h / 2], [mx, my] = body(...head({ ...part, role: "plain" })(...middle)), turn = (part.vapour! * 47) % 6.28;
    const far = 1 - (1 - age) ** 2, size = 0.25 + 2 * far, drift = model.rig.head.rx * (0.75 + 0.8 * Math.sin(turn)) * far, rise = ry * 1.05 * far * age + 0.12 * ry * far * Math.cos(turn);
    const c = Math.cos(turn + 0.5 * age) * size, s = Math.sin(turn + 0.5 * age) * size;
    for (let i = 0; i < vertices.length; i += 2) {
      const dx = vertices[i] - middle[0], dy = vertices[i + 1] - middle[1];
      [vertices[i], vertices[i + 1]] = [mx + drift + dx * c - dy * s, my - rise + dx * s + dy * c];
    }
    return { id: part.id, vertices, opacity: smooth(age / 0.12) * (1 - age) ** 1.1, front: true };
  };

  const handOf = Object.fromEntries(["img_left", "img_right"].map((side) => [side, model.parts.find((p) => p.role === "hand" && p.side === side)?.id]));
  const seenNow = new Map(model.parts.map((part) => [part.id, visible(part) ? shown(part) : 0]));
  return model.parts.map((part) => {
    if (part.vapour !== undefined) return cloud(part);
    const opacity = seenNow.get(part.id)!;
    // Of two drawings of an arm only one shows, and the other is not worth the time.
    if ((part.role === "prop" || part.prop || part.look || covered.has(part.id) || waiting.has(part.id) || holding?.hides.includes(part.id)) && !opacity) { let same: Float32Array | undefined; return { id: part.id, get vertices() { return (same ??= new Float32Array(part.mesh.vertices)); }, opacity: 0 }; }
    const seen = looks(part), work = (): Float32Array => {
      const move = part.role === "behind_body" ? softEdges(model, place(part)) : place(part), rest = (part.role === "behind_body" && lash(model, part, swing)) || (part.pops ? popped(part, opacity) : part.mesh.vertices), vertices = new Float32Array(rest.length);
      const shift: Point = [0, 0], turned = seen.filter((l) => l.share).map((l) => ({ share: l.share, offsets: l.offsets() }));
      for (let i = 0; i < rest.length; i += 2) {
        shift[0] = shift[1] = 0;
        for (let k = 0; k < turned.length; k++) { const { share, offsets } = turned[k]; shift[0] += offsets[i] * share; shift[1] += offsets[i + 1] * share; }
        const to = move(rest[i], rest[i + 1], shift);
        vertices[i] = to[0];
        vertices[i + 1] = to[1];
      }
      return vertices;
    };
    const mixed = seen.map(({ side, share, file }) => ({ side, amount: file ? smooth((share - 0.25) * 2) : 0 })).filter((t) => t.amount);
    const total = Math.max(1, mixed.reduce((sum, t) => sum + t.amount, 0));
    const rest = { id: part.id, opacity, ...((armOf(part) ?? (part.role === "body" && part.side ? arms[part.side] : null))?.up && { front: true as const }), ...(part.role === "forearm" && armOf(part)?.across && { under: handOf[part.side!] }), ...(mixed.length && { turns: mixed.map((t) => ({ ...t, amount: t.amount / total })) }) };
    if (opacity) return { ...rest, vertices: work() };
    // Nobody sees it, so it waits until someone asks, such as a part that is cut to its shape.
    let done: Float32Array | undefined;
    return { ...rest, get vertices() { return (done ??= work()); } };
  });
}
