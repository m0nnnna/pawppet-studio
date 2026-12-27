import { applyMask, bbox, composite, dilate, emptyCanvas, emptyMask, intersect, maskArea, maskFromAlpha, paste, subtract, union, type Mask, type Rgba } from "../images.ts";
import { sliceAlphaIslands, splitLeftRight } from "../islands.ts";

// Google does not split every character the same way. These repairs bring its parts into the shape the rig expects.

const brightest = ({ data }: Rgba, i: number) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
const INK = 90;

/**
 * Sometimes the face comes with a piece of neck below the jaw line. It would turn along with the head, and the chin would
 * have no edge. Take it off, and give it back as a neck that also goes on behind the chin. Null when there is none.
 */
export function withoutNeck(face: Rgba): { face: Rgba; neck: Rgba } | null {
  const { width: w, height: h } = face, box = bbox(maskFromAlpha(face, 128));
  if (!box) return null;
  const below = emptyMask(w, h), queue: number[] = [];
  const visit = (i: number) => {
    if (below.data[i] || face.data[i * 4 + 3] <= 128 || brightest(face, i) < INK) return;
    below.data[i] = 1;
    queue.push(i);
  };
  for (let x = box.x; x < box.x + box.w; x++) visit((box.y + box.h - 1) * w + x);
  while (queue.length) {
    const i = queue.pop()!, x = i % w;
    if (x) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  // Without a jaw line in between, it runs on into the face. A few pixels are the soft edge of the jaw line itself.
  const share = maskArea(below) / maskArea(maskFromAlpha(face, 128)), found = bbox(below);
  if (!found || share > 0.3 || share < 0.005) return null;

  const top = (x: number) => { for (let y = found.y; y < h; y++) if (below.data[y * w + x]) return y; return h; };
  const only = { ...face, data: new Uint8Array(face.data) }, neck = emptyCanvas(w, h), beside = Math.round(w / 70), behind = Math.round(w * 0.07);
  for (let x = Math.max(0, found.x - beside); x < Math.min(w, found.x + found.w + beside); x++) {
    const inside = Math.min(found.x + found.w - 2, Math.max(found.x + 1, x)), from = top(inside);
    for (let y = from; y < h; y++) {
      const i = (y * w + x) * 4;
      neck.data.set(face.data.subarray(i, i + 4), i);
      only.data[i + 3] = 0;
    }
    const start = Math.min(h - 1, from + 3), k = (start * w + x) * 4;
    for (let y = Math.max(0, from - behind); y < start; y++) neck.data.set(face.data.subarray(k, k + 4), (y * w + x) * 4);
  }
  return { face: only, neck };
}

/**
 * The clothes sometimes come without a pendant that hangs over them, and then hide the one on the neck part. Open them
 * there, but only where the neck part goes on well past the opening, so no gap shows when it moves. Differences along the
 * edge of the clothes are left alone: that is where the neck meets them.
 */
export function uncover(body: Rgba, neck: Rgba, sheet: Rgba): Rgba {
  const { width: w, height: h } = body, solid = maskFromAlpha(body, 128), hidden = emptyMask(w, h);
  const off = (img: Rgba, i: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(img.data[i * 4 + c] - sheet.data[i * 4 + c])));
  for (let i = 0; i < hidden.data.length; i++)
    if (solid.data[i] && neck.data[i * 4 + 3] > 200 && sheet.data[i * 4 + 3] > 200 && off(body, i) > 50 && off(neck, i) < 30) hidden.data[i] = 1;
  const outside = emptyMask(w, h);
  for (let i = 0; i < outside.data.length; i++) outside.data[i] = solid.data[i] ? 0 : 1;
  const nearEdge = dilate(outside, Math.round(w / 70)), found = emptyMask(w, h), seen = new Uint8Array(w * h);
  for (let first = 0; first < w * h; first++) {
    if (!hidden.data[first] || seen[first]) continue;
    const piece = [first];
    seen[first] = 1;
    for (let n = 0; n < piece.length; n++)
      for (const next of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1].map((d) => piece[n] + d))
        if (hidden.data[next] && !seen[next]) { seen[next] = 1; piece.push(next); }
    if (piece.filter((i) => !nearEdge.data[i]).length >= (w / 100) ** 2) for (const i of piece) found.data[i] = 1;
  }
  if (!maskArea(found)) return body;
  const room = Math.round(w / 110), bare = emptyMask(w, h), open = dilate(found, room);
  for (let i = 0; i < bare.data.length; i++) bare.data[i] = neck.data[i * 4 + 3] > 200 ? 0 : 1;
  const unsafe = dilate(bare, room);
  for (let i = 0; i < open.data.length; i++) if (unsafe.data[i] || off(neck, i) >= 30) open.data[i] = 0;
  return maskArea(open) ? applyMask(body, subtract(maskFromAlpha(body, 1), open)) : body;
}

/** Averages over a square, by running sums, first along the rows and then along the columns. */
function blurred(field: Float32Array, w: number, h: number, r: number): Float32Array {
  let from = field;
  for (const [step, line, lines, count] of [[1, w, h, w], [w, 1, w, h]] as const) {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      const start = l * line;
      let sum = 0;
      for (let n = -r; n < count; n++) {
        if (n + r < count) sum += from[start + (n + r) * step];
        if (n - r - 1 >= 0) sum -= from[start + (n - r - 1) * step];
        if (n >= 0) to[start + n * step] = sum / (2 * r + 1);
      }
    }
    from = to;
  }
  return from;
}

/**
 * How the skin of the drawn head differs from the bare face, which Google often paints paler. It is smooth, and guessed
 * from the skin around them under the `features`, so nothing of those is copied.
 */
export function blushOf(face: Rgba, head: Rgba, features: Rgba[]): Float32Array[] {
  const { width: w, height: h } = face, hidden = dilate(features.map((f) => maskFromAlpha(f, 8)).reduce(union, emptyMask(w, h)), Math.round(w / 110));
  const known = new Float32Array(w * h), differs = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let i = 0; i < w * h; i++) {
    if (hidden.data[i] || face.data[i * 4 + 3] < 250 || head.data[i * 4 + 3] < 250 || brightest(face, i) < 150 || brightest(head, i) < 150) continue;
    known[i] = 1;
    differs.forEach((d, c) => (d[i] = head.data[i * 4 + c] - face.data[i * 4 + c]));
  }
  // Close by where there is skin, and from further away where there is none.
  const smooth = (field: Float32Array, r: number) => blurred(blurred(field, w, h, r), w, h, r), near = Math.round(w / 90), far = Math.round(w / 18);
  const [nearSkin, farSkin] = [smooth(known, near), smooth(known, far)];
  return differs.map((d) => {
    const [close, wide] = [smooth(d, near), smooth(d, far)];
    return close.map((v, i) => (v + wide[i] * 0.05) / Math.max(1e-4, nearSkin[i] + farSkin[i] * 0.05));
  });
}

export function tinted(img: Rgba, blush: Float32Array[]): Rgba {
  const data = new Uint8Array(img.data);
  for (let i = 0; i < data.length / 4; i++)
    if (data[i * 4 + 3]) blush.forEach((b, c) => (data[i * 4 + c] = Math.min(255, Math.max(0, Math.round(data[i * 4 + c] + b[i])))));
  return { ...img, data };
}

/** The neck with what came along with the face behind it. */
export const joinNeck = (fromFace: Rgba, neck: Rgba): Rgba => composite([fromFace, neck]);

/** Of each side, the largest piece and what reaches as high. A human ear sits lower than an animal ear. */
function withoutLowEars(ears: Rgba): Rgba {
  const sides = splitLeftRight(ears), { width, height } = ears;
  if (!sides) return ears;
  return composite([sides.left, sides.right].flatMap((side) => {
    const pieces = sliceAlphaIslands(side, { minArea: 16 }), main = pieces.reduce((a, b) => (b.area > a.area ? b : a));
    return pieces.filter((p) => p.y < main.y + main.image.height).map((p) => paste(p.image, width, height, p.x, p.y));
  }));
}

type PosedHead = { sheet: Rgba; face: Rgba; /** Eyes, brows, nose and mouth. */ features: Rgba[]; /** Animal ears, on top of the hair. */ ears: Rgba | null; /** They stay where they are, but are no hair. */ humanEars?: Rgba | null; /** The screen in front. */ prop?: Rgba | null; front: Rgba; /** As it was split off, and with what was painted in. */ back: Rgba; filledBack: Rgba; /** Clothes, neck and tail, which some hair hangs over. */ over: Rgba[] };

/**
 * In a turned and tilted head Google leaves out hair and ornaments, and the bare skull shows. They are all in the person's
 * own picture, so they are taken from there and become part of the front hair.
 */
export function posedHead({ sheet, face, features, ears: allEars, humanEars, prop, front, back, filledBack, over }: PosedHead): { front: Rgba; back: Rgba; ears: Rgba | null } {
  const { width: w, height: h } = sheet, size = w * h, fine = Math.max(1, Math.round(w / 500));
  const solid = (img: Rgba, i: number) => img.data[i * 4 + 3] > 128;
  const off = (img: Rgba, i: number) => (solid(img, i) ? Math.max(...[0, 1, 2].map((c) => Math.abs(img.data[i * 4 + c] - sheet.data[i * 4 + c]))) : 255);
  const mask = (yes: (i: number) => boolean): Mask => { const m = emptyMask(w, h); for (let i = 0; i < size; i++) m.data[i] = yes(i) ? 1 : 0; return m; };

  // Where the front hair lies over the root of an ear in the picture, the ear has to give way.
  const whole = allEars ? withoutLowEars(allEars) : emptyCanvas(w, h), EAR = 40;
  const root = opened(mask((i) => solid(whole, i) && off(whole, i) > EAR && off(front, i) < EAR), fine);
  const covered = intersect(dilate(root, fine + 1), mask((i) => off(front, i) < EAR && off(whole, i) > EAR / 2));
  const ears = applyMask(whole, subtract(maskFromAlpha(whole, 1), covered));

  const clothes = over.map((o) => maskFromAlpha(o, 128)).reduce(union, emptyMask(w, h)), skin = maskFromAlpha(face, 128);
  const near = dilate(features.map((f) => maskFromAlpha(f, 8)).reduce(union, emptyMask(w, h)), Math.round(w / 60));
  const others = dilate([prop, humanEars].map((o) => (o ? maskFromAlpha(o, 8) : emptyMask(w, h))).reduce(union), fine * 2);
  const reach = bbox([front, back, ears].map((p) => maskFromAlpha(p, 128)).reduce(union))!, room = Math.round(w / 12);
  const inReach = (i: number) => { const x = i % w, y = (i - x) / w; return x >= reach.x - room && x < reach.x + reach.w + room && y < reach.y + reach.h + fine; };
  const missing = mask((i) => {
    if (!solid(sheet, i) || solid(ears, i) || solid(front, i) || near.data[i] || others.data[i] || !inReach(i)) return false;
    // On the clothes only what is known to be hair counts.
    if (skin.data[i]) return off(face, i) > 40;
    if (clothes.data[i]) return off(back, i) < 30 && over.every((o) => off(o, i) > 40);
    return off(back, i) > 40;
  });
  const large = (w / 90) ** 2, found = emptyMask(w, h);
  for (const { image, x, y } of sliceAlphaIslands(applyMask(sheet, opened(missing, fine)), { minArea: large, mergeGap: 0 }))
    found.data.set(union(found, maskFromAlpha(paste(image, w, h, x, y), 1)).data);
  // A little further, to meet the hair next to it, but not into an ear, whose outline would stay behind when it moves.
  const spread = intersect(dilate(found, fine + 2), mask((i) => sheet.data[i * 4 + 3] > 0 && !solid(ears, i) && !near.data[i] && !others.data[i] && (!clothes.data[i] || off(back, i) < 60)));
  // Slivers of skull along the ears and the hair are too thin to be found by themselves.
  const slivers = intersect(dilate(union(found, maskFromAlpha(ears, 1)), fine + 4), mask((i) => skin.data[i] === 1 && !near.data[i] && !others.data[i] && solid(sheet, i) && !solid(ears, i) && !solid(front, i) && off(face, i) > 40));
  const underEars = intersect(intersect(maskFromAlpha(ears, 1), skin), maskFromAlpha(filledBack, 128));
  const behindHead = [face, front, ears].map((p) => maskFromAlpha(p, 128)).reduce(union);
  return {
    ears: allEars && ears,
    front: composite([applyMask(filledBack, underEars), softly(sheet, union(spread, slivers)), front]),
    back: composite([applyMask(filledBack, behindHead), back]),
  };
}

/** Cut out along a mask, with its steps smoothed out and a soft edge. */
function softly(img: Rgba, m: Mask): Rgba {
  const { width: w, height: h } = img, smooth = (f: Float32Array) => blurred(f, w, h, Math.max(1, Math.round(w / 500))), data = new Uint8Array(img.data);
  const share = smooth(smooth(Float32Array.from(m.data, (v) => (v ? 1 : 0))));
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = Math.round(data[i * 4 + 3] * Math.min(1, Math.max(0, (share[i] - 0.3) / 0.4)));
  return { ...img, data };
}

/** Without specks and hairlines thinner than about twice `px`. */
function opened(m: Mask, px: number): Mask {
  const outside: Mask = { ...m, data: m.data.map((v) => (v ? 0 : 1)) }, core = subtract(m, dilate(outside, px));
  return intersect(dilate(core, px + 1), m);
}
