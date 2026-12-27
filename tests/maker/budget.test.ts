import { expect, test } from "vitest";
import { Budget, estimateCall, LimitError, withBudget } from "../../src/maker/budget.ts";
import { ProviderError, type GenerateRequest, type GenerateResult } from "../../src/maker/provider/types.ts";

const req = (label = "a"): GenerateRequest => ({ kind: "generate", prompt: "", images: [], size: "1K", transparent: true, expectImages: 1, label });
const one = estimateCall(req()); // about $0.05
/** Answers only when told to, so that calls can be open side by side. */
function slow(costUsd: number | null = 0.03) {
  const open: { done(): void; fail(e: Error): void }[] = [];
  const generate = () => new Promise<GenerateResult>((done, fail) => { open.push({ done: () => done({ files: [], costUsd }), fail }); });
  return { open, provider: { name: "gemini" as const, generate } };
}
const none = async () => {};

test("a call is priced by its images and how much it thinks", () => {
  expect(one).toBeCloseTo(0.0336 + 0.015);
  expect(estimateCall({ kind: "decompose", size: "1K", expectImages: 6 })).toBeCloseTo(6 * 0.0336 + 0.105);
  // Editing a picture of more than a megapixel gives one back that costs as much as at 2K.
  const edit = (width: number, height: number) => estimateCall({ kind: "masked_edit", size: "1K", expectImages: 1, images: [{ role: "base", png: { width, height, data: new Uint8Array() } }] });
  expect(edit(1024, 1024)).toBeCloseTo(0.0336 + 0.015);
  expect(edit(1152, 922)).toBeCloseTo(0.0504 + 0.015);
});

test("a call that would pass the limit is never made", async () => {
  const { open, provider } = slow(), b = new Budget(() => 1, 0.97);
  const e = await withBudget(provider, [b], none).generate(req()).catch((x) => x);
  expect(e).toBeInstanceOf(LimitError);
  expect(e.needUsd).toBeCloseTo(one);
  expect(e.leftUsd).toBeCloseTo(0.03);
  expect(e.budget).toBe(b);
  expect(open).toHaveLength(0);
});

test("calls that are still open count, so together they cannot pass the limit", async () => {
  const { open, provider } = slow(), b = new Budget(() => 3 * one, 0), p = withBudget(provider, [b], none);
  const all = [1, 2, 3, 4].map(() => p.generate(req()).then(() => "made", (e) => e.constructor.name));
  await expect(all[3]).resolves.toBe("LimitError");
  expect(open).toHaveLength(3);
  open.forEach((c) => c.done());
  expect(await Promise.all(all)).toEqual(["made", "made", "made", "LimitError"]);
  expect(b.spentUsd).toBeCloseTo(0.09); // what they really cost
});

test("raising the limit helps at once", async () => {
  let limit = 0;
  const { open, provider } = slow(), p = withBudget(provider, [new Budget(() => limit, 0)], none);
  await expect(p.generate(req())).rejects.toThrow(LimitError);
  limit = 1;
  const made = p.generate(req());
  open[0].done();
  expect((await made).costUsd).toBe(0.03);
});

test("a refused call gives its money back", async () => {
  const { open, provider } = slow(), b = new Budget(() => one, 0), p = withBudget(provider, [b], none);
  for (let i = 0; i < 2; i++) {
    const made = p.generate(req());
    open[i].fail(new ProviderError("quota", "no"));
    await expect(made).rejects.toThrow("no");
  }
  expect(b.spentUsd).toBe(0);
});

test("a call that may still be billed counts, and is reported", async () => {
  const { open, provider } = slow(), b = new Budget(() => 1, 0), told: [string, number][] = [];
  const p = withBudget(provider, [b], async (label, usd) => { told.push([label, usd]); });
  const late = p.generate(req("late")), empty = p.generate(req("empty"));
  open[0].fail(new ProviderError("timeout", "no answer"));
  open[1].fail(new ProviderError("other", "no image", 0.02)); // Google said what this one cost
  await expect(late).rejects.toThrow("no answer");
  await expect(empty).rejects.toThrow("no image");
  expect(told).toEqual([["late", one], ["empty", 0.02]]);
  expect(b.spentUsd).toBeCloseTo(one + 0.02);
});

test("every limit has to agree, and a refusal by one keeps nothing back in the other", async () => {
  const { open, provider } = slow(), first = new Budget(() => one, 0), second = new Budget(() => 0, 0);
  await expect(withBudget(provider, [first, second], none).generate(req())).rejects.toMatchObject({ budget: second });
  const made = withBudget(provider, [first], none).generate(req());
  open[0].done();
  await made;
});
