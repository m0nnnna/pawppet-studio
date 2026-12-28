import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { makePip } from "../../scripts/demo.ts";
import { checkModel } from "../../src/model/format.ts";
import { expressionFor, type Feeling } from "../../src/model/feelings.ts";
import { missingJoints } from "../../src/model/joints.ts";
import { headTurns } from "../../src/studio/heads.ts";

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
});
