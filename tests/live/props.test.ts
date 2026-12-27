import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { packCharacter, openCharacter } from "../../src/live/character-file.ts";
import { addPicture, type Prop } from "../../src/model/props.ts";
import type { Model } from "../../src/model/format.ts";
import { googleFrom } from "../../src/studio/google.ts";
import { replaceModel } from "../../src/studio/import.ts";
import { startServer } from "../../src/studio/server.ts";
import { createLibrary } from "../../viewer/library.ts";
import { startViewer } from "../../viewer/server.ts";
import { kit } from "../model/kit.ts";
import { type Ask, askAt, pageAt, until } from "../studio/http.ts";
import { contents, png } from "./files.ts";
import { zipSync } from "fflate";

const CAP: Prop = { id: "cap", label: "Cap", on: false, follows: "head", hides: ["ear_img_left"] };
const capped = (): Model => { const m = kit(); return { ...m, parts: [...m.parts, { ...m.parts[0], id: "cap", file: "parts/cap.png", role: "plain", prop: "cap" }], props: [CAP] }; };
async function save(dir: string, model: Model, shade = 0): Promise<void> {
  await mkdir(join(dir, "parts"), { recursive: true });
  for (const [name, data] of Object.entries(contents(model.name, shade, model))) await writeFile(join(dir, name), data);
}
const folder = () => mkdtemp(join(tmpdir(), "vts-props-"));

const starts: Record<string, (root: string) => Promise<{ url: string; close(): Promise<void> }>> = {
  "the studio": (root) => startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: root, vendorDir: root }),
  Pawppet: (root) => startViewer({ port: 0, dir: join(root, "models"), webDir: root, trackerDir: root, wasmDir: root }),
};
test.each(Object.keys(starts))("in %s props can be switched, placed, added and removed", async (which) => {
  const root = await folder(), dir = join(root, "models/kit");
  await save(dir, capped());
  const server = await starts[which](root), port = Number(new URL(server.url).port), page = await pageAt(port), at = "/api/models/kit/props";
  const ask = (path: string, opts?: Ask) => askAt(port, path, opts), saved = async (): Promise<Model> => JSON.parse(await readFile(join(dir, "model.json"), "utf8"));
  const patch = (id: string, body: unknown) => ask(`${at}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const give = (body: Uint8Array, label = "Mug") => ask(`${at}?label=${encodeURIComponent(label)}`, { method: "POST", headers: { "Content-Type": "image/png" }, body: Buffer.from(body) });
  try {
    expect((await patch("cap", { on: true })).status).toBe(200);
    expect((await saved()).props![0].on).toBe(true);
    await until(() => page.messages.some((m) => m.type === "props" && m.name === "kit" && m.props[0].on));
    expect(page.messages.some((m) => m.type === "model")).toBe(false);
    const two = await Promise.all([patch("cap", { place: { x: 4, y: 0, size: 1, angle: 0 } }), patch("cap", { on: false })]);
    expect(two.map((a) => a.status)).toEqual([200, 200]);
    expect((await saved()).props![0]).toMatchObject({ on: false, place: { x: 4 } });
    expect((await patch("hat", { on: true })).status).toBe(400);
    expect((await patch("cap", { on: 1 })).status).toBe(400);

    const answer = await give(png(5), "Müg ☕.png"), { id } = JSON.parse(answer.text);
    expect(answer.status).toBe(200);
    expect((await saved()).props![1]).toMatchObject({ id, label: "Müg ☕", own: true, on: true });
    expect((await ask(`/models/kit/parts/${id}.png`)).status).toBe(200);
    await until(() => page.messages.some((m) => m.type === "model" && m.name === "kit"));
    expect(await give(Buffer.from("<svg/>"))).toMatchObject({ status: 400, text: expect.stringMatching(/picture/) });
    expect((await give(png(5, 5000))).status).toBe(400);
    expect((await ask(at, { method: "POST", headers: { "Content-Type": "image/png", Origin: "https://evil.example" }, body: Buffer.from(png()) })).status).toBe(403);
    expect((await ask(`${at}/cap`, { method: "DELETE" })).status).toBe(400);
    expect((await ask(`${at}/${id}`, { method: "DELETE" })).status).toBe(200);
    expect((await saved()).props).toHaveLength(1);
    expect(existsSync(join(dir, `parts/${id}.png`))).toBe(false);
    expect((await ask("/api/models/nobody/props/cap", { method: "DELETE" })).status).toBe(400);
  } finally { page.close(); await server.close(); }
});

test("a character file brings its props, and whoever gets it cannot throw them away", async () => {
  const dir = await folder(), { model } = addPicture(capped(), "Mug", 1, 1);
  await save(dir, model);
  const opened = openCharacter(await packCharacter(dir)).model;
  expect(opened.props!.map((p) => [p.id, p.own])).toEqual([["cap", undefined], ["own_1", undefined]]);
});

test("a newer character file keeps what its user added and switched on", async () => {
  const dir = await folder(), library = await createLibrary(dir), file = (shade: number) => zipSync(contents("kit", shade, capped()), { level: 0 });
  await library.add(file(1));
  await library.changeProp("kit", "cap", { on: true });
  const { props } = await library.addProp("kit", "Mug", Buffer.from(png(7)));
  await library.add(file(2));
  const model: Model = JSON.parse(await readFile(join(dir, "kit/model.json"), "utf8"));
  expect(model.props!.map((p) => [p.label, p.on])).toEqual([["Cap", true], ["Mug", true]]);
  expect(new Uint8Array(await readFile(join(dir, `kit/parts/${props[1].id}.png`)))).toEqual(png(7));
  expect(new Uint8Array(await readFile(join(dir, "kit/parts/cap.png")))).toEqual(png(2));
});

test("a character that is made again keeps its props and their pictures", async () => {
  const dir = await folder();
  await save(join(dir, "kit"), capped(), 7);
  await save(join(dir, ".new-kit"), kit(), 2);
  await replaceModel(dir, "kit");
  expect(await readdir(dir)).toEqual(["kit"]);
  expect(JSON.parse(await readFile(join(dir, "kit/model.json"), "utf8")).props).toEqual([CAP]);
  expect(new Uint8Array(await readFile(join(dir, "kit/parts/cap.png")))).toEqual(png(7));
});
