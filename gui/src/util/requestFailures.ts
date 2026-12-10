import type { SessionRequestFailure } from "core";
import { isCapacityOverflow } from "core/llm/capacityOverflow";

/**
 * Requests that failed before or while streaming. They carry no token counts
 * of the request's own, so they live beside the cache ledger and not in it:
 * the replay and the summary read token counts and would be skewed by empty
 * rows. Kinds, sizes and timings only, no message content. They are saved
 * with the session (`requestFailures`), so a failure can be looked into
 * after the window closed.
 */

export type RequestFailureKind = SessionRequestFailure["kind"];

export type RequestFailure = SessionRequestFailure;

export const FAILURES_MAX = 200;

/**
 * Sorts an error message into the kinds the app treats differently. Matching
 * is on the words providers use: AWS says "ThrottlingException" or "Too many
 * requests", Anthropic and OpenAI answer 429 / "rate limit", Anthropic says
 * "overloaded" (529). A server whose memory for the conversation is full
 * (core/llm/capacityOverflow.ts) is "capacity". A service-quota error is not a throttle (it is an
 * account limit, not a burst), so it stays "other". Returns undefined for a
 * request the user stopped, which is not a failure.
 */
export function classifyRequestFailure(
  message: string | undefined,
  status?: number,
): RequestFailureKind | undefined {
  const text = (message ?? "").toLowerCase();
  if (/\babort(ed)?\b|\bcancel(l)?ed\b/.test(text)) return undefined;
  if (status === 529 || /overloaded|\b529\b/.test(text)) return "overloaded";
  // The server had no room for the conversation to grow: a shorter one fits
  if (isCapacityOverflow(message)) return "capacity";
  if (
    status === 429 ||
    /throttl|too many requests|rate.?limit|\b429\b/.test(text)
  ) {
    return "throttled";
  }
  return "other";
}

export function appendFailure(
  failures: RequestFailure[] | undefined,
  failure: RequestFailure,
): RequestFailure[] {
  const next = [...(failures ?? []), failure];
  return next.length > FAILURES_MAX ? next.slice(-FAILURES_MAX) : next;
}

export function countFailures(
  failures: RequestFailure[] | undefined,
): Record<RequestFailureKind, number> {
  const counts = { throttled: 0, overloaded: 0, capacity: 0, other: 0 };
  for (const f of failures ?? []) counts[f.kind]++;
  return counts;
}
