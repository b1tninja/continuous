import type { LoopState } from "core";
import { formatCostAmount } from "core/util/costOf";
import { LOOP_WARN_AT, loopBudgetWarning } from "core/util/loopBudgetWarning";
import { loopRequestsUsed } from "core/util/loopCap";
import { costMarkOf } from "core/util/loopCost";
import { loopTokensFromUsage } from "core/util/loopMode";
import {
  costLimitUsage,
  describeCostLimitUsage,
  describeRequestUsage,
  describeRoundUsage,
  describeTimeUsage,
  describeTokenUsage,
  loopUsage,
} from "core/util/loopUsage";
import { useEffect, useState } from "react";
import { useAppSelector } from "../../redux/hooks";

/** One limit as a label, a bar and what is left; the bar warns from 80%. */
function UsageMeter({
  label,
  testId,
  fraction,
  text,
  title,
}: {
  label: string;
  testId: string;
  fraction: number | undefined;
  text: string;
  title?: string;
}) {
  const tone =
    fraction === undefined
      ? "bg-description-muted"
      : fraction >= 1
        ? "bg-error"
        : fraction >= LOOP_WARN_AT
          ? "bg-warning"
          : "bg-link";
  const percent = Math.round(Math.min(1, fraction ?? 0) * 100);
  return (
    <div
      data-testid={testId}
      title={title}
      className="flex min-w-0 items-center gap-1 text-description"
    >
      <span className="w-14 shrink-0">{label}</span>
      <span
        {...(fraction !== undefined && {
          role: "meter",
          "aria-label": `${label} used`,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": percent,
          "aria-valuetext": text,
        })}
        className="h-1 w-16 shrink-0 overflow-hidden rounded bg-input"
      >
        <span
          className={`block h-full ${tone}`}
          style={{ width: `${Math.round((fraction ?? 0) * 100)}%` }}
        />
      </span>
      <span className="min-w-0 truncate">{text}</span>
    </div>
  );
}

/**
 * What the loop has used and what is left of each limit, with the totals: runs
 * and items done. Shown once a budget has been set. The clock ticks while the
 * loop runs.
 */
export function LoopUsagePanel({ loop }: { loop: LoopState }) {
  const sessionUsage = useAppSelector((s) => s.session.usage);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (loop.status === "stopped") return;
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [loop.status]);
  const costMark = costMarkOf(sessionUsage);
  const u = loopUsage(loop, {
    sessionTokens: sessionUsage ? loopTokensFromUsage(sessionUsage) : 0,
    costMark,
    now,
  });
  const costTitle =
    "An estimate at list price, from the session's usage by model";
  const warning = loopBudgetWarning(loop, u);
  return (
    <div data-testid="loop-usage" className="mt-1 flex flex-col gap-0.5">
      <UsageMeter
        label="Rounds"
        testId="loop-usage-rounds"
        fraction={u.rounds.max > 0 ? u.rounds.used / u.rounds.max : undefined}
        text={describeRoundUsage(u.rounds)}
      />
      <UsageMeter
        label="Tokens"
        testId="loop-usage-tokens"
        fraction={u.tokens.fraction}
        text={describeTokenUsage(u.tokens)}
      />
      <UsageMeter
        label="Time"
        testId="loop-usage-time"
        fraction={u.time.fraction}
        text={describeTimeUsage(u.time)}
      />
      {u.costMax > 0 ? (
        <UsageMeter
          label="Cost"
          testId="loop-usage-cost"
          fraction={costLimitUsage(u)?.fraction}
          text={describeCostLimitUsage(u)}
          title={costTitle}
        />
      ) : (
        <div
          data-testid="loop-usage-cost"
          className="text-description"
          title={costTitle}
        >
          Cost: {formatCostAmount(u.cost)}
        </div>
      )}
      {u.turns.max > 0 ? (
        <UsageMeter
          label="Requests"
          testId="loop-usage-requests"
          fraction={u.turns.fraction}
          text={describeRequestUsage(u.turns)}
        />
      ) : (
        loopRequestsUsed(loop, costMark) !== undefined && (
          <div data-testid="loop-usage-requests" className="text-description">
            Requests: {u.turns.used.toLocaleString("en-US")}
          </div>
        )
      )}
      {warning && (
        <div
          data-testid="loop-usage-warning"
          className="break-words text-foreground"
        >
          {warning.text}
        </div>
      )}
      <div data-testid="loop-usage-totals" className="text-description">
        {u.items.done}/{u.items.total} done · {u.runs} run
        {u.runs === 1 ? "" : "s"}
      </div>
    </div>
  );
}
