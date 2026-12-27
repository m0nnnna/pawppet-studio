import { expect, test } from "vitest";
import { composite, type Rgba } from "../../src/images.ts";
import { posedHead } from "../../src/studio/tidy.ts";
import { draw, W } from "./fixture.ts";

type C = [number, number, number];
const SKIN: C = [250, 215, 195], HAIR: C = [90, 40, 120], DEEP: C = [60, 20, 80], CAT: C = [30, 20, 40], BOW: C = [120, 60, 240], CLOTH: C = [130, 130, 135], TAIL: C = [80, 30, 90];
const at = (img: Rgba, x: number, y: number) => { const i = (y * W + x) * 4; return img.data[i + 3] ? [...img.data.subarray(i, i + 3)] : null; };

const face = draw(["oval", 140, 70, 120, 150, SKIN]), body = draw(["box", 100, 230, 200, 290, CLOTH]);
const back = draw(["box", 100, 60, 30, 150, DEEP], ["box", 262, 60, 30, 190, DEEP]); // the right lock hangs over the clothes
const filled = composite([draw(["box", 100, 60, 192, 100, [70, 25, 95]], ["box", 100, 300, 60, 40, [70, 25, 95]]), back]);
const front = draw(["box", 140, 60, 70, 60, HAIR]);
const ears = draw(["box", 140, 30, 40, 50, CAT], ["box", 215, 30, 40, 60, CAT], ["box", 245, 140, 15, 30, SKIN]); // the last one is a human ear
/** What the person drew: hair over the whole skull, over the root of the left ear and over the clothes, and a bow. */
const sheet = composite([
  back, body, face, draw(["box", 140, 60, 120, 60, HAIR]), draw(["box", 140, 30, 40, 30, CAT], ["box", 215, 30, 40, 60, CAT]),
  draw(["box", 262, 60, 30, 190, DEEP]), draw(["box", 85, 80, 30, 40, BOW]), draw(["box", 300, 150, 25, 100, TAIL]),
]);
const tail = draw(["box", 300, 150, 25, 100, TAIL]);
const made = posedHead({ sheet, face, features: [draw(["box", 160, 140, 80, 20, [255, 255, 255]])], ears, front, back, filledBack: filled, over: [body, tail] });

test("hair that the split left out comes back from the person's own picture", () => {
  expect(at(front, 235, 105)).toBeNull();
  expect(at(made.front, 235, 105)).toEqual(HAIR);
  expect(at(made.front, 95, 100)).toEqual(BOW);
});

test("hair that hangs over the clothes is drawn in front of them", () => {
  expect(at(made.front, 275, 240)).toEqual(DEEP);
});

test("the skull is covered with hair under the ears as well, for when they move", () => {
  expect(at(made.front, 224, 82)).not.toBeNull();
});

test("nothing is copied from around the eyes, or from the clothes or the tail", () => {
  expect(at(made.front, 310, 200)).toBeNull();
  expect(at(made.front, 200, 150)).toBeNull();
  expect(at(made.front, 200, 400)).toBeNull();
});

test("a human ear beside animal ears is left out, and hair lies over the root of an ear as drawn", () => {
  expect(at(made.ears!, 250, 155)).toBeNull();
  expect(at(made.ears!, 235, 50)).toEqual(CAT);
  expect(at(made.ears!, 160, 45)).toEqual(CAT);
  expect(at(made.ears!, 160, 72)).toBeNull();
});

test("made-up hair stays only where the head hides it", () => {
  expect(at(filled, 120, 320)).not.toBeNull();
  expect(at(made.back, 120, 320)).toBeNull();
  expect(at(made.back, 200, 100)).not.toBeNull();
  expect(at(made.back, 110, 200)).toEqual(DEEP);
});

test("what comes back from the picture has soft edges where it was cut out, and is solid inside", () => {
  const alpha = (x: number, y: number) => made.front.data[(y * W + x) * 4 + 3];
  const row = Array.from({ length: 60 }, (_, k) => alpha(250 + k, 240));
  expect(row.some((a) => a > 20 && a < 235)).toBe(true);
  expect(alpha(277, 240)).toBe(255);
});

const input = { sheet, face, features: [draw(["box", 160, 140, 80, 20, [255, 255, 255] as C])], ears, front, back, filledBack: filled, over: [body, tail] };

test("a screen that reaches up to the head is not taken for hair", () => {
  const SCREEN: C = [20, 20, 60], prop = draw(["box", 20, 100, 60, 300, SCREEN]);
  const beside = posedHead({ ...input, sheet: composite([sheet, prop]), prop });
  for (let y = 100; y < 260; y += 5) for (let x = 20; x < 80; x += 5) expect(at(beside.front, x, y)).toBeNull();
  expect(at(beside.front, 95, 100)).toEqual(BOW);
});

test("a head without animal ears gets its hair back too, and its human ears stay ears", () => {
  const human = draw(["box", 126, 150, 14, 30, SKIN]), bare = composite([back, body, human, face, draw(["box", 140, 60, 120, 60, HAIR])]);
  const plain = posedHead({ ...input, sheet: bare, ears: null, humanEars: human });
  expect(plain.ears).toBeNull();
  expect(at(plain.front, 235, 105)).toEqual(HAIR);
  expect(at(plain.front, 133, 165)).toBeNull();
});
