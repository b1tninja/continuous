import type { ModelUsage, SessionUsage, Usage } from "core/index.js";

/**
 * Per-model usage as amounts to add, subtract and carry: the usage of a
 * process apart from any session (the run budget's), and the usage a Loop
 * worker reports to its parent.
 */

export type ModelTotals = Record<string, ModelUsage>;

/** Usage in the session's own terms, with its totals per model when known. */
export interface CarriedUsage extends Usage {
  totalCost?: number;
  costEstimated?: boolean;
  byModel?: ModelTotals;
}

const COUNTS = [
  "requests",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "cost",
  "pricedRequests",
] as const;

const amount = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

function combine(a: ModelUsage, b: ModelUsage | undefined, sign: 1 | -1) {
  const out: ModelUsage = { ...a };
  for (const k of COUNTS) out[k] = amount(amount(a[k]) + sign * amount(b?.[k]));
  return out;
}

/** `add` on top of `base`, per model. Neither is changed. */
export function addModelTotals(
  base: ModelTotals | undefined,
  add: ModelTotals | undefined,
): ModelTotals {
  const out: ModelTotals = { ...base };
  for (const [key, m] of Object.entries(add ?? {})) {
    const prev = out[key];
    out[key] = prev
      ? {
          ...combine(prev, m, 1),
          ...(m.priceEstimate && { priceEstimate: m.priceEstimate }),
          ...(m.priceSource && { priceSource: m.priceSource }),
          ...(m.servedTier && { servedTier: m.servedTier }),
          ...(m.sentModelId && { sentModelId: m.sentModelId }),
        }
      : combine(m, undefined, 1);
  }
  return out;
}

/** What was used between two totals, per model; idle models are left out. */
export function modelTotalsSince(
  before: ModelTotals | undefined,
  now: ModelTotals | undefined,
): ModelTotals {
  const out: ModelTotals = {};
  for (const [key, m] of Object.entries(now ?? {})) {
    const d = combine(m, before?.[key], -1);
    if (d.requests > 0) out[key] = d;
  }
  return out;
}

/** `add` on top of a session's totals. `add.promptTokens` is all input processed. */
export function addCarriedUsage(
  base: SessionUsage,
  add: CarriedUsage,
): SessionUsage {
  const sum = (k: "cachedTokens" | "cacheWriteTokens") =>
    amount(base.promptTokensDetails?.[k]) +
    amount(add.promptTokensDetails?.[k]);
  return {
    ...base,
    totalCost: amount(base.totalCost) + amount(add.totalCost),
    promptTokens: amount(base.promptTokens) + amount(add.promptTokens),
    completionTokens:
      amount(base.completionTokens) + amount(add.completionTokens),
    promptTokensDetails: {
      ...base.promptTokensDetails,
      cachedTokens: sum("cachedTokens"),
      cacheWriteTokens: sum("cacheWriteTokens"),
    },
    ...(add.costEstimated && { costEstimated: true }),
    byModel: addModelTotals(base.byModel, add.byModel),
  };
}

let used: ModelTotals = {};

/** Records usage this process made, whichever session it was in. */
export function noteProcessUsage(add: ModelTotals): void {
  used = addModelTotals(used, add);
}

/**
 * Everything this process has used so far, per model. Unlike a session's
 * totals it holds nothing restored from disk and survives a change of
 * session, so the difference between two readings is what a run spent.
 */
export function processUsage(): SessionUsage {
  return { totalCost: 0, promptTokens: 0, completionTokens: 0, byModel: used };
}
