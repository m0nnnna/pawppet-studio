import { bbox, dilate, emptyCanvas, maskFromAlpha, type Rgba } from "./images.ts";

/** A separate piece of an image, cropped, with where it came from. */
export type Island = { image: Rgba; x: number; y: number; area: number };

/** Cut an image into its separate visible pieces, in reading order. */
export function sliceAlphaIslands(img: Rgba, opts: { minArea?: number; mergeGap?: number } = {}): Island[] {
  const { minArea = 64, mergeGap = 6 } = opts;
  const { width: w, height: h } = img;
  const alpha = maskFromAlpha(img);
  const grown = dilate(alpha, Math.floor(mergeGap / 2)).data;
  const labels = new Int32Array(w * h);
  const stack: number[] = [];
  const islands: Island[] = [];

  for (let start = 0, label = 0; start < grown.length; start++) {
    if (!grown[start] || labels[start]) continue;
    label++;
    labels[start] = label;
    stack.push(start);
    const own: number[] = [];
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % w, py = (p - px) / w;
      if (alpha.data[p]) {
        own.push(p);
        x0 = Math.min(x0, px); x1 = Math.max(x1, px);
        y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      for (let y = Math.max(0, py - 1); y <= Math.min(h - 1, py + 1); y++)
        for (let x = Math.max(0, px - 1); x <= Math.min(w - 1, px + 1); x++) {
          const q = y * w + x;
          if (grown[q] && !labels[q]) {
            labels[q] = label;
            stack.push(q);
          }
        }
    }
    if (own.length < Math.max(1, minArea)) continue;
    const image = emptyCanvas(x1 - x0 + 1, y1 - y0 + 1);
    for (const p of own) {
      const x = p % w, y = (p - x) / w;
      image.data.set(img.data.subarray(p * 4, p * 4 + 4), ((y - y0) * image.width + x - x0) * 4);
    }
    islands.push({ image, x: x0, y: y0, area: own.length });
  }
  return islands.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Split a paired part (eyes, brows, ears) by image side. Null when it is one joined piece. */
export function splitLeftRight(img: Rgba): { left: Rgba; right: Rgba } | null {
  const islands = sliceAlphaIslands(img, { minArea: 16 });
  const all = bbox(maskFromAlpha(img));
  if (!all || islands.length < 2) return null;
  const middle = all.x + all.w / 2;
  const sides = { left: emptyCanvas(img.width, img.height), right: emptyCanvas(img.width, img.height) };
  const count = { left: 0, right: 0 };
  for (const { image, x, y } of islands) {
    const side = x + image.width / 2 < middle ? "left" : "right";
    count[side]++;
    for (let i = 0; i < image.width * image.height; i++)
      if (image.data[i * 4 + 3]) {
        const at = (y + Math.floor(i / image.width)) * img.width + x + (i % image.width);
        sides[side].data.set(image.data.subarray(i * 4, i * 4 + 4), at * 4);
      }
  }
  return count.left && count.right ? sides : null;
}
