import type { ChatMessage } from "..";
import { isCapacityOverflow } from "../llm/capacityOverflow";
import { parseContextOverflow } from "../llm/contextOverflow";

/**
 * What to do when a summary request fails
 * (plans/research/compaction-sota-2027-01-01.md). One more try at most:
 *
 *  - "again": a passing fault (overload, rate limit, a dropped connection).
 *    The same request is sent once more after a short wait.
 *  - "lighter": the request itself is the likely cause (no text came back,
 *    it was too long, or the error says nothing useful). It is sent once
 *    more without the system message and tools, with long tool results cut
 *    to their start and end, in smaller parts.
 *  - undefined: trying again cannot help (no model, refused credentials, a
 *    missing message, a refusal).
 *
 * Pure, with no node imports: the GUI decides and core builds the request.
 */

export type SummaryRetry = "again" | "lighter";

/** Wait before the same request is sent again. */
export const SUMMARY_RETRY_DELAY_MS = 2_000;

const PERMANENT =
  /no chat model selected|no message -?\d+ in this session|unauthori[sz]ed|forbidden|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|authentication|\b40[13]\b|insufficient[_ ]quota|credit balance|billing|content[ _-]?(policy|filter|management)|refus(ed|al) to|safety system|mockidemessenger|econnrefused|connection refused|enotfound/i;

const TRANSIENT =
  /overload|too many requests|rate.?limit|throttl|\b(429|500|502|503|504|529)\b|econnreset|socket hang up|premature close|terminated|fetch failed|network|temporarily|try again|server (is )?busy|unavailable|stream ended|incomplete/i;

const TOO_LONG =
  /too long|too large|not enough context|context (length|window|size)|maximum context|exceed|payload|out of memory|\b413\b/i;

const EMPTY = /returned no summary|no summary|empty (response|reply|summary)/i;

/** How a failed summary request may be tried once more, if at all. */
export function summaryRetryFor(reason: string): SummaryRetry | undefined {
  if (EMPTY.test(reason)) return "lighter";
  if (parseContextOverflow(reason) || isCapacityOverflow(reason)) {
    return "lighter";
  }
  if (PERMANENT.test(reason)) return undefined;
  if (TOO_LONG.test(reason)) return "lighter";
  if (TRANSIENT.test(reason)) return "again";
  return "lighter";
}

/** Characters kept of a long tool result in a lighter request. */
export const LIGHTER_RESULT_CHARS = 4_000;
/** Characters kept of a long tool call argument in a lighter request. */
export const LIGHTER_ARGUMENT_CHARS = 4_000;
/** Share of the usual request size a lighter request aims at. */
export const LIGHTER_BUDGET_SHARE = 0.5;

/** `text` cut to `max` characters from its start and end. */
export function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  let head = half;
  let tail = text.length - half;
  // Never split a surrogate pair
  const before = text.charCodeAt(head - 1);
  if (before >= 0xd800 && before <= 0xdbff) head--;
  const at = text.charCodeAt(tail);
  if (at >= 0xdc00 && at <= 0xdfff) tail++;
  return `${text.slice(0, head)}\n[${tail - head} characters left out]\n${text.slice(tail)}`;
}

/**
 * The span for a lighter request. The person's and the model's own words
 * stay whole; long tool results and tool call arguments keep their start
 * and end. Returns how many were cut, for the compaction record.
 */
export function lighterSpan(messages: readonly ChatMessage[]): {
  messages: ChatMessage[];
  clipped: number;
} {
  let clipped = 0;
  const out = messages.map((message): ChatMessage => {
    if (message.role === "tool") {
      if (
        typeof message.content !== "string" ||
        message.content.length <= LIGHTER_RESULT_CHARS
      ) {
        return message;
      }
      clipped++;
      return {
        ...message,
        content: clipMiddle(message.content, LIGHTER_RESULT_CHARS),
      };
    }
    if (
      message.role === "assistant" &&
      message.toolCalls?.some(
        (c) => (c.function?.arguments?.length ?? 0) > LIGHTER_ARGUMENT_CHARS,
      )
    ) {
      return {
        ...message,
        toolCalls: message.toolCalls.map((call) => {
          const args = call.function?.arguments ?? "";
          if (args.length <= LIGHTER_ARGUMENT_CHARS || !call.function) {
            return call;
          }
          clipped++;
          return {
            ...call,
            function: {
              ...call.function,
              arguments: clipMiddle(args, LIGHTER_ARGUMENT_CHARS),
            },
          };
        }),
      };
    }
    return message;
  });
  return { messages: out, clipped };
}

/** `lighterSpan` in the shape summariseSpan's `clip` takes. */
export function lighterClip(messages: readonly ChatMessage[]): {
  messages: ChatMessage[];
  note: string;
} {
  const light = lighterSpan(messages);
  return { messages: light.messages, note: lighterNote(light.clipped) };
}

/** The compaction record's line for a lighter request. */
export function lighterNote(clipped: number): string {
  const cut = clipped
    ? `; ${clipped} long tool results or arguments were cut to their start and end`
    : "";
  return `Made on a second try, after the first summary request failed${cut}`;
}
