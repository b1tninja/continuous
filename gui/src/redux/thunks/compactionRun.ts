import type { ModelDescription } from "core";
import {
  SUMMARY_RETRY_DELAY_MS,
  summaryRetryFor,
} from "core/util/compactionFallback";
import {
  type CompactionPlan,
  firstAfterSummary,
} from "core/util/compactionPlan";
import {
  captureSpan,
  type CompactionSpan,
  spanChange,
} from "core/util/compactionSpan";
import { countModelTokens } from "core/llm/contextBreakdown";
import { v4 as uuidv4 } from "uuid";
import { noteChatDebug } from "../../util/chatDebugLog";
import type { CompactionPrefix } from "../../util/compactionPrefix";
import {
  applyPreparedSummary,
  restoreAppliedSummary,
  setCompactionLoading,
  setCompactionPlan,
  setPreparedCompaction,
} from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState, ThunkExtrasType } from "../store";
import {
  awaitFlight,
  type BackgroundSummary,
  type CompactionFailure,
  errorText,
  flightFor,
  forgetThrash,
  isThrashing,
  noteCompacted,
  noteFailure,
  noteGaveUp,
  onStopRequest,
  requestSummary,
  type SummaryOutcome,
  THRASH_LIMIT,
  THRASH_ROUNDS,
} from "./compactionFlights";
import {
  estimatedFill,
  forceAtTokens,
  isLocalModel,
  nextCompactionPlan,
  plannedCompactionEnabled,
  planWithRoom,
  stateAfterCompaction,
  withQuotedRequest,
} from "./prepareCompaction";
import { persistAppliedCompaction, saveSessionNow } from "./session";

/**
 * One compaction at a tool round, from the need to a saved summary
 * (plans/research/compaction-sota-2027-01-01.md):
 *
 *  1. a ready summary is saved; one still being made in the background is
 *     waited for;
 *  2. otherwise one is made, and tried once more when that can help;
 *  3. it is saved only if the messages it summarises are unchanged;
 *  4. when the prompt is still over the limit afterwards, one more
 *     compaction covers what was left.
 */

export type CompactionRunResult =
  "none" | "applied-prepared" | "summarized" | "aborted" | "failed";

export const STALE_REASON =
  "the conversation changed while the summary was made";

/** Summary requests one compaction makes at most for the same span. */
export const MAX_SUMMARY_ATTEMPTS = 2;

export interface CompactionRun {
  plan: CompactionPlan;
  model: ModelDescription;
  prepared?: { index: number; summary: string };
  dispatch: AppThunkDispatch;
  getState: () => RootState;
  extra: ThunkExtrasType;
  signal?: AbortSignal;
  prefix: (state: RootState) => CompactionPrefix | undefined;
  /**
   * The person asked for this one: it runs on any model, past the loop
   * guard, and starts with the lighter request after an earlier failure.
   */
  asked?: { lighter?: boolean };
  /** The caller checks the result itself and allows one compaction only. */
  single?: boolean;
}

function snapshotBeforeSummary(state: RootState, index: number) {
  const item = state.session.history[index];
  if (!item) return undefined;
  return {
    index,
    item,
    usage: state.session.usage,
    promptCache: state.session.promptCache,
    contextPercentage: state.session.contextPercentage,
    sentToolList: state.session.sentToolList,
    applyToolChangesNext: state.session.applyToolChangesNext,
    toolChangeChoiceMade: state.session.toolChangeChoiceMade,
    thinkingCutAt: state.session.thinkingCutAt,
    isPruned: state.session.isPruned,
    contextRemovalUndo: state.session.contextRemovalUndo,
    compactionPlan: state.session.compactionPlan,
    preparedCompaction: state.session.preparedCompaction,
    compactionHold: state.session.compactionHold,
  };
}

type Step =
  | { done: "applied-prepared" | "summarized"; index: number }
  | { done: "none" | "aborted" | "failed" };

class Run {
  readonly sessionId: string;
  /** From the plain estimate to the tokens the plan was made in. */
  readonly scale: number;
  readonly forceAt: number;
  private loadingAt: number | undefined;

  constructor(readonly run: CompactionRun) {
    const state = run.getState();
    this.sessionId = state.session.id;
    this.forceAt = forceAtTokens(run.plan, run.model);
    const plain = estimatedFill(state)?.total ?? 0;
    this.scale = plain > 0 ? run.plan.tokens.total / plain : 1;
  }

  fail(failure: CompactionFailure): { done: "failed" } {
    noteFailure(this.sessionId, failure);
    return { done: "failed" };
  }

  get stopped(): boolean {
    return !!this.run.signal?.aborted;
  }

  get mayMake(): boolean {
    const { model, asked } = this.run;
    return !!asked || (isLocalModel(model) && plannedCompactionEnabled(model));
  }

  show(
    plan: CompactionPlan,
    requestId: string,
    startedAt = Date.now(),
    note?: string,
  ) {
    const index = plan.spanEnd - 1;
    if (this.loadingAt !== undefined && this.loadingAt !== index) this.hide();
    this.loadingAt = index;
    this.run.dispatch(
      setCompactionLoading({
        index,
        loading: true,
        startedAt,
        spanTokens: plan.tokens.span,
        requestId,
        ...(note && { note }),
      }),
    );
  }

  hide() {
    if (this.loadingAt === undefined) return;
    this.run.dispatch(
      setCompactionLoading({ index: this.loadingAt, loading: false }),
    );
    this.loadingAt = undefined;
  }

  /** Saves `summary` on item `index`, or puts everything back. */
  async save(
    index: number,
    summary: string,
    missing: string,
  ): Promise<boolean> {
    const { dispatch, getState, extra } = this.run;
    const snapshot = snapshotBeforeSummary(getState(), index);
    try {
      dispatch(applyPreparedSummary({ index, summary }));
      if (!getState().session.history[index]?.conversationSummary) {
        this.fail({ kind: "storage", reason: missing });
        return false;
      }
      try {
        await persistAppliedCompaction(getState, extra.ideMessenger);
      } catch (error) {
        if (snapshot) dispatch(restoreAppliedSummary(snapshot));
        throw error;
      }
      return true;
    } catch (error) {
      this.fail({ kind: "storage", reason: errorText(error) });
      return false;
    }
  }

  /**
   * The prompt's size now. The next round compacts when either the plan's
   * count or the plain estimate is over the limit, so the larger decides.
   */
  fill(state = this.run.getState()) {
    const plain = estimatedFill(state);
    if (!plain) return undefined;
    const scale = Math.max(1, this.scale);
    return {
      head: Math.round(plain.head * scale),
      total: Math.round(plain.total * scale),
    };
  }

  holds(span: CompactionSpan): boolean {
    const { session } = this.run.getState();
    return session.id === this.sessionId && !spanChange(session.history, span);
  }
}

/** The background summary this compaction can wait for, if any. */
function usableFlight(r: Run): BackgroundSummary | undefined {
  const state = r.run.getState();
  const running = state.session.preparedCompaction;
  if (running?.status !== "running" || !running.requestId) return undefined;
  const flight = flightFor(running.requestId);
  if (!flight || r.run.single || flight.sessionId !== r.sessionId) {
    return undefined;
  }
  // The plan keeps a held summary's boundary while that is worth using
  return flight.plan.spanEnd === r.run.plan.spanEnd && r.holds(flight.span)
    ? flight
    : undefined;
}

function dropFlight(r: Run) {
  const { getState, dispatch, extra } = r.run;
  const running = getState().session.preparedCompaction;
  if (running?.status !== "running" || !running.requestId) return;
  const flight = flightFor(running.requestId);
  if (flight) flight.abort();
  else extra.ideMessenger.post("abort", undefined, running.requestId);
  if (getState().session.preparedCompaction?.requestId === running.requestId) {
    dispatch(setPreparedCompaction(undefined));
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** One summary request, stopped with the turn. */
async function ask(
  r: Run,
  plan: CompactionPlan,
  lighter: boolean,
  note: string | undefined,
  before?: (signal: AbortSignal) => Promise<void>,
): Promise<SummaryOutcome | { kind: "storage"; reason: string }> {
  const { getState, extra, prefix } = r.run;
  const requestId = uuidv4();
  const head = lighter ? undefined : prefix(getState());
  // Stopped with the turn, or alone from the compaction's own Stop
  const own = new AbortController();
  const signal = own.signal;
  const stop = () => own.abort();
  const onAbort = () => extra.ideMessenger.post("abort", undefined, requestId);
  signal.addEventListener("abort", onAbort);
  r.run.signal?.addEventListener("abort", stop);
  const forget = onStopRequest(requestId, stop);
  r.show(plan, requestId, Date.now(), note);
  try {
    try {
      // Core reads the span from the saved session
      await saveSessionNow(getState, extra.ideMessenger);
    } catch (error) {
      return { kind: "storage", reason: errorText(error) };
    }
    if (before) await before(signal);
    if (r.stopped || signal.aborted) return { kind: "aborted" };
    const outcome = await requestSummary(extra.ideMessenger, {
      sessionId: r.sessionId,
      index: plan.spanEnd - 1,
      prefix: head,
      requestId,
      ...(lighter && { lighter: true }),
    });
    return r.stopped || signal.aborted ? { kind: "aborted" } : outcome;
  } finally {
    forget();
    r.run.signal?.removeEventListener("abort", stop);
  }
}

/** Makes a summary of `plan`'s span, with one more try when that can help. */
async function make(
  r: Run,
  plan: CompactionPlan,
  earlier?: string,
): Promise<
  | { kind: "summary"; summary: string; span: CompactionSpan }
  | { kind: "step"; step: Step }
> {
  const { getState, dispatch, asked } = r.run;
  const span = captureSpan(getState().session.history, plan.spanEnd);
  dispatch(setCompactionPlan(plan));
  let lighter = !!asked?.lighter;
  let note: string | undefined;
  let delay = 0;
  if (earlier !== undefined) {
    const retry = summaryRetryFor(earlier);
    if (!retry) {
      return {
        kind: "step",
        step: r.fail({ kind: "summary", reason: earlier, attempts: 1 }),
      };
    }
    lighter = retry === "lighter";
    note = "Trying again";
  }
  const limit = earlier !== undefined ? 1 : MAX_SUMMARY_ATTEMPTS;
  for (let attempt = 1; ; attempt++) {
    const outcome = await ask(
      r,
      plan,
      lighter,
      note,
      delay ? (stop) => wait(delay, stop) : undefined,
    );
    if (outcome.kind === "summary") {
      return { kind: "summary", summary: outcome.summary, span };
    }
    if (outcome.kind === "aborted") {
      return { kind: "step", step: { done: "aborted" } };
    }
    if (outcome.kind === "storage") {
      return {
        kind: "step",
        step: r.fail({ kind: "storage", reason: outcome.reason }),
      };
    }
    const retry = attempt < limit ? summaryRetryFor(outcome.reason) : undefined;
    // The same lighter request again would fail the same way
    if (!retry || (lighter && retry === "lighter")) {
      return {
        kind: "step",
        step: r.fail({
          kind: "summary",
          reason: outcome.reason,
          attempts: attempt + (earlier !== undefined ? 1 : 0),
        }),
      };
    }
    noteChatDebug(
      "context-window",
      `The summary request failed (${outcome.reason}). Trying once more${retry === "lighter" ? " with a smaller request" : ""}.`,
    );
    if (retry === "lighter") lighter = true;
    delay = retry === "again" ? SUMMARY_RETRY_DELAY_MS : 0;
    note = "Trying again";
  }
}

/** Saves a finished summary after checking it still fits and helps. */
async function keep(
  r: Run,
  plan: CompactionPlan,
  span: CompactionSpan,
  summary: string,
  done: "applied-prepared" | "summarized",
): Promise<Step> {
  const index = plan.spanEnd - 1;
  if (!r.holds(span)) return r.fail({ kind: "stale", reason: STALE_REASON });
  const size = countModelTokens(summary, r.run.model.model) * r.scale;
  if (!r.run.single && plan.tokens.span > 0 && size >= plan.tokens.span) {
    return r.fail({
      kind: "room",
      reason: "the summary was no shorter than the messages it would replace",
      after: plan.tokens.total,
    });
  }
  const saved = await r.save(
    index,
    summary,
    "the summary was not saved on the item",
  );
  return saved ? { done, index } : { done: "failed" };
}

async function makeAndKeep(
  r: Run,
  plan: CompactionPlan,
  earlier?: string,
): Promise<Step> {
  let current = plan;
  for (let round = 0; ; round++) {
    const made = await make(r, current, round === 0 ? earlier : undefined);
    if (made.kind === "step") return made.step;
    const after = r.run.getState();
    if (
      round === 0 &&
      !r.run.single &&
      after.session.id === r.sessionId &&
      spanChange(after.session.history, made.span) === "edited"
    ) {
      // An edit landed inside the span: summarise it once more as it is now
      const again = nextCompactionPlan(after, current.window);
      if (again) {
        current = again;
        continue;
      }
    }
    return keep(
      r,
      current,
      made.span,
      withQuotedRequest(after, current, made.summary),
      "summarized",
    );
  }
}

async function first(r: Run): Promise<Step> {
  const { run } = r;
  if (run.prepared) {
    const saved = await r.save(
      run.prepared.index,
      run.prepared.summary,
      "the prepared summary was not saved on the item",
    );
    return saved
      ? { done: "applied-prepared", index: run.prepared.index }
      : { done: "failed" };
  }
  // A summary already being made costs nothing more, on any model
  const flight =
    run.asked || plannedCompactionEnabled(run.model)
      ? usableFlight(r)
      : undefined;
  let earlier: string | undefined;
  if (flight) {
    r.show(flight.plan, flight.requestId, flight.startedAt);
    const own = new AbortController();
    const stop = () => own.abort();
    if (run.signal?.aborted) stop();
    run.signal?.addEventListener("abort", stop);
    const forget = onStopRequest(flight.requestId, stop);
    const outcome = await awaitFlight(flight, own.signal).finally(() => {
      forget();
      run.signal?.removeEventListener("abort", stop);
    });
    if (outcome.kind === "aborted") return { done: "aborted" };
    if (outcome.kind === "summary") {
      return keep(r, flight.plan, flight.span, outcome.summary, "summarized");
    }
    if (outcome.reason !== STALE_REASON) earlier = outcome.reason;
  }
  // A cloud summary costs money; only a ready one is used (C114). Planned
  // compaction off is the same: the loop stops rather than pruning in silence.
  if (!r.mayMake) return { done: "none" };
  dropFlight(r);
  const plan = run.single
    ? run.plan
    : planWithRoom(run.getState(), run.plan, run.model);
  return makeAndKeep(r, plan, earlier);
}

/** After a compaction: one more when the prompt is still over the limit. */
async function ensureRoom(r: Run, step: Step): Promise<Step> {
  if (!("index" in step) || r.run.single) return step;
  const now = r.fill();
  if (!now || now.total < r.forceAt) return step;
  const state = r.run.getState();
  const next = r.mayMake
    ? nextCompactionPlan(state, r.run.plan.window)
    : undefined;
  let result: Step = step;
  let fill = now;
  if (next) {
    // Only when the next cut can bring the prompt under the limit
    const left = r.fill(stateAfterCompaction(state, next.spanEnd - 1, "…"));
    if (left && left.total < r.forceAt) {
      const more = await makeAndKeep(r, next);
      if (more.done === "aborted") return more;
      if ("index" in more) {
        result = more;
        fill = r.fill() ?? now;
        if (fill.total < r.forceAt) return result;
      }
    }
  }
  return r.fail({
    kind: "room",
    reason: "the conversation is still too long after compacting",
    after: fill.total,
    headHeavy: fill.head > fill.total / 2,
  });
}

export async function runCompaction(
  run: CompactionRun,
): Promise<CompactionRunResult> {
  const { session } = run.getState();
  noteFailure(session.id, undefined);
  if (run.asked) forgetThrash(session.id);
  else if (!run.single && isThrashing(session.id, session.history)) {
    noteFailure(session.id, {
      kind: "thrash",
      reason: `the context filled up again within ${THRASH_ROUNDS} steps of compacting, ${THRASH_LIMIT} times in a row`,
      headHeavy: run.plan.tokens.head > run.plan.tokens.total / 2,
    });
    return "failed";
  }
  const r = new Run(run);
  let result: CompactionRunResult = "failed";
  try {
    const step = await first(r);
    const checked = await ensureRoom(r, step);
    if ("index" in step && !run.single) {
      const at = "index" in checked ? checked.index : step.index;
      noteCompacted(r.sessionId, run.getState().session.history, at);
    }
    result = checked.done;
  } catch (error) {
    result = r.fail({ kind: "summary", reason: errorText(error) }).done;
  } finally {
    if (!run.single) {
      noteGaveUp(
        r.sessionId,
        result === "failed"
          ? firstAfterSummary(run.getState().session.history)
          : undefined,
      );
    }
    r.hide();
  }
  return result;
}
