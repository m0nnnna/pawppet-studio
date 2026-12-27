import type { Mask, Rgba } from "../../images.ts";

export const IMAGE_SIZES = ["1K", "2K"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];
export const PROVIDERS = ["gemini", "agent"] as const;
export type ProviderName = (typeof PROVIDERS)[number];

export type InputImage = { role: "reference" | "base" | "mask"; png: Rgba | Mask };

export type GenerateRequest = {
  kind: "generate" | "edit" | "masked_edit" | "decompose" | "segment";
  prompt: string;
  images: InputImage[];
  size: ImageSize;
  aspectRatio?: string;
  transparent: boolean;
  expectImages: number;
  thinking?: "minimal" | "medium" | "high";
  /** Short file-safe name for this call, used for raw outputs and the ledger. */
  label: string;
};

/**
 * `files` are the image files exactly as they came back, so a paid answer can be saved before anything can go
 * wrong with it. `costUsd` is null when the images came out of an agent's own quota.
 */
export type GenerateResult = { files: Buffer[]; text?: string; costUsd: number | null; tokens?: Tokens };
export type Tokens = { input: number; thought: number; output: number };

export interface ImageProvider {
  name: ProviderName;
  generate(req: GenerateRequest): Promise<GenerateResult>;
}

export type ProviderErrorCode = "quota" | "timeout" | "invalid" | "auth" | "other";

export class ProviderError extends Error {
  code: ProviderErrorCode;
  /** What the failed call still cost, when that is known. */
  costUsd?: number;
  constructor(code: ProviderErrorCode, message: string, costUsd?: number) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.costUsd = costUsd;
  }
}
