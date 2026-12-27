import { bbox, crop, dilate, emptyMask, flatten, intersect, maskFromAlpha, maskFromBox, paste, subtract, union, type Box, type Mask, type Rgba } from "../images.ts";
import type { Part, Role, Turned } from "../model/format.ts";
import { sliceAlphaIslands } from "../islands.ts";
import { gridMesh } from "../model/mesh.ts";
import { measureMotion, type Field } from "./flow.ts";

export type Picture = { part: Part; image: Rgba };
const STAYS: Role[] = ["body", "behind_body", "upper_arm", "forearm", "hand", "prop"];
const WHITE: [number, number, number] = [255, 255, 255];

/** The area around everything that differs between two pictures, with room for the search to look around in. */
function changedArea(a: Rgba, b: Rgba): Box | null {
  const m = emptyMask(a.width, a.height);
  for (let i = 0; i < m.data.length; i++)
    if ([0, 1, 2].some((c) => Math.abs(a.data[i * 4 + c] - b.data[i * 4 + c]) > 40)) m.data[i] = 1;
  const box = bbox(m), pad = Math.round(a.width / 24);
  if (!box) return null;
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
  return { x, y, w: Math.min(a.width, box.x + box.w + pad) - x, h: Math.min(a.height, box.y + box.h + pad) - y };
}

/** Read the motion at any point on the canvas. It is zero outside the measured area. */
function reader(field: Field, area: Box) {
  return (x: number, y: number): [number, number] => {
    const px = x - area.x, py = y - area.y;
    if (px < 0 || py < 0 || px > field.width - 1 || py > field.height - 1) return [0, 0];
    const x0 = Math.min(field.width - 2, Math.floor(px)), y0 = Math.min(field.height - 2, Math.floor(py)), fx = px - x0, fy = py - y0;
    const v = (c: number, r: number, k: number) => field.data[(r * field.width + c) * 2 + k];
    const at = (k: number) => (v(x0, y0, k) * (1 - fx) + v(x0 + 1, y0, k) * fx) * (1 - fy) + (v(x0, y0 + 1, k) * (1 - fx) + v(x0 + 1, y0 + 1, k) * fx) * fy;
    return [at(0), at(1)];
  };
}

type Stroke = { x: number; y: number; half: number };
/** The lowest dark stroke, which for a drawn nose and mouth is the closed mouth: its middle and half its width. */
export function closedMouth({ width, height, data }: Rgba): Stroke | null {
  // Layers can carry specks that are too faint to see, so only solid ink counts.
  const ink = (x: number, y: number) => data[(y * width + x) * 4 + 3] > 100 ? Math.max(0, 150 - data[(y * width + x) * 4 + 1]) : 0;
  let weight = 0, total = 0, left = width, right = 0;
  for (let y = height - 1; y >= 0; y--) {
    let row = 0;
    for (let x = 0; x < width; x++) if (ink(x, y)) { row += ink(x, y); left = Math.min(left, x); right = Math.max(right, x + 1); }
    if (!row && weight) break;
    weight += row;
    total += row * (y + 0.5);
  }
  return weight ? { x: (left + right) / 2, y: Math.round((total / weight) * 10) / 10, half: (right - left) / 2 } : null;
}

type Motion = (x: number, y: number) => [number, number];

/** For every pixel, about how far it is to the nearest one outside the mask. */
function depth({ width: w, height: h, data }: Mask): Float32Array {
  const d = new Float32Array(w * h), slant = Math.SQRT2;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) d[y * w + x] = Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + slant, at(x + 1, y - 1) + slant);
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) if (data[y * w + x]) d[y * w + x] = Math.min(d[y * w + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + slant, at(x - 1, y + 1) + slant);
  return d;
}

/** A short dark line standing free on the skin, about as wide as the closed `mouth`, near a point. Its middle, or null. */
function strokeNear(img: Rgba, { half }: Stroke, [cx, cy]: [number, number]): [number, number] | null {
  const w = img.width, far = Math.round(w * 0.04), x0 = Math.max(0, Math.round(cx - half) - far), y0 = Math.max(0, Math.round(cy) - far);
  const area = { x: x0, y: y0, w: Math.min(w, Math.round(cx + half) + far) - x0, h: Math.min(img.height, Math.round(cy) + far) - y0 };
  if (area.w < 3 || area.h < 3) return null;
  const near = crop(img, area), grey = Array.from({ length: area.w * area.h }, (_, i) => (near.data[i * 4] + near.data[i * 4 + 1] + near.data[i * 4 + 2]) / 3);
  const skin = [...grey].sort((a, b) => a - b)[grey.length >> 1];
  const ink = { ...near, data: near.data.map((v, k) => (k % 4 < 3 ? v : grey[k >> 2] < skin - 35 ? 255 : 0)) };
  // First as one piece. A line that is paler in the middle comes in two, but joining pieces can also join it to the jaw.
  for (const mergeGap of [2, Math.max(2, Math.round(w / 190))]) {
    const lines = sliceAlphaIslands(ink, { minArea: 3, mergeGap })
      .filter(({ image }) => image.width > half * 1.2 && image.width < half * 3.2 && image.height < Math.max(4, w / 90));
    const line = lines.sort((a, b) => Math.abs(a.image.width - 2 * half) - Math.abs(b.image.width - 2 * half))[0];
    if (line) return [x0 + line.x + line.image.width / 2, y0 + line.y + line.image.height / 2];
  }
  return null;
}

/**
 * The mouth is a thin line on bare skin, so the measured motion can miss it by a few pixels, and halfway through a
 * turn there would be two of them. Look for the stroke itself and bend the motion around it to fit. In a posed head it
 * can be further off than that. With the `face` given, it is then looked for as a line.
 */
export function onMouth(motion: Motion, stroke: Stroke, from: Rgba, to: Rgba, face?: Mask): Motion {
  const { x, y, half } = stroke;
  const w = from.width, most = Math.round(w * 0.015), tall = Math.max(2, Math.round(w / 170)), wide = Math.ceil(half + w / 170), [mx, my] = motion(x, y);
  const grey = (img: Rgba, px: number, py: number) => {
    const k = (Math.min(img.height - 1, Math.max(0, Math.round(py))) * w + Math.min(w - 1, Math.max(0, Math.round(px)))) * 4;
    return (img.data[k] + img.data[k + 1] + img.data[k + 2]) / 3;
  };
  const patch = (img: Rgba, dx: number, dy: number) => {
    const values: number[] = [];
    for (let v = -tall; v <= tall; v++) for (let u = -wide; u <= wide; u++) values.push(grey(img, x + u + dx, y + v + dy));
    const mean = values.reduce((a, b) => a + b) / values.length;
    return values.map((n) => n - mean); // the skin may be shaded differently
  };
  const wanted = patch(from, 0, 0), off = (dx: number, dy: number) => patch(to, mx + dx, my + dy).reduce((sum, n, i) => sum + (n - wanted[i]) ** 2, 0);
  const now = off(0, 0);
  let best = now, bx = 0, by = 0, inner: Float32Array | undefined;
  for (let dy = -most; dy <= most; dy++)
    for (let dx = -most; dx <= most; dx++) {
      const o = off(dx, dy);
      if (o < best) [best, bx, by] = [o, dx, dy];
    }
  // Hardly better than bare skin is no match either, however bad the first guess was.
  if (best > now * 0.6 || (face && best > wanted.reduce((sum, n) => sum + n * n, 0) * 0.9)) {
    const found = face && strokeNear(to, stroke, [x + mx, y + my]);
    if (!found) return motion;
    [bx, by] = [found[0] - x - mx, found[1] - y - my];
    inner = depth(face);
  }
  // Over a wider area when it is far, or the skin beside it would fold over.
  const fade = inner ? Math.max(w / 86, Math.hypot(bx, by) * 1.2) : w / 86;
  return (px, py) => {
    const [dx, dy] = motion(px, py), u = Math.max(0, Math.abs(px - x) - half) / fade, v = (py - y) / fade;
    let share = Math.exp(-(u * u + v * v) / 2);
    if (inner) {
      // The jaw has its own place in the drawing, so the bend runs out before it gets there.
      const line = w / 230, room = (qx: number, qy: number) => Math.max(0, inner[Math.min(from.height - 1, Math.max(0, Math.round(qy))) * w + Math.min(w - 1, Math.max(0, Math.round(qx)))] - line);
      share *= Math.min(1, room(px, py) / Math.max(1, room(Math.min(x + half, Math.max(x - half, px)), y)));
    }
    if (!inner) return [dx + bx * share, dy + by * share];
    // A line that was found moves in one piece, whatever the skin around it was measured to do.
    const to: [number, number] = [dx + (mx + bx - dx) * share, dy + (my + by - dy) * share], thick = Math.max(3, w / 230);
    const beside = Math.abs(px - x) > half + 2 || Math.abs(py - y) > thick, tx = px + to[0] - (x + mx + bx), ty = py + to[1] - (y + my + by);
    // Elsewhere, skin that would land on the line is taken from just above or below it, or the line would show twice.
    if (beside && Math.abs(tx) < half + 2 && Math.abs(ty) < thick) to[1] += (ty < 0 ? -thick : thick) - ty;
    return to;
  };
}

/** White connected to the edge of the picture or to one of the `gaps`, so white things inside the drawing do not count. */
function background(img: Rgba, gaps: number[]): Mask {
  const { width: w, height: h, data } = img, m = emptyMask(w, h), queue: number[] = [];
  const visit = (i: number) => {
    if (m.data[i] || Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < 236) return;
    m.data[i] = 1;
    queue.push(i);
  };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  gaps.forEach(visit);
  while (queue.length) {
    const i = queue.pop()!, x = i % w;
    if (x) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  return m;
}

/** The drawing cut free from its white background, with the white taken back out of its soft edges. */
function cutOut(img: Rgba, gaps: number[]): Rgba {
  const { width: w, height: h } = img, data = new Uint8Array(img.data), empty = background(img, gaps), edge = dilate(empty, 2);
  const least = (i: number) => Math.min(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]);
  for (let i = 0; i < edge.data.length; i++) {
    if (!edge.data[i]) continue;
    const x = i % w, y = (i - x) / w;
    let ink = 255;
    for (let py = Math.max(0, y - 2); py <= Math.min(h - 1, y + 2); py++)
      for (let px = Math.max(0, x - 2); px <= Math.min(w - 1, x + 2); px++) ink = Math.min(ink, least(py * w + px));
    const share = ink > 235 ? 0 : Math.min(1, Math.max(0, (250 - least(i)) / (250 - ink)));
    data[i * 4 + 3] = Math.round(share * 255);
    if (share) for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, Math.max(0, Math.round((data[i * 4 + c] - 255 * (1 - share)) / share)));
  }
  return { width: w, height: h, data };
}

/** Features that move by themselves, so a copy of them must not end up on the parts around them. */
const FEATURES: Role[] = ["eye_white", "iris", "lash", "brow", "mouth"];
/** From this alpha on, a part counts as hiding what is behind it. */
const COVERS = 40;
/** How far, in pixels, a drawn outline may reach past the part it belongs to. */
const reach = (width: number) => Math.round(width / 140);

/**
 * Which pixels of each part are the ones you see. Around the eyes, brows and mouth, places where the sheet
 * shows something else than the part does are left out.
 */
function visibleAreas(pictures: Picture[], sheet: Rgba): Map<string, Mask> {
  const { width, height } = sheet, seen = new Map<string, Mask>(), solids = new Map<string, Mask>();
  const whole = new Map(pictures.map(({ part, image }) => [part.id, paste(image, width, height, part.box.x, part.box.y)]));
  let nearFeatures = emptyMask(width, height);
  for (const { part } of pictures) {
    const own = maskFromAlpha(whole.get(part.id)!, COVERS);
    solids.set(part.id, part.clipTo ? intersect(own, solids.get(part.clipTo) ?? own) : own);
    if (FEATURES.includes(part.role)) nearFeatures = union(nearFeatures, maskFromAlpha(whole.get(part.id)!, 40));
  }
  nearFeatures = dilate(nearFeatures, reach(width) * 2);
  // The jaw line may reach past the face, but it belongs to the face and not to the neck under it.
  const face = pictures.find((p) => p.part.role === "face"), nearJaw = face ? dilate(solids.get(face.part.id)!, reach(width)) : nearFeatures;
  let covered = emptyMask(width, height);
  for (const { part } of [...pictures].reverse()) {
    if (part.state) continue;
    const img = whole.get(part.id)!, other = emptyMask(width, height);
    // On the neck only ink counts, so the shadow under the chin stays.
    const zone = part.role === "neck" ? nearJaw : nearFeatures, limit = part.role === "neck" ? 90 : 25;
    if (!FEATURES.includes(part.role))
      for (let i = 0; i < other.data.length; i++)
        if (zone.data[i] && img.data[i * 4 + 3] && [0, 1, 2].some((c) => Math.abs(img.data[i * 4 + c] - sheet.data[i * 4 + c]) > limit)) other.data[i] = 1;
    seen.set(part.id, subtract(maskFromAlpha(img, 1), union(covered, dilate(other, 2))));
    covered = union(covered, solids.get(part.id)!);
  }
  return seen;
}

/** Hand the soft outline of the head, and the empty space just outside it, to the nearest part there. */
function surroundings(pictures: Picture[], width: number, height: number): Map<string, Mask> {
  const outer = pictures.filter((p) => ["ear", "front_hair", "back_hair", "face"].includes(p.part.role)).reverse();
  const shapes = pictures.filter((p) => !p.part.state || p.part.state === "relaxed").map(({ part, image }) => {
    const whole = paste(image, width, height, part.box.x, part.box.y);
    return STAYS.includes(part.role) ? dilate(maskFromAlpha(whole, 1), 2) : maskFromAlpha(whole, 250);
  });
  let taken = shapes.reduce(union);
  const own = new Map(outer.map(({ part, image }) => [part.id, maskFromAlpha(paste(image, width, height, part.box.x, part.box.y), 1)]));
  const given = new Map(outer.map(({ part }) => [part.id, emptyMask(width, height)]));
  for (let r = 0; r <= reach(width); r++)
    for (const { part } of outer) {
      const ring = subtract(intersect(dilate(own.get(part.id)!, r), maskFromBox(width, height, part.box)), taken);
      given.set(part.id, union(given.get(part.id)!, ring));
      taken = union(taken, ring);
    }
  return given;
}

/**
 * Give a head part room for outlines that reach further in a turned drawing, and a mesh on a grid that all head
 * parts share. On grids of their own, neighbours would bend slightly differently and their edges would not meet.
 */
export function withRoom({ part, image }: Picture, width: number, height: number): Picture {
  if (STAYS.includes(part.role)) return { part, image };
  const pad = reach(width), cell = Math.max(2, Math.round(width / 108)), { box } = part;
  const down = (v: number) => Math.max(0, Math.floor((v - pad) / cell) * cell), up = (v: number, most: number) => Math.min(most, Math.ceil((v + pad) / cell) * cell);
  const x = down(box.x), y = down(box.y), roomy = { x, y, w: up(box.x + box.w, width) - x, h: up(box.y + box.h, height) - y };
  return { image: paste(image, roomy.w, roomy.h, box.x - x, box.y - y), part: { ...part, box: roomy, mesh: gridMesh(roomy, cell) } };
}

/**
 * Make the head parts follow drawings of the turned head. In each drawing they all share one measured motion, so
 * they stay together. What you see of a part is painted from the sheet at rest and from the drawing when turned,
 * pulled back to where the part sits at rest. What is hidden keeps its own paint.
 */
export function followDrawings(pictures: Picture[], sheet: Rgba, drawings: [Turned, Rgba][], posed = false): { picture: Picture; turned: Partial<Record<Turned, Rgba>> }[] {
  const { width, height } = sheet, front = flatten(sheet, WHITE);
  const visible = visibleAreas(pictures, front), around = surroundings(pictures, width, height);
  const lips = pictures.find((p) => p.part.role === "mouth"), mouth = lips && closedMouth(paste(lips.image, width, height, lips.part.box.x, lips.part.box.y));
  const bare = pictures.find((p) => p.part.role === "face"), solidFace = posed && bare ? maskFromAlpha(paste(bare.image, width, height, bare.part.box.x, bare.part.box.y), 128) : undefined;
  const results = pictures.map((picture) => ({ picture, turned: {} as Partial<Record<Turned, Rgba>> }));

  /**
   * All parts with what shows of them taken from a whole picture. Where a soft edge lies over another part, the
   * edge gets the colour that makes the two together look like the picture, so its ink is not copied behind it.
   */
  const paint = (source: Uint8Array): Map<string, Rgba> => {
    const painted = new Map<string, Rgba>(), under = new Float32Array(width * height * 4); // premultiplied, 0 to 255
    const shape = new Map<string, Uint8Array>();
    for (const { part, image } of pictures) {
      if (part.state) continue;
      const copy = new Uint8Array(image.data), shows = visible.get(part.id)!.data, outline = around.get(part.id)?.data;
      const stays = STAYS.includes(part.role), alphas = new Uint8Array(width * height), clip = part.clipTo && shape.get(part.clipTo);
      each(part.box, width, (from, to) => {
        const f = from * 4, t = to * 4;
        if (!stays && outline?.[from]) copy.set(source.subarray(f, f + 4), t);
        else if (!stays && copy[t + 3]) {
          copy[t + 3] = Math.min(copy[t + 3], source[f + 3]);
          if (shows[from] && copy[t + 3]) {
            const want = [0, 1, 2].map((c) => (source[f + c] * source[f + 3]) / 255), below = (c: number) => under[f + c];
            // An edge too thin to reach the wanted colour over what lies behind gets a little more solid.
            const need = Math.max(...want.map((w, c) => (w > below(c) ? (w - below(c)) / (255 - below(c)) : below(c) ? (below(c) - w) / below(c) : 0)));
            const a = copy[t + 3] < COVERS ? copy[t + 3] / 255 : Math.min(1, Math.max(copy[t + 3] / 255, need));
            copy[t + 3] = Math.round(a * 255);
            want.forEach((w, c) => (copy[t + c] = Math.min(255, Math.max(0, Math.round((w - (1 - a) * below(c)) / a)))));
          }
        }
        const a = (copy[t + 3] / 255) * (clip ? clip[from] / 255 : 1);
        alphas[from] = copy[t + 3];
        for (let c = 0; c < 4; c++) under[f + c] = under[f + c] * (1 - a) + (c < 3 ? copy[t + c] : 255) * a;
      });
      shape.set(part.id, alphas);
      if (!stays) painted.set(part.id, { ...image, data: copy });
    }
    return painted;
  };

  for (const [side, drawing] of drawings) {
    const flat = flatten(drawing, WHITE), area = changedArea(front, flat);
    if (!area) continue;
    const measured = reader(measureMotion(crop(front, area), crop(flat, area)), area), gaps: number[] = [];
    const motion = mouth ? onMouth(measured, mouth, front, flat, solidFace) : measured;
    // Where the sheet is see-through, white in the drawing is background, even when hair closes it in.
    each(area, width, (at) => {
      if (sheet.data[at * 4 + 3] > 8) return;
      const x = at % width, y = (at - x) / width, [dx, dy] = motion(x, y), tx = Math.round(x + dx), ty = Math.round(y + dy);
      if (tx >= 0 && ty >= 0 && tx < width && ty < height) gaps.push(ty * width + tx);
    });
    const cut = cutOut(flat, gaps);
    const pulled = new Uint8Array(sheet.data); // outside the changed area nothing moved
    for (let y = area.y; y < area.y + area.h; y++)
      for (let x = area.x; x < area.x + area.w; x++) {
        const [dx, dy] = motion(x, y), sx = Math.min(width - 1.001, Math.max(0, x + dx)), sy = Math.min(height - 1.001, Math.max(0, y + dy));
        const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, at = y0 * width + x0, i = (y * width + x) * 4;
        const mix = [0, 0, 0, 0];
        for (const [k, share] of [[at, (1 - fx) * (1 - fy)], [at + 1, fx * (1 - fy)], [at + width, (1 - fx) * fy], [at + width + 1, fx * fy]]) {
          const a = (share * cut.data[k * 4 + 3]) / 255;
          for (let c = 0; c < 3; c++) mix[c] += a * cut.data[k * 4 + c];
          mix[3] += a;
        }
        for (let c = 0; c < 3; c++) pulled[i + c] = mix[3] ? Math.round(mix[c] / mix[3]) : 0;
        pulled[i + 3] = Math.round(mix[3] * 255);
      }
    const painted = paint(pulled);
    for (const { picture: { part }, turned } of results) {
      if (STAYS.includes(part.role)) continue;
      const v = part.mesh.vertices, offsets: number[] = [];
      for (let i = 0; i < v.length; i += 2) offsets.push(...motion(v[i], v[i + 1]).map((n) => Math.round(n * 100) / 100));
      part.turned = { ...part.turned, [side]: { offsets, ...(!part.state && { file: `parts/${part.id}-${side}.png` }) } };
      if (part.state) continue;
      turned[side] = painted.get(part.id)!;
    }
  }
  const atRest = paint(sheet.data);
  for (const { picture } of results) picture.image = atRest.get(picture.part.id) ?? picture.image;
  return results;
}

/** Visit a box with the pixel's place on the canvas and in the box. */
function each(box: Box, width: number, visit: (canvas: number, local: number) => void): void {
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) visit((y + box.y) * width + x + box.x, y * box.w + x);
}
