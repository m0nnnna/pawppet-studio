import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { bbox, emptyCanvas, maskFromAlpha, type Rgba } from "../../src/images.ts";
import { FRAME, handFrame, fromFrame, joinWrist, toFrame } from "../../src/maker/pipeline/hands.ts";
import { deform } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import type { View } from "../../src/studio/commands.ts";
import { draw } from "./fixture.ts";
import { accepted, model, world, type World } from "./pretend.ts";

const hand = draw(["box", 100, 440, 40, 80, [52, 50, 60]]), wrist: [number, number] = [120, 445];

test("a hand is shown large with its fingers up, and goes back to exactly where it hung", async () => {
  const frame = handFrame(hand, wrist), big = await toFrame(hand, frame), up = bbox(maskFromAlpha(big, 128))!;
  expect([big.width, big.height]).toEqual([FRAME, FRAME]);
  expect(up.h).toBeGreaterThan(FRAME * 0.4);
  expect(up.y).toBeGreaterThan(FRAME * 0.25); // room for longer fingers
  const { image, box } = await fromFrame(big, frame);
  const solid = bbox(maskFromAlpha(image, 128))!, at = { x: box.x + solid.x, y: box.y + solid.y, w: solid.w, h: solid.h }; // without the soft rim
  for (const [key, was] of Object.entries({ x: 100, y: 440, w: 40, h: 80 })) expect(Math.abs(at[key as "x"] - was), key).toBeLessThanOrEqual(1);
  expect([image.width, image.height]).toEqual([box.w, box.h]);
});

test("the forearm side of the wrist stays as it was drawn", async () => {
  const frame = handFrame(hand, wrist), before = await toFrame(hand, frame), green = { ...before, data: new Uint8Array(before.data) };
  for (let i = 0; i < green.data.length; i += 4) if (green.data[i + 3]) green.data.set([0, 200, 0], i);
  const joined = joinWrist(before, green), at = (y: number) => [...joined.data.subarray((y * FRAME + FRAME / 2) * 4, (y * FRAME + FRAME / 2) * 4 + 3)];
  expect(at(Math.round(FRAME * 0.6))).toEqual([0, 200, 0]);
  expect(at(Math.round(FRAME * 0.82))).toEqual([...before.data.subarray((Math.round(FRAME * 0.82) * FRAME + FRAME / 2) * 4, (Math.round(FRAME * 0.82) * FRAME + FRAME / 2) * 4 + 3)]);
});

let armed: string, plain: string;
beforeAll(async () => {
  const w = await world(), v = await accepted(w);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  plain = await mkdtemp(join(tmpdir(), "vts-plain-"));
  await cp(w.root, plain, { recursive: true });
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.arms, step: "arms" });
  await w.go.idle();
  armed = w.root;
}, 60_000);
async function open(from: string): Promise<{ w: World; v: View }> {
  const root = await mkdtemp(join(tmpdir(), "vts-hands-"));
  await cp(from, root, { recursive: true });
  const w = await world(root), [v] = (await w.go.list()).characters;
  return { w, v };
}
const redo = async (w: World, v: View, step: "hands" | "arms" | "angles") => {
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo[step], step });
  await w.go.idle();
  return w.go.get(v.id);
};

test("four shapes are drawn from the relaxed hand, for both sides, and can be undone", async () => {
  const { w, v } = await open(armed);
  expect(v.hands).toBe(false);
  expect(v.prices.redo.hands).toBeCloseTo(4 * (0.0336 + 0.015));
  let now = await redo(w, v, "hands");
  expect(w.provider.labels()[0]).toBe("hand-open");
  expect(w.provider.labels().sort()).toEqual(["hand-fist", "hand-open", "hand-peace", "hand-point"]);
  expect(w.provider.calls[0]).toMatchObject({ kind: "edit", transparent: true, aspectRatio: "1:1", expectImages: 1 });
  expect(w.provider.calls[0].images).toHaveLength(1);
  expect(w.provider.calls[1].images.map((i) => i.role)).toEqual(["base", "reference"]); // the open hand, so all of them match
  expect(now).toMatchObject({ arms: true, hands: true, job: null });
  expect(now.versions.at(-1)!.what).toBe("Hand shapes added");
  const m = await model(w), part = (id: string) => m.parts.find((p) => p.id === id)!;
  for (const shape of ["relaxed", "open", "fist", "point", "peace"]) {
    const l = part(`hand_${shape}_img_left`), r = part(`hand_${shape}_img_right`);
    expect(l).toMatchObject({ role: "hand", side: "img_left", state: shape });
    expect(Math.abs(l.box.x + l.box.w - (400 - r.box.x))).toBeLessThanOrEqual(2);
    expect(Math.abs(l.box.y - r.box.y)).toBeLessThanOrEqual(1);
  }
  expect(part("hand_open_img_left").box.y + part("hand_open_img_left").box.h).toBeGreaterThan(520); // longer than the picture is high
  const shown = deform(m, neutral(), undefined, { img_left: "fist" }).filter((d) => d.opacity && d.id.startsWith("hand_")).map((d) => d.id);
  expect(shown.sort()).toEqual(["hand_fist_img_left", "hand_relaxed_img_right"]);
  now = await w.go.undo(v.id);
  expect(now).toMatchObject({ arms: true, hands: false });
  expect((await model(w)).parts.some((p) => p.id.startsWith("hand_open"))).toBe(false);
});

test("without arms there are no hands to draw", async () => {
  const { w, v } = await open(plain);
  await expect(w.go.redo(v.id, "person", { agreedUsd: 9, step: "hands" })).rejects.toThrow(/arms first/i);
  expect(w.provider.calls).toHaveLength(0);
});

test("an empty or filled-in picture is refused, and only that one is asked for again", async () => {
  const { w, v } = await open(armed), before = await readFile(join(w.root, "models/fox/model.json"), "utf8");
  w.provider.over["hand-fist"] = [emptyCanvas(FRAME, FRAME)];
  w.provider.over["hand-peace"] = [{ width: FRAME, height: FRAME, data: new Uint8Array(FRAME * FRAME * 4).fill(255) } as Rgba];
  let now = await redo(w, v, "hands");
  expect(now.job).toMatchObject({ state: "failed", why: expect.stringMatching(/fist|peace/) });
  expect(await readFile(join(w.root, "models/fox/model.json"), "utf8")).toBe(before);
  w.provider.over = {};
  w.provider.calls = [];
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  now = await w.go.get(v.id);
  expect(w.provider.labels().sort()).toEqual(["hand-fist", "hand-peace"]);
  expect(now).toMatchObject({ hands: true, job: null });
});

test("new arms need new hand shapes, but head turns leave them alone", async () => {
  const { w, v } = await open(armed);
  let now = await redo(w, v, "hands");
  expect(now.prices.redo.arms).toBeCloseTo(v.prices.redo.arms + v.prices.redo.hands);
  w.provider.calls = [];
  now = await redo(w, now, "angles");
  expect(w.provider.labels().filter((l) => l.startsWith("hand"))).toEqual([]);
  expect((await model(w)).parts.some((p) => p.id === "hand_fist_img_left")).toBe(true);
  now = await redo(w, now, "arms");
  expect(w.provider.labels().filter((l) => l.startsWith("hand"))).toHaveLength(4);
  expect(now.hands).toBe(true);
});

test("an unusable open hand stops before the others are paid for", async () => {
  const { w, v } = await open(armed);
  w.provider.over["hand-open"] = [emptyCanvas(FRAME, FRAME)];
  let now = await redo(w, v, "hands");
  expect(w.provider.labels()).toEqual(["hand-open"]);
  expect(now.job).toMatchObject({ state: "failed", why: expect.stringMatching(/open/) });
  w.provider.over = {};
  w.provider.calls = [];
  expect(now.prices.make).toBeCloseTo(v.prices.redo.hands);
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  now = await w.go.get(v.id);
  expect(w.provider.labels().sort()).toEqual(["hand-fist", "hand-open", "hand-peace", "hand-point"]);
  expect(now).toMatchObject({ hands: true, job: null });
});

test("making a step again works when the finished model was removed", async () => {
  const { w, v } = await open(armed);
  await rm(join(w.root, "models/fox"), { recursive: true });
  const now = await redo(w, v, "hands");
  expect(now).toMatchObject({ hands: true, job: null });
});
