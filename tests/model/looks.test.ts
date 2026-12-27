import { expect, test } from "vitest";
import { deform, still } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { createMoods } from "../../src/model/moods.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const look = { id: "crying", label: "Crying", add: { ParamMouthForm: -0.2 } };
const crying = (): Model => {
  const m = kit(), face = m.parts.find((p) => p.id === "face_base")!, mouth = m.parts.find((p) => p.id === "mouth_nose")!;
  return { ...m, parts: [...m.parts, { ...face, id: "tears", role: "plain", look: "crying" }, { ...mouth, id: "pout", look: "crying" }], rig: { ...m.rig, alive: { expressions: [look] } } };
};
const seen = (id: string, looks?: Record<string, number>, pose = {}) => deform(crying(), { ...neutral(), ...pose }, { ...still, ...(looks && { looks }) }).find((d) => d.id === id)!.opacity;

test("a drawing for an expression shows only with it, and fades in along with it", () => {
  expect(seen("tears")).toBe(0);
  expect(seen("tears", { happy: 1 })).toBe(0);
  expect(seen("tears", { crying: 0.4 })).toBeCloseTo(0.4);
  expect(seen("tears", { crying: 1 })).toBe(1);
  expect(seen("face_base", { crying: 1 })).toBe(1);
});

test("a drawn mouth makes room when he talks", () => {
  expect(seen("pout", { crying: 1 })).toBe(1);
  expect(seen("pout", { crying: 1 }, { ParamMouthOpenY: 0.9 })).toBe(0);
});

test("the expressions tell how far each of them is on", () => {
  const moods = createMoods();
  expect(moods.shares()).toEqual({});
  moods.step(neutral(), look, 0.1);
  expect(moods.shares().crying).toBeGreaterThan(0);
  expect(moods.shares().crying).toBeLessThan(1);
  for (let i = 0; i < 10; i++) moods.step(neutral(), look, 0.1);
  expect(moods.shares()).toEqual({ crying: 1 });
});

test("a character can have up to twelve expressions, and a drawing needs a proper name of one", () => {
  const many = (n: number) => { const m = crying(); return { ...m, rig: { ...m.rig, alive: { expressions: Array.from({ length: n }, (_, i) => ({ ...look, id: `e${i}` })) } } }; };
  expect(() => checkModel(many(12))).not.toThrow();
  expect(() => checkModel(many(13))).toThrow("rig");
  const m = crying();
  expect(() => checkModel({ ...m, parts: m.parts.map((p) => (p.id === "tears" ? { ...p, look: "no such/name" } : p)) })).toThrow("tears");
});
