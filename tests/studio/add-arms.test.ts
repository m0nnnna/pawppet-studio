import { cp, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { emptyCanvas, type Rgba } from "../../src/images.ts";
import type { View } from "../../src/studio/commands.ts";
import { readArms, type ArmLayers } from "../../src/studio/arms.ts";
import { importRun } from "../../src/studio/import.ts";
import { loadTextures, renderPose } from "../../src/studio/render.ts";
import { neutral } from "../../src/model/params.ts";
import { ARMS, CHARACTER, differing, draw, drawRun, H, W } from "./fixture.ts";
import { accepted, model, world, type World } from "./pretend.ts";

const blank = emptyCanvas(W, H), layers = (changes: Partial<ArmLayers> = {}): ArmLayers => ({
  arms_body: CHARACTER["parts/arms_body"], forearms: CHARACTER["parts/forearms"], upper_arms: CHARACTER["parts/upper_arms"], hands: CHARACTER["parts/hands"], ...changes,
});
const one = (x: number, y: number, w: number, h: number): Rgba => draw(["box", x, y, w, h, [9, 9, 9]]);

test("the pieces are told apart by side, and joints sit where they overlap", () => {
  const { img_left: l, img_right: r } = readArms(layers());
  expect(l.joints.elbow).toEqual([120, 350]);
  expect(l.joints.wrist).toEqual([120, 445]);
  expect(r.joints.elbow).toEqual([280, 350]);
  expect(l.joints.shoulder[0]).toBeCloseTo(120, 0);
  expect(l.joints.shoulder[1]).toBeGreaterThan(250);
  expect(l.joints.shoulder[1]).toBeLessThan(290);
  expect(l.hand.data[(460 * W + 120) * 4 + 3]).toBe(255);
  expect(l.hand.data[(460 * W + 280) * 4 + 3]).toBe(0);
});

test("specks beside an arm do not count as a piece of it", () => {
  const speck = draw(["box", 102, 440, 36, 60, [5, 5, 5]], ["box", 262, 440, 36, 60, [5, 5, 5]], ["box", 20, 100, 5, 5, [5, 5, 5]]);
  expect(readArms(layers({ hands: speck })).img_left.hand.data[(102 * W + 22) * 4 + 3]).toBe(0);
});

test("pieces that only touch still get a joint, but a gap is refused", () => {
  const touching = draw(["box", 102, 451, 36, 49, [5, 5, 5]], ["box", 262, 451, 36, 49, [5, 5, 5]]);
  expect(readArms(layers({ hands: touching })).img_left.joints.wrist[1]).toBeCloseTo(450.5, 0);
  const far = draw(["box", 102, 480, 36, 30, [5, 5, 5]], ["box", 262, 480, 36, 30, [5, 5, 5]]);
  expect(() => readArms(layers({ hands: far }))).toThrow(/wrist.*gap|gap.*wrist/i);
});

test("a forearm drawn as a whole arm is cut off in a rounded elbow just inside the sleeve", () => {
  const whole = draw(["box", 104, 255, 32, 195, [90, 40, 120]], ["box", 264, 255, 32, 195, [90, 40, 120]]);
  const { joints, forearm } = readArms(layers({ forearms: whole })).img_left, solid = (x: number, y: number) => forearm.data[(y * W + x) * 4 + 3] === 255;
  expect(joints.elbow[0]).toBeCloseTo(120, 0);
  expect(joints.elbow[1]).toBeGreaterThan(340);
  expect(joints.elbow[1]).toBeLessThan(360);
  expect(solid(120, 300)).toBe(false);
  expect(solid(120, 400)).toBe(true);
  expect(solid(120, joints.elbow[1] - 12)).toBe(true);
  expect(solid(105, joints.elbow[1] - 12)).toBe(false); // round, not square
});

test("missing, one-sided and mixed-up layers are refused in plain words", () => {
  expect(() => readArms(layers({ hands: null }))).toThrow(/left out the hands/);
  expect(() => readArms(layers({ forearms: blank }))).toThrow(/left out the forearms/);
  expect(() => readArms(layers({ hands: one(102, 440, 36, 60) }))).toThrow(/one of the hands/);
  expect(() => readArms(layers({ forearms: CHARACTER["parts/hands"], hands: CHARACTER["parts/forearms"] }))).toThrow(/order/);
});

test("a run with arms becomes a model whose arms move, and that looks the same at rest", async () => {
  const run = await mkdtemp(join(tmpdir(), "run-")), models = await mkdtemp(join(tmpdir(), "models-"));
  await drawRun(run);
  const plain = await importRun(run, models, { name: "plain" });
  await drawRun(run, ARMS);
  const { model: m, dir, warnings } = await importRun(run, models, { name: "armed" });
  expect(warnings).toEqual([]);
  const ids = m.parts.map((p) => p.id), at = ids.indexOf("torso");
  expect(ids.slice(at + 1, at + 9)).toEqual(["forearm_img_left", "forearm_img_right", "upper_arm_img_left", "upper_arm_img_right", "collar_img_left", "collar_img_right", "hand_relaxed_img_left", "hand_relaxed_img_right"]);
  expect(m.parts.find((p) => p.id === "hand_relaxed_img_left")).toMatchObject({ role: "hand", side: "img_left", state: "relaxed" });
  expect(m.rig.arms!.img_left.elbow).toEqual([120, 350]);
  const armed = await loadTextures(dir, m), rest = renderPose(m, armed, neutral());
  expect(differing(rest, renderPose(plain.model, await loadTextures(plain.dir, plain.model), neutral()), 12)).toBeLessThan(0.002);
  const up = renderPose(m, armed, { ...neutral(), ParamArmRA: 90 });
  expect(up.data[(470 * W + 120) * 4 + 3]).toBe(0); // nothing of the arm stays behind
});

test("a hole in an arm is not filled from behind, where it would stay when the arm moves", async () => {
  const run = await mkdtemp(join(tmpdir(), "run-")), models = await mkdtemp(join(tmpdir(), "models-")), forearms = structuredClone(ARMS["parts/forearms"]);
  for (let y = 380; y < 400; y++) forearms.data.fill(0, (y * W + 110) * 4, (y * W + 130) * 4);
  const hips = draw(["box", 140, 250, 120, 270, [50, 50, 60]], ["box", 100, 505, 200, 15, [50, 50, 60]]);
  await drawRun(run, { ...ARMS, "parts/arms_body": hips, "parts/forearms": forearms });
  const { model: m, dir } = await importRun(run, models, { name: "armed" });
  const up = renderPose(m, await loadTextures(dir, m), { ...neutral(), ParamArmRA: 90 });
  expect(up.data[(390 * W + 120) * 4 + 3]).toBe(0);
});

test("the hood stays over a sleeve that is drawn across it, but never over the hair", async () => {
  const run = await mkdtemp(join(tmpdir(), "run-")), models = await mkdtemp(join(tmpdir(), "models-"));
  const body = draw(["box", 125, 250, 150, 270, [200, 30, 30]]), hair = draw(["box", 130, 50, 140, 60, [90, 40, 120]], ["box", 130, 110, 6, 160, [90, 40, 120]], ["box", 264, 110, 6, 160, [90, 40, 120]]);
  await drawRun(run, { ...ARMS, "parts/arms_body": body, "parts/front_hair": hair });
  const { model: m, dir } = await importRun(run, models, { name: "armed" }), textures = await loadTextures(dir, m);
  const red = (img: Rgba, x: number, y: number) => img.data[(y * W + x) * 4];
  expect(red(renderPose(m, textures, neutral()), 138, 275)).toBe(200);
  const collar = m.parts.find((p) => p.id === "collar_img_left")!, picture = textures.get(collar.id)!;
  expect(collar).toMatchObject({ role: "body", side: "img_left" });
  expect(picture.data[((262 - collar.box.y) * picture.width + 132 - collar.box.x) * 4 + 3] ?? 0).toBe(0);
});

let finished: string;
beforeAll(async () => {
  const w = await world(), v = await accepted(w);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  finished = w.root;
});
async function made(): Promise<{ w: World; v: View }> {
  const root = await mkdtemp(join(tmpdir(), "vts-arms-"));
  await cp(finished, root, { recursive: true });
  const w = await world(root), [v] = (await w.go.list()).characters;
  return { w, v };
}
const add = async (w: World, v: View) => {
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.arms, step: "arms" });
  await w.go.idle();
  return w.go.get(v.id);
};

test("adding arms is one request with its own price, and can be undone", async () => {
  const { w, v } = await made();
  expect(v.arms).toBe(false);
  expect(v.prices.make).toBe(0);
  expect(v.prices.redo.arms).toBeCloseTo(5 * 0.0336 + 0.105);
  expect(v.progress.map((p) => p.step)).not.toContain("arms");
  const split = v.prices.redo.split;
  let now = await add(w, v);
  expect(w.provider.labels()).toEqual(["split-arms"]);
  expect(w.provider.calls[0]).toMatchObject({ kind: "decompose", expectImages: 5 });
  expect(w.provider.calls[0].prompt).toMatch(/hood/);
  expect(now).toMatchObject({ arms: true, job: null, version: 2 });
  expect(now.versions.at(-1)!.what).toBe("Arms added");
  expect(now.progress.find((p) => p.step === "arms")).toMatchObject({ done: 1, total: 1, state: "done" });
  expect(now.prices.redo.split).toBeCloseTo(split + now.prices.redo.arms);
  expect((await model(w)).rig.arms).toBeDefined();
  now = await w.go.undo(v.id);
  expect(now.arms).toBe(false);
  expect((await model(w)).rig.arms).toBeUndefined();
});

test("arms need room in the limit, and a price that was agreed to", async () => {
  const { w, v } = await made();
  await expect(w.go.redo(v.id, "person", { agreedUsd: 0.1, step: "arms" })).rejects.toThrow(/price is now/);
  await w.go.setLimit(v.id, v.spentUsd + 0.1);
  const now = await add(w, v);
  expect(w.provider.calls).toHaveLength(0);
  expect(now).toMatchObject({ version: 1, job: { state: "stopped", what: "redo", step: "arms" } });
  expect(now.prices.make).toBeCloseTo(v.prices.redo.arms); // what going on costs
});

test("an unusable answer keeps the old version, says why, and is asked for again", async () => {
  const { w, v } = await made(), before = await readFile(join(w.root, "models/fox/model.json"), "utf8");
  w.provider.over["split-arms"] = [blank, ...["arms_body", "forearms", "upper_arms"].map((n) => CHARACTER[`parts/${n}`]), blank];
  let now = await add(w, v);
  expect(now).toMatchObject({ version: 1, job: { state: "failed", why: expect.stringMatching(/left out the hands/) } });
  expect(await readFile(join(w.root, "models/fox/model.json"), "utf8")).toBe(before);
  w.provider.over = {};
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  now = await w.go.get(v.id);
  expect(w.provider.labels()).toEqual(["split-arms", "split-arms"]);
  expect(now).toMatchObject({ arms: true, version: 2, job: null });
});

test("a character keeps its arms when other steps are made again", async () => {
  const { w, v } = await made();
  let now = await add(w, v);
  await w.go.redo(v.id, "person", { agreedUsd: now.prices.redo.angles, step: "angles" });
  await w.go.idle();
  expect(w.provider.labels().filter((l) => l === "split-arms")).toHaveLength(1);
  now = await w.go.get(v.id);
  await w.go.redo(v.id, "person", { agreedUsd: now.prices.redo.split, step: "split" });
  await w.go.idle();
  expect(w.provider.labels().filter((l) => l === "split-arms")).toHaveLength(2);
  expect((await model(w)).rig.arms).toBeDefined();
  expect((await w.go.get(v.id)).arms).toBe(true);
});
