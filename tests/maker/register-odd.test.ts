import { expect, test } from "vitest";
import type { Rgba } from "../../src/images.ts";
import { registerToCanvas } from "../../src/maker/register.ts";
import { cutout, rng, scene } from "./helpers.ts";

test("gives an unrelated part a low score", async () => {
  const r = rng(7);
  const noise: Rgba = { width: 80, height: 80, data: Uint8Array.from({ length: 80 * 80 * 4 }, (_, i) => (i % 4 === 3 ? 255 : r() * 255)) };
  expect((await registerToCanvas(noise, scene())).score).toBeLessThan(0.5);
});

test("a see-through part can still be placed", async () => {
  const veil = cutout();
  for (let i = 3; i < veil.data.length; i += 4) veil.data[i] = Math.min(veil.data[i], 120);
  const p = await registerToCanvas(veil, scene());
  expect(Math.abs(p.x - 150)).toBeLessThanOrEqual(2);
});
