import { expect, test } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSettings } from "../../src/maker/config.ts";

const empty = () => mkdtemp(join(tmpdir(), "vts-"));

test("Gemini without a key is refused up front", async () => {
  const dir = await empty();
  expect(() => loadSettings({}, {}, dir)).toThrow(/GEMINI_API_KEY is not set/);
});

test("the agent provider needs no key and uses the defaults", async () => {
  expect(loadSettings({ provider: "agent" }, {}, await empty())).toMatchObject({
    provider: "agent", size: "1K", model: "gemini-nano-banana-3", outDir: "out", jobsDir: "jobs", textModel: "gemini-3.8-flash", agentTimeoutMs: 1_800_000, yes: false, force: false,
  });
});

test("reads the key and model from .env, with real environment variables winning", async () => {
  const dir = await empty();
  await writeFile(join(dir, ".env"), '# comment\nGEMINI_API_KEY="from-file"\nVTS_IMAGE_MODEL=other-model\n');
  expect(loadSettings({}, {}, dir)).toMatchObject({ apiKey: "from-file", model: "other-model" });
  expect(loadSettings({}, { GEMINI_API_KEY: "from-env" }, dir).apiKey).toBe("from-env");
});

test("rejects options it does not support", async () => {
  const dir = await empty();
  expect(() => loadSettings({ provider: "agent", size: "4K" }, {}, dir)).toThrow(/1K, 2K/);
  expect(() => loadSettings({ provider: "magic" }, {}, dir)).toThrow(/gemini, agent/);
  expect(() => loadSettings({ provider: "agent", "agent-timeout": "soon" }, {}, dir)).toThrow(/agent-timeout/);
});
