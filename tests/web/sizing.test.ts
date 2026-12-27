import { expect, test } from "vitest";
import { drag, FITS, place, readView, zoom } from "../../web/sizing.ts";

const tall = { width: 300, height: 400 }, wide = { width: 1600, height: 1000 }, box = { width: 1000, height: 800 };

test("at 100% the character fits the window and stands on its lower edge", () => {
  expect(place(FITS, tall, box)).toEqual({ width: 600, height: 800, left: 200, top: 0 });
  expect(place(FITS, wide, box)).toEqual({ width: 1000, height: 625, left: 0, top: 175 });
});

test("a larger size makes it larger in the same window, and the head stays in view", () => {
  const at = place(zoom(FITS, 2, tall, box), tall, box);
  expect(at).toMatchObject({ width: 1200, height: 1600 });
  expect(at.left).toBeCloseTo(-100);
  expect(at.top).toBeCloseTo(0);
});

test("a smaller size stands on the lower edge, also after it was larger", () => {
  const at = place(zoom(zoom(FITS, 2, tall, box), 0.5, tall, box), tall, box);
  expect(at.height).toBe(400);
  expect(at.top).toBeCloseTo(400);
});

test("the wheel keeps what is under the mouse where it is", () => {
  const mouse = { x: 450, y: 300 }, before = place(FITS, tall, box), after = place(zoom(FITS, 2, tall, box, mouse), tall, box);
  expect((mouse.x - after.left) / after.width).toBeCloseTo((mouse.x - before.left) / before.width);
  expect((mouse.y - after.top) / after.height).toBeCloseTo((mouse.y - before.top) / before.height);
});

test("dragging moves it, but never out of the window", () => {
  const big = zoom(FITS, 2, tall, box), from = place(big, tall, box), to = place(drag(big, 40, -100, tall, box), tall, box);
  expect(to.left - from.left).toBeCloseTo(40);
  expect(to.top - from.top).toBeCloseTo(-100);
  const far = place(drag(big, 9999, 9999, tall, box), tall, box);
  expect([far.left, far.top]).toEqual([0, 0]);
});

test("the size has limits, and it keeps its size and place when the window changes", () => {
  expect(zoom(FITS, 99, tall, box).size).toBe(4);
  expect(zoom(FITS, 0, tall, box).size).toBe(0.5);
  const at = place(zoom(FITS, 2, tall, box), tall, { width: 500, height: 400 });
  expect(at.width).toBe(600);
  expect(at.top).toBeCloseTo(0);
});

test("a saved size comes back, and a broken one counts as 100%", () => {
  const big = zoom(FITS, 2, tall, box);
  expect(readView(JSON.stringify(big))).toEqual(big);
  for (const bad of ["", "nonsense", "null", "{}", '{"size":"2","x":0,"y":0}']) expect(readView(bad)).toEqual(FITS);
  expect(readView('{"size":50,"x":0,"y":0}').size).toBe(4);
});
