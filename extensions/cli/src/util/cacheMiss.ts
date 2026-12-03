import {
  type PromptSegment,
  firstChangedVsPrev,
} from "core/llm/promptSegments.js";

/**
 * Prompt-cache misses of this run, with the cause when the request's own
 * segments name one (plans/ROADMAP.md J8). The CLI has no ledger like the
 * IDE's: it keeps the previous request's segment manifest (ids, sizes and
 * hashes, never text) and its input count, and compares them with the next
 * request. A cause is only ever named from a segment that differs; where the
 * manifest shows no change the cause is absent, never guessed.
 */

/** A request that read less than this share of the previous prompt missed. */
export const MISS_READ_SHARE = 0.5;

export interface LastMiss {
  /** When the missed request finished, epoch milliseconds. */
  at: number;
  /** Input tokens that had to be processed again instead of read. */
  rewrittenTokens: number;
  /** In words, from the first prefix segment that changed; absent if none did. */
  cause?: string;
}

export interface CacheMissState {
  misses: number;
  lastMiss?: LastMiss;
}

/** What a changed segment id means, in the words the IDE's miss notice uses. */
export function segmentChangeCause(id: string): string | undefined {
  if (id === "first" || id === "none") return undefined;
  if (id.startsWith("tools.mcp")) return "an MCP server's tools changed";
  if (id.startsWith("tools.")) return "the tools changed";
  if (id === "rules.user") return "an instruction file or rule changed";
  if (id.startsWith("env.")) return "the date or git status changed";
  if (id.startsWith("turn.")) return "the mode changed";
  return "the system prompt changed (the base prompt or a rule)";
}

let current: readonly PromptSegment[] | undefined;
let previous: readonly PromptSegment[] | undefined;
let previousInput = 0;
let previousCached = false;
let state: CacheMissState = { misses: 0 };

export function resetCacheMiss(): void {
  current = undefined;
  previous = undefined;
  previousInput = 0;
  previousCached = false;
  state = { misses: 0 };
}

/** The manifest of the request about to be sent. */
export function noteRequestSegments(segments: readonly PromptSegment[]): void {
  current = segments;
}

/**
 * The request finished: `inputTokens` is everything the provider processed
 * (uncached plus read plus written), as `totalInputTokens` gives it. A miss is
 * a request that read under half of what the previous one sent, when that one
 * had used the cache at all (so a provider or model that never caches is not
 * reported as missing).
 */
export function recordCacheOutcome(args: {
  inputTokens: number;
  readTokens: number;
  writeTokens: number;
  now?: number;
}): void {
  const { inputTokens, readTokens, writeTokens } = args;
  if (!(inputTokens > 0)) return;
  if (
    previousCached &&
    previousInput > 0 &&
    readTokens < previousInput * MISS_READ_SHARE
  ) {
    state.misses += 1;
    state.lastMiss = {
      at: args.now ?? Date.now(),
      rewrittenTokens: Math.max(0, previousInput - readTokens),
      cause:
        current && previous
          ? segmentChangeCause(firstChangedVsPrev(current, previous))
          : undefined,
    };
  }
  previous = current;
  previousInput = inputTokens;
  previousCached = readTokens > 0 || writeTokens > 0;
  current = undefined;
}

/** The counts for `GET /state`: `secondsAgo` is computed at the call. */
export function cacheMissSnapshot(now: number = Date.now()): {
  misses: number;
  lastMiss?: { secondsAgo: number; rewrittenTokens: number; cause?: string };
} {
  const m = state.lastMiss;
  return {
    misses: state.misses,
    ...(m && {
      lastMiss: {
        secondsAgo: Math.max(0, Math.round((now - m.at) / 1000)),
        rewrittenTokens: m.rewrittenTokens,
        ...(m.cause && { cause: m.cause }),
      },
    }),
  };
}

/** The miss line for the exit summary, or undefined when nothing missed. */
export function formatCacheMiss(now: number = Date.now()): string | undefined {
  const { misses, lastMiss } = cacheMissSnapshot(now);
  if (misses === 0 || !lastMiss) return undefined;
  const times =
    misses === 1 ? "once" : `${misses.toLocaleString("en-US")} times`;
  const cause = lastMiss.cause ? `: ${lastMiss.cause}` : "";
  return (
    `Prompt cache missed ${times}; the last rewrote ` +
    `${lastMiss.rewrittenTokens.toLocaleString("en-US")} tokens${cause}`
  );
}
