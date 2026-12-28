import type { Rgba } from "../images.ts";
import { emptyCanvas } from "../images.ts";
import { deform } from "../model/deform.ts";
import type { Box, Model, Part } from "../model/format.ts";
import { gridMesh } from "../model/mesh.ts";
import type { Outfit } from "../model/outfits.ts";
import { neutral } from "../model/params.ts";
import { type Painted, roundTrip, roundTurns } from "./heads.ts";
import { renderParts } from "./render.ts";

/**
 * The turn that every new head gets, measured on a character that was judged by eye, drawn turns next to it. See docs/manuals/head-turns.md.
 *
 * Every part has a depth: how far it sits in front of the middle of the head, as a share of half the head's width. Turning goes sideways by that depth, and
 * `inward` is how much of its distance from the middle a part loses, because what comes round the side is seen at an angle.
 */
const FULL = Math.sin(Math.PI / 6);
/** Places in the hair, from the middle between the eyes: sideways, down, depth, inward. In between it is a mix of the nearest. */
type Place = [number, number, number, number];
const FRONT: Place[] = [[0, -0.2, 0.68, 0], [0.4, -0.31, 0.56, 0.027], [0.5, 0.08, 0.5, 0.117], [0.78, -0.88, 0.4, 0.087], [1.22, -0.15, 0.06, 0.04], [0.97, 0.46, 0.255, 0.118], [0.02, -1.19, 0.43, 0]];
const BACK: Place[] = [[0, 0.04, -0.11, 0], [0.82, 0.33, -0.01, 0.042], [1.23, -0.18, -0.145, -0.015]];
/** A copy of the back hair that goes the other way, so that a turn shows more of the back of the head. */
const REAR = -0.83;
/** It is seen from farther away, or it would stick out on the near side like a second head. */
const SMALLER = [0.74, 0.78];
/** An ear is rooted farther forward than its tip. */
const EAR = { root: 0.58, tip: 0.32, wide: 1.13, inward: 0.134 };
/** How far the layers of an ear lean, in degrees, when it comes nearer and when it turns away. The flap of fur swings over the opening. */
const LEANS = { "": [0, 0], _more: [0, 13], _inner: [0, 0], _tuft: [0, 0], _flap: [-8, 13] } as const;
type Layer = keyof typeof LEANS;
const LAYERS = Object.keys(LEANS) as Layer[];
/** The widest and highest that the inside of an open mouth may be drawn, as a share of half the head's width. */
const MOUTH = [0.33, 0.22];
/** The most that skin may stretch on the way round. The finish check says so from 10%. */
const MOST = 0.099;
/** From this share of the way between eyes and chin, hair hangs behind the jaw on the side that turns away. */
const JAW = 0.53;

const HEAD = ["back_hair", "front_hair", "ear", "face", "eye_white", "iris", "shine", "shade", "lash", "brow", "eye_state", "mouth", "mouth_state", "neck"];
const EYES = ["eye_white", "iris", "shine", "lash", "brow", "eye_state"];
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)), smooth = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const cents = (v: number) => Math.round(v * 1000) / 1000 || 0;
const onHead = (p: Part) => HEAD.includes(p.role) && !p.prop;
type Pictures = Map<string, Rgba>;
type Middle = { cx: number; cy: number; rx: number; ry: number; /** Between the eyes. */ ex: number; ey: number; tilt: number };

/** Where the head and its eyes are, and how far it is drawn tilted. Null without two eyes. */
function middleOf({ parts, rig: { head } }: Model): Middle | null {
  const eyes = (["img_left", "img_right"] as const).map((side) => parts.find((p) => p.role === "eye_white" && p.side === side && !p.prop && !p.look)?.box);
  if (!eyes[0] || !eyes[1]) return null;
  const [[lx, ly], [rx, ry]] = eyes.map((b) => [b!.x + b!.w / 2, b!.y + b!.h / 2]), slope = (ry - ly) / (rx - lx || 1);
  // Two eyes are never drawn quite the same, so a little is no tilt.
  return { ...head, ex: (lx + rx) / 2, ey: (ly + ry) / 2, tilt: Math.abs(slope) > 0.1 ? Math.atan(slope) : 0 };
}

/** The middle of a lock, or of its picture. */
const spot = ({ lock, box }: Part): [number, number] => (lock ? [(lock.root[0] + lock.tip[0]) / 2, (lock.root[1] + lock.tip[1]) / 2] : [box.x + box.w / 2, box.y + box.h / 2]);
/** Hair with a lock that never bends lies under all the others, and goes along as one sheet. */
const isSheet = (p: Part) => !p.lock || p.lock.give === 0;
function mix(places: Place[], u: number, v: number): [number, number] {
  let depth = 0, inward = 0, all = 0;
  for (const [a, b, d, i] of places) { const w = 1 / ((Math.abs(u) - a) ** 2 + (v - b) ** 2 + 1e-4) ** 2; depth += w * d; inward += w * i; all += w; }
  return [depth / all, (inward / all) * clamp(u / 0.15, -1, 1)];
}

/** Where a point of an ear's layer goes in a full turn. */
function earMove(part: Part, m: Middle, layer: Layer, hinge: [number, number] | null) {
  const left = part.side === "img_left", { box } = part, [near, away] = LEANS[layer];
  return (x: number, y: number, side: "left" | "right"): [number, number] => {
    const comes = (side === "right") === left, from = (left ? x - box.x : box.x + box.w - x) / m.rx, depth = EAR.tip + (EAR.root - EAR.tip) * clamp(from / EAR.wide);
    let dx = 0, dy = 0;
    const lean = hinge ? (comes ? near : away) : 0;
    if (lean) { const a = ((left ? 1 : -1) * lean * Math.PI) / 180, u = x - hinge![0], v = y - hinge![1]; dx = u * Math.cos(a) - v * Math.sin(a) - u; dy = u * Math.sin(a) + v * Math.cos(a) - v; }
    return [dx + (side === "right" ? 1 : -1) * depth * FULL * m.rx - EAR.inward * (x - m.cx), dy];
  };
}

type Nose = { middle: number; ends: number; mouth: number };
/** Where the nose ends and the mouth begins, down the canvas, when both are painted on one part. */
function noseOf({ box }: Part, { width: w, height: h, data }: Rgba): Nose | null {
  const rows = [...Array(h).keys()].filter((y) => { for (let x = 0; x < w; x++) if (data[4 * (y * w + x) + 3] > 40) return true; return false; }); let k = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i] - rows[i - 1] > (k ? rows[k] - rows[k - 1] : 1)) k = i;
  const at = (row: number) => box.y + (row / h) * box.h; return k && rows[k] - rows[k - 1] > 0.08 * h ? { middle: at((rows[0] + rows[k - 1]) / 2), ends: at(rows[k - 1] + 1), mouth: at(rows[k]) } : null;
}

/** Where a point of any other part goes in a full turn. `like` is the part whose place in the hair counts. */
function moveOf(part: Part, m: Middle, like: Part, animal: boolean, nose?: Nose | null): (x: number, y: number, side: "left" | "right") => [number, number] {
  if (part.role === "neck") return () => [0, 0];
  if (part.role === "ear" && animal) return earMove(part, m, "", null);
  const go = (depth: number, inward: number, down = 0) => (side: "left" | "right"): [number, number] => { const s = side === "right" ? 1 : -1; return [(s * depth * FULL - inward) * m.rx, s * down * m.rx]; };
  if (part.role === "ear") { const u = (part.box.x + part.box.w / 2 - m.ex) / m.rx, at = go(0.06, 0.04 * Math.sign(u)); return (_x, _y, side) => at(side); }
  if (part.role === "back_hair" || (part.role === "front_hair" && !isSheet(like))) {
    const [x, y] = spot(like), at = go(...mix(part.role === "back_hair" ? BACK : FRONT, (x - m.ex) / m.rx, (y - m.cy) / m.ry));
    return (_x, _y, side) => at(side);
  }
  return (x, y, side) => {
    const u = (x - m.cx) / m.rx, v = (y - m.cy) / m.ry, e = (x - m.ex) / m.rx, tall = Math.min(1, m.ry / m.rx / 1.3) ** 2;
    if (part.role === "front_hair") return go(0.51 - 0.05 * e * e, 0.08 * e)(side);
    // On a rounder head than the one these were measured on, the same depths lie closer together, and the chin would be pulled.
    if (part.role === "face" || part.role === "shade") { const curve = (a: number, to: number) => (a < to ? a * a : 2 * to * a - to * to); return go(0.16 + 0.17 * tall * (v + curve(Math.abs(v), 0.7)) - 0.16 * curve(Math.abs(u), 0.6), 0.042 * u, -0.094 * u)(side); }
    if (part.role === "mouth_state") return go(0.54, 0.1 * e)(side);
    if (part.role === "mouth") {
      const depth = (at: number) => clamp(0.54 + 1.03 * tall * (0.243 - (at - m.ey) / m.ry), 0.54, 0.8);
      // A nose is stiff, and slides over the skin between it and the mouth.
      return go(nose ? depth(nose.middle) + (depth(nose.mouth) - depth(nose.middle)) * clamp((y - nose.ends) / (nose.mouth - nose.ends)) : depth(y), 0.091 * e)(side);
    }
    return go(0.6 - 0.175 * Math.abs(e), 0.087 * e)(side);
  };
}
function sideways(part: Part, move: ReturnType<typeof moveOf>): Record<"left" | "right", { offsets: number[] }> {
  const at = (side: "left" | "right") => { const v = part.mesh.vertices, offsets: number[] = []; for (let i = 0; i < v.length; i += 2) offsets.push(...move(v[i], v[i + 1], side).map(cents)); return { offsets }; };
  return { left: at("left"), right: at("right") };
}

/** How far every pixel is from the nearest one that counts, in pixels. */
function distance(counts: (i: number) => boolean, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h), D = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = counts(i) ? 0 : 1e6;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) d[i] = Math.min(d[i], d[i - 1] + 1); if (y) { d[i] = Math.min(d[i], d[i - w] + 1); if (x) d[i] = Math.min(d[i], d[i - w - 1] + D); if (x < w - 1) d[i] = Math.min(d[i], d[i - w + 1] + D); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + 1); if (y < h - 1) { d[i] = Math.min(d[i], d[i + w] + 1); if (x < w - 1) d[i] = Math.min(d[i], d[i + w + 1] + D); if (x) d[i] = Math.min(d[i], d[i + w - 1] + D); } }
  return d;
}
/** The connected areas of what counts, the largest first. */
function areas(counts: (i: number) => boolean, w: number, h: number): number[][] {
  const seen = new Uint8Array(w * h), all: number[][] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !counts(start)) continue;
    const area = [start]; seen[start] = 1;
    for (let k = 0; k < area.length; k++) { const i = area[k], x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < seen.length && !seen[j] && counts(j)) { seen[j] = 1; area.push(j); } }
    all.push(area);
  }
  return all.sort((a, b) => b.length - a.length);
}
type Colour = [number, number, number];
const light = (d: Uint8Array, k: number) => d[k] * 0.3 + d[k + 1] * 0.6 + d[k + 2] * 0.1;
/** The middle colour of these pixels. */
function median(data: Uint8Array, pixels: number[]): Colour {
  return [0, 1, 2].map((c) => { const all = pixels.map((i) => data[i * 4 + c]).sort((a, b) => a - b); return all[all.length >> 1] ?? 0; }) as Colour;
}

/** The inside of an ear: what has another colour than its fur and does not reach its outline. `q` is the size of the drawing, where 1 has 318 pixels for half a head. */
export function findOpening(picture: Rgba, q: number): { open: Uint8Array; rim: Colour } | null {
  const { width: w, height: h, data } = picture, solid = (i: number) => data[i * 4 + 3] > 128, clear = distance((i) => !solid(i) || i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1), w, h);
  // The fur is what lies around the opening. On an ear with a thin rim that is a thin band, so the one that leaves most of the edge closed counts.
  const edge: number[] = []; for (let i = 0; i < w * h; i++) if (solid(i) && clear[i] > 5 * q && clear[i] < 11 * q) edge.push(i);
  let best: { open: Uint8Array; rim: Colour } | null = null, most = 0;
  for (const [from, to] of [[8, 24], [5, 13]]) {
    const band: number[] = []; for (let i = 0; i < w * h; i++) if (solid(i) && clear[i] > from * q && clear[i] < to * q) band.push(i);
    // An ornament on it can outweigh the fur, which is then the darker half.
    band.sort((a, b) => light(data, a * 4) - light(data, b * 4));
    for (const some of [band, band.slice(0, band.length >> 1)]) {
      const found = some.length ? openingIn(picture, q, median(data, some), clear) : null; if (!found) continue;
      const closed = edge.filter((i) => !found.open[i]).length / (edge.length || 1); if (closed > most + 0.15) { most = closed; best = found; }
    }
  }
  return best;
}
function openingIn({ width: w, height: h, data }: Rgba, q: number, rim: Colour, clear: Float32Array): { open: Uint8Array; rim: Colour } | null {
  const solid = (i: number) => data[i * 4 + 3] > 128, own = rim[0] ** 2 + rim[1] ** 2 + rim[2] ** 2 || 1; let size = 0;
  for (let i = 0; i < w * h; i++) if (solid(i)) size++;
  // Light and shade on the same fur are the same colour, only brighter or darker.
  const unlike = (i: number) => { const p = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]], k = clamp((p[0] * rim[0] + p[1] * rim[1] + p[2] * rim[2]) / own, 1, 2.2); return Math.hypot(p[0] - k * rim[0], p[1] - k * rim[1], p[2] - k * rim[2]) > 75 - 32 * (k - 1); }, other = (i: number) => clear[i] > 5 * q && unlike(i);
  // Lines of ink inside it belong to it.
  const near = distance(other, w, h), closed = distance((i) => near[i] > 5 * q, w, h), full = distance((i) => closed[i] <= 5 * q || !solid(i), w, h);
  // A ring in the rim only touches it by a thin line, and stays with the rim.
  const [core] = areas((i) => full[i] > 7 * q, w, h); if (!core || core.length < 0.03 * size) return null;
  const inCore = new Uint8Array(w * h); for (const i of core) inCore[i] = 1;
  const reach = distance((i) => !!inCore[i], w, h), [best] = areas((i) => full[i] > 0 && reach[i] < 9 * q, w, h);
  if (best.length < 0.06 * size) return null;
  const open = new Uint8Array(w * h); for (const i of best) open[i] = 1;
  // Where hair cuts the ear off, its inside goes on right up to the edge.
  const upTo = distance((i) => !!open[i], w, h); for (let i = 0; i < open.length; i++) if (upTo[i] < 8 * q && solid(i) && unlike(i) && light(data, i * 4) > light(new Uint8Array(rim), 0) + 40) open[i] = 1;
  for (const hole of areas((i) => !open[i], w, h).slice(1)) if (hole.length < (20 * q) ** 2) for (const i of hole) open[i] = 1;
  return { open, rim };
}
/** Whether you can look into this ear, so that it has to come in layers. */
export const earOpening = (picture: Rgba, q: number): boolean => !!findOpening(picture, q);

/** Blur the colours of a picture, and leave its outline as it is. */
function soften({ width: w, height: h, data }: Rgba, r: number): void {
  for (const step of [1, w]) {
    const was = data.slice();
    for (let i = 0; i < w * h; i++) {
      if (!was[i * 4 + 3]) continue;
      const sum = [0, 0, 0]; let n = 0;
      for (let b = -r; b <= r; b++) { const j = i + b * step; if (j < 0 || j >= w * h || (step === 1 && Math.floor(j / w) !== Math.floor(i / w)) || !was[j * 4 + 3]) continue; for (let c = 0; c < 3; c++) sum[c] += was[j * 4 + c]; n++; }
      for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(sum[c] / n);
    }
  }
}

/** Take an ear apart. The hinge of its flap is in pixels of the picture. Null when there is no opening. */
function layersOf(picture: Rgba, left: boolean, q: number, tilt: number): { pictures: Record<Layer, Rgba>; hinge: [number, number] } | null {
  const found = findOpening(picture, q); if (!found) return null;
  const { width: w, height: h, data: src } = picture, { open, rim } = found, N = w * h;
  // `c` counts from the outer side toward the middle of the head and `t` down, both along the head, which may be drawn tilted.
  const angle = left ? tilt : -tilt, cos = Math.cos(angle), sin = Math.sin(angle), c0 = Math.min(0, h * sin), t0 = Math.min(0, -w * sin);
  const cOf = (i: number) => { const x = left ? i % w : w - 1 - (i % w); return x * cos + Math.floor(i / w) * sin - c0; }, tOf = (i: number) => { const x = left ? i % w : w - 1 - (i % w); return Math.floor(i / w) * cos - x * sin - t0; };
  const at = (c: number, t: number): [number, number] => { const a = c + c0, b = t + t0, x = a * cos - b * sin; return [left ? x : w - 1 - x, a * sin + b * cos]; };
  const pixel = (c: number, t: number) => { const [x, y] = at(c, t); return clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1); };
  const T = Math.ceil(h * cos + w * Math.abs(sin)) + 2, ends = new Float64Array(T).fill(NaN), starts = new Float64Array(T).fill(NaN), roof = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    const c = cOf(i), t = Math.round(tOf(i));
    if (open[i]) { ends[t] = isNaN(ends[t]) ? c : Math.max(ends[t], c); starts[t] = isNaN(starts[t]) ? c : Math.min(starts[t], c); }
    if (src[i * 4 + 3] > 128) { const r = Math.round(c); roof.set(r, Math.min(roof.get(r) ?? 1e9, t)); }
  }
  const rows = [...ends.keys()].filter((t) => !isNaN(ends[t])), top = rows[0], end = rows.at(-1)!, edge = (t: number) => ends[clamp(t, top, end)];
  // In a tilted head a row can be missed by a hair.
  for (let t = top + 1; t < end; t++) if (isNaN(ends[t])) { ends[t] = ends[t - 1]; starts[t] = starts[t - 1]; }

  // The fur inside an ear is much lighter than its skin.
  const inside: number[] = []; for (let i = 0; i < N; i++) if (open[i]) inside.push(i);
  const lights = inside.map((i) => light(src, i * 4)).sort((a, b) => a - b), dim = lights[Math.floor(lights.length * 0.2)], bright = lights[Math.floor(lights.length * 0.95)], line = dim + (bright - dim) * 0.62, furry = bright - dim > 45;
  const fur = furry ? distance((i) => !!open[i] && light(src, i * 4) > line, w, h) : new Float32Array(N).fill(1e6), shut = furry ? distance((i) => fur[i] > 7 * q, w, h) : fur;
  const isTuft = new Uint8Array(N); for (const area of furry ? areas((i) => !!open[i] && shut[i] > 6 * q, w, h) : []) if (area.length > 0.05 * inside.length) for (const i of area) isTuft[i] = 1; // a glint on a ring is not fur
  const tuft = (i: number) => !!isTuft[i], nearTuft = distance(tuft, w, h), beside = distance((i) => !open[i], w, h);
  /** The usual colour in each row, or all around it where a row has too few. */
  const rowsOf = (fits: (i: number) => boolean, reach: number): ((t: number) => Colour | null) => {
    const sum = Array.from({ length: T }, () => [0, 0, 0, 0]), all = inside.filter(fits);
    for (const i of all) { const s = sum[Math.round(tOf(i))]; for (let c = 0; c < 3; c++) s[c] += src[i * 4 + c]; s[3]++; }
    if (!all.length) return () => null;
    const whole = median(src, all), out = sum.map((_, t): Colour => { const s = [0, 0, 0, 0]; for (let b = -reach; b <= reach; b++) sum[t + b]?.forEach((v, c) => (s[c] += v)); const few = 40 * q; return [0, 1, 2].map((c) => (s[c] + whole[c] * few) / (s[3] + few)) as Colour; });
    return (t) => out[clamp(t, 0, T - 1)];
  };
  const pinks = rowsOf((i) => nearTuft[i] > 5 * q && beside[i] > 6 * q, Math.round(20 * q)), furs = rowsOf((i) => tuft(i) && light(src, i * 4) > line, Math.round(9 * q));
  const pink = (t: number): Colour => pinks(t) ?? furs(t) ?? rim;
  const dark = median(src, [...inside, ...Array(N).keys()].filter((i) => src[i * 4 + 3] > 250 && light(src, i * 4) < 0.45 * light(new Uint8Array(rim), 0))), ink: Colour = dark[0] + dark[1] + dark[2] ? dark : [24, 10, 30];

  const out = Object.fromEntries(LAYERS.map((l) => [l, emptyCanvas(w, h)])) as Record<Layer, Rgba>;
  const put = (layer: Layer, i: number, rgb: ArrayLike<number>, a: number) => { for (let c = 0; c < 3; c++) out[layer].data[i * 4 + c] = Math.round(rgb[c]); out[layer].data[i * 4 + 3] = Math.round(a); };
  /** Clean fur or skin a little way in from the edge of the flap, where no ink has mixed in. */
  const clean = (t: number, c: number, wantFur: boolean): ArrayLike<number> => {
    for (let d = 5 * q; d < 26 * q; d += 1) for (const b of [0, 4, -4, 8, -8]) { const i = pixel(Math.min(c, edge(t)) - d, t + b * q); if (open[i] && beside[i] > 3 && (wantFur ? tuft(i) && light(src, i * 4) > line : nearTuft[i] > 3 * q)) return src.subarray(i * 4, i * 4 + 3); }
    return wantFur ? furs(t) ?? pink(t) : pink(t);
  };
  const even = Array.from({ length: T }, (_, t) => { let sum = 0, n = 0; for (let b = -Math.round(8 * q); b <= 8 * q; b++) { sum += edge(t + b); n++; } return Math.min(edge(t), sum / n); });
  /** What lies under the flap goes on as the inside looks beside it, as in a mirror. */
  const lining = (t: number, c: number): ArrayLike<number> => {
    for (const more of [0, 4, 8, 12]) { const i = pixel(even[t] - (8 + more) * q - 0.6 * Math.abs(c - edge(t)), t); if (open[i] && beside[i] > 4 * q && light(src, i * 4) > dim * 0.8) return src.subarray(i * 4, i * 4 + 3); }
    return pink(t);
  };
  const L = (v: ArrayLike<number>) => v[0] * 0.3 + v[1] * 0.6 + v[2] * 0.1;
  /** A point of the flap's fur, with the opening on both sides of it. */
  const isPoint = (i: number, c: number, t: number) => beside[i] === 0 && t > top + 10 * q && t <= end && c - edge(t) > -70 * q && c > starts[t] + 12 * q;
  const flapSide = distance((i) => { if (open[i] || src[i * 4 + 3] <= 250) return false; const c = cOf(i), t = Math.round(tOf(i)); return c > edge(t) || isPoint(i, c, t); }, w, h);
  for (let i = 0; i < N; i++) {
    const a = src[i * 4 + 3], rgb = src.subarray(i * 4, i * 4 + 3), c = cOf(i), t = Math.round(tOf(i)); if (!a) continue;
    if (open[i]) {
      const gap = edge(t) - c;
      // What the flap hides goes on a little way into the opening, so that no gap shows between the two.
      if (flapSide[i] < 20 * q && gap < 15 * q * smooth((end - 40 * q - t) / (60 * q))) put("_more", i, lining(t, c), 255);
      put("", i, rim, a);
      const isFur = nearTuft[i] <= 4 * q;
      if (flapSide[i] <= (gap < 6 * q ? 7 : light(src, i * 4) < dim * 0.7 ? 14 : 4) * q) {
        // Ink of the flap over clean fur or skin: keep both, one on top of the other.
        const under = clean(t, c, isFur), over = clamp((L(under) - L(rgb)) / Math.max(20, L(under) - L(ink)));
        if (over > 0.04) put("_flap", i, ink, 255 * over);
        put(isFur ? "_tuft" : "_inner", i, over > 0.04 ? under : rgb, a);
        if (isFur) put("_inner", i, pink(t), a);
        continue;
      }
      if (isFur) put("_tuft", i, rgb, a);
      put("_inner", i, isFur ? pink(t) : rgb, a);
      continue;
    }
    const over = c - edge(t);
    if (t >= top && t <= end + 60 * q && over > 0) {
      // The flap: fur next to the opening, with its inked edge. It fades into the same fur of the shell under it, so no root shows when it swings.
      const f = smooth((104 * q - over) / (50 * q)) * smooth((t - (roof.get(Math.round(c)) ?? 0) - 12 * q) / (26 * q)) * smooth((end + 8 * q - t) / (64 * q));
      if (f > 0) put("_flap", i, rgb, a * f);
      let under: ArrayLike<number> = rgb;
      if (over < 12 * q && f > 0.98) { const j = pixel(edge(t) + 16 * q, t); under = src[j * 4 + 3] > 250 && !open[j] ? src.subarray(j * 4, j * 4 + 3) : rim; }
      put("", i, under, a);
      if (over < 46 * q * smooth((end - 6 * q - t) / (70 * q)) && f > 0.995 && a > 250 && t > top + 5 * q) put("_more", i, lining(t, c), 255);
      continue;
    }
    if (isPoint(i, c, t)) {
      const furLike = nearTuft[i] < 14 * q, under = clean(t, c, furLike);
      put("_flap", i, rgb, a); put("", i, rim, a); put("_inner", i, pink(t), a); if (furLike) put("_tuft", i, under, a);
      continue;
    }
    put("", i, rgb, a);
  }
  // Tips that do not hang together with the flap belong to the rim around the opening, and stay where they are. Specks of ink go.
  const flapIn = distance((i) => out._flap.data[i * 4 + 3] <= 12, w, h), flapBody = distance((i) => flapIn[i] > 2.5 * q, w, h), thread = (i: number) => out._flap.data[i * 4 + 3] > 0 && flapBody[i] > 9 * q;
  for (let i = 0; i < N; i++) if (flapIn[i] < 2.5 * q && thread(i)) out._flap.data[i * 4 + 3] = 0;
  for (const tip of areas((i) => out._flap.data[i * 4 + 3] > 12, w, h).slice(1)) for (const i of tip) { if (tip.length > (8 * q) ** 2) put("_tuft", i, src.subarray(i * 4, i * 4 + 3), src[i * 4 + 3]); out._flap.data[i * 4 + 3] = 0; }
  for (const bit of areas((i) => out._more.data[i * 4 + 3] > 0, w, h).slice(1)) for (const i of bit) out._more.data[i * 4 + 3] = 0;
  soften(out._more, Math.max(1, Math.round(q)));
  for (const l of ["_more", "_inner", "_tuft"] as const) {
    const d = out[l].data, was = d.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = 4 * (y * w + x); if (!was[k + 3]) continue; let s = 0; for (let b = -1; b <= 1; b++) for (let e = -1; e <= 1; e++) s += was[k + 4 * (b * w + e) + 3]; if (s < 9 * 255) d[k + 3] = Math.min(was[k + 3], Math.round(s / 9)); }
  }
  return { pictures: out, hinge: at(edge(top), top) };
}

/**
 * Hair that hangs over the root of an ear is often painted on the ear as well. That strip stays with the hair, and the ear goes on under it, so nothing opens
 * between the two when the ear moves. `strip` is null when there is none.
 */
function apart(part: Part, picture: Rgba, q: number, model: Model, pictures: Pictures): { ear: Rgba; strip: Rgba | null } {
  const { width: w, height: h, data } = picture, N = w * h, { box } = part, sx = w / box.w, sy = h / box.h, keep = model.parts.flatMap((p, i) => ((p.role === "front_hair" || p.role === "back_hair") && !p.prop && !p.look && pictures.has(p.id) ? [i] : []));
  const all = deform({ ...model, outfit: undefined }, neutral()), hair = renderParts({ ...model, canvas: { width: w, height: h }, parts: keep.map((i) => model.parts[i]) }, pictures,
    keep.map((i) => ({ ...all[i], vertices: all[i].vertices.map((v, k) => (k % 2 ? (v - box.y) * sy : (v - box.x) * sx)) })));
  // Fur can have nearly the colour of the hair behind it, so only what is the very same counts, where most around it is.
  const R = Math.max(2, Math.round(7 * q)), sums = new Int32Array((w + 1) * (h + 1) * 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = 4 * (y * w + x), solid = data[k + 3] > 128 ? 1 : 0, same = solid && hair.data[k + 3] > 250 && [0, 1, 2].every((c) => Math.abs(data[k + c] - hair.data[k + c]) < 8) ? 1 : 0, at = (y + 1) * (w + 1) + x + 1;
    for (const [c, v] of [same, solid].entries()) sums[at * 2 + c] = v + sums[(at - 1) * 2 + c] + sums[(at - w - 1) * 2 + c] - sums[(at - w - 2) * 2 + c];
  }
  const most = (i: number) => {
    const x = i % w, y = Math.floor(i / w), x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1), sum = (c: number) => sums[(y1 * (w + 1) + x1) * 2 + c] - sums[(y0 * (w + 1) + x1) * 2 + c] - sums[(y1 * (w + 1) + x0) * 2 + c] + sums[(y0 * (w + 1) + x0) * 2 + c];
    return data[i * 4 + 3] > 0 && sum(0) > 0.75 * sum(1);
  };
  const alike = (i: number) => data[i * 4 + 3] > 0 && hair.data[i * 4 + 3] > 250 && [0, 1, 2].every((c) => Math.abs(data[i * 4 + c] - hair.data[i * 4 + c]) < 20), isHair = new Uint8Array(N); let any = false;
  // Plain fur that has the plain colour of the hair proves nothing. The strands and the shade on it have to be the same too.
  const drawn = (area: number[]) => { let sum = 0, square = 0; for (const i of area) { const v = light(data, i * 4); sum += v; square += v * v; } return Math.sqrt(Math.max(0, square / area.length - (sum / area.length) ** 2)) > 1.5; };
  for (const area of areas(most, w, h)) if (area.length > (28 * q) ** 2 && drawn(area)) { any = true; for (const i of area) isHair[i] = 1; }
  if (!any) return { ear: picture, strip: null };
  { const core = distance((i) => !!isHair[i], w, h); for (let i = 0; i < N; i++) if (core[i] < 14 * q && alike(i)) isHair[i] = 1; }
  // Scraps that this cuts loose are hair as well.
  for (const scrap of areas((i) => data[i * 4 + 3] > 0 && !isHair[i], w, h).slice(1)) if (scrap.length < (60 * q) ** 2 && scrap.filter((i) => hair.data[i * 4 + 3] > 200).length > 0.9 * scrap.length) for (const i of scrap) isHair[i] = 1;
  // Small gaps in it are hair too.
  { const near = distance((i) => !!isHair[i], w, h), far = distance((i) => near[i] > 6 * q, w, h); for (let i = 0; i < N; i++) if (data[i * 4 + 3] && far[i] > 6 * q) isHair[i] = 1; }
  // What only hangs on the ear by a thread is hair as well.
  { const inside = distance((i) => !!isHair[i] || !data[i * 4 + 3], w, h), [body] = areas((i) => inside[i] > 3 * q, w, h), on = new Uint8Array(N); for (const i of body ?? []) on[i] = 1;
    const far = distance((i) => !!on[i], w, h), near = distance((i) => !!isHair[i], w, h); for (let i = 0; i < N; i++) if (far[i] > 6 * q && near[i] < 14 * q && data[i * 4 + 3] && hair.data[i * 4 + 3] > 200) isHair[i] = 1; }
  const toHair = distance((i) => !!isHair[i], w, h), toEar = distance((i) => data[i * 4 + 3] > 0 && !isHair[i], w, h), ear = { ...picture, data: data.slice() }, strip = emptyCanvas(w, h);
  // The inked line between the two belongs to the hair. The ear goes on from what lies past it.
  const outer = distance((i) => !data[i * 4 + 3], w, h), LINE = 9 * q, from = new Int32Array(N).fill(-1), todo: number[] = [];
  for (let i = 0; i < N; i++) if (data[i * 4 + 3] > 250 && toHair[i] > LINE) { from[i] = i; todo.push(i); }
  for (let k = 0; k < todo.length; k++) { const i = todo[k], x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < N && from[j] < 0 && data[j * 4 + 3] > 0 && (isHair[j] || toHair[j] <= LINE)) { from[j] = from[i]; todo.push(j); } }
  for (let i = 0; i < N; i++) {
    const k = i * 4; if (!data[k + 3]) continue;
    if (isHair[i] || (toHair[i] <= LINE && from[i] !== i)) {
      const ink = !isHair[i], own = from[i] * 4, other = own >= 0 && Math.hypot(data[k] - data[own], data[k + 1] - data[own + 1], data[k + 2] - data[own + 2]) > 60, fade = ink ? (other || light(data, k) < 70 ? clamp((LINE - toHair[i]) / (2 * q) + 0.3) : clamp(1 - toHair[i] / 2)) : clamp((58 * q - toEar[i]) / (14 * q));
      // A fleck of the ear's light fur between the two would sit on the hair.
      strip.data.set((light(data, k) > light(hair.data, k) + 45 && hair.data[k + 3] > 200 ? hair.data : data).subarray(k, k + 3), k); strip.data[k + 3] = Math.round(data[k + 3] * fade);
      if (from[i] >= 0) ear.data.set(data.subarray(from[i] * 4, from[i] * 4 + 3), k);
      if (isHair[i]) ear.data[k + 3] = from[i] < 0 ? 0 : Math.round(data[k + 3] * clamp((26 * q - toEar[i]) / (6 * q)) * clamp((outer[i] - 28 * q) / (4 * q))); // it moves up to 28 q along the strip, and may never look out from under it
    }
  }
  return { ear, strip };
}

/** One picture of several parts as they lie on the canvas. */
function together(parts: Part[], pictures: Pictures): { box: Box; picture: Rgba } {
  const x = Math.min(...parts.map((p) => p.box.x)), y = Math.min(...parts.map((p) => p.box.y)), w = Math.max(...parts.map((p) => p.box.x + p.box.w)) - x, h = Math.max(...parts.map((p) => p.box.y + p.box.h)) - y;
  const s = Math.max(...parts.map((p) => pictures.get(p.id)!.width / p.box.w)), size = { width: Math.round(w * s), height: Math.round(h * s) };
  const picture = renderParts({ canvas: size, parts: parts.map((p) => ({ ...p, clipTo: undefined })) } as Model, pictures, parts.map((p) => ({ id: p.id, opacity: 1, vertices: Float32Array.from(p.mesh.vertices, (v, k) => (v - (k % 2 ? y : x)) * s) })));
  return { box: { x, y, w, h }, picture };
}

/** A soft side light on the cheek that turns away and at the rim, and a little shade beside the nose. */
function lit(part: Part, picture: Rgba, m: Middle, side: "left" | "right"): Rgba {
  const { width: w, height: h, data } = picture, out = { ...picture, data: data.slice() }, s = side === "right" ? 1 : -1, down = (v: number) => m.ey + v * (m.cy + m.ry - m.ey);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = 4 * (j * w + i); if (!data[k + 3]) continue;
    const x = part.box.x + (i / w) * part.box.w, y = part.box.y + (j / h) * part.box.h, u = (s * (x - m.cx)) / m.rx, cheek = -0.358 + 0.4 * Math.max(0, (y - down(0.27)) / m.rx);
    const shade = 0.19 / (1 + Math.exp((u - cheek) / 0.142)) + 0.11 / (1 + Math.exp((0.698 - u) / 0.066)) + 0.085 * Math.exp(-((((s * (x - m.ex)) / m.rx - 0.264) / 0.047) ** 2) - ((y - down(0.31)) / (0.066 * m.rx)) ** 2);
    for (const [c, weight] of [0.45, 1, 0.74].entries()) out.data[k + c] = Math.round(data[k + c] * (1 - shade * weight));
  }
  return out;
}

/** The neck hid where a lock was cut off straight. On the side that comes nearer (1 is the right of the picture) it now runs out in a tip, with its own ink. */
function taper(part: Part, { width: w, height: h, data }: Rgba, m: Middle, jaw: number, way: 1 | -1): void {
  const k = 106 / m.rx, X = (x: number) => way * (part.box.x + ((x + 0.5) / w) * part.box.w - m.ex) * k, Y = (y: number) => (part.box.y + ((y + 0.5) / h) * part.box.h - jaw) * k - 11; let from = 99;
  for (let y = 0; y < h; y++) if (Y(y) > 5 && Y(y) < 13) for (let x = 0; x < w; x++) if (data[4 * (y * w + x) + 3] > 128 && X(x) > 0) from = Math.min(from, X(x));
  if (from > 45) return;
  for (let y = 0; y < h; y++) if (Y(y) > 0) for (let x = 0; x < w; x++) {
    const i = 4 * (y * w + x), over = X(x) - from - Y(y) ** 1.25 * 0.33; if (!data[i + 3] || over > 2) continue;
    const ink = clamp((1.9 - over) / 0.7); for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] * (1 - 0.7 * ink));
    data[i + 3] = Math.round(data[i + 3] * clamp(over / 0.5));
  }
}

/** How much smaller an open mouth has to be, from its dark inside. */
function mouthSize(part: Part, { width: w, height: h, data }: Rgba, rx: number): number {
  const xs: number[] = [], ys: number[] = []; for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 200 && light(data, i * 4) < 130) { xs.push(i % w); ys.push(Math.floor(i / w)); }
  if (!xs.length) return 1;
  xs.sort((a, b) => a - b); const span = (v: number[]) => v[Math.floor(v.length * 0.995)] - v[Math.floor(v.length * 0.005)];
  const size = [0, 1].map((k) => { const v = part.mesh.vertices.filter((_, i) => i % 2 === k); return Math.max(...v) - Math.min(...v); });
  return Math.min(1, (MOUTH[0] * rx) / ((span(xs) / w) * size[0] || 1), (MOUTH[1] * rx) / ((span(ys) / h) * size[1] || 1));
}

const isSkin = (p: Part) => p.role === "face" && !p.prop && !p.look, isCover = (p: Part) => (p.role === "front_hair" || p.role === "ear") && !p.prop && !p.look && !p.id.endsWith("_behind");
/** Where some parts have paint on the canvas, from the front or in a full turn. `extra` moves them further. */
function seen(model: Model, pictures: Pictures, which: (p: Part) => boolean, side?: "left" | "right", extra?: (x: number) => number): (x: number, y: number) => boolean {
  const parts = model.parts.filter((p) => which(p) && pictures.has(p.id)), { width: w, height: h } = model.canvas;
  const shown = new Map(parts.map((p) => [p.id, (side && pictures.get(`${p.id}@${side}`)) || pictures.get(p.id)!]));
  const { data } = renderParts({ ...model, parts: parts.map((p) => ({ ...p, clipTo: undefined })) }, shown, parts.map((p) => ({ id: p.id, opacity: 1, vertices: Float32Array.from(p.mesh.vertices, (v, i) => v + (side ? p.turned?.[side]?.offsets[i] ?? 0 : 0) + (extra && i % 2 === 0 ? extra(v) : 0)) })));
  return (x, y) => { const i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < w && j < h && data[4 * (j * w + i) + 3] > 160; };
}

/**
 * Skin that hair hides from the front can come out behind that hair on the side that comes nearer, and then looks like a mask. With hair behind it, it goes.
 * What a turn uncovers of forehead and cheek stays, because it does not lie at the edge of the face.
 */
function tuck(model: Model, pictures: Pictures, m: Middle, jaw: number, move: (part: Part) => ReturnType<typeof moveOf>): void {
  const part = model.parts.find(isSkin), picture = part && pictures.get(part.id); if (!part || !picture) return;
  const { width: w, height: h, data } = picture, front = seen(model, pictures, isCover), go = move(part), s = w / part.box.w, gone = new Uint8Array(w * h), only = { left: new Uint8Array(w * h), right: new Uint8Array(w * h) }, rim = distance((i) => data[i * 4 + 3] < 128, w, h); let any = false;
  const cover = { left: seen(model, pictures, isCover, "left"), right: seen(model, pictures, isCover, "right") }, back = { left: seen(model, pictures, (p) => p.role === "back_hair" && !p.prop && !p.look, "left"), right: seen(model, pictures, (p) => p.role === "back_hair" && !p.prop && !p.look, "right") };
  const at = (i: number): [number, number] => [part.box.x + ((i % w) + 0.5) / s, part.box.y + ((Math.floor(i / w) + 0.5) * part.box.h) / h];
  const under = (all: typeof cover, side: "left" | "right", x: number, y: number) => { const [dx, dy] = go(x, y, side); return all[side](x + dx, y + dy); };
  for (const [side, other, sign] of [["left", "right", 1], ["right", "left", -1]] as const) {
    const hidden = (i: number) => { const [x, y] = at(i); return data[i * 4 + 3] > 0 && (x - m.cx) * sign > 0 && y < jaw && front(x, y); };
    const out = (i: number) => { if (!hidden(i)) return false; const [x, y] = at(i); return !under(cover, side, x, y) && under(back, side, x, y); };
    const strip = areas(out, w, h).filter((area) => area.length > (0.03 * m.rx * s) ** 2 && area.some((i) => rim[i] <= 2)); if (!strip.length) continue;
    const from = new Uint8Array(w * h); for (const area of strip) for (const i of area) from[i] = 1;
    const near = distance((i) => !!from[i], w, h), more = 0.03 * m.rx * s; any = true;
    // The other turn may show it as the far cheek. Then it only goes from the picture for this one.
    for (let i = 0; i < w * h; i++) if (near[i] <= more && hidden(i)) { only[side][i] = 1; if (under(cover, other, ...at(i))) gone[i] = 1; }
  }
  if (!any) return;
  for (const [id, more] of [[part.id, gone], [`${part.id}@left`, only.left], [`${part.id}@right`, only.right]] as const) { const p = pictures.get(id); if (!p || p.width !== w || p.height !== h) continue; const cut = { ...p, data: p.data.slice() }; for (let i = 0; i < w * h; i++) if (gone[i] || more[i]) cut.data[i * 4 + 3] = 0; pictures.set(id, cut); }
  if (!/-tucked\.png$/.test(part.file)) part.file = `parts/${part.id}-tucked.png`;
}

/** The sheet of hair under the locks goes further than those at the side, so it would look out past them where the head turns away. There it goes. */
function tuckSheet(model: Model, pictures: Pictures, m: Middle, move: (part: Part) => ReturnType<typeof moveOf>): void {
  const locks = (p: Part) => isCover(p) && (p.role === "ear" || !isSheet(p)); if (model.parts.filter((p) => p.role === "front_hair" && locks(p)).length <= 3) return;
  const front = seen(model, pictures, locks);
  for (const [side, sign] of [["left", -1], ["right", 1]] as const) {
    const cover = seen(model, pictures, locks, side);
    for (const part of model.parts.filter((p) => p.role === "front_hair" && !p.prop && !p.look && isSheet(p) && !p.id.startsWith("ear_"))) {
      // The copy behind the jaw has one picture for both turns. What goes from it was hidden from the front anyway.
      const key = part.id.endsWith("_behind") ? part.id : `${part.id}@${side}`, picture = pictures.get(key); if (!picture) continue;
      const { width: w, height: h, data } = picture, go = move(part), s = w / part.box.w, rim = distance((i) => data[i * 4 + 3] < 128, w, h);
      const at = (i: number): [number, number] => [part.box.x + ((i % w) + 0.5) / s, part.box.y + ((Math.floor(i / w) + 0.5) * part.box.h) / h];
      const hidden = (i: number) => { const [x, y] = at(i); return data[i * 4 + 3] > 0 && (x - m.cx) * sign > 0 && front(x, y); };
      const strip = areas((i) => { if (!hidden(i)) return false; const [x, y] = at(i), [dx, dy] = go(x, y, side); return !cover(x + dx, y + dy); }, w, h).filter((area) => area.some((i) => rim[i] <= 2)); if (!strip.length) continue;
      const from = new Uint8Array(w * h); for (const area of strip) for (const i of area) from[i] = 1;
      const near = distance((i) => !!from[i], w, h), cut = { ...picture, data: data.slice() }; for (let i = 0; i < w * h; i++) if (near[i] <= 2 || (near[i] <= 0.02 * m.rx * s && hidden(i))) cut.data[i * 4 + 3] = 0;
      pictures.set(key, cut);
    }
  }
}

/** An eye that turns away may not come off the face, where no hair hides that. It gets narrower, from its inner corner. */
function stayOn(model: Model, pictures: Pictures, m: Middle): void {
  for (const [side, sign] of [["left", -1], ["right", 1]] as const) {
    const which = side === "left" ? "img_left" : "img_right", white = model.parts.find((p) => p.role === "eye_white" && p.side === which && !p.prop && !p.look); if (!white || !pictures.has(white.id)) continue;
    // `deform` moves the eyes a little further than their turn says.
    const { box } = white, skin = seen(model, pictures, isSkin, side), cover = seen(model, pictures, isCover, side), pivot = box.x + box.w / 2, extra = (x: number) => sign * 0.045 * m.rx * (model.rig.screen ? 0.55 : 1) - (x - pivot) * 0.09;
    const eye = seen(model, pictures, (p) => p === white, side, extra); let over = 0;
    for (let y = Math.floor(box.y - 0.1 * m.rx); y < box.y + box.h + 0.1 * m.rx; y++) { let n = 0; for (let x = Math.floor(box.x - 0.6 * m.rx); x < box.x + box.w + 0.6 * m.rx; x++) if ((x - m.cx) * sign > 0 && eye(x, y) && !skin(x, y) && !cover(x, y)) n++; over = Math.max(over, n); }
    if (over < 0.02 * m.rx) continue;
    const less = Math.min(0.3, (over + 0.03 * m.rx) / box.w), inner = side === "left" ? box.x + box.w : box.x;
    for (const p of model.parts) if (p.side === which && EYES.includes(p.role) && p.role !== "brow" && !p.prop && p.turned?.[side])
      p.turned = { ...p.turned, [side]: { ...p.turned[side], offsets: p.turned[side]!.offsets.map((o, i) => cents(o - (p.mesh.vertices[i - (i % 2)] - inner) * less * (i % 2 ? Math.tan(m.tilt) : 1))) } };
  }
}

/** Whether these ears stand in front of the hair, as animal ears do. */
export const animalEar = (parts: Part[], ear: Part): boolean => ear.role === "ear" && !ear.prop && parts.indexOf(ear) > parts.findIndex((p) => p.role === "front_hair" && !p.prop);
/** Whether this ear is a layer that was cut from a whole one, or the whole one after that. */
export const inLayers = (parts: { id: string }[], id: string): boolean => LAYERS.some((l) => l && id.endsWith(l)) || parts.some((p) => p.id === `${id}_flap`);

/** Whether a head has this turn already. */
export const layered = ({ rig }: Model): boolean => !!rig.round && !!rig.faceMotion;

/** Work out again how a head with this turn looks up and down, after `rig.depth.head` changed. Its turns to the sides stay as they are. */
export function nodAgain(model: Model): Model {
  const next = roundTurns(model), found = new Map(next.parts.map((p) => [p.id, p]));
  return { ...model, parts: model.parts.map((p) => {
    // The strip of hair that was cut off an ear nods with that ear, or a gap would open between them.
    const like = found.get(p.id.replace(/^(.*)_hair$/, (all, ear) => (found.get(ear)?.role === "ear" ? ear : all)))!.turned;
    return onHead(p) && p.turned && like ? { ...p, turned: { ...p.turned, up: like.up, down: like.down } } : p;
  }) };
}

/**
 * Give a head the turn that every character gets: it goes round like a ball, with ears in stiff layers, hair that goes behind the jaw, and a face that moves for speech.
 * `pictures` has every part's picture by its id, also those that outfits cut in pieces. What is new or changed in the answer is a new picture. Free, and doing it again changes nothing.
 */
export function deepHead(model: Model, pictures: Pictures): { model: Model; pictures: Pictures } {
  const m = middleOf(model);
  if (!m || !model.parts.some((p) => p.role === "front_hair" || p.role === "back_hair") || !model.parts.some((p) => p.role === "mouth")) return { model, pictures };
  const none = (p: Part) => ({ offsets: p.mesh.vertices.map(() => 0) });
  let next = structuredClone(model); const all: Pictures = new Map(pictures);
  // When a lock was cut from hair that had its turn already, the old copies behind the jaw go, and it gets its own.
  const copyOf = (id: string) => `${id.replace(/_front$/, "")}_behind`, here = new Set(next.parts.map((p) => p.id)), used = new Set(next.parts.map((p) => copyOf(p.id)));
  next.parts = next.parts.filter((p) => p.role !== "front_hair" || !p.id.endsWith("_behind") || used.has(p.id));
  for (const p of next.parts) if (p.role === "front_hair" && !here.has(copyOf(p.id)) && !p.id.endsWith("_behind")) { delete p.turned?.left?.file; delete p.turned?.right?.file; }
  // Drawings of a turned head would fade into each other and show double, so only the one from the front stays.
  const even = next.parts.filter(onHead).every((p) => p.turned?.left && p.turned.right && p.turned.up && p.turned.down && !p.turned.up.file && !p.turned.down.file);
  if (!even) next = roundTurns({ ...next, parts: next.parts.map((p) => (onHead(p) ? { ...p, turned: { left: none(p), right: none(p), up: none(p), down: none(p) } } : p)) });

  const { parts } = next, hinges = new Map<string, [number, number]>(), split = new Map<string, string[]>();
  /** The layers of one ear, back to front, or the ear itself. */
  const cut = (ear: Part, picture: Rgba | undefined): Part[] => {
    if (!picture || inLayers(parts, ear.id)) return [ear];
    const scale = picture.width / ear.box.w, q = (scale * m.rx) / 318, { ear: bare, strip } = apart(ear, picture, q, next, pictures), layers = layersOf(bare, ear.side === "img_left", q, m.tilt);
    if (!layers) return [ear];
    const hinge: [number, number] = [ear.box.x + layers.hinge[0] / scale, ear.box.y + (layers.hinge[1] * ear.box.h) / picture.height];
    const cuts = LAYERS.map((l): Part => { const id = ear.id + l; hinges.set(id, hinge); all.set(id, layers.pictures[l]); return { ...structuredClone(ear), id, file: `parts/${id}${l ? "" : "_shell"}.png` }; });
    if (!strip) return cuts;
    const { side: _, ...rest } = structuredClone(ear), id = `${ear.id}_hair`; all.set(id, strip);
    return [...cuts, { ...rest, id, file: `parts/${id}.png`, role: "front_hair", depth: 0.18, lock: { root: [ear.box.x, ear.box.y], tip: [ear.box.x, ear.box.y + ear.box.h], spring: 0, give: 0 } }];
  };
  const animals = new Set(parts.filter((p) => animalEar(parts, p)).map((p) => p.id));
  next.parts = parts.flatMap((p) => { if (!animals.has(p.id)) return [p]; const layers = cut(p, pictures.get(p.id)); if (layers.length > 1) split.set(p.id, layers.map((l) => l.id)); return layers; });
  // Clothes and props that come on later, from before the ears were in layers, have to know the layers too.
  for (const { id } of parts) if (parts.some((p) => p.id === `${id}_flap`)) split.set(id, [...LAYERS, "_hair"].map((l) => id + l).filter((l) => parts.some((p) => p.id === l)));
  const whole = (ids: string[]) => [...new Set(ids.flatMap((id) => split.get(id) ?? [id]))];
  if (next.props) next.props = next.props.map((p) => (p.hides ? { ...p, hides: whole(p.hides) } : p));
  const { alive } = next.rig; if (alive?.charms) alive.charms = alive.charms.map((c) => ({ ...c, parts: whole(c.parts) }));
  next.outfits = next.outfits?.map((o): Outfit => {
    const ears = [...split.keys()].filter((id) => o.cuts?.[id] || o.parts[id]);
    return { ...o, ...(o.charms && { charms: o.charms.map((c) => ({ ...c, parts: whole(c.parts) })) }),
      // An ear with clothes of its own replaces all the layers.
      ...((o.hides || ears.length) && { hides: [...new Set([...whole(o.hides ?? []), ...ears.flatMap((id) => split.get(id)!.slice(1))])] }),
      ...(o.cuts && { cuts: Object.fromEntries(Object.entries(o.cuts).map(([id, pieces]) => [id, split.has(id) ? pieces.flatMap((p) => (p.role === "ear" && !inLayers(pieces, p.id) ? cut(p, pictures.get(p.id)) : [p])) : pieces])) }) };
  });
  if (!next.outfits) delete next.outfits;

  const backs = next.parts.filter((p) => p.role === "back_hair" && !p.prop && !p.look && all.has(p.id));
  if (backs.length && !backs.some((p) => /rear/.test(p.id))) {
    const { box, picture } = together(backs, all), grid = gridMesh(box, m.rx / 7), mesh = { ...grid, vertices: grid.vertices.map((v, i) => (i % 2 ? m.cy + (v - m.cy) * SMALLER[1] : m.cx + (v - m.cx) * SMALLER[0])) }, { turned: _, ...like } = structuredClone(backs[0]), id = "hair_rear";
    // Everything in it lies behind its own copy, so it is a little smaller, or its edge would show around that.
    const inside = distance((i) => picture.data[i * 4 + 3] < 200, picture.width, picture.height);
    for (let i = 0; i < inside.length; i++) picture.data[i * 4 + 3] = Math.round(picture.data[i * 4 + 3] * clamp(inside[i] - 2));
    // Loose tips that were painted on it would float beside the head.
    for (const scrap of areas((i) => picture.data[i * 4 + 3] > 0, picture.width, picture.height).slice(1)) for (const i of scrap) picture.data[i * 4 + 3] = 0;
    all.set(id, picture);
    const nod = (l: "up" | "down") => { const o = backs[0].turned![l]!.offsets, x = o[0] ?? 0, y = o[1] ?? 0; return { offsets: mesh.vertices.map((_v, i) => (i % 2 ? y : x)) }; };
    next.parts.splice(next.parts.indexOf(backs[0]), 0, { ...like, id, file: `parts/${id}.png`, box, mesh, turned: { up: nod("up"), down: nod("down") }, lock: { root: [m.cx, m.cy - 0.8 * m.ry], tip: [m.cx, box.y + box.h], spring: 3, give: 0.25 } });
  }

  // Below the cheek hair hangs behind the jaw on the side that turns away, and in front of it on the other. The copy behind is the same picture, so no fading shows.
  const jaw = m.ey + JAW * (m.cy + m.ry - m.ey), at = next.parts.findIndex((p) => p.role === "face" && !p.prop), behind: Part[] = [], sides = new Set<string>(), locks = next.parts.filter((p) => p.role === "front_hair" && !p.prop && !p.look && !isSheet(p)).length;
  if (at >= 0) for (const p of next.parts) {
    const t = all.get(p.id); if (p.role !== "front_hair" || p.prop || p.look || !t || p.id.endsWith("_behind") || p.turned?.left?.file || p.box.y + p.box.h <= jaw + 2) continue;
    if (next.parts.some((q) => q.id === `${p.id}_behind`) || Math.abs(p.box.x + p.box.w / 2 - m.cx) - p.box.w / 2 > m.rx) continue;
    const { width: w, height: h, data } = t, low = emptyCanvas(w, h), far = { left: { ...t, data: data.slice() }, right: { ...t, data: data.slice() } }; let any = 0;
    for (let y = 0; y < h; y++) { const Y = p.box.y + ((y + 0.5) / h) * p.box.h; if (Y > jaw - 4) for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x), X = p.box.x + ((x + 0.5) / w) * p.box.w; low.data.set(data.subarray(k, k + 4), k); if (data[k + 3] > 128) any++;
      if (Y > jaw) far[X < m.ex ? "left" : "right"].data[k + 3] = 0;
    } }
    if (!any) continue;
    // Under its locks, the sheet of hair stays behind the jaw on both sides.
    if (isSheet(p) && locks > 3) { const front = { ...t, data: data.slice() }; for (let i = 0; i < w * h; i++) if (p.box.y + ((Math.floor(i / w) + 0.5) / h) * p.box.h > jaw) for (const d of [front, far.left, far.right]) d.data[i * 4 + 3] = 0; all.set(p.id, front); p.file = `parts/${p.id}-front.png`; }
    else if (!isSheet(p)) for (const side of ["left", "right"] as const) taper(p, far[side], m, jaw, side === "left" ? 1 : -1);
    behind.push({ ...structuredClone(p), id: `${p.id}_behind`, file: `parts/${p.id}_behind.png` }); sides.add(p.id);
    all.set(`${p.id}_behind`, low); all.set(`${p.id}@left`, far.left); all.set(`${p.id}@right`, far.right);
  }
  next.parts.splice(at, 0, ...behind);

  const files = (p: Part, side: "left" | "right"): { file?: string } => {
    const file = next.parts.find((q) => q.id === p.id)?.turned?.[side]?.file;
    if (sides.has(p.id)) return { file: `parts/${p.id}-far-${side}.png` };
    if (p.role !== "face" || !all.has(p.id)) return file && p.role === "front_hair" ? { file } : {};
    if (!file) all.set(`${p.id}@${side}`, lit(p, all.get(p.id)!, m, side));
    return { file: file ?? `parts/${p.id}-light-${side}.png` };
  };
  /** The full turn to both sides for a part, keeping how it nods. */
  const turn = (p: Part, like: Part, animal: boolean, own: boolean): NonNullable<Part["turned"]> => {
    const ear = p.role === "ear" && animal, layer = LAYERS.findLast((l) => p.id.endsWith(l))!, was = p.turned, rear = p.role === "back_hair" && /rear/.test(p.id);
    if (ear && layer && !hinges.has(p.id)) return was!;
    const move: ReturnType<typeof moveOf> = ear ? earMove(p, m, layer, hinges.get(p.id) ?? null) : rear ? (_x, _y, side) => [(side === "right" ? 1 : -1) * REAR * FULL * m.rx, 0] : moveOf(p, m, like, animal, p.role === "mouth" && all.has(p.id) ? noseOf(p, all.get(p.id)!) : null), { left, right } = sideways(p, move);
    return { left: { ...left, ...(own && files(p, "left")) }, right: { ...right, ...(own && files(p, "right")) }, up: { offsets: was?.up?.offsets ?? none(p).offsets }, down: { offsets: was?.down?.offsets ?? none(p).offsets } };
  };
  const isAnimal = (id: string) => animals.has(id) || animals.has(LAYERS.reduce((s: string, l) => (l && s.endsWith(l) ? s.slice(0, -l.length) : s), id));
  const byId = new Map(next.parts.map((p) => [p.id, p]));
  next.outfits = next.outfits?.map((o) => ({ ...o,
    parts: Object.fromEntries(Object.entries(o.parts).map(([id, c]) => { const p = byId.get(id); return [id, p?.turned && onHead(p) && (c.file || c.mesh) ? { ...c, turned: turn({ ...p, ...c, turned: c.mesh ? c.turned : p.turned } as Part, p, isAnimal(id), false) } : c]; })),
    ...(o.cuts && { cuts: Object.fromEntries(Object.entries(o.cuts).map(([id, pieces]) => { const p = byId.get(id); return [id, p && onHead(p) ? pieces.map((q) => (onHead(q) ? { ...q, turned: turn(q, p.role === q.role ? p : q, isAnimal(id), false) } : q)) : pieces]; })) }) }));
  if (!next.outfits) delete next.outfits;
  next.parts = next.parts.map((p) => (onHead(p) ? { ...p, turned: turn(p, p, isAnimal(p.id), true) } : p));

  tuck(next, all, m, jaw, (p) => moveOf(p, m, p, false));
  tuckSheet(next, all, m, (p) => moveOf(p, m, p, false));
  stayOn(next, all, m);

  const mouth = next.parts.find((p) => p.role === "mouth_state" && p.state === "open" && !p.prop), inside = mouth && all.get(mouth.id), by = mouth && inside ? mouthSize(mouth, inside, m.rx) : 1;
  if (mouth && by < 0.995 && !next.rig.mouthSizes) {
    const { x, w, y, h } = mouth.box, line = next.rig.mouthLine ?? y + h * 0.3;
    mouth.mesh = { ...mouth.mesh, vertices: mouth.mesh.vertices.map((v, i) => cents(i % 2 ? line + (v - line) * by : x + w / 2 + (v - x - w / 2) * by)) };
    mouth.turned = turn(mouth, mouth, false, true);
  }
  next.rig = { ...next.rig, faceMotion: true, round: true, ...(m.tilt && next.rig.mouthSlope === undefined && { mouthSlope: cents(Math.tan(m.tilt)) }) };

  // On a tall face a look up and to the side can pull the skin too far. Then the whole head nods a little less.
  const paint: Painted = (p, x, y) => { const t = all.get(p.id); if (!t) return true; const at = (v: number, from: number, size: number, most: number) => clamp(Math.round(((v - from) / size) * most), 0, most - 1); return t.data[(at(y, p.box.y, p.box.h, t.height) * t.width + at(x, p.box.x, p.box.w, t.width)) * 4 + 3] > 40; };
const less = (by: number): Part[] => next.parts.map((p) => (onHead(p) && p.turned?.up && p.turned.down ? { ...p, turned: { ...p.turned, up: { ...p.turned.up, offsets: p.turned.up.offsets.map((v) => cents(v * by)) }, down: { ...p.turned.down, offsets: p.turned.down.offsets.map((v) => cents(v * by)) } } } : p));
  // When even a small nod is too much, it is the turn to the side that pulls, and nodding less would be for nothing.
  const enough = [1, 0.85, 0.72, 0.61, 0.52].find((by) => roundTrip({ ...next, parts: less(by) }, paint).stretch <= MOST);
  if (enough && enough < 1) next.parts = less(enough);
  return { model: next, pictures: all };
}

/**
 * Take a hair clip that is painted on one lock off it, so that the next lock does not slide over it in a turn. `box` is around the clip, in canvas pixels. What is
 * much lighter than the hair there is the clip, with the ink around it.
 */
export function liftClip(model: Model, pictures: Pictures, lock: string, box: Box): { model: Model; pictures: Pictures } {
  const part = model.parts.find((p) => p.id === lock), picture = pictures.get(lock); if (!part || part.role !== "front_hair" || !picture) throw new Error(`There is no front hair called "${lock}"`);
  let n = 0; while (model.parts.some((p) => p.id === `hair_clip${n || ""}`)) n++;
  const { width: w, height: h, data } = picture, s = w / part.box.w, inside = (i: number) => { const x = part.box.x + ((i % w) + 0.5) / s, y = part.box.y + ((Math.floor(i / w) + 0.5) * part.box.h) / h; return x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h; };
  const around: number[] = []; for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 250 && inside(i)) around.push(i);
  const hair = around.length ? light(new Uint8Array(median(data, around)), 0) : 0, clip = distance((i) => data[i * 4 + 3] > 200 && inside(i) && light(data, i * 4) > hair + 55, w, h), id = `hair_clip${n || ""}`, out = emptyCanvas(w, h), ink = 2 * s; let any = false;
  for (let i = 0; i < w * h; i++) if (clip[i] < ink && data[i * 4 + 3]) { any = true; out.data.set(data.subarray(i * 4, i * 4 + 3), i * 4); out.data[i * 4 + 3] = Math.round(data[i * 4 + 3] * clamp((ink - clip[i]) / (0.7 * s))); }
  if (!any) throw new Error(`There is nothing light on ${lock} in that box`);
  const parts = [...model.parts], last = parts.findLastIndex((p) => p.role === "front_hair" && !p.prop && !p.look && !p.id.startsWith("ear_"));
  parts.splice(last + 1, 0, { ...structuredClone(part), id, file: `parts/${id}.png` });
  return { model: { ...model, parts }, pictures: new Map([...pictures, [id, out]]) };
}

/** The pictures to save, by file: those that are not the ones that went in. */
export function newFiles({ parts, outfits }: Model, before: Pictures, after: Pictures): Map<string, Rgba> {
  const files = new Map<string, Rgba>();
  for (const p of [...parts, ...(outfits ?? []).flatMap((o) => Object.values(o.cuts ?? {}).flat())]) for (const [key, file] of [[p.id, p.file], [`${p.id}@left`, p.turned?.left?.file], [`${p.id}@right`, p.turned?.right?.file]] as const) {
    const picture = after.get(key); if (file && picture && picture !== before.get(key)) files.set(file, picture);
  }
  return files;
}
