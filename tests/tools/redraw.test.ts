import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { redraw } from "../../tools/redraw.ts";
import { pictureFile, PretendProvider } from "../studio/pretend.ts";

let dir: string, google: PretendProvider, said: string[];
const ask = (name: string, ...more: string[]) => redraw([join(dir, "draw"), name, "--base", join(dir, "base.png"), "--prompt", join(dir, "words.txt"), ...more], () => google, (line) => said.push(line));
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "vts-redraw-")); google = new PretendProvider(); google.costUsd = 0.06; said = [];
  await writeFile(join(dir, "base.png"), await pictureFile());
  await writeFile(join(dir, "words.txt"), "Draw it sharp.\n");
});

test("one drawing is saved with what it cost, and stays under the limit", async () => {
  await ask("hat-1", "--limit", "0.15");
  expect((await readFile(join(dir, "draw/hat-1.png"))).length).toBeGreaterThan(100);
  expect(said.at(-1)).toMatch(/\$0\.060 so far/);
  await ask("hat-2", "--limit", "0.15");
  await expect(ask("hat-3", "--limit", "0.15")).rejects.toThrow(/could pass your limit/);
  expect(google.labels()).toEqual(["hat-1", "hat-2"]);
});

test("nothing is asked for without a limit, or twice under one name", async () => {
  await expect(ask("hat-1")).rejects.toThrow(/--limit/);
  await expect(ask("hat-1", "--limit", "0")).rejects.toThrow(/--limit/);
  expect(google.labels()).toEqual([]);
  await ask("hat-1", "--limit", "1");
  await expect(ask("hat-1", "--limit", "1")).rejects.toThrow(/already/);
  expect(google.labels()).toEqual(["hat-1"]);
});

test("a call that failed still counts, because it may have been billed", async () => {
  google.over["hat-1"] = new Error("lost");
  await expect(ask("hat-1", "--limit", "0.10")).rejects.toThrow("lost");
  await expect(ask("hat-2", "--limit", "0.10")).rejects.toThrow(/could pass your limit/);
});
