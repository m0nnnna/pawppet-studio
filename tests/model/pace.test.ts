import { test, expect } from "vitest";
import { createPace } from "../../src/model/pace.ts";

/** How many of ten seconds of a screen's pictures are drawn, with times that are off by up to `uneven` milliseconds. */
const drawn = (hz: number, uneven = 0) => {
  const due = createPace(); let count = 0;
  for (let i = 0; i < hz * 10; i++) if (due(1000 + (i * 1000) / hz + uneven * Math.sin(i * 2.4))) count++;
  return count / 10;
};

test("a fast screen gets 60 pictures a second", () => {
  for (const hz of [75, 120, 144, 165, 180, 240, 360]) {
    expect(drawn(hz), `${hz}`).toBeGreaterThan(58);
    expect(drawn(hz), `${hz}`).toBeLessThan(62);
  }
});

test("a screen of 60 or slower misses none, also when it is not quite even", () => {
  for (const hz of [24, 30, 50, 59.94, 60, 60.05]) for (const uneven of [0, 0.5]) expect(drawn(hz, uneven), `${hz} ${uneven}`).toBeCloseTo(Math.ceil(hz * 10) / 10, 5);
});

test("after a long wait it draws at once, and does not catch up", () => {
  const due = createPace();
  expect(due(0)).toBe(true);
  expect(due(5000)).toBe(true);
  expect(due(5007)).toBe(false);
  expect(due(5017)).toBe(true);
});
