import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Lid, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { kit } from "./kit.ts";

/** Of a lash that is 20 high, from 136 on: the upper lid ends at 142, the lower one is at 155, and shut they meet at 151, or at 147 with a smile. */
const lid: Lid = { upper: [0.3, 0.3, 0.3], lower: [0.95, 0.95, 0.95], closed: [0.75, 0.75, 0.75], smile: [0.55, 0.55, 0.55] };
/** With a fine mesh on the eye whites, to see where the edges of the lids go. */
const fine = (): Model => { const m = kit(); return { ...m, parts: m.parts.map((p) => (p.role === "eye_white" ? { ...p, mesh: gridMesh(p.box, 1) } : p)) }; };
const lidded = (): Model => { const m = fine(); return { ...m, rig: { ...m.rig, lids: { img_left: lid, img_right: lid } } }; };
const both = (open: number, more: Partial<Pose> = {}): Pose => ({ ...neutral(), ParamEyeLOpen: open, ParamEyeROpen: open, ...more });
const draw = (m: Model, pose: Pose) => { const all = deform(m, pose); return (id: string) => all.find((d) => d.id === id)!; };
/** How high in the picture the point of the eye white that rests at this height is now. */
function height(m: Model, pose: Pose, rest: number): number {
  const v = m.parts.find((p) => p.id === "eye_white_img_left")!.mesh.vertices, now = draw(m, pose)("eye_white_img_left").vertices;
  let best = 1; for (let i = 1; i < v.length; i += 2) if (Math.abs(v[i] - rest) < Math.abs(v[best] - rest)) best = i;
  return now[best];
}
const gap = (m: Model, pose: Pose) => height(m, pose, 155) - height(m, pose, 142);

test("the iris keeps its shape while the lid comes down over it", () => {
  for (const open of [0.8, 0.5, 0.3, 0.2]) expect(draw(lidded(), both(open))("iris_img_left").vertices, `${open}`).toEqual(draw(lidded(), both(1))("iris_img_left").vertices);
});

test("the eye is as good as shut before the shut drawing takes over, so nothing jumps", () => {
  let before = gap(lidded(), both(1)), last = before;
  for (let open = 0.99; open > 0; open -= 0.01) {
    const shut = draw(lidded(), both(open))("eye_closed_img_left").opacity > 0;
    if (shut) break;
    last = gap(lidded(), both(open));
    expect(last).toBeLessThanOrEqual(before + 1e-4);
    expect(before - last, `${open}`).toBeLessThan(1);
    before = last;
  }
  expect(last).toBeLessThan(1.5);
  expect(last).toBeLessThanOrEqual(0); // tucked under the lashes, so that no sliver of the eye is left
  expect(draw(lidded(), both(0))("eye_closed_img_left").opacity).toBe(1);
});

test("the lid ends up where the shut drawing has its line, with a smile too", () => {
  expect(height(lidded(), both(0.151), 142)).toBeCloseTo(151, 0);
  expect(height(lidded(), both(0.151, { ParamEyeLSmile: 1, ParamEyeRSmile: 1 }), 142)).toBeCloseTo(147, 0);
});

test("half-shut looks keep the height they were tuned with", () => {
  for (const open of [0.45, 0.66, 0.9]) expect(gap(lidded(), both(open)) / gap(lidded(), both(1)), `${open}`).toBeCloseTo(0.25 + 0.75 * open, 1);
});

test("open and wide eyes, and every character without lids, stay as they were", () => {
  const same = (a: Model, b: Model, pose: Pose) => { const one = deform(a, pose), two = deform(b, pose); one.forEach((d, i) => { expect(d.opacity).toBe(two[i].opacity); d.vertices.forEach((v, k) => expect(v).toBeCloseTo(two[i].vertices[k], 3)); }); };
  for (const open of [1, 1.4]) same(lidded(), fine(), both(open));
  expect(gap(fine(), both(0.5))).toBeCloseTo(13 * 0.625, 1);
});

test("broken lids are refused", () => {
  const m = lidded();
  expect(checkModel(m).rig.lids?.img_left).toEqual(lid);
  for (const bad of [{ ...lid, upper: [] }, { ...lid, closed: ["x", 1] }, { ...lid, lower: undefined }, 3])
    expect(() => checkModel({ ...m, rig: { ...m.rig, lids: { img_left: bad, img_right: lid } } })).toThrow(/rig is broken/);
});
