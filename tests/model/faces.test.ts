import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

/** The kit with shut eyes of its own for "squee", and a heart that pops up with it. */
const bold = (): Model => {
  const m = kit(), shut = m.parts.filter((p) => p.role === "eye_state" && p.state === "closed").map((p) => ({ ...p, id: p.id.replace("closed", "squee"), look: "squee" }));
  return { ...m, parts: [...shut, ...m.parts, { ...m.parts.at(-1)!, id: "heart", role: "plain", side: undefined, look: "squee", pops: true }] };
};
const at = (share: number, pose: Partial<Pose> = {}) => { const all = deform(bold(), { ...neutral(), ...pose }, { ...createSwing().step(neutral(), 0), looks: { squee: share } }); return (id: string) => all.find((d) => d.id === id)!; };
const SHUT = { ParamEyeLOpen: 0, ParamEyeROpen: 0 };
const width = (share: number) => { const v = at(share)("heart").vertices, xs = [...v].filter((_, i) => i % 2 === 0); return Math.max(...xs) - Math.min(...xs); };

test("an expression can shut the eyes in its own way, and an ordinary blink stays as it is", () => {
  expect([at(1, SHUT)("eye_squee_img_left").opacity, at(1, SHUT)("eye_closed_img_left").opacity]).toEqual([1, 0]);
  expect([at(0, SHUT)("eye_squee_img_left").opacity, at(0, SHUT)("eye_closed_img_left").opacity]).toEqual([0, 1]);
  expect([at(1)("eye_squee_img_left").opacity, at(1)("lash_img_left").opacity]).toEqual([0, 1]);
});

test("as it comes and goes there is always exactly one drawing of a shut eye, and it is solid", () => {
  for (const share of [0.1, 0.3, 0.49, 0.5, 0.51, 0.8]) expect([at(share, SHUT)("eye_squee_img_left").opacity, at(share, SHUT)("eye_closed_img_left").opacity].sort(), `${share}`).toEqual([0, 1]);
});

test("a symbol pops up a little too large and settles at its own size", () => {
  expect(width(0.1)).toBeLessThan(width(1) * 0.6);
  expect(Math.max(...[0.5, 0.6, 0.7, 0.8, 0.9].map(width))).toBeGreaterThan(width(1) * 1.05);
  expect(width(1)).toBeCloseTo(40, 1);
});

test("only something that belongs to an expression can pop up", () => {
  const change = (p: object) => ({ ...bold(), parts: bold().parts.map((q) => (q.id === "heart" ? { ...q, ...p } : q)) });
  expect(checkModel(bold()).parts.find((p) => p.id === "heart")!.pops).toBe(true);
  for (const bad of [{ look: undefined }, { pops: "yes" }]) expect(() => checkModel(change(bad))).toThrow(/heart/);
});
