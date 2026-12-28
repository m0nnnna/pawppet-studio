import type { Rgba } from "../images.ts";
import { deform } from "../model/deform.ts";
import type { Model, Part, Role } from "../model/format.ts";
import { missingJoints } from "../model/joints.ts";
import { wearing } from "../model/outfits.ts";
import { neutral, type Pose } from "../model/params.ts";
import { animalEar, earOpening, inLayers, layered } from "./depth.ts";
import { bareNeck, comesRound, depth, headTurns, lift, type Painted, roundTrip } from "./heads.ts";
import { renderParts } from "./render.ts";

/** Something that is not good enough yet, in plain words, and the manual that says how to do it. */
export type Finding = { check: "sharp" | "eyes" | "hair" | "turns" | "ears" | "neck" | "joints"; says: string; manual: string };
type Pictures = Map<string, Rgba>;

/** Tuned on three characters, before and after each step: see docs/manuals/finish.md. */
const LIMITS = {
  /** The widest a line's edge may be, in thousandths of the head's width. */
  soft: 5.5,
  /** The least of a pupil that has to show, wherever it looks. */
  pupil: 0.1,
  /** How much of the coloured part of an eye has to fill its circle. */
  whole: 0.9,
  /** The fewest locks, in front and behind. */
  locks: 3,
  /** In a circle of the head: the most that anything stretches, how far the neck may move as a share of the head's width, and how far a turn may tip over, in degrees. */
  stretch: 0.1, neck: 0.03, tips: 2,
  /** For a face that is drawn looking aside, as it turns back toward you: the most its far cheek may stretch as it opens up, and the least the nose has to leave that cheek, in half widths of the head. */
  opens: 0.3, round: 0.08,
  /** How much narrower the far side of the head has to get than the near side. Less is a face that slides around on a head that stands still. */
  depth: 0.12,
  /** The most the chin may go up when the head looks up, in half widths of the head. More is a neck that gets too long. */
  lift: 0.1,
  /**
   * The most neck that may be bare below the chin, in half widths of the head, seen from the front and bent toward a screen. On a character
   * that faces you 0.26 looked far too long, 0 and 0.08 a bit too short, and 0.15 right. On one at a desk 0.12 was too long.
   */
  bare: { front: 0.18, screen: 0.08 },
  /** The largest gap that may open at the neck, in pixels of a head that is 160 wide. */
  gap: 25,
};
const manual = (name: string) => `docs/manuals/${name}.md`;
const listed = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
const STANDS = "usual clothes";

/** Everything it can wear, each with its name. */
const wardrobe = ({ outfit: _, ...bare }: Model): { label: string; model: Model }[] =>
  [{ label: STANDS, model: wearing(bare) }, ...(bare.outfits ?? []).map((o) => ({ label: o.label, model: wearing({ ...bare, outfit: o.id }) }))];

/**
 * How many pixels wide the edges inside a picture typically are, or null when it has too few. A drawing that was only enlarged has wide ones, however large it is.
 * Edges of the paint itself only count when nothing inside does, because skin around a mouth fades out on purpose.
 */
export function edgeWidth({ width, height, data }: Rgba): number | null {
  const inside: number[] = [], outer: number[] = [];
  const along = (length: number, lines: number, step: number, next: number) => {
    const v = new Float32Array(length), solid = new Uint8Array(length);
    for (let line = 0; line < lines; line++) {
      for (let k = 0, i = line * next * 4; k < length; k++, i += step * 4) { const a = data[i + 3]; solid[k] = a > 250 ? 1 : 0; v[k] = (((data[i] + data[i + 1] + data[i + 2]) / 3) * (a / 255) + a) / 2; }
      for (let k = 1; k < length; k++) {
        const top = v[k] - v[k - 1], size = Math.abs(top); if (size < 6) continue;
        const goesOn = (j: number) => j > 0 && j < length && (v[j] - v[j - 1]) * Math.sign(top) > 0.15 * size;
        let from = k, to = k, steepest = true;
        while (goesOn(from - 1)) from--;
        while (goesOn(to + 1)) to++;
        for (let j = from; j <= to; j++) if (Math.abs(v[j] - v[j - 1]) > size || (j < k && Math.abs(v[j] - v[j - 1]) === size)) steepest = false;
        const change = Math.abs(v[to] - v[from - 1]); if (!steepest) continue;
        let whole = true; for (let j = from - 1; j <= to; j++) if (!solid[j]) whole = false;
        if (change > (whole ? 30 : 60)) (whole ? inside : outer).push(change / size);
      }
    }
  };
  along(width, height, 1, width); along(height, width, width, 1);
  const all = inside.length >= 40 ? inside : outer.length >= 40 ? outer : null;
  return all && all.sort((a, b) => a - b)[all.length >> 1];
}

const HEAD: Partial<Record<Role, string>> = {
  back_hair: "hair", front_hair: "hair", ear: "ears", face: "face", eye_white: "eyes", iris: "eyes", lash: "eyes", eye_state: "closed eyes", brow: "brows", mouth: "mouth", mouth_state: "mouth", neck: "neck",
};
const REST: Partial<Record<Role, string>> = { behind_body: "tail", forearm: "arms", upper_arm: "arms", hand: "hands" };
/** What the owner calls this part. */
function called(part: Part, outfit?: string): string {
  const plain = part.id.replace(outfit ? `${outfit}_` : "usual_", "").replace(/_(l|r|img_left|img_right)$/, "").replace(/^upper$/, "upper arm").replace(/^lower$/, "forearm").replaceAll("_", " ");
  return part.prop || part.look ? part.id.replaceAll("_", " ") : (HEAD[part.role] ?? REST[part.role] ?? plain);
}

/** The body parts of which nothing to speak of is seen, such as a strip that only fills a gap. */
function unseen(model: Model): Set<string> {
  const body = model.parts.filter((p) => p.role === "body"), { width, height } = model.canvas, k = Math.min(1, 400 / height), seen = new Set<string>();
  // Only a rough look: what lies behind the places of the others is not seen.
  const owner = new Int16Array(Math.ceil(width * k) * Math.ceil(height * k)).fill(-1), W = Math.ceil(width * k);
  body.forEach(({ box }, n) => { for (let y = Math.max(0, Math.floor(box.y * k)); y < Math.min(height, box.y + box.h) * k; y++) for (let x = Math.max(0, Math.floor(box.x * k)); x < Math.min(width, box.x + box.w) * k; x++) owner[y * W + x] = n; });
  for (const n of owner) if (n >= 0) seen.add(body[n].id);
  return new Set(body.filter((p) => !seen.has(p.id)).map((p) => p.id));
}

/** Draw some parts in a pose, in a window of the canvas at another size. */
function view(model: Model, pictures: Pictures, pose: Partial<Pose>, keep: (p: Part) => boolean, [x, y, w, h]: number[], size: number): Rgba {
  const all = deform(model, { ...neutral(), ...pose }), kept = model.parts.flatMap((p, i) => (keep(p) ? [i] : []));
  const drawn = kept.map((i) => ({ ...all[i], vertices: all[i].vertices.map((v, j) => (v - (j % 2 ? y : x)) * size) }));
  return renderParts({ ...model, canvas: { width: Math.round(w * size), height: Math.round(h * size) }, parts: kept.map((i) => model.parts[i]) }, pictures, drawn);
}

const LOOKS: [string, number, number][] = [["to the left", -1, 0], ["to the right", 1, 0], ["up", 0, 1], ["down", 0, -1], ["up to the left", -1, 1], ["up to the right", 1, 1], ["down to the left", -1, -1], ["down to the right", 1, -1]];
/** One eye: is its coloured part a whole circle, and where does the pupil slip under a lid? */
function eye(model: Model, pictures: Pictures, side: string): { whole: number; hidden: string[] } | null {
  const plain = model.parts.filter((p) => p.side === side && !p.look && !p.prop), iris = plain.find((p) => p.role === "iris"), white = plain.find((p) => p.role === "eye_white"), t = iris && pictures.get(iris.id);
  if (!iris || !white || !t) return null;
  const { width, height, data } = t, solid = (x: number, y: number) => data[(y * width + x) * 4 + 3] > 128; let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (solid(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  if (x1 <= x0) return null;
  const pupil: Rgba = { width, height, data: new Uint8Array(data.length) }; let both = 0, either = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const far = ((2 * x + 1 - x0 - x1) / (x1 - x0)) ** 2 + ((2 * y + 1 - y0 - y1) / (y1 - y0)) ** 2, paint = solid(x, y);
    if (far <= 1 && paint) both++; if (far <= 1 || paint) either++;
    if (far <= 0.09) pupil.data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  // Only the pupil is white, so all the light left in the picture is what shows of it.
  const dark: Pictures = new Map(plain.flatMap((p) => { const own = pictures.get(p.id); return own ? [[p.id, p === iris ? pupil : { ...own, data: own.data.map((v, i) => (i % 4 === 3 ? v : 0)) }] as const] : []; }));
  const { x, y, w, h } = white.box, frame = [x - w / 2, y - h / 2, w * 2, h * 2], size = 80 / w, light = ({ data: d }: Rgba) => { let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i + 3]; return sum; };
  const free = light(view({ ...model, parts: model.parts.map((p) => (p === iris ? { ...p, clipTo: undefined } : p)) }, dark, {}, (p) => p.id === iris.id, frame, size));
  const shows = (ParamEyeBallX: number, ParamEyeBallY: number) => light(view(model, dark, { ParamEyeBallX, ParamEyeBallY }, (p) => plain.includes(p) && ["eye_white", "iris", "lash"].includes(p.role), frame, size)) / free;
  return { whole: both / either, hidden: LOOKS.filter(([, a, b]) => shows(a, b) < LIMITS.pupil).map(([name]) => name) };
}

/** The holes and slits that are narrower than a few pixels. */
function slits({ width: W, height: H, data }: Rgba): Uint8Array {
  const R = 4, solid = new Uint8Array(W * H).map((_, i) => (data[i * 4 + 3] > 100 ? 1 : 0));
  const spread = (from: Uint8Array, what: number) => {
    const to = from.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (from[y * W + x] === what)
      for (let dy = Math.max(-R, -y); dy <= Math.min(R, H - 1 - y); dy++) for (let dx = Math.max(-R, -x); dx <= Math.min(R, W - 1 - x); dx++) if (dx * dx + dy * dy <= R * R) to[(y + dy) * W + x + dx] = what;
    return to;
  };
  return spread(spread(solid, 1), 0).map((v, i) => (v && !solid[i] ? 1 : 0));
}
/** The size of the largest spot that is all in one piece. */
function largest(spots: Uint8Array, W: number): number {
  const left = spots.slice(); let most = 0;
  for (let start = 0; start < left.length; start++) {
    if (!left[start]) continue;
    const todo = [start]; left[start] = 0; let n = 0;
    while (todo.length) { const i = todo.pop()!; n++; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) { const x = (i % W) + dx, j = i + dy * W + dx; if (x >= 0 && x < W && j >= 0 && j < left.length && left[j]) { left[j] = 0; todo.push(j); } } }
    most = Math.max(most, n);
  }
  return most;
}
const TILTS: [string, Partial<Pose>][] = [["left", { ParamAngleZ: -30 }], ["right", { ParamAngleZ: 30 }], ["left", { ParamAngleZ: -30, ParamBodyAngleZ: -10 }], ["right", { ParamAngleZ: 30, ParamBodyAngleZ: 10 }]];
/** To which sides a gap opens between neck and clothes when the head tilts. */
export function gaps(model: Model, pictures: Pictures): { side: string; size: number }[] {
  const { head: { rx, ry }, neckPivot: [x, y] } = model.rig, size = 160 / (2 * rx), frame = [x - 2 * rx, y - ry * 0.1, 4 * rx, ry * 1.5];
  const at = (pose: Partial<Pose>) => view(model, pictures, pose, (p) => (p.role === "neck" || p.role === "body") && !p.prop, frame, size), W = Math.round(4 * rx * size);
  if (!model.parts.some((p) => p.role === "neck")) return [];
  const rest = largest(slits(at({})), W);
  return TILTS.map(([side, pose]) => ({ side, size: largest(slits(at(pose)), W) - rest }));
}

/** Everything about this character that is not good enough yet. `load` gives the pictures of a character in what it wears. */
export async function checkFinish(model: Model, load: (model: Model) => Promise<Pictures>): Promise<Finding[]> {
  const found: Finding[] = [], { rx } = model.rig.head, clothes = wardrobe(model), plain = clothes[0].model, own = new Set(model.parts.map((p) => p.id));
  const soft = new Map<string, { names: Set<string>; worst: number; head: boolean }>(), looked = new Set<string>(), torn: string[] = []; let pictures: Pictures = new Map();
  for (const { label, model: worn } of [...clothes].reverse()) {
    pictures = await load(worn);
    const hidden = unseen(worn), id = model.outfits?.find((o) => o.label === label)?.id;
    for (const part of worn.parts) {
      const picture = pictures.get(part.id);
      if (!picture || looked.has(part.file) || hidden.has(part.id) || part.vapour !== undefined) continue;
      looked.add(part.file);
      // Things around the character, such as a monitor, are often shaded softly on purpose. There only the size of the picture counts.
      const scale = picture.width / part.box.w, edges = part.role === "prop" ? null : edgeWidth(picture), wide = (Math.max(1.5, edges ?? 0) / scale / (2 * rx)) * 1000; if (wide <= LIMITS.soft) continue;
      const head = !part.prop && !!HEAD[part.role], where = head ? "head" : own.has(part.id) && part.role !== "body" ? "body" : label;
      const all = soft.get(where) ?? { names: new Set(), worst: 0, head }; all.names.add(called(part, id)); all.worst = Math.max(all.worst, wide / LIMITS.soft); soft.set(where, all);
    }
    const sides = [...new Set(gaps(worn, pictures).filter((g) => g.size > LIMITS.gap).map((g) => g.side))];
    if (sides.length) torn.unshift(`${label} (to the ${listed(sides)})`);
  }
  for (const [where, { names, worst, head }] of [...soft].reverse())
    found.push({ check: "sharp", says: `Drawn too small, up to ${worst.toFixed(1)} times too soft. ${where === "head" ? "Head" : where === "body" ? "Body" : where[0].toUpperCase() + where.slice(1)}: ${listed([...names])}.`, manual: manual(head ? "sharp-head" : "sharp-clothes") });

  // The loop ended with the usual clothes, and eyes and head are the same in all of them.
  for (const [side, name] of [["img_left", "left"], ["img_right", "right"]]) {
    const seen = eye(plain, pictures, side); if (!seen) continue;
    if (seen.whole < LIMITS.whole) found.push({ check: "eyes", says: `The coloured part of the eye on the ${name} is not a whole circle, so a cut edge shows when it looks away.`, manual: manual("eyes") });
    if (seen.hidden.length) found.push({ check: "eyes", says: `The pupil on the ${name} slips under the lid when it looks ${listed(seen.hidden)}.`, manual: manual("eyes") });
  }

  const stiff = ([["front_hair", "in front"], ["back_hair", "at the back"]] as const).filter(([role]) => { const all = plain.parts.filter((p) => p.role === role && !p.prop); return all.length > 0 && all.filter((p) => p.lock).length < LIMITS.locks; });
  if (stiff.length) found.push({ check: "hair", says: `The hair ${listed(stiff.map(([, where]) => where))} is one piece, so it does not swing in locks.`, manual: manual("hair-locks") });

  if ((bareNeck(plain) ?? 0) > LIMITS.bare[plain.rig.screen ? "screen" : "front"]) found.push({ check: "neck", says: `The neck is too long: the head sits too high on the body. "head ${model.name} --lower 10" sets it 10 pixels lower for free.`, manual: manual("head-turns") });

  /** A head with layers is worked out again as a whole: the older ways would take its layers apart. */
  const how = layered(plain) ? "--layers" : "--level --round";
  const turns = headTurns(plain);
  if (!turns) found.push({ check: "turns", says: "The head has no turns yet.", manual: manual("head-turns") });
  else {
    const painted: Painted = (p, x, y) => { const t = pictures.get(p.id); if (!t) return true; const at = (v: number, from: number, size: number, most: number) => Math.min(most - 1, Math.max(0, Math.round(((v - from) / size) * most))); return t.data[(at(y, p.box.y, p.box.h, t.height) * t.width + at(x, p.box.x, p.box.w, t.width)) * 4 + 3] > 40; };
    const { stretch, opens, where, folds, neck } = roundTrip(plain, painted), wrong: string[] = [], tips = Math.max(...Object.values(turns).flatMap((t) => [Math.abs(t.eyes), Math.abs(t.head)]));
    if (stretch > LIMITS.stretch || folds) wrong.push(`stretches the ${HEAD[plain.parts.find((p) => p.id === where)?.role ?? "face"] ?? "head"} by ${(stretch * 100).toFixed(0)}%${folds ? " and folds it over" : ""}`);
    if (opens > LIMITS.opens) wrong.push(`stretches the far cheek by ${(opens * 100).toFixed(0)}%`);
    if (neck > LIMITS.neck * 2 * rx) wrong.push("drags the neck along");
    if (tips > LIMITS.tips) wrong.push(`tips over by ${tips.toFixed(0)} degrees`);
    if ((depth(plain) ?? 1) < LIMITS.depth) found.push({ check: "turns", says: `The face slides around, but the head does not turn. "head ${model.name} ${how}" makes it turn for free.`, manual: manual("head-turns") });
    if ((comesRound(plain) ?? 1) < LIMITS.round) found.push({ check: "turns", says: `The face gets squashed when it turns toward you: the nose stays at the far cheek. "head ${model.name} ${how}" makes it come round for free.`, manual: manual("head-turns") });
    if ((lift(plain) ?? 0) > LIMITS.lift) found.push({ check: "turns", says: `The neck gets too long when the head looks up. "head ${model.name} ${how}" takes that out for free.`, manual: manual("head-turns") });
    if (wrong.length) found.push({ check: "turns", says: `Going round in a circle, the head ${listed(wrong)}. "head ${model.name} ${how}" takes that out for free.`, manual: manual("head-turns") });
  }
  const flat = plain.parts.filter((p) => animalEar(plain.parts, p) && !inLayers(plain.parts, p.id) && pictures.has(p.id) && earOpening(pictures.get(p.id)!, (pictures.get(p.id)!.width / p.box.w) * (rx / 318)));
  if (flat.length) found.push({ check: "ears", says: `The animal ears are one flat piece each, so they cannot open and close in a turn. "head ${model.name} --layers" does that for free.`, manual: manual("head-turns") });
  else if (turns && !layered(model)) found.push({ check: "turns", says: `The head slides like a mask, and does not go round. "head ${model.name} --layers" does that for free.`, manual: manual("head-turns") });
  if (torn.length) found.push({ check: "neck", says: `A gap opens at the neck when the head tilts: ${listed(torn)}.`, manual: manual("finish") });
  for (const { label, missing } of missingJoints(model)) found.push({ check: "joints", says: `Stiff arms. ${label[0].toUpperCase() + label.slice(1)}: no ${listed(missing)}.`, manual: manual("pieces") });
  return found;
}
