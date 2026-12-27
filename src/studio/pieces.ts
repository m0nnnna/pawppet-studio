import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type Box, bbox, composite, crop, emptyCanvas, emptyMask, flatten, loadRgba, type Mask, paste, resizeTo, type Rgba, saveRgba } from "../images.ts";
import { deform, still } from "../model/deform.ts";
import { type Charm, checkModel, type Model, type Moves, type Part } from "../model/format.ts";
import { jointsMissingIn } from "../model/joints.ts";
import { gridMesh } from "../model/mesh.ts";
import { wearing } from "../model/outfits.ts";
import { neutral } from "../model/params.ts";
import { renderParts } from "./render.ts";

type Spot = [number, number];
type Hand = "left" | "right";
/** `round` is half the width of the arm at the elbow. A thick sleeve folds over `soft` pixels there, a bare arm turns sharply without it. `held` is for a bare shoulder: how many pixels down the arm still goes along with the chest. The whole arm down to the wrist is cut out of the drawing at `area`, or is a `picture` of its own, placed `at`. */
type Arm = { shoulder: Spot; elbow: Spot; wrist: Spot; cuff?: Spot; round: number; soft?: number; held?: number; area?: Spot[]; picture?: string; at?: Spot };
/**
 * How a drawing is cut. All spots are pixels of the character's canvas, and left and right are as you see them. `pieces` go from back to front.
 * What lies in two areas goes to the piece in front, and `rest` takes what nobody took. `under` is painted where another piece lies over this one,
 * in this colour or in that of its own edge. The first `seam` pixels beside the other piece are painted too, where its outline ran into this one. `redrawn` are areas that may look different from the old drawing.
 */
export type Recipe = {
  replaces: string;
  joints?: Partial<Record<Hand, Arm>>;
  pieces: { id: string; area?: Spot[]; rest?: true; picture?: string; at?: Spot; under?: { area: Spot[]; color?: [number, number, number]; seam?: number }[]; arm?: Hand; as?: "upper" | "lower" | "cuff" | "hand"; cloth?: Moves["cloth"] }[];
  charms?: Charm[];
  redrawn?: Spot[][];
};

const CELL = 14, SEEN = 128, CRUMB = 150;
const sides: Hand[] = ["left", "right"];

function inside(area: Spot[], width: number, height: number): Mask {
  const m = emptyMask(width, height), ys = area.map((p) => p[1]);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.ceil(Math.max(...ys))); y++) {
    const cuts = area.flatMap(([x, at], i) => { const [x2, at2] = area[(i + 1) % area.length], mid = y + 0.5; return at <= mid !== at2 <= mid ? [x + ((mid - at) * (x2 - x)) / (at2 - at)] : []; }).sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) for (let x = Math.max(0, Math.round(cuts[i])); x < Math.min(width, Math.round(cuts[i + 1])); x++) m.data[y * width + x] = 255;
  }
  return m;
}

/** Paint this area under whatever lies over it, in a colour or by going on from the nearest edge. */
function paintUnder(img: Rgba, area: Mask, color?: [number, number, number], inward = 7): void {
  const { width, height, data } = img, own = (i: number) => data[i * 4 + 3] >= 250, from = new Int32Array(width * height).fill(-1);
  let edge: number[] = [];
  for (let i = 0; i < from.length; i++) if (own(i)) { from[i] = i; edge.push(i); }
  const todo = area.data.map((v, i) => (v && !own(i) ? 1 : 0));
  while (edge.length) {
    const next: number[] = [];
    for (const i of edge) for (const j of [i % width ? i - 1 : -1, (i + 1) % width ? i + 1 : -1, i - width, i + width])
      if (j >= 0 && j < width * height && todo[j]) { todo[j] = 0; from[j] = from[i]; next.push(j); }
    edge = next;
  }
  const was = data.slice();
  for (let i = 0; i < from.length; i++) {
    if (!area.data[i] || own(i)) continue;
    // A little way in from the edge, so that the drawn outline is not pulled along.
    const at = from[i] < 0 ? -1 : from[i], x = at % width, y = Math.floor(at / width), ix = i % width, iy = Math.floor(i / width), far = Math.hypot(x - ix, y - iy) || 1;
    const deep = at < 0 ? -1 : Math.round(y + ((y - iy) / far) * inward) * width + Math.round(x + ((x - ix) / far) * inward), src = deep >= 0 && was[deep * 4 + 3] >= 250 ? deep : at;
    if (!color && src < 0) continue;
    data.set(color ?? was.subarray(src * 4, src * 4 + 3), i * 4); data[i * 4 + 3] = 255;
  }
}

/** The upper arm or the forearm. Both keep the round elbow whole, and the forearm fades into the upper arm there. */
function half(whole: Rgba, { shoulder, elbow, wrist, round }: Arm, lower: boolean): Rgba {
  const unit = (a: Spot, b: Spot): Spot => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const a = unit(shoulder, elbow), b = unit(elbow, wrist), out = { ...whole, data: whole.data.slice() };
  for (let y = 0, i = 3; y < whole.height; y++) for (let x = 0; x < whole.width; x++, i += 4) {
    const past = (x - elbow[0]) * (a[0] + b[0]) + (y - elbow[1]) * (a[1] + b[1]), far = Math.hypot(x - elbow[0], y - elbow[1]);
    if (lower ? past >= 0 : past <= 0) continue;
    out.data[i] *= lower ? Math.min(1, Math.max(0, (round - far) / (round * 0.3))) : far <= round ? 1 : 0;
  }
  return out;
}

const limb = (side: Hand, arm: Arm, as: string): Moves => ({ limb: { side: side === "left" ? 0 : 1, joints: [
  { at: arm.shoulder, bend: 0, ...(arm.held && { soft: arm.held }) }, ...(as === "upper" && !arm.soft ? [] : [{ at: arm.elbow, bend: 1, ...(arm.soft && { soft: arm.soft }) }]), ...(as === "cuff" ? [{ at: arm.cuff ?? arm.wrist, bend: 2 }] : []), ...(as === "hand" ? [{ at: arm.wrist, bend: 3 }] : []),
] } });

/** Groups of marked pixels that touch, with their size, a spot in them, and how many of them are marked in `also` too. */
function groups(marked: Uint8Array, width: number, also?: Uint8Array): { size: number; at: Spot; edge: boolean; both: number }[] {
  const left = marked.slice(), out: { size: number; at: Spot; edge: boolean; both: number }[] = [], height = left.length / width;
  for (let s = 0; s < left.length; s++) {
    if (!left[s]) continue;
    const stack = [s]; let size = 0, sx = 0, sy = 0, both = 0, edge = false; left[s] = 0;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = Math.floor(i / width); size++; sx += x; sy += y; if (also?.[i]) both++; if (!x || !y || x === width - 1 || y === height - 1) edge = true;
      for (const j of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) if (j >= 0 && j < left.length && left[j]) { left[j] = 0; stack.push(j); }
    }
    out.push({ size, at: [Math.round(sx / size), Math.round(sy / size)], edge, both });
  }
  return out;
}

/** Little bits that lie apart from the piece that got them go to the piece they touch most. */
function tidyCrumbs(owner: Int16Array, width: number, pieces: number): void {
  const seen = new Uint8Array(owner.length);
  for (let s = 0; s < owner.length; s++) {
    if (owner[s] < 0 || seen[s]) continue;
    const mine = owner[s], bit = [s], touches = new Array<number>(pieces).fill(0); seen[s] = 1;
    for (let n = 0; n < bit.length; n++) for (const j of [bit[n] - 1, bit[n] + 1, bit[n] - width, bit[n] + width]) {
      if (j < 0 || j >= owner.length || owner[j] < 0) continue;
      if (owner[j] !== mine) touches[owner[j]]++; else if (!seen[j]) { seen[j] = 1; bit.push(j); }
    }
    const most = Math.max(...touches);
    if (bit.length < CRUMB && most) for (const i of bit) owner[i] = touches.indexOf(most);
  }
}

/** Where small holes opened between the pieces at rest and the moved ones. An arm that comes close to the body closes off a bit of the background, and that is not one of them. */
export function opens(rest: Rgba, moved: Rgba): Spot[] {
  const clear = ({ data }: Rgba) => Uint8Array.from({ length: data.length / 4 }, (_, i) => (data[i * 4 + 3] < SEEN ? 1 : 0)), before = clear(rest), holes = (img: Uint8Array) => groups(img, rest.width, before).filter((g) => !g.edge && g.size > 8 && g.size < 200), had = holes(before);
  return holes(clear(moved)).filter((g) => g.both < g.size / 2 && !had.some((h) => Math.hypot(h.at[0] - g.at[0], h.at[1] - g.at[1]) < 40)).map((g) => g.at);
}

/** What is wrong with these pieces: joints that are not there or open up, and bits that are missing or show while they should not. */
export function piecesWrong(model: Model, pieces: Part[], pictures: Map<string, Rgba>, drawing: Rgba, joints: Recipe["joints"] = {}, redrawn: Spot[][] = [], looks: Rgba[] = []): string[] {
  // Arms that were drawn apart have joints of their own, so then only clothes are cut.
  const { width, height } = model.canvas, wrong = (model.rig.arms ? [] : jointsMissingIn(pieces)).map((j) => `There is no ${j}`);
  if (wrong.length) return wrong;
  const show = (parts: Part[], loose = { cloth: [0, 0, 0, 0], limbs: [[0, 0, 0, 0], [0, 0, 0, 0]] as [number[], number[]] }) => {
    const m = { ...model, parts }, drawn = deform(m, neutral(), { ...still, loose }); return { drawn, img: renderParts(m, pictures, drawn) };
  };
  const rest = show(pieces).img; looks.push(drawing, rest);
  const free = redrawn.map((a) => inside(a, width, height)), odd = new Uint8Array(width * height);
  // A thin line may differ, because the edges of pieces are soft. So only what is also different all around counts.
  for (let i = 0; i < odd.length; i++) {
    const a = drawing.data.subarray(i * 4, i * 4 + 4), b = rest.data.subarray(i * 4, i * 4 + 4); if (free.some((m) => m.data[i])) continue;
    odd[i] = Math.abs(a[3] - b[3]) > 150 || (a[3] > 200 && b[3] > 200 && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 150) ? 1 : 0;
  }
  const thick = odd.map((v, i) => (v && odd[i - 1] && odd[i + 1] && odd[i - width] && odd[i + width] ? 1 : 0));
  for (const g of groups(thick, width).filter((g) => g.size > 12).slice(0, 5)) {
    const i = (g.at[1] * width + g.at[0]) * 4; wrong.push(`${rest.data[i + 3] < SEEN ? "A bit is missing" : "It looks different from the drawing"} near ${g.at.join(",")}`);
  }
  const opened = new Set<string>();
  for (const way of [1, -1]) for (const other of [1, -1]) {
    const bends = [6 * way, 11 * other, 6 * way, 17 * way], loose = { cloth: [way, way, way, way], limbs: [bends, bends.map((b) => -b)] as [number[], number[]] };
    if (other === 1) for (const at of opens(rest, (looks[looks.length] = show(pieces, loose).img))) opened.add(`A hole opens near ${at.join(",")} when it moves`);
    for (const [s, side] of sides.entries()) {
      const arm = joints[side]; if (!arm) continue;
      const own = pieces.filter((p) => p.moves?.limb?.side === s), now = show(own, loose), calm = show(own).img;
      for (const [name, at, bend] of [["elbow", arm.elbow, 1], ["wrist", arm.wrist, 3]] as const) {
        // The middle of the joint, as far as the arm reaches to all sides while it is straight.
        const seen = (img: Rgba, x: number, y: number) => (img.data[(Math.round(y) * width + Math.round(x)) * 4 + 3] ?? 0) >= SEEN;
        let reach = 0; while (reach < 80 && Array.from({ length: 24 }, (_, q) => (q * Math.PI) / 12).every((t) => seen(calm, at[0] + Math.cos(t) * (reach + 1), at[1] + Math.sin(t) * (reach + 1)))) reach++;
        if (reach < 5) { opened.add(`The ${side} ${name} at ${at.join(",")} is not in the middle of the arm`); continue; }
        const i = own.findLastIndex((p) => p.moves!.limb!.joints.at(-1)!.bend === bend), v = own[i].mesh.vertices, to = now.drawn[i].vertices; let near = 0;
        for (let j = 0; j < v.length; j += 2) if (Math.hypot(v[j] - at[0], v[j + 1] - at[1]) < Math.hypot(v[near] - at[0], v[near + 1] - at[1])) near = j;
        const x = at[0] + to[near] - v[near], y = at[1] + to[near + 1] - v[near + 1], r = reach * 0.7;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r && !seen(now.img, x + dx, y + dy)) { opened.add(`The ${side} ${name} opens when it bends`); dy = r + 1; break; }
      }
    }
  }
  return [...wrong, ...opened];
}

/** Cut the usual clothes (null) or an outfit in pieces. `from` is the folder of the recipe. Saves nothing when a joint or a bit is missing. */
export async function cutPieces(dir: string, from: string, recipe: Recipe, outfit: string | null, preview?: string): Promise<{ pieces: number }> {
  const file = join(dir, "model.json"), model = checkModel(JSON.parse(await readFile(file, "utf8"))), worn = model.outfits?.find((o) => o.id === outfit), { width, height } = model.canvas;
  if (outfit !== null && !worn) throw new Error(`This character has no outfit "${outfit}"`);
  if (!recipe || !Array.isArray(recipe.pieces) || !recipe.pieces.length) throw new Error("The recipe has no pieces");
  const base = model.parts.find((p) => p.id === recipe.replaces); if (!base) throw new Error(`This character has no part "${recipe.replaces}"`);
  const looks = { ...base, ...(worn && Object.hasOwn(worn.parts, base.id) ? worn.parts[base.id] : {}) }, whole = async (path: string, box?: Box, at?: Spot): Promise<Rgba> => {
    const img = await loadRgba(path); return box ? paste(await resizeTo(img, box.w, box.h), width, height, box.x, box.y) : paste(img, width, height, at?.[0] ?? 0, at?.[1] ?? 0);
  };
  const drawing = await whole(join(dir, looks.file), looks.box), owner = new Int16Array(width * height).fill(-1), name = outfit ?? "usual", ready = new Map<string, Rgba>(), arms = new Map<Hand, Rgba>();
  // First who gets which pixel, front to back. An arm counts once, for both its halves.
  const inOrder = [...recipe.pieces].reverse().sort((a, b) => Number(!!a.rest) - Number(!!b.rest)), keys: string[] = [];
  const isHalf = (p: Recipe["pieces"][number]) => p.arm && (p.as === "upper" || p.as === "lower");
  for (const p of inOrder) {
    const key = isHalf(p) ? p.arm! : `piece ${p.id}`, area = isHalf(p) ? recipe.joints?.[p.arm!]?.area : p.area;
    if (p.picture || keys.includes(key) || (!area && !p.rest)) continue;
    const m = area && inside(area, width, height), k = keys.push(key) - 1;
    for (let i = 0; i < owner.length; i++) if (owner[i] < 0 && (!m || m.data[i]) && drawing.data[i * 4 + 3]) owner[i] = k;
  }
  tidyCrumbs(owner, width, keys.length);
  const take = (key: string): Rgba => {
    const k = keys.indexOf(key), out = emptyCanvas(width, height);
    for (let i = 0; i < owner.length; i++) if (k >= 0 && owner[i] === k) out.data.set(drawing.data.subarray(i * 4, i * 4 + 4), i * 4);
    return out;
  };
  for (const p of inOrder) {
    let img: Rgba;
    const arm = p.arm && recipe.joints?.[p.arm]; if (p.arm && !arm) throw new Error(`The recipe does not say where the joints of the ${p.arm} arm are`);
    if (p.picture) img = await whole(resolve(from, p.picture), undefined, p.at);
    else if (arm && (p.as === "upper" || p.as === "lower")) {
      if (!arms.has(p.arm!)) arms.set(p.arm!, arm.picture ? await whole(resolve(from, arm.picture), undefined, arm.at) : take(p.arm!));
      img = half(arms.get(p.arm!)!, arm, p.as === "lower");
    } else if (p.area || p.rest) img = take(`piece ${p.id}`);
    else throw new Error(`The piece "${p.id}" has no area and no picture`);
    const k = keys.indexOf(`piece ${p.id}`);
    for (const { area, color, seam = 0 } of p.under ?? []) {
      const at = inside(area, width, height);
      if (seam && k >= 0) for (let i = 0; i < owner.length; i++) if (at.data[i] && owner[i] === k) {
        near: for (let dy = -seam; dy <= seam; dy++) for (let dx = -seam; dx <= seam; dx++) { const o = owner[i + dy * width + dx]; if (o !== undefined && o >= 0 && o !== k) { img.data[i * 4 + 3] = 0; break near; } }
      }
      // Beside a cleaned seam there is no outline left to stay away from.
      paintUnder(img, at, color, seam ? 1 : 7);
    }
    ready.set(p.id, img);
  }
  const pictures = new Map<string, Rgba>(), pieces = recipe.pieces.map((p): Part => {
    const img = ready.get(p.id)!, mask = { width, height, data: Uint8Array.from({ length: width * height }, (_, i) => (img.data[i * 4 + 3] ? 255 : 0)) }, box = bbox(mask), id = `${name}_${p.id}`;
    if (!box) throw new Error(`The piece "${p.id}" is empty`);
    const moves: Moves | undefined = p.arm ? limb(p.arm, recipe.joints![p.arm]!, p.as!) : p.cloth && { cloth: p.cloth };
    pictures.set(id, crop(img, box));
    return { id, file: `parts/${id}.png`, role: "body", box, depth: base.depth, mesh: gridMesh(box, CELL), ...(moves && { moves }) };
  });
  const cuts = { [base.id]: pieces }, charms = recipe.charms, alive = model.rig.alive;
  const next = checkModel(outfit === null
    ? { ...model, cuts: { ...model.cuts, ...cuts }, ...(charms && alive && { rig: { ...model.rig, alive: { ...alive, charms } } }) }
    : { ...model, outfits: model.outfits!.map((o) => (o.id === outfit ? { ...o, cuts: { ...o.cuts, ...cuts }, ...(charms && { charms }) } : o)) });
  const shots: Rgba[] = [], wrong = piecesWrong(wearing({ ...next, outfit: outfit ?? undefined }), pieces, pictures, drawing, recipe.joints, recipe.redrawn, shots);
  if (preview && shots.length) await saveRgba(flatten(composite(shots.map((img, i) => paste(img, width * shots.length, height, width * i, 0))), [0, 200, 80]), preview);
  if (wrong.length) throw new Error(`Nothing was saved, because these pieces are not right yet:\n${wrong.map((w) => `- ${w}`).join("\n")}`);
  await mkdir(join(dir, "parts"), { recursive: true });
  for (const p of pieces) await saveRgba(pictures.get(p.id)!, join(dir, p.file));
  await writeFile(file, JSON.stringify(next));
  return { pieces: pieces.length };
}
