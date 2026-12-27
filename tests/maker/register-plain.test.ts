import { expect, test } from "vitest";
import { resizeTo } from "../../src/images.ts";
import { registerToCanvas } from "../../src/maker/register.ts";
import { box, cutout, rects, scene } from "./helpers.ts";

test("a plain-coloured part gets its true size, and is flagged as plain", async () => {
  const canvas = rects(400, 400, [box(0, 0, 400, 400), [240, 210, 190, 255]], [box(150, 220, 100, 30), [200, 20, 30, 255]]);
  const choker = rects(1000, 1000, [box(100, 350, 800, 240), [200, 20, 30, 255]]);
  const p = await registerToCanvas(choker, canvas, { scales: [0.03, 0.4] });
  expect(Math.abs(p.scale * 800 - 100)).toBeLessThanOrEqual(3);
  expect(Math.abs(p.x + 100 * p.scale - 150)).toBeLessThanOrEqual(2);
  expect(p.plain).toBe(true);
  expect((await registerToCanvas(await resizeTo(cutout(), 156, 117), scene())).plain).toBe(false);
});
