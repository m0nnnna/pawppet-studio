import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** A face that leans: its right eye sits higher in the picture than its left one. */
function leaning(frown?: number): Model {
  const m = kit(), parts = m.parts.map((p) => (p.role === "eye_white" && p.side === "img_right" ? { ...p, box: { ...p.box, y: p.box.y - 12 }, mesh: { ...p.mesh, vertices: p.mesh.vertices.map((v, i) => (i % 2 ? v - 12 : v)) } } : p));
  return { ...m, parts, rig: { ...m.rig, ...(frown !== undefined && { frown }) } };
}
/** How far a frown lowers each point of the closed mouth, from left to right along its line. */
function lowered(m: Model) {
  const at = (ParamMouthFrown: number) => deform(m, { ...neutral(), ParamMouthFrown }).find((d) => m.parts.find((p) => p.id === d.id)!.role === "mouth")!.vertices, [flat, bent] = [at(0), at(1)], line = m.rig.mouthLine!;
  const all = Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[2 * i], y: flat[2 * i + 1], down: bent[2 * i + 1] - flat[2 * i + 1] })), near = Math.min(...all.map((p) => Math.abs(p.y - line)));
  return all.filter((p) => Math.abs(p.y - line) <= near + 0.01).sort((a, b) => a.x - b.x).map((p) => p.down);
}
const depth = (downs: number[]) => (downs[0] + downs.at(-1)!) / 2 - Math.min(...downs);

test("a shallower frown bends less", () => {
  expect(depth(lowered(leaning(0.5)))).toBeLessThan(depth(lowered(leaning())) * 0.75);
  expect(depth(lowered(leaning(0.5)))).toBeGreaterThan(0);
});

test("it leans with the face, so the corner on the higher side stays higher", () => {
  const plain = lowered(leaning()), leans = lowered(leaning(0.5));
  expect(plain[0]).toBeCloseTo(plain.at(-1)!, 1);
  expect(leans.at(-1)!).toBeLessThan(leans[0] - 0.5);
});

test("only a number from 0 to 1 will do", () => {
  expect(() => checkModel(leaning(0.5))).not.toThrow();
  for (const frown of [-0.1, 1.1, "deep"]) expect(() => checkModel({ ...leaning(), rig: { ...leaning().rig, frown } })).toThrow();
});
