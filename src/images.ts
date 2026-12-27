import sharp from "sharp";
import { mkdir, open } from "node:fs/promises";
import { dirname } from "node:path";

/** RGBA pixels, 4 bytes each, not premultiplied. */
export type Rgba = { width: number; height: number; data: Uint8Array };
/** One byte per pixel, 0 or 255. */
export type Mask = { width: number; height: number; data: Uint8Array };
export type Box = { x: number; y: number; w: number; h: number };

const MAX_LONG_SIDE = 2048;
const MIN_SHORT_SIDE = 512;

export const isMask = (img: Rgba | Mask): img is Mask => img.data.length === img.width * img.height;
export const emptyCanvas = (width: number, height: number): Rgba => ({ width, height, data: new Uint8Array(width * height * 4) });
export const emptyMask = (width: number, height: number): Mask => ({ width, height, data: new Uint8Array(width * height) });

const toSharp = (img: Rgba | Mask) =>
  sharp(img.data, { raw: { width: img.width, height: img.height, channels: isMask(img) ? 1 : 4 }, limitInputPixels: false });

export async function decodeImage(input: string | Buffer): Promise<Rgba> {
  const { data, info } = await sharp(input).rotate().toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

export const loadRgba = (path: string): Promise<Rgba> => decodeImage(path);

export async function saveRgba(img: Rgba | Mask, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await toSharp(img).png().toFile(path);
}

export const toPngBase64 = async (img: Rgba | Mask): Promise<string> => (await toSharp(img).png().toBuffer()).toString("base64");
export const fromPngBase64 = (b64: string): Promise<Rgba> => decodeImage(Buffer.from(b64, "base64"));

export async function resizeTo(img: Rgba, width: number, height: number): Promise<Rgba> {
  if (img.width === width && img.height === height) return img;
  const data = await toSharp(img).resize(width, height, { fit: "fill" }).raw().toBuffer();
  return { width, height, data: new Uint8Array(data) };
}

/** Fit a reference image inside the API's limits, padding only when it is too thin to scale. */
export async function normalizeForUpload(img: Rgba): Promise<Rgba> {
  const long = Math.max(img.width, img.height);
  const short = Math.min(img.width, img.height);
  const scale = Math.min(MAX_LONG_SIDE / long, Math.max(1, MIN_SHORT_SIDE / short));
  const size = (n: number) => Math.max(1, Math.round(n * scale));
  const scaled = await resizeTo(img, size(img.width), size(img.height));
  if (Math.min(scaled.width, scaled.height) >= MIN_SHORT_SIDE) return scaled;
  const width = Math.max(scaled.width, MIN_SHORT_SIDE);
  const height = Math.max(scaled.height, MIN_SHORT_SIDE);
  return paste(scaled, width, height, (width - scaled.width) >> 1, (height - scaled.height) >> 1);
}

/** Copy an image onto an empty canvas, clipping whatever falls outside. */
export function paste(img: Rgba, width: number, height: number, x: number, y: number): Rgba {
  const out = emptyCanvas(width, height);
  const x0 = Math.max(0, x), x1 = Math.min(width, x + img.width);
  if (x1 <= x0) return out;
  for (let row = Math.max(0, y); row < Math.min(height, y + img.height); row++) {
    const from = ((row - y) * img.width + x0 - x) * 4;
    out.data.set(img.data.subarray(from, from + (x1 - x0) * 4), (row * width + x0) * 4);
  }
  return out;
}

export function maskFromAlpha(img: Rgba, threshold = 8): Mask {
  const m = emptyMask(img.width, img.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = img.data[i * 4 + 3] > threshold ? 255 : 0;
  return m;
}

export function maskFromBox(width: number, height: number, box: Box): Mask {
  const m = emptyMask(width, height);
  const x0 = Math.max(0, Math.round(box.x)), x1 = Math.min(width, Math.round(box.x + box.w));
  for (let y = Math.max(0, Math.round(box.y)); y < Math.min(height, Math.round(box.y + box.h)); y++)
    if (x1 > x0) m.data.fill(255, y * width + x0, y * width + x1);
  return m;
}

/** Drop the leftover colour that image models leave under fully see-through pixels. */
export function clearHidden(img: Rgba): Rgba {
  const data = new Uint8Array(img.data);
  for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data.fill(0, i, i + 3);
  return { ...img, data };
}

/** Put an image on a solid background. */
export const flatten = (img: Rgba, [r, g, b]: [number, number, number]): Rgba =>
  composite([{ ...img, data: Uint8Array.from({ length: img.data.length }, (_, i) => [r, g, b, 255][i % 4]) }, img]);

/** Keep only the pixels inside the mask. */
export function applyMask(img: Rgba, m: Mask): Rgba {
  sameSize(img, m);
  const data = new Uint8Array(img.data);
  for (let i = 0; i < m.data.length; i++) if (!m.data[i]) data.fill(0, i * 4, i * 4 + 4);
  return { ...img, data };
}

/** Grow a mask by a square of `px` in every direction, one axis at a time. */
export function dilate(m: Mask, px: number): Mask {
  if (px <= 0) return m;
  const { width: w, height: h } = m;
  const sweep = (src: Uint8Array, lines: number, length: number, lineStep: number, step: number) => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < lines; l++) {
      let filledTo = 0;
      for (let i = 0; i < length; i++) {
        if (!src[l * lineStep + i * step]) continue;
        const end = Math.min(length, i + px + 1);
        for (let j = Math.max(filledTo, i - px); j < end; j++) out[l * lineStep + j * step] = 255;
        filledTo = end;
      }
    }
    return out;
  };
  return { width: w, height: h, data: sweep(sweep(m.data, h, w, w, 1), w, h, 1, w) };
}

function sameSize(a: { width: number; height: number }, b: { width: number; height: number }) {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error(`Image size mismatch: ${a.width}x${a.height} and ${b.width}x${b.height}`);
}

function combine(a: Mask, b: Mask, keep: (a: number, b: number) => unknown): Mask {
  sameSize(a, b);
  return { ...a, data: a.data.map((v, i) => (keep(v, b.data[i]) ? 255 : 0)) };
}
export const union = (a: Mask, b: Mask): Mask => combine(a, b, (x, y) => x || y);
export const intersect = (a: Mask, b: Mask): Mask => combine(a, b, (x, y) => x && y);
export const subtract = (a: Mask, b: Mask): Mask => combine(a, b, (x, y) => x && !y);

export function maskArea(m: Mask): number {
  let n = 0;
  for (const v of m.data) if (v) n++;
  return n;
}

export function bbox(m: Mask): Box | null {
  let x0 = m.width, y0 = m.height, x1 = -1, y1 = -1;
  for (let y = 0; y < m.height; y++)
    for (let x = 0; x < m.width; x++)
      if (m.data[y * m.width + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function crop(img: Rgba, box: Box): Rgba {
  return paste(img, box.w, box.h, -box.x, -box.y);
}

/** Stack layers from back to front. */
export function composite(layers: Rgba[]): Rgba {
  if (!layers.length) throw new Error("Nothing to composite");
  const out = { ...layers[0], data: new Uint8Array(layers[0].data) };
  for (const top of layers.slice(1)) {
    sameSize(out, top);
    for (let i = 0; i < top.data.length; i += 4) {
      const ta = top.data[i + 3] / 255;
      if (!ta) continue;
      const ba = (out.data[i + 3] / 255) * (1 - ta);
      const a = ta + ba;
      for (let c = 0; c < 3; c++) out.data[i + c] = Math.round((top.data[i + c] * ta + out.data[i + c] * ba) / a);
      out.data[i + 3] = Math.round(a * 255);
    }
  }
  return out;
}

/** How many pixels a PNG file has, from its first bytes. 0 when there is no such file. */
export async function pixelsOf(path: string): Promise<number> {
  const file = await open(path).catch(() => null);
  if (!file) return 0;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(24), 0, 24, 0);
    return bytesRead < 24 ? 0 : buffer.readUInt32BE(16) * buffer.readUInt32BE(20);
  } finally {
    await file.close();
  }
}
