import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { loadRgba, saveRgba } from "../../src/images.ts";
import { checkModel } from "../../src/model/format.ts";
import { Characters } from "../../src/studio/characters.ts";
import { importRun } from "../../src/studio/import.ts";
import { SettingsFile } from "../../src/studio/settings.ts";
import { draw, drawRun } from "./fixture.ts";

let out: string, models: string, all: Characters;
beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "vts-characters-"));
  [out, models] = [join(root, "out"), join(root, "models")];
  await mkdir(join(models, "luna"), { recursive: true });
  all = new Characters(out, models);
});
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#f00" } });

test("a new character starts empty, with a five dollar limit", async () => {
  const c = await all.create("fox");
  expect(c).toMatchObject({ name: "fox", stage: "sheet", pictures: [], findings: null, drawings: [], accepted: null, limitUsd: 5, job: null, versions: [], version: null });
  expect(await new Characters(out, models).get(c.id)).toEqual(c);
  expect(await all.list()).toEqual([c]);
});

test("names that are taken or unsafe are refused", async () => {
  await all.create("fox");
  for (const taken of ["luna", "Luna", "fox", "FOX"]) await expect(all.create(taken)).rejects.toThrow(/already/);
  for (const bad of ["", "../x", "a b", ".new-x", "x".repeat(41)]) await expect(all.create(bad)).rejects.toThrow(/letters, numbers/);
  const both = await Promise.allSettled([all.create("twin"), all.create("twin")]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
});

test("folders that are not characters are left out, and unknown ones refused", async () => {
  await mkdir(join(out, "20261221-211545"), { recursive: true });
  await mkdir(join(out, "broken"));
  await writeFile(join(out, "broken/character.json"), "{");
  expect(await all.list()).toEqual([]);
  for (const id of ["20261221-211545", "nope", "../models/luna"]) await expect(all.get(id)).rejects.toThrow(/no such character/i);
});

test("pictures are stored upright and not larger than needed", async () => {
  const { id } = await all.create("fox");
  await all.addPicture(id, await picture(60, 40).jpeg().withMetadata({ orientation: 6 }).toBuffer());
  const c = await all.addPicture(id, await picture(4000, 1000).webp().toBuffer());
  expect(c.pictures).toEqual([1, 2]);
  const run = await all.run(id);
  expect(await run.read("refs/1.png")).toMatchObject({ width: 40, height: 60 });
  expect(await run.read("refs/2.png")).toMatchObject({ width: 2048, height: 512 });
  expect((await all.removePicture(id, 1)).pictures).toEqual([2]);
  expect((await all.addPicture(id, await picture(9, 9).png().toBuffer())).pictures).toEqual([2, 3]);
});

test("things that are not pictures, or too big or too many, are refused", async () => {
  const { id } = await all.create("fox"), svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
  for (const bad of [Buffer.from("hello"), Buffer.alloc(0), svg, await picture(9, 9).gif().toBuffer()])
    await expect(all.addPicture(id, bad)).rejects.toThrow("That is not a picture the studio can read. Use PNG, JPEG or WebP.");
  await expect(all.addPicture(id, Buffer.alloc(20 * 1024 * 1024 + 1))).rejects.toThrow(/20 MB/);
  await expect(all.addPicture(id, await picture(10000, 5001).png().toBuffer())).rejects.toThrow(/50 megapixels/);
  const small = await picture(9, 9).png().toBuffer();
  const added = await Promise.allSettled(Array.from({ length: 7 }, () => all.addPicture(id, small)));
  expect(added.filter((r) => r.status === "rejected")).toHaveLength(1);
  expect((await all.get(id)).pictures).toHaveLength(6);
});

test("changes made at the same moment all count", async () => {
  const { id } = await all.create("fox");
  await Promise.all(Array.from({ length: 50 }, () => all.update(id, (c) => { c.limitUsd++; })));
  expect((await all.get(id)).limitUsd).toBe(55);
  await expect(all.update(id, () => { throw new Error("no"); })).rejects.toThrow("no");
  expect((await all.update(id, (c) => { c.limitUsd = 1; })).limitUsd).toBe(1);
});

test("an earlier version brings back the parts and the model, but not the money or the settings", async () => {
  const { id } = await all.create("fox"), run = await all.run(id);
  await drawRun(run.dir);
  const { dir } = await importRun(run.dir, models, { name: "fox" });
  await all.keepVersion(id, "Made");
  const before = await readFile(join(dir, "parts/mouth_a.png"));

  await saveRgba(draw(["box", 182, 184, 36, 24, [1, 2, 3]]), join(run.dir, "states/mouth-a.png"));
  await mkdir(join(run.dir, "filled"));
  await writeFile(join(run.dir, "filled/new.png"), "x");
  const tracking = { mirror: false, smoothing: 0.9, gain: {} };
  const model = checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8")));
  await writeFile(join(dir, "model.json"), JSON.stringify({ ...model, tracking }));
  await importRun(run.dir, models, { name: "fox", replace: true });
  await all.keepVersion(id, "Expressions again");
  await writeFile(join(run.dir, "ledger.json"), '[{"costUsd":1}]');

  const c = await all.useVersion(id, () => 1);
  expect(c.version).toBe(1);
  expect(c.versions.map((v) => [v.n, v.what])).toEqual([[1, "Made"], [2, "Expressions again"]]);
  expect(await readFile(join(dir, "parts/mouth_a.png"))).toEqual(before);
  expect((await loadRgba(join(run.dir, "states/mouth-a.png"))).data.slice((190 * 400 + 200) * 4, (190 * 400 + 200) * 4 + 3)).toEqual(new Uint8Array([150, 40, 50]));
  expect(await readdir(run.dir)).not.toContain("filled");
  expect(checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8"))).tracking).toEqual(tracking);
  expect(await readFile(join(run.dir, "ledger.json"), "utf8")).toContain("1");
  expect((await readdir(models)).sort()).toEqual(["fox", "luna"]);

  expect((await all.useVersion(id, () => 2)).version).toBe(2);
  expect(await readdir(run.dir)).toContain("filled");
  await expect(all.useVersion(id, () => 3)).rejects.toThrow(/version/);
});

test("something new after going back takes the place of what was undone", async () => {
  const { id } = await all.create("fox"), run = await all.run(id);
  await drawRun(run.dir);
  await importRun(run.dir, models, { name: "fox" });
  for (const what of ["one", "two"]) await all.keepVersion(id, what);
  await all.useVersion(id, () => 1);
  const c = await all.keepVersion(id, "three");
  expect(c.versions.map((v) => v.what)).toEqual(["one", "three"]);
  expect(c.version).toBe(c.versions[1].n);
});

test("going back that was cut off is finished on the next start", async () => {
  const { id } = await all.create("fox"), run = await all.run(id);
  await drawRun(run.dir);
  await importRun(run.dir, models, { name: "fox" });
  await all.keepVersion(id, "one");
  await all.keepVersion(id, "two");
  await all.update(id, (c) => { c.restoring = 1; });
  await writeFile(join(run.dir, "parts/face_base.png"), "half");
  await new Characters(out, models).recover();
  const c = await all.get(id);
  expect([c.version, c.restoring]).toEqual([1, undefined]);
  await loadRgba(join(run.dir, "parts/face_base.png"));
});

test("studio settings start strict and are kept", async () => {
  const file = new SettingsFile(out);
  expect(await file.get()).toEqual({ agentLimitUsd: 0, agentSpentUsd: 0, acceptMyself: true });
  await Promise.all([1, 2, 3].map(() => file.update((s) => { s.agentSpentUsd += 0.5; })));
  expect(await new SettingsFile(out).get()).toEqual({ agentLimitUsd: 0, agentSpentUsd: 1.5, acceptMyself: true });
});
