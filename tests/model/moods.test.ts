import { expect, test } from "vitest";
import { pickMouth } from "../../src/model/deform.ts";
import { checkModel } from "../../src/model/format.ts";
import { createMoods, EXPRESSIONS, expressionsOf, isMood, type Expression } from "../../src/model/moods.ts";
import { neutral, PARAM_IDS, PARAMS, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const find = (id: string | null) => EXPRESSIONS.find((e) => e.id === id) ?? null;

const settle = (mood: string | null, pose: Partial<Pose> = {}) => {
  const moods = createMoods();
  let out = neutral();
  for (let i = 0; i < 120; i++) out = moods.step({ ...neutral(), ...pose }, find(mood), 1 / 60);
  return out;
};
const ids = EXPRESSIONS.map((m) => m.id);

test("there are seven, and each looks different", () => {
  expect(ids).toEqual(["happy", "angry", "sad", "surprised", "smug", "sleepy", "wink"]);
  expect(new Set([null, ...ids].map((m) => JSON.stringify(settle(m)))).size).toBe(8);
});

test("without one, the pose is left alone", () => expect(settle(null, { ParamAngleX: 7, ParamMouthOpenY: 0.4 })).toEqual({ ...neutral(), ParamAngleX: 7, ParamMouthOpenY: 0.4 }));

test("turning, talking and blinking go on in every one", () => {
  for (const id of ids) {
    expect(settle(id, { ParamAngleX: 20 }).ParamAngleX - settle(id).ParamAngleX, id).toBeCloseTo(20);
    expect(settle(id, { ParamMouthOpenY: 0.9 }).ParamMouthOpenY - settle(id).ParamMouthOpenY, id).toBeGreaterThan(0.4);
    const shut = settle(id, { ParamEyeLOpen: 0, ParamEyeROpen: 0 });
    expect([shut.ParamEyeLOpen, shut.ParamEyeROpen], id).toEqual([0, 0]);
  }
});

test("they stay in range on top of a strong face", () => {
  const most = Object.fromEntries(PARAM_IDS.map((id) => [id, PARAMS[id].max])), least = Object.fromEntries(PARAM_IDS.map((id) => [id, PARAMS[id].min]));
  for (const id of ids) for (const pose of [most, least]) for (const p of PARAM_IDS) {
    const v = settle(id, pose)[p];
    expect(v).toBeLessThanOrEqual(PARAMS[p].max);
    expect(v).toBeGreaterThanOrEqual(PARAMS[p].min);
  }
});

test("each shows on the face as it should", () => {
  expect(pickMouth(settle("happy").ParamMouthOpenY, settle("happy").ParamMouthForm)).toBe("smile");
  expect(settle("angry").ParamBrowLForm).toBeLessThan(-0.6);
  expect(settle("sad").ParamMouthFrown).toBeGreaterThan(0.6);
  expect(settle("surprised").ParamEyeLOpen).toBeGreaterThan(1.2);
  expect(settle("sleepy").ParamEyeLOpen).toBeLessThan(0.6);
  const wink = settle("wink");
  expect(Math.min(wink.ParamEyeLOpen, wink.ParamEyeROpen)).toBe(0);
  expect(Math.max(wink.ParamEyeLOpen, wink.ParamEyeROpen)).toBeGreaterThan(0.8);
});

test("they ease in, into each other and out, without a jump", () => {
  const moods = createMoods();
  let last = moods.step(neutral(), null, 1 / 60);
  for (const mood of ["surprised", "angry", "wink", null] as const) for (let i = 0; i < 60; i++) {
    const next = moods.step(neutral(), find(mood), 1 / 60);
    for (const id of PARAM_IDS) expect(Math.abs(next[id] - last[id]) / (PARAMS[id].max - PARAMS[id].min), id).toBeLessThan(0.15);
    last = next;
  }
  expect(last).toEqual(neutral());
});

test("only a plain name can be passed on as an expression", () => {
  expect(ids.every(isMood)).toBe(true);
  for (const v of ["", "a b", "<b>", "x".repeat(41), null, 3, {}]) expect(isMood(v)).toBe(false);
});

const bored: Expression = { id: "bored", label: "Bored", add: { ParamAngleZ: 8, ParamBrowLY: -0.4 }, lids: [0.5, 0.5] };
const withOwn = (expressions: unknown) => { const m = kit(); m.rig.alive = { expressions: expressions as Expression[] }; return checkModel(m); };

test("a character can bring its own expressions, and otherwise has the seven", () => {
  expect(expressionsOf(kit())).toBe(EXPRESSIONS);
  expect(expressionsOf(withOwn([bored]))).toEqual([bored]);
  const moods = createMoods();
  let out = neutral();
  for (let i = 0; i < 60; i++) out = moods.step(neutral(), bored, 1 / 60);
  expect([out.ParamAngleZ, out.ParamEyeLOpen]).toEqual([8, 0.5]);
});

test("broken expressions are refused, and so are more than twelve", () => {
  for (const bad of [[{ ...bored, id: "a b" }], [{ ...bored, label: "" }], [{ ...bored, add: { ParamNose: 1 } }], [{ ...bored, add: { ParamAngleZ: "8" } }], [{ ...bored, lids: [1] }], [{ ...bored, jaw: "wide" }], [bored, bored], [], "bored",
    Array.from({ length: 13 }, (_, i) => ({ ...bored, id: `b${i}` }))]) expect(() => withOwn(bad)).toThrow(/rig/);
});
