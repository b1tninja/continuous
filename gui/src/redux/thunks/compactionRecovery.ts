import { createAsyncThunk, unwrapResult } from "@reduxjs/toolkit";
import { continueKey } from "core/util/compactionSpan";
import type { CompactionRecovery } from "../../util/compactionBlocked";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  applyContextRemovals,
  clearTurnInterruption,
  continueAfterCompactionHold,
  dropTrailingEmptyAssistant,
  pauseQueuedMessages,
  setActive,
  setInactive,
  setInlineErrorMessage,
  setIsPruned,
  startReportTurn,
} from "../slices/sessionSlice";
import type { ThunkApiType } from "../store";
import {
  compactAtToolRound,
  compactionStoppedNotice,
  explainCompactionBlocked,
  toolRoundCompactionNeed,
} from "./compactAtToolRound";
import { clearingFor } from "./compactionClearing";
import { resumeTurn } from "./resumeTurn";
import { continueAfterTools } from "./streamResponseAfterToolCall";
import { streamNormalInput } from "./streamNormalInput";
import { streamThunkWrapper } from "./streamThunkWrapper";

export type CompactionRecoveryAction = "compact" | "clear" | "continue";

/**
 * The ways on from a turn that stopped because the conversation could not
 * be compacted. Each is the person's choice, and each sends the request
 * that was held back, without adding a message:
 *
 *  - compact: make the summary now, on any model, then go on;
 *  - clear: send old tool results as stubs, then go on;
 *  - continue: go on and let the oldest messages be left out.
 */
export const recoverFromBlockedCompaction = createAsyncThunk<
  void,
  { action: CompactionRecoveryAction; recovery: CompactionRecovery },
  ThunkApiType
>(
  "chat/recoverFromBlockedCompaction",
  async ({ action, recovery }, { dispatch, getState, extra }) => {
    const state = getState();
    if (state.session.isStreaming) return;
    const model = selectSelectedChatModel(state);
    if (!model) return;
    dispatch(setInlineErrorMessage(undefined));

    if (action === "continue") {
      dispatch(
        continueAfterCompactionHold(
          continueKey(
            {
              id: recovery.planId,
              spanStart: Number(/^cp-(\d+)-/.exec(recovery.planId)?.[1] ?? -1),
            },
            state.session.history,
          ),
        ),
      );
    } else if (action === "clear") {
      const clearing = clearingFor(state, model);
      if (clearing) {
        dispatch(
          applyContextRemovals({
            marks: clearing.marks,
            removedTokens: clearing.tokens,
          }),
        );
        // The pruned request carried what was just cleared
        if (state.session.isPruned) dispatch(setIsPruned(false));
      }
    } else {
      const need = toolRoundCompactionNeed(state);
      if (need) {
        const signal = state.session.streamAborter.signal;
        dispatch(setActive());
        const result = await compactAtToolRound({
          need,
          dispatch,
          getState,
          extra,
          signal,
          asked: { lighter: recovery.lighter },
        });
        if (result === "failed" || result === "none") {
          explainCompactionBlocked(dispatch, result, need, getState, {
            resume: recovery.resume,
          });
          return;
        }
        if (result === "aborted" || signal.aborted) {
          if (getState().session.isStreaming && !signal.aborted) {
            dispatch(dropTrailingEmptyAssistant());
            dispatch(setInactive());
            dispatch(setInlineErrorMessage(compactionStoppedNotice(need)));
          }
          if (getState().session.queuedMessages.length) {
            dispatch(pauseQueuedMessages());
          }
          return;
        }
      }
    }

    if (recovery.resume) {
      // Resume starts only from an idle chat
      if (getState().session.isStreaming) dispatch(setInactive());
      await dispatch(resumeTurn());
      return;
    }
    // Busy from here on, so nothing else starts a request in between
    if (!getState().session.isStreaming) dispatch(setActive());
    dispatch(clearTurnInterruption());
    const last = getState().session.history.at(-1)?.message;
    if (last?.role === "tool") {
      await dispatch(
        streamThunkWrapper(() =>
          continueAfterTools({
            dispatch,
            getState,
            extra,
            lastCallId: undefined,
            depth: 0,
          }),
        ),
      );
      return;
    }
    if (last?.role === "user") {
      // The empty reply the answer streams into, dropped when the turn stopped
      dispatch(startReportTurn());
    } else if (!getState().session.history.length) {
      dispatch(setInactive());
      return;
    }
    await dispatch(
      streamThunkWrapper(async () => {
        unwrapResult(await dispatch(streamNormalInput({})));
      }),
    );
  },
);
