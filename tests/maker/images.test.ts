import { expect, test } from "vitest";
import sharp from "sharp";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as I from "../../src/images.ts";

const solid = (w: number, h: number, c: number[]): I.Rgba => ({
  width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => c[i % 4]),
});

test("round-trips RGBA through PNG including transparent pixels", async () => {
  const data = Uint8Array.from([10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 255, 1, 2, 3, 255, 4, 5, 6, 128, 7, 8, 9, 0]);
  const back = await I.fromPngBase64(await I.toPngBase64({ width: 3, height: 2, data }));
  expect([back.width, back.height]).toEqual([3, 2]);
  expect([...back.data]).toEqual([...data]);
});

test("encodes a mask as a black and white PNG", async () => {
  const back = await I.fromPngBase64(await I.toPngBase64({ width: 2, height: 1, data: Uint8Array.from([0, 255]) }));
  expect([...back.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
});

test("normalizes a 4000x1000 JPEG file to 2048x512", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "vts-")), "a.jpg");
  await sharp({ create: { width: 4000, height: 1000, channels: 3, background: "red" } }).jpeg().toFile(path);
  const n = await I.normalizeForUpload(await I.loadRgba(path));
  expect([n.width, n.height]).toEqual([2048, 512]);
});

test("applies a phone photo's rotation when loading", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "vts-")), "a.jpg");
  await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } }).withMetadata({ orientation: 6 }).jpeg().toFile(path);
  const n = await I.loadRgba(path);
  expect([n.width, n.height]).toEqual([20, 40]);
});

test("normalizes a small 300x400 image to 512x683", async () => {
  const n = await I.normalizeForUpload(solid(300, 400, [1, 2, 3, 255]));
  expect([n.width, n.height]).toEqual([512, 683]);
});

test("pads an extremely long image so both size limits hold", async () => {
  const n = await I.normalizeForUpload(solid(3000, 100, [1, 2, 3, 255]));
  expect([n.width, n.height]).toEqual([2048, 512]);
  expect(n.data[3]).toBe(0);
});

test("dilate grows a pixel into a block", () => {
  const m = I.emptyMask(9, 9); m.data[4 * 9 + 4] = 255;
  const d = I.dilate(m, 1);
  expect(I.maskArea(d)).toBe(9);
  expect(I.bbox(d)).toEqual({ x: 3, y: 3, w: 3, h: 3 });
});

test("mask set operations", () => {
  const a: I.Mask = { width: 3, height: 1, data: Uint8Array.from([255, 255, 0]) };
  const b: I.Mask = { width: 3, height: 1, data: Uint8Array.from([0, 255, 255]) };
  expect([...I.union(a, b).data]).toEqual([255, 255, 255]);
  expect([...I.intersect(a, b).data]).toEqual([0, 255, 0]);
  expect([...I.subtract(a, b).data]).toEqual([255, 0, 0]);
  expect(I.bbox(I.subtract(a, a))).toBeNull();
});

test("mask operations reject different sizes", () => {
  expect(() => I.union(I.emptyMask(2, 2), I.emptyMask(3, 2))).toThrow(/size/);
});

test("composite blends back to front", () => {
  const blue = solid(1, 1, [0, 0, 255, 255]);
  expect([...I.composite([blue, solid(1, 1, [255, 0, 0, 255])]).data]).toEqual([255, 0, 0, 255]);
  const [r, g, b, a] = I.composite([blue, solid(1, 1, [255, 0, 0, 128])]).data;
  expect(Math.abs(r - 128)).toBeLessThanOrEqual(1);
  expect(g).toBe(0);
  expect(Math.abs(b - 127)).toBeLessThanOrEqual(1);
  expect(a).toBe(255);
});
