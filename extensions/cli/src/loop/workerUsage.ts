import type { LoopStopReason, SessionUsage } from "core/index.js";
import { loopCostMarkOf, reportPassesCap } from "core/util/loopCap.js";
import { costSince } from "core/util/loopCost.js";

import { loadDownloadedPrices } from "../modelInfoRefresh.js";
import {
  addSessionUsage,
  getSessionUsage,
  seedSessionUsage,
  trackSessionUsage,
} from "../session.js";
import { modelTotalsSince, type CarriedUsage } from "../usageLedger.js";

import { usageSince } from "./loopBudget.js";

/**
 * Usage between a Loop worker and its parent. It travels with its totals per
 * model, so the loop's cost and request limits count a worker's requests as
 * they count an inline run's.
 */

export const NO_USAGE: CarriedUsage = { promptTokens: 0, completionTokens: 0 };

/** Usage added since `before`, per model when `now` has those totals. */
export function carriedSince(
  before: CarriedUsage,
  now: CarriedUsage,
): CarriedUsage {
  const usage: CarriedUsage = usageSince(before, now);
  if (!now.byModel) return usage;
  return {
    ...usage,
    totalCost: Math.max(0, (now.totalCost ?? 0) - (before.totalCost ?? 0)),
    ...(now.costEstimated && { costEstimated: true }),
    byModel: modelTotalsSince(before.byModel, now.byModel),
  };
}

function hasTokens(usage: CarriedUsage): boolean {
  return (
    usage.promptTokens > 0 ||
    usage.completionTokens > 0 ||
    (usage.promptTokensDetails?.cachedTokens ?? 0) > 0 ||
    (usage.promptTokensDetails?.cacheWriteTokens ?? 0) > 0
  );
}

/**
 * Adds what a worker used since its last report to the session. Usage that
 * names no model stays unattributed, so a cost limit stops on it.
 */
export function addWorkerUsage(delta: CarriedUsage): void {
  if (delta.byModel) {
    if (Object.keys(delta.byModel).length > 0) addSessionUsage(delta);
  } else if (hasTokens(delta)) {
    trackSessionUsage(0, delta);
  }
}

/** What each running worker has reported, by item. */
const reported = new Map<string, CarriedUsage>();

/**
 * Counts a worker's cumulative usage, adding only what is new. A worker that
 * failed or was killed ends with none: what it reported before stands.
 * Returns the usage counted for it so far.
 */
export function countWorkerUsage(
  itemId: string,
  usage: CarriedUsage,
): CarriedUsage {
  const before = reported.get(itemId);
  if (before && !usage.byModel && !hasTokens(usage)) return before;
  reported.set(itemId, usage);
  addWorkerUsage(carriedSince(before ?? NO_USAGE, usage));
  return usage;
}

export function forgetWorkerUsage(itemId: string): void {
  reported.delete(itemId);
}

/**
 * Whether a worker that reached this limit may still hand in its result: it
 * reported, or its last reply only reports. The limit then stops the loop
 * between items, as it does in the IDE.
 */
export function workerMayReport(
  reason: LoopStopReason,
  reporting: boolean | undefined,
): boolean {
  return !!reporting && reportPassesCap(reason, ["finish_item"]);
}

/** What a worker's run cost; undefined when its usage names no model. */
export function workerCost(
  usage: CarriedUsage,
): number | "unknown" | undefined {
  if (!usage.byModel) return undefined;
  return costSince({}, loopCostMarkOf(usage as SessionUsage)).amount;
}

/**
 * In the worker: starts its session at the parent's totals, so the loop's
 * limits read there as they do in the parent. Returns a reader of what the
 * worker itself has used.
 */
export function startWorkerUsage(
  baseline: CarriedUsage | undefined,
): () => CarriedUsage {
  // The parent prices with the downloaded lists; so must the worker
  loadDownloadedPrices();
  if (baseline) seedSessionUsage(baseline);
  const start = getSessionUsage();
  return () => carriedSince(start, getSessionUsage());
}
