import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { emptyCanvas, loadRgba, saveRgba } from "../../src/images.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { missingJoints } from "../../src/model/joints.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { wearing } from "../../src/model/outfits.ts";
import { packCharacter } from "../../src/live/character-file.ts";
import { main } from "../../src/studio/cli.ts";
import { cutPieces, opens, type Recipe } from "../../src/studio/pieces.ts";
import { kit } from "../model/kit.ts";

// A body in the middle, and on both sides an arm with a hand. Everything is drawn in one picture, as a new character has it.
const box = { x: 60, y: 240, w: 280, h: 280 };
const arm = (x: number) => [[x - 16, 250], [x + 16, 250], [x + 16, 400], [x - 16, 400]] as [number, number][];
const RECIPE: Recipe = {
  replaces: "torso",
  joints: { left: { shoulder: [90, 262], elbow: [90, 330], wrist: [90, 400], round: 16, area: arm(90) }, right: { shoulder: [310, 262], elbow: [310, 330], wrist: [310, 400], round: 16, area: arm(310) } },
  pieces: [
    { id: "trunk", rest: true },
    { id: "hand_l", arm: "left", as: "hand", area: [[60, 400], [120, 400], [120, 450], [60, 450]], under: [{ area: [[80, 388], [100, 388], [100, 401], [80, 401]] }] },
    { id: "upper_l", arm: "left", as: "upper" }, { id: "lower_l", arm: "left", as: "lower" },
    { id: "hand_r", arm: "right", as: "hand", area: [[280, 400], [340, 400], [340, 450], [280, 450]], under: [{ area: [[300, 388], [320, 388], [320, 401], [300, 401]] }] },
    { id: "upper_r", arm: "right", as: "upper" }, { id: "lower_r", arm: "right", as: "lower" },
  ],
};
let cwd: string, dir: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "pieces-")); dir = join(cwd, "models/kit"); await mkdir(join(dir, "parts"), { recursive: true });
  const img = emptyCanvas(box.w, box.h), put = (x0: number, y0: number, x1: number, y1: number, c: number[]) => { for (let y = y0 - box.y; y < y1 - box.y; y++) for (let x = x0 - box.x; x < x1 - box.x; x++) img.data.set([...c, 255], (y * box.w + x) * 4); };
  put(140, 250, 260, 520, [40, 30, 60]); for (const x of [90, 310]) { put(x - 16, 250, x + 16, 400, [200, 150, 140]); put(x - 16, 400, x + 16, 440, [250, 220, 210]); }
  const model = kit(), torso = model.parts.find((p) => p.id === "torso")!; Object.assign(torso, { box, mesh: gridMesh(box, 20) });
  model.outfits = [{ id: "dress", label: "Dress", parts: { torso: { file: "parts/dress.png" } } }];
  for (const p of model.parts) await saveRgba(p.id === "torso" ? img : emptyCanvas(4, 4), join(dir, p.file));
  await saveRgba(img, join(dir, "parts/dress.png")); await writeFile(join(dir, "model.json"), JSON.stringify(model));
});
const saved = async (): Promise<Model> => checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8")));
const cut = (r: Recipe, outfit: string | null = null) => cutPieces(dir, cwd, r, outfit);

test("a character says which joints it misses, in its usual clothes and in every outfit", async () => {
  expect(missingJoints(await saved())).toEqual([{ outfit: null, label: "usual clothes", missing: ["left shoulder", "left elbow", "left wrist", "right shoulder", "right elbow", "right wrist"] }, { outfit: "dress", label: "Dress", missing: expect.arrayContaining(["left elbow"]) }]);
  await cut(RECIPE); expect(missingJoints(await saved()).map((m) => m.outfit)).toEqual(["dress"]);
  await cut(RECIPE, "dress"); expect(missingJoints(await saved())).toEqual([]);
});

test("the usual clothes and an outfit each wear their own pieces", async () => {
  await cut(RECIPE); await cut(RECIPE, "dress");
  const model = await saved(), files = (m: Model) => m.parts.filter((p) => p.moves).map((p) => p.file);
  expect(files(wearing(model))).toContain("parts/usual_lower_l.png");
  expect(files(wearing({ ...model, outfit: "dress" }))).toContain("parts/dress_lower_l.png");
  expect(files(wearing({ ...model, outfit: "dress" })).some((f) => f.includes("usual"))).toBe(false);
  expect(wearing(model).parts.some((p) => p.id === "torso")).toBe(false);
  expect(Buffer.from(await packCharacter(dir)).includes("parts/usual_lower_l.png")).toBe(true);
});

test("upper arm and forearm both have the round elbow, so it stays closed when it bends", async () => {
  await cut(RECIPE); const model = await saved();
  for (const id of ["usual_upper_l", "usual_lower_l"]) {
    const p = model.cuts!.torso.find((q) => q.id === id)!, img = await loadRgba(join(dir, p.file));
    for (const [x, y] of [[90, 326], [90, 334], [82, 330], [98, 330]]) expect(img.data[((y - p.box.y) * img.width + x - p.box.x) * 4 + 3]).toBeGreaterThan(200);
  }
});

const without = (id: string): Recipe => ({ ...RECIPE, pieces: RECIPE.pieces.filter((p) => p.id !== id) });
test.each<[string, () => Recipe, RegExp]>([
  ["no forearm", () => without("lower_l"), /left elbow/],
  ["no hand", () => without("hand_r"), /right wrist/],
  ["a bit that no piece has", () => ({ ...RECIPE, pieces: RECIPE.pieces.map((p) => (p.id === "trunk" ? { id: "trunk", area: [[140, 250], [260, 250], [260, 480], [140, 480]] } : p)) }), /missing.*near/i],
  ["a wrist that opens", () => ({ ...RECIPE, pieces: RECIPE.pieces.map(({ under, ...p }) => p) }), /left wrist.*opens/],
  ["a joint beside the arm", () => ({ ...RECIPE, joints: { ...RECIPE.joints, left: { ...RECIPE.joints!.left!, elbow: [125, 330] } } }), /left elbow/],
])("%s is refused, and nothing is saved", async (_, recipe, why) => {
  const before = await readFile(join(dir, "model.json"), "utf8");
  await expect(cut(recipe())).rejects.toThrow(why);
  expect(await readFile(join(dir, "model.json"), "utf8")).toBe(before);
});

test("the command shows what is missing, and cuts from a file", async () => {
  const said: string[] = [], deps = { cwd, say: (s: string) => said.push(s) };
  await main(["pieces", "kit"], deps); expect(said.join("\n")).toMatch(/usual clothes: no left shoulder/);
  await writeFile(join(cwd, "r.json"), JSON.stringify(RECIPE));
  await main(["pieces", "kit", "r.json", "--outfit", "dress"], deps); expect((await saved()).outfits![0].cuts!.torso.length).toBe(7);
  await expect(main(["pieces", "kit", "r.json", "--outfit", "suit"], deps)).rejects.toThrow(/no outfit "suit"/);
});

test("one piece that only bends in the middle does not count as an elbow", async () => {
  await cut(RECIPE); const model = await saved(), all = model.cuts!.torso;
  model.cuts!.torso = all.filter((p) => p.id !== "usual_upper_l");
  expect(missingJoints(model)[0].missing).toEqual(["left elbow"]);
});

test("a crumb that was cut off its piece goes to the piece it touches", async () => {
  // The hand's area cuts a sliver off the side of the forearm.
  const crumb = structuredClone(RECIPE); crumb.joints!.left!.area = [[74, 250], [106, 250], [106, 400], [74, 400], [74, 398], [100, 398], [100, 396], [74, 396]];
  await cut(crumb); const p = (await saved()).cuts!.torso.find((q) => q.id === "usual_lower_l")!, img = await loadRgba(join(dir, p.file));
  expect(img.data[((397 - p.box.y) * img.width + 85 - p.box.x) * 4 + 3]).toBeGreaterThan(200);
});

test("the recipe that comes with the studio says where every joint is", async () => {
  const r = JSON.parse(await readFile(join(import.meta.dirname, "../../scripts/demo-pieces.json"), "utf8")) as Recipe;
  for (const side of ["left", "right"] as const) expect(r.pieces.filter((p) => p.arm === side).map((p) => p.as).sort()).toEqual(["cuff", "hand", "lower", "upper"]);
});

test("someone whose arms were drawn apart can have only the clothes cut, with no arms in the recipe", async () => {
  const only: Recipe = { replaces: "torso", pieces: [{ id: "legs", rest: true }, { id: "shirt", area: [[60, 240], [340, 240], [340, 450], [60, 450]], cloth: { from: 300, to: 450, spring: 1, far: 4 } }] };
  await expect(cut(only)).rejects.toThrow(/left shoulder/);
  const model = await saved(), side = { shoulder: [90, 262], elbow: [90, 330], wrist: [90, 400] } as const;
  await writeFile(join(dir, "model.json"), JSON.stringify({ ...model, rig: { ...model.rig, arms: { img_left: side, img_right: { shoulder: [310, 262], elbow: [310, 330], wrist: [310, 400] } } } }));
  await cut({ ...only, pieces: only.pieces.map((p) => (p.id === "legs" ? { ...p, under: [{ area: [[140, 430], [260, 430], [260, 455], [140, 455]] }] } : p)) });
  expect(wearing(await saved()).parts.filter((p) => p.id.startsWith("usual_")).map((p) => p.id)).toEqual(["usual_legs", "usual_shirt"]);
});

test("paint under a seam can start a little further in, so the outline of the piece in front leaves no stain on it", async () => {
  const model = await saved(), path = model.parts.find((p) => p.id === "torso")!.file, img = await loadRgba(join(dir, path));
  // The outline of the shirt has run into the first two rows of the body below it.
  for (let y = 450; y < 452; y++) for (let x = 140; x < 260; x++) img.data.set([0, 0, 0, 255], ((y - box.y) * box.w + x - box.x) * 4);
  await saveRgba(img, join(dir, path));
  const area: [number, number][] = [[140, 430], [260, 430], [260, 460], [140, 460]], shirt: [number, number][] = [[140, 240], [260, 240], [260, 450], [140, 450]];
  const stain = async (seam?: number) => {
    await cut({ ...RECIPE, pieces: [{ id: "legs", rest: true, under: [{ area, ...(seam && { seam }) }] }, { id: "shirt", area: shirt }, ...RECIPE.pieces.slice(1)], redrawn: [area] });
    const p = (await saved()).cuts!.torso.find((q) => q.id === "usual_legs")!, legs = await loadRgba(join(dir, p.file)); return [...legs.data.subarray(((451 - p.box.y) * legs.width + 200 - p.box.x) * 4).subarray(0, 4)];
  };
  expect(await stain()).toEqual([0, 0, 0, 255]);
  expect(await stain(3)).toEqual([40, 30, 60, 255]);
});

test("a hole counts when it opens in something that was painted, not when an arm closes off a bit of the background", () => {
  const ring = emptyCanvas(60, 60), full = emptyCanvas(60, 60), empty = emptyCanvas(60, 60), put = (img: typeof ring, x: number, y: number) => img.data.set([90, 60, 60, 255], (y * 60 + x) * 4);
  for (let y = 10; y < 40; y++) for (let x = 10; x < 40; x++) { put(full, x, y); if (x < 20 || x >= 28 || y < 20 || y >= 28) put(ring, x, y); }
  expect(opens(full, ring)).toEqual([[24, 24]]);
  expect(opens(empty, ring)).toEqual([]);
  expect(opens(ring, ring)).toEqual([]);
});
