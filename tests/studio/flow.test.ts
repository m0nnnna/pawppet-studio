import { expect, test } from "vitest";
import { emptyCanvas, type Rgba } from "../../src/images.ts";
import { measureMotion } from "../../src/studio/flow.ts";

/** A textured blob on white, moved by `dx`, `dy` and narrowed by `scale` around its middle. */
function blob(dx: number, dy: number, scale: number): Rgba {
  const img = emptyCanvas(160, 160);
  for (let y = 0; y < 160; y++)
    for (let x = 0; x < 160; x++) {
      const u = (x - 80 - dx) / scale, v = y - 80 - dy, inside = Math.hypot(u, v) < 50;
      const wave = (a: number) => 128 + 90 * Math.sin(a);
      img.data.set(inside ? [wave(u / 5 + v / 9), wave(v / 6), wave(u / 11), 255] : [255, 255, 255, 255], (y * 160 + x) * 4);
    }
  return img;
}

test("finds where every part of a moved, narrowed drawing went", () => {
  const f = measureMotion(blob(0, 0, 1), blob(9, -4, 0.92));
  for (const [x, y] of [[80, 80], [55, 80], [105, 70], [80, 110]]) {
    const i = (y * 160 + x) * 2, want = [9 + (x - 80) * -0.08, -4];
    expect(Math.abs(f.data[i] - want[0]), `x at ${x},${y}`).toBeLessThan(0.8);
    expect(Math.abs(f.data[i + 1] - want[1]), `y at ${x},${y}`).toBeLessThan(0.8);
  }
});

test("identical drawings have no motion, and odd sizes work", () => {
  const img = blob(0, 0, 1), odd: Rgba = { width: 99, height: 77, data: new Uint8Array(99 * 77 * 4).fill(200) };
  expect(Math.max(...measureMotion(img, img).data.map(Math.abs))).toBeLessThan(0.05);
  expect(measureMotion(odd, odd).data.every(Number.isFinite)).toBe(true);
  expect(() => measureMotion(img, odd)).toThrow(/same size/);
});
