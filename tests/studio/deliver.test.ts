import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { openCharacter } from "../../src/live/character-file.ts";
import { deliver } from "../../src/studio/deliver.ts";
import { googleFrom } from "../../src/studio/google.ts";
import { startServer } from "../../src/studio/server.ts";
import { contents } from "../live/files.ts";
import { askAt } from "./http.ts";

let root: string;
const put = async (path: string, data: string | Uint8Array) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), data); };
const places = () => ({ modelsDir: join(root, "models"), releasesDir: join(root, "releases"), outDir: join(root, "deliveries") });
const DEB = "Pawppet-1.10.0-Ubuntu.deb", EXE = "Pawppet-1.10.0-Windows-Setup.exe";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "vts-deliver-"));
  for (const name of ["Robin", "Ash"]) {
    for (const [file, data] of Object.entries(contents(name, name.length))) await put(`models/${name}/${file}`, data);
    await put(`models/${name}/source/ledger.json`, "what it cost");
  }
});
const installers = async () => {
  await put("releases/1.9.0/Pawppet-1.9.0-Ubuntu.deb", "old");
  await put(`releases/1.10.0/${DEB}`, "deb");
  await put(`releases/1.10.0/${EXE}`, "exe");
};

test("whoever gets a character finds that one, the newest installers and a README, and nothing else", async () => {
  await installers();
  const made = await deliver({ name: "Robin", ...places() });
  expect(made).toEqual({ dir: join(root, "deliveries/Robin"), files: ["README.txt", DEB, EXE, "Robin.vtuber"], missing: [] });
  expect((await readdir(made.dir)).sort()).toEqual([...made.files].sort());
  const file = await readFile(join(made.dir, "Robin.vtuber")), readme = await readFile(join(made.dir, "README.txt"), "utf8");
  expect(openCharacter(file).model.name).toBe("Robin");
  for (const text of [file.toString("latin1"), readme]) expect(text).not.toMatch(/Ash|ledger|what it cost/);
  expect(readme).toContain("Robin.vtuber");
  expect(readme).toMatch(/up to whoever made it/);
  expect(readme).toMatch(/Open Pawppet before OBS/);
  expect(readme).toContain("http://127.0.0.1:4311/player/Robin");
  expect(await readFile(join(made.dir, DEB), "utf8")).toBe("deb");
});

test("what was left in the folder before is gone", async () => {
  await installers();
  await put("deliveries/Robin/Ash.vtuber", "somebody else's");
  await deliver({ name: "Robin", ...places() });
  expect(await readdir(join(root, "deliveries/Robin"))).not.toContain("Ash.vtuber");
  expect(await readdir(join(root, "deliveries"))).toEqual(["Robin"]);
});

test("installers made from older code are not sent", async () => {
  await installers();
  await put("releases/1.10.0/made-from.txt", "then");
  expect(await deliver({ name: "Robin", ...places(), stamp: "now" })).toMatchObject({ files: ["README.txt", "Robin.vtuber"], missing: ["the Ubuntu installer", "the Windows installer"] });
  await put("releases/1.10.0/made-from.txt", "now");
  expect((await deliver({ name: "Robin", ...places(), stamp: "now" })).missing).toEqual([]);
});

test("without installers it still makes the character file, and says what is missing", async () => {
  expect(await deliver({ name: "Ash", ...places() })).toMatchObject({ files: ["README.txt", "Ash.vtuber"], missing: ["the Ubuntu installer", "the Windows installer"] });
});

test.each(["Nobody", "../models", "", ".."])("there is no delivery for %j", async (name) => {
  await expect(deliver({ name, ...places() })).rejects.toThrow(/no character/i);
});

test("the studio's page can ask for it, and an agent cannot", async () => {
  const server = await startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor"), releasesDir: join(root, "releases"), deliveriesDir: join(root, "deliveries") });
  const ask = (name: string) => askAt(Number(new URL(server.url).port), `/api/models/${name}/deliver`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  try {
    expect(JSON.parse((await ask("Robin")).text).files).toContain("Robin.vtuber");
    expect(await ask("Nobody")).toMatchObject({ status: 409 });
  } finally { await server.close(); }
  expect(await readFile(new URL("../../src/studio/tools.ts", import.meta.url), "utf8")).not.toMatch(/deliver/i);
});
