import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { makePip } from "../../scripts/demo.ts";
import { checkModel } from "../../src/model/format.ts";
import { expressionFor, type Feeling } from "../../src/model/feelings.ts";
import { missingJoints } from "../../src/model/joints.ts";
import { deform } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import { layered, nodAgain } from "../../src/studio/depth.ts";
import { headTurns } from "../../src/studio/heads.ts";
import { main } from "../../src/studio/cli.ts";
import { loadTextures } from "../../src/studio/render.ts";

test("the free character is whole: joints, head turns and expressions, and never replaces another", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "vts-demo-")), said: string[] = [];
  await makePip(cwd, "pip", (line) => said.push(line));
  const model = checkModel(JSON.parse(await readFile(join(cwd, "models/pip/model.json"), "utf8")));
  expect(missingJoints(model)).toEqual([]);
  expect(headTurns(model)).not.toBeNull();
  expect(model.rig.depth).toMatchObject({ body: 1, head: 1, jaw: 1 });
  expect(model.rig.alive?.expressions?.map((e) => e.id)).toEqual(["happy", "surprised", "sleepy", "cross"]);
  const shown = (f: Feeling) => expressionFor(model.rig.alive!.expressions!, f)?.id;
  expect((["smile", "laugh", "surprise", "anger", "sleepy"] as const).map(shown)).toEqual([undefined, "happy", "surprised", "cross", "sleepy"]);
  expect(said.join()).toMatch(/npm start/);
  await expect(makePip(cwd)).rejects.toThrow(/already/);

  // It turns the way every new character does.
  const part = (id: string) => model.parts.find((p) => p.id === id)!, dir = join(cwd, "models/pip"), pictures = await loadTextures(dir, model);
  expect(layered(model)).toBe(true);
  for (const side of ["left", "right"]) expect(part(`ear_img_${side}_flap`)).toBeDefined();
  // Its ears have the plain colour of its hair, and are still no hair.
  expect(model.parts.filter((p) => /^ear_.*_hair$/.test(p.id))).toEqual([]);

  // The far eye stays on the face, and hidden skin does not come out behind the hair.
  const at = (x: number) => { const all = new Map(deform(model, { ...neutral(), ParamAngleX: x }).map((d) => [d.id, d.vertices])); return (id: string, how: "min" | "max") => Math[how](...[...all.get(id)!].filter((_, i) => i % 2 === 0)); };
  expect(at(-30)("eye_white_img_left", "min")).toBeGreaterThan(at(-30)("face_base", "min"));
  expect(at(30)("eye_white_img_right", "max")).toBeLessThan(at(30)("face_base", "max"));
  const face = part("face_base"), paint = (key: string) => { const { data } = pictures.get(key)!; let n = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 128) n++; return n; };
  expect(face.file).toMatch(/tucked/);
  expect(paint("face_base@left")).toBeLessThan(paint("face_base"));

  // Looking deeper up and down goes on top of it, and the older ways would take it apart.
  const nods = nodAgain({ ...model, rig: { ...model.rig, depth: { ...model.rig.depth, head: 0.5 } } }), ear = (m: typeof model, id: string) => m.parts.find((p) => p.id === id)!.turned!;
  expect(ear(nods, "ear_img_left_flap").up).toEqual(ear(nods, "ear_img_left").up);
  expect(ear(nods, "ear_img_left_flap").up).not.toEqual(ear(model, "ear_img_left_flap").up);
  expect(ear(nods, "ear_img_left_flap").left).toEqual(ear(model, "ear_img_left_flap").left);
  await expect(main(["head", "pip", "--round"], { cwd, say: () => {} })).rejects.toThrow(/--layers/);
  const before = await readFile(join(dir, "model.json"), "utf8");
  await main(["head", "pip", "--layers"], { cwd, say: () => {} });
  expect(await readFile(join(dir, "model.json"), "utf8")).toBe(before);
});
