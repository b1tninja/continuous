import {
  type PromptSegment,
  firstChangedVsPrev,
} from "core/llm/promptSegments.js";

/**
 * Prompt-cache misses of this run, with the cause when the request's own
 * segments name one (plans/ROADMAP.md J8). The CLI has no ledger like the
 * IDE's: it keeps the previous request's segment manifest (ids, sizes and
 * hashes, never text) and its input count, and compares them with the next
 * request. A cause is only ever named from what differs between the two
 * requests: the model, the compaction summary the conversation starts from,
 * the tool results left out to fit, or a segment. Where nothing differs the
 * cause is absent, never guessed. The first three are what the person or the
 * CLI did on purpose, so they count as expected rebuilds and not as misses,
 * as in the IDE's summary (gui/src/util/cacheLedger.ts).
 */

/** A request that read less than this share of the previous prompt missed. */
export const MISS_READ_SHARE = 0.5;

/** The IDE's words for a model switch (gui/src/util/cacheSafeguards.ts). */
export const MODEL_CHANGED_CAUSE = "the model changed";
export const COMPACTED_CAUSE = "the conversation was compacted";
export const LEFT_OUT_CAUSE =
  "old tool results were left out to fit the context window";
const EXPECTED = new Set([
  MODEL_CHANGED_CAUSE,
  COMPACTED_CAUSE,
  LEFT_OUT_CAUSE,
]);

export interface LastMiss {
  /** When the missed request finished, epoch milliseconds. */
  at: number;
  /** Input tokens that had to be processed again instead of read. */
  rewrittenTokens: number;
  /** In words: another model, a compaction, or the first prefix segment that changed; absent if none did. */
  cause?: string;
}

export interface CacheMissState {
  misses: number;
  lastMiss?: LastMiss;
  expectedRebuilds?: number;
  lastRebuild?: LastMiss;
}

/** What a request is compared on besides its segments. */
export interface RequestCacheFacts {
  /** The model the request goes to. */
  model?: string;
  /** A hash of the compaction summary its conversation starts from; "" for none. */
  checkpoint?: string;
  /** How many old tool results were left out to fit the window. */
  leftOut?: number;
  /**
   * Not the session's conversation: a compaction's summary request or a
   * subagent's. Its tokens count in the read share; it is compared with
   * nothing, so the next conversation request is compared with the last one.
   */
  side?: boolean;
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

interface NotedRequest {
  segments: readonly PromptSegment[];
  facts: RequestCacheFacts;
}

/**
 * Why `after` could not read `before`'s cache, when known. The model comes
 * first, as in the IDE; a compaction and left-out results come before the
 * segments because they add tools of their own (Recall, SearchHistory).
 */
export function requestChangeCause(
  before: NotedRequest,
  after: NotedRequest,
): string | undefined {
  const a = before.facts;
  const b = after.facts;
  if (a.model && b.model && a.model !== b.model) return MODEL_CHANGED_CAUSE;
  if (
    a.checkpoint !== undefined &&
    b.checkpoint &&
    a.checkpoint !== b.checkpoint
  )
    return COMPACTED_CAUSE;
  if (a.leftOut !== undefined && (b.leftOut ?? 0) > a.leftOut)
    return LEFT_OUT_CAUSE;
  return segmentChangeCause(
    firstChangedVsPrev(after.segments, before.segments),
  );
}

let current: NotedRequest | undefined;
let previous: NotedRequest | undefined;
let previousInput = 0;
let previousCached = false;
let totalInput = 0;
let totalRead = 0;
let state: CacheMissState = { misses: 0 };

export function resetCacheMiss(): void {
  current = undefined;
  previous = undefined;
  previousInput = 0;
  previousCached = false;
  totalInput = 0;
  totalRead = 0;
  state = { misses: 0 };
}

/** The manifest of the request about to be sent. */
export function noteRequestSegments(
  segments: readonly PromptSegment[],
  facts: RequestCacheFacts = {},
): void {
  current = { segments, facts };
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
  totalInput += inputTokens;
  totalRead += readTokens;
  if (current?.facts.side) {
    current = undefined;
    return;
  }
  if (
    previousCached &&
    previousInput > 0 &&
    readTokens < previousInput * MISS_READ_SHARE
  ) {
    const event: LastMiss = {
      at: args.now ?? Date.now(),
      rewrittenTokens: Math.max(0, previousInput - readTokens),
      cause:
        current && previous ? requestChangeCause(previous, current) : undefined,
    };
    if (event.cause && EXPECTED.has(event.cause)) {
      state.expectedRebuilds = (state.expectedRebuilds ?? 0) + 1;
      state.lastRebuild = event;
    } else {
      state.misses += 1;
      state.lastMiss = event;
    }
  }
  previous = current;
  previousInput = inputTokens;
  previousCached = readTokens > 0 || writeTokens > 0;
  current = undefined;
}

export interface MissSnapshot {
  secondsAgo: number;
  rewrittenTokens: number;
  cause?: string;
}

const snapshotOf = (m: LastMiss, now: number): MissSnapshot => ({
  secondsAgo: Math.max(0, Math.round((now - m.at) / 1000)),
  rewrittenTokens: m.rewrittenTokens,
  ...(m.cause && { cause: m.cause }),
});

/** The counts for `GET /state`: `secondsAgo` is computed at the call. */
export function cacheMissSnapshot(now: number = Date.now()): {
  misses: number;
  readShare?: number;
  lastMiss?: MissSnapshot;
  expectedRebuilds?: number;
  lastRebuild?: MissSnapshot;
} {
  const { lastMiss, expectedRebuilds, lastRebuild } = state;
  return {
    misses: state.misses,
    ...(totalInput > 0 && {
      readShare:
        Math.round(Math.min(1, Math.max(0, totalRead / totalInput)) * 1000) /
        1000,
    }),
    ...(lastMiss && { lastMiss: snapshotOf(lastMiss, now) }),
    ...(expectedRebuilds &&
      lastRebuild && {
        expectedRebuilds,
        lastRebuild: snapshotOf(lastRebuild, now),
      }),
  };
}

const times = (v: number) =>
  v === 1 ? "once" : `${v.toLocaleString("en-US")} times`;

/**
 * The miss line for the exit summary, with the expected rebuilds after it,
 * or undefined when there were neither.
 */
export function formatCacheMiss(now: number = Date.now()): string | undefined {
  const { misses, lastMiss, expectedRebuilds, lastRebuild } =
    cacheMissSnapshot(now);
  const rebuilt =
    expectedRebuilds && lastRebuild
      ? `rebuilt ${times(expectedRebuilds)} as expected (last: ${lastRebuild.cause})`
      : undefined;
  if (misses === 0 || !lastMiss) {
    return rebuilt && `Prompt cache ${rebuilt}`;
  }
  const cause = lastMiss.cause ? `: ${lastMiss.cause}` : "";
  return (
    `Prompt cache missed ${times(misses)}; the last rewrote ` +
    `${lastMiss.rewrittenTokens.toLocaleString("en-US")} tokens${cause}` +
    (rebuilt ? `; also ${rebuilt}` : "")
  );
}
