import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkModel } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { enliven } from "../../src/studio/alive.ts";
import { main } from "../../src/studio/cli.ts";
import { kit } from "../model/kit.ts";

const charm = { parts: ["torso"], from: [200, 262] as [number, number], to: [200, 302] as [number, number], width: 30 };

test("switching a character on gives what carries a charm a mesh fine enough to swing it", () => {
  const coarse = kit(), at = coarse.parts.find((p) => p.id === "torso")!;
  at.mesh = gridMesh(at.box, 47);
  const model = enliven(coarse, { charms: [{ ...charm, parts: ["torso", "neck", "gone"] }] }), torso = model.parts.find((p) => p.id === "torso")!;
  checkModel(model);
  expect(model.rig.alive!.charms![0].parts).toEqual(["torso", "neck"]);
  const x = [...new Set(torso.mesh.vertices.filter((_, i) => i % 2 === 0))].sort((a, b) => a - b);
  expect(x[1] - x[0]).toBeLessThanOrEqual(12);
  expect([x[0], x.at(-1)]).toEqual([100, 300]);
});

test("a part with drawn turns keeps its mesh, because they belong to its corners", () => {
  const m = kit(), torso = m.parts.find((p) => p.id === "torso")!, before = torso.mesh;
  torso.turned = { left: { offsets: before.vertices.map(() => 0) } };
  expect(enliven(m, { charms: [charm] }).parts.find((p) => p.id === "torso")!.mesh).toEqual(before);
});

test("a charm whose parts are all gone is dropped", () => expect(enliven(kit(), { charms: [{ ...charm, parts: ["gone"] }] }).rig.alive).toEqual({ charms: [] }));

test("a character keeps the expressions it is given", () => {
  const expressions = [{ id: "bored", label: "Bored", add: { ParamAngleZ: 8 } }];
  expect(enliven(kit(), { expressions }).rig.alive).toEqual({ expressions });
});

test("the settings file may say that its hands rest until real keys move them", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "vts-typing-"));
  await mkdir(join(cwd, "models/kit/parts"), { recursive: true });
  await writeFile(join(cwd, "models/kit/model.json"), JSON.stringify(kit()));
  await writeFile(join(cwd, "own.json"), JSON.stringify({ typing: false }));
  await main(["alive", "kit", "own.json"], { cwd, say: () => {} });
  expect(JSON.parse(await readFile(join(cwd, "models/kit/model.json"), "utf8")).rig.alive).toEqual({ typing: false });
});

test("the settings file may say that it stands, and only with yes or no", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "vts-stands-")), file = join(cwd, "models/kit/model.json");
  await mkdir(join(cwd, "models/kit/parts"), { recursive: true });
  await writeFile(file, JSON.stringify(kit()));
  await writeFile(join(cwd, "own.json"), JSON.stringify({ stands: true }));
  await main(["alive", "kit", "own.json"], { cwd, say: () => {} });
  expect(JSON.parse(await readFile(file, "utf8")).rig.alive).toEqual({ stands: true });
  expect(() => checkModel({ ...kit(), rig: { ...kit().rig, alive: { stands: "yes" } } })).toThrow();
});
