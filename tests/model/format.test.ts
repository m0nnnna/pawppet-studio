import { kit } from "./kit.ts";
import { expect, test } from "vitest";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { clampPose, neutral, PARAMS } from "../../src/model/params.ts";

const boxed = { x: 0, y: 0, w: 10, h: 10 };
const part: Part = { id: "face_base", file: "parts/face_base.png", role: "face", box: boxed, depth: 0, mesh: gridMesh(boxed, 5) };
const tiny: Model = {
  format: 1, name: "tiny", canvas: { width: 10, height: 10 }, parts: [part],
  rig: { head: { cx: 5, cy: 5, rx: 5, ry: 5 }, neckPivot: [5, 10], bodyPivot: [5, 10], swing: { hair: 1, behind: 1 } },
  tracking: { mirror: true, smoothing: 0.5, gain: {} },
};

test("a grid covers its box exactly", () => {
  const m = gridMesh({ x: 10, y: 20, w: 100, h: 50 }, 25);
  expect(m.vertices.slice(0, 2)).toEqual([10, 20]);
  expect(m.vertices.slice(-2)).toEqual([110, 70]);
  expect(m.uvs.slice(-2)).toEqual([1, 1]);
  expect(m.vertices.length / 2).toBe(5 * 3);
  expect(m.triangles.length / 3).toBe(4 * 2 * 2);
});

test("a tiny part still gets a mesh that can bend", () => {
  expect(gridMesh({ x: 0, y: 0, w: 3, h: 2 }, 25).vertices.length / 2).toBe(9);
});

test("a pose is always complete, in range and finite", () => {
  const p = clampPose({ ParamAngleX: 99, ParamEyeLOpen: NaN });
  expect([p.ParamAngleX, p.ParamEyeLOpen, p.ParamMouthOpenY]).toEqual([30, 1, 0]);
  expect(Object.keys(neutral()).sort()).toEqual(Object.keys(PARAMS).sort());
});

test("a valid model passes unchanged", () => {
  expect(checkModel(structuredClone(tiny))).toEqual(tiny);
});

test("a model from a newer format, or with an unsafe file path, is refused", () => {
  expect(() => checkModel({ ...tiny, format: 2 })).toThrow(/newer version/);
  expect(() => checkModel({ ...tiny, parts: [{ ...part, file: "../secret.png" }] })).toThrow(/file/);
  expect(() => checkModel({ ...tiny, parts: [{ ...part, clipTo: "nope" }] })).toThrow(/nope/);
});

test("broken meshes, repeated ids and non-models are refused", () => {
  expect(() => checkModel(null)).toThrow(/not a model/);
  expect(() => checkModel({ ...tiny, parts: [part, part] })).toThrow(/face_base/);
  expect(() => checkModel({ ...tiny, parts: [{ ...part, mesh: { ...part.mesh, triangles: [0, 1, 999] } }] })).toThrow(/mesh/);
});

test("a drawn turn must fit its mesh and point at a safe file", () => {
  const withTurn = (turned: unknown) => { const m = structuredClone(kit()) as any; m.parts[4].turned = turned; return m; };
  const offsets = kit().parts[4].mesh.vertices.map(() => 1);
  expect(() => checkModel(withTurn({ left: { offsets, file: "parts/a-left.png" }, right: { offsets } }))).not.toThrow();
  for (const bad of [{ left: { offsets: [1, 2] } }, { left: { offsets, file: "../a.png" } }, { back: { offsets } }, { left: null }, []])
    expect(() => checkModel(withTurn(bad))).toThrow(/turn/);
});

test("a model with a gigantic mesh gets an answer, not a crash", () => {
  const model = structuredClone(tiny) as any, many = Array(400000).fill(0.5);
  Object.assign(model.parts[0].mesh, { vertices: many, uvs: many, triangles: [0, 1, 2] });
  expect(checkModel(model).parts[0].mesh.vertices.length).toBe(400000);
});

test("the line at the shoulders has to be a number", () => {
  const withLine = (shoulders: unknown) => ({ ...tiny, rig: { ...tiny.rig, shoulders } });
  expect(checkModel(withLine(9)).rig.shoulders).toBe(9);
  for (const bad of ["9", null, Number.NaN]) expect(() => checkModel(withLine(bad))).toThrow();
});

test("a limit on how far the eyes travel is two shares from 0 to 1", () => {
  const withGlance = (glance: unknown) => ({ ...tiny, rig: { ...tiny.rig, glance } });
  expect(() => checkModel(withGlance([0.7, 0.5]))).not.toThrow();
  for (const broken of [[1.2, 0], [0.5], "far", [0.5, NaN]]) expect(() => checkModel(withGlance(broken))).toThrow(/rig/);
});
