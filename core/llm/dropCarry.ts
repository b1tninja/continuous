import type { ChatMessage } from "../index.js";
import { FIRST_USER_QUOTE_MAX_TOKENS } from "../util/compactionPlan.js";
import {
  withLeadingText,
  withTrailingText,
} from "../util/environmentMessages.js";
import { renderChatMessage } from "../util/messageContent.js";
import { carriedText, withoutCarriedParts } from "../util/staticCarry.js";

/**
 * The block drop's head (countTokens.ts): what is never dropped, and what the
 * dropped messages told once and is still told after them
 * (util/staticCarry.ts). The person's view of this is "the first checkpoint":
 * the system message and tools, then the conversation's start, the summary
 * when there is one; a drop falls back to it, like a rebase.
 */

/**
 * Without a summary, the history's first message when it is the person's
 * first request and small: it carries the environment block (and, in a Loop
 * run, the item prompt and its plan), and the request is what the work is
 * for. It is kept like the summary when the request, without those blocks,
 * is under the size the summary quotes a first request at
 * (compactionPlan.ts), and the whole message is at most half a block, so the
 * drop still has room to work on a small window; a larger one is dropped and
 * only its blocks carried.
 */
export function firstCheckpoint<T extends ChatMessage & { tokens: number }>(
  history: readonly T[],
  countTokens: (text: string) => number,
  /** The drop's block: the message may take at most half of one. */
  block: number,
): T | undefined {
  const first = history[0];
  if (first?.role !== "user") return undefined;
  // On a small window a kept first message would leave too little to drop
  if (first.tokens > block / 2) return undefined;
  return countTokens(withoutCarriedParts(first)) < FIRST_USER_QUOTE_MAX_TOKENS
    ? first
    : undefined;
}

/**
 * `kept` with what the dropped messages carried added to the head (the
 * summary, or the first checkpoint): after its content, or as a user message
 * of its own at the start when the head was dropped too (before the first
 * kept message, when that is a user message). Each part once.
 * `withTokens` gives the new message its size.
 */
export function withCarriedHead<T extends ChatMessage>(
  history: readonly T[],
  kept: readonly T[],
  head: T | undefined,
  withTokens: (message: ChatMessage) => T,
): T[] {
  if (kept.length === history.length) return [...kept];
  const keptSet = new Set(kept);
  const dropped = history.filter((m) => !keptSet.has(m));
  const headKept = head !== undefined && keptSet.has(head);
  const text = carriedText(dropped, headKept ? renderChatMessage(head) : "");
  if (!text) return [...kept];
  if (!headKept) {
    // Before the first kept message when it is the person's, so no provider
    // gets two user messages in a row; that message changed anyway, since
    // everything before it was dropped
    const [next, ...rest] = kept;
    if (next?.role === "user") {
      return [
        withTokens({
          ...next,
          content: withLeadingText(next.content, text),
        } as ChatMessage),
        ...rest,
      ];
    }
    return [withTokens({ role: "user", content: text }), ...kept];
  }
  return kept.map((m) =>
    m === head
      ? withTokens({
          ...m,
          content: withTrailingText(m.content, text),
        } as ChatMessage)
      : m,
  );
}
