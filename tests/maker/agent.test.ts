import { beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentJobProvider } from "../../src/maker/provider/agent.ts";
import { fromPngBase64, maskFromBox, saveRgba } from "../../src/images.ts";
import type { GenerateRequest } from "../../src/maker/provider/types.ts";
import { box, rects } from "./helpers.ts";

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];
const image = (c: number[]) => rects(8, 8, [box(0, 0, 8, 8), c]);
const req: GenerateRequest = {
  kind: "masked_edit", prompt: "close the eyes", size: "1K", transparent: true, expectImages: 1, label: "state-eyes-closed",
  images: [{ role: "base", png: image(RED) }, { role: "mask", png: maskFromBox(8, 8, box(0, 0, 4, 4)) }],
};
let jobs: string;
beforeEach(async () => { jobs = await mkdtemp(join(tmpdir(), "vts-jobs-")); });
const ls = (sub: string) => readdir(join(jobs, sub)).catch(() => [] as string[]);
const provider = (timeoutMs = 5000) => new AgentJobProvider(jobs, { timeoutMs, pollMs: 5 });

async function pendingId(): Promise<string> {
  for (let i = 0; i < 400; i++) {
    const [id] = await ls("pending");
    if (id && (await ls(`pending/${id}`)).includes("job.json")) return id;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("no job appeared");
}
async function answer(id: string, done: object, ...images: number[][]) {
  await mkdir(join(jobs, "done", id), { recursive: true });
  for (const [n, c] of images.entries()) await saveRgba(image(c), join(jobs, "done", id, `out-${n}.png`));
  await writeFile(join(jobs, "done", id, "done.json"), JSON.stringify(done));
}

test("writes a job an agent can follow, then returns its images in order", async () => {
  const result = provider().generate(req);
  const id = await pendingId();
  const job = JSON.parse(await readFile(join(jobs, "pending", id, "job.json"), "utf8"));
  expect(job).toMatchObject({ jobId: id, label: req.label, kind: "masked_edit", prompt: req.prompt, expectImages: 1 });
  expect(job.inputs.map((i: { role: string }) => i.role)).toEqual(["base", "mask"]);
  expect(await ls(`pending/${id}`)).toEqual(expect.arrayContaining(job.inputs.map((i: { file: string }) => i.file)));
  expect(job.instructions).toContain("done.json");
  expect(job.instructions).toContain(join(jobs, "done", id));

  await answer(id, { ok: true }, RED, BLUE);
  const r = await result;
  const colours = await Promise.all(r.files.map(async (f) => [...(await fromPngBase64(f.toString("base64"))).data.slice(0, 4)]));
  expect(colours).toEqual([RED, BLUE]);
  expect(r.costUsd).toBeNull();
  expect(await ls("pending")).toEqual([]);
  expect(await ls("done")).toEqual([]);
  expect(await ls("archive")).toHaveLength(1);
});

test("passes on an agent's failure, and asks again next time", async () => {
  const result = provider().generate(req);
  const failure = expect(result).rejects.toMatchObject({ code: "other", message: expect.stringContaining("no image tool") });
  await answer(await pendingId(), { ok: false, error: "no image tool" });
  await failure;
  await expect(provider(50).generate(req)).rejects.toMatchObject({ code: "timeout" });
});

test("an answer without images is a failure", async () => {
  const failure = expect(provider().generate(req)).rejects.toThrow(/no images/);
  await answer(await pendingId(), { ok: true });
  await failure;
});

test("giving up leaves the job open, and a late answer is picked up without asking again", async () => {
  await expect(provider(50).generate(req)).rejects.toMatchObject({ code: "timeout" });
  const [id] = await ls("pending");
  await answer(id, { ok: true }, BLUE);
  expect((await provider(1000).generate(req)).files).toHaveLength(1);
  expect(await ls("pending")).toEqual([]);
});

test("a different request gets a different job", async () => {
  await provider(20).generate(req).catch(() => {});
  await provider(20).generate({ ...req, prompt: "open the eyes" }).catch(() => {});
  expect(await ls("pending")).toHaveLength(2);
});
