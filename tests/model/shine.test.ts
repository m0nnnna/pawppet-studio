import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { lower } from "../../src/studio/heads.ts";
import { kit } from "./kit.ts";

/** The kit with a shine on each iris, and a shadow of its hair on its face. */
const shiny = (): Model => {
  const m = kit(), parts = m.parts.flatMap((p): Part[] => (p.role === "iris" ? [p, { ...p, id: p.id.replace("iris", "shine"), role: "shine" }] : p.id === "face_base" ? [p, { ...p, id: "face_shade", role: "shade", shade: { of: ["front_hair"], by: [1, 6] } }] : [p]));
  return { ...m, parts };
};
const at = (pose: Partial<Pose>, m = shiny()) => { const all = deform(m, { ...neutral(), ...pose }); return (id: string) => all.find((d) => d.id === id)!; };
const moved = (pose: Partial<Pose>, id: string) => at(pose)(id).vertices[0] - at({})(id).vertices[0];

test("the shine hangs back while the eye looks aside", () => {
  const iris = moved({ ParamEyeBallX: 1 }, "iris_img_left"), shine = moved({ ParamEyeBallX: 1 }, "shine_img_left");
  expect(iris).toBeGreaterThan(4);
  expect(shine).toBeGreaterThan(0);
  expect(shine).toBeLessThan(iris * 0.7);
});

test("it goes along with the head, and is gone in a shut eye", () => {
  expect(moved({ ParamAngleX: 25 }, "shine_img_left")).toBeCloseTo(moved({ ParamAngleX: 25 }, "iris_img_left"), 3);
  expect(at({ ParamEyeROpen: 0, ParamEyeLOpen: 0 })("shine_img_left").opacity).toBe(0);
});

test("the shadow moves with the face it lies on", () => {
  for (const pose of [{ ParamAngleX: 20 }, { ParamAngleY: -20, ParamAngleZ: 12 }]) expect([...at(pose)("face_shade").vertices]).toEqual([...at(pose)("face_base").vertices]);
});

test("both stay on the head when it is set somewhere else", () => {
  const to = lower(shiny(), [0, 9]), box = (m: Model, id: string) => m.parts.find((p) => p.id === id)!.box.y;
  for (const id of ["shine_img_left", "face_shade"]) expect(box(to, id) - box(shiny(), id), id).toBe(9);
});

test("a shadow needs to say of what, and only a shadow can", () => {
  const change = (p: object) => ({ ...shiny(), parts: shiny().parts.map((q) => (q.id === "face_shade" ? { ...q, ...p } : q)) });
  expect(checkModel(shiny()).parts.find((p) => p.id === "face_shade")!.shade).toEqual({ of: ["front_hair"], by: [1, 6] });
  for (const bad of [{ shade: undefined }, { shade: { of: ["wig"], by: [0, 1] } }, { shade: { of: [], by: [0, 1] } }, { shade: { of: ["front_hair"], by: [0] } }, { role: "plain" }, { clipTo: "face_base" }]) expect(() => checkModel(change(bad)), JSON.stringify(bad)).toThrow(/face_shade/);
});
