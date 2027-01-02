import type { LoopCostMark, LoopState, SessionUsage } from "core/index.js";
import type { PriceSource } from "core/llm/utils/calculateRequestCost.js";
import { summarizeSessionUsage } from "core/llm/utils/sessionUsage.js";
import { costMarkOf, loopCostUsed } from "core/util/loopCost.js";
import { USER_PRICE_SOURCE } from "core/util/modelPrice.js";

import type { RunBudget } from "../budget/runBudget.js";
import { splitInputTokens } from "../util/cacheTally.js";

/**
 * The session's token totals, its cost and the progress against a dollar
 * budget, for the context record. Nothing is priced here: the cost is the
 * one `calculateRequestCost` gave each request when it finished, and the
 * budget's spend is the figure its own cap is checked against.
 */

export interface ContextTotals {
  /** Input neither read from nor written to the cache. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** All input the provider processed. */
  processedInput: number;
}

export interface ContextCost {
  /** USD, or "unknown" when no request had a price. */
  usd: number | "unknown";
  /** Some requests had no price, so `usd` is a lower bound. */
  partial?: boolean;
  /** Priced from a downloaded catalogue or from token counts made here. */
  estimated: boolean;
  sources: Array<Pick<PriceSource, "kind" | "label" | "asOf">>;
}

export interface BudgetProgress {
  /** `run`: --max-budget-usd or runLimits.maxBudgetUsd. `loop`: the loop's cost limit. */
  scope: "run" | "loop";
  capUsd: number;
  spentUsd: number | "unknown";
  remainingUsd?: number;
  /** spentUsd / capUsd; may pass 1. */
  fraction?: number;
  /**
   * False when the spend is unknown and the cap is not held. A loop that
   * used a model without a price stops, so its cap stays enforced.
   */
  enforced: boolean;
  estimated: boolean;
}

export const round = (n: number, places = 4) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

export function contextTotals(usage: SessionUsage | undefined): ContextTotals {
  const processedInput = usage?.promptTokens ?? 0;
  const { uncached, cacheRead, cacheWrite } = splitInputTokens({
    promptTokens: processedInput,
    promptTokensDetails: usage?.promptTokensDetails,
  });
  return {
    input: uncached,
    output: usage?.completionTokens ?? 0,
    cacheRead,
    cacheWrite,
    processedInput,
  };
}

/** Undefined before the session used anything. */
export function contextCost(
  usage: SessionUsage | undefined,
): ContextCost | undefined {
  if (!usage || !(usage.totalCost > 0 || usage.promptTokens > 0)) {
    return undefined;
  }
  const summary = summarizeSessionUsage(usage);
  // A session saved before per-model totals has only its sum
  const usd =
    summary.requests > 0
      ? summary.cost
      : usage.totalCost > 0
        ? usage.totalCost
        : undefined;
  if (usd === undefined)
    return { usd: "unknown", estimated: false, sources: [] };
  return {
    usd: round(usd, 6),
    ...(summary.costIsPartial && { partial: true }),
    estimated:
      !!usage.costEstimated ||
      !!summary.priceListDate ||
      summary.priceSources.some((s) => s.kind === "community"),
    sources: summary.priceSources.map(({ kind, label, asOf }) => ({
      kind,
      label,
      ...(asOf && { asOf }),
    })),
  };
}

function progress(
  scope: BudgetProgress["scope"],
  capUsd: number,
  spent: number | "unknown",
  estimated: boolean,
  stopsWhenUnknown = false,
): BudgetProgress {
  if (spent === "unknown") {
    return {
      scope,
      capUsd,
      spentUsd: "unknown",
      enforced: stopsWhenUnknown,
      estimated,
    };
  }
  return {
    scope,
    capUsd,
    spentUsd: round(spent, 6),
    remainingUsd: round(Math.max(0, capUsd - spent), 6),
    fraction: round(spent / capUsd),
    enforced: true,
    estimated,
  };
}

export function budgetProgress(args: {
  run?: RunBudget;
  loop?: LoopState;
  /** The totals the loop's own cap is measured with. */
  loopMark?: () => LoopCostMark | undefined;
  usage?: SessionUsage;
}): BudgetProgress[] {
  const out: BudgetProgress[] = [];
  const { run, loop } = args;
  const runCap = run?.limits.maxBudgetUsd;
  if (run && runCap && runCap > 0) {
    const note = run.priceNote;
    out.push(
      progress(
        "run",
        runCap,
        run.dollarCapActive ? run.spentUsd : "unknown",
        !!note && note !== `prices from ${USER_PRICE_SOURCE}`,
      ),
    );
  }
  const loopCap = loop?.budget?.maxCostUsd;
  if (loop && loopCap && loopCap > 0) {
    const mark = args.loopMark ? args.loopMark() : costMarkOf(args.usage);
    const { amount, unpriced } = loopCostUsed(loop, mark);
    out.push(
      progress(
        "loop",
        loopCap,
        amount,
        !!contextCost(args.usage)?.estimated,
        // loopCapStop ends a loop that used a model without a price
        unpriced.length > 0,
      ),
    );
  }
  return out;
}
