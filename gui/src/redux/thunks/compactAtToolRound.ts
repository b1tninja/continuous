import type { ModelDescription } from "core";
import {
  computeContextBreakdown,
  farBelowThreshold,
} from "core/llm/contextBreakdown";
import { contextClassFor, contextLimits } from "core/llm/contextThresholds";
import { summaryRetryFor } from "core/util/compactionFallback";
import type { CompactionPlan } from "core/util/compactionPlan";
import { continuedPast, continueKey } from "core/util/compactionSpan";
import { renderChatMessage } from "core/util/messageContent";
import { noteContextWindow } from "../../util/chatDebugLog";
import {
  type BlockedFacts,
  blockedMessage,
  settingsHelp,
} from "../../util/compactionBlocked";
import type { CompactionPrefix } from "../../util/compactionPrefix";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  dropTrailingEmptyAssistant,
  pauseQueuedMessages,
  setInactive,
  setInlineErrorMessage,
} from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState, ThunkExtrasType } from "../store";
import { clearingFor } from "./compactionClearing";
import { errorText, failureOf, noteFailure } from "./compactionFlights";
import { type CompactionRun, runCompaction } from "./compactionRun";
import {
  buildChatRequest,
  chatRequestNeedsHistory,
} from "../util/buildChatRequest";
import { loadHistoryForRequest } from "./unloadedHistory";
import {
  currentCompactionPlan,
  forceAtTokens,
  isLocalModel,
  planHeadTokens,
  planningWindow,
  plannedCompactionEnabled,
  unscaledCompactionPlan,
  unscaledPlanIgnoringSetting,
  usableLastRequest,
  usablePreparedCompaction,
} from "./prepareCompaction";

/**
 * Compaction between tool rounds (plans/research/cache-friendly-context-trimming.md
 * section 6.5, row C117).
 *
 * The forced-path hold (util/compactionHold.ts) waits only for the person's
 * own message from the chat input. An agent loop sends its next request after
 * every tool result with nobody asked, and the background summary
 * (prepareCompaction.ts) waits for 10 s with nothing running, which a loop
 * never gives it. So a long loop crossed the force threshold between two tool
 * rounds and C101 dropped the oldest block in silence: everything after the
 * head read again, about 70 s for 320k tokens on the owner's Strata.
 *
 * Now, before the request that follows a tool result (and before a loop's or
 * a resumed turn's message, which are never held either), a prompt at the
 * force threshold, or one already being pruned, compacts instead:
 *
 *  - a summary ready for the current plan is saved at once, no request;
 *  - otherwise, on a local server, the summary is made now, as Compact now
 *    makes it: the last request's system message and tools (the head the
 *    server already holds), then the span, deduplicated, to summarise
 *    (core/util/compactionSummarizer.ts). The span is read once; a span too
 *    large for one request is summarised in parts and merged. "Generating
 *    conversation summary" shows where it goes, and Stop stops it with the
 *    turn;
 *  - on a cloud provider, where the summary costs money, only a ready one is
 *    used (budgets are C114).
 *
 * Nothing asks: the loop goes on, on `[head][summary][tail]`, which is one
 * read of the summary and the tail instead of the whole conversation, and
 * stays well under the force threshold for a long while. When a summary was
 * made or a ready one was saved, the next request goes out on the compacted
 * conversation. When it cannot (a cloud model with no summary prepared, or
 * the summary request failed), the next request is not sent: dropping the
 * oldest block in silence is what made a full window look like an empty
 * reply. The person is told why and offered ways on (compactionRecovery.ts).
 * The steps of one compaction are in compactionRun.ts.
 */
export type ToolRoundCompaction =
  "none" | "applied-prepared" | "summarized" | "aborted" | "failed";

/** Why this session's last tool-round compaction failed. */
export function compactionFailureReason(sessionId: string): string | undefined {
  return failureOf(sessionId)?.reason;
}

export interface ToolRoundCompactionNeed {
  plan: CompactionPlan;
  model: ModelDescription;
  /** A summary ready for the plan, saved with no request. */
  prepared?: { index: number; summary: string };
}

/** Where core starts dropping the oldest block. */
export function pruneLine(model: ModelDescription, window: number): number {
  // Same line as the hold and the meter: local 85% less the 5% headroom,
  // cloud contextLimits.forceAt.
  return isLocalModel(model)
    ? forceAtTokens({ window }, model)
    : contextLimits(
        window,
        model.completionOptions?.maxTokens,
        contextClassFor(model.apiBase),
      ).forceAt;
}

/**
 * The unscaled count of the prompt core will compile, against the same
 * force line the hold and the meter use. chars/4 is only the pre-check far
 * below that line; otherwise the model tokenizer, or the last provider
 * prompt_tokens when that count describes this conversation and is not a
 * silent truncation at the window.
 */
export function coreWouldPrune(
  state: RootState,
  model: ModelDescription,
  newTokens: number,
): boolean {
  const window = planningWindow(model);
  if (!window || window <= 0) return false;
  const forceAt = pruneLine(model, window);
  const cheap =
    computeContextBreakdown({
      segments: [],
      history: state.session.history,
      cheap: true,
    }).estimatedTokens +
    planHeadTokens(state, model, true) +
    newTokens;
  if (farBelowThreshold(cheap, forceAt) && !state.session.isPruned) {
    return false;
  }
  const estimated =
    computeContextBreakdown({
      segments: [],
      history: state.session.history,
      modelName: model.model,
    }).estimatedTokens +
    planHeadTokens(state, model, false) +
    newTokens;
  if (estimated >= forceAt) return true;
  // Last successful request's fill, when it still describes this conversation
  const last = usableLastRequest(state, model);
  if (!last) return false;
  const reported = last.inputTokens + last.outputTokens;
  // A count at the window below the tokenizer is a silent truncation, not a
  // smaller conversation: the tokenizer count above already decided.
  if (reported < estimated && reported >= window * 0.95) return false;
  return reported >= forceAt;
}

/**
 * Whether the next request, carrying `newTokens` more than the history, would
 * be cut by the block drop, and a compaction could stand in for it.
 */
export function toolRoundCompactionNeed(
  state: RootState,
  newTokens = 0,
): ToolRoundCompactionNeed | undefined {
  const model = selectSelectedChatModel(state);
  if (!model) return undefined;
  // Undefined with planned compaction off, below the prepare threshold, or
  // with nothing before the tail to summarise
  const extra = Math.max(0, newTokens);
  const prune = coreWouldPrune(state, model, extra);
  const plan =
    currentCompactionPlan(state) ??
    (prune ? unscaledCompactionPlan(state) : undefined) ??
    (prune ? unscaledPlanIgnoringSetting(state) : undefined);
  if (!plan) return undefined;
  // The person chose the drop for this stretch of the conversation
  if (continuedPast(state.session.compactionHoldContinued, plan)) {
    return undefined;
  }
  const total = plan.tokens.total + extra;
  // Core prunes from its own count of the compiled request, which can sit
  // over the drop line while the planner's provider-scaled total is still
  // under GUI force. Compact when either count would drop a block.
  if (!state.session.isPruned && total < forceAtTokens(plan, model) && !prune) {
    return undefined;
  }
  const prepared = usablePreparedCompaction(
    state,
    state.session.history.length - 1,
  );
  return { plan, model, ...(prepared && { prepared }) };
}

/**
 * The prompt of the request that produced the newest answer: the history up
 * to that answer, built as it was sent. The server still holds it, so a
 * summary request that starts with it reads nothing again. Not after a pruned
 * request, whose messages differ from the history.
 */
export function lastRequestPrefix(
  state: RootState,
): CompactionPrefix | undefined {
  if (state.session.isPruned) return undefined;
  const history = state.session.history;
  // At the start of a turn the newest item is the empty answer the reply
  // will stream into; the request before it made the one before that
  let answer = history.length - 1;
  const newest = history[answer]?.message;
  if (
    newest?.role === "assistant" &&
    !newest.toolCalls?.length &&
    !renderChatMessage(newest).trim()
  ) {
    answer--;
  }
  while (answer >= 0 && history[answer].message.role !== "assistant") answer--;
  if (answer <= 0) return undefined;
  try {
    const request = buildChatRequest(state, history.slice(0, answer));
    return {
      messages: request.messages,
      options: request.completionOptions,
    };
  } catch {
    return undefined;
  }
}

/**
 * At a tool-round boundary (or the start of a turn nobody is asked about):
 * compacts as `need` (from `toolRoundCompactionNeed`) says. `signal` is the
 * turn's: Stop aborts the summary, and the turn ends as Stop always ends it.
 * Callers check the need first, so a round with nothing to do stays
 * synchronous.
 */
export async function compactAtToolRound(
  args: {
    need: ToolRoundCompactionNeed;
    dispatch: AppThunkDispatch;
    getState: () => RootState;
    extra: ThunkExtrasType;
    signal?: AbortSignal;
  } & Pick<CompactionRun, "asked" | "single">,
): Promise<ToolRoundCompaction> {
  const { need, dispatch, getState, extra, signal, asked, single } = args;
  const sessionId = getState().session.id;
  noteFailure(sessionId, undefined);
  let current = need;
  if (chatRequestNeedsHistory(getState())) {
    try {
      await loadHistoryForRequest(dispatch, getState, extra.ideMessenger);
    } catch (error) {
      noteFailure(sessionId, { kind: "storage", reason: errorText(error) });
      return "failed";
    }
    if (signal?.aborted) return "aborted";
    // Planned from stubs: plan again from what was loaded
    if (!single) current = toolRoundCompactionNeed(getState()) ?? need;
  }
  return runCompaction({
    ...current,
    dispatch,
    getState,
    extra,
    signal,
    prefix: lastRequestPrefix,
    asked,
    single,
  });
}

function blockedFacts(
  result: "failed" | "none",
  model: ModelDescription,
  plan: CompactionPlan,
): BlockedFacts {
  const window = planningWindow(model) ?? plan.window;
  return {
    result,
    model,
    plan,
    window,
    forceAt: Math.min(forceAtTokens(plan, model), pruneLine(model, window)),
    local: isLocalModel(model),
    enabled: plannedCompactionEnabled(model),
  };
}

/**
 * What the person sees when compaction cannot make the next prompt fit.
 * A successful compact does not call this: that request still goes out.
 */
export function compactionBlockedDetail(
  result: "failed" | "none",
  model: ModelDescription,
  plan: CompactionPlan,
  reason?: string,
): string {
  return blockedMessage({
    ...blockedFacts(result, model, plan),
    ...(reason && { failure: { kind: "summary", reason } }),
  });
}

/** The larger of the counts coreWouldPrune decides from. */
function measuredFill(state: RootState, model: ModelDescription): number {
  const estimated =
    computeContextBreakdown({
      segments: [],
      history: state.session.history,
      modelName: model.model,
    }).estimatedTokens + planHeadTokens(state, model, false);
  const last = usableLastRequest(state, model);
  return Math.max(estimated, last ? last.inputTokens + last.outputTokens : 0);
}

/** The notice after the summary was stopped while the turn went on. */
export function compactionStoppedNotice(need: ToolRoundCompactionNeed) {
  return {
    kind: "out-of-context" as const,
    detail:
      "The agent stopped because compaction was aborted before the next request. Nothing was sent after that.",
    compaction: { planId: need.plan.id, compact: "retry" as const },
  };
}

/** Stop the turn and say why, instead of pruning and sending anyway. */
export function explainCompactionBlocked(
  dispatch: AppThunkDispatch,
  result: "failed" | "none",
  need: ToolRoundCompactionNeed,
  getState: () => RootState,
  options: { resume?: boolean } = {},
): void {
  const state = getState();
  const failure = result === "failed" ? failureOf(state.session.id) : undefined;
  noteFailure(state.session.id, undefined);
  const facts: BlockedFacts = {
    ...blockedFacts(result, need.model, need.plan),
    failure,
    measured: measuredFill(state, need.model),
    pruned: !!state.session.isPruned,
    actions: true,
  };
  const detail = blockedMessage(facts);
  const clearing = clearingFor(state, need.model);
  noteContextWindow(detail);
  dispatch(dropTrailingEmptyAssistant());
  dispatch(setInactive());
  dispatch(
    setInlineErrorMessage({
      kind: "out-of-context",
      detail,
      compaction: {
        planId: continueKey(need.plan, state.session.history),
        compact: result === "failed" ? "retry" : "compact",
        ...(failure?.kind === "summary" &&
          summaryRetryFor(failure.reason) === "lighter" && { lighter: true }),
        ...(clearing && {
          clear: { count: clearing.count, tokens: clearing.tokens },
        }),
        ...(settingsHelp(facts) && { settings: true }),
        ...(options.resume && { resume: true }),
      },
    }),
  );
  // Same as Stop: chips wait until the person sends
  if (getState().session.queuedMessages.length) {
    dispatch(pauseQueuedMessages());
  }
}
