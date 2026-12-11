import type { ChatHistoryItem } from "core/index.js";

/**
 * Where a compacted history's requests start (static survival): the newest
 * summary, which a compaction puts in before the verbatim tail while the
 * whole history stays (compaction.ts, sentHistory.ts). No imports beyond
 * core's types, so the environment, the compaction and the token counts can
 * use it without an import cycle.
 */

/** The newest summary's index, or -1. */
export function checkpointIndex(history: readonly ChatHistoryItem[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary !== undefined) return i;
  }
  return -1;
}

/** The person's turns: user messages that are not a summary. */
export function userTurnsIn(
  history: readonly {
    message: { role: string };
    conversationSummary?: string;
  }[],
): number {
  return history.filter(
    (h) => h.message.role === "user" && h.conversationSummary === undefined,
  ).length;
}

/** The history from the newest summary on, for counting what is sent. */
export function fromCheckpoint<T extends ChatHistoryItem>(history: T[]): T[] {
  const at = checkpointIndex(history);
  return at < 0 ? history : history.slice(at);
}
