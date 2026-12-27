import { expect, test } from "vitest";
import { createHearing, type Heard } from "../../src/model/hearing.ts";

const RATE = 50;
/** What it hears in a sound, given as its loudness from 0 to 1 at every moment. */
function listen(seconds: number, sound: (t: number) => { all: number; bass?: number }): (Heard & { t: number })[] {
  const hearing = createHearing(), got: (Heard & { t: number })[] = [];
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE, { all, bass = 0 } = sound(t), heard = hearing.step({ all, bass }, 1 / RATE);
    if (heard) got.push({ ...heard, t });
  }
  return got;
}
/** A drum: loud at once and gone a little later. */
const drum = (t: number, every: number) => 0.5 * Math.exp(-(t % every) / 0.06);

test("silence and a steady hum are nothing", () => {
  expect(listen(10, () => ({ all: 0 }))).toEqual([]);
  expect(listen(10, () => ({ all: 0.2, bass: 0.2 }))).toEqual([]);
});

test("a bang in a quiet room is loud, once", () => {
  const got = listen(8, (t) => ({ all: t > 4 && t < 4.3 ? 0.8 : 0.01 }));
  expect(got.map((h) => h.what)).toEqual(["loud"]);
  expect(got[0].t).toBeCloseTo(4, 0);
});

test("talking is not loud, and not music", () => {
  let seed = 7;
  const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Syllables of uneven length and strength, with pauses.
  let until = 0, level = 0;
  expect(listen(40, (t) => {
    if (t >= until) { until = t + 0.08 + dice() * 0.4; level = dice() < 0.3 ? 0.01 : 0.08 + dice() * 0.17; }
    return { all: level, bass: level * 0.5 };
  })).toEqual([]);
});

test("music with a steady beat is heard as beats, with their length", () => {
  const beats = listen(12, (t) => ({ all: 0.15 + 0.3 * drum(t, 0.5), bass: drum(t, 0.5) })).filter((h) => h.what === "beat");
  expect(beats.length).toBeGreaterThan(10);
  for (const b of beats) expect(b.seconds).toBeCloseTo(0.5, 1);
  // It wants to hear it a few times first.
  expect(beats[0].t).toBeGreaterThan(2);
});
