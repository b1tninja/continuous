/**
 * Letting the rest of the process run in the middle of long work.
 *
 * Node runs one thing at a time. Work made of `await`s on promises that are
 * already resolved (a walk of folders whose listings are cached, say) never
 * leaves the microtask queue, so no timer fires and no reply from a child
 * process is read until it ends. In the editor that is the extension host:
 * every extension, and every MCP server's timers and replies, wait behind it.
 * A walk of a big workspace held it up for seconds at a time.
 *
 * `createYielder` returns a function to await at the top of a loop: free
 * while the budget lasts, and when more than `budgetMs` has passed since it
 * last let go, it waits one turn of the event loop (after the timers and I/O
 * that are due have run) and starts a new budget.
 */

/** One turn of the event loop: timers and I/O that are due run before this resolves. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === "function") setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/** Long enough to be cheap, short enough that a reply or a timer waits a frame at most. */
export const DEFAULT_YIELD_BUDGET_MS = 8;

export function createYielder(
  budgetMs: number = DEFAULT_YIELD_BUDGET_MS,
  now: () => number = Date.now,
  yieldNow: () => Promise<void> = yieldToEventLoop,
): () => Promise<void> {
  let since = now();
  return async () => {
    if (now() - since < budgetMs) return;
    await yieldNow();
    since = now();
  };
}
