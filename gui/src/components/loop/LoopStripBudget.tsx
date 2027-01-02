import type { LoopState } from "core";
import { loopBudgetWarning } from "core/util/loopBudgetWarning";
import {
  describeCostLimitUsage,
  describeRequestUsage,
  type LoopUsage,
} from "core/util/loopUsage";
import { useEffect, useRef } from "react";
import { announce } from "../a11y/announcer";

/** Says the 80% warning once per limit, through the webview's live region. */
function useWarningAnnouncement(key: string | undefined, text?: string) {
  const said = useRef(new Set<string>());
  useEffect(() => {
    if (!key || !text || said.current.has(key)) return;
    said.current.add(key);
    announce(text);
  }, [key, text]);
}

/**
 * Under the status line: the cost and request limits the person set, the
 * warning from 80% of any limit, and what a cost or request limit stopped
 * the loop with. Nothing for a loop that has none of these.
 */
export function LoopStripBudget({
  loop,
  usage,
}: {
  loop: LoopState;
  usage: LoopUsage;
}) {
  const warning = loopBudgetWarning(loop, usage);
  useWarningAnnouncement(
    warning && `${loop.startedAt}:${warning.kind}:${warning.max}`,
    warning?.text,
  );
  const capped = loop.stopReason === "cost" || loop.stopReason === "turns";
  if (loop.status === "stopped" && capped && loop.stopDetail) {
    return (
      <div
        data-testid="loop-strip-cap-stop"
        className="min-w-0 break-words text-description"
      >
        {loop.stopDetail}
      </div>
    );
  }
  const caps = [
    usage.costMax > 0 ? describeCostLimitUsage(usage) : undefined,
    usage.turns.max > 0 ? describeRequestUsage(usage.turns) : undefined,
  ].filter(Boolean);
  return (
    <>
      {caps.length > 0 && (
        <div
          data-testid="loop-strip-caps"
          title="What the loop has used of its cost and request limits. The cost is an estimate at list price."
          className="min-w-0 break-words text-description"
        >
          {caps.join(" · ")}
        </div>
      )}
      {warning && (
        <div
          data-testid="loop-strip-warning"
          title="Raise the limit in the loop settings to give it more"
          className="min-w-0 break-words text-foreground"
        >
          {warning.text}
        </div>
      )}
    </>
  );
}
