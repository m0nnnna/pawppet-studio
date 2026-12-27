import { pathToFileURL } from "node:url";
import { GoogleGenAI } from "@google/genai";
import { PRICE_PER_IMAGE, PRICE_PER_MILLION } from "../cost.ts";
import { clearHidden, isMask, maskFromAlpha, maskArea, toPngBase64 } from "../../images.ts";
import { ProviderError, type GenerateRequest, type GenerateResult, type ImageProvider } from "./types.ts";

export const TIMEOUT_MS = 300_000;

type Block = { type?: string; text?: string; data?: string };
type Usage = {
  total_input_tokens?: number;
  total_thought_tokens?: number;
  total_output_tokens?: number;
  output_tokens_by_modality?: { modality?: string; tokens?: number }[];
};
export type Reply = { usage?: Usage; steps?: { type?: string; content?: Block[] }[]; output_image?: Block; output_text?: string };
export type Client = { interactions: { create(body: object, options?: object): Promise<unknown> } };

export async function buildInteraction(req: GenerateRequest, model: string) {
  const base = req.images.find((i) => i.role === "base")?.png;
  const mask = req.images.find((i) => i.role === "mask")?.png;
  if (req.kind === "masked_edit") {
    if (!base || !mask || !isMask(mask)) throw new ProviderError("invalid", "A masked edit needs a base image and a mask");
    if (base.width !== mask.width || base.height !== mask.height)
      throw new ProviderError("invalid", `Mask is ${mask.width}x${mask.height} but the image is ${base.width}x${base.height}`);
    if (maskArea(maskFromAlpha(base, 254)) < base.width * base.height)
      throw new ProviderError("invalid", "Google does not accept a mask on a picture with see-through areas");
    if (!maskArea(mask)) throw new ProviderError("invalid", "The mask is empty, so there is nothing to change");
  }
  const images = await Promise.all(
    req.images.map(async ({ role, png }) => ({
      type: "image" as const,
      mime_type: "image/png" as const,
      data: await toPngBase64(isMask(png) ? png : clearHidden(png)),
      ...(req.kind === "masked_edit" && role !== "reference" && {
        annotations: [{ type: "image_metadata" as const, reference_type: role === "base" ? "base_image" : "mask" }],
      }),
    })),
  );
  const text = { type: "text" as const, text: req.prompt };
  return {
    model,
    store: false, // keep the owner's art out of Google's saved interactions
    input: req.kind === "generate" ? [text, ...images] : [...images, text],
    response_modalities: ["text", "image"],
    response_format: {
      type: "image" as const,
      mime_type: "image/png" as const,
      image_size: req.size,
      ...(req.aspectRatio && { aspect_ratio: req.aspectRatio }),
      ...(req.transparent && { background: "transparent" }),
    },
    ...(req.thinking && { generation_config: { thinking_level: req.thinking } }),
  };
}

const outputBlocks = (reply: Reply): Block[] =>
  (reply.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []);

export async function parseInteractionFiles(resp: unknown): Promise<Buffer[]> {
  const reply = resp as Reply;
  let data = outputBlocks(reply).filter((b) => b.type === "image" && b.data).map((b) => b.data!);
  if (!data.length && reply.output_image?.data) data = [reply.output_image.data];
  return data.map((d) => Buffer.from(d, "base64"));
}

/** What Google will charge, from its own token counts when it gives them. */
function priceOf(usage: Usage | undefined, images: number, size: GenerateRequest["size"]) {
  if (usage?.total_input_tokens === undefined) return { costUsd: images * PRICE_PER_IMAGE[size] };
  const input = usage.total_input_tokens, thought = usage.total_thought_tokens ?? 0, output = usage.total_output_tokens ?? 0;
  const image = usage.output_tokens_by_modality?.find((m) => m.modality === "image")?.tokens ?? (images ? undefined : 0);
  const drawn = image === undefined ? images * PRICE_PER_IMAGE[size] : (image * PRICE_PER_MILLION.image) / 1e6;
  const words = image === undefined ? thought : thought + output - image;
  return { costUsd: (input * PRICE_PER_MILLION.input + words * PRICE_PER_MILLION.text) / 1e6 + drawn, tokens: { input, thought, output } };
}

/** Google's reason in plain words, never with the key in it. */
export function explain(e: unknown, apiKey: string): ProviderError {
  const err = e as { status?: number; statusCode?: number; name?: string; message?: string };
  const status = err.status ?? err.statusCode;
  const detail = String(err.message ?? e).replaceAll(apiKey, "[key]");
  if (status === 429) return new ProviderError("quota", "Gemini quota exhausted; use a pay-as-you-go key or the agent provider");
  if (status === 401 || status === 403) return new ProviderError("auth", `Google refused the API key: ${detail}`);
  if (status === 400) return new ProviderError("invalid", `Google rejected the request: ${detail}`);
  if (status === 504 || /timeout|abort/i.test(err.name ?? "") || /timed? ?out/i.test(detail))
    return new ProviderError("timeout", `No answer from Gemini within ${TIMEOUT_MS / 1000} s: ${detail}`);
  return new ProviderError("other", `Gemini call failed: ${detail}`);
}

export const outputText = (reply: Reply): string | undefined =>
  outputBlocks(reply).filter((b) => b.type === "text").map((b) => b.text).join("\n") || reply.output_text;

export const geminiClient = (apiKey: string): Client =>
  new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta", timeout: TIMEOUT_MS } }) as unknown as Client;

export class GeminiProvider implements ImageProvider {
  readonly name = "gemini";
  private apiKey: string;
  private model: string;
  private client: Client;

  constructor(apiKey: string, model: string, client?: Client) {
    this.apiKey = apiKey;
    this.model = model;
    this.client = client ?? geminiClient(apiKey);
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const body = await buildInteraction(req, this.model);
    let reply: Reply;
    try {
      // A timed-out call may still be billed, so repeating one is left to the owner.
      reply = (await this.client.interactions.create(body, { timeout: TIMEOUT_MS, maxRetries: 0 })) as Reply;
    } catch (e) {
      throw explain(e, this.apiKey);
    }
    const files = await parseInteractionFiles(reply);
    const text = outputText(reply);
    if (!files.length) throw new ProviderError("other", `The model returned no image${text ? `. It said: ${text}` : ""}`, reply.usage && priceOf(reply.usage, 0, req.size).costUsd);
    return { files, text, ...priceOf(reply.usage, files.length, req.size) };
  }
}

// `npx tsx src/maker/provider/gemini.ts --smoke` makes one paid 1K image to prove the key and request work.
if (process.argv[2] === "--smoke" && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadSettings } = await import("../config.ts");
  const { decodeImage, saveRgba } = await import("../../images.ts");
  const s = loadSettings({}, process.env);
  const { files, costUsd } = await new GeminiProvider(s.apiKey!, s.model).generate({
    kind: "generate", prompt: "A simple red ribbon bow, flat anime style, isolated.", images: [], size: "1K",
    aspectRatio: "1:1", transparent: true, expectImages: 1, label: "smoke",
  });
  const image = await decodeImage(files[0]);
  await saveRgba(image, "out/smoke.png");
  let clear = 0;
  for (let i = 3; i < image.data.length; i += 4) if (!image.data[i]) clear++;
  console.log(`out/smoke.png: ${image.width}x${image.height}, ${Math.round((400 * clear) / image.data.length)}% transparent, about $${costUsd}`);
}
