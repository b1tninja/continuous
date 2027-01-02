import type { ChatHistoryItem, ChatMessage } from "..";
import {
  type CompactionPlan,
  firstAfterSummary,
  isCompactionPlan,
  planCompaction,
  type PlanCompactionInput,
  roundBoundaries,
  spanHash,
} from "./compactionPlan";

/**
 * Whether a compaction summary still describes the conversation
 * (plans/research/compaction-sota-2027-01-01.md).
 *
 * A summary is made from one stretch of history and the summary before it.
 * It stays valid while exactly that stretch is unchanged. What comes after
 * it, the token counts, the window and where a new plan would cut do not
 * matter: the items after the span are kept word for word either way.
 *
 * Pure, with no node imports: the GUI uses it.
 */

export interface CompactionSpan {
  /** First item summarised. */
  start: number;
  /** End of the span, exclusive. The summary goes on item `end - 1`. */
  end: number;
  /** Hash of what the summary is made from. */
  hash: string;
}

export type SpanChange =
  /** The history is now shorter than the span. */
  | "shortened"
  /** Another summary was saved, or the one before the span was removed. */
  | "compacted"
  /** Something inside the span was edited. */
  | "edited"
  /** A tool result after the span answers a call inside it. */
  | "split";

/** Where the span that ends before `end` starts, as core's summarySpan reads it. */
function startFor(history: readonly ChatHistoryItem[], end: number): number {
  for (let i = Math.min(end, history.length) - 2; i >= 0; i--) {
    if (history[i]?.conversationSummary) return i + 1;
  }
  return 0;
}

/** What the summariser reads of a message: no ids, usage or metadata. */
function summarisedMessage(message: ChatMessage): ChatMessage {
  switch (message.role) {
    case "thinking":
      // Reasoning is not summarised
      return { role: "thinking", content: "" };
    case "assistant":
      return {
        role: "assistant",
        content: message.content,
        ...(message.toolCalls?.length && {
          toolCalls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: {
              name: call.function?.name,
              arguments: call.function?.arguments,
            },
          })),
        }),
      };
    case "tool":
      return {
        role: "tool",
        content: message.content,
        toolCallId: message.toolCallId,
      };
    default:
      return { role: message.role, content: message.content } as ChatMessage;
  }
}

const fingerprints = new WeakMap<ChatHistoryItem, string>();

function fingerprintOf(item: ChatHistoryItem): string {
  const known = fingerprints.get(item);
  if (known !== undefined) return known;
  const role = item.message.role;
  const reduced: ChatHistoryItem = {
    message: summarisedMessage(item.message),
    // Only a user message's attachments are summarised
    contextItems: role === "user" ? (item.contextItems ?? []) : [],
    toolCallStates: item.toolCallStates,
    removedByUser: item.removedByUser,
    conversationSummary: item.conversationSummary,
  };
  const print = spanHash([reduced], 0, 1);
  // Only frozen (store) items cannot change under the cache
  if (Object.isFrozen(item)) fingerprints.set(item, print);
  return print;
}

function contentHash(
  history: readonly ChatHistoryItem[],
  start: number,
  end: number,
): string {
  // The item before the span carries the summary this one continues from
  const prints: ChatHistoryItem[] = [];
  for (let i = Math.max(0, start - 1); i < end && i < history.length; i++) {
    const print =
      i < start
        ? (history[i].conversationSummary ?? "")
        : fingerprintOf(history[i]);
    prints.push({
      message: { role: "user", content: print },
      contextItems: [],
    });
  }
  return spanHash(prints, 0, prints.length);
}

/** The span a summary saved on item `end - 1` is made from. */
export function captureSpan(
  history: readonly ChatHistoryItem[],
  end: number,
): CompactionSpan {
  const start = startFor(history, end);
  return { start, end, hash: contentHash(history, start, end) };
}

function callsIn(
  history: readonly ChatHistoryItem[],
  start: number,
  end: number,
): Set<string> {
  const ids = new Set<string>();
  for (let i = start; i < end; i++) {
    const message = history[i].message;
    if (message.role !== "assistant") continue;
    for (const call of message.toolCalls ?? []) if (call.id) ids.add(call.id);
  }
  return ids;
}

/** Whether a tool result at or after `end` answers a call in the span. */
export function splitsToolCall(
  history: readonly ChatHistoryItem[],
  start: number,
  end: number,
): boolean {
  let inside: Set<string> | undefined;
  const after = new Set<string>();
  for (let i = end; i < history.length; i++) {
    const message = history[i].message;
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? [])
        if (call.id) after.add(call.id);
    } else if (message.role === "tool" && !after.has(message.toolCallId)) {
      inside ??= callsIn(history, start, end);
      if (inside.has(message.toolCallId)) return true;
    }
  }
  return false;
}

/**
 * What changed in `span` since it was captured, or undefined when a summary
 * of it can still be saved. `newest` also refuses a span that a summary
 * saved after it has overtaken.
 */
export function spanChange(
  history: readonly ChatHistoryItem[],
  span: CompactionSpan,
  { newest = true }: { newest?: boolean } = {},
): SpanChange | undefined {
  if (span.end > history.length || span.end <= span.start) return "shortened";
  if (startFor(history, span.end) !== span.start) return "compacted";
  if (newest && firstAfterSummary(history) > span.end) return "compacted";
  if (contentHash(history, span.start, span.end) !== span.hash) return "edited";
  if (newest && splitsToolCall(history, span.start, span.end)) return "split";
  return undefined;
}

/**
 * The plan for a fixed boundary, whatever the threshold says: the sizes of
 * `[spanStart, spanEnd)` and of the tail after it. Undefined when `spanEnd`
 * is not a boundary of the conversation as it stands.
 */
export function planAtBoundary(
  input: Omit<PlanCompactionInput, "previous">,
  spanEnd: number,
): CompactionPlan | undefined {
  const { history } = input;
  const spanStart = firstAfterSummary(history);
  if (spanEnd <= spanStart || spanEnd >= history.length) return undefined;
  if (!roundBoundaries(history)[spanEnd]) return undefined;
  const hash = spanHash(history, spanStart, spanEnd);
  const result = planCompaction({
    ...input,
    thresholds: { ...input.thresholds, prepare: 0 },
    previous: {
      id: "",
      hash,
      state: "prepare",
      window: input.window,
      modelKey: input.modelKey ?? "",
      spanStart,
      spanEnd,
      tokens: { head: 0, span: 0, tail: 0, total: 0 },
    },
  });
  return isCompactionPlan(result) && result.spanEnd === spanEnd
    ? result
    : undefined;
}

/** A newly chosen boundary, whatever the threshold says. */
export function freshPlan(
  input: Omit<PlanCompactionInput, "previous">,
): CompactionPlan | undefined {
  const result = planCompaction({
    ...input,
    thresholds: { ...input.thresholds, prepare: 0 },
  });
  return isCompactionPlan(result) ? result : undefined;
}

/** The key "Continue anyway" records for the conversation as it stands. */
export function continueKey(
  plan: Pick<CompactionPlan, "id" | "spanStart">,
  history: readonly ChatHistoryItem[],
): string {
  const start = firstAfterSummary(history);
  return start === plan.spanStart
    ? plan.id
    : `cp-${start}-${history.length}-now`;
}

/**
 * Whether "Continue anyway" was chosen for this stretch of conversation.
 * The choice holds until a summary is saved: a plan made again for the same
 * stretch may cut elsewhere, and that is not a new question.
 */
export function continuedPast(
  continued: string | undefined,
  plan: Pick<CompactionPlan, "id" | "spanStart">,
): boolean {
  if (continued === undefined) return false;
  if (continued === plan.id) return true;
  const start = /^cp-(\d+)-\d+-/.exec(continued)?.[1];
  return start !== undefined && Number(start) === plan.spanStart;
}
