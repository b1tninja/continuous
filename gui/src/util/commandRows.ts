import type { CommandSummary } from "core/util/commandSummary";
import { toldKeys } from "core/util/boundaryReports";

/** Finished commands stay in the list this long. */
export const FINISHED_LISTED_MS = 5 * 60 * 1000;

/**
 * The rows of this session: the background commands whose tool call the
 * session made, running ones first (oldest first), then the finished ones
 * that ended within FINISHED_LISTED_MS, newest first. Another session in the
 * same window shows none of these.
 */
export function sessionRows(
  all: readonly CommandSummary[],
  toolCallIds: ReadonlySet<string>,
  now: number,
): CommandSummary[] {
  const mine = all.filter((c) => c.background && toolCallIds.has(c.toolCallId));
  const running = mine
    .filter((c) => c.state === "running")
    .sort((a, b) => a.startedAt - b.startedAt);
  const done = mine
    .filter(
      (c) =>
        c.state !== "running" &&
        now - (c.endedAt ?? c.startedAt) <= FINISHED_LISTED_MS,
    )
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  return [...running, ...done];
}

/** `1:05`, `12:30`, `1:02:03`: a fixed shape that does not jump in width. */
export function clock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** The state chip: plain words. */
export function stateLabel(c: CommandSummary): string {
  switch (c.state) {
    case "running":
      return "Running";
    case "exited":
      return c.exitCode === 0
        ? "Finished"
        : `Failed (exit ${c.exitCode ?? "?"})`;
    case "signal":
      return "Ended";
    case "timed-out":
      return "Timed out";
    case "stopped-by-person":
    case "stopped-by-agent":
      return "Stopped";
    case "runaway":
      return "Stopped (too much output)";
    case "failed-to-start":
      return "Did not start";
    case "unknown":
      return "Unknown";
  }
}

/** The count for the toolbar: commands running now. */
export function runningCount(rows: readonly CommandSummary[]): number {
  return rows.filter((c) => c.state === "running").length;
}

/**
 * Rows that ended, the agent has not been told, and the history has no report
 * for: the idle line offers them. `told` is `toldKeys(history)`.
 */
export function untoldRows(
  rows: readonly CommandSummary[],
  told: ReadonlySet<string>,
): CommandSummary[] {
  return rows.filter(
    (c) =>
      c.state !== "running" &&
      c.untold &&
      !told.has(`command-ended:${c.toolCallId}`),
  );
}

export { toldKeys };
