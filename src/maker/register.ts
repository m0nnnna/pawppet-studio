import { bbox, crop, maskFromAlpha, paste, resizeTo, type Rgba } from "../images.ts";

/** Where a part belongs: resize by `scale`, then put its top-left corner at x, y. */
export type Placement = { scale: number; x: number; y: number; score: number };
/** `plain` means nearly one flat colour, where a good score proves little about position. */
export type Registered = Placement & { plain: boolean };

const COARSE_LONG_SIDE = 256;
const SCALE_STEP = 1.083;
/** Sizes within this factor compete for one place among the rough matches. */
const BAND = 1.4;
const COARSE_SAMPLES = 120;
const FINE_SAMPLES = 1000;
/** How far outside a part's outline to look for its real edge on the canvas. */
const RING = 2;
/** Enough to settle ties between equally good matches, not to overrule a better one. */
const EDGE_WEIGHT = 0.1;

/** The canvas flattened onto mid-gray with a gray border RING wide, three numbers per pixel. */
type Flat = { width: number; height: number; rgb: Float32Array };
function flatten(img: Rgba): Flat {
  const width = img.width + 2 * RING, height = img.height + 2 * RING;
  const rgb = new Float32Array(width * height * 3).fill(128);
  for (let i = 0; i < img.width * img.height; i++) {
    const x = i % img.width, at = (((i - x) / img.width + RING) * width + x + RING) * 3;
    const alpha = img.data[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) rgb[at + c] = img.data[i * 4 + c] * alpha + 128 * (1 - alpha);
  }
  return { width, height, rgb };
}

/**
 * Picked pixels of a part: offsets into the flat canvas, and colours minus their mean. `ring` holds offsets
 * just outside the outline, each with the part's colour just inside it.
 */
type Samples = { at: Int32Array; rgb: Float32Array; norm: number; ring: Int32Array; inner: Float32Array };

/** Which pixels count as the part. See-through parts use a lower bar. */
function solidPixels(part: Rgba): number[] {
  const over = (bar: number) => {
    const found: number[] = [];
    for (let i = 0; i < part.width * part.height; i++) if (part.data[i * 4 + 3] > bar) found.push(i);
    return found;
  };
  const solid = over(200), visible = over(32);
  return solid.length * 10 >= visible.length ? solid : visible;
}

function sample(part: Rgba, canvasWidth: number, limit: number): Samples | null {
  const solid = solidPixels(part);
  if (solid.length < 4) return null;
  const n = Math.min(limit, solid.length);
  const at = new Int32Array(n), rgb = new Float32Array(n * 3);
  let sum = 0;
  for (let k = 0; k < n; k++) {
    // The golden ratio spreads picks evenly without lining up with stripes in the art.
    const pick = n === solid.length ? k : Math.floor(((k * 0.6180339887498949) % 1) * solid.length);
    const p = solid[pick], x = p % part.width;
    at[k] = (((p - x) / part.width) * canvasWidth + x) * 3;
    for (let c = 0; c < 3; c++) sum += rgb[k * 3 + c] = part.data[p * 4 + c];
  }
  const mean = sum / rgb.length;
  let norm = 0;
  for (let i = 0; i < rgb.length; i++) norm += (rgb[i] -= mean) ** 2;

  const inside = new Uint8Array(part.width * part.height);
  for (const p of solid) inside[p] = 1;
  const edge: [number, number][] = [];
  for (const p of solid) {
    const x = p % part.width, y = (p - x) / part.width;
    for (const [dx, dy] of [[RING, 0], [-RING, 0], [0, RING], [0, -RING]]) {
      const ox = x + dx, oy = y + dy;
      const within = ox >= 0 && oy >= 0 && ox < part.width && oy < part.height;
      if (!within || !inside[oy * part.width + ox]) edge.push([(oy * canvasWidth + ox) * 3, p]);
    }
  }
  const count = Math.min(edge.length, limit >> 2);
  const ring = new Int32Array(count), inner = new Float32Array(count * 3);
  for (let k = 0; k < count; k++) {
    const [offset, p] = edge[Math.floor((k * edge.length) / count)];
    ring[k] = offset;
    for (let c = 0; c < 3; c++) inner[k * 3 + c] = part.data[p * 4 + c];
  }
  return { at, rgb, norm, ring, inner };
}

/** From 0 to 1, how clearly the canvas changes colour just outside the part's outline. */
function edgeContrast({ rgb: canvas }: Flat, { ring, inner }: Samples, origin: number): number {
  let sum = 0;
  for (let k = 0, i = 0; k < ring.length; k++, i += 3) {
    const p = origin + ring[k];
    const diff = Math.max(Math.abs(canvas[p] - inner[i]), Math.abs(canvas[p + 1] - inner[i + 1]), Math.abs(canvas[p + 2] - inner[i + 2]));
    sum += Math.min(1, diff / 60);
  }
  return ring.length ? sum / ring.length : 0;
}

function isPlain(part: Rgba): boolean {
  const solid = solidPixels(part);
  for (let c = 0; c < 3; c++) {
    let sum = 0, squares = 0;
    for (const p of solid) {
      const v = part.data[p * 4 + c];
      sum += v;
      squares += v * v;
    }
    if (squares / solid.length - (sum / solid.length) ** 2 > 15 ** 2) return false;
  }
  return true;
}

/** Normalized cross-correlation over the part's own pixels, in [-1, 1]. */
function correlate({ rgb: canvas }: Flat, { at, rgb, norm }: Samples, origin: number): number {
  let sum = 0, squares = 0, cross = 0;
  for (let k = 0, i = 0; k < at.length; k++, i += 3) {
    const p = origin + at[k];
    const r = canvas[p], g = canvas[p + 1], b = canvas[p + 2];
    sum += r + g + b;
    squares += r * r + g * g + b * b;
    cross += r * rgb[i] + g * rgb[i + 1] + b * rgb[i + 2];
  }
  const variance = (squares - (sum * sum) / rgb.length) * norm;
  return variance > 1e-3 ? cross / Math.sqrt(variance) : 0;
}

type Ranked = Placement & { rank: number };
type Range = { x0: number; x1: number; y0: number; y1: number };

async function searchAt(canvas: Flat, part: Rgba, scale: number, limit: number, range: Range): Promise<Ranked | null> {
  const w = Math.max(1, Math.round(part.width * scale)), h = Math.max(1, Math.round(part.height * scale));
  const s = sample(await resizeTo(part, w, h), canvas.width, limit);
  if (!s) return null;
  let best: Ranked | null = null;
  for (let y = Math.max(0, range.y0); y <= Math.min(canvas.height - 2 * RING - h, range.y1); y++)
    for (let x = Math.max(0, range.x0); x <= Math.min(canvas.width - 2 * RING - w, range.x1); x++) {
      const origin = ((y + RING) * canvas.width + x + RING) * 3;
      const score = correlate(canvas, s, origin);
      if (best && score + EDGE_WEIGHT <= best.rank) continue;
      const rank = score + EDGE_WEIGHT * edgeContrast(canvas, s, origin);
      if (!best || rank > best.rank) best = { scale, x, y, score, rank };
    }
  return best;
}

/**
 * Find where a cutout sits on the canvas: a rough search over sizes and positions
 * on a small copy, then a precise one around the best match in each range of sizes. Tiny sizes match
 * by chance in many places, so they must not crowd out the larger ones.
 */
export async function registerToCanvas(
  part: Rgba,
  canvas: Rgba,
  opts: { searchBox?: { x: number; y: number; w: number; h: number }; scales?: [number, number] } = {},
): Promise<Registered> {
  const visible = bbox(maskFromAlpha(part));
  if (!visible) throw new Error("Cannot place an empty part");
  const cut = crop(part, visible);
  const [min, max] = opts.scales ?? [0.4, 2.5];
  const area = opts.searchBox ?? { x: 0, y: 0, w: canvas.width, h: canvas.height };

  const k = Math.max(1, Math.max(canvas.width, canvas.height) / COARSE_LONG_SIDE);
  const full = flatten(canvas);
  const small = flatten(await resizeTo(canvas, Math.round(canvas.width / k), Math.round(canvas.height / k)));
  const steps = Math.max(1, Math.ceil(Math.log(max / min) / Math.log(SCALE_STEP)));
  const rough: Ranked[] = [];
  for (let i = 0; i <= steps; i++) {
    const scale = min * (max / min) ** (i / steps);
    const right = (area.x + area.w - cut.width * scale) / k, bottom = (area.y + area.h - cut.height * scale) / k;
    const found = await searchAt(small, cut, scale / k, COARSE_SAMPLES, {
      x0: Math.floor(area.x / k), y0: Math.floor(area.y / k), x1: Math.ceil(right), y1: Math.ceil(bottom),
    });
    if (found) rough.push({ ...found, scale });
  }
  const bands = new Map<number, Ranked[]>();
  for (const r of rough) {
    const band = Math.floor(Math.log(r.scale / min) / Math.log(BAND) + 1e-9);
    bands.set(band, [...(bands.get(band) ?? []), r]);
  }
  const perBand = bands.size > 3 ? 1 : 2;
  const shortlist = [...bands.values()].flatMap((b) => b.sort((x, y) => y.rank - x.rank).slice(0, perBand));

  let best: Ranked | null = null;
  const slack = Math.ceil(2 * k);
  for (const r of shortlist)
    for (let pct = -4; pct <= 4; pct++) {
      const x = Math.round(r.x * k), y = Math.round(r.y * k);
      const found = await searchAt(full, cut, r.scale * (1 + pct / 100), FINE_SAMPLES, {
        x0: x - slack, x1: x + slack, y0: y - slack, y1: y + slack,
      });
      if (found && (!best || found.rank > best.rank)) best = found;
    }
  if (!best) throw new Error("The part does not fit on the canvas at any size tried");
  const { scale, score, x, y } = best;
  return { scale, score, x: x - visible.x * scale, y: y - visible.y * scale, plain: isPlain(cut) };
}

export async function placeOnCanvas(part: Rgba, p: Placement, width: number, height: number): Promise<Rgba> {
  const w = Math.max(1, Math.round(part.width * p.scale)), h = Math.max(1, Math.round(part.height * p.scale));
  return paste(await resizeTo(part, w, h), width, height, Math.round(p.x), Math.round(p.y));
}
