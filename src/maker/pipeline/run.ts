import { existsSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { writeWhole } from "../../files.ts";
import { Ledger } from "../cost.ts";
import { loadRgba, saveRgba, type Mask, type Rgba } from "../../images.ts";

export type RunEvent = { event: string; warn?: boolean; message?: string; [key: string]: unknown };
export type Marker = { step: string; label: string; outputs: string[] };
/** The choices a run was started with, reused when it is continued. Never holds the API key. */
export type RunOptions = { provider?: string; size?: string; prompt?: string; accessories?: string; behind?: string; ref?: string[] };

export function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((done) => {
    rl.on("close", () => done(false));
    rl.question(`${question} [y/N] `, (answer) => {
      done(/^y(es)?$/i.test(answer.trim()));
      rl.close();
    });
  });
}

/** `usd` is null when an agent's own quota pays. */
export async function confirmSpend(usd: number | null, what: string, yes: boolean, ask = askYesNo): Promise<boolean> {
  const price = usd === null ? "using the agent's own quota" : `about $${usd.toFixed(2)}`;
  if (yes) {
    console.log(`${what}: ${price}`);
    return true;
  }
  return ask(`${what}: ${price}. Go ahead?`);
}

/** One character's folder of outputs, with enough bookkeeping to stop and resume. */
export class Run {
  readonly dir: string;
  readonly id: string;
  readonly ledger: Ledger;
  quiet = false;
  confirm: (usd: number | null, what: string, yes: boolean) => Promise<boolean> = confirmSpend;

  private constructor(outDir: string, id: string) {
    this.id = id;
    this.dir = join(outDir, id);
    this.ledger = new Ledger(join(this.dir, "ledger.json"));
  }

  static async open(outDir: string, runId?: string): Promise<Run> {
    if (runId !== undefined) {
      if (!/^[\w-]+$/.test(runId) || !existsSync(join(outDir, runId))) throw new Error(`No run called "${runId}" in ${outDir}/`);
      return new Run(outDir, runId);
    }
    const base = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
    await mkdir(outDir, { recursive: true });
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      try {
        await mkdir(join(outDir, id));
        return new Run(outDir, id);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
  }

  has = (rel: string): boolean => existsSync(join(this.dir, rel));
  read = (rel: string): Promise<Rgba> => loadRgba(join(this.dir, rel));
  write = (rel: string, img: Rgba | Mask): Promise<void> => saveRgba(img, join(this.dir, rel));

  /** Save what the provider sent, never over an earlier (paid) answer. */
  async writeRaw(label: string, files: Buffer[]): Promise<string[]> {
    await mkdir(join(this.dir, "raw"), { recursive: true });
    let prefix = label;
    for (let v = 2; this.has(`raw/${prefix}-0.png`); v++) prefix = `${label}-v${v}`;
    const names = files.map((_, n) => `raw/${prefix}-${n}.png`);
    for (const [n, file] of files.entries()) await writeFile(join(this.dir, names[n]), file);
    return names;
  }

  /** Remember an answer that is paid for but not yet turned into parts. `key` identifies the exact request. */
  async markPaid(label: string, key: string, files: string[]): Promise<void> {
    await mkdir(join(this.dir, "paid"), { recursive: true });
    await writeWhole(join(this.dir, "paid", `${label}.json`), JSON.stringify({ key, files }));
  }
  async paidFor(label: string, key: string): Promise<Buffer[] | null> {
    if (!this.has(`paid/${label}.json`)) return null;
    const paid = JSON.parse(await readFile(join(this.dir, "paid", `${label}.json`), "utf8"));
    return paid.key === key ? Promise.all(paid.files.map((f: string) => readFile(join(this.dir, f)))) : null;
  }

  async options(): Promise<RunOptions> {
    return this.has("options.json") ? JSON.parse(await readFile(join(this.dir, "options.json"), "utf8")) : {};
  }
  saveOptions = (o: RunOptions): Promise<void> => writeFile(join(this.dir, "options.json"), JSON.stringify(o, null, 2));

  /** Forget a paid answer that is of no use, so that the call is made again. */
  forgetPaid = (label: string): Promise<void> => rm(join(this.dir, "paid", `${label}.json`), { force: true });

  async log(event: RunEvent): Promise<void> {
    await appendFile(join(this.dir, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
    if (event.message && !this.quiet) console.log(`  ${event.warn ? "! " : ""}${event.message}`);
  }

  async events(): Promise<RunEvent[]> {
    if (!this.has("log.jsonl")) return [];
    return (await readFile(join(this.dir, "log.jsonl"), "utf8")).split("\n").flatMap((l) => {
      // The last line can be cut off, by a crash or because it is being written right now.
      try { return [JSON.parse(l)]; } catch { return []; }
    });
  }

  isDone = (label: string): boolean => this.has(`done/${label}.json`);

  async markDone(marker: Marker): Promise<void> {
    await mkdir(join(this.dir, "done"), { recursive: true });
    await writeWhole(join(this.dir, "done", `${marker.label}.json`), JSON.stringify(marker));
    await rm(join(this.dir, "paid", `${marker.label}.json`), { force: true });
  }

  async markers(): Promise<Marker[]> {
    // Another call may be writing its marker right now, under a name that ends in .new.
    const files = (await readdir(join(this.dir, "done")).catch(() => [] as string[])).filter((f) => f.endsWith(".json"));
    return Promise.all(files.map(async (f) => JSON.parse(await readFile(join(this.dir, "done", f), "utf8"))));
  }

  /** Forget finished work and delete the files made from it. Raw provider images stay. */
  async reset(match: (m: Marker) => boolean): Promise<void> {
    for (const marker of (await this.markers()).filter(match)) {
      for (const out of marker.outputs) await rm(join(this.dir, out), { force: true });
      await rm(join(this.dir, "done", `${marker.label}.json`));
    }
  }
}
