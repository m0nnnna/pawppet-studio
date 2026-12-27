import { beforeAll, expect, test } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMask, composite, emptyCanvas, maskFromAlpha, paste, type Rgba } from "../../src/images.ts";
import type { Model } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral } from "../../src/model/params.ts";
import { importRun } from "../../src/studio/import.ts";
import { loadTextures, renderParts, renderPose } from "../../src/studio/render.ts";
import { differing, drawRun, H, W } from "./fixture.ts";

let model: Model, textures: Map<string, Rgba>;
beforeAll(async () => {
  const run = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(run);
  const made = await importRun(run, await mkdtemp(join(tmpdir(), "models-")), { name: "kit" });
  model = made.model;
  textures = await loadTextures(made.dir, model);
});
const placed = (id: string) => {
  const { box } = model.parts.find((p) => p.id === id)!;
  return paste(textures.get(id)!, W, H, box.x, box.y);
};
const pixel = (img: Rgba, x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

test("the neutral pose looks exactly like the stacked parts", () => {
  const layers = model.parts.filter((p) => !p.role.endsWith("_state"))
    .map((p) => (p.clipTo ? applyMask(placed(p.id), maskFromAlpha(placed(p.clipTo))) : placed(p.id)));
  expect(differing(renderPose(model, textures, neutral()), composite(layers), 3)).toBeLessThan(0.002);
});

test("an iris shows only inside its eye white", () => {
  const img = renderPose(model, textures, neutral());
  expect(pixel(img, 172, 148)).toEqual([230, 160, 20, 255]);
  expect(pixel(img, 172, 157)).toEqual([250, 215, 195, 255]); // iris reaches here, the eye does not
});

test("no seams between triangles on a half-transparent part", () => {
  const box = { x: 5, y: 5, w: 40, h: 30 };
  const glass: Model = { ...model, canvas: { width: 50, height: 40 }, parts: [{ id: "g", file: "parts/g.png", role: "plain", box, depth: 0, mesh: gridMesh(box, 7) }] };
  const texture = emptyCanvas(40, 30);
  for (let i = 0; i < texture.data.length; i += 4) texture.data.set([10, 200, 30, 128], i);
  const slanted = new Float32Array(glass.parts[0].mesh.vertices.map((v, i, all) => (i % 2 ? v : v + all[i + 1] * 0.13)));
  const img = renderParts(glass, new Map([["g", texture]]), [{ id: "g", vertices: slanted, opacity: 1 }]);
  const alphas = new Set<number>();
  for (let y = 8; y < 32; y++) for (let x = 14; x < 42; x++) alphas.add(pixel(img, x, y)[3]);
  expect([...alphas]).toEqual([128]);
});

test("a head turned and nodding mixes both repainted pictures", () => {
  const solid = (...c: number[]): Rgba => ({ width: 20, height: 20, data: new Uint8Array(1600).map((_, i) => [...c, 255][i % 4]) });
  const box = { x: 100, y: 100, w: 20, h: 20 }, mesh = gridMesh(box, 10), vertices = new Float32Array(mesh.vertices);
  const one: Model = { ...model, parts: [{ id: "f", file: "parts/f.png", role: "face", depth: 0, box, mesh }] };
  const textures = new Map([["f", solid(200, 0, 0)], ["f@left", solid(0, 200, 0)], ["f@up", solid(0, 0, 200)]]);
  const turns = [{ side: "left" as const, amount: 0.5 }, { side: "up" as const, amount: 0.25 }];
  expect(pixel(renderParts(one, textures, [{ id: "f", vertices, opacity: 1, turns }]), 110, 110)).toEqual([50, 100, 50, 255]);
});

test("a turned head fades from its own picture to the repainted one", () => {
  const solid = (r: number, b: number): Rgba => ({ width: 20, height: 20, data: new Uint8Array(1600).map((_, i) => [r, 0, b, 255][i % 4]) });
  const box = { x: 100, y: 100, w: 20, h: 20 }, mesh = gridMesh(box, 10), offsets = mesh.vertices.map(() => 0);
  const one: Model = { ...model, parts: [{ id: "f", file: "parts/f.png", role: "face", depth: 0, box, mesh, turned: { left: { offsets }, right: { offsets, file: "parts/f-right.png" } } }] };
  const at = (angle: number) => pixel(renderPose(one, new Map([["f", solid(200, 0)], ["f@right", solid(0, 200)]]), { ...neutral(), ParamAngleX: angle }), 110, 110);
  expect(at(0)).toEqual([200, 0, 0, 255]);
  expect(at(15)).toEqual([100, 0, 100, 255]);
  expect(at(30)).toEqual([0, 0, 200, 255]);
});
