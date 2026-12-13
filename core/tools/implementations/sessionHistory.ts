import type { ChatHistoryItem } from "../..";
import historyManager from "../../util/history";

/**
 * The saved history of the session a tool call belongs to, for the tools that
 * read it (recall, search_history). The session log is written as the
 * conversation goes and a load in this process sees what is still queued, so
 * this is the conversation up to the last save: everything a compaction or
 * history ageing took out of the request is in it.
 *
 * Undefined when the call has no session, or the session has nothing saved.
 */
export function savedSessionHistory(
  sessionId: string | undefined,
): ChatHistoryItem[] | undefined {
  if (!sessionId) return undefined;
  try {
    const { history } = historyManager.load(sessionId);
    return history.length ? history : undefined;
  } catch {
    return undefined;
  }
}

/** The names the history tools use for each other in their answers. */
export const HISTORY_TOOL_NAMES = {
  recall: "recall",
  search: "search_history",
  readFile: "read_file",
  searchFiles: "grep_search",
} as const;
