import { beforeEach, expect, test } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../../src/maker/cli.ts";
import type { GenerateRequest, ImageProvider } from "../../src/maker/provider/types.ts";
import { saveRgba } from "../../src/images.ts";
import { box, pngFiles, rects } from "./helpers.ts";

const art = rects(48, 64, [box(4, 4, 30, 40), [200, 90, 90, 255]], [box(36, 30, 8, 9), [90, 90, 200, 255]]);
let cwd: string, calls: string[], sizes: string[], said: string[];
const provider: ImageProvider = {
  name: "gemini",
  async generate(r: GenerateRequest) {
    calls.push(r.label);
    sizes.push(r.size);
    return { files: await pngFiles(Array.from({ length: r.expectImages }, () => art)), costUsd: 0 };
  },
};
const cli = (argv: string[], answer = true) =>
  main(argv, { cwd, env: { GEMINI_API_KEY: "k" }, provider, ask: async () => answer, say: (m) => said.push(m) });
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "vts-cli-")); calls = []; sizes = []; said = []; });

test("all runs every step and ends with a report", async () => {
  await cli(["all", "--prompt", "a cat girl", "--accessories", "bow, bell", "--yes"]);
  expect(calls.slice(0, 2)).toEqual(["sheet", "split-coarse"]);
  expect(calls).toContain("smalls-bow+bell");
  expect(calls).toContain("state-mouth-smile");
  expect(calls.slice(-4).sort()).toEqual(["angle-down", "angle-left", "angle-right", "angle-up"]);
  const [id] = await readdir(join(cwd, "out"));
  expect(existsSync(join(cwd, "out", id, "report.html"))).toBe(true);
  expect(said.join("\n")).toContain("report.html");
});

test("rejecting the sheet stops before the split and says how to go on", async () => {
  let n = 0;
  await main(["all", "--prompt", "x"], { cwd, env: { GEMINI_API_KEY: "k" }, provider, ask: async () => ++n === 1, say: (m) => said.push(m) });
  expect(calls).toEqual(["sheet"]);
  expect(said.join("\n")).toMatch(/--run \S+ .*--force|sheet --run/);
});

test("refusing the cost makes no call and leaves no empty run behind", async () => {
  await cli(["sheet", "--prompt", "x"], false);
  expect(calls).toEqual([]);
  expect(await readdir(join(cwd, "out"))).toEqual([]);
});

test("mistakes are caught before a run is created", async () => {
  await expect(cli(["dance"])).rejects.toThrow(/sheet, split, smalls/);
  await expect(cli([])).rejects.toThrow(/sheet, split, smalls/);
  await expect(cli(["all", "--yes"])).rejects.toThrow(/--prompt/);
  await expect(cli(["all", "--ref", "missing.png", "--yes"])).rejects.toThrow(/missing\.png/);
  await expect(cli(["split"])).rejects.toThrow(/--run/);
  expect(existsSync(join(cwd, "out"))).toBe(false);
});

test("a reference image alone is enough, and a run can be continued", async () => {
  await saveRgba(art, join(cwd, "ref.png"));
  await cli(["sheet", "--ref", "ref.png", "--yes"]);
  const [id] = await readdir(join(cwd, "out"));
  await cli(["split", "--run", id, "--yes"]);
  expect(calls.slice(0, 2)).toEqual(["sheet", "split-coarse"]);
  expect([...calls].sort()).toEqual(["sheet", "split-coarse", "split-eyes", "split-front_hair", "split-head"]);
});

test("--behind splits off a tail and is remembered", async () => {
  await cli(["sheet", "--prompt", "x", "--behind", "tail", "--yes"]);
  const [id] = await readdir(join(cwd, "out"));
  await cli(["split", "--run", id, "--yes"]);
  expect(calls).toContain("split-body");
});

test("the report needs no API key", async () => {
  await cli(["sheet", "--prompt", "x", "--yes"]);
  const [id] = await readdir(join(cwd, "out"));
  await main(["report", "--run", id], { cwd, env: {}, say: (m) => said.push(m) });
  expect(existsSync(join(cwd, "out", id, "report.html"))).toBe(true);
});

test("continuing a run remembers its size and accessories", async () => {
  let n = 0;
  await main(["all", "--prompt", "x", "--accessories", "bell", "--size", "2K"],
    { cwd, env: { GEMINI_API_KEY: "k" }, provider, ask: async () => ++n === 1, say: (m) => said.push(m) });
  const [id] = await readdir(join(cwd, "out"));
  await cli(["all", "--run", id, "--yes"]);
  expect(calls).toContain("smalls-bell");
  expect(new Set(sizes)).toEqual(new Set(["2K"]));
});

test("continuing an agent's run stays with the agent, even without an API key", async () => {
  await main(["sheet", "--prompt", "x", "--provider", "agent", "--yes"], { cwd, env: {}, provider, say: () => {} });
  const [id] = await readdir(join(cwd, "out"));
  await main(["split", "--run", id, "--yes"], { cwd, env: {}, provider, say: () => {} });
  expect(calls).toContain("split-coarse");
});

test("2K warns that masked edits at that size are unproven, before asking", async () => {
  await cli(["sheet", "--prompt", "x", "--size", "2K"], false);
  expect(said.join("\n")).toMatch(/2K.*masked edits/s);
  expect(calls).toEqual([]);
});
