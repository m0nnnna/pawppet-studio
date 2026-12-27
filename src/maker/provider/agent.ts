import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { saveRgba } from "../../images.ts";
import { ProviderError, type GenerateRequest, type GenerateResult, type ImageProvider } from "./types.ts";

type Done = { ok: boolean; error?: string };

/**
 * Hands each generation to an outside agent as a folder of files, and waits for
 * the images to come back. Layout: pending/<id>, done/<id>, archive/<id>-<time>.
 */
export class AgentJobProvider implements ImageProvider {
  readonly name = "agent";
  private dir: string;
  private timeoutMs: number;
  private pollMs: number;

  constructor(jobsDir: string, opts: { timeoutMs?: number; pollMs?: number } = {}) {
    this.dir = resolve(jobsDir);
    this.timeoutMs = opts.timeoutMs ?? 1_800_000;
    this.pollMs = opts.pollMs ?? 1000;
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const id = jobId(req);
    const deadline = Date.now() + this.timeoutMs;
    let done = await this.readDone(id);
    if (!done) {
      await this.writeJob(id, req);
      console.log(`  waiting for an agent: ${join(this.dir, "pending", id, "job.json")}`);
    }
    while (!done) {
      if (Date.now() >= deadline)
        throw new ProviderError("timeout", `No agent answered job ${id}. It is still in ${join(this.dir, "pending")}; run the same command again to pick up the answer.`);
      await new Promise((r) => setTimeout(r, this.pollMs));
      done = await this.readDone(id);
    }
    try {
      if (!done.ok) throw new ProviderError("other", `The agent could not do job ${id}: ${done.error ?? "no reason given"}`);
      const folder = join(this.dir, "done", id);
      const files = (await readdir(folder)).filter((f) => /^out-\d+\.png$/i.test(f)).sort((a, b) => index(a) - index(b));
      if (!files.length) throw new ProviderError("other", `The agent finished job ${id} but left no images (expected out-0.png)`);
      return { files: await Promise.all(files.map((f) => readFile(join(folder, f)))), costUsd: null };
    } finally {
      await this.archive(id);
    }
  }

  private async writeJob(id: string, req: GenerateRequest) {
    const folder = join(this.dir, "pending", id);
    await mkdir(folder, { recursive: true });
    const inputs = await Promise.all(
      req.images.map(async ({ role, png }, n) => {
        const file = `input-${n}-${role}.png`;
        await saveRgba(png, join(folder, file));
        return { file, role };
      }),
    );
    const { label, kind, prompt, size, aspectRatio, transparent, expectImages } = req;
    const doneDir = join(this.dir, "done", id);
    const job = { jobId: id, label, kind, prompt, inputs, size, aspectRatio, transparent, expectImages, instructions: instructions(req, doneDir) };
    // Written last and moved into place, so a job.json that exists is always complete.
    await writeFile(join(folder, "job.json.tmp"), JSON.stringify(job, null, 2));
    await rename(join(folder, "job.json.tmp"), join(folder, "job.json"));
  }

  /** Null until done.json exists and is fully written. */
  private async readDone(id: string): Promise<Done | null> {
    try {
      return JSON.parse(await readFile(join(this.dir, "done", id, "done.json"), "utf8"));
    } catch {
      return null;
    }
  }

  private async archive(id: string) {
    const target = join(this.dir, "archive", `${id}-${Date.now()}`);
    await mkdir(join(this.dir, "archive"), { recursive: true });
    await rename(join(this.dir, "done", id), target);
    await rename(join(this.dir, "pending", id), join(target, "job")).catch(() => {});
  }
}

const index = (file: string) => Number(file.match(/\d+/)![0]);

function jobId(req: GenerateRequest): string {
  const hash = createHash("sha256");
  const { images, ...rest } = req;
  hash.update(JSON.stringify(rest));
  for (const { role, png } of images) hash.update(`${role}:${png.width}x${png.height}`).update(png.data);
  return `${req.label}-${hash.digest("hex").slice(0, 10)}`;
}

function instructions(req: GenerateRequest, doneDir: string): string {
  const lines = [`Use your image tool (Nano Banana 3 if you have it) to carry out "prompt" and make ${req.expectImages} image(s).`];
  if (req.kind === "generate" && req.images.length) lines.push("The reference images show the character to draw.");
  if (req.kind === "masked_edit")
    lines.push("Edit the base image. In the mask image, white marks the only area you may change; everything under black must stay exactly as it is. Keep the same width, height and framing.");
  if (req.kind === "edit") lines.push("Edit the input image. Keep the same width, height and framing.");
  if (req.kind === "decompose")
    lines.push("Split the input image into separate full-size layers, one PNG per layer, back to front in the order the prompt lists. Every layer keeps the full width, height and framing of the input image.");
  if (req.kind === "segment") lines.push("Cut each listed item out of the input image as its own PNG, in the order listed.");
  lines.push(
    `Size: ${req.size}${req.aspectRatio ? `, aspect ratio ${req.aspectRatio}` : ""}.`,
    req.transparent ? "The background must be truly transparent, not white and not a drawn checkerboard." : "Areas outside each layer's own content must be transparent.",
    `Save the results as real PNG files named out-0.png, out-1.png and so on, in order, in ${doneDir} (create the folder).`,
    'When every image is saved, write done.json in that same folder containing {"ok": true}.',
    'If you cannot do it, for example because your image tool cannot take a mask, do not fake it: write done.json containing {"ok": false, "error": "<why>"}.',
  );
  return lines.join("\n");
}
