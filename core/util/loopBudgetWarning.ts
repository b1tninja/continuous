import type { LoopCostMark, LoopState, LoopStopBudget } from "../index.js";
import { formatCostAmount } from "./costOf.js";
import {
  costLimitUsage,
  formatDuration,
  formatTokenCount,
  loopUsage,
  type LoopLimitUsage,
  type LoopUsage,
} from "./loopUsage.js";

/**
 * The warning before a loop reaches one of its own limits
 * (plans/loop-budgets.md): from 80% of a limit until the limit stops the
 * loop. Both hosts read it here. The person sees it beside the loop's status,
 * and the model is told in a tool result for the cost and request limits.
 */

/** The share of a limit from which the warning shows. */
export const LOOP_WARN_AT = 0.8;

export type LoopWarningKind = LoopStopBudget["kind"];

export interface LoopBudgetWarning {
  kind: LoopWarningKind;
  used: number;
  max: number;
  /** Share used, from LOOP_WARN_AT to below 1 */
  fraction: number;
  /** "The loop has used 80% of its cost budget ($4.02 of $5.00)." */
  text: string;
}

const NAMES: Record<LoopWarningKind, string> = {
  cost: "cost",
  turns: "request",
  tokens: "token",
  time: "time",
};

function figures(kind: LoopWarningKind, used: number, max: number): string {
  switch (kind) {
    case "cost":
      return `${formatCostAmount(used)} of ${formatCostAmount(max)}`;
    case "turns":
      return `${used.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} requests`;
    case "tokens":
      return `${formatTokenCount(used)} of ${formatTokenCount(max)} tokens`;
    case "time":
      return `${formatDuration(used)} of ${formatDuration(max)}`;
  }
}

function warningOf(
  kind: LoopWarningKind,
  u: LoopLimitUsage | undefined,
): LoopBudgetWarning | undefined {
  if (!u || u.max <= 0) return undefined;
  const fraction = u.used / u.max;
  // At the limit the loop stops, and its stop says why
  if (fraction < LOOP_WARN_AT || fraction >= 1) return undefined;
  // Rounded down, so 99.9% does not read as the limit itself
  const percent = Math.min(99, Math.max(80, Math.floor(fraction * 100 + 1e-9)));
  return {
    kind,
    used: u.used,
    max: u.max,
    fraction,
    text: `The loop has used ${percent}% of its ${NAMES[kind]} budget (${figures(kind, u.used, u.max)}).`,
  };
}

/** Every limit between 80% and its end, the closest to its end first. */
export function loopBudgetWarnings(usage: LoopUsage): LoopBudgetWarning[] {
  return [
    warningOf("cost", costLimitUsage(usage)),
    warningOf("turns", usage.turns),
    warningOf("tokens", usage.tokens),
    warningOf("time", usage.time),
  ]
    .filter((w): w is LoopBudgetWarning => !!w)
    .sort((a, b) => b.fraction - a.fraction);
}

/**
 * The warning to show the person: the limit closest to its end. Undefined
 * below 80% of every limit and once the loop has stopped.
 */
export function loopBudgetWarning(
  loop: LoopState,
  usage: LoopUsage,
): LoopBudgetWarning | undefined {
  if (loop.status === "stopped") return undefined;
  return loopBudgetWarnings(usage)[0];
}

/** The caps the model was told of in the context it reads now. */
function toldInContext(loop: LoopState): NonNullable<LoopState["capWarned"]> {
  const current = loop.current;
  // A run with a context of its own never saw an earlier run's note
  const own = loop.freshContext !== false || !!loop.parallel?.length;
  const since =
    own && current
      ? [
          loop.startedAt,
          current.itemId,
          current.startedAt,
          current.historyIndex,
        ].join("|")
      : loop.startedAt;
  return loop.capWarned?.since === since ? loop.capWarned : { since };
}

/**
 * The note due for the model, once per cost or request limit in each
 * context: the host appends `note` to the last tool result, which leaves the
 * cached prefix as it is, and stores `loop`, which records that it was said.
 * Only during an item's run that has not reported. A changed limit, a resume
 * or a later run with a context of its own warns again. Token and time
 * limits are on by default and warn the person only. `finishTool` is the
 * host's name for finish_item.
 */
export function loopCapNoteDue(
  loop: LoopState,
  ctx: { costMark?: LoopCostMark; now: Date; finishTool?: string },
): { kind: "cost" | "turns"; note: string; loop: LoopState } | undefined {
  const current = loop.current;
  if (
    loop.status === "stopped" ||
    current?.kind !== "item" ||
    current.report ||
    !(loop.budget.maxCostUsd || loop.budget.maxTurns)
  ) {
    return undefined;
  }
  const told = toldInContext(loop);
  const usage = loopUsage(loop, {
    now: ctx.now,
    costMark: ctx.costMark,
    sessionTokens: 0,
  });
  const cost = costLimitUsage(usage);
  // A limit already reached stops the loop at the next check
  if ((cost?.fraction ?? 0) >= 1 || (usage.turns.fraction ?? 0) >= 1) {
    return undefined;
  }
  for (const kind of ["cost", "turns"] as const) {
    const w = warningOf(kind, kind === "cost" ? cost : usage.turns);
    if (!w || told[kind] === w.max) continue;
    const tool = ctx.finishTool ?? "finish_item";
    return {
      kind,
      note: `Note: ${w.text.charAt(0).toLowerCase()}${w.text.slice(1)} The loop stops at the limit, so work toward a point where you can report with ${tool}. Report "done" only if the item is finished; if you cannot finish it, say what is left in the summary and report "later" with a reminder.`,
      loop: { ...loop, capWarned: { ...told, [kind]: w.max } },
    };
  }
  return undefined;
}
