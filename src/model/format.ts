import { FEELINGS } from "./feelings.ts";
import { type Expression, isMood } from "./moods.ts";
import { checkCuts, checkOutfits, type Outfit } from "./outfits.ts";
import { PARAMS, type ParamId } from "./params.ts";
import { checkProps, type Prop } from "./props.ts";

export type Box = { x: number; y: number; w: number; h: number };
export const ROLES = [
  "plain", "face", "shade", "eye_white", "iris", "shine", "lash", "brow", "mouth", "eye_state", "mouth_state",
  "front_hair", "back_hair", "neck", "body", "behind_body", "ear", "upper_arm", "forearm", "hand", "prop",
] as const;
export type Role = (typeof ROLES)[number];
/** The side of the picture, not the character's own left or right. */
export type Side = "img_left" | "img_right";
/** Where the nose points in a drawn turn: toward an edge of the picture, or up or down. */
export const TURNS = ["left", "right", "up", "down"] as const;
export type Turned = (typeof TURNS)[number];
/** `vertices` are x, y pairs in canvas pixels. */
export type Mesh = { vertices: number[]; uvs: number[]; triangles: number[] };

export type Part = {
  id: string;
  file: string;
  role: Role;
  side?: Side;
  /** For eye_state, mouth_state and hand: "closed", "smile", "a", "fist" and so on. */
  state?: string;
  /** Where the image sits on the canvas. The file is cropped to it. */
  box: Box;
  /** 0 is the face surface, more is nearer the viewer. One unit is half the head's width. */
  depth: number;
  /** Draw only inside this part. */
  clipTo?: string;
  /** For the role shade: the shadow of these parts, `by` so many pixels to the side and down. It shows only there, so its own picture is the darkness on everything it could fall on. */
  shade?: { of: string[]; by: [number, number] };
  mesh: Mesh;
  /** One lock of parted hair. It bends from `root` to `tip`, on the spring with this number. */
  lock?: Lock;
  /** A hand on a keyboard. */
  typing?: Typing;
  /** Shows only with the expression that has this name, and fades in along with it. */
  look?: string;
  /** Something small of an expression, such as a heart: it pops up, a little too large at first, instead of only fading in. */
  pops?: boolean;
  /** For a body that was cut in pieces: how this piece moves by itself. */
  moves?: Moves;
  /** One puff of vapour. This share of the cloud, from 0 up to 1, has gone by when it leaves the mouth. */
  vapour?: number;
  /** The prop this is a drawing of. It only shows while that is on. */
  prop?: string;
  /**
   * From drawings of the head turned as far as it goes. `offsets` says how far each vertex has moved there, and
   * `file` is this part repainted from that drawing, laid out exactly like the part's own image.
   */
  turned?: Partial<Record<Turned, { offsets: number[]; file?: string }>>;
};

/**
 * `cloth` holds still at the height `from` and swings `far` pixels at `to`, on the spring with this number. Its sides rise by `lift`, and folds
 * run along it, `ripple` pixels high. `limb` hangs from its first joint and turns at each of them by the bend with that number: 0 is the shoulder,
 * 1 the elbow, 2 a cuff and 3 the wrist. It bends softly over `soft` pixels to both sides of a joint, or turns as a whole at 0.
 * At the shoulder, `soft` is how far down the arm still goes along with the body.
 */
export type Moves = {
  cloth?: { from: number; to: number; spring: number; far: number; lift?: number; ripple?: number };
  limb?: { side: 0 | 1; joints: { at: [number, number]; bend: number; soft?: number }[] };
};

/** `give` is how freely it swings, 1 if left out. */
export type Lock = { root: [number, number]; tip: [number, number]; spring: number; give?: number };

/** The hand moves past its `wrist`, and each of the `fingers` lifts at its tip. `width` is half a fingertip. */
export type Typing = { wrist: [number, number]; fingers: [number, number][]; width: number };

/** A drawn arm whose hand can go somewhere else. Up to the first distance from `hand` everything goes along, and from the second on nothing does. */
export type Reach = { part: string; hand: [number, number]; still: [number, number] };
/**
 * A computer mouse: `alone` is the mouse, and the same arm is drawn twice, in `typing` with its hand on the keys and in `holding` with its hand on the mouse.
 * `buttons` are the tips of the fingers on the left and right button, `width` is half a fingertip, and `room` is how far it may go each way.
 */
export type MouseRig = { alone: string; /** His sleeve lies over it while he types, so it is left out then. */ covered?: boolean; typing: Reach; holding: Reach; buttons: [[number, number], [number, number]]; width: number; room: { left: number; right: number; up: number; down: number }; /** How much of the way to the mouse, from 0 to 1, the arm goes as it was drawn for the keys. */ takes?: number };

/**
 * How an eye shuts, measured from its drawings by tools/lids.py: the lower edge of the upper lid, the lower lid, and the line that both come to when it
 * shuts, plainly and with a smile. Each is a row of heights at even steps from image left to image right across the lash's box, as shares of the height of that box.
 */
export type Lid = { upper: number[]; lower: number[]; closed: number[]; smile: number[] };

/** Where an arm turns, in canvas pixels. */
export type Joints = { shoulder: [number, number]; elbow: [number, number]; wrist: [number, number] };

/** Something small that dangles, drawn as a piece of larger parts. It hangs at `from`, ends at `to`, and `width` to each side moves with it. */
/** How somebody idles. 1 is usual. */
export type Pace = { tilt: number; tempo: number; dwell: number };
export type Charm = { parts: string[]; from: [number, number]; to: [number, number]; width: number };

/** A vape: the hand at `side` of the picture takes on the shape `hand`, `pose` brings it to the mouth, and the vapour comes out at `mouth`. */
export type VapeRig = { side: Side; hand: string; pose: Partial<Record<ParamId, number>>; mouth: [number, number] };

/**
 * An arm that rests in a pose of its own: its `elbow` stays on the desk and the hand is at the head. `arm` is the forearm with its hand, drawn there. While it is up,
 * `hides` are left out, such as the same arm on the keys, and `shows` appear. `from` is where the wrist starts and ends. `pose` is added while it is up.
 * `when`: a real hand there brings it up as well.
 *
 * With `back` it is a pose of the whole body, such as crossed arms. He leans back around a point, in degrees, and his head tips back up by `head`. The arms
 * are drawn as they lie then and go along with his body. `second` is his other arm and `away` the hand it had on the keys, which moves out of sight.
 */
export type Hold = Swung & {
  id: string; label: string; key: string; when?: "head"; shows: string[]; hides: string[]; pose?: Partial<Record<ParamId, number>>;
  second?: Swung; away?: { part: string; by: [number, number] }; back?: { around: [number, number]; lean: number; head: number };
};
/** A drawn forearm: where its elbow and wrist are in the drawing, and where the wrist and, if it moves, the elbow start. */
export type Swung = { arm: string; elbow: [number, number]; wrist: [number, number]; from: [number, number]; starts?: [number, number] };

export type Rig = {
  /** Extra depth on turns, and a single flexible mouth for speech unless `mouthSizes` says how large each mouth is. */
  faceMotion?: boolean;
  /** Between its drawn turns the head goes round like a ball, not in a straight line. */
  round?: boolean;
  /** Rise in canvas y per pixel to the right along the lips. */
  mouthSlope?: number;
  head: { cx: number; cy: number; rx: number; ry: number };
  neckPivot: [number, number];
  bodyPivot: [number, number];
  behindPivot?: [number, number];
  /** The line along the middle of the tail, from the root to the tip. With it the tail bends along its length. */
  tail?: [number, number][];
  /**
   * The picture is a whole scene that fills its canvas, such as a desk with somebody at it. This is the size of the part that
   * the character moves in. It ends at `bodyPivot`, and everything below stays put.
   */
  scene?: { width: number; height: number };
  /** Only for characters whose arms are parts of their own. */
  arms?: Record<Side, Joints>;
  /** For a character with a mouse next to its keyboard. */
  mouse?: MouseRig;
  /** Poses that an arm can rest in. */
  holds?: Hold[];
  /** For a character that can take a hit of its vape. */
  vape?: VapeRig;
  /** The height of the closed mouth, from which it opens. */
  mouthLine?: number;
  /** Where the middles of the closed and of the open mouth are, for a face drawn from the side. Without it, those of their pictures. */
  mouthMiddle?: [number, number];
  /** The middle of its open mouth. A smile lifts the corners on either side of it, so that it laughs. */
  laughs?: number;
  /** The middle, width and height of what is drawn in each picture of its mouth, measured by tools/sizes.py. With these an open mouth fades in from
   * the closed one, never gets so thin that its outline breaks up, and takes over from a smaller one at the size that one had. */
  mouthSizes?: Record<string, [number, number, number]>;
  /** Its mouth glides from one shape to the next and talks smoothly, instead of jumping between drawings. Needs the sizes of all its mouths. */
  speaks?: boolean;
  /** How deep its frown bends, from 0 to the usual 1. With this the frown also leans along a tilted face, and shows in the open mouth. */
  frown?: number;
  /** How much of the usual way the eyes travel, sideways and up and down, from 0 to 1. Heavy lids need less, or the pupils hide. */
  glance?: [number, number];
  /** With these the lid comes down over an iris that keeps its shape. Without them the whole eye is squashed as it shuts. */
  lids?: Record<Side, Lid>;
  /** How far down the neck bends when the head tilts. From this height on, the chest stays with the clothes. */
  shoulders?: number;
  /** The side of the picture with the screen the character looks at, instead of at the viewer. */
  screen?: "left" | "right";
  /** Edges of the picture that cut the body off. It stays put there. */
  cut?: { left?: boolean; right?: boolean };
  /** Moves by itself when nobody is followed: reads, types, looks around and swings its tail and charms. */
  alive?: { charms?: Charm[]; expressions?: Expression[]; /** False: its hands rest until real key presses move them. */ typing?: boolean; /** Acts its expressions out: the eyes go first, then the head, and the body last. */ acts?: boolean; /** How it idles, 1 being usual: how far the head tilts, how quickly it sways, and how long the eyes rest. */ pace?: Pace; /** Stands on its legs: shifts its weight from one to the other, and closes its eyes for a while. */ stands?: boolean };
  /** How round the character moves, each from 0 to 1.5, where 1 is the usual. `body`: the chest turns after the head, on the spot, and the hips after the chest.
   * `head`: looking up and down really tips it, also on a diagonal; `roundTurns` in src/studio/heads.ts puts that in the drawn turns. `jaw`: the chin goes along with the mouth.
   * `chest`: where the chest begins, below a bare neck, and how far it is from the middle to where a shoulder holds still. Left out, it begins at the chin and is as wide as the head says. */
  depth?: { body?: number; head?: number; jaw?: number; chest?: { from: number; half: number } };
  /** How strongly hair and tail swing. 1 is normal. */
  swing: { hair: number; behind: number; followThrough?: boolean; reactions?: boolean; /** Hair that swings far slows down and comes back, instead of stopping dead at its limit. */ soft?: boolean };
};

export type Tracking = { mirror: boolean; smoothing: number; gain: Partial<Record<ParamId, number>> };

export type Model = {
  format: 1;
  name: string;
  canvas: { width: number; height: number };
  /** Back to front. */
  parts: Part[];
  rig: Rig;
  /** Hats and other things that can be switched on and off. */
  props?: Prop[];
  /** Parts of its usual clothes that come in pieces, back to front. The whole part stays in `parts`, because outfits build on it. */
  cuts?: Record<string, Part[]>;
  /** Other clothes, and the ones it has on. Without `outfit` it wears what is in `parts`. Move and draw what `wearing` gives. */
  outfits?: Outfit[];
  outfit?: string;
  tracking: Tracking;
};

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (...v: unknown[]) => v.every((n) => typeof n === "number" && Number.isFinite(n));
const positive = (...v: unknown[]) => finite(...v) && v.every((n) => (n as number) > 0);
const numbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => finite(n));
const FILE = /^parts\/[\w-]+\.png$/;
const turnedOk = (t: unknown, length: number) => isObject(t) && Object.entries(t).every(([side, v]) =>
  (TURNS as readonly string[]).includes(side) && isObject(v) && numbers(v.offsets) && v.offsets.length === length
  && (v.file === undefined || (typeof v.file === "string" && FILE.test(v.file))));
const point = (v: unknown) => numbers(v) && v.length === 2;
const lockOk = (l: unknown) => isObject(l) && point(l.root) && point(l.tip) && (l.root[0] !== l.tip[0] || l.root[1] !== l.tip[1]) && Number.isInteger(l.spring) && l.spring >= 0 && (l.give === undefined || (finite(l.give) && l.give >= 0));
const MOUTHS = ["open", "a", "i", "u", "e", "o", "smile"];
const mouthSizesOk = (m: unknown) => isObject(m) && Object.entries(m).every(([state, size]) => (state === "closed" || MOUTHS.includes(state)) && numbers(size) && size.length === 3 && positive(size[1], size[2]));
const lidsOk = (l: unknown) => isObject(l) && ["img_left", "img_right"].every((side) => isObject(l[side]) && ["upper", "lower", "closed", "smile"].every((k) => numbers(l[side][k]) && l[side][k].length > 1));
const maybe = (v: unknown) => v === undefined || finite(v);
const movesOk = (m: unknown) => isObject(m) && (m.cloth !== undefined) !== (m.limb !== undefined)
  && (m.cloth === undefined || (isObject(m.cloth) && finite(m.cloth.from, m.cloth.to, m.cloth.far) && m.cloth.to > m.cloth.from && Number.isInteger(m.cloth.spring) && m.cloth.spring >= 0 && maybe(m.cloth.lift) && maybe(m.cloth.ripple)))
  && (m.limb === undefined || (isObject(m.limb) && [0, 1].includes(m.limb.side) && Array.isArray(m.limb.joints) && m.limb.joints.length > 0
    && m.limb.joints.every((j: unknown) => isObject(j) && point(j.at) && Number.isInteger(j.bend) && j.bend >= 0 && j.bend <= 3 && maybe(j.soft) && !(j.soft < 0))));
const typingOk = (t: unknown) => isObject(t) && point(t.wrist) && Array.isArray(t.fingers) && t.fingers.length > 0 && t.fingers.every(point) && positive(t.width);
const reachOk = (r: unknown, ids: Set<string>) => isObject(r) && ids.has(r.part) && point(r.hand) && point(r.still) && r.still[0] >= 0 && r.still[1] > r.still[0];
const mouseOk = (m: unknown, ids: Set<string>) => isObject(m) && ids.has(m.alone) && (m.takes === undefined || (finite(m.takes) && m.takes >= 0 && m.takes < 1)) && (m.covered === undefined || typeof m.covered === "boolean") && reachOk(m.typing, ids) && reachOk(m.holding, ids) && Array.isArray(m.buttons) && m.buttons.length === 2 && m.buttons.every(point)
  && positive(m.width) && isObject(m.room) && finite(m.room.left, m.room.right, m.room.up, m.room.down);
const vapeOk = (v: unknown, parts: Part[]) => isObject(v) && point(v.mouth) && isObject(v.pose) && Object.entries(v.pose).every(([id, n]) => id in PARAMS && finite(n)) && parts.some((p) => p.role === "hand" && p.side === v.side && p.state === v.hand);
const jointsOk = (j: unknown) => isObject(j) && ["shoulder", "elbow", "wrist"].every((k) => point(j[k]));
const apart = (a: number[], b: number[]) => a[0] !== b[0] || a[1] !== b[1];
const swungOk = (s: unknown, ids: Set<string>) => isObject(s) && ids.has(s.arm) && [s.elbow, s.wrist, s.from, s.starts ?? s.elbow].every(point) && apart(s.elbow, s.wrist) && apart(s.starts ?? s.elbow, s.from);
const backOk = (b: unknown) => isObject(b) && point(b.around) && finite(b.lean, b.head) && Math.abs(b.lean) <= 30 && Math.abs(b.head) <= 30;
/** W and V are taken by the moves. */
const holdOk = (h: unknown, ids: Set<string>) => isObject(h) && isMood(h.id) && typeof h.label === "string" && /^\S.{0,19}$/.test(h.label) && typeof h.key === "string" && /^[a-uxyz]$/.test(h.key) && (h.when === undefined || h.when === "head")
  && swungOk(h, ids) && (h.second === undefined || swungOk(h.second, ids)) && (h.away === undefined || (isObject(h.away) && ids.has(h.away.part) && point(h.away.by))) && (h.back === undefined || backOk(h.back)) && [h.shows, h.hides].every((l) => Array.isArray(l) && l.every((id) => ids.has(id)))
  && (h.pose === undefined || (isObject(h.pose) && Object.entries(h.pose).every(([id, n]) => id in PARAMS && finite(n))));
const holdsOk = (all: unknown, ids: Set<string>) => Array.isArray(all) && all.every((h) => holdOk(h, ids)) && new Set(all.map((h) => h.id)).size === all.length && new Set(all.map((h) => h.key)).size === all.length;
const tailOk = (t: unknown) => Array.isArray(t) && t.length > 1 && t.every(point) && t.slice(1).every(([x, y], i) => x !== t[i][0] || y !== t[i][1]);
const armsOk = (a: unknown) => isObject(a) && ["img_left", "img_right"].every((side) => jointsOk(a[side]));

const charmOk = (c: unknown, ids: Set<string>) => isObject(c) && point(c.from) && point(c.to) && (c.from[0] !== c.to[0] || c.from[1] !== c.to[1])
  && positive(c.width) && Array.isArray(c.parts) && c.parts.every((id) => ids.has(id));
const expressionOk = (e: unknown) => isObject(e) && isMood(e.id) && typeof e.label === "string" && /^\S.{0,19}$/.test(e.label) && isObject(e.add)
  && Object.entries(e.add).every(([id, v]) => id in PARAMS && finite(v)) && (e.lids === undefined || (point(e.lids) && e.lids.every((v: number) => v >= 0))) && (e.jaw === undefined || finite(e.jaw))
  && (e.feels === undefined || e.feels === "none" || (FEELINGS as readonly unknown[]).includes(e.feels)) && e.gentle === undefined;
/** The first ten have a number key. */
const expressionsOk = (all: unknown) => Array.isArray(all) && all.length > 0 && all.length <= 12 && all.every(expressionOk) && new Set(all.map((e) => e.id)).size === all.length;
const paceOk = (p: unknown) => isObject(p) && [p.tilt, p.tempo, p.dwell].every((v) => finite(v) && v >= 0.25 && v <= 3);
const aliveOk = (a: unknown, ids: Set<string>) => isObject(a) && (a.pace === undefined || paceOk(a.pace)) && [a.typing, a.stands, a.acts].every((v) => v === undefined || typeof v === "boolean") && (a.expressions === undefined || expressionsOk(a.expressions)) && (a.charms === undefined || (Array.isArray(a.charms) && a.charms.every((c) => charmOk(c, ids))));

function meshOk(m: unknown): boolean {
  if (!isObject(m) || !numbers(m.vertices) || !numbers(m.uvs) || !numbers(m.triangles)) return false;
  const count = m.vertices.length / 2;
  return count >= 3 && Number.isInteger(count) && m.uvs.length === m.vertices.length && m.triangles.length % 3 === 0
    && m.triangles.every((i) => Number.isInteger(i) && i >= 0 && i < count);
}

export function checkTracking(t: unknown): Tracking {
  if (!isObject(t) || typeof t.mirror !== "boolean" || !finite(t.smoothing) || t.smoothing < 0 || t.smoothing > 1 || !isObject(t.gain))
    throw new Error("The tracking settings are broken");
  for (const [id, gain] of Object.entries(t.gain))
    if (!(id in PARAMS) || !finite(gain)) throw new Error(`The tracking settings have a bad entry for "${id}"`);
  return { mirror: t.mirror, smoothing: t.smoothing, gain: t.gain };
}

function checkPart(p: Record<string, any>): void {
  if (typeof p.file !== "string" || !FILE.test(p.file)) throw new Error(`Part "${p.id}" has a bad file name`);
  if (!ROLES.includes(p.role)) throw new Error(`Part "${p.id}" has an unknown role`);
  if (!isObject(p.box) || !finite(p.box.x, p.box.y, p.depth) || !positive(p.box.w, p.box.h)) throw new Error(`Part "${p.id}" has no valid position`);
  if (!meshOk(p.mesh)) throw new Error(`Part "${p.id}" has a broken mesh`);
  if (p.lock !== undefined && !lockOk(p.lock)) throw new Error(`Part "${p.id}" has a broken lock of hair`);
  if (p.moves !== undefined && !movesOk(p.moves)) throw new Error(`Part "${p.id}" has a broken way to move`);
  if (p.typing !== undefined && !typingOk(p.typing)) throw new Error(`Part "${p.id}" has broken typing`);
  if (p.look !== undefined && !isMood(p.look)) throw new Error(`Part "${p.id}" belongs to no proper expression`);
  if (p.pops !== undefined && !(typeof p.pops === "boolean" && p.look !== undefined)) throw new Error(`Part "${p.id}" can not pop up`);
  if (p.vapour !== undefined && !(finite(p.vapour) && p.vapour >= 0 && p.vapour < 1)) throw new Error(`Part "${p.id}" has broken vapour`);
  if (p.turned !== undefined && !turnedOk(p.turned, p.mesh.vertices.length)) throw new Error(`Part "${p.id}" has a broken drawn turn`);
}

/** Check data read from a model.json. Throws with a plain reason when it cannot be used. */
export function checkModel(data: unknown): Model {
  if (!isObject(data) || !finite(data.format)) throw new Error("This is not a model file");
  if (data.format !== 1) throw new Error("This model was made with a newer version of this program");
  if (typeof data.name !== "string" || !isObject(data.canvas) || !positive(data.canvas.width, data.canvas.height) || !Array.isArray(data.parts))
    throw new Error("The model file is incomplete");
  const ids = new Set<string>();
  for (const p of data.parts) {
    if (!isObject(p) || typeof p.id !== "string") throw new Error("The model has a part without a name");
    if (ids.has(p.id)) throw new Error(`The model has two parts called "${p.id}"`);
    ids.add(p.id);
    checkPart(p);
  }
  for (const p of data.parts)
    if ((p.role === "shade") !== (p.shade !== undefined) || (p.shade !== undefined && !(isObject(p.shade) && point(p.shade.by) && Array.isArray(p.shade.of) && p.shade.of.length > 0 && p.shade.of.every((id: unknown) => ids.has(id as string)) && p.clipTo === undefined)))
      throw new Error(`Part "${p.id}" has a broken shadow`);
  for (const p of data.parts)
    if (p.clipTo !== undefined && !ids.has(p.clipTo)) throw new Error(`Part "${p.id}" is cut to "${p.clipTo}", which does not exist`);
  checkProps(data.props, data.parts);
  const r = data.rig, cut = isObject(data.cuts) ? Object.values(data.cuts).flat().map((p: any) => p?.id) : [];
  if (!isObject(r) || !isObject(r.head) || !finite(r.head.cx, r.head.cy) || !positive(r.head.rx, r.head.ry) || !point(r.neckPivot)
    || !point(r.bodyPivot) || (r.behindPivot !== undefined && !point(r.behindPivot)) || (r.mouthLine !== undefined && !finite(r.mouthLine)) || (r.laughs !== undefined && !finite(r.laughs)) || (r.mouthMiddle !== undefined && !point(r.mouthMiddle)) || (r.arms !== undefined && !armsOk(r.arms))
    || (r.tail !== undefined && !tailOk(r.tail)) || (r.scene !== undefined && !(isObject(r.scene) && positive(r.scene.width, r.scene.height)))
    || (r.depth !== undefined && !(isObject(r.depth) && Object.entries(r.depth).every(([k, v]) => (k === "chest" ? isObject(v) && finite(v.from) && finite(v.half) && (v.half as number) > 0 : ["body", "head", "jaw"].includes(k) && finite(v) && (v as number) >= 0 && (v as number) <= 1.5))))
    || (r.mouthSlope !== undefined && !finite(r.mouthSlope)) || [r.faceMotion, r.round].some((on) => on !== undefined && typeof on !== "boolean")
    || (isObject(r.swing) && r.swing.followThrough !== undefined && typeof r.swing.followThrough !== "boolean")
    || (isObject(r.swing) && r.swing.reactions !== undefined && typeof r.swing.reactions !== "boolean")
    || (isObject(r.swing) && r.swing.soft !== undefined && typeof r.swing.soft !== "boolean") || (r.lids !== undefined && !lidsOk(r.lids)) || (r.mouthSizes !== undefined && !mouthSizesOk(r.mouthSizes)) || (r.frown !== undefined && (!finite(r.frown) || r.frown < 0 || r.frown > 1)) || (r.speaks !== undefined && (typeof r.speaks !== "boolean" || (r.speaks && !MOUTHS.every((state) => (r.mouthSizes as Record<string, unknown> | undefined)?.[state])))) || (r.shoulders !== undefined && !finite(r.shoulders)) || (r.screen !== undefined && !["left", "right"].includes(r.screen)) || (r.cut !== undefined && !(isObject(r.cut) && [r.cut.left, r.cut.right].every((c) => c === undefined || typeof c === "boolean"))) || (r.alive !== undefined && !aliveOk(r.alive, new Set([...ids, ...cut]))) || (r.glance !== undefined && !(point(r.glance) && r.glance.every((v: number) => v >= 0 && v <= 1))) || !isObject(r.swing) || !finite(r.swing.hair, r.swing.behind))
    throw new Error("The model's rig is broken");
  if (r.mouse !== undefined && !mouseOk(r.mouse, ids)) throw new Error("The model's mouse is broken");
  if (r.holds !== undefined && !holdsOk(r.holds, ids)) throw new Error("The model has a broken held pose");
  if (r.vape !== undefined && !vapeOk(r.vape, data.parts)) throw new Error("The model's vape is broken");
  checkCuts(data.cuts, data.parts, (p) => checkPart(p as Record<string, any>));
  checkOutfits(data.outfits, data.outfit, data.parts, (p) => checkPart(p as Record<string, any>), (c, more) => charmOk(c, new Set([...ids, ...cut, ...more])), r as Rig, (bent) => (bent.mouse === undefined || mouseOk(bent.mouse, ids)) && (bent.holds === undefined || holdsOk(bent.holds, ids)));
  checkTracking(data.tracking);
  return data as Model;
}
