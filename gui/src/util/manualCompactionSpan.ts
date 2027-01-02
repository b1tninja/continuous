import {
  captureSpan,
  type CompactionSpan,
  spanChange,
} from "core/util/compactionSpan";
import { hasUnloaded } from "core/util/unloadedHistory";
import { v4 as uuidv4 } from "uuid";
import { selectRuntime, withSession } from "../redux/sessions/scope";
import {
  applyPreparedSummary,
  setCompactionLoading,
} from "../redux/slices/sessionSlice";
import type { AppThunkDispatch, RootState } from "../redux/store";
import {
  awaitFlight,
  type BackgroundSummary,
  flightFor,
  onStopRequest,
} from "../redux/thunks/compactionFlights";
import { saveCurrentSession } from "../redux/thunks/session";
import { selectSelectedChatModel } from "../redux/slices/configSlice";
import { coreWouldPrune } from "../redux/thunks/compactAtToolRound";
import {
  currentCompactionPlan,
  unscaledCompactionPlan,
} from "../redux/thunks/prepareCompaction";

/**
 * The staleness rule of tool-round compaction for Compact now: a summary is
 * saved only while the messages it was made from are unchanged.
 */

export const MANUAL_STALE =
  "the messages being summarised changed while the summary was made. Try again.";

/** The plan Compact now follows: the one the hold would have used. */
export function manualPlan(state: RootState) {
  const plan = currentCompactionPlan(state);
  if (plan) return plan;
  const model = selectSelectedChatModel(state);
  return model && coreWouldPrune(state, model, 0)
    ? unscaledCompactionPlan(state)
    : undefined;
}

function historyOf(state: RootState, sessionId: string) {
  return selectRuntime(state, sessionId)?.history;
}

export function manualSpan(
  state: RootState,
  sessionId: string,
  index: number,
): CompactionSpan | undefined {
  const history = historyOf(state, sessionId);
  if (!history?.[index]) return undefined;
  const span = captureSpan(history, index + 1);
  // Messages still on disk cannot be compared once they are read in
  return hasUnloaded(history.slice(span.start, span.end)) ? undefined : span;
}

/** Whether the span changed. A session that is gone is left as before. */
export function manualSpanChanged(
  state: RootState,
  sessionId: string,
  span: CompactionSpan | undefined,
): boolean {
  const history = historyOf(state, sessionId);
  if (!span || !history) return false;
  // Compact at an earlier message may sit before a newer summary
  return !!spanChange(history, span, { newest: false });
}

/** The background summary being made for exactly this boundary. */
export function flightAt(
  state: RootState,
  index: number,
): BackgroundSummary | undefined {
  const running = state.session.preparedCompaction;
  if (running?.status !== "running") return undefined;
  const flight = flightFor(running.requestId);
  if (
    !flight ||
    flight.sessionId !== state.session.id ||
    flight.span.end !== index + 1 ||
    spanChange(state.session.history, flight.span)
  ) {
    return undefined;
  }
  return flight;
}

/**
 * Waits for the background summary and saves it. "failed" when it brought
 * nothing usable, so Compact now makes its own.
 */
export async function finishFlight(
  flight: BackgroundSummary,
  dispatch: AppThunkDispatch,
  getState: () => RootState,
): Promise<"saved" | "stopped" | "failed"> {
  const { sessionId } = flight;
  const index = flight.span.end - 1;
  const id = uuidv4();
  const wait = new AbortController();
  const forget = onStopRequest(id, () => wait.abort());
  const scoped = (fn: (d: AppThunkDispatch) => unknown) =>
    dispatch(withSession(sessionId, (d) => fn(d)));
  scoped((d) =>
    d(
      setCompactionLoading({
        index,
        loading: true,
        startedAt: flight.startedAt,
        spanTokens: flight.plan.tokens.span,
        requestId: id,
      }),
    ),
  );
  try {
    const outcome = await awaitFlight(flight, wait.signal);
    if (wait.signal.aborted) return "stopped";
    const history = historyOf(getState(), sessionId);
    if (outcome.kind !== "summary" || !history) return "failed";
    if (spanChange(history, flight.span)) return "failed";
    scoped((d) => d(applyPreparedSummary({ index, summary: outcome.summary })));
    await scoped((d) =>
      d(saveCurrentSession({ openNewSession: false, generateTitle: false })),
    );
    return historyOf(getState(), sessionId)?.[index]?.conversationSummary
      ? "saved"
      : "failed";
  } finally {
    forget();
    scoped((d) => d(setCompactionLoading({ index, loading: false })));
  }
}
