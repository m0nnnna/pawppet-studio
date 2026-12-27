import { expect, test } from "vitest";
import { createHitWatch } from "../../src/model/hits.ts";

const DT = 1 / 20;
const watch = (parts: [near: boolean, seconds: number][]) => {
  const w = createHitWatch(), found: number[] = [];
  for (const [near, seconds] of parts) for (let i = 0; i < Math.round(seconds / DT); i++) { const f = w.step(near, DT); if (f) found.push(f.held); }
  return found;
};

test("a hand that stays at the mouth for a while counts once, when it goes down", () => {
  const found = watch([[false, 1], [true, 2.5], [false, 2]]);
  expect(found).toHaveLength(1);
  expect(found[0]).toBeCloseTo(2.5, 0);
});

test("a quick touch does not count, and neither does a chin that rests on a hand", () => {
  expect(watch([[true, 0.6], [false, 2]])).toEqual([]);
  expect(watch([[true, 12], [false, 2]])).toEqual([]);
});

test("a picture in which the hand was missed does not split one hit in two", () => {
  expect(watch([[true, 1], [false, 0.2], [true, 1.2], [false, 2]])).toHaveLength(1);
});
