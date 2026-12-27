import { expect, test } from "vitest";
import { sliceAlphaIslands, splitLeftRight } from "../../src/islands.ts";
import { bbox, maskFromAlpha } from "../../src/images.ts";
import { box, rects } from "./helpers.ts";

const RED = [255, 0, 0, 255];

test("finds separate blobs in reading order and drops specks", () => {
  const found = sliceAlphaIslands(rects(200, 100, [box(120, 20, 40, 40), RED], [box(10, 10, 30, 30), RED], [box(80, 80, 4, 4), RED]));
  expect(found.map((i) => [i.x, i.y, i.area])).toEqual([[10, 10, 900], [120, 20, 1600]]);
  expect([found[0].image.width, found[0].image.height]).toEqual([30, 30]);
});

test("keeps pieces that nearly touch together", () => {
  const found = sliceAlphaIslands(rects(100, 60, [box(10, 10, 20, 20), RED], [box(34, 10, 20, 20), RED]));
  expect(found).toHaveLength(1);
  expect(found[0].image.width).toBe(44);
});

test("a cropped blob leaves out a neighbour that reaches into its box", () => {
  // An L shape wrapped around a small square.
  const found = sliceAlphaIslands(rects(120, 120, [box(0, 0, 10, 100), RED], [box(0, 90, 100, 10), RED], [box(50, 20, 20, 20), RED]));
  expect(found.map((i) => i.area)).toEqual([1900, 400]);
  const l = found[0].image;
  expect(l.data[(30 * l.width + 60) * 4 + 3]).toBe(0);
});

test("splits a pair by image side, keeping positions", () => {
  const sides = splitLeftRight(rects(100, 50, [box(10, 10, 20, 20), RED], [box(12, 36, 6, 6), RED], [box(70, 12, 20, 20), RED]))!;
  expect(bbox(maskFromAlpha(sides.left))).toEqual({ x: 10, y: 10, w: 20, h: 32 });
  expect(bbox(maskFromAlpha(sides.right))).toEqual({ x: 70, y: 12, w: 20, h: 20 });
});

test("a single joined blob has no sides", () => {
  expect(splitLeftRight(rects(100, 50, [box(10, 10, 80, 20), RED]))).toBeNull();
});
