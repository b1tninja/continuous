import type {
  LoopCostMark,
  LoopState,
  LoopStopBudget,
  LoopStopReason,
  SessionUsage,
} from "..";
import { costOf, formatCostAmount, type CostModel } from "./costOf";
import { costMarkOf, loopCostUsed } from "./loopCost";

/**
 * The loop-wide dollar and request caps (`LoopBudget.maxCostUsd` and
 * `maxTurns`, plans/loop-budgets.md). Pure: the session's per-model totals
 * are passed in. Requests are counted from the same totals as the cost, so
 * a host that records one records the other.
 */

/**
 * costMarkOf for a host that gives a new session zero totals without
 * per-model ones (`cn`): nothing was used, so the mark is empty and a loop
 * started before the first request can keep its caps.
 */
export function loopCostMarkOf(
  usage: SessionUsage | undefined,
): LoopCostMark | undefined {
  const unused =
    !!usage &&
    !usage.byModel &&
    !usage.promptTokens &&
    !usage.completionTokens &&
    !usage.totalCost;
  return unused ? {} : costMarkOf(usage);
}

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

/**
 * Whether a reply that reached a cost or request limit may still hand in its
 * report: its only call is the tool that ends the run. That call costs no
 * request and starts no work, and dropping it would throw away a finished
 * item. The limit stops the loop at its next step.
 */
export function reportPassesCap(
  reason: LoopStopReason,
  calls: readonly string[],
  finishTool = "finish_item",
): boolean {
  return (
    (reason === "cost" || reason === "turns") &&
    calls.length === 1 &&
    calls[0] === finishTool
  );
}

/**
 * Whether a loop at a cost or request limit needs no further model request:
 * every item is done or only waits for its check, which is a command. Such a
 * loop ends as done. `owesReplan`: an answer or a reminder asks for one.
 */
export function finishedAtCap(
  reason: LoopStopReason,
  loop: LoopState,
  plan: { items: readonly { id: string }[] },
  how: { owesReplan: boolean; canCheck: (itemId: string) => boolean },
): boolean {
  if (reason !== "cost" && reason !== "turns") return false;
  if (how.owesReplan || loop.parallel?.length || loop.lastItemId) return false;
  const live = loop.items.filter((i) => plan.items.some((t) => t.id === i.id));
  return (
    live.length > 0 &&
    live.every(
      (i) =>
        i.status === "done" || (i.status === "checking" && how.canCheck(i.id)),
    )
  );
}

/** Whether the loop has a cost or a request limit. */
export function hasLoopCap(loop: Pick<LoopState, "budget">): boolean {
  return (loop.budget.maxCostUsd ?? 0) > 0 || (loop.budget.maxTurns ?? 0) > 0;
}

/** Whether the price table the loop's cost comes from knows this model. */
export function loopModelPriced(model: CostModel): boolean {
  const probe = { input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 };
  return costOf(probe, model).amount !== "unknown";
}

/**
 * Why a cost limit and a request limit cannot be set on this loop now;
 * a missing entry means it can. A cost limit needs priced models, since
 * loopCapStop would stop the loop at once on one without a price. `models`
 * are those the loop is about to use. A stopped loop's budgets restart when
 * it resumes, so what it used before does not count.
 */
export function loopCapProblems(
  loop: LoopState,
  ctx: {
    costMark?: LoopCostMark;
    models?: Array<CostModel & { title?: string }>;
  },
): { cost?: string; turns?: string } {
  const measured =
    loop.status === "stopped" ? { ...loop, costAtStart: ctx.costMark } : loop;
  if (!measured.costAtStart || !ctx.costMark) {
    const why =
      "This loop's usage by model was not recorded, so cost and request limits cannot be kept. Use tokens or time.";
    return { cost: why, turns: why };
  }
  const models = ctx.models ?? [];
  const keyOf = (m: CostModel) => `${m.provider}/${m.model}`;
  const unpriced = [
    ...models
      .filter(
        (m) =>
          !loopModelPriced({
            ...m,
            sentModelId: ctx.costMark?.[keyOf(m)]?.sentModelId ?? m.sentModelId,
          }),
      )
      .map((m) => m.title || keyOf(m)),
    ...loopCostUsed(measured, ctx.costMark).unpriced,
  ];
  if (unpriced.length === 0) return {};
  return {
    cost: `${unpriced[0]} has no price here, so a cost limit cannot be kept. Use requests, tokens or time.`,
  };
}
