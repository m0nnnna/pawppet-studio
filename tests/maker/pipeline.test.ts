import { beforeEach, expect, test } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bbox, isMask, loadRgba, maskArea, maskFromAlpha, type Mask, type Rgba } from "../../src/images.ts";
import { behindOf, changePrompt, drawingPrompt, mapLayers, SHEET_PROMPT, slug, type Findings } from "../../src/maker/pipeline/parts.ts";
import { Run } from "../../src/maker/pipeline/run.ts";
import { estimateStep, stepAngles, stepCalls, stepDrawing, stepFill, stepSheet, stepSmalls, stepSplit, stepStates } from "../../src/maker/pipeline/steps.ts";
import { ProviderError, type GenerateRequest, type ImageProvider } from "../../src/maker/provider/types.ts";
import type { Settings } from "../../src/maker/config.ts";
import { box, pngFiles, rects } from "./helpers.ts";

const W = 96, H = 128;
const c = (r: number, g = 0, b = 0) => [r, g, b, 255];
const layer = (...items: Parameters<typeof rects>[2][]) => rects(W, H, ...items);
const blank = layer();
const art = {
  backHair: layer([box(20, 5, 56, 80), c(90, 40)]),
  body: layer([box(15, 90, 66, 38), c(200)]),
  neck: layer([box(40, 78, 16, 20), c(240, 200, 180)]),
  head: layer([box(28, 20, 40, 60), c(250, 210, 190)]),
  frontHair: layer([box(26, 12, 44, 22), c(110, 50)]),
  eyes: layer([box(34, 44, 10, 8), c(255, 255, 255)], [box(54, 44, 10, 8), c(255, 255, 255)]),
  irises: layer([box(37, 45, 5, 6), c(0, 90, 200)], [box(57, 45, 5, 6), c(0, 90, 200)]),
  brows: layer([box(34, 38, 10, 2), c(60)], [box(54, 38, 10, 2), c(60)]),
  // The same parts as a model that paints nothing under what covers them.
  holedFace: layer([box(28, 34, 40, 46), c(250, 210, 190)]),
  holedHair: layer([box(20, 5, 8, 80), c(90, 40)], [box(68, 5, 8, 80), c(90, 40)], [box(28, 5, 40, 15), c(90, 40)]),
  holedEyes: layer([box(34, 44, 3, 8), c(255, 255, 255)], [box(42, 44, 2, 8), c(255, 255, 255)], [box(54, 44, 3, 8), c(255, 255, 255)], [box(62, 44, 2, 8), c(255, 255, 255)]),
  mouth: layer([box(47, 54, 4, 12), c(220, 90, 90)]),
};
const green = layer([box(0, 0, W, H), c(0, 255)]);
const replies: Record<string, Rgba[]> = {
  sheet: [layer([box(15, 5, 66, 123), c(200, 100, 100)])],
  "split-coarse": [blank, art.holedHair, art.body, art.neck, art.head, art.frontHair],
  "split-head": [blank, art.holedFace, blank, art.eyes, art.brows, art.mouth],
  "split-eyes": [blank, art.holedEyes, art.irises, art.brows],
  "split-front_hair": [blank, art.frontHair, art.frontHair, art.frontHair],
};

class Fake implements ImageProvider {
  readonly name = "gemini";
  calls: GenerateRequest[] = [];
  over: Record<string, Rgba[] | Buffer[] | Error>;
  constructor(over: Record<string, Rgba[] | Buffer[] | Error> = {}) { this.over = over; }
  async generate(req: GenerateRequest) {
    this.calls.push(req);
    const r = this.over[req.label] ?? replies[req.label] ?? [green];
    if (r instanceof Error) throw r;
    const files = r[0] instanceof Buffer ? (r as Buffer[]) : await pngFiles(r as Rgba[]);
    return { files, costUsd: r.length * 0.0336 };
  }
  labels = () => this.calls.map((r) => r.label);
  mask = (label: string) => this.calls.find((r) => r.label === label)!.images.find((i) => isMask(i.png))!.png as Mask;
}
const s = (over: Partial<Settings> = {}): Settings => ({
  provider: "gemini", model: "m", size: "1K", outDir: "out", jobsDir: "jobs", agentTimeoutMs: 1, yes: true, force: false, ...over,
});

let run: Run;
beforeEach(async () => { run = await Run.open(await mkdtemp(join(tmpdir(), "vts-run-"))); run.quiet = true; });
const events = async () => (await readFile(join(run.dir, "log.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
const savedMask = async (label: string): Promise<Mask> => {
  const img = await run.read(`masks/${label}.png`);
  return { width: img.width, height: img.height, data: Uint8Array.from({ length: img.width * img.height }, (_, i) => img.data[i * 4]) };
};
const pixel = (img: Rgba, x: number, y: number) => [...img.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
async function through(...steps: ("split" | "fill")[]) {
  const p = new Fake();
  await stepSheet(run, p, s(), "a cat girl", []);
  if (steps.includes("split")) await stepSplit(run, p, s());
  if (steps.includes("fill")) await stepFill(run, p, s());
}

test("layers are named by order, with extras and gaps reported", () => {
  expect(Object.keys(mapLayers(["a", "b"], [blank, blank, blank]).named)).toEqual(["a", "b"]);
  expect(mapLayers(["a", "b"], [blank, blank, blank]).extras).toHaveLength(1);
  expect(mapLayers(["a", "b", "c"], [blank]).missing).toEqual(["b", "c"]);
});

test("accessory names become safe, distinct file names", () => {
  expect(slug("Hair clip / left!", 0)).toBe("hair_clip_left");
  expect(slug("../..", 1)).toBe("item_2");
  expect(slug("猫耳", 0)).toBe("item_1");
});

test("the sheet request carries the prompt and normalized references", async () => {
  const p = new Fake();
  await stepSheet(run, p, s(), "a cat girl", [layer([box(0, 0, W, H), c(1)])]);
  expect(p.calls[0]).toMatchObject({ kind: "generate", aspectRatio: "3:4", transparent: true });
  expect(p.calls[0].prompt).toContain("a cat girl");
  expect(p.calls[0].images[0].png.width).toBeGreaterThanOrEqual(512);
  expect(run.has("sheet.png")).toBe(true);
});

test("split writes every part at canvas size, and pairs by image side", async () => {
  await through("split");
  const files = (await readdir(join(run.dir, "parts"))).sort();
  expect(files).toEqual(["back_hair", "body", "brows", "ears", "eye_whites", "eyes", "face_base", "front_hair",
    "hair_left", "hair_middle", "hair_right", "head", "irises", "lashes", "mouth_nose", "neck"].map((n) => `${n}.png`));
  for (const f of files) expect(await loadRgba(join(run.dir, "parts", f))).toMatchObject({ width: W, height: H });
  const left = bbox(maskFromAlpha(await run.read("sides/irises_img_left.png")))!;
  expect(left).toEqual({ x: 37, y: 45, w: 5, h: 6 });
});

test("a layer that comes back in another size is refitted and reported", async () => {
  await through();
  const square = rects(128, 128, [box(0, 0, 128, 128), c(9)]);
  await stepSplit(run, new Fake({ "split-coarse": [blank, square, art.body, art.neck, art.head, art.frontHair] }), s());
  expect(await run.read("parts/back_hair.png")).toMatchObject({ width: W, height: H });
  expect(await events()).toContainEqual(expect.objectContaining({ event: "framing_mismatch", got: "128x128", want: "96x128" }));
});

test("extra layers are kept, and missing ones skip only what needs them", async () => {
  await through();
  await stepSplit(run, new Fake({ "split-coarse": [...replies["split-coarse"], blank] }), s());
  expect(await readdir(join(run.dir, "extras"))).toEqual(["split-coarse-extra-1.png"]);

  const p = new Fake({ "split-head": replies["split-head"].slice(0, 3) });
  expect(await stepSplit(run, p, s({ force: true }))).toBe("done");
  expect(p.labels()).toEqual(["split-coarse", "split-head", "split-front_hair"]);
  expect(await events()).toContainEqual(expect.objectContaining({ event: "skipped", label: "split-eyes" }));
});

test("the run still finishes when the split returned almost nothing", async () => {
  await through();
  const p = new Fake({ "split-coarse": replies["split-coarse"].slice(0, 3) });
  await stepSplit(run, p, s());
  await stepFill(run, p, s());
  expect(await stepStates(run, p, s())).toBe("done");
  expect(p.labels().filter((l) => l.startsWith("state"))).toEqual([]);
});

test("a forced redo that fails leaves the finished work alone", async () => {
  await through("split", "fill");
  await stepStates(run, new Fake(), s());
  const quota = new ProviderError("quota", "quota exhausted");
  await stepSplit(run, new Fake({ "split-coarse": quota }), s({ force: true })).catch(() => {});
  await stepSheet(run, new Fake({ sheet: quota }), s({ force: true }), "x", []).catch(() => {});
  for (const f of ["sheet.png", "parts/head.png", "filled/face_base.png", "states/eyes-closed.png"]) expect(run.has(f)).toBe(true);
  expect(run.isDone("split-head")).toBe(true);
});

test("after a half-finished redo, the rest is redone from the new parts", async () => {
  await through("split");
  await stepSplit(run, new Fake({ "split-head": new ProviderError("timeout", "slow") }), s({ force: true })).catch(() => {});
  const p = new Fake();
  await stepSplit(run, p, s());
  expect(p.labels()).toEqual(["split-head", "split-eyes", "split-front_hair"]);
});

test("asks before throwing away later results", async () => {
  await through("split");
  await stepStates(run, new Fake(), s());
  let question = "";
  run.confirm = async (_usd, what) => { question = what; return false; };
  await stepFill(run, new Fake(), s());
  expect(question).toMatch(/discards 9 finished result\(s\) from states/);
  expect(run.has("states/eyes-closed.png")).toBe(true);
});

test("a damaged layer becomes a blank one, and the original file is kept", async () => {
  await through();
  const files = await pngFiles(replies["split-coarse"]);
  files[1] = Buffer.from("not an image");
  await stepSplit(run, new Fake({ "split-coarse": files }), s());
  expect(maskArea(maskFromAlpha(await run.read("parts/back_hair.png")))).toBe(0);
  expect(maskArea(maskFromAlpha(await run.read("parts/body.png")))).toBeGreaterThan(0);
  expect(await readFile(join(run.dir, "raw/split-coarse-1.png"), "utf8")).toBe("not an image");
  expect(await events()).toContainEqual(expect.objectContaining({ event: "unreadable_image", label: "split-coarse", index: 1 }));
});

test("a paid answer that could not be processed is reused, not bought again", async () => {
  await through();
  const write = run.write;
  run.write = async (rel, img) => { if (rel.startsWith("parts/")) throw new Error("disk full"); return write(rel, img); };
  await expect(stepSplit(run, new Fake(), s())).rejects.toThrow(/disk full/);
  run.write = write;
  const p = new Fake();
  await stepSplit(run, p, s());
  expect(p.labels()).toEqual(["split-head", "split-eyes", "split-front_hair"]);
  expect(run.has("parts/head.png")).toBe(true);
  expect((await run.ledger.entries()).filter((e) => e.label === "split-coarse")).toHaveLength(1);
});

test("a finished step is not paid for twice unless forced, and forcing keeps the old raw images", async () => {
  await through("split");
  const p = new Fake();
  await stepSplit(run, p, s());
  expect(p.calls).toHaveLength(0);
  await stepSplit(run, p, s({ force: true }));
  expect(p.labels()).toEqual(["split-coarse", "split-head", "split-eyes", "split-front_hair"]);
  const raw = await readdir(join(run.dir, "raw"));
  expect(raw.filter((f) => f.startsWith("split-coarse"))).toHaveLength(12);
});

test("redoing the split throws away fills and states made from the old parts", async () => {
  await through("split", "fill");
  await stepStates(run, new Fake(), s());
  await stepSplit(run, new Fake(), s({ force: true }));
  expect(run.has("filled/face_base.png")).toBe(false);
  expect(run.has("states/eyes-closed.png")).toBe(false);
  expect(run.has("sheet.png")).toBe(true);
});

test("saying no to the cost makes no calls", async () => {
  await through();
  const p = new Fake();
  let asked = 0;
  run.confirm = async (usd) => { asked = usd!; return false; };
  expect(await stepSplit(run, p, s({ yes: false }))).toBe("declined");
  expect(p.calls).toHaveLength(0);
  expect(asked).toBeCloseTo(20 * 0.0336 + 4 * 0.105); // images, plus thinking for each split
});

test("a failure keeps finished work, names the step, and resumes from there", async () => {
  await through();
  const err = await stepSplit(run, new Fake({ "split-head": new ProviderError("quota", "quota exhausted") }), s()).catch((e) => e);
  expect(err.message).toMatch(/split-head.*quota exhausted/);
  expect(run.has("parts/head.png")).toBe(true);
  expect((await run.ledger.entries()).map((e) => e.label)).toEqual(["sheet", "split-coarse"]);
  const p = new Fake();
  await stepSplit(run, p, s());
  expect(p.labels()).toEqual(["split-head", "split-eyes", "split-front_hair"]);
});

test("fills paint only under what covered the part", async () => {
  await through("split");
  const p = new Fake();
  await stepFill(run, p, s());
  expect(p.labels()).toEqual(["fill-face_base", "fill-back_hair", "fill-neck", "fill-eye_whites"]);
  const face = await run.read("filled/face_base.png");
  expect(pixel(face, 48, 25)).toEqual(c(0, 255)); // under the bangs: new
  expect(pixel(face, 48, 70)).toEqual(c(250, 210, 190)); // chin: untouched, whatever the model returned
  expect(pixel(face, 90, 120)[3]).toBe(0);
  // Google refuses a mask on a see-through picture, so fills are plain edits and the mask is applied here.
  expect(p.calls[0]).toMatchObject({ kind: "edit", transparent: true });
  expect(p.calls[0].images).toHaveLength(1);
  const neck = bbox(await savedMask("fill-neck"))!;
  expect(neck.x).toBeGreaterThanOrEqual(38);
  expect(neck.y).toBeGreaterThan(50);
  expect(pixel(await run.read("filled/eye_whites.png"), 39, 47)).toEqual(c(0, 255));
  expect(run.has("sides/eye_whites_img_left.png")).toBe(true);
});

test("short hair that barely meets the shoulders is not painted onto them", async () => {
  await through();
  const shoulders = layer([box(15, 82, 66, 46), c(200)]);
  await stepSplit(run, new Fake({ "split-coarse": [blank, art.holedHair, shoulders, art.neck, art.head, art.frontHair] }), s());
  await stepFill(run, new Fake(), s());
  const m = bbox(await savedMask("fill-back_hair"))!;
  expect(m.y + m.h).toBeLessThanOrEqual(82);
});

test("something behind the body, like a tail, gets its own complete layer", async () => {
  await through("split");
  const tail = layer([box(70, 60, 20, 50), c(80, 0, 90)]);
  const p = new Fake({ "split-body": [blank, tail, art.neck] });
  await stepSplit(run, p, s(), "tail");
  expect(p.labels()).toEqual(["split-body"]);
  expect(p.calls[0].prompt).toMatch(/Layer 1: .*tail/);
  expect(bbox(maskFromAlpha(await run.read("parts/behind_body.png")))).toEqual({ x: 70, y: 60, w: 20, h: 50 });
  expect(bbox(maskFromAlpha(await run.read("parts/torso.png")))).toEqual(bbox(maskFromAlpha(art.neck)));
  expect(run.has("parts/body.png")).toBe(true);
});

test("parts the model already completed are not painted again", async () => {
  await through();
  const longNeck = layer([box(40, 66, 16, 32), c(240, 200, 180)], [box(20, 90, 56, 8), c(240, 200, 180)]);
  await stepSplit(run, new Fake({ "split-coarse": [blank, art.backHair, art.body, longNeck, art.head, art.frontHair],
    "split-head": [blank, art.head, blank, art.eyes, art.brows, art.mouth], "split-eyes": [blank, art.eyes, art.irises, art.brows] }), s());
  const p = new Fake();
  await stepFill(run, p, s());
  // The canned head, hair, neck and eye whites are all whole already.
  expect(p.labels()).toEqual([]);
  expect((await events()).filter((e) => e.event === "skipped" && /already complete/.test(e.message))).toHaveLength(4);
});

test("a neck that widens into the shoulders is only extended at its own width", async () => {
  await through();
  const wide = layer([box(40, 82, 16, 10), c(240, 200, 180)], [box(20, 92, 56, 8), c(240, 200, 180)]);
  await stepSplit(run, new Fake({ "split-coarse": [blank, art.backHair, art.body, wide, art.head, art.frontHair] }), s());
  const p = new Fake();
  await stepFill(run, p, s());
  const m = bbox(await savedMask("fill-neck"))!;
  expect(m.x).toBeGreaterThanOrEqual(38);
  expect(m.x + m.w).toBeLessThanOrEqual(58);
});

test("eye whites are never painted past the lids of a half-closed eye", async () => {
  await through();
  const round = layer([box(37, 38, 5, 18), c(0, 90, 200)], [box(57, 38, 5, 18), c(0, 90, 200)]);
  const whole = { "split-eyes": [blank, art.eyes, round, art.brows] };
  await stepSplit(run, new Fake(whole), s());
  let p = new Fake();
  await stepFill(run, p, s());
  expect(p.labels()).not.toContain("fill-eye_whites");

  await stepSplit(run, new Fake({ "split-eyes": [blank, art.holedEyes, round, art.brows] }), s({ force: true }));
  p = new Fake();
  await stepFill(run, p, s());
  const m = bbox(await savedMask("fill-eye_whites"))!;
  expect([m.y, m.h]).toEqual([44, 8]);
});

test("a fill with nothing hidden costs nothing", async () => {
  await through();
  await stepSplit(run, new Fake({ "split-coarse": [blank, art.backHair, art.body, art.neck, art.head, blank] }), s());
  const p = new Fake();
  await stepFill(run, p, s());
  expect(p.labels()).not.toContain("fill-face_base");
  expect(await events()).toContainEqual(expect.objectContaining({ event: "skipped", label: "fill-face_base" }));
});

test("states change only the eyes or mouth, and changes elsewhere are reported", async () => {
  await through("split", "fill");
  const p = new Fake();
  await stepStates(run, p, s());
  expect(p.calls).toHaveLength(9);
  expect(await readdir(join(run.dir, "states"))).toHaveLength(9);
  const closed = await run.read("states/eyes-closed.png");
  expect(maskArea(maskFromAlpha(closed))).toBeLessThanOrEqual(maskArea(p.mask("state-eyes-closed")));
  expect(pixel(closed, 48, 70)[3]).toBe(0);
  const mouth = bbox(p.mask("state-mouth-open"))!;
  expect(mouth.y).toBeGreaterThanOrEqual(56);
  expect(mouth.y + mouth.h).toBeGreaterThanOrEqual(66 + 8); // room below for the jaw to drop
  expect(await events()).toContainEqual(expect.objectContaining({ event: "mask_drift", label: "state-eyes-closed" }));
});

test("expressions are drawn on a solid background, then cut back to the face", async () => {
  await through("split", "fill");
  const p = new Fake();
  await stepStates(run, p, s());
  const base = p.calls[0].images.find((i) => i.role === "base")!.png as Rgba;
  expect(p.calls[0].kind).toBe("masked_edit");
  expect(maskArea(maskFromAlpha(base, 254))).toBe(W * H);
  // The eye mask reaches past a face this narrow; nothing may be painted out there.
  const wide = new Fake({ "split-head": [blank, layer([box(36, 20, 26, 60), c(250, 210, 190)]), blank, art.eyes, art.brows, art.mouth] });
  await stepSplit(run, wide, s({ force: true }));
  await stepStates(run, new Fake(), s());
  expect(pixel(await run.read("states/eyes-closed.png"), 64, 46)[3]).toBe(0);
  expect(pixel(await run.read("states/eyes-closed.png"), 40, 46)).toEqual(c(0, 255));
});

test("accessories are placed back where they were on the sheet", async () => {
  const bow = (w: number, h: number, x: number, y: number, k: number) =>
    rects(w, h, [box(x, y, 16 * k, 10 * k), c(250, 220)], [box(x + 5 * k, y, 6 * k, 10 * k), c(20, 30, 200)], [box(x, y + 6 * k, 5 * k, 4 * k), c(20, 200, 40)]);
  const p = new Fake({ sheet: [bow(W, H, 60, 30, 1)], "smalls-bow": [bow(200, 200, 20, 40, 8)] });
  await stepSheet(run, p, s(), "x", []);
  await stepSmalls(run, p, s(), ["Bow"]);
  const placed = bbox(maskFromAlpha(await run.read("parts/acc_bow.png")))!;
  for (const [got, want] of [[placed.x, 60], [placed.y, 30], [placed.w, 16], [placed.h, 10]]) expect(Math.abs(got - want)).toBeLessThanOrEqual(1);
  expect(await events()).toContainEqual(expect.objectContaining({ event: "registered", part: "acc_bow" }));
});

/** Answers slowly, and notes how many calls were open at once. */
class Slow extends Fake {
  open = 0;
  most = 0;
  finished: string[] = [];
  async generate(req: GenerateRequest) {
    this.most = Math.max(this.most, ++this.open);
    try {
      await new Promise((r) => setTimeout(r, 15));
      return await super.generate(req);
    } finally {
      this.open--;
      this.finished.push(req.label);
    }
  }
}

test("independent calls run side by side, up to the limit, and all are recorded", async () => {
  await through("split");
  const before = (await run.ledger.entries()).length;
  const p = new Slow();
  await stepStates(run, p, s({ parallel: 4 }));
  expect(p.most).toBe(4);
  expect((await run.ledger.entries()).length - before).toBe(9);
  expect(await readdir(join(run.dir, "states"))).toHaveLength(9);
});

test("a call still waits for the ones it builds on", async () => {
  await through();
  const p = new Slow();
  await stepSplit(run, p, s({ parallel: 4 }));
  const at = (l: string) => p.finished.indexOf(l);
  expect(at("split-coarse")).toBe(0);
  expect(at("split-head")).toBeLessThan(at("split-eyes"));
  expect(p.most).toBe(2);
});

test("when one call fails, those already open are kept and no new ones start", async () => {
  await through("split");
  const p = new Slow({ "state-eyes-closed": new ProviderError("quota", "quota exhausted") });
  await expect(stepStates(run, p, s({ parallel: 3 }))).rejects.toThrow(/state-eyes-closed/);
  expect(p.finished.length).toBeLessThanOrEqual(5);
  expect(await readdir(join(run.dir, "states"))).toHaveLength(p.finished.length - 1);
});

test("steps that need a sheet say so, and unknown runs are refused", async () => {
  await expect(stepSplit(run, new Fake(), s())).rejects.toThrow(/sheet/);
  const out = await mkdtemp(join(tmpdir(), "vts-run-"));
  await expect(Run.open(out, "nope")).rejects.toThrow(/No run/);
  await expect(Run.open(out, "../x")).rejects.toThrow(/No run/);
  expect(existsSync(join(out, "nope"))).toBe(false);
});

test("the head is redrawn turned to each side and looking up and down, leaving everything below it alone", async () => {
  const run = await Run.open(await mkdtemp(join(tmpdir(), "angles-"))), p = new Fake();
  await stepSheet(run, p, s(), "a cat girl", []);
  await stepSplit(run, p, s());
  expect(await stepAngles(run, p, s(), [art.body])).toBe("done");
  const calls = p.calls.slice(-4), left = calls.find((c) => c.label === "angle-left")!;
  expect(calls.map((c) => c.label).sort()).toEqual(["angle-down", "angle-left", "angle-right", "angle-up"]);
  expect(calls.find((c) => c.label === "angle-up")!.prompt).toMatch(/looking up/);
  expect(left.kind).toBe("masked_edit");
  expect(left.images.map((i) => i.role)).toEqual(["base", "mask", "reference"]);
  expect(left.prompt).toContain("left edge");
  const area = bbox(p.mask("angle-left"))!;
  expect(area.x).toBeLessThan(20); // room beside the hair to turn into
  expect(area.y).toBe(0);
  expect(area.y + area.h).toBeGreaterThanOrEqual(85); // all of the hair
  expect(area.y + area.h).toBeLessThan(96); // but not the body
  const drawn = await loadRgba(join(run.dir, "angles/left.png")), at = (x: number, y: number) => [...drawn.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
  expect(at(48, 40)).toEqual([0, 255, 0]);
  expect(at(48, 120)).toEqual([200, 100, 100]);
});

test("without a split head there is nothing to turn, and nothing is paid", async () => {
  const run = await Run.open(await mkdtemp(join(tmpdir(), "angles-"))), p = new Fake();
  await stepSheet(run, p, s(), "a cat girl", []);
  await stepAngles(run, p, s(), []);
  expect(p.labels()).toEqual(["sheet"]);
});

const found: Findings = { looks: "short purple hair", items: ["purple bow", "X hair clip"], animalEars: true, tail: true, wings: false };

test("the flat drawing is asked for with everything found on the reference sheet", () => {
  const prompt = drawingPrompt(found);
  for (const words of ["short purple hair", "purple bow", "X hair clip", "animal ears", "One single figure only"]) expect(prompt).toContain(words);
  for (const line of SHEET_PROMPT("x").split("\n").slice(1)) expect(prompt).toContain(line);
  expect(prompt).toMatch(/\btail\b/);
  expect(drawingPrompt({ ...found, tail: false })).not.toMatch(/\btail\b/);
  expect([behindOf(found), behindOf({ ...found, wings: true }), behindOf({ ...found, tail: false })]).toEqual(["tail", "tail and wings", ""]);
});

test("every try at the flat drawing is kept", async () => {
  const p = new Fake({ "drawing-1": replies.sheet, "drawing-2": [layer([box(15, 5, 66, 123), c(1, 2, 3)])] }), ref = layer([box(0, 0, W, H), c(1)]);
  await stepDrawing(run, p, s(), 1, drawingPrompt(found), [ref]);
  const first = await readFile(join(run.dir, "drawings/1.png"));
  await stepDrawing(run, p, s(), 2, drawingPrompt(found), [ref]);
  expect(await readFile(join(run.dir, "drawings/1.png"))).toEqual(first);
  expect(pixel(await run.read("drawings/2.png"), 40, 40)).toEqual(c(1, 2, 3));
  expect(p.calls[1]).toMatchObject({ kind: "generate", aspectRatio: "3:4", transparent: true });
  expect(p.calls[1].images.map((i) => i.role)).toEqual(["reference"]);
  expect(run.has("sheet.png")).toBe(false);
});

test("a change starts from the chosen drawing", async () => {
  const p = new Fake({ "drawing-2": replies.sheet }), from = replies.sheet[0];
  await stepDrawing(run, p, s(), 2, changePrompt("bow on the other side"), [layer([box(0, 0, W, H), c(1)])], from);
  expect(p.calls[0]).toMatchObject({ kind: "edit", transparent: true });
  expect(p.calls[0].prompt).toContain("bow on the other side");
  expect(p.calls[0].images.map((i) => i.role)).toEqual(["base", "reference"]);
  expect(p.calls[0].images[0].png).toMatchObject({ width: W, height: H });
});

test("the front hair is only split into locks when asked", async () => {
  await through();
  const p = new Fake({ "split-body": [blank, art.neck, art.body] });
  await stepSplit(run, p, s(), "tail", false);
  expect(p.labels()).toEqual(["split-coarse", "split-head", "split-eyes", "split-body"]);
});

test.each(["", "tail"])("the price shown beforehand is the price asked for (behind: %j)", async (behind) => {
  await through();
  const p = new Fake({ "split-body": [blank, art.neck, art.body] }), asked: number[] = [];
  run.confirm = async (usd) => { asked.push(usd!); return true; };
  await stepSplit(run, p, s(), behind, false);
  await stepFill(run, p, s());
  await stepStates(run, p, s());
  await stepAngles(run, p, s(), []);
  await stepDrawing(run, p, s(), 1, "x", []);
  const shown = (["split", "fill", "states", "angles", "drawing"] as const).map((step) => estimateStep(step, { behind }));
  expect(shown.map((n) => n.toFixed(5))).toEqual(asked.map((n) => n.toFixed(5)));
  const planned = (["split", "fill", "states", "angles"] as const).flatMap((step) => stepCalls(step, behind).map((c) => c.label));
  for (const label of planned) expect(run.isDone(label)).toBe(true);
  expect((await run.markers()).filter((m) => !["sheet", "drawing-1"].includes(m.label))).toHaveLength(planned.length);
  expect(estimateStep("states", { behind, done: (l) => l.startsWith("state-mouth") })).toBeCloseTo(2 * (0.0336 + 0.015));
  expect(estimateStep("angles", { behind, large: true })).toBeCloseTo(4 * (0.0504 + 0.015));
  expect(estimateStep("fill", { behind, large: true })).toBeCloseTo(estimateStep("fill", { behind }));
});

test("an answer that cannot be read at all is asked for again", async () => {
  await through();
  const junk = [Buffer.from("not an image")];
  const failed = await stepSplit(run, new Fake({ "split-coarse": junk }), s()).catch((e: Error) => e.message);
  expect(failed).toMatch(/cannot be read.*try again/i);
  expect(failed).not.toMatch(/raw|--force/);
  const p = new Fake();
  await stepSplit(run, p, s());
  expect(p.labels()[0]).toBe("split-coarse");
  expect((await run.ledger.entries()).filter((e) => e.label === "split-coarse")).toHaveLength(2);
});

test("a marker that is just being written does not get in the way", async () => {
  await through("split");
  const known = (await run.markers()).length;
  await writeFile(join(run.dir, "done/state-mouth-a.json.new"), "{");
  expect(await run.markers()).toHaveLength(known);
});

test("what the character has in its mouth is only drawn where the mouth is open", async () => {
  await through("split");
  const p = new Fake();
  await stepStates(run, p, s(), "one small fang on each side");
  const told = p.calls.filter((c) => c.prompt.includes("one small fang on each side")).map((c) => c.label).sort();
  expect(told).toEqual(["a", "e", "i", "o", "open", "u"].map((m) => `state-mouth-${m}`));
});
