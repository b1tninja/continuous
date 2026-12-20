import { AsyncLocalStorage } from "node:async_hooks";

import type { ChatMessage, RetryNotice } from "../index.js";
import { isDroppedConnectionError } from "./utils/streamRetry.js";

/**
 * The notice that a failed model request is tried again after a wait, for the
 * activity line: which try comes next, of how many at most, how long the wait
 * is and a fixed label for why. It travels as an empty assistant message with
 * `retryNotice` set, the way `promptProgress` and `recoveryHold` do, and the
 * same code keeps it out of the reply, the saved history and the next request
 * (gui/src/util/promptProgress.ts splitPromptProgress).
 *
 * The retries happen deep inside a provider's own fetch, where nothing can be
 * yielded, so they report to the request that is being streamed through an
 * AsyncLocalStorage scope (withRetryNotices). A retry outside such a scope
 * (an embedding, an autocomplete) reports to nobody.
 */

type Sink = (notice: RetryNotice) => void;

const scope = new AsyncLocalStorage<Sink>();

/** Tell the request being streamed, if any, that it is retried after a wait. */
export function reportRetry(notice: RetryNotice): void {
  scope.getStore()?.(notice);
}

/**
 * The fixed label for why a request is retried. Never the provider's text,
 * which can carry request ids or parts of a key.
 */
export function retryReasonOf(error: unknown): RetryNotice["reason"] {
  if (isDroppedConnectionError(error)) return "connection lost";
  const e = (error ?? {}) as {
    message?: string;
    name?: string;
    status?: number;
    response?: { status?: number };
    $metadata?: { httpStatusCode?: number };
  };
  const status = e.response?.status ?? e.status ?? e.$metadata?.httpStatusCode;
  const text = `${e.name ?? ""} ${e.message ?? ""}`.toLowerCase();
  if (
    status === 429 ||
    /"code"\s*:\s*429|throttlingexception|too many requests|rate limit/.test(
      text,
    )
  ) {
    return "rate limited";
  }
  if (
    status === 503 ||
    status === 529 ||
    /overloaded|service unavailable|malformed json/.test(text)
  ) {
    return "server overloaded";
  }
  return "server error";
}

/** An onRetry callback (withExponentialBackoff, streamRetry) that reports. */
export function reportRetryOf(info: {
  attempt: number;
  of: number;
  waitMs: number;
  error: unknown;
}): void {
  reportRetry({
    attempt: info.attempt,
    of: info.of,
    waitMs: info.waitMs,
    reason: retryReasonOf(info.error),
  });
}

/** The empty assistant message that carries a notice, or its end. */
export function retryNoticeMessage(notice: RetryNotice | "end"): ChatMessage {
  return { role: "assistant", content: "", retryNotice: notice };
}

export function isRetryNoticeMessage(message: ChatMessage): boolean {
  return message.role === "assistant" && !!message.retryNotice;
}

/**
 * Streams `start()` with retries reported: a retry inside it (at any depth of
 * awaits) is yielded as a notice while the stream waits, and the first item
 * of the try after it is preceded by the notice's end. Everything else passes
 * through unchanged and in order.
 */
export async function* withRetryNotices<T>(
  start: () => AsyncIterable<T>,
  toItem: (notice: RetryNotice | "end") => T,
): AsyncGenerator<T> {
  const pending: RetryNotice[] = [];
  let wake: (() => void) | undefined;
  const sink: Sink = (notice) => {
    pending.push(notice);
    wake?.();
  };
  const iterator = scope.run(sink, () => start()[Symbol.asyncIterator]());
  let shown = false;
  let finished = false;
  try {
    while (true) {
      const next = scope.run(sink, () => iterator.next());
      // Rejections are taken by the race below; this only keeps a rejection
      // that arrives while a notice is being handed over from counting as
      // unhandled
      next.catch(() => {});
      let result: IteratorResult<T> | undefined;
      while (!result) {
        const notice = pending.shift();
        if (notice) {
          shown = true;
          yield toItem(notice);
          continue;
        }
        const woken = new Promise<undefined>((resolve) => {
          wake = () => resolve(undefined);
        });
        result = await Promise.race([next, woken]);
        wake = undefined;
      }
      if (result.done) {
        finished = true;
        return;
      }
      if (shown) {
        shown = false;
        yield toItem("end");
      }
      yield result.value;
    }
  } finally {
    // Stopped early by the consumer: let the inner stream clean up. Not
    // awaited: a try still waiting on its request ends with the request's
    // own signal, and the consumer need not wait for that
    if (!finished) void iterator.return?.()?.catch(() => {});
  }
}
