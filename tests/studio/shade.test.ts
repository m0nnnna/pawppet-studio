import { expect, test } from "vitest";
import type { Rgba } from "../../src/images.ts";
import { renderParts } from "../../src/studio/render.ts";
import type { Model } from "../../src/model/format.ts";

const mesh = { vertices: [0, 0, 1, 0, 0, 1, 1, 1], uvs: [0, 0, 1, 0, 0, 1, 1, 1], triangles: [0, 1, 2, 1, 3, 2] };
const flat = (r: number, g: number, b: number, a = 255): Rgba => ({ width: 1, height: 1, data: Uint8Array.from([r, g, b, a]) });
const box = (x: number, y: number, w: number, h: number) => Float32Array.from([x, y, x + w, y, x, y + h, x + w, y + h]);
const part = (id: string, more = {}) => ({ id, mesh, role: "plain", ...more });
const model = { canvas: { width: 40, height: 40 }, parts: [part("face"), part("dark", { role: "shade", shade: { of: ["bang", "lock", "missing"], by: [0, 5] } }), part("bang"), part("lock")] } as unknown as Model;
const pictures = new Map([["face", flat(250, 220, 210)], ["dark", flat(0, 0, 0, 128)], ["bang", flat(90, 0, 120)], ["lock", flat(90, 0, 120)]]);
const draw = (bang: number, lock = 1) => {
  const img = renderParts(model, pictures, [{ id: "face", vertices: box(0, 0, 40, 40), opacity: 1 }, { id: "dark", vertices: box(0, 0, 40, 40), opacity: 1 }, { id: "bang", vertices: box(bang, 0, 10, 10), opacity: 1 }, { id: "lock", vertices: box(bang + 5, 0, 10, 10), opacity: lock }]);
  return (x: number, y: number) => img.data[(y * 40 + x) * 4];
};

test("hair throws one even shadow on the face, below it, that moves along with it", () => {
  const at = draw(2);
  expect(at(4, 5)).toBe(90); // the hair itself is not darker
  expect(at(4, 12)).toBeCloseTo(125, -1);
  expect(at(9, 12)).toBe(at(4, 12)); // under two locks it is not darker than under one
  expect(at(4, 17)).toBe(250);
  expect(at(30, 12)).toBe(250);
  expect(draw(22)(4, 12)).toBe(250);
  expect(draw(22)(24, 12)).toBeCloseTo(125, -1);
});

test("hair that is not there has no shadow", () => expect(draw(2, 0)(15, 12)).toBe(250));
