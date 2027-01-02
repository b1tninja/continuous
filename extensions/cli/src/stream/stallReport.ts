import { describeSilence } from "core/llm/streamDeadline.js";

import { stallOf, STREAM_STALL_ENV, type StallFacts } from "./streamStall.js";

/**
 * How a stalled stream is named where nobody sits at the prompt: a Loop
 * worker's report and a `cn serve` turn. The sentence of streamStall.ts
 * speaks of text "shown above", which neither has.
 *
 * The stalled request is not sent again. streamStall.ts throws outside the
 * backoff wrapper for that reason, and midReplyDrop.ts leaves stalls out of
 * its recovery: the wait was already minutes long, a second one on the same
 * server would double it, and a half-finished reply must not pass for an
 * answer. What follows is the caller's usual handling of a failed turn:
 * - a Loop worker's run counts as one attempt, so the loop runs the item
 *   again from the start only while the item has attempts left;
 * - a `cn serve` turn ends, and a loop it belonged to stops until resumed.
 */

/** "The model's stream stalled: it was silent for 2 minutes mid-reply" */
function whatStalled({ silentMs, sawChunk }: StallFacts): string {
  if (silentMs === undefined) {
    return "The model's stream stalled: it stopped sending";
  }
  const silence = describeSilence(silentMs);
  return sawChunk
    ? `The model's stream stalled: it was silent for ${silence} in the middle of its reply`
    : `The model's stream stalled: it sent nothing for ${silence}`;
}

/** The error a Loop worker hands back for a stall, or undefined. */
export function workerStallError(error: unknown): string | undefined {
  const stall = stallOf(error);
  if (!stall) return undefined;
  return `${whatStalled(stall)}. The request was ended and not retried, this run's changes were dropped, and the run counts as one attempt.`;
}

/** Why a loop stopped when one of its turns stalled, or undefined. */
export function loopStallStop(error: unknown): string | undefined {
  const stall = stallOf(error);
  if (!stall) return undefined;
  return `${whatStalled(stall)}, so the loop stopped. Resume to go on.`;
}

/** Why a loop stopped when one of its turns failed. */
export function loopFailureStop(error: unknown): string {
  return (
    loopStallStop(error) ??
    "A turn failed while the loop was running. Resume to go on."
  );
}

/**
 * The history line of a `cn serve` turn that stalled, or undefined. It keeps
 * the "Error: " every failed turn starts with.
 */
export function serveStallMessage(error: unknown): string | undefined {
  const stall = stallOf(error);
  if (!stall) return undefined;
  const kept = stall.sawChunk
    ? "The message is kept; the part of the reply that arrived is not."
    : "The message is kept.";
  return `Error: ${whatStalled(stall)}, so the request was ended and not retried. ${kept} Send "continue" to ask again, or allow a longer silence with ${STREAM_STALL_ENV}.`;
}
