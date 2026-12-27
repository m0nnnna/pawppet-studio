import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** A face drawn from the side: the picture with the nose and the closed mouth reaches far to the left of the mouth, which is at x = 200 and 12 wide. The open one is at x = 203. */
function aside(middle?: [number, number]): Model {
  const m = kit(), y = m.rig.mouthLine!, points = [[194, y], [200, y], [206, y], [180, y - 0.11 * m.rig.head.ry]];
  const mesh = { vertices: points.flat(), uvs: points.flatMap(() => [0, 0]), triangles: [0, 1, 3, 1, 2, 3] };
  return { ...m, rig: { ...m.rig, ...(middle && { mouthMiddle: middle }) }, parts: m.parts.map((p) => (p.role === "mouth" ? { ...p, box: { x: 170, y: 172, w: 40, h: 30 }, mesh } : p)) };
}
const moved = (m: Model, pose: Partial<Pose>, id = "mouth_nose") => {
  const at = (p: Partial<Pose>) => deform(m, { ...neutral(), ...p }).find((d) => d.id === id)!.vertices, a = at({ ...pose, ParamMouthFrown: 0 }), b = at(pose);
  return Array.from({ length: a.length / 2 }, (_, i) => [b[2 * i] - a[2 * i], b[2 * i + 1] - a[2 * i + 1]]);
};

test("a frown pulls both corners down as far when the mouth is not in the middle of its picture", () => {
  const [left, middle, right, nose] = moved(aside([200, 203]), { ParamMouthFrown: 1 });
  expect(left[1] - middle[1]).toBeGreaterThan(0.8);
  expect(left[1]).toBeCloseTo(right[1], 3);
  expect(left[0]).toBeCloseTo(-right[0], 3);
  expect(Math.hypot(...nose)).toBeLessThan(0.05);
});

test("an open mouth droops as far on both sides too", () => {
  const m = aside([200, 203]), v = m.parts.find((p) => p.id === "mouth_open")!.mesh.vertices, all = moved(m, { ParamMouthFrown: 1, ParamMouthOpenY: 1 }, "mouth_open");
  let least = 0; for (let i = 0; i < v.length; i += 2) if (Math.abs(v[i] - 203) < Math.abs(v[least] - 203)) least = i;
  expect(all[least / 2][1]).toBeCloseTo(Math.min(...all.map((d) => d[1])), 3);
});

test("a character without that middle frowns as it did", () => {
  const [left, , right] = moved(aside(), { ParamMouthFrown: 1 });
  expect(Math.abs(left[1] - right[1])).toBeGreaterThan(0.5);
});

test("a rig has two numbers for the middles of its mouths", () => {
  expect(checkModel(kit()).rig.mouthMiddle).toBeUndefined();
  const m = kit();
  expect(checkModel({ ...m, rig: { ...m.rig, mouthMiddle: [200, 203] } }).rig.mouthMiddle).toEqual([200, 203]);
  expect(() => checkModel({ ...m, rig: { ...m.rig, mouthMiddle: 200 } })).toThrow("rig");
});
