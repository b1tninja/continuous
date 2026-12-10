import type { SessionRequestFailure } from "core";
import { isCompactionPlan, planCompaction } from "core/util/compactionPlan";
import { findLastIndex } from "core/util/findLast";
import { noteContextWindow } from "../../util/chatDebugLog";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  abortStream,
  discardPartialReply,
  setActive,
} from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState, ThunkExtrasType } from "../store";
import { compactAtToolRound } from "./compactAtToolRound";
import {
  compactionPlanInput,
  compactionSizes,
  forceAtTokens,
  isLocalModel,
  plannedCompactionEnabled,
} from "./prepareCompaction";

/**
 * The server had no room for the conversation to grow (a capacity overflow,
 * core/llm/capacityOverflow.ts): the conversation is too big for what the
 * server can hold now, not for the model's window, so sending it again as it
 * is fails again sooner or later. Instead, once per turn:
 *
 *  1. the size it failed at is remembered (core lowers the window
 *     compaction plans for to it, less a margin, core/util/measuredCapacity.ts);
 *  2. the partial reply is dropped, so nothing is shown twice and no tool
 *     call is left that never ran;
 *  3. the conversation is compacted for the lowered window, as a tool round
 *     compacts (compactAtToolRound.ts): a local server makes the summary from
 *     the prompt it holds; Stop stops it;
 *  4. the request goes out again, once.
 *
 * It does not compact with planned compaction off
 * (`contextManagement.plannedCompaction: false`, or a cloud model, where it
 * is off unless set), and a second capacity failure in the same turn is
 * shown, not retried: there is never a loop. Each refusal says what was
 * tried, in a sentence the error dialog shows.
 */

export type CapacityRecovery =
  | { kind: "retry"; failure: CapacityFailureSizes }
  | { kind: "stopped"; failure: CapacityFailureSizes }
  | { kind: "show"; detail: string; failure: CapacityFailureSizes };

export type CapacityFailureSizes = Pick<
  SessionRequestFailure,
  "positions" | "contextLength" | "limit" | "recovery" | "compactedTo"
>;

/** Turns that used their one retry: the session and the turn's message. */
const retriedTurns = new Set<string>();

/** For tests. */
export function resetCapacityRetries(): void {
  retriedTurns.clear();
}

function turnKey(state: RootState): string {
  const history = state.session.history;
  const user = findLastIndex(history, (h) => h.message.role === "user");
  return `${state.session.id}\n${history[user]?.message.id ?? user}`;
}

/** The conversation's size as sent, partial reply included: estimated and scaled to the server's count. */
export function conversationTokens(state: RootState): number | undefined {
  const sizes = compactionSizes(state);
  if (!sizes) return undefined;
  const total = sizes.head + sizes.span + sizes.tail;
  return total > 0 ? total : undefined;
}

const fmt = (n: number) => n.toLocaleString("en-US");

export async function recoverFromCapacityOverflow(args: {
  dispatch: AppThunkDispatch;
  getState: () => RootState;
  extra: ThunkExtrasType;
}): Promise<CapacityRecovery> {
  const { dispatch, getState, extra } = args;
  const state = getState();
  const model = selectSelectedChatModel(state);
  const positions = conversationTokens(state);
  const failure: CapacityFailureSizes = {
    ...(positions !== undefined && { positions }),
    ...(model?.contextLength !== undefined && {
      contextLength: model.contextLength,
    }),
  };
  const show = (
    recovery: SessionRequestFailure["recovery"],
    detail: string,
  ): CapacityRecovery => {
    noteContextWindow(detail);
    return { kind: "show", detail, failure: { ...failure, recovery } };
  };

  // 1. Remember the size, so compaction plans for it from now on
  let window = model?.contextLength;
  if (model && positions !== undefined) {
    try {
      const recorded = await extra.ideMessenger.request(
        "llm/recordCapacityOverflow",
        { title: model.title, positions },
      );
      const content =
        recorded.status === "success" ? recorded.content : undefined;
      if (content?.limit !== undefined) failure.limit = content.limit;
      if (content?.contextLength !== undefined) {
        window = Math.min(window ?? Infinity, content.contextLength);
      }
    } catch {
      // advisory: compaction below still plans for the smaller window
    }
  }
  if (positions !== undefined) {
    // Never above the size that failed, whatever core said
    window = Math.min(window ?? Infinity, Math.floor(positions * 0.9));
  }
  const size =
    positions !== undefined ? ` at about ${fmt(positions)} tokens` : "";
  const limit =
    window !== undefined && Number.isFinite(window)
      ? ` Compaction now plans for ${fmt(window)} tokens for this model; clear it with \`continuous facts --model ${model?.model ?? "<model>"} --clear-capacity\`.`
      : "";

  if (!model) return show("compaction-failed", `No model is selected.`);

  // 2. One retry per turn
  const key = turnKey(state);
  if (retriedTurns.has(key)) {
    return show(
      "already-retried",
      `The server had no room for the conversation${size}. It was already compacted and sent again once in this turn, so it was not tried again.${limit}`,
    );
  }
  if (!plannedCompactionEnabled(model)) {
    return show(
      "compaction-off",
      `The server had no room for the conversation${size}. It was not compacted because compaction is off for this model (contextManagement.plannedCompaction); compact it or start a new session, then send again.${limit}`,
    );
  }
  if (!isLocalModel(model)) {
    return show(
      "not-local",
      `The server had no room for the conversation${size}. It was not compacted: the summary is made by itself only on a local server. Compact it or start a new session, then send again.${limit}`,
    );
  }

  // 3. Compact for the lowered window, on the conversation without the
  // partial reply (it is asked for again)
  dispatch(discardPartialReply());
  const input = compactionPlanInput(getState());
  const planned =
    input && window !== undefined && Number.isFinite(window)
      ? planCompaction({
          ...input,
          window: Math.min(input.window, window),
          previous: getState().session.compactionPlan,
        })
      : undefined;
  if (!planned || !isCompactionPlan(planned)) {
    return show(
      "nothing-to-compact",
      `The server had no room for the conversation${size}. Compaction could not free room: there is nothing before the newest turns to summarise. Start a new session, or shorten the newest messages.${limit}`,
    );
  }

  retriedTurns.add(key);
  dispatch(setActive());
  if (getState().session.streamAborter.signal.aborted) {
    dispatch(abortStream());
  }
  const result = await compactAtToolRound({
    need: { plan: planned, model },
    dispatch,
    getState,
    extra,
    signal: getState().session.streamAborter.signal,
  });
  if (result === "aborted") {
    return { kind: "stopped", failure: { ...failure, recovery: "stopped" } };
  }
  if (result !== "summarized" && result !== "applied-prepared") {
    return show(
      "compaction-failed",
      `The server had no room for the conversation${size}. Compacting it failed: the summary could not be built, so it was not sent again.${limit}`,
    );
  }
  const after = conversationTokens(getState());
  const room = forceAtTokens(planned, model);
  if (after !== undefined && after >= room) {
    return show(
      "compaction-failed",
      `The server had no room for the conversation${size}. It was compacted to about ${fmt(after)} tokens, which is still too close to what the server holds, so it was not sent again. Start a new session to go on.${limit}`,
    );
  }
  // 4. The caller sends it again
  return {
    kind: "retry",
    failure: {
      ...failure,
      recovery: "compacted-retry",
      ...(after !== undefined && { compactedTo: after }),
    },
  };
}
