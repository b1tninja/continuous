import type {
  LoopCostMark,
  LoopState,
  LoopStopBudget,
  LoopStopReason,
} from "..";
import { formatCostAmount } from "./costOf";
import { loopCostUsed } from "./loopCost";

/**
 * The loop-wide dollar and request caps (`LoopBudget.maxCostUsd` and
 * `maxTurns`, plans/loop-budgets.md). Pure: the session's per-model totals
 * are passed in. Requests are counted from the same totals as the cost, so
 * a host that records one records the other.
 */

/** Model requests the loop has made, or undefined when none was measured. */
export function loopRequestsUsed(
  loop: LoopState,
  sessionMark: LoopCostMark | undefined,
): number | undefined {
  if (!loop.costAtStart || !sessionMark) return undefined;
  let total = 0;
  for (const [key, now] of Object.entries(sessionMark)) {
    total += Math.max(0, now.requests - (loop.costAtStart[key]?.requests ?? 0));
  }
  return total;
}

export interface LoopCapStop {
  reason: Extract<LoopStopReason, "cost" | "turns">;
  detail: string;
  budget: LoopStopBudget;
}

/**
 * The cap that has been reached, if any. With `nextRequestUsd` it is the
 * check before a request: the dollar cap is also reached when the loop's cost
 * plus that estimate would pass it. A host that passes no totals cannot be
 * checked, so no cap stops there; totals that cannot be priced (a model with
 * no price) stop a loop that has a dollar cap, because the cap could not be
 * kept.
 */
export function loopCapStop(
  loop: LoopState,
  ctx: { costMark?: LoopCostMark; nextRequestUsd?: number },
): LoopCapStop | undefined {
  const { maxCostUsd = 0, maxTurns = 0 } = loop.budget;
  if (!ctx.costMark) return undefined;
  if (maxTurns > 0) {
    const used = loopRequestsUsed(loop, ctx.costMark);
    if (used !== undefined && used >= maxTurns) {
      return {
        reason: "turns",
        detail: `The loop made ${used} model requests; its limit is ${maxTurns}.`,
        budget: { kind: "turns", used, max: maxTurns },
      };
    }
  }
  if (maxCostUsd > 0) {
    const { amount, unpriced } = loopCostUsed(loop, ctx.costMark);
    if (amount === "unknown") {
      if (unpriced.length === 0) return undefined;
      return {
        reason: "cost",
        detail: `The loop has a cost limit of ${formatCostAmount(maxCostUsd)}, but ${unpriced.join(", ")} has no price, so the cost cannot be kept under it.`,
        budget: { kind: "cost", used: 0, max: maxCostUsd },
      };
    }
    const next = Math.max(0, ctx.nextRequestUsd ?? 0);
    if (amount >= maxCostUsd) {
      return {
        reason: "cost",
        detail: `The loop cost ${formatCostAmount(amount)}; its limit is ${formatCostAmount(maxCostUsd)}.`,
        budget: { kind: "cost", used: amount, max: maxCostUsd },
      };
    }
    if (next > 0 && amount + next > maxCostUsd) {
      return {
        reason: "cost",
        detail: `The next request could take the loop past its limit of ${formatCostAmount(maxCostUsd)} (${formatCostAmount(amount)} so far).`,
        budget: { kind: "cost", used: amount, max: maxCostUsd },
      };
    }
  }
  return undefined;
}
