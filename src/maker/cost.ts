import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeWhole } from "../files.ts";
import type { GenerateRequest, ImageSize, Tokens } from "./provider/types.ts";

/** Standard Gemini API prices per output image, December 2026. */
export const PRICE_PER_IMAGE: Record<ImageSize, number> = { "1K": 0.0336, "2K": 0.0504 };

/** Editing a picture of more pixels than this gives back one that Google charges like a 2K picture. */
export const LARGE = 1024 * 1024;

/** Standard prices per million tokens, December 2026. */
export const PRICE_PER_MILLION = { input: 1.5, text: 7.5, image: 30 };

export const estimateUsd = (reqs: Pick<GenerateRequest, "size" | "expectImages">[]): number =>
  reqs.reduce((sum, r) => sum + r.expectImages * PRICE_PER_IMAGE[r.size], 0);

export type LedgerEntry = { label: string; provider: string; images: number; costUsd: number | null; at: string; tokens?: Tokens };

/** What Google charged for thinking per call in the first real run: splitting into layers takes far more. */
export const THINKING_USD = { split: 0.105, other: 0.015 };

/** A call that was made and has not been settled. `by` says whose limit it counts for. */
export type OpenCall = { label: string; usd: number; by: string };

/** Record of everything a run cost. */
export class Ledger {
  private path: string;
  private queue: Promise<void> = Promise.resolve();
  constructor(path: string) {
    this.path = path;
  }
  async entries(): Promise<LedgerEntry[]> {
    try {
      return JSON.parse(await readFile(this.path, "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }
  /** Entries are added one after another, since several calls can finish together. */
  record(entry: LedgerEntry): Promise<void> {
    const added = this.queue.then(async () => {
      await writeWhole(this.path, JSON.stringify([...(await this.entries()), entry], null, 2));
      await this.close(entry.label);
    });
    this.queue = added.catch(() => {});
    return added;
  }
  private openDir = () => join(dirname(this.path), "open");
  /** Note a call before it is made. Recording or closing it takes the note away, so what is left was cut off. */
  async open(call: OpenCall): Promise<void> {
    await mkdir(this.openDir(), { recursive: true });
    await writeWhole(join(this.openDir(), `${call.label}.json`), JSON.stringify(call));
  }
  close = (label: string): Promise<void> => rm(join(this.openDir(), `${label}.json`), { force: true });
  async leftOpen(): Promise<OpenCall[]> {
    const names = (await readdir(this.openDir()).catch(() => [])).filter((n) => n.endsWith(".json"));
    return Promise.all(names.map(async (n) => JSON.parse(await readFile(join(this.openDir(), n), "utf8"))));
  }
  async totalUsd(): Promise<number> {
    return (await this.entries()).reduce((sum, e) => sum + (e.costUsd ?? 0), 0);
  }
}
