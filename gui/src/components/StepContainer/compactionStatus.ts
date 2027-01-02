import { formatTokens } from "core/llm/utils/sessionUsage";
import type { CompactionProgress } from "../../redux/slices/sessionSlice";
import { formatElapsed } from "../../util/formatElapsed";

/**
 * What a running compaction says: how much it is summarising when that was
 * known as it started, and how long it has been going. The size is never
 * guessed; without it the line gives the time alone.
 */
export function compactionStatusText(
  progress: CompactionProgress,
  now: number,
): string {
  const { startedAt, spanTokens, note } = progress;
  const time = formatElapsed(now - startedAt);
  const what =
    spanTokens !== undefined && spanTokens > 0
      ? `${formatTokens(spanTokens)} tokens`
      : "conversation";
  return note
    ? `${note}: summarizing ${what}, ${time}`
    : `Summarizing ${what}, ${time}`;
}
