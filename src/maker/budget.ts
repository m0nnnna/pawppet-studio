import { estimateUsd, LARGE, THINKING_USD } from "./cost.ts";
import { ProviderError, type GenerateRequest, type ImageProvider } from "./provider/types.ts";

/** Said before a call is made, so nothing was spent. */
export class LimitError extends Error {
  readonly budget: Budget;
  readonly needUsd: number;
  readonly leftUsd: number;
  constructor(budget: Budget, needUsd: number, leftUsd: number) {
    super(`The next step needs about $${needUsd.toFixed(2)}, and $${leftUsd.toFixed(2)} is left of the limit.`);
    this.name = "LimitError";
    this.budget = budget;
    this.needUsd = needUsd;
    this.leftUsd = leftUsd;
  }
}

/** A spending limit. Money for calls that are still open is set aside, so calls side by side cannot pass it together. */
export class Budget {
  private limitUsd: () => number;
  private spent: number;
  private aside = 0;
  constructor(limitUsd: () => number, spentUsd: number) {
    this.limitUsd = limitUsd;
    this.spent = spentUsd;
  }
  get spentUsd(): number { return this.spent; }
  get leftUsd(): number { return Math.max(0, this.limitUsd() - this.spent - this.aside); }

  reserve(usd: number): { settle(actualUsd: number): void; release(): void } {
    const left = this.limitUsd() - this.spent - this.aside;
    if (usd > left + 1e-9) throw new LimitError(this, usd, Math.max(0, left));
    this.aside += usd;
    let open = true;
    const close = (actual: number) => {
      if (!open) return;
      open = false;
      this.aside -= usd;
      this.spent += actual;
    };
    return { settle: close, release: () => close(0) };
  }
}

export const estimateCall = (req: Pick<GenerateRequest, "kind" | "size" | "expectImages"> & Partial<Pick<GenerateRequest, "images">>): number =>
  estimateUsd([{ ...req, size: req.kind === "masked_edit" && req.images?.some(({ role, png }) => role === "base" && png.width * png.height > LARGE) ? "2K" : req.size }]) + THINKING_USD[req.kind === "decompose" ? "split" : "other"];

/** Told about calls that failed but cost something, or may have. */
export type OnUncertain = (label: string, usd: number) => Promise<void>;

/** Do paid work that is expected to cost `usd`, if every limit allows it. */
export async function spend<T extends { costUsd: number | null }>(
  budgets: Budget[], usd: number, label: string, onUncertain: OnUncertain, work: () => Promise<T>,
): Promise<T> {
  const held: ReturnType<Budget["reserve"]>[] = [];
  try {
    for (const b of budgets) held.push(b.reserve(usd));
  } catch (e) {
    held.forEach((h) => h.release());
    throw e;
  }
  try {
    const result = await work();
    held.forEach((h) => h.settle(result.costUsd ?? 0));
    return result;
  } catch (e) {
    const cost = e instanceof ProviderError ? e.costUsd ?? (e.code === "timeout" ? usd : 0) : 0;
    held.forEach((h) => h.settle(cost));
    if (cost) await onUncertain(label, cost);
    throw e;
  }
}

/** The same provider, checking the limits before every call. */
export const withBudget = (p: ImageProvider, budgets: Budget[], onUncertain: OnUncertain): ImageProvider => ({
  name: p.name,
  generate: (req) => spend(budgets, estimateCall(req), req.label, onUncertain, () => p.generate(req)),
});
