import type { ChatHistoryItem } from "core";
import { computeContextBreakdown } from "core/llm/contextBreakdown";
import { firstAfterSummary } from "core/util/compactionPlan";
import type { RootState } from "../store";

/**
 * Which part of the history the provider's last count covers. That count is
 * the prompt that was sent plus the reply. Tool results and messages added
 * since were never counted, so they are added to it as an estimate. Scaling
 * the whole history down to the old count made a large new tool result
 * shrink every other item instead of growing the total.
 */

type LastRequest = NonNullable<
  NonNullable<RootState["session"]["usage"]>["lastRequest"]
>;

/** Where the counted part ends, and the item that holds the reply. */
export interface CountedPart {
  /** Items from here on came after the reply. */
  end: number;
  /** The reply's item, whose tool results came after it, or -1. */
  reply: number;
}

function isReply(item: ChatHistoryItem): boolean {
  return item.message.role === "assistant" || item.message.role === "thinking";
}

/**
 * The part of `history` the last request counted. `sent` is how many items
 * its prompt carried, when known; otherwise the newest reply is taken.
 */
export function countedPart(
  history: readonly ChatHistoryItem[],
  sent?: number,
): CountedPart | undefined {
  const start = firstAfterSummary(history);
  let from: number;
  if (sent !== undefined && sent <= history.length) {
    if (sent < start) return undefined;
    from = sent;
  } else {
    let i = history.length - 1;
    while (i >= start && history[i].message.role !== "assistant") i--;
    if (i < start) return undefined;
    while (i > start && isReply(history[i - 1])) i--;
    from = i;
  }
  let end = from;
  let reply = -1;
  while (end < history.length && isReply(history[end])) {
    if (history[end].message.role === "assistant") {
      reply = end;
      end++;
      break;
    }
    end++;
  }
  return { end, reply };
}

/** The items the last request's prompt carried, from the cache ledger. */
function sentItems(state: RootState, last: LastRequest): number | undefined {
  const entry = state.session.promptCache?.ledger?.at(-1);
  if (!entry || entry.pruned) return undefined;
  if (
    entry.model !== last.model ||
    entry.provider !== last.provider ||
    entry.output !== last.outputTokens
  ) {
    return undefined;
  }
  return entry.historyItems;
}

/** Tokens of `estimates` that the last request did not count. */
export function uncountedTokens(
  state: RootState,
  last: LastRequest,
  estimates: readonly number[],
  modelName: string,
  cheap = false,
): number {
  const history = state.session.history;
  const part = countedPart(history, sentItems(state, last));
  if (!part) return 0;
  let after = 0;
  for (let i = part.end; i < estimates.length; i++) after += estimates[i];
  const reply = history[part.reply];
  if (reply?.toolCallStates?.length) {
    const own = computeContextBreakdown({
      segments: [],
      history: [{ ...reply, toolCallStates: undefined }],
      modelName,
      cheap,
    }).estimatedTokens;
    after += Math.max(0, (estimates[part.reply] ?? 0) - own);
  }
  return after;
}

/** The last count less what "Choose what to keep" took out since. */
export function withoutPendingRemovals(
  state: RootState,
  last: LastRequest,
): LastRequest {
  const removed = state.session.contextRemovalUndo?.removedTokens ?? 0;
  if (!removed) return last;
  return { ...last, inputTokens: Math.max(1, last.inputTokens - removed) };
}
