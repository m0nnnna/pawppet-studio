import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { emptyCanvas, flatten, loadRgba, resizeTo } from "../../src/images.ts";
import { checkFindings } from "../../src/maker/reader.ts";
import { aspectOf } from "../../src/maker/pipeline/steps.ts";
import { anglePrompt, statePrompt } from "../../src/maker/pipeline/parts.ts";
import { pngFile } from "../maker/helpers.ts";
import { CHARACTER, draw, H, W } from "./fixture.ts";
import { FOUND, model, pictureFile, SHEET, world, type World } from "./pretend.ts";

let w: World;
beforeEach(async () => { w = await world(); });
const screen = { what: "the computer monitor", side: "left" as const }, DESK = { ...FOUND, screen };
const monitor = draw(["box", 0, 360, 130, 160, [20, 15, 30]]);

async function atDesk() {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pictureFile());
  await w.go.setFindings(v.id, DESK);
  v = await w.go.usePicture(v.id, 1);
  const layers = ["back_hair", "body", "neck", "head", "front_hair"].map((n) => CHARACTER[`parts/${n}`]);
  w.provider.over["split-coarse"] = [emptyCanvas(W, H), ...layers, monitor];
  return w.go.accept(v.id, "person", 1);
}

test("a finished picture can be the drawing, for free", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pictureFile());
  await expect(w.go.usePicture(v.id, 1)).rejects.toThrow(/describe/i);
  await w.go.setFindings(v.id, FOUND);
  await expect(w.go.usePicture(v.id, 7)).rejects.toThrow(/no such picture/i);
  v = await w.go.usePicture(v.id, 1);
  expect(v).toMatchObject({ stage: "drawing", drawings: [{ n: 1 }], spentUsd: 0 });
  expect(w.provider.calls).toEqual([]);
  expect(await loadRgba(join(w.root, "out", v.id, "drawings/1.png"))).toMatchObject({ width: W, height: H });
});

test("a large picture is made as large as the layers that come back", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pngFile(await resizeTo(SHEET, W * 4, H * 4)));
  await w.go.setFindings(v.id, FOUND);
  await w.go.usePicture(v.id, 1);
  expect((await loadRgba(join(w.root, "out", v.id, "drawings/1.png"))).height).toBe(1152);
});

test("a picture is kept small enough that Google does not charge a drawing of it as a larger one", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pngFile(await resizeTo(SHEET, 1402, 1122)));
  await w.go.setFindings(v.id, FOUND);
  await w.go.usePicture(v.id, 1);
  const { width, height } = await loadRgba(join(w.root, "out", v.id, "drawings/1.png"));
  expect(width * height).toBeLessThanOrEqual(1024 * 1024);
  expect(width).toBeGreaterThan(1130);
});

test("a picture with a background is refused, because it would become part of the character", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pngFile(flatten(SHEET, [255, 255, 255])));
  await w.go.setFindings(v.id, FOUND);
  await expect(w.go.usePicture(v.id, 1)).rejects.toThrow(/see-through/);
});

test("what stands in front becomes a part of its own, and the parts can be paid for first", async () => {
  let v = await atDesk();
  const whole = v.prices.make;
  expect(v.prices.parts).toBeLessThan(whole);
  await expect(w.go.make(v.id, "person", { agreedUsd: v.prices.parts - 0.1, parts: true })).rejects.toThrow(/price/);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.parts, parts: true });
  await w.go.idle();
  expect(w.provider.labels().every((l) => /^(split|fill)-/.test(l))).toBe(true);
  const coarse = w.provider.calls.find((c) => c.label === "split-coarse")!;
  expect(coarse.expectImages).toBe(7);
  expect(coarse.prompt).toContain("the computer monitor");
  v = await w.go.get(v.id);
  expect(v).toMatchObject({ stage: "making", job: null, versions: [] });
  expect(v.prices.parts).toBe(0);

  w.provider.calls = [];
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  expect(w.provider.labels().every((l) => /^(state|angle)-/.test(l))).toBe(true);
  expect(w.provider.calls.find((c) => c.label === "angle-left")!.prompt).toMatch(/screen/);
  v = await w.go.get(v.id);
  expect(v).toMatchObject({ stage: "done", job: null });
  const m = await model(w);
  expect(m.parts.at(-1)).toMatchObject({ id: "prop", role: "prop" });
  expect(m.rig.screen).toBe("left");
  expect(m.rig.bodyPivot[0]).toBeCloseTo(200, 0);
});

test("a character without a screen is asked for and rigged as before", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pictureFile());
  await w.go.setFindings(v.id, FOUND);
  await w.go.usePicture(v.id, 1);
  v = await w.go.accept(v.id, "person", 1);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  expect(w.provider.calls.find((c) => c.label === "split-coarse")).toMatchObject({ expectImages: 6, aspectRatio: "3:4" });
  const { rig, parts } = await model(w);
  expect([rig.screen, rig.cut, parts.some((p) => p.role === "prop")]).toEqual([undefined, undefined, false]);
});

test("a split asks for the shape of the picture", () => {
  expect([[1402, 1122], [864, 1152], [W, H], [1920, 1080], [500, 500]].map(([width, height]) => aspectOf({ width, height }))).toEqual(["5:4", "3:4", "3:4", "16:9", "1:1"]);
});

test("the prompts for a head that looks at a screen say so, and the others stay the same", () => {
  expect(anglePrompt("left", false, "left")).toMatch(/further toward the left edge/);
  expect(anglePrompt("right", false, "left")).toMatch(/toward the viewer/);
  expect(anglePrompt("left", false, "right")).toMatch(/toward the viewer/);
  for (const a of ["left", "right", "up", "down"] as const) {
    expect(anglePrompt(a, false, "left")).toMatch(/eyes.*screen/);
    expect(anglePrompt(a, false)).not.toMatch(/screen/);
  }
  expect(statePrompt("eyes", "closed", "", true)).toMatch(/tilted/);
  expect(statePrompt("eyes", "closed")).not.toMatch(/tilted/);
});

test("the note about the screen is checked and kept", () => {
  expect(checkFindings(DESK).screen).toEqual(screen);
  expect(checkFindings({ ...FOUND, screen: { what: " ", side: "left" } }).screen).toBeUndefined();
  expect(() => checkFindings({ ...FOUND, screen: { what: "desk", side: "up" } })).toThrow(/not complete/);
});

async function finished() {
  let v = await atDesk();
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  v = await w.go.get(v.id);
  expect(v.stage).toBe("done");
  return v;
}

test("arms are not offered to a character whose arms are at a desk", async () => {
  const v = await finished();
  w.provider.calls = [];
  for (const step of ["arms", "hands"] as const) await expect(w.go.redo(v.id, "person", { step, agreedUsd: 5 })).rejects.toThrow(/screen/);
  expect(w.provider.calls).toEqual([]);
});

test("skin behind the neck closes the gap at the collar, and only for someone at a screen", async () => {
  const v = await finished(), { parts } = await model(w), at = (id: string) => parts.findIndex((p) => p.id === id);
  expect(at("chest")).toBeGreaterThanOrEqual(0);
  expect(at("chest")).toBeLessThan(at("neck"));
  expect(parts[at("chest")].role).toBe("body");
  expect(parts[at("chest")].box.y).toBeGreaterThan(parts[at("neck")].box.y);
  expect(v.warnings.join()).not.toMatch(/chest/);
});

test("reading the pictures again keeps what stands in front", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pictureFile());
  await w.go.setFindings(v.id, DESK);
  await w.go.read(v.id, "person", { agreedUsd: v.prices.read });
  await w.go.idle();
  expect((await w.go.get(v.id)).findings!.screen).toEqual(screen);
});

test("a picture with next to nothing on it is refused before anything is paid", async () => {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pngFile(emptyCanvas(W, H)));
  await w.go.setFindings(v.id, FOUND);
  await expect(w.go.usePicture(v.id, 1)).rejects.toThrow(/nothing/i);
});
