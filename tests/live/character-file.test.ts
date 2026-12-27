import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { expect, test } from "vitest";
import { openCharacter, packCharacter } from "../../src/live/character-file.ts";
import type { Model } from "../../src/model/format.ts";
import { kit } from "../model/kit.ts";
import { characterFile, contents, png, text } from "./files.ts";

async function folder(model: Model, files = contents(model.name, 0, model)): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vts-pack-"));
  await mkdir(join(dir, "parts"));
  await mkdir(join(dir, "source"));
  for (const [name, data] of Object.entries(files)) await writeFile(join(dir, name), data);
  await writeFile(join(dir, "source/ledger.json"), "what it cost");
  await writeFile(join(dir, "parts/old.png"), png(9));
  return dir;
}

test("a packed character opens again, with all its pictures", async () => {
  const model = kit(), torso = model.parts.find((p) => p.id === "torso")!;
  torso.turned = { left: { offsets: torso.mesh.vertices.map(() => 0), file: "parts/torso-left.png" } };
  const dir = await folder(model, { ...contents("kit", 7, model), "parts/torso-left.png": png(8) });
  const opened = openCharacter(await packCharacter(dir));
  expect(opened.model).toEqual(model);
  expect(opened.files.size).toBe(model.parts.length + 1);
  expect(opened.files.get("parts/torso.png")).toEqual(png(7));
  expect(opened.files.get("parts/torso-left.png")).toEqual(png(8));
});

test("only what the character needs is packed, with fresh settings", async () => {
  const model = { ...kit(), tracking: { mirror: false, smoothing: 0.9, gain: { ParamMouthOpenY: 2 } }, note: "made for somebody" } as unknown as Model;
  const inside = unzipSync(await packCharacter(await folder(model)));
  expect(Object.keys(inside).sort()).toEqual(["model.json", ...kit().parts.map((p) => p.file)].sort());
  const packed = JSON.parse(new TextDecoder().decode(inside["model.json"]));
  expect(packed.tracking).toEqual({ mirror: true, smoothing: 0.5, gain: {} });
  expect(packed).not.toHaveProperty("note");
});

test("a character without all its pictures is not packed", async () => {
  const files = contents();
  delete files["parts/torso.png"];
  await expect(packCharacter(await folder(kit(), files))).rejects.toThrow(/torso/);
});

test("a file that was unpacked and zipped again with an ordinary program opens", () => {
  expect(openCharacter(zipSync({ ...contents(), "parts/": new Uint8Array() }, { level: 6 })).model.name).toBe("kit");
});

const changed = (change: (files: Record<string, Uint8Array>) => void) => { const files = contents(); change(files); return zipSync(files); };
const named = (name: string) => zipSync(contents(name));
/** Still a proper model, but not the one that was packed. */
const changedAfter = () => {
  const bytes = characterFile(), at = Buffer.from(bytes).indexOf('"cy":145');
  bytes[at + 5] = 57;
  return bytes;
};
const damaged = characterFile();
damaged[damaged.length >> 1] ^= 255;
test.each<[string, Uint8Array, RegExp]>([
  ["not a zip at all", new Uint8Array(500).fill(65), /not a character file/],
  ["an empty file", new Uint8Array(), /not a character file/],
  ["a path that climbs out", changed((f) => { f["../../x.png"] = png(); }), /does not belong/],
  ["a picture outside parts", changed((f) => { f["x.png"] = png(); }), /does not belong/],
  ["a program", changed((f) => { f["parts/run.exe"] = png(); }), /does not belong/],
  ["a missing picture", changed((f) => { delete f["parts/torso.png"]; }), /missing/],
  ["a picture that is something else", changed((f) => { f["parts/torso.png"] = text("<svg>"); }), /damaged/],
  ["a gigantic picture", changed((f) => { f["parts/torso.png"] = png(0, 20000); }), /too large/],
  ["many large blank pictures", changed((f) => { for (const n of Object.keys(f)) if (n.endsWith(".png")) f[n] = png(0, 8000); }), /too large/],
  ["no model", changed((f) => { delete f["model.json"]; }), /not a character file/],
  ["a model that is not one", changed((f) => { f["model.json"] = text({ hello: 1 }); }), /not a model/],
  ["broken text", changed((f) => { f["model.json"] = new Uint8Array([123]); }), /damaged/],
  ["a gigantic canvas", zipSync(contents("kit", 0, { ...kit(), canvas: { width: 1e6, height: 10 } })), /too large/],
  ["a name with a folder in it", named("a/b"), /name/],
  ["a name that climbs", named(".."), /name/],
  ["a name Windows cannot use", named("con"), /name/],
  ["a very long name", named("a".repeat(65)), /name/],
  ["a file that was cut off", characterFile().slice(0, 3000), /damaged/],
  ["one flipped byte", damaged, /damaged/],
  ["one changed digit in the model", changedAfter(), /damaged/],
  ["a file without its list of contents", characterFile().slice(0, -22), /damaged/],
  ["too many files", changed((f) => { for (let i = 0; i < 500; i++) f[`parts/x${i}.png`] = png(); }), /too large/],
])("%s is refused", (_, bytes, why) => expect(() => openCharacter(bytes)).toThrow(why));

test("a zip bomb is refused before it fills the memory, also when it lies about its size", () => {
  const files = contents();
  for (let i = 0; i < 4; i++) files[`parts/big${i}.png`] = new Uint8Array(100 * 1024 * 1024);
  const bomb = zipSync(files), before = process.memoryUsage().arrayBuffers;
  expect(bomb.length).toBeLessThan(2 * 1024 * 1024);
  expect(() => openCharacter(bomb)).toThrow(/too large/);
  for (let i = 0; i + 30 < bomb.length; i++) if (bomb[i] === 0x50 && bomb[i + 1] === 0x4b && bomb[i + 2] === 3 && bomb[i + 3] === 4) bomb.set([1, 0, 0, 0], i + 22);
  expect(() => openCharacter(bomb)).toThrow(/damaged|too large/);
  expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(700 * 1024 * 1024);
}, 30000);
