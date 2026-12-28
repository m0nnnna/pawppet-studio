import { beforeEach, expect, test } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composite, loadRgba } from "../../src/images.ts";
import { checkModel } from "../../src/model/format.ts";
import { importInBackground } from "../../src/studio/background.ts";
import { importRun, recoverModels } from "../../src/studio/import.ts";
import { CHARACTER, draw, drawRun, W } from "./fixture.ts";

let run: string, models: string;
beforeEach(async () => {
  run = await mkdtemp(join(tmpdir(), "run-"));
  models = await mkdtemp(join(tmpdir(), "models-"));
});

/** A new character has arms that are not cut yet, and is told so. */
const STIFF = expect.stringMatching(/arms are still stiff.*pieces\.md/);

test("a run becomes a model with every part in order", async () => {
  await drawRun(run);
  const { dir, model, warnings } = await importRun(run, models, { name: "kit" });
  expect(warnings).toEqual([STIFF]);
  const ids = model.parts.map((p) => p.id);
  expect(ids).toEqual([
    "behind_body", "hair_rear", "back_hair", "neck", "torso", "front_hair_behind", "face_base", "ear_img_left", "ear_img_right",
    "eye_white_img_left", "eye_white_img_right", "iris_img_left", "iris_img_right", "lash_img_left", "lash_img_right", "mouth_nose",
    "mouth_open", "mouth_a", "mouth_i", "mouth_u", "mouth_e", "mouth_o", "mouth_smile",
    "eye_closed_img_left", "eye_closed_img_right", "eye_smile_img_left", "eye_smile_img_right",
    "brow_img_left", "brow_img_right", "front_hair",
  ]);
  const iris = model.parts.find((p) => p.id === "iris_img_left")!;
  expect(iris).toMatchObject({ clipTo: "eye_white_img_left", side: "img_left", box: { x: 162, y: 137, w: 20, h: 22 } });
  const picture = await loadRgba(join(dir, iris.file));
  expect([picture.width, picture.height]).toEqual([20, 22]);
  // Expressions carry some skin with them, which must not stick out past the jaw.
  expect(model.parts.find((p) => p.id === "mouth_a")!.clipTo).toBe("face_base");
  expect(model.rig.head).toEqual({ cx: 200, cy: 145, rx: 60, ry: 75 });
  expect(model.rig.bodyPivot).toEqual([200, 520]);
  expect(model.rig.behindPivot![0]).toBeLessThan(285);
  expect(checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8")))).toEqual(model);
  await stat(join(dir, "source/sheet.png"));
});

test("animal ears go in front of the hair when asked", async () => {
  await drawRun(run);
  const { model } = await importRun(run, models, { name: "kit", ears: "front" });
  expect(model.parts.slice(-3).map((p) => p.id)).toEqual(["front_hair", "ear_img_left", "ear_img_right"]);
});

test("a repaired part is used instead of the original", async () => {
  await drawRun(run, { "filled/face_base": draw(["box", 140, 60, 120, 160, [1, 2, 3]]) });
  const { model } = await importRun(run, models, { name: "kit" });
  expect(model.parts.find((p) => p.id === "face_base")!.box).toEqual({ x: 140, y: 60, w: 120, h: 160 });
});

test("missing parts are named, and the rest still imports", async () => {
  await drawRun(run, { "parts/behind_body": null, "parts/torso": null, "states/mouth-a": null, "parts/back_hair": draw() });
  const { model, warnings } = await importRun(run, models, { name: "kit" });
  expect(warnings.join("\n")).toMatch(/back_hair/);
  expect(warnings.join("\n")).toMatch(/mouth-a/);
  expect(warnings.join("\n")).not.toMatch(/behind_body|torso/); // not every character has a tail
  expect(model.parts.map((p) => p.id)).toContain("body");
  expect(model.rig.behindPivot).toBeUndefined();
});

test("a joined pair is split down the middle with a warning", async () => {
  await drawRun(run, { "parts/brows": draw(["box", 150, 122, 100, 4, [0, 0, 0]]) });
  const { model, warnings } = await importRun(run, models, { name: "kit" });
  expect(warnings).toEqual([expect.stringMatching(/brows/), STIFF]);
  expect(model.parts.filter((p) => p.role === "brow").map((p) => p.box)).toEqual([{ x: 150, y: 122, w: 50, h: 4 }, { x: 200, y: 122, w: 50, h: 4 }]);
});

test("a hole that the parts leave in the drawing is filled from the character sheet", async () => {
  // The hoodie has a hole at the collar where the sheet shows skin.
  const holed = structuredClone(CHARACTER["parts/torso"]);
  for (let y = 300; y < 312; y++) for (let x = 195; x < 205; x++) holed.data.set([0, 0, 0, 0], (y * W + x) * 4);
  await drawRun(run, { "parts/torso": holed });
  const { dir, model, warnings } = await importRun(run, models, { name: "kit" });
  const i = model.parts.findIndex((p) => p.id === "backing");
  expect(model.parts[i + 1].id).toBe("neck");
  expect(model.parts[i].role).toBe("body");
  const { box, file } = model.parts[i];
  expect(box.x <= 195 && box.y <= 300 && box.x + box.w >= 205 && box.y + box.h >= 312 && box.w < 30).toBe(true);
  const at = ((305 - box.y) * box.w + 200 - box.x) * 4;
  expect([...(await loadRgba(join(dir, file))).data.slice(at, at + 4)]).toEqual([50, 50, 60, 255]);
  expect(warnings).toEqual([STIFF]);
});

test("holes around the head are left alone, since the head moves away from them", async () => {
  const sheet = await (async () => { await drawRun(run); return loadRgba(join(run, "sheet.png")); })();
  for (let y = 60; y < 90; y++) for (let x = 108; x < 118; x++) sheet.data.set([90, 40, 120, 255], (y * W + x) * 4);
  await drawRun(run, { sheet });
  const { model } = await importRun(run, models, { name: "kit" });
  expect(model.parts.map((p) => p.id)).not.toContain("backing");
});

test("an expression keeps only what it changes, with soft edges, and leaves the jaw line behind", async () => {
  // Like the real ones, this mouth came with a piece of jaw line that the face already has.
  const face = draw(["oval", 140, 70, 120, 150, [250, 215, 195]], ["box", 184, 205, 32, 2, [40, 10, 20]]);
  const mouth = draw(["box", 182, 184, 36, 24, [250, 215, 195]], ["box", 184, 205, 32, 2, [40, 10, 20]], ["box", 192, 188, 16, 9, [150, 40, 50]]);
  await drawRun(run, { "parts/face_base": face, "states/mouth-a": mouth });
  const { dir, model } = await importRun(run, models, { name: "kit" });
  const { box, file } = model.parts.find((p) => p.id === "mouth_a")!;
  const img = await loadRgba(join(dir, file));
  const alpha = (x: number, y: number) => (x < box.x || y < box.y || x >= box.x + box.w || y >= box.y + box.h ? 0 : img.data[((y - box.y) * box.w + x - box.x) * 4 + 3]);
  expect(alpha(200, 192)).toBe(255); // the new mouth
  expect(alpha(193, 193)).toBe(255); // and all of the old one
  expect(alpha(186, 206)).toBe(0);
  const edge = [...Array(12)].map((_, i) => alpha(200, 196 + i));
  expect(edge.some((a) => a > 20 && a < 235)).toBe(true);
});

test("a jaw line redrawn a little off is not part of the mouth", async () => {
  const mouth = draw(["box", 182, 184, 36, 36, [250, 215, 195]], ["box", 190, 216, 20, 2, [40, 10, 20]], ["box", 192, 188, 16, 9, [150, 40, 50]]);
  await drawRun(run, { "states/mouth-a": mouth });
  const { model } = await importRun(run, models, { name: "kit" });
  const { box } = model.parts.find((p) => p.id === "mouth_a")!;
  expect(box.y + box.h).toBeLessThan(210);
});

test("hair goes on behind the front locks, so a swing does not open a gap", async () => {
  // Back hair that stops where the front hair hides it.
  const back = structuredClone(CHARACTER["parts/back_hair"]);
  for (let y = 110; y < 190; y++) for (let x = 130; x < 148; x++) back.data[(y * W + x) * 4 + 3] = 0;
  await drawRun(run, { "parts/back_hair": back });
  const { dir, model } = await importRun(run, models, { name: "kit" }), { box, file } = model.parts.find((p) => p.id === "back_hair")!;
  const img = await loadRgba(join(dir, file)), at = ((150 - box.y) * box.w + 139 - box.x) * 4;
  expect([...img.data.slice(at, at + 4)]).toEqual([90, 40, 120, 255]);
});

test("an existing model is not overwritten", async () => {
  await drawRun(run);
  const { dir } = await importRun(run, models, { name: "kit" });
  const before = await readFile(join(dir, "model.json"), "utf8");
  await expect(importRun(run, models, { name: "kit", ears: "front" })).rejects.toThrow(/already exists/);
  expect(await readFile(join(dir, "model.json"), "utf8")).toBe(before);
});

test("a run without a face, and an unsafe name, are refused and leave nothing behind", async () => {
  await drawRun(run, { "parts/face_base": null });
  await expect(importRun(run, models, { name: "kit" })).rejects.toThrow(/face_base/);
  await expect(stat(join(models, "kit"))).rejects.toThrow();
  await expect(importRun(run, models, { name: "../kit" })).rejects.toThrow(/name/);
});

test("an import that breaks off leaves nothing behind, and the name stays free", async () => {
  await drawRun(run);
  await rm(join(run, "ledger.json"));
  await mkdir(join(run, "ledger.json")); // copying this is the last thing an import does, and it fails
  await expect(importRun(run, models, { name: "kit" })).rejects.toThrow();
  expect(await readdir(models)).toEqual([]);
  await rm(join(run, "ledger.json"), { recursive: true });
  await writeFile(join(run, "ledger.json"), "[]");
  expect((await importRun(run, models, { name: "kit" })).model.name).toBe("kit");
});

test("a character made again replaces its model and keeps its settings", async () => {
  await drawRun(run);
  const { dir } = await importRun(run, models, { name: "kit" }), tracking = { mirror: false, smoothing: 0.2, gain: {} }, alive = { charms: [] };
  const saved = async () => checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8")));
  await writeFile(join(dir, "model.json"), JSON.stringify({ ...(await saved()), rig: { ...(await saved()).rig, alive }, tracking }));
  await rm(join(run, "states/mouth-a.png"));
  await importRun(run, models, { name: "kit", replace: true });
  expect((await saved()).tracking).toEqual(tracking);
  expect((await saved()).rig.alive).toEqual(alive);
  expect(await readdir(join(dir, "parts"))).not.toContain("mouth_a.png");
  expect(await readdir(models)).toEqual(["kit"]);
});

test("when replacing breaks off, the old model stays as it was", async () => {
  await drawRun(run);
  const { dir } = await importRun(run, models, { name: "kit" }), before = await readFile(join(dir, "model.json"), "utf8");
  await rm(join(run, "parts/face_base.png"));
  await expect(importRun(run, models, { name: "kit", replace: true })).rejects.toThrow(/face_base/);
  expect(await readFile(join(dir, "model.json"), "utf8")).toBe(before);
  expect(await readdir(models)).toEqual(["kit"]);
});

test("after a crash while swapping models, the old one comes back and leftovers go", async () => {
  for (const d of [".old-kit", ".new-kit", ".old-done", "done"]) {
    await mkdir(join(models, d));
    await writeFile(join(models, d, "model.json"), d);
  }
  await recoverModels(models);
  expect((await readdir(models)).sort()).toEqual(["done", "kit"]);
  expect(await readFile(join(models, "kit/model.json"), "utf8")).toBe(".old-kit");
  expect(await readFile(join(models, "done/model.json"), "utf8")).toBe("done");
  await recoverModels(join(models, "nowhere"));
});

test("importing in the background gives the same model, passes on reasons, and leaves this thread free", async () => {
  await drawRun(run);
  let longest = 0, last = performance.now();
  const timer = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 5);
  const { model, warnings } = await importInBackground(run, models, { name: "kit" });
  clearInterval(timer);
  expect(longest).toBeLessThan(250);
  expect(warnings).toEqual([STIFF]);
  expect(checkModel(JSON.parse(await readFile(join(models, "kit/model.json"), "utf8")))).toEqual(model);
  await expect(importInBackground(run, models, { name: "kit" })).rejects.toThrow(/already exists/);
});

test("the blush of the drawn head reaches the face, and a pendant the clothes hide is uncovered", async () => {
  const PINK: [number, number, number] = [235, 170, 160], CHARM: [number, number, number] = [200, 200, 60], CLOTH: [number, number, number] = [50, 50, 60];
  const neck = draw(["box", 150, 250, 100, 90, CLOTH], ["box", 190, 280, 20, 20, CHARM]), body = CHARACTER["parts/torso"];
  await drawRun(run, { "parts/head": draw(["oval", 140, 70, 120, 150, PINK]), "parts/neck": neck, sheet: composite([body, CHARACTER["parts/face_base"], neck]) });
  const { dir, model } = await importRun(run, models, { name: "kit" });
  const pixel = async (id: string, x: number, y: number) => {
    const { box, file } = model.parts.find((p) => p.id === id)!, img = await loadRgba(join(dir, file)), i = ((y - box.y) * img.width + x - box.x) * 4;
    return [...img.data.slice(i, i + 4)];
  };
  const cheek = await pixel("face_base", 170, 185);
  PINK.forEach((v, c) => expect(Math.abs(cheek[c] - v)).toBeLessThan(8));
  expect((await pixel("torso", 200, 290))[3]).toBe(0);
  expect((await pixel("torso", 120, 290))[3]).toBe(255);
});

test("every new character gets the round turn and the speech settings, and animal ears come in layers", async () => {
  await drawRun(run);
  const { model, dir } = await importRun(run, models, { name: "kit", ears: "front" });
  expect(model.rig).toMatchObject({ round: true, faceMotion: true });
  for (const p of model.parts.filter((q) => q.role === "ear")) for (const look of ["left", "right", "up", "down"] as const) expect(p.turned?.[look]?.offsets.length).toBe(p.mesh.vertices.length);
  expect(checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8")))).toEqual(model);
  for (const p of model.parts) expect(existsSync(join(dir, p.file))).toBe(true);
  // The whole drawing stays in the folder.
  expect(existsSync(join(dir, "parts/ear_img_left.png"))).toBe(true);
});
