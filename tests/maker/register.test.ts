import { expect, test } from "vitest";
import { bbox, emptyCanvas, maskFromAlpha, resizeTo } from "../../src/images.ts";
import { placeOnCanvas, registerToCanvas } from "../../src/maker/register.ts";
import { cutout, rng, scene } from "./helpers.ts";

test("recovers the position and scale of an enlarged cutout", async () => {
  const p = await registerToCanvas(await resizeTo(cutout(), 156, 117), scene());
  expect(Math.abs(p.x - 150)).toBeLessThanOrEqual(2);
  expect(Math.abs(p.y - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(p.scale - 1 / 1.3)).toBeLessThanOrEqual(0.02);
  expect(p.score).toBeGreaterThan(0.9);
});

test("recovers a cutout that came back filling the frame", async () => {
  const p = await registerToCanvas(await resizeTo(cutout(), 960, 720), scene(), { scales: [0.03, 1] });
  expect(Math.abs(p.x - 150)).toBeLessThanOrEqual(2);
  expect(Math.abs(p.y - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(p.scale - 0.125)).toBeLessThanOrEqual(0.005);
});

test("many rough lookalikes at tiny sizes do not hide the real match", async () => {
  const canvas = scene(), random = rng(5);
  const speck = async (size: number) => {
    const s = await resizeTo(cutout(), size, Math.round(size * 0.75));
    for (let i = 0; i < s.data.length; i++) if (i % 4 < 3) s.data[i] = Math.max(0, Math.min(255, s.data[i] + (random() - 0.5) * 130));
    return s;
  };
  for (let i = 0; i < 10; i++) {
    const s = await speck(18 + 2 * i), left = 20 + 48 * i, top = i % 2 ? 60 : 420;
    for (let y = 0; y < s.height; y++)
      for (let x = 0; x < s.width; x++) {
        const from = (y * s.width + x) * 4;
        if (s.data[from + 3] > 128) canvas.data.set([...s.data.subarray(from, from + 3), 255], ((top + y) * canvas.width + left + x) * 4);
      }
  }
  // The real one was redrawn a little differently, so it does not match perfectly either.
  for (let y = 200; y < 290; y++) for (let x = 150; x < 270; x++) {
    const at = (y * canvas.width + x) * 4;
    for (let c = 0; c < 3; c++) canvas.data[at + c] = Math.max(0, Math.min(255, canvas.data[at + c] + (random() - 0.5) * 50));
  }
  const p = await registerToCanvas(await resizeTo(cutout(), 480, 360), canvas, { scales: [0.03, 1] });
  expect(Math.abs(p.x - 150)).toBeLessThanOrEqual(2);
  expect(Math.abs(p.y - 200)).toBeLessThanOrEqual(2);
});

test("an empty part is reported rather than placed", async () => {
  await expect(registerToCanvas(emptyCanvas(50, 50), scene())).rejects.toThrow(/empty/);
});

test("places a part on a canvas-sized layer", async () => {
  const out = await placeOnCanvas(cutout(), { scale: 0.5, x: 30, y: 40, score: 1 }, 200, 150);
  expect([out.width, out.height]).toEqual([200, 150]);
  const b = bbox(maskFromAlpha(out))!;
  for (const [got, want] of [[b.x, 30], [b.y, 40], [b.w, 60], [b.h, 45]]) expect(Math.abs(got - want)).toBeLessThanOrEqual(1);
});
