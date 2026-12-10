import type { ChatMessage } from "core";
import { isDateNotice } from "core/util/environmentMessages";
import type { EnvironmentNotice } from "core/util/environmentMessages";
import {
  withLeadingText,
  withTrailingText,
} from "core/util/environmentMessages";

const NOTICE_SEPARATOR = "\n\n";

/**
 * Puts the fixed part of a session back in front of its summary.
 *
 * The environment block is attached to the session's first user message, which
 * a compaction summarises and stops sending: without this the model loses the
 * folder, the repository and the machine at the first compaction. The block
 * leads the summary, so every request after it starts again from the same
 * checkpoint: system message and tools, environment, summary, recent turns.
 *
 * `summarisedTurns` is how many user messages the summary replaced. Notices
 * those carried go along: each change of folder or shell, and the last date.
 */
export function restoreEnvironmentCheckpoint(
  messages: ChatMessage[],
  summarisedTurns: number,
  firstBlock: string | undefined,
  notices: readonly EnvironmentNotice[],
): ChatMessage[] {
  if (summarisedTurns < 1) return messages;
  // The summary is the first user message of a compacted request
  const at = messages.findIndex((m) => m.role === "user");
  if (at < 0) return messages;
  const lost = notices.filter((n) => n.userTurn < summarisedTurns);
  const lastDate = lost.filter(isDateNotice).at(-1);
  // The editor's state and running commands are told again after a compaction,
  // so the summarised turns' copies would arrive stale and twice
  const kept = lost.filter((n) => n.kind === "change" || n === lastDate);
  if (!firstBlock && kept.length === 0) return messages;
  const summary = messages[at];
  const content = withTrailingText(
    withLeadingText(summary.content, firstBlock ?? ""),
    kept.map((n) => n.text).join(NOTICE_SEPARATOR),
  );
  return messages.map((m, i) =>
    i === at ? ({ ...m, content } as ChatMessage) : m,
  );
}
