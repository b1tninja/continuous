import type { ToolCallState } from "core";

import { useSecondTick } from "../../../hooks/useSecondTick";
import { subagentLastActivity } from "../../../util/subagents/lastActivity";
import { subagentTimingText } from "./subagentTiming";

interface SubagentClockProps {
  toolCallState: ToolCallState;
  /** A run that has ended still shows how long it took (the agents panel) */
  showTotal?: boolean;
  className?: string;
}

/**
 * A subagent run's clock, for the column beside the message time: how long
 * it has run and how long since it last reported something.
 *
 * It redraws every second, so it must not move anything around it. The
 * digits are tabular (every digit is as wide as the next), each part has
 * room for its usual length, and the line never wraps; the "gone quiet"
 * hint is the colour and the tooltip, not a line that comes and goes.
 * Without that, the card's height and the chat's scrollbar changed as the
 * numbers did.
 */
export function SubagentClock({
  toolCallState,
  showTotal = false,
  className = "",
}: SubagentClockProps) {
  const run = toolCallState.subagent;
  const live = !!run && (run.status === "running" || run.status === "queued");
  const now = useSecondTick(live);
  if (!run) return null;
  const t = subagentTimingText({
    live,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    lastActivityAt: subagentLastActivity(toolCallState.toolCallId),
    now,
  });
  if (!t.run || (!live && !showTotal)) return null;

  const title = [
    live ? `Running ${t.run}` : `Ran ${t.run}`,
    t.last && t.last.charAt(0).toUpperCase() + t.last.slice(1),
    t.hint,
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <span
      className={`shrink-0 text-2xs whitespace-nowrap text-description-muted tabular-nums ${className}`}
      data-testid={`subagent-timing-${toolCallState.toolCallId}`}
      title={title}
    >
      <span className="inline-block min-w-[6ch] text-right">{t.run}</span>
      {t.lastAgo !== undefined && (
        <>
          <span aria-hidden="true"> · </span>
          <span
            className={`inline-block min-w-[9ch] text-left ${t.quiet ? "text-warning" : ""}`}
            data-testid={`subagent-last-${toolCallState.toolCallId}`}
          >
            {`last ${t.lastAgo}`}
          </span>
        </>
      )}
      {t.hint && <span className="sr-only">{`. ${t.hint}`}</span>}
    </span>
  );
}
