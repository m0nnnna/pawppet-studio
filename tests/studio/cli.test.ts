import { beforeEach, expect, test } from "vitest";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRgba } from "../../src/images.ts";
import { importRun } from "../../src/studio/import.ts";
import { main } from "../../src/studio/cli.ts";
import { drawRun, H, W } from "./fixture.ts";

let cwd: string, said: string[];
const cli = (...argv: string[]) => main(argv, { cwd, say: (line) => said.push(line) });
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "studio-"));
  said = [];
  await drawRun(join(cwd, "out/20261221-000000"));
});

test("imports a run and draws a pose", async () => {
  await cli("import", "20261221-000000", "--name", "kit", "--ears", "front");
  await cli("pose", "kit", "ParamAngleX=-30", "ParamEyeLOpen=0", "--out", "turned.png");
  const img = await loadRgba(join(cwd, "turned.png"));
  expect([img.width, img.height]).toEqual([W, H]);
  expect(said.join("\n")).toMatch(/turned\.png/);
});

test("draws a sheet of many poses", async () => {
  await cli("import", "20261221-000000", "--name", "kit");
  await cli("pose", "kit", "--sheet", "--out", "sheet.png");
  expect((await loadRgba(join(cwd, "sheet.png"))).width).toBeGreaterThan(1000);
});

test("wrong names are answered with the ones that exist", async () => {
  await cli("import", "20261221-000000", "--name", "kit");
  await expect(cli("pose", "cat")).rejects.toThrow(/kit/);
  await expect(cli("pose", "kit", "AngleX=3")).rejects.toThrow(/ParamAngleX/);
  await expect(cli("pose", "kit", "ParamAngleX=left")).rejects.toThrow(/number/);
  await expect(cli("import", "nope", "--name", "x")).rejects.toThrow(/20261221-000000/);
  await expect(cli("import", "20261221-000000", "--name", "kit2", "--ears", "sideways")).rejects.toThrow(/front/);
  await expect(cli("dance")).rejects.toThrow(/import.*pose/s);
  expect(await readdir(join(cwd, "models"))).toEqual(["kit"]);
});

test("starting explains missing pages and a port in use", async () => {
  await expect(cli("start")).rejects.toThrow(/npm start/);
  await mkdir(join(cwd, "dist"));
  await writeFile(join(cwd, "dist/index.html"), "");
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  try {
    await expect(cli("start", "--port", String((taken.address() as AddressInfo).port))).rejects.toThrow(/in use/);
  } finally { taken.close(); }
  await expect(cli("start", "--port", "x")).rejects.toThrow(/number/);
});

test("a settings file makes a character move by itself, and without one its settings are shown", async () => {
  await cli("import", "20261221-000000", "--name", "kit");
  const saved = async () => JSON.parse(await readFile(join(cwd, "models/kit/model.json"), "utf8")).rig.alive, expressions = [{ id: "bored", label: "Bored", add: { ParamAngleZ: 8 } }];
  await cli("alive", "kit");
  expect(said.at(-1)).toMatch(/not switched on/);
  expect(await saved()).toBeUndefined();
  await writeFile(join(cwd, "kit.json"), JSON.stringify({ expressions }));
  await cli("alive", "kit", "kit.json");
  expect(await saved()).toEqual({ expressions });
  await cli("alive", "kit");
  expect(JSON.parse(said.at(-1)!)).toEqual({ expressions });
  await writeFile(join(cwd, "bad.json"), JSON.stringify({ expressions: [{ id: "bored" }] }));
  await expect(cli("alive", "kit", "bad.json")).rejects.toThrow(/rig/);
  await writeFile(join(cwd, "typo.json"), JSON.stringify({ charm: [] }));
  await expect(cli("alive", "kit", "typo.json")).rejects.toThrow(/charm/);
  await expect(cli("alive", "kit", "gone.json")).rejects.toThrow(/gone.json/);
  expect(await saved()).toEqual({ expressions });
});

test("draws a sheet of the expressions", async () => {
  await cli("import", "20261221-000000", "--name", "kit");
  await cli("pose", "kit", "--expressions", "--out", "faces.png");
  expect((await loadRgba(join(cwd, "faces.png"))).width).toBeGreaterThan(1000);
});

test("says what an imported character still needs, and changes nothing", async () => {
  await cli("import", "20261221-000000", "--name", "kit"); expect(said.at(-1)).toMatch(/finish kit/);
  const file = join(cwd, "models/kit/model.json"), before = await readFile(file, "utf8");
  await cli("finish", "kit");
  expect(said.join("\n")).toMatch(/Stiff arms[\s\S]*docs\/manuals\/pieces\.md/); expect(said.at(-1)).toMatch(/not finished yet/);
  expect(await readFile(file, "utf8")).toBe(before);
});

test("names the parts that are drawn at a spot, front to back", async () => {
  const { model } = await importRun(join(cwd, "out/20261221-000000"), join(cwd, "models"), { name: "kit" }), { cx, cy } = model.rig.head;
  await cli("alive", "kit", "--at", `${cx},${cy}`);
  expect(said.at(-1)).toMatch(/face_base/);
  expect(said.at(-1)).not.toMatch(/torso/);
  await cli("alive", "kit", "--at", "1,1");
  expect(said.at(-1)).toMatch(/Nothing/);
  await expect(cli("alive", "kit", "--at", "left")).rejects.toThrow(/--at/);
});
