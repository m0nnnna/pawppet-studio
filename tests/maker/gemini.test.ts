import { expect, test } from "vitest";
import { buildInteraction, GeminiProvider, parseInteractionFiles } from "../../src/maker/provider/gemini.ts";
import type { GenerateRequest } from "../../src/maker/provider/types.ts";
import { emptyMask, fromPngBase64, maskFromBox, toPngBase64 } from "../../src/images.ts";
import { box, rects } from "./helpers.ts";

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];
const red = rects(8, 8, [box(0, 0, 8, 8), RED]);
const req = (over: Partial<GenerateRequest> = {}): GenerateRequest => ({
  kind: "generate", prompt: "a cat", images: [], size: "1K", aspectRatio: "3:4", transparent: true, expectImages: 1, label: "sheet", ...over,
});
const client = (create: (body: object, options?: object) => Promise<unknown>) => ({ interactions: { create } });

test("text and reference request", async () => {
  const body = await buildInteraction(req({ images: [{ role: "reference", png: red }] }), "m");
  expect(body).toMatchObject({
    model: "m",
    store: false,
    input: [{ type: "text", text: "a cat" }, { type: "image", mime_type: "image/png", data: await toPngBase64(red) }],
    response_format: { type: "image", mime_type: "image/png", image_size: "1K", aspect_ratio: "3:4", background: "transparent" },
  });
});

test("masked edits label the base image and the mask, with the text last", async () => {
  const mask = maskFromBox(8, 8, box(0, 0, 4, 4));
  const body = await buildInteraction(req({ kind: "masked_edit", images: [{ role: "base", png: red }, { role: "mask", png: mask }] }), "m");
  expect(body.input).toMatchObject([
    { type: "image", annotations: [{ type: "image_metadata", reference_type: "base_image" }] },
    { type: "image", annotations: [{ type: "image_metadata", reference_type: "mask" }] },
    { type: "text", text: "a cat" },
  ]);
  expect(body.response_modalities).toEqual(["text", "image"]);
});

test("decomposition leaves the background setting out and thinks hard", async () => {
  const body = await buildInteraction(req({ kind: "decompose", transparent: false, thinking: "high" }), "m");
  expect(body.response_format).not.toHaveProperty("background");
  expect(body.generation_config).toEqual({ thinking_level: "high" });
});

test("masks the API would reject are refused before paying", async () => {
  const masked = (png: ReturnType<typeof emptyMask>) =>
    buildInteraction(req({ kind: "masked_edit", images: [{ role: "base", png: red }, { role: "mask", png }] }), "m");
  await expect(masked(maskFromBox(4, 4, box(0, 0, 2, 2)))).rejects.toMatchObject({ code: "invalid" });
  await expect(masked(emptyMask(8, 8))).rejects.toMatchObject({ code: "invalid" });
});

test("reads images in order, ignoring thought drafts", async () => {
  const image = async (c: number[]) => ({ type: "image", data: await toPngBase64(rects(2, 2, [box(0, 0, 2, 2), c])) });
  const found = await parseInteractionFiles({
    steps: [
      { type: "thought", content: [await image([0, 255, 0, 255])] },
      { type: "model_output", content: [await image(RED), { type: "text", text: "hi" }, await image(BLUE)] },
    ],
  });
  const colours = await Promise.all(found.map(async (f) => [...(await fromPngBase64(f.toString("base64"))).data.slice(0, 4)]));
  expect(colours).toEqual([RED, BLUE]);
  expect(await parseInteractionFiles({ output_image: await image(RED) })).toHaveLength(1);
});

test("charges for the images that came back", async () => {
  const p = new GeminiProvider("key", "m", client(async () => ({ output_image: { data: await toPngBase64(red) } })));
  const r = await p.generate(req({ size: "2K" }));
  expect(r.files).toHaveLength(1);
  expect(r.costUsd).toBeCloseTo(0.0504);
});

test("a reply without an image is an error that carries the model's words", async () => {
  const p = new GeminiProvider("key", "m", client(async () => ({ steps: [{ type: "model_output", content: [{ type: "text", text: "I can't draw that" }] }] })));
  await expect(p.generate(req())).rejects.toThrow(/I can't draw that/);
});

test.each([
  [{ status: 429, message: "x" }, "quota", /quota exhausted; use a pay-as-you-go key or the agent provider/],
  [{ statusCode: 400, message: "bad mask" }, "invalid", /bad mask/],
  [{ status: 403, message: "x" }, "auth", /API key/],
  [{ name: "TimeoutError", message: "took too long" }, "timeout", /300 s/],
  [{ status: 500, message: "boom" }, "other", /boom/],
])("explains failure %o", async (thrown, code, message) => {
  const p = new GeminiProvider("key", "m", client(async () => { throw Object.assign(new Error(), thrown); }));
  const err = await p.generate(req()).catch((e) => e);
  expect(err).toMatchObject({ code });
  expect(err.message).toMatch(message);
});

test("never repeats the key in an error, and never retries a paid call by itself", async () => {
  let options: object | undefined;
  const p = new GeminiProvider("s3cret", "m", client(async (_b, o) => { options = o; throw new Error("url?key=s3cret failed"); }));
  const err = await p.generate(req()).catch((e) => e);
  expect(err.message).not.toContain("s3cret");
  expect(options).toMatchObject({ maxRetries: 0, timeout: 300_000 });
});

test("hands over a damaged image with the rest, so a paid reply is never thrown away", async () => {
  const good = await toPngBase64(red);
  const p = new GeminiProvider("key", "m", client(async () => ({
    steps: [{ type: "model_output", content: [{ type: "image", data: good }, { type: "image", data: "AAAA" }] }],
  })));
  const r = await p.generate(req({ kind: "decompose" }));
  expect(r.files).toHaveLength(2);
  expect(r.costUsd).toBeCloseTo(0.0672);
});

test("leftover colour under see-through pixels is not sent", async () => {
  const img = rects(4, 1, [box(0, 0, 4, 1), [9, 9, 9, 255]]);
  img.data.set([200, 100, 50, 0], 4);
  const body = await buildInteraction(req({ images: [{ role: "reference", png: img }] }), "m");
  const sent = await fromPngBase64((body.input[1] as { data: string }).data);
  expect([...sent.data.slice(0, 8)]).toEqual([9, 9, 9, 255, 0, 0, 0, 0]);
  expect(img.data[4]).toBe(200);
});

test("the cost counts input and thinking when Google reports them", async () => {
  const usage = {
    total_input_tokens: 100_000, total_thought_tokens: 10_000, total_output_tokens: 1_220,
    output_tokens_by_modality: [{ modality: "image", tokens: 1_120 }, { modality: "text", tokens: 100 }],
  };
  const p = new GeminiProvider("key", "m", client(async () => ({ usage, output_image: { data: await toPngBase64(red) } })));
  // $1.50 per million in, $7.50 per million thinking and text, $30 per million image tokens
  expect((await p.generate(req())).costUsd).toBeCloseTo(0.15 + 0.075 + 0.00075 + 0.0336, 6);
});

test("a mask on a see-through picture is refused before Google does", async () => {
  const holed = rects(8, 8, [box(0, 0, 4, 8), RED]);
  await expect(buildInteraction(req({ kind: "masked_edit", images: [{ role: "base", png: holed }, { role: "mask", png: maskFromBox(8, 8, box(0, 0, 2, 2)) }] }), "m"))
    .rejects.toMatchObject({ code: "invalid" });
});

test("an answer without a picture still says what it cost", async () => {
  const reply = { usage: { total_input_tokens: 1000, total_output_tokens: 100, output_tokens_by_modality: [] }, steps: [{ type: "model_output", content: [{ type: "text", text: "I will not draw this" }] }] };
  await expect(new GeminiProvider("k", "m", client(async () => reply)).generate(req())).rejects.toMatchObject({ message: expect.stringContaining("I will not draw this"), costUsd: (1500 + 750) / 1e6 });
});

test("a picture is only marked as the base when a mask comes with it, since Google refuses it otherwise", async () => {
  const png = { width: 2, height: 2, data: new Uint8Array(16).fill(255) }, mask = { width: 2, height: 2, data: new Uint8Array(4).fill(1) };
  const marks = async (kind: "edit" | "masked_edit") => {
    const images = [{ role: "base" as const, png }, ...(kind === "masked_edit" ? [{ role: "mask" as const, png: mask }] : []), { role: "reference" as const, png }];
    const { input } = await buildInteraction({ kind, prompt: "x", images, size: "1K", transparent: true, expectImages: 1, label: "x" }, "m");
    return (input as { type: string; annotations?: { reference_type: string }[] }[]).filter((i) => i.type === "image").map((i) => i.annotations?.[0].reference_type ?? null);
  };
  expect(await marks("edit")).toEqual([null, null]);
  expect(await marks("masked_edit")).toEqual(["base_image", "mask", null]);
});
