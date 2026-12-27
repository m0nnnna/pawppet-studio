/**
 * COSTS MONEY on your own Gemini key, about $0.07 at 1K and $0.09 at 2K. Has one picture redrawn, and never spends more than the limit you give.
 *   npx tsx tools/redraw.ts <out/folder> <name> --base picture.png --prompt words.txt --limit 0.20 [--like example.png] [--shape 1:1] [--size 2K]
 * `--limit` is for everything ever drawn into that folder. The answer is saved as <folder>/<name>.png, and what it cost in <folder>/ledger.json.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { decodeImage, loadRgba, saveRgba } from "../src/images.ts";
import { loadSettings } from "../src/maker/config.ts";
import { Ledger } from "../src/maker/cost.ts";
import { GeminiProvider } from "../src/maker/provider/gemini.ts";
import type { ImageProvider, ImageSize } from "../src/maker/provider/types.ts";

const EACH: Record<ImageSize, number> = { "1K": 0.07, "2K": 0.09 };
const fromKey = (): ImageProvider => {
  const s = loadSettings({}, process.env);
  if (!s.apiKey) throw new Error("There is no Gemini key. Put it in the .env file, as docs/studio.md says");
  return new GeminiProvider(s.apiKey, s.model);
};

export async function redraw(argv: string[], provider: () => ImageProvider = fromKey, say: (line: string) => void = console.log): Promise<void> {
  const { positionals: [dir, name], values } = parseArgs({ args: argv, allowPositionals: true, options: {
    base: { type: "string" }, prompt: { type: "string" }, limit: { type: "string" }, like: { type: "string", multiple: true }, shape: { type: "string", default: "1:1" }, size: { type: "string", default: "1K" } } });
  const limit = Number(values.limit), size = values.size as ImageSize;
  if (!dir || !/^[\w-]+$/.test(name ?? "") || !values.base || !values.prompt) throw new Error("It needs a folder, a name, --base and --prompt");
  if (!values.limit || !(limit > 0)) throw new Error("Say with --limit how many dollars this folder may cost in total, such as --limit 0.20");
  if (!(size in EACH)) throw new Error("--size is 1K or 2K");
  const raw = join(dir, "raw", `${name}.png`);
  if (existsSync(raw)) throw new Error(`${name} is there already. Pick another name for another try`);
  const images = [{ role: "base" as const, png: await loadRgba(values.base) }, ...(await Promise.all((values.like ?? []).map(async (f) => ({ role: "reference" as const, png: await loadRgba(f) }))))];
  const prompt = (await readFile(values.prompt, "utf8")).trim();
  await mkdir(join(dir, "raw"), { recursive: true });
  const ledger = new Ledger(join(dir, "ledger.json")), spent = (await ledger.totalUsd()) + (await ledger.leftOpen()).reduce((sum, o) => sum + o.usd, 0);
  if (spent + EACH[size] > limit + 1e-9) throw new Error(`This folder cost $${spent.toFixed(2)} so far, so another drawing could pass your limit of $${limit.toFixed(2)}`);
  const p = provider();
  await ledger.open({ label: name, usd: EACH[size], by: "person" });
  const r = await p.generate({ kind: "generate", prompt, size, aspectRatio: values.shape, transparent: false, expectImages: 1, thinking: "medium", label: name, images });
  // The answer is paid for, so it is saved before anything else can go wrong.
  await writeFile(raw, r.files[0]);
  await ledger.record({ label: name, provider: p.name, images: r.files.length, costUsd: r.costUsd, at: new Date().toISOString(), tokens: r.tokens });
  const img = await decodeImage(r.files[0]);
  await saveRgba(img, join(dir, `${name}.png`));
  say(`${name}: ${img.width}x${img.height}. This folder cost $${(await ledger.totalUsd()).toFixed(3)} so far.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await redraw(process.argv.slice(2)).catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
