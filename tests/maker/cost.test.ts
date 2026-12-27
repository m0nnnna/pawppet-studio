import { expect, test } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimateUsd, Ledger } from "../../src/maker/cost.ts";

test("estimates by image count and size", () => {
  const usd = estimateUsd([{ size: "1K", expectImages: 1 }, { size: "1K", expectImages: 1 }, { size: "2K", expectImages: 5 }]);
  expect(usd).toBeCloseTo(0.3192, 6);
});

test("the ledger totals paid calls and survives reopening", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "vts-")), "ledger.json");
  const l = new Ledger(path);
  expect(await l.totalUsd()).toBe(0);
  await l.record({ label: "a", provider: "gemini", images: 1, costUsd: 0.05, at: "t" });
  await new Ledger(path).record({ label: "b", provider: "agent", images: 2, costUsd: null, at: "t" });
  expect(await new Ledger(path).totalUsd()).toBeCloseTo(0.05);
  expect(JSON.parse(await readFile(path, "utf8"))).toHaveLength(2);
});
