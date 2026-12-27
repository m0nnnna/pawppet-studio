import { mkdir, mkdtemp, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createLibrary } from "../../viewer/library.ts";
import { characterFile, png } from "../live/files.ts";

const place = async (name = "characters") => join(await mkdtemp(join(tmpdir(), "vtv-")), name);
const saved = async (dir: string, name: string) => JSON.parse(await readFile(join(dir, name, "model.json"), "utf8"));
const settings = { mirror: false, smoothing: 0.2, gain: {} };

test("a character file is kept, and more than one can be", async () => {
  const dir = await place("Zoë 日本 characters"), library = await createLibrary(dir);
  expect(await library.list()).toEqual([]);
  expect(await library.add(characterFile("Robin"))).toEqual({ name: "Robin", replaced: false });
  await library.add(characterFile("Ash"));
  expect(await library.list()).toEqual(["Ash", "Robin"]);
  expect(await (await createLibrary(dir)).list()).toEqual(["Ash", "Robin"]);
  expect((await readdir(join(dir, "Robin"))).sort()).toEqual(["model.json", "parts"]);
});

test("a newer file of the same character replaces its pictures and keeps the person's settings", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("Robin", 1));
  expect(await library.setTracking("Robin", settings)).toEqual(settings);
  await library.add(characterFile("Robin", 2));
  expect((await saved(dir, "Robin")).tracking).toEqual(settings);
  expect(new Uint8Array(await readFile(join(dir, "Robin/parts/torso.png")))).toEqual(png(2));
  expect(await readdir(dir)).toEqual(["Robin"]);
});

test("a name that only differs in capitals is the same character, as it is on Windows", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("robin"));
  await library.setTracking("robin", settings);
  await library.add(characterFile("Robin"));
  expect(await readdir(dir)).toEqual(["Robin"]);
  expect((await saved(dir, "Robin")).tracking).toEqual(settings);
});

test("a bad file changes nothing", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("Robin", 1));
  await expect(library.add(characterFile("Robin", 2).slice(0, 3000))).rejects.toThrow(/damaged/);
  expect(await readdir(dir)).toEqual(["Robin"]);
  expect(new Uint8Array(await readFile(join(dir, "Robin/parts/torso.png")))).toEqual(png(1));
});

test("a character whose saved settings got damaged can still be replaced", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("Robin"));
  await writeFile(join(dir, "Robin/model.json"), "{");
  await library.add(characterFile("Robin"));
  expect((await saved(dir, "Robin")).tracking.mirror).toBe(true);
});

test("characters can be removed, but only characters", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("Robin"));
  await expect(library.remove("..")).rejects.toThrow(/no character/);
  await expect(library.remove("Ash")).rejects.toThrow(/no character/);
  await library.remove("Robin");
  expect(await readdir(dir)).toEqual([]);
});

test("after a crash in the middle of replacing, the old character is back", async () => {
  const dir = await place(), library = await createLibrary(dir);
  await library.add(characterFile("Robin"));
  await rename(join(dir, "Robin"), join(dir, ".old-Robin"));
  await mkdir(join(dir, ".new-Robin"));
  expect(await (await createLibrary(dir)).list()).toEqual(["Robin"]);
  expect(await readdir(dir)).toEqual(["Robin"]);
});
