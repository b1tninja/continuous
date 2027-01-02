import type { CompactionPlan } from "core/util/compactionPlan";
import type { CompactionSpan } from "core/util/compactionSpan";
import type { CompactionPrefix } from "../../util/compactionPrefix";
import type { IIdeMessenger } from "../../context/IdeMessenger";

/**
 * Summary requests in flight, and what each session remembers about its
 * compactions. Everything here is keyed by request or by session, so chats
 * that run side by side do not see each other's state.
 */

export type SummaryOutcome =
  | { kind: "summary"; summary: string }
  | { kind: "aborted" }
  | { kind: "failed"; reason: string };

export const NO_SUMMARY = "the model returned no summary";

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Asks core for the summary of the history up to `index`. Never throws. */
export async function requestSummary(
  messenger: IIdeMessenger,
  request: {
    sessionId: string;
    index: number;
    prefix?: CompactionPrefix;
    requestId: string;
    lighter?: boolean;
  },
): Promise<SummaryOutcome> {
  try {
    const response = await messenger.request("conversation/summarize", request);
    if (response.status !== "success") {
      return { kind: "failed", reason: response.error };
    }
    const content = response.content;
    if (content && "summary" in content && content.summary.trim()) {
      return { kind: "summary", summary: content.summary };
    }
    if (content && "aborted" in content && content.aborted) {
      return { kind: "aborted" };
    }
    return {
      kind: "failed",
      reason:
        content && "error" in content && content.error
          ? content.error
          : NO_SUMMARY,
    };
  } catch (error) {
    return { kind: "failed", reason: errorText(error) };
  }
}

/** A background summary that a compaction due now can wait for. */
export interface BackgroundSummary {
  requestId: string;
  sessionId: string;
  plan: CompactionPlan;
  span: CompactionSpan;
  startedAt: number;
  /** Settles with the summary, the first request quoted. */
  outcome: Promise<SummaryOutcome>;
  /** Taken over by a compaction: the preparer no longer cancels it. */
  adopted: boolean;
  abort(): void;
  settle(outcome: SummaryOutcome): void;
}

const flights = new Map<string, BackgroundSummary>();

export function startFlight(args: {
  requestId: string;
  sessionId: string;
  plan: CompactionPlan;
  span: CompactionSpan;
  messenger: IIdeMessenger;
}): BackgroundSummary {
  let resolve!: (outcome: SummaryOutcome) => void;
  const outcome = new Promise<SummaryOutcome>((r) => (resolve = r));
  const flight: BackgroundSummary = {
    requestId: args.requestId,
    sessionId: args.sessionId,
    plan: args.plan,
    span: args.span,
    startedAt: Date.now(),
    outcome,
    adopted: false,
    abort: () => {
      // A stopped request is not offered to anyone else
      flights.delete(args.requestId);
      args.messenger.post("abort", undefined, args.requestId);
    },
    settle: (result) => {
      flights.delete(args.requestId);
      resolve(result);
    },
  };
  flights.set(args.requestId, flight);
  return flight;
}

export function flightFor(
  requestId: string | undefined,
): BackgroundSummary | undefined {
  return requestId === undefined ? undefined : flights.get(requestId);
}

/** Whether a compaction has taken over this session's background summary. */
export function adoptedIn(sessionId: string): boolean {
  for (const flight of flights.values()) {
    if (flight.sessionId === sessionId && flight.adopted) return true;
  }
  return false;
}

/** Takes over `flight` and waits for it. `signal` stops it. */
export async function awaitFlight(
  flight: BackgroundSummary,
  signal?: AbortSignal,
): Promise<SummaryOutcome> {
  flight.adopted = true;
  if (signal?.aborted) {
    flight.abort();
    return { kind: "aborted" };
  }
  const onAbort = () => flight.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const outcome = await flight.outcome;
    return signal?.aborted ? { kind: "aborted" } : outcome;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

const stops = new Map<string, () => void>();

/** What Stop on the compaction indicator does for `requestId`. */
export function onStopRequest(requestId: string, stop: () => void): () => void {
  stops.set(requestId, stop);
  return () => void stops.delete(requestId);
}

/** Runs the stop registered for `requestId`. False when there is none. */
export function stopRequest(requestId: string): boolean {
  const stop = stops.get(requestId);
  stop?.();
  return !!stop;
}

export type CompactionFailureKind =
  /** The summary request failed. */
  | "summary"
  /** The summarised messages changed meanwhile. */
  | "stale"
  /** The session could not be saved or loaded. */
  | "storage"
  /** The summary was made and still leaves too little room. */
  | "room"
  /** Compaction keeps being needed right after the last one. */
  | "thrash";

export interface CompactionFailure {
  kind: CompactionFailureKind;
  reason: string;
  /** Summary requests made. */
  attempts?: number;
  /** Tokens after the compaction, for "room". */
  after?: number;
  /** The fixed part (system message, tools) is most of it. */
  headHeavy?: boolean;
}

/** Compactions in a row, each soon after the one before, that stop the loop. */
export const THRASH_LIMIT = 3;
/** "Soon after": this many replies or fewer since the last compaction. */
export const THRASH_ROUNDS = 3;
/** Failed background summaries in one stretch before none is started. */
export const BACKGROUND_FAILURE_LIMIT = 2;

interface SessionMemory {
  failure?: CompactionFailure;
  /** Where the stretch starts in which a compaction gave up. */
  gaveUpAt?: number;
  /** Automatic compactions: history length when applied, and the run so far. */
  last?: { at: number; summaryAt: number; item: Item; quick: number };
}

const sessions = new Map<string, SessionMemory>();

function memory(sessionId: string): SessionMemory {
  let m = sessions.get(sessionId);
  if (!m) sessions.set(sessionId, (m = {}));
  return m;
}

export function noteFailure(
  sessionId: string,
  failure: CompactionFailure | undefined,
): void {
  memory(sessionId).failure = failure;
}

/**
 * A compaction of the stretch from `spanStart` gave up: the background
 * summary does not try the same again behind the notice.
 */
export function noteGaveUp(sessionId: string, spanStart?: number): void {
  memory(sessionId).gaveUpAt = spanStart;
}

export function gaveUpIn(sessionId: string, spanStart: number): boolean {
  return sessions.get(sessionId)?.gaveUpAt === spanStart;
}

export function failureOf(sessionId: string): CompactionFailure | undefined {
  return sessions.get(sessionId)?.failure;
}

type Item = {
  message: { role: string; id?: string };
  conversationSummary?: string;
};

function repliesSince(history: readonly Item[], from: number): number {
  let n = 0;
  for (let i = from; i < history.length; i++) {
    if (history[i].message.role === "assistant") n++;
  }
  return n;
}

function quickRun(sessionId: string, history: readonly Item[]): number {
  const last = sessions.get(sessionId)?.last;
  const item = last && history[last.summaryAt];
  if (
    !last ||
    !item?.conversationSummary ||
    item.conversationSummary !== last.item.conversationSummary ||
    item.message.id !== last.item.message.id
  ) {
    return 0;
  }
  if (history.length < last.at) return 0;
  return repliesSince(history, last.at) <= THRASH_ROUNDS ? last.quick + 1 : 0;
}

/** Whether one more automatic compaction now would be a loop. */
export function isThrashing(
  sessionId: string,
  history: readonly Item[],
): boolean {
  return quickRun(sessionId, history) >= THRASH_LIMIT;
}

export function noteCompacted(
  sessionId: string,
  history: readonly Item[],
  summaryAt: number,
): void {
  const m = memory(sessionId);
  m.last = {
    at: history.length,
    summaryAt,
    item: history[summaryAt],
    quick: quickRun(sessionId, history),
  };
}

export function forgetThrash(sessionId: string): void {
  memory(sessionId).last = undefined;
}

/**
 * Failed background summaries, kept by one preparer. In a running loop
 * every change to the history would otherwise start another.
 */
export class BackgroundFailures {
  private last: { key: string; failures: number; length: number } | undefined;

  note(key: string, length: number): void {
    const before = this.last?.key === key ? this.last.failures : 0;
    this.last = { key, failures: before + 1, length };
  }

  /** The same history already failed, or this stretch failed too often. */
  holdsBack(key: string, length: number): boolean {
    const b = this.last;
    if (!b || b.key !== key) return false;
    return b.failures >= BACKGROUND_FAILURE_LIMIT || b.length === length;
  }
}

/** For tests. */
export function resetCompactionMemory(): void {
  sessions.clear();
  flights.clear();
  stops.clear();
}
