import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createActs, readAct } from "../../src/live/acts.ts";
import { openCharacter, packCharacter } from "../../src/live/character-file.ts";
import type { Model } from "../../src/model/format.ts";
import { changeOutfit } from "../../src/model/outfits.ts";
import { commandsOf } from "../../src/studio/chat.ts";
import { googleFrom } from "../../src/studio/google.ts";
import { startServer } from "../../src/studio/server.ts";
import { startViewer } from "../../viewer/server.ts";
import { kit } from "../model/kit.ts";
import { askAt, pageAt, until } from "../studio/http.ts";
import { contents, png } from "./files.ts";

const closet = (outfit?: string): Model => ({ ...kit(), outfits: [{ id: "santa", label: "Santa", parts: { torso: { file: "parts/torso_santa.png" } } }, { id: "suit", label: "Suit", parts: { torso: { file: "parts/torso_suit.png" } } }], ...(outfit && { outfit }) });
async function save(dir: string, model: Model): Promise<void> {
  await mkdir(join(dir, "parts"), { recursive: true });
  for (const [name, data] of Object.entries(contents(model.name, 0, model))) await writeFile(join(dir, name), data);
  for (const id of ["santa", "suit"]) await writeFile(join(dir, `parts/torso_${id}.png`), png());
}

test.each(["the studio", "Pawppet"])("in %s clothes can be changed, and the pages hear of it", async (which) => {
  const root = await mkdtemp(join(tmpdir(), "vts-outfits-")), dir = join(root, "models/kit");
  await save(dir, closet());
  const server = await (which === "Pawppet" ? startViewer({ port: 0, dir: join(root, "models"), webDir: root, trackerDir: root, wasmDir: root }) : startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: root, vendorDir: root }));
  const port = Number(new URL(server.url).port), page = await pageAt(port), saved = async () => JSON.parse(await readFile(join(dir, "model.json"), "utf8")).outfit;
  const put = (outfit: unknown) => askAt(port, "/api/models/kit/outfit", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outfit }) });
  try {
    expect((await put("santa")).status).toBe(200);
    expect(await saved()).toBe("santa");
    await until(() => page.messages.some((m) => m.type === "model" && m.name === "kit"));
    expect((await put("dress")).status).toBe(400);
    expect((await put(undefined)).status).toBe(400);
    expect((await put(null)).status).toBe(200);
    expect(await saved()).toBeUndefined();
    const act = await askAt(port, "/api/do", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "outfit", id: "suit" }) });
    expect([act.status, await saved()]).toEqual([200, "suit"]);
  } finally { page.close?.(); await server.close(); }
});

test("a character file has every outfit in it, and starts in its usual clothes", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "vts-outfits-")), "kit");
  await save(dir, closet("santa"));
  const { model, files } = openCharacter(await packCharacter(dir));
  expect(model.outfits!.map((o) => o.id)).toEqual(["santa", "suit"]);
  expect(model.outfit).toBeUndefined();
  expect([...files.keys()]).toEqual(expect.arrayContaining(["parts/torso_santa.png", "parts/torso_suit.png"]));
});

function room(start?: string) {
  let model = closet(start);
  const none = () => {}, acts = createActs({ names: async () => ["kit"], open: async () => model, changeProp: async () => [], wear: async (_, id) => { model = changeOutfit(model, id); } },
    { mood: none, moodNow: () => null, hold: none, holdNow: () => null, sleep: none, asleep: () => false, act: none });
  return { acts, worn: () => model.outfit };
}
test("an outfit asked for a while gives way again to what was worn before", async () => {
  const { acts, worn } = room("suit");
  await acts.run(readAct({ do: "outfit", id: "santa", seconds: 0.05 }));
  expect(worn()).toBe("santa");
  await until(() => worn() === "suit");
  acts.close();
});
test("asked twice, the first outfit still comes back", async () => {
  const { acts, worn } = room();
  await acts.run({ do: "outfit", id: "santa", seconds: 5 });
  await acts.run({ do: "outfit", id: "suit", seconds: 0.05 });
  await until(() => worn() === undefined);
  acts.close();
});
test("an outfit switches on and off, and one nobody has is refused", async () => {
  const { acts, worn } = room();
  await acts.run({ do: "outfit", id: "santa" });
  expect(worn()).toBe("santa");
  await acts.run({ do: "outfit", id: "suit", on: false });
  expect(worn()).toBe("santa");
  await acts.run({ do: "outfit", id: "santa" });
  expect(worn()).toBeUndefined();
  await expect(acts.run({ do: "outfit", id: "dress" })).rejects.toThrow(/outfit "dress"/);
  acts.close();
});
test("the chat can ask for an outfit, and a hat with the same name comes first", () => {
  const model = closet();
  expect(commandsOf(model).find((c) => c.word === "santa")?.act).toEqual({ do: "outfit", id: "santa", seconds: 60, name: "kit" });
  model.props = [{ id: "santa", label: "Santa hat", on: false, follows: "head" }];
  expect(commandsOf(model).filter((c) => c.word.startsWith("santa")).map((c) => [c.word, c.act.do])).toEqual([["santa", "prop"], ["santaoutfit", "outfit"]]);
});
