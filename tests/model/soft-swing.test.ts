import { expect, test } from "vitest";
import { checkModel } from "../../src/model/format.ts";
import type { Swing } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

const go = (angle: (t: number) => number, seconds: number, soft: boolean, id: "ParamAngleX" | "ParamAngleZ" = "ParamAngleX"): Swing[] => {
  const swing = createSwing(); swing.step(neutral(), 1 / 60);
  return Array.from({ length: Math.round(seconds * 60) }, (_, i) => swing.step({ ...neutral(), [id]: angle((i + 1) / 60) }, 1 / 60, 0, soft));
};
const hair = (s: Swing) => [...s.hair, ...s.tips!, s.crown!, ...s.locks!.flat()];
const shake = (t: number) => 18 * Math.sin(t * 7.5);
/** The longest that any lock stays at one place far out, in seconds, and the sharpest change of its speed. */
function worst(all: Swing[]): { stuck: number; jolt: number; far: number } {
  let stuck = 0, jolt = 0, far = 0;
  hair(all[0]).forEach((_, k) => {
    const v = all.map((s) => hair(s)[k]); let run = 0;
    for (let i = 2; i < v.length; i++) {
      run = Math.abs(v[i]) > 1 && Math.abs(v[i] - v[i - 1]) < 0.002 ? run + 1 : 0;
      stuck = Math.max(stuck, run / 60); jolt = Math.max(jolt, Math.abs(v[i] - 2 * v[i - 1] + v[i - 2]) * 60); far = Math.max(far, Math.abs(v[i]));
    }
  });
  return { stuck, jolt, far };
}

test("in a head shake the hair slows down and comes back, instead of stopping dead at its limit", () => {
  const hard = worst(go(shake, 4, false)), soft = worst(go(shake, 4, true));
  expect(hard.stuck).toBeGreaterThan(0.1); // what it is for
  expect(soft.stuck).toBeLessThan(0.05);
  expect(soft.jolt).toBeLessThan(hard.jolt * 0.5);
  expect(soft.far).toBeGreaterThan(0.95); // it still swings wide
  expect(soft.far).toBeLessThan(1.5);
});

test("calm movement and a held tilt are exactly as they were", () => {
  for (const [angle, id] of [[(t: number) => 20 * Math.min(1, t / 0.8), "ParamAngleX"], [(t: number) => 30 * Math.min(1, t / 1.5), "ParamAngleZ"]] as const) {
    const was = go(angle, 5, false, id), is = go(angle, 5, true, id);
    was.forEach((s, i) => hair(s).forEach((v, k) => expect(hair(is[i])[k]).toBeCloseTo(v, 6)));
  }
});

test("nothing wild after a pause or a jump, and it comes to rest", () => {
  const swing = createSwing(); swing.step(neutral(), 1 / 60);
  for (let i = 0; i < 60; i++) for (const v of hair(swing.step({ ...neutral(), ParamAngleX: i % 2 ? 30 : -30, ParamAngleZ: i % 2 ? -30 : 30 }, i % 7 ? 1 / 60 : 600, 0, true))) expect(Math.abs(v)).toBeLessThanOrEqual(1.5);
  let last = still(swing); for (let i = 0; i < 600; i++) last = still(swing);
  for (const v of last) expect(Math.abs(v)).toBeLessThan(0.01);
});
const still = (swing: ReturnType<typeof createSwing>) => hair(swing.step(neutral(), 1 / 60, 0, true));

test("a character switches it on with a yes or no", () => {
  const m = kit(), swing = (soft: unknown) => ({ ...m, rig: { ...m.rig, swing: { ...m.rig.swing, soft } } });
  expect(checkModel(swing(true)).rig.swing.soft).toBe(true);
  expect(() => checkModel(swing("yes"))).toThrow(/rig/);
});
