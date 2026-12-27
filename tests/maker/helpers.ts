import { crop, emptyCanvas, toPngBase64, type Box, type Rgba } from "../../src/images.ts";

export function drawRect(img: Rgba, b: Box, c: number[]): Rgba {
  for (let y = b.y; y < b.y + b.h; y++)
    for (let x = b.x; x < b.x + b.w; x++) img.data.set(c, (y * img.width + x) * 4);
  return img;
}
export const rects = (w: number, h: number, ...items: [Box, number[]][]): Rgba =>
  items.reduce((img, [b, c]) => drawRect(img, b, c), emptyCanvas(w, h));
export const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

/** Repeatable pseudo-random numbers in [0, 1). */
export function rng(seed: number): () => number {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export const pngFile = async (img: Rgba) => Buffer.from(await toPngBase64(img), "base64");
export const pngFiles = (imgs: Rgba[]) => Promise.all(imgs.map(pngFile));

/** A gradient-and-stripes ellipse at (150,200), 120x90, on a busy 512x512 canvas. */
export function scene(): Rgba {
  const c = emptyCanvas(512, 512);
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const inside = ((x - 210) / 60) ** 2 + ((y - 245) / 45) ** 2 <= 1;
      c.data.set(
        inside ? [(x - 150) * 2, (y - 200) * 2.5, Math.floor((x + y) / 12) % 2 ? 220 : 40, 255]
               : [120 + 40 * Math.sin(x / 40), 120 + 40 * Math.cos(y / 30), 130, 255],
        (y * 512 + x) * 4);
    }
  return c;
}
export function cutout(): Rgba {
  const p = crop(scene(), box(150, 200, 120, 90));
  for (let y = 0; y < 90; y++)
    for (let x = 0; x < 120; x++)
      if (((x - 60) / 60) ** 2 + ((y - 45) / 45) ** 2 > 1) p.data[(y * 120 + x) * 4 + 3] = 0;
  return p;
}
