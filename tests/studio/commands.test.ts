import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { emptyCanvas } from "../../src/images.ts";
import { estimateCall } from "../../src/maker/budget.ts";
import { ProviderError } from "../../src/maker/provider/types.ts";
import { createCommands } from "../../src/studio/commands.ts";
import { CHARACTER, H, W } from "./fixture.ts";
import { accepted, drawn, FOUND, model, pictureFile, world, type World } from "./pretend.ts";

let w: World;
beforeEach(async () => { w = await world(); });

test("from a reference sheet to a character that moves", async () => {
  await mkdir(join(w.root, "models/luna"), { recursive: true });
  await writeFile(join(w.root, "models/luna/model.json"), "untouched");
  let v = await w.go.create("fox");
  expect(v).toMatchObject({ stage: "sheet", spentUsd: 0 });
  await expect(w.go.read(v.id, "person", { agreedUsd: 1 })).rejects.toThrow(/picture/);
  v = await w.go.addPicture(v.id, await pictureFile());

  v = await w.go.read(v.id, "person", { agreedUsd: v.prices.read });
  expect(v.job).toMatchObject({ what: "read", state: "running" });
  await w.go.idle();
  v = await w.go.get(v.id);
  expect(v).toMatchObject({ stage: "findings", findings: FOUND, job: null, spentUsd: 0.01 });
  expect(w.reader.pictures).toBe(1);

  v = await w.go.setFindings(v.id, { ...FOUND, looks: "long blue hair" });
  await w.go.draw(v.id, "person", { agreedUsd: v.prices.draw });
  await w.go.idle();
  expect(w.provider.calls[0].prompt).toContain("long blue hair");
  await w.go.draw(v.id, "person", { agreedUsd: v.prices.draw, change: "bow on the other side", from: 1 });
  await w.go.idle();
  expect(w.provider.calls[1]).toMatchObject({ kind: "edit", prompt: expect.stringContaining("bow on the other side") });
  v = await w.go.get(v.id);
  expect(v).toMatchObject({ stage: "drawing", drawings: [{ n: 1 }, { n: 2, change: "bow on the other side" }] });
  expect(v.files.map((f) => f.split("?")[0])).toEqual(["drawings/1.png", "drawings/2.png"]);

  v = await w.go.accept(v.id, "person", 2);
  expect(v.accepted).toBe(2);
  w.told.length = 0;
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  v = await w.go.get(v.id);
  expect(v).toMatchObject({ stage: "done", job: null, version: 1, versions: [{ n: 1, what: "Made" }] });
  expect(v.progress.map((p) => [p.step, p.state])).toEqual([["split", "done"], ["fill", "done"], ["states", "done"], ["angles", "done"], ["rig", "done"]]);
  expect(v.spentUsd).toBeCloseTo(0.01 + w.provider.calls.length * 0.04);
  expect(w.provider.labels().filter((l) => /front_hair|smalls/.test(l))).toEqual([]);

  const parts = (await model(w)).parts.map((p) => p.id);
  expect(parts.slice(-2)).toEqual(["ear_img_left", "ear_img_right"]); // animal ears in front of the hair
  expect(parts).toContain("behind_body");
  expect(await readFile(join(w.root, "models/luna/model.json"), "utf8")).toBe("untouched");
  const seen = w.told.filter((m) => m.type === "character").map((m) => m.view.progress.reduce((n, p) => n + p.done, 0));
  expect(seen.length).toBeGreaterThan(15);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(w.told).toContainEqual({ type: "models" });
  expect(w.told).toContainEqual({ type: "model", name: "fox", pictures: true });
});

test("nothing is made before a drawing is accepted, and the drawing is fixed afterwards", async () => {
  const v = await drawn(w), before = w.provider.calls.length;
  await expect(w.go.make(v.id, "person", { agreedUsd: 9 })).rejects.toThrow(/accept/i);
  await expect(w.go.accept(v.id, "person", 7)).rejects.toThrow(/drawing/);
  expect(w.provider.calls).toHaveLength(before);
  await w.go.accept(v.id, "person", 1);
  await w.go.make(v.id, "person", { agreedUsd: 9 });
  for (const late of [() => w.go.accept(v.id, "person", 1), () => w.go.setFindings(v.id, FOUND), () => w.go.draw(v.id, "person", { agreedUsd: 9 })]) await expect(late()).rejects.toThrow();
  await w.go.idle();
  await expect(w.go.accept(v.id, "person", 1)).rejects.toThrow();
  await expect(w.go.make(v.id, "person", { agreedUsd: 9 })).rejects.toThrow(/finished/);
});

test("a price that went up is asked about again", async () => {
  const v = await accepted(w), before = w.provider.calls.length;
  await expect(w.go.make(v.id, "person", { agreedUsd: v.prices.make - 0.1 })).rejects.toThrow(`The price is now about $${v.prices.make.toFixed(2)}. Please check it again.`);
  await expect(w.go.make(v.id, "person", { agreedUsd: NaN })).rejects.toThrow(/price/);
  expect(w.provider.calls).toHaveLength(before);
  expect(v.prices.make).toBeGreaterThan(1.8);
  expect(v.prices.make).toBeLessThan(1.95);
});

test("work stops before the limit is passed, and goes on without paying twice", async () => {
  const v = await accepted(w);
  await w.go.setLimit(v.id, 0.6);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  let now = await w.go.get(v.id);
  expect(now.job).toMatchObject({ state: "stopped", why: expect.stringMatching(/^This character's \$0\.60 limit does not cover the next picture, about \$\d\.\d\d\. Raise the limit to go on\.$/) });
  expect(now.spentUsd).toBeLessThanOrEqual(0.6);
  expect(now.prices.make).toBeLessThan(v.prices.make);
  await w.go.setLimit(v.id, 20);
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  now = await w.go.get(v.id);
  expect(now.stage).toBe("done");
  expect(new Set(w.provider.labels()).size).toBe(w.provider.calls.length);
  for (const bad of [-1, NaN, 1e9]) await expect(w.go.setLimit(v.id, bad)).rejects.toThrow(/limit/i);
});

test("an agent spends nothing until the person allows it", async () => {
  let v = await w.go.create("fox");
  await w.go.addPicture(v.id, await pictureFile());
  v = await w.go.setFindings(v.id, FOUND);
  await expect(w.go.read(v.id, "agent", { agreedUsd: 9 })).rejects.toThrow(/person can raise/);
  await expect(w.go.draw(v.id, "agent", { agreedUsd: 9 })).rejects.toThrow(/person can raise/);
  expect(w.provider.calls).toHaveLength(0);

  await w.go.changeSettings({ agentLimitUsd: 0.1 });
  await w.go.draw(v.id, "agent", { agreedUsd: v.prices.draw });
  await w.go.idle();
  expect((await w.go.settings()).agentSpentUsd).toBeCloseTo(0.04);
  await expect(w.go.accept(v.id, "agent", 1)).rejects.toThrow(/person/);
  await w.go.changeSettings({ acceptMyself: false });
  v = await w.go.accept(v.id, "agent", 1);
  await expect(w.go.make(v.id, "agent", { agreedUsd: 9 })).rejects.toThrow(/person can raise/);
  expect(w.provider.calls).toHaveLength(1);
  // The count survives a restart.
  expect((await (await world(w.root)).go.settings()).agentSpentUsd).toBeCloseTo(0.04);
  for (const bad of [{ agentLimitUsd: -1 }, { agentLimitUsd: NaN }, { acceptMyself: "no" as never }]) await expect(w.go.changeSettings(bad)).rejects.toThrow();
});

test("two presses start one job", async () => {
  const v = await accepted(w), press = () => w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  const both = await Promise.allSettled([press(), press()]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { message: "This character is already being worked on." } });
  await w.go.idle();
  expect(new Set(w.provider.labels()).size).toBe(w.provider.calls.length);
});

test("a refusal by Google is explained, and only what is missing is made again", async () => {
  const v = await accepted(w);
  w.provider.over["state-mouth-a"] = new ProviderError("other", "The model returned no image. It said: no");
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  let now = await w.go.get(v.id);
  expect(now.job).toMatchObject({ state: "failed", why: "The model returned no image. It said: no" });
  expect(now.progress.find((p) => p.step === "states")).toMatchObject({ state: "failed", total: 9 });
  expect(now.files.some((f) => f.startsWith("states/"))).toBe(true);
  const missing = 9 - now.progress.find((p) => p.step === "states")!.done;

  w.provider.over = {};
  w.provider.calls = [];
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  expect(w.provider.labels().filter((l) => l.startsWith("state-"))).toHaveLength(missing);
  expect(w.provider.labels().filter((l) => /split|fill/.test(l))).toEqual([]);
  expect((await w.go.get(v.id)).stage).toBe("done");
});

test("a call without an answer still counts, since Google may charge for it", async () => {
  const v = await drawn(w);
  w.provider.over["drawing-2"] = new ProviderError("timeout", "No answer from Gemini within 300 s");
  await w.go.draw(v.id, "person", { agreedUsd: v.prices.draw });
  await w.go.idle();
  const now = await w.go.get(v.id);
  expect(now.job).toMatchObject({ what: "draw", state: "failed" });
  expect(now.spentUsd).toBeCloseTo(0.04 + v.prices.draw);
  expect(now.drawings).toHaveLength(1);
});

test("after the studio was closed while working, nothing is spent until the person goes on", async () => {
  const v = await accepted(w);
  let open = () => {};
  w.provider.gate = new Promise((done) => { open = done; });
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  const next = await world(w.root), now = await next.go.get(v.id);
  expect(now.job).toMatchObject({ what: "make", state: "stopped", why: "The studio was closed while working." });
  await next.go.idle();
  expect(next.provider.calls).toHaveLength(0);
  await next.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await next.go.idle();
  expect((await next.go.get(v.id)).stage).toBe("done");
  open();
  await w.go.idle();
});

test("without a key nothing starts", async () => {
  const v = await accepted(w), none = () => { throw new Error("Put your Gemini key in the .env file first."); };
  const go = await createCommands({ outDir: join(w.root, "out"), modelsDir: join(w.root, "models"), provider: none, reader: none, tell: () => {} });
  await expect(go.make(v.id, "person", { agreedUsd: 9 })).rejects.toThrow("Put your Gemini key in the .env file first.");
  expect(await go.get(v.id)).toMatchObject({ job: null, stage: "drawing" });
});

test("without a usable face nothing more is paid for, and trying again asks for the face again", async () => {
  const v = await accepted(w), blank = emptyCanvas(W, H), part = (name: string) => CHARACTER[`parts/${name}`];
  w.provider.over["split-head"] = [blank, blank, part("ears"), part("eyes"), part("brows"), part("mouth_nose")];
  await w.go.make(v.id, "person", { agreedUsd: 9 });
  await w.go.idle();
  let now = await w.go.get(v.id);
  expect(now.job).toMatchObject({ state: "failed", why: expect.stringMatching(/face.*try again/i) });
  expect(w.provider.labels().filter((l) => /fill|state|angle/.test(l))).toEqual([]);

  w.provider.over = {};
  w.provider.calls = [];
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  now = await w.go.get(v.id);
  expect(now).toMatchObject({ stage: "done", job: null });
  expect(w.provider.labels().filter((l) => l.startsWith("split")).sort()).toEqual(["split-eyes", "split-head"]);
});

test("without a head in the first split, that one is asked for again", async () => {
  const v = await accepted(w), blank = emptyCanvas(W, H), part = (name: string) => CHARACTER[`parts/${name}`];
  w.provider.over["split-coarse"] = [blank, part("back_hair"), part("body"), part("neck"), blank, part("front_hair")];
  await w.go.make(v.id, "person", { agreedUsd: 9 });
  await w.go.idle();
  w.provider.over = {};
  w.provider.calls = [];
  await w.go.make(v.id, "person", { agreedUsd: 9 });
  await w.go.idle();
  expect(await w.go.get(v.id)).toMatchObject({ stage: "done", job: null });
  expect(w.provider.labels().filter((l) => l.startsWith("split")).sort()).toEqual(["split-body", "split-coarse", "split-eyes", "split-head"]);
});

test("pictures that were still on their way when the studio closed count as spent", async () => {
  const v = await accepted(w);
  await w.go.changeSettings({ agentLimitUsd: 3 });
  let open = () => {};
  w.provider.gate = new Promise((done) => { open = done; });
  await w.go.make(v.id, "agent", { agreedUsd: 9 });
  while (w.provider.calls.length < 2) await new Promise((r) => setTimeout(r, 5)); // the drawing, and the first split
  const before = (await w.go.get(v.id)).spentUsd;
  const next = await world(w.root), after = (await next.go.get(v.id)).spentUsd;
  expect(after - before).toBeCloseTo(estimateCall({ kind: "decompose", size: "1K", expectImages: 6 }));
  expect((await next.go.settings()).agentSpentUsd).toBeCloseTo(after - before);
  // Counted once, however often the studio starts.
  const later = await world(w.root);
  expect((await later.go.get(v.id)).spentUsd).toBeCloseTo(after);
  expect((await later.go.settings()).agentSpentUsd).toBeCloseTo(after - before);
  open();
  await w.go.idle();
});

test("after finished and refused calls, a restart adds nothing", async () => {
  const v = await accepted(w);
  w.provider.over["state-mouth-a"] = new ProviderError("other", "no");
  await w.go.make(v.id, "person", { agreedUsd: 9 });
  await w.go.idle();
  const before = (await w.go.get(v.id)).spentUsd;
  expect((await (await world(w.root)).go.get(v.id)).spentUsd).toBe(before);
});

test("fangs in the description reach the expressions", async () => {
  let v = await drawn(w);
  await w.go.setFindings(v.id, { ...FOUND, mouth: "small fangs" });
  v = await w.go.accept(v.id, "person", 1);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  expect(w.provider.calls.find((c) => c.label === "state-mouth-a")!.prompt).toContain("small fangs");
});
