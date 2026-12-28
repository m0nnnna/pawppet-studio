import { appendFile, cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { decodeImage } from "../../src/images.ts";
import { ProviderError } from "../../src/maker/provider/types.ts";
import type { View } from "../../src/studio/commands.ts";
import { draw, H, W } from "./fixture.ts";
import { accepted, model, mouth, world, type World } from "./pretend.ts";

/** Finished characters are slow to make, so each test starts from a copy of one. */
let finished: string;
beforeAll(async () => {
  const w = await world(), v = await accepted(w);
  await w.go.make(v.id, "person", { agreedUsd: v.prices.make });
  await w.go.idle();
  finished = w.root;
});
async function made(): Promise<{ w: World; v: View }> {
  const root = await mkdtemp(join(tmpdir(), "vts-made-"));
  await cp(finished, root, { recursive: true });
  const w = await world(root), [v] = (await w.go.list()).characters;
  return { w, v };
}
test("one step can be made again, undone and brought back", async () => {
  const { w, v } = await made(), old = await mouth(w);
  await w.go.setTracking("fox", { mirror: false, smoothing: 0.1, gain: {} });
  w.provider.over["state-mouth-a"] = [draw(["box", 182, 184, 36, 24, [250, 215, 195]], ["box", 186, 188, 28, 16, [10, 200, 50]])];
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.states, step: "states" });
  await w.go.idle();
  const fresh = await mouth(w);
  expect(fresh).not.toEqual(old);
  expect(w.provider.calls).toHaveLength(9);
  expect((await w.go.get(v.id)).versions.map((x) => x.what)).toEqual(["Made", "Expressions made again"]);
  expect((await w.go.undo(v.id)).version).toBe(1);
  expect(await mouth(w)).toEqual(old);
  await expect(w.go.undo(v.id)).rejects.toThrow(/nothing to undo/i);
  expect((await w.go.redoUndone(v.id)).version).toBe(2);
  expect(await mouth(w)).toEqual(fresh);
  expect((await model(w)).tracking.mirror).toBe(false);
  await expect(w.go.redoUndone(v.id)).rejects.toThrow(/nothing/i);
});

test("making parts again also makes again what was built on them, at that price", async () => {
  const { w, v } = await made();
  expect(v.prices.redo.split).toBeGreaterThan(v.prices.redo.fill + 1);
  expect(v.prices.redo.fill).toBeGreaterThan(v.prices.redo.states);
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.split, step: "split" });
  await w.go.idle();
  expect(w.provider.labels().filter((l) => l.startsWith("split"))).toHaveLength(4);
  expect(w.provider.labels().filter((l) => l.startsWith("state"))).toHaveLength(9);
  expect(w.provider.labels().filter((l) => l.startsWith("angle"))).toHaveLength(0);
});

test("a step that fails when made again leaves the character usable, and can be continued or undone", async () => {
  const { w, v } = await made(), old = await mouth(w);
  w.provider.over["state-mouth-u"] = new ProviderError("quota", "quota exhausted");
  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.states, step: "states" });
  await w.go.idle();
  let now = await w.go.get(v.id);
  expect(now).toMatchObject({ stage: "done", version: 1, job: { what: "redo", step: "states", state: "failed", why: "quota exhausted" } });
  expect(await mouth(w)).toEqual(old);
  now = await w.go.undo(v.id);
  expect(now).toMatchObject({ job: null, version: 1 });
  expect(now.progress.every((p) => p.state === "done")).toBe(true);

  await w.go.redo(v.id, "person", { agreedUsd: v.prices.redo.states, step: "states" });
  await w.go.idle();
  w.provider.over = {};
  now = await w.go.get(v.id);
  await w.go.make(v.id, "person", { agreedUsd: now.prices.make });
  await w.go.idle();
  expect(await w.go.get(v.id)).toMatchObject({ job: null, version: 2 });
});

test("poses can be looked at and shown", async () => {
  const { w } = await made();
  const still = await w.go.preview("fox", {}), turned = await w.go.preview("fox", { ParamAngleX: 30 });
  expect(await decodeImage(still)).toMatchObject({ width: W, height: H });
  expect(turned).not.toEqual(still);
  await w.go.pose("fox", { ParamAngleX: 99 });
  expect(w.told.at(-1)).toMatchObject({ type: "pose", name: "fox", pose: { ParamAngleX: 30, ParamEyeLOpen: 1 } });
  await w.go.pose("fox", null);
  expect(w.told.at(-1)).toEqual({ type: "pose", name: "fox", pose: null });
  await expect(w.go.preview("nope", {})).rejects.toThrow(/no such character/i);
  await expect(w.go.preview("../out", {})).rejects.toThrow(/no such character/i);
  await expect(w.go.preview("fox", { AngleX: 1 } as never)).rejects.toThrow(/AngleX/);
});

test("making a step again while going back is still busy starts one job, after the going back", async () => {
  const { w, v } = await made();
  await w.go.redo(v.id, "person", { agreedUsd: 9, step: "angles" });
  await w.go.idle();
  for (const wait of [0, 5, 20]) {
    w.provider.calls = [];
    let open = () => {};
    w.provider.gate = new Promise((done) => { open = done; });
    const back = w.go.undo(v.id);
    await new Promise((r) => setTimeout(r, wait));
    const again = w.go.redo(v.id, "agent", { agreedUsd: 9, step: "states" }).catch((e: Error) => e), first = w.go.redo(v.id, "person", { agreedUsd: 9, step: "states" });
    await Promise.all([back, again, first]);
    expect((await w.go.get(v.id)).job).toMatchObject({ what: "redo", state: "running" });
    await expect(w.go.redo(v.id, "person", { agreedUsd: 9, step: "states" })).rejects.toThrow(/already being worked on/);
    await expect(w.go.undo(v.id)).rejects.toThrow(/already being worked on/);
    await expect(w.go.redoUndone(v.id)).rejects.toThrow(/already being worked on/);
    open();
    await w.go.idle();
    expect(w.provider.calls).toHaveLength(9);
    expect(await w.go.get(v.id)).toMatchObject({ job: null, version: expect.any(Number) });
  }
});

test("tracking settings changed while the character is put together are kept", async () => {
  const { w, v } = await made();
  await w.go.redo(v.id, "person", { agreedUsd: 9, step: "angles" });
  while ((await w.go.get(v.id)).progress.find((p) => p.step === "angles")!.state !== "done") await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 60));
  await w.go.setTracking("fox", { smoothing: 0.9 });
  expect((await w.go.get(v.id)).job?.state).toBe("running");
  await w.go.idle();
  expect(await w.go.get(v.id)).toMatchObject({ job: null, version: 2 });
  expect((await model(w)).tracking.smoothing).toBe(0.9);
});

test("one damaged character does not hide the others", async () => {
  const { w, v } = await made(), other = await w.go.create("other"), run = join(w.root, "out", v.id);
  await appendFile(join(run, "log.jsonl"), '{"event":"cut o');
  expect((await w.go.list()).characters).toHaveLength(2);
  await writeFile(join(run, "ledger.json"), '[{"costUsd":');
  const next = await world(w.root);
  expect((await next.go.list()).characters.map((c) => c.id)).toEqual([other.id]);
  // What it cost is unknown now, so nothing more may be spent on it.
  await expect(next.go.redo(v.id, "person", { agreedUsd: 9, step: "states" })).rejects.toThrow();
});

test("Undo then Redo restores later artwork, rig edits and extra files even after restart", async () => {
  const { w, v } = await made();
  await w.go.redo(v.id, "person", { step: "angles", agreedUsd: 9 });
  await w.go.idle();
  const dir = join(w.root, "models/fox"), current = await model(w);
  current.rig.swing.hair = 1.29;
  await writeFile(join(dir, "model.json"), JSON.stringify(current));
  await writeFile(join(dir, "poses.txt"), "after the build");
  const { readFile } = await import("node:fs/promises");
  const replacement = await readFile(join(dir, "parts/mouth_i.png"));
  await writeFile(join(dir, "parts/mouth_a.png"), replacement);
  await w.go.undo(v.id);
  const next = await world(w.root);
  await next.go.redoUndone(v.id);
  expect((await model(next)).rig.swing.hair).toBe(1.29);
  expect(await mouth(next)).toEqual(replacement);
  expect(await readFile(join(dir, "poses.txt"), "utf8")).toBe("after the build");
});

test("a rebuild preserves the hand-edited model for undo", async () => {
  const { w, v } = await made(), edited = await model(w);
  edited.rig.swing.soft = true;
  await writeFile(join(w.root,"models/fox/model.json"),JSON.stringify(edited));
  await w.go.redo(v.id, "person", { step: "angles", agreedUsd: 9 });
  await w.go.idle();
  await w.go.undo(v.id);
  expect((await model(w)).rig.swing.soft).toBe(true);
});

test("adjusting one gain keeps the others until explicitly reset", async () => {
  const { w } = await made();
  await w.go.setTracking("fox", { gain: { ParamAngleX: 1.2 } });
  expect((await w.go.setTracking("fox", { gain: { ParamAngleY: 1.1 } })).gain).toEqual({ ParamAngleX: 1.2, ParamAngleY: 1.1 });
  expect((await w.go.setTracking("fox", { gain: {} })).gain).toEqual({});
});

test("a corrupted backup is refused without replacing the current file", async () => {
  const { w } = await made(), before = await mouth(w), { id } = await w.go.snapshot("fox");
  await writeFile(join(w.root,"out/.snapshots/fox",id,"parts/mouth_a.png"),"broken");
  await expect(w.go.restore("fox",id)).rejects.toThrow(/changed/);
  expect(await mouth(w)).toEqual(before);
});

test("a good snapshot can repair a model with a missing picture", async () => {
  const { w } = await made(), good = await mouth(w), { id } = await w.go.snapshot("fox");
  const { unlink } = await import("node:fs/promises");
  await unlink(join(w.root,"models/fox/parts/mouth_a.png"));
  await w.go.restore("fox",id);
  expect(await mouth(w)).toEqual(good);
});
