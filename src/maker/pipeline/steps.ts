import { createHash } from "node:crypto";
import type { Settings } from "../config.ts";
import { estimateUsd, THINKING_USD } from "../cost.ts";
import {
  bbox, composite, decodeImage, dilate, emptyCanvas, flatten, intersect, maskArea, maskFromAlpha, maskFromBox, applyMask, normalizeForUpload, resizeTo, subtract, union,
  type Mask, type Rgba,
} from "../../images.ts";
import { splitLeftRight } from "../../islands.ts";
import type { GenerateRequest, ImageProvider } from "../provider/types.ts";
import { placeOnCanvas, registerToCanvas, type Registered } from "../register.ts";
import { anglePrompt, HAND_SHAPES, handPrompt,
  ARM_LAYERS, besideProp, BODY_LAYERS, coarseLayers, decomposePrompt, EYE_LAYERS, EYE_STATES, FILL_PROMPTS, HAIR_LAYERS, HEAD_LAYERS, mapLayers, MOUTH_STATES, PAIRED,
  segmentPrompt, SHEET_PROMPT, slug, statePrompt,
} from "./parts.ts";
import { FRAME, handFrame, joinWrist, toFrame } from "./hands.ts";
import type { Run } from "./run.ts";

export type StepResult = "done" | "declined";
/** The paid steps from the flat drawing to a finished character. */
export type MakeStep = "split" | "fill" | "states" | "angles";
/** What a finished character can have made again, or added. */
export type RedoStep = MakeStep | "arms" | "hands";
type StepName = "drawing" | "sheet" | "split" | "smalls" | "fill" | "states" | "angles" | "arms" | "hands";

/** What has to be redone when a step's results change. */
const DEPENDENTS: Record<StepName, StepName[]> = {
  drawing: [], sheet: ["split", "smalls", "fill", "states", "angles", "arms", "hands"], split: ["fill", "states", "arms", "hands"], smalls: [], fill: ["states"], states: [], angles: [], arms: ["hands"], hands: [],
};

export const MAKE_STEPS: MakeStep[] = ["split", "fill", "states", "angles"];
/** Making a step again also makes again what was built on it. */
/** Steps that a character only has when they were added. */
export const EXTRA_STEPS = ["arms", "hands"] as const;
export const REDO_STEPS: RedoStep[] = [...MAKE_STEPS, ...EXTRA_STEPS];
/** The one call that adds arms. */
export const ARMS_CALL = "split-arms";
export const REDONE_WITH: Record<RedoStep, RedoStep[]> = {
  arms: ["arms", "hands"], hands: ["hands"], split: ["split", "fill", "states", "arms", "hands"], fill: ["fill", "states"], states: ["states"], angles: ["angles"],
};

type Planned = { label: string; images: number };
const single = (prefix: string, names: string[]): Planned[] => names.map((n) => ({ label: `${prefix}-${n}`, images: 1 }));
/** The calls a step makes when the front hair stays in one piece. Fills can turn out not to be needed. */
export function stepCalls(step: RedoStep, behind: string, front = ""): Planned[] {
  if (step === "hands") return single("hand", [...HAND_SHAPES]);
  if (step === "arms") return [{ label: ARMS_CALL, images: ARM_LAYERS.length }];
  if (step === "fill") return single("fill", ["face_base", "back_hair", "neck", "eye_whites"]);
  if (step === "states") return [...single("state-eyes", EYE_STATES), ...single("state-mouth", MOUTH_STATES)];
  if (step === "angles") return single("angle", ["left", "right", "up", "down"]);
  const layers = { "split-coarse": coarseLayers(front), "split-head": HEAD_LAYERS, "split-eyes": EYE_LAYERS, ...(behind && { "split-body": BODY_LAYERS }) };
  return Object.entries(layers).map(([label, l]) => ({ label, images: l.length }));
}
const priceOf = (step: StepName, size: Settings["size"], calls: number[]): number =>
  estimateUsd(calls.map((expectImages) => ({ size, expectImages }))) + calls.length * THINKING_USD[step === "split" || step === "arms" ? "split" : "other"];

/** What a step costs in dollars at 1K, without the calls that are `done`. */
export function estimateStep(step: RedoStep | "drawing", { behind, front, large, done = () => false }: { behind: string; /** The drawing has more than a megapixel. */ large?: boolean; /** What stands in front. */ front?: string; done?: (label: string) => boolean }): number {
  return priceOf(step, large && (step === "states" || step === "angles") ? "2K" : "1K", step === "drawing" ? [1] : stepCalls(step, behind, front).filter((c) => !done(c.label)).map((c) => c.images));
}

type Call = {
  label: string;
  expectImages: number;
  /** Calls in the same step that work from this one's results. */
  feeds?: string[];
  /** Null when there turns out to be nothing to do, with the reason logged as `skipped`. */
  build: () => Promise<Omit<GenerateRequest, "label" | "size" | "expectImages"> | null>;
  /** Turns the provider's images into files, and returns their paths. */
  save: (images: Rgba[]) => Promise<string[]>;
};

/**
 * Ask about the cost once, then make the unfinished calls: in order, but side by side where one does not feed
 * another. After a failure, calls already open are finished and kept, and no new ones start.
 */
async function perform(run: Run, p: ImageProvider, s: Settings, step: StepName, calls: Call[]): Promise<StepResult> {
  const todo = calls.filter((c) => s.force || !run.isDone(c.label));
  if (!todo.length) {
    await run.log({ event: "reused", step, message: `${step}: already done, reusing it (--force to redo)` });
    return "done";
  }
  const images = todo.reduce((n, c) => n + c.expectImages, 0);
  const usd = p.name === "agent" ? null : priceOf(step, s.size, todo.map((c) => c.expectImages));
  const later = (await run.markers()).filter((m) => m.outputs.length && DEPENDENTS[step].includes(m.step as StepName));
  const discards = later.length
    ? `. This also discards ${later.length} finished result(s) from ${[...new Set(later.map((m) => m.step))].join(", ")}, to be made again`
    : "";
  if (!(await run.confirm(usd, `${step}: ${todo.length} call(s), about ${images} image(s) at ${s.size}${discards}`, s.yes))) return "declined";

  let failure: Error | undefined;
  const one = async ({ label, expectImages, feeds = [], build, save }: Call): Promise<void> => {
    if (failure) return;
    try {
      const request = await build();
      let images: Rgba[] = [];
      if (request) {
        const full = { ...request, label, size: s.size, expectImages };
        const key = requestKey(full);
        let files = s.force ? null : await run.paidFor(label, key);
        if (!files) {
          const result = await p.generate(full);
          files = result.files;
          await run.markPaid(label, key, await run.writeRaw(label, files));
          await run.ledger.record({ label, provider: p.name, images: files.length, costUsd: result.costUsd, at: new Date().toISOString(), tokens: result.tokens });
        }
        images = await decodeAll(run, label, files);
      }
      // Old results go only now that their replacement is in hand.
      const stale = request || run.isDone(label) ? DEPENDENTS[step] : [];
      await run.reset((m) => m.label === label || feeds.includes(m.label) || stale.includes(m.step as StepName));
      const outputs = request ? await save(images) : [];
      if (request) await run.log({ event: "finished", label, images: images.length, message: `${label}: ${images.length} image(s)` });
      await run.markDone({ step, label, outputs });
    } catch (e) {
      const reason = (e as Error).message;
      await run.log({ event: "failed", warn: true, label, reason });
      failure ??= new Error(`Step "${step}" stopped at ${label}: ${reason}`, { cause: e });
    }
  };
  const waiting = [...todo];
  const open = new Map<string, Promise<void>>();
  while (waiting.length || open.size) {
    const blocked = (c: Call) => [...waiting, ...todo.filter((t) => open.has(t.label))].some((t) => t !== c && t.feeds?.includes(c.label));
    let next: number;
    while (open.size < (s.parallel ?? 1) && (next = waiting.findIndex((c) => !blocked(c))) >= 0) {
      const [call] = waiting.splice(next, 1);
      open.set(call.label, one(call).finally(() => open.delete(call.label)));
    }
    await Promise.race(open.values());
  }
  if (failure) throw failure;
  return "done";
}

function requestKey(req: GenerateRequest): string {
  const { images, ...rest } = req;
  const hash = createHash("sha256").update(JSON.stringify(rest));
  for (const { role, png } of images) hash.update(`${role}:${png.width}x${png.height}`).update(png.data);
  return hash.digest("hex");
}

/** Decode an answer, putting a blank in place of a damaged image so the others keep their order. */
async function decodeAll(run: Run, label: string, files: Buffer[]): Promise<Rgba[]> {
  const images = await Promise.all(files.map((f) => decodeImage(f).catch(() => null)));
  const good = images.find((i) => i);
  if (!good) {
    await run.forgetPaid(label);
    throw new Error("Google sent something that cannot be read as a picture. Try again to ask for a new one.");
  }
  for (const [index, img] of images.entries())
    if (!img) await run.log({ event: "unreadable_image", warn: true, label, index, message: `${label}: image ${index} is damaged and was left blank; the file is in raw/` });
  return images.map((i) => i ?? emptyCanvas(good.width, good.height));
}

const px = (n: number, canvas: { width: number; height: number }) => Math.max(1, Math.round((n * Math.max(canvas.width, canvas.height)) / 1200));

async function sheetOf(run: Run): Promise<Rgba> {
  if (!run.has("sheet.png")) throw new Error("This run has no sheet yet. Run the sheet step first.");
  return run.read("sheet.png");
}

/** Refit an image that did not come back at canvas size. */
async function toCanvas(run: Run, canvas: Rgba, img: Rgba, label: string, part: string): Promise<Rgba> {
  if (img.width === canvas.width && img.height === canvas.height) return img;
  const got = `${img.width}x${img.height}`, want = `${canvas.width}x${canvas.height}`;
  await run.log({ event: "framing_mismatch", warn: true, label, part, got, want, message: `${label}: ${part} came back ${got} instead of ${want}; stretched to fit` });
  return resizeTo(img, canvas.width, canvas.height);
}

const latest = (run: Run, part: string) => (run.has(`filled/${part}.png`) ? `filled/${part}.png` : `parts/${part}.png`);

/** The part's visible area, or null when it is missing or blank. */
async function areaOf(run: Run, part: string): Promise<Mask | null> {
  const file = latest(run, part);
  if (!run.has(file)) return null;
  const m = maskFromAlpha(await run.read(file));
  return maskArea(m) ? m : null;
}

/** Save a part, plus its left and right halves when it comes in pairs. */
async function writePart(run: Run, folder: "parts" | "filled", part: string, img: Rgba): Promise<string[]> {
  const outputs = [`${folder}/${part}.png`];
  await run.write(outputs[0], img);
  if (!PAIRED.includes(part) || !maskArea(maskFromAlpha(img))) return outputs;
  const sides = splitLeftRight(img);
  if (!sides) {
    await run.log({ event: "not_a_pair", warn: true, part, message: `${part}: could not be told apart into left and right` });
    return outputs;
  }
  for (const side of ["left", "right"] as const) {
    outputs.push(`sides/${part}_img_${side}.png`);
    await run.write(outputs.at(-1)!, sides[side]);
  }
  return outputs;
}

const references = (refs: Rgba[]) => Promise.all(refs.map(async (r) => ({ role: "reference" as const, png: await normalizeForUpload(r) })));

async function warnIfOpaque(run: Run, label: string, img: Rgba): Promise<void> {
  if (maskArea(maskFromAlpha(img, 250)) === img.width * img.height)
    await run.log({ event: "opaque_layer", warn: true, label, part: "sheet", message: `${label}: the background is not transparent` });
}

/** Try number `n` at the flat drawing, from the references alone or as a change to an earlier one. Every try is kept. */
export function stepDrawing(run: Run, p: ImageProvider, s: Settings, n: number, prompt: string, refs: Rgba[], from?: Rgba): Promise<StepResult> {
  const label = `drawing-${n}`;
  return perform(run, p, s, "drawing", [{
    label,
    expectImages: 1,
    build: async () => ({
      kind: from ? "edit" : "generate", prompt, aspectRatio: "3:4", transparent: true,
      images: [...(from ? [{ role: "base" as const, png: from }] : []), ...(await references(refs))],
    }),
    save: async ([img]) => {
      await warnIfOpaque(run, label, img);
      await run.write(`drawings/${n}.png`, img);
      return [`drawings/${n}.png`];
    },
  }]);
}

export function stepSheet(run: Run, p: ImageProvider, s: Settings, prompt: string, refs: Rgba[]): Promise<StepResult> {
  return perform(run, p, s, "sheet", [{
    label: "sheet",
    expectImages: 1,
    build: async () => ({
      kind: "generate", prompt: SHEET_PROMPT(prompt), aspectRatio: "3:4", transparent: true,
      images: await references(refs),
    }),
    save: async ([img]) => {
      await warnIfOpaque(run, "sheet", img);
      await run.write("sheet.png", img);
      return ["sheet.png"];
    },
  }]);
}

const SHAPES = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
/** The nearest shape that Google can be asked for. */
export function aspectOf({ width, height }: { width: number; height: number }): string {
  const off = (shape: string) => { const [w, h] = shape.split(":").map(Number); return Math.abs(Math.log((width * h) / (height * w))); };
  return SHAPES.reduce((best, shape) => (off(shape) < off(best) ? shape : best));
}

/** Calls that take a picture apart into layers. */
function splitter(run: Run, canvas: Rgba) {
  return (source: string, label: string, names: string[], subject: string, feeds: string[] = [], describe: Record<string, string> = {}): Call => ({
    label,
    feeds,
    expectImages: names.length,
    build: async () => {
      if (source !== "sheet" && !(await areaOf(run, source))) {
        await run.log({ event: "skipped", warn: true, label, message: `${label}: skipped, ${source} is missing or blank` });
        return null;
      }
      const png = source === "sheet" ? canvas : await run.read(`parts/${source}.png`);
      return { kind: "decompose", prompt: decomposePrompt(names, subject, describe), images: [{ role: "reference", png }], aspectRatio: aspectOf(canvas), transparent: false, thinking: "high" };
    },
    save: async (images) => {
      const { named, extras, missing } = mapLayers(names, images);
      if (missing.length || extras.length)
        await run.log({ event: "layer_count", warn: true, label, got: images.length, want: names.length, missing,
          message: `${label}: asked for ${names.length} layers, got ${images.length}${missing.length ? `; missing ${missing.join(", ")}` : ""}. Names may be shifted, check the report` });
      const outputs: string[] = [];
      for (const [n, img] of extras.entries()) {
        outputs.push(`extras/${label}-extra-${n + 1}.png`);
        await run.write(outputs.at(-1)!, img);
      }
      for (const [part, img] of Object.entries(named)) {
        if (part === "background") continue;
        const visible = maskArea(maskFromAlpha(img));
        if (!visible) await run.log({ event: "empty_layer", warn: true, label, part, message: `${label}: ${part} came back blank` });
        if (visible === img.width * img.height)
          await run.log({ event: "opaque_layer", warn: true, label, part, message: `${label}: ${part} has no transparency` });
        outputs.push(...(await writePart(run, "parts", part, await toCanvas(run, canvas, img, label, part))));
      }
      return outputs;
    },
  });
}

/**
 * `behind` names something drawn behind the body, like "tail", to split off as its own part.
 * `front` names something that stands in front of it all, like "the monitor".
 * `locks` also cuts the front hair into three, which the rig does not use.
 */
export async function stepSplit(run: Run, p: ImageProvider, s: Settings, behind = "", locks = true, front = ""): Promise<StepResult> {
  const canvas = await sheetOf(run);
  const split = splitter(run, canvas);
  return perform(run, p, s, "split", [
    split("sheet", "split-coarse", coarseLayers(front), front ? `an anime character behind ${front}` : "an anime character", ["split-head", "split-eyes", "split-front_hair", "split-body"], front ? besideProp(front) : {}),
    split("head", "split-head", HEAD_LAYERS, "an anime character's head without hair", ["split-eyes"]),
    split("eyes", "split-eyes", EYE_LAYERS, "an anime character's eyes"),
    ...(locks ? [split("front_hair", "split-front_hair", HAIR_LAYERS, "an anime character's front hair")] : []),
    ...(behind ? [split("body", "split-body", BODY_LAYERS, `an anime character's body with ${behind} behind it`, [], {
      behind_body: `the ${behind} only, whole, with everything the body and sleeves were hiding painted in`,
      torso: `the whole body with arms, legs and clothing, without the ${behind}`,
    })] : []),
  ]);
}

/** Take the arms off the body, in pieces that can move. Only for characters that should have moving arms. */
export async function stepArms(run: Run, p: ImageProvider, s: Settings): Promise<StepResult> {
  const canvas = await sheetOf(run);
  return perform(run, p, s, "arms", [splitter(run, canvas)((await areaOf(run, "torso")) ? "torso" : "body", ARMS_CALL, ARM_LAYERS, "an anime character's body with both arms hanging down")]);
}

/** Draw one hanging hand in every shape. The open one comes first and is shown with the others, so that they match. */
export async function stepHands(run: Run, p: ImageProvider, s: Settings, hand: Rgba, wrist: [number, number]): Promise<StepResult> {
  const base = await toFrame(hand, handFrame(hand, wrist));
  return perform(run, p, s, "hands", HAND_SHAPES.map((shape): Call => {
    const label = `hand-${shape}`, others = HAND_SHAPES.filter((x) => x !== "open").map((x) => `hand-${x}`);
    return {
      label, expectImages: 1, ...(shape === "open" && { feeds: others }),
      build: async () => ({
        kind: "edit", prompt: handPrompt(shape, shape !== "open"), aspectRatio: "1:1", transparent: true,
        images: [{ role: "base", png: base }, ...(shape === "open" ? [] : [{ role: "reference" as const, png: await run.read("hands/open.png") }])],
      }),
      save: async ([img]) => {
        const got = img.width === FRAME && img.height === FRAME ? img : await resizeTo(img, FRAME, FRAME), full = maskArea(maskFromAlpha(got, 250)) > 0.9 * FRAME * FRAME;
        // Without the background gone there is no hand to use. What was drawn stays in raw/.
        if (shape === "open" && (full || !maskArea(maskFromAlpha(got, 128)))) {
          await run.forgetPaid(label);
          throw new Error("Google sent no usable picture of the open hand, which the others are drawn from. Try again.");
        }
        await run.write(`hands/${shape}.png`, full ? emptyCanvas(FRAME, FRAME) : maskArea(maskFromAlpha(got)) ? joinWrist(base, got) : got);
        return [`hands/${shape}.png`];
      },
    };
  }));
}

/**
 * Nothing can be made without a face. When the split came back without one, forget the call that left it out, so that
 * splitting again asks for it.
 */
export async function requireFace(run: Run): Promise<void> {
  if (await areaOf(run, "face_base")) return;
  const again = (await areaOf(run, "head")) ? ["split-head", "split-eyes"] : null;
  await run.reset((m) => m.step === "split" && (!again || again.includes(m.label)));
  throw new Error("Google left out the face when it split the drawing. Try again to ask for it again.");
}

export async function stepSmalls(run: Run, p: ImageProvider, s: Settings, items: string[]): Promise<StepResult> {
  const canvas = await sheetOf(run);
  if (!items.length) return "done";
  const names: string[] = [];
  for (const [i, item] of items.entries()) {
    const base = `acc_${slug(item, i)}`;
    names.push(names.includes(base) ? `${base}_${i + 1}` : base);
  }
  const label = `smalls-${names.map((n) => n.slice(4)).join("+")}`.slice(0, 120);
  return perform(run, p, s, "smalls", [{
    label,
    expectImages: items.length,
    build: async () => ({ kind: "segment", prompt: segmentPrompt(items), images: [{ role: "reference", png: canvas }], transparent: true }),
    save: async (images) => {
      if (images.length !== items.length)
        await run.log({ event: "layer_count", warn: true, label, got: images.length, want: items.length, message: `${label}: asked for ${items.length} items, got ${images.length}` });
      const outputs: string[] = [];
      for (const [i, img] of images.slice(0, items.length).entries()) {
        const visible = bbox(maskFromAlpha(img));
        if (!visible) {
          await run.log({ event: "empty_layer", warn: true, label, part: names[i], message: `${label}: ${names[i]} came back blank` });
          continue;
        }
        // Cutouts often come back filling the frame, so look all the way down to tiny sizes.
        const long = Math.max(visible.w, visible.h);
        const max = Math.min(1.25, canvas.width / visible.w, canvas.height / visible.h);
        let place: Registered;
        try {
          place = await registerToCanvas(img, canvas, { scales: [Math.min(max, px(24, canvas) / long), max] });
        } catch (e) {
          outputs.push(`extras/${names[i]}-unplaced.png`);
          await run.write(outputs.at(-1)!, img);
          await run.log({ event: "unplaced", warn: true, part: names[i], message: `${names[i]}: could not be placed (${(e as Error).message}); the cutout is under "Other pieces"` });
          continue;
        }
        const weak = place.score < 0.8 || place.plain;
        await run.log({ event: "registered", warn: weak, part: names[i], score: place.score, scale: place.scale, x: place.x, y: place.y,
          message: `${names[i]}: placed with match score ${place.score.toFixed(2)}${place.score < 0.8 ? ", probably wrong" : place.plain ? ". It is nearly one flat colour, so check its size and position" : ""}` });
        outputs.push(`parts/${names[i]}.png`);
        await run.write(outputs.at(-1)!, await placeOnCanvas(img, place, canvas.width, canvas.height));
      }
      return outputs;
    },
  }]);
}

/** The head without its ears, which are not part of the face skin. */
const skinOf = (head: Mask, ears: Mask | null): Mask => (ears ? subtract(head, ears) : head);

/** Keep the original outside the mask, whatever the model did there, and report if it strayed. */
async function editedInside(run: Run, label: string, before: Rgba, edited: Rgba, mask: Mask): Promise<Rgba> {
  const after = await toCanvas(run, before, edited, label, "edit");
  const data = new Uint8Array(before.data);
  let outside = 0, moved = 0;
  for (let i = 0; i < mask.data.length; i++) {
    const at = i * 4;
    if (mask.data[i]) {
      data.set(after.data.subarray(at, at + 4), at);
      continue;
    }
    outside++;
    const a = before.data[at + 3], b = after.data[at + 3];
    let diff = Math.abs(a - b);
    for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(before.data[at + c] * a - after.data[at + c] * b) / 255);
    if (diff > 24) moved++;
  }
  const percent = outside ? (100 * moved) / outside : 0;
  if (percent > 0.5)
    await run.log({ event: "mask_drift", warn: true, label, percent, message: `${label}: ${percent.toFixed(1)}% of the area outside the mask changed; the original was kept there` });
  return { ...before, data };
}

export async function stepFill(run: Run, p: ImageProvider, s: Settings): Promise<StepResult> {
  const canvas = await sheetOf(run);
  const { width, height } = canvas;
  const grow = (m: Mask, n: number) => dilate(m, px(n, canvas));

  /**
   * Where each part may have been covered by others: `mask` is the area to paint, `core` the area that has to
   * be there. When the model already painted the core, there is nothing to do.
   */
  type Hidden = { mask: Mask; core: Mask };
  const hidden: Record<string, (own: Mask) => Promise<Hidden | null>> = {
    face_base: async (own) => {
      const hair = await areaOf(run, "front_hair"), head = await areaOf(run, "head");
      return hair && { mask: intersect(grow(hair, 4), grow(head ? union(own, head) : own, 40)), core: intersect(hair, head ? skinOf(head, await areaOf(run, "ears")) : own) };
    },
    back_hair: async (own) => {
      const head = await areaOf(run, "head"), body = await areaOf(run, "body");
      const b = body && bbox(body)!;
      const o = bbox(own)!;
      // Only long hair hangs behind the shoulders. Short hair may just touch them.
      const long = !!b && o.y + o.h - b.y > 0.15 * o.h;
      const shoulders = body && b && long ? intersect(body, maskFromBox(width, height, { ...b, h: b.h / 3 })) : null;
      const cover = head && shoulders ? union(head, shoulders) : (head ?? shoulders);
      const reach = maskFromBox(width, height, o);
      return cover && { mask: intersect(grow(cover, 4), reach), core: intersect(cover, reach) };
    },
    neck: async (own) => {
      const head = await areaOf(run, "head");
      if (!head) return null;
      const h = bbox(head)!, n = bbox(own)!, pad = px(4, canvas), chin = h.y + h.h;
      // The part may widen into the shoulders, so go by its width at the top.
      const column = bbox(intersect(own, maskFromBox(width, height, { ...n, h: Math.max(1, n.h * 0.2) })))!;
      const underChin = { x: column.x - pad, y: chin - h.h * 0.3, w: column.w + 2 * pad, h: h.h * 0.3 + pad };
      return {
        mask: intersect(grow(head, 4), maskFromBox(width, height, underChin)),
        core: maskFromBox(width, height, { x: column.x, y: chin - h.h * 0.1, w: column.w, h: h.h * 0.1 }),
      };
    },
    eye_whites: async () => {
      // Irises are drawn whole, so in a half-closed eye they reach past the lids. Stay inside the visible eye.
      const irises = await areaOf(run, "irises"), eyes = await areaOf(run, "eyes"), lashes = await areaOf(run, "lashes");
      if (!irises || !eyes) return null;
      const seen = intersect(irises, eyes);
      return { mask: intersect(grow(irises, 4), eyes), core: lashes ? subtract(seen, lashes) : seen };
    },
  };

  return perform(run, p, s, "fill", Object.keys(hidden).map((part): Call => {
    const label = `fill-${part}`;
    let before: Rgba, mask: Mask;
    return {
      label,
      expectImages: 1,
      build: async () => {
        const own = await areaOf(run, part);
        const found = own && (await hidden[part](own));
        const skip = !own ? "the part is missing or blank" : !found || !maskArea(found.mask) || !maskArea(found.core) ? "nothing was covering it"
          : maskArea(intersect(own, found.core)) >= 0.9 * maskArea(found.core) ? "already complete" : null;
        if (!found || skip) {
          await run.log({ event: "skipped", label, message: `${label}: ${skip}, skipped` });
          return null;
        }
        before = await run.read(`parts/${part}.png`);
        mask = found.mask;
        await run.write(`masks/${label}.png`, mask);
        // Google refuses masks on see-through pictures, so ask for a plain edit and apply the mask to the answer.
        return { kind: "edit", prompt: FILL_PROMPTS[part], images: [{ role: "reference", png: before }], transparent: true };
      },
      save: async ([img]) => writePart(run, "filled", part, await editedInside(run, label, before, img, mask)),
    };
  }));
}

/** `inside` is what shows in an open mouth, such as fangs. */
export async function stepStates(run: Run, p: ImageProvider, s: Settings, inside = "", posed = false): Promise<StepResult> {
  const canvas = await sheetOf(run);
  if (!(await areaOf(run, "face_base"))) {
    await run.log({ event: "skipped", warn: true, label: "states", message: "states: skipped, the split returned no face_base" });
    return "done";
  }
  const layers: Rgba[] = [];
  for (const part of ["face_base", "ears", "eyes", "brows", "mouth_nose"]) if (await areaOf(run, part)) layers.push(await run.read(latest(run, part)));
  const face = composite(layers);
  const base = flatten(face, [255, 255, 255]), inFace = maskFromAlpha(face);

  const eyes = await areaOf(run, "eyes"), mouth = await areaOf(run, "mouth_nose");
  const m = mouth && bbox(mouth)!;
  const masks = {
    eyes: eyes && dilate(eyes, px(12, canvas)),
    // Extra room below, because an open mouth drops the jaw.
    mouth: m && dilate(maskFromBox(canvas.width, canvas.height, { ...m, y: m.y + m.h / 2, h: m.h / 2 + px(60, canvas) }), px(24, canvas)),
  };
  for (const [part, mask] of Object.entries(masks)) if (mask) await run.write(`masks/state-${part}.png`, mask);
  const state = (part: "eyes" | "mouth", name: string): Call => {
    const label = `state-${part}-${name}`, mask = masks[part];
    return {
      label,
      expectImages: 1,
      build: async () => {
        if (!mask) {
          await run.log({ event: "skipped", label, message: `${label}: there is no ${part} part, skipped` });
          return null;
        }
        return { kind: "masked_edit", prompt: statePrompt(part, name, inside, posed), images: [{ role: "base", png: base }, { role: "mask", png: mask }], transparent: false };
      },
      save: async ([img]) => {
        const out = `states/${part}-${name}.png`;
        await run.write(out, applyMask(await editedInside(run, label, base, img, mask!), intersect(mask!, inFace)));
        return [out];
      },
    };
  };
  return perform(run, p, s, "states", [...EYE_STATES.map((n) => state("eyes", n)), ...MOUTH_STATES.map((n) => state("mouth", n))]);
}

/** Draw the head turned to each side and looking up and down. The rig follows these drawings when the head moves. */
export async function stepAngles(run: Run, p: ImageProvider, s: Settings, refs: Rgba[], screen?: "left" | "right"): Promise<StepResult> {
  const canvas = await sheetOf(run), { width, height } = canvas;
  const areas = (await Promise.all(["head", "back_hair", "front_hair", "ears"].map((part) => areaOf(run, part)))).filter((m) => m !== null);
  if (!areas.length) {
    await run.log({ event: "skipped", warn: true, label: "angles", message: "angles: skipped, there is no split head to turn" });
    return "done";
  }
  // Room above and beside the head to turn into, but hardly any below, where the clothes begin.
  const head = bbox(areas.reduce(union))!, side = px(70, canvas), x = Math.max(0, head.x - side);
  const mask = maskFromBox(width, height, { x, y: 0, w: Math.min(width, head.x + head.w + side) - x, h: Math.min(height, head.y + head.h + px(6, canvas)) });
  const base = flatten(canvas, [255, 255, 255]);
  await run.write("masks/angles.png", mask);
  return perform(run, p, s, "angles", (["left", "right", "up", "down"] as const).map((turn): Call => ({
    label: `angle-${turn}`,
    expectImages: 1,
    build: async () => ({
      kind: "masked_edit", prompt: anglePrompt(turn, refs.length > 0, screen), transparent: false,
      images: [{ role: "base", png: base }, { role: "mask", png: mask }, ...(await references(refs))],
    }),
    save: async ([img]) => {
      const out = `angles/${turn}.png`;
      await run.write(out, await editedInside(run, `angle-${turn}`, base, img, mask));
      return [out];
    },
  })));
}
