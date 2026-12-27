import { expect, test } from "vitest";
import type { Rgba } from "../../src/images.ts";
import { blushOf, tinted, uncover, withoutNeck } from "../../src/studio/tidy.ts";
import { draw } from "./fixture.ts";

const SKIN: [number, number, number] = [250, 225, 210], INK: [number, number, number] = [10, 10, 12], NECK: [number, number, number] = [200, 90, 110];
const at = (img: Rgba, x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
/** A square face with an outline, on a neck with outlines of its own. */
const face = draw(["box", 100, 100, 200, 200, INK], ["box", 104, 104, 192, 192, SKIN]);
const onNeck = draw(["box", 160, 290, 80, 60, INK], ["box", 164, 290, 72, 60, NECK], ["box", 100, 100, 200, 200, INK], ["box", 104, 104, 192, 192, SKIN]);

test("a neck that came with the face is taken off, and goes on under the chin", () => {
  const { face: only, neck } = withoutNeck(onNeck)!;
  expect(at(only, 200, 200)).toEqual([...SKIN, 255]);
  expect(at(only, 200, 297)).toEqual([...INK, 255]); // the jaw line stays
  for (const [x, y] of [[200, 320], [161, 320], [238, 340]]) expect(at(only, x, y)[3], `${x},${y}`).toBe(0);
  expect(at(neck, 200, 320)).toEqual([...NECK, 255]);
  expect(at(neck, 200, 290)).toEqual([...NECK, 255]);
  expect(at(neck, 200, 200)[3]).toBe(0);
});

test("a face without a neck, or without a jaw line, is left alone", () => {
  expect(withoutNeck(face)).toBeNull();
  expect(withoutNeck(draw(["box", 100, 100, 200, 200, SKIN]))).toBeNull();
});

test("the clothes open over a pendant they came out without, a little wider than it is", () => {
  const FUR: [number, number, number] = [240, 220, 215], CHARM: [number, number, number] = [60, 60, 60];
  const sheet = draw(["box", 100, 300, 200, 90, FUR], ["box", 190, 320, 20, 20, CHARM]), body = draw(["box", 100, 300, 200, 90, FUR]);
  const open = uncover(body, sheet, sheet);
  for (const [x, y] of [[200, 330], [188, 330], [200, 341]]) expect(at(open, x, y)[3], `${x},${y}`).toBe(0);
  expect(at(open, 120, 330)).toEqual([...FUR, 255]);
  expect(uncover(sheet, body, sheet)).toEqual(sheet); // clothes that the drawing does show stay
  // With nothing drawn around the pendant, its rim stays covered, or the background would show when the neck moves.
  const alone = uncover(body, draw(["box", 190, 320, 20, 20, CHARM]), sheet);
  expect(at(alone, 191, 321)[3]).toBe(255);
  expect(at(alone, 188, 330)[3]).toBe(255);
});

test("a collar at the edge of the clothes leaves them as they are, so no gap opens when the neck moves", () => {
  const CLOTH: [number, number, number] = [40, 30, 50], SKIN2: [number, number, number] = [240, 200, 190];
  const body = draw(["box", 100, 300, 200, 90, CLOTH]), neck = draw(["box", 160, 260, 80, 44, SKIN2]);
  const sheet = draw(["box", 100, 300, 200, 90, CLOTH], ["box", 160, 260, 80, 44, SKIN2]);
  expect(uncover(body, neck, sheet)).toEqual(body);
});

test("the face gets the blush of the drawing, also under the eyes, without copying the eyes", () => {
  const PINK: [number, number, number] = [240, 170, 160];
  const drawn = draw(["box", 100, 100, 200, 200, PINK], ["box", 180, 180, 30, 12, INK]), eyes = draw(["box", 180, 180, 30, 12, INK]), plain = draw(["box", 100, 100, 200, 200, SKIN]);
  const pink = tinted(plain, blushOf(plain, drawn, [eyes]));
  for (const [x, y] of [[150, 150], [195, 186], [250, 250]]) at(pink, x, y).slice(0, 3).forEach((v, c) => expect(Math.abs(v - PINK[c]), `${x},${y}`).toBeLessThan(8));
  expect(at(pink, 50, 50)[3]).toBe(0);
});
