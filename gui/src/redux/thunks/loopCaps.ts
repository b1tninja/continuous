import type { LoopBudget, LoopState, ModelDescription } from "core";
import { bedrockExpectedModelId } from "core/llm/utils/calculateRequestCost";
import { loopCapNoteDue } from "core/util/loopBudgetWarning";
import { hasLoopCap, loopCapProblems, loopCapStop } from "core/util/loopCap";
import { costMarkOf } from "core/util/loopCost";
import { stopLoop } from "core/util/loopMode";
import { modelForLoopItem } from "core/util/modelUse";
import { getModeModelTitle } from "../../util/modeModels";
import { abortLoopWorkers } from "../../util/subagents/loopWorkers";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  pauseQueuedMessages,
  setInactive,
  updateToolCallOutput,
} from "../slices/sessionSlice";
import type { AppThunkDispatch, RootState } from "../store";
import { commitLoop } from "../util/loopCommit";

/**
 * The loop's cost and request limits in the IDE (core/util/loopCap.ts): the
 * check before a request, the 80% note, and whether a limit can be set.
 * loopHolds.ts also checks them after each reply of an item's run.
 */

/** Stops the loop when a cost or request limit is reached. */
function stopAtCap(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  loop: LoopState,
): boolean {
  const stop = loopCapStop(loop, {
    costMark: costMarkOf(getState().session.usage),
  });
  if (!stop) return false;
  commitLoop(
    dispatch,
    getState,
    stopLoop(loop, stop.reason, stop.detail, stop.budget),
  );
  return true;
}

/**
 * Before a request of an item's run: when a limit was lowered, or a subagent
 * spent, since the last reply, the loop stops and the turn ends unsent. The
 * history stays as it is. Returns whether it stopped.
 */
export function stopLoopBeforeRequest(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
): boolean {
  const { loop } = getState().session;
  if (
    !loop ||
    loop.status === "stopped" ||
    loop.current?.kind !== "item" ||
    !hasLoopCap(loop) ||
    !stopAtCap(dispatch, getState, loop)
  ) {
    return false;
  }
  dispatch(setInactive());
  if (getState().session.queuedMessages?.length) {
    dispatch(pauseQueuedMessages());
  }
  return true;
}

/**
 * Before a request of a wave's worker: the wave shares the loop's limits, so
 * reaching one stops the loop and every worker of this session's wave. Their
 * items go back to pending. Returns whether the worker must send nothing.
 */
export function stopWaveBeforeRequest(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  sessionId: string,
  itemId: string,
): boolean {
  const { loop, id } = getState().session;
  if (
    !loop ||
    id !== sessionId ||
    loop.status === "stopped" ||
    !hasLoopCap(loop) ||
    !loop.parallel?.some((r) => r.itemId === itemId) ||
    !stopAtCap(dispatch, getState, loop)
  ) {
    return false;
  }
  abortLoopWorkers(undefined, sessionId);
  return true;
}

/**
 * The 80% note for one worker of a wave. Each worker has a context of its
 * own, so what it was told is kept here and not on the loop.
 */
export function waveCapNotes(
  getState: () => RootState,
  sessionId: string,
  itemId: string,
): () => string | undefined {
  let capWarned: LoopState["capWarned"];
  const startedAt = new Date().toISOString();
  return () => {
    const { loop, id, usage } = getState().session;
    if (!loop || id !== sessionId || !hasLoopCap(loop)) return undefined;
    const due = loopCapNoteDue(
      {
        ...loop,
        capWarned,
        current: { kind: "item", itemId, historyIndex: 0, startedAt },
      },
      { costMark: costMarkOf(usage), now: new Date() },
    );
    if (due) capWarned = due.loop.capWarned;
    return due?.note;
  };
}

/** The 80% note for a loop limit, at the end of the last tool result. */
export function addLoopCapNote(
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  lastToolCallId: string,
): boolean {
  const state = getState();
  const { loop } = state.session;
  if (!loop || !hasLoopCap(loop)) return false;
  const due = loopCapNoteDue(loop, {
    costMark: costMarkOf(state.session.usage),
    now: new Date(),
  });
  if (!due) return false;
  const toolCall = state.session.history
    .flatMap((h) => h.toolCallStates ?? [])
    .find((tc) => tc.toolCallId === lastToolCallId);
  if (!toolCall) return false;
  dispatch(
    updateToolCallOutput({
      toolCallId: lastToolCallId,
      contextItems: [
        ...(toolCall.output ?? []),
        {
          icon: "problems",
          name: "Loop mode",
          description: "Loop budget",
          content: due.note,
          hidden: false,
        },
      ],
      mcpUiState: toolCall.mcpUiState,
    }),
  );
  commitLoop(dispatch, getState, due.loop);
  return true;
}

/** The models the loop's remaining turns go to, as loop.ts chooses them. */
function modelsAhead(state: RootState, loop: LoopState): ModelDescription[] {
  const { config } = state.config;
  const chatModels = config.modelsByRole?.chat ?? [];
  const titled = (title: string | undefined) =>
    title ? chatModels.find((m) => m.title === title) : undefined;
  const forUse = (use: "loop" | "replan") =>
    titled(getModeModelTitle(config, use, state.ui.modeModelOverrides));
  const loopModel =
    forUse("loop") ??
    titled(loop.modelBefore) ??
    selectSelectedChatModel(state) ??
    undefined;
  const open = new Set(
    loop.items.filter((i) => i.status !== "done").map((i) => i.id),
  );
  const own = (state.session.taskPlan?.items ?? [])
    .filter((t) => t.model && open.has(t.id))
    .map((t) => modelForLoopItem(t, chatModels, loopModel).model);
  const replan =
    loop.budget.maxRounds > loop.round ? forUse("replan") : undefined;
  return [...new Set([loopModel, ...own, replan])].filter(
    (m): m is ModelDescription => !!m,
  );
}

/** Why a cost or request limit cannot be set on the session's loop now. */
export function selectLoopCapProblems(
  state: RootState,
  loop: LoopState,
): { cost?: string; turns?: string } {
  return loopCapProblems(loop, {
    costMark: costMarkOf(state.session.usage),
    // A model with routes is priced as the account that answers, which only
    // its usage tells
    models: modelsAhead(state, loop)
      .filter((m) => !m.routes?.length)
      .map((m) => ({
        title: m.title,
        provider: m.provider,
        model: m.model,
        sentModelId: bedrockExpectedModelId(m),
      })),
  });
}

/** Why this change of the limits is refused; undefined when it may go on. */
export function loopCapRefusal(
  state: RootState,
  loop: LoopState,
  change: Partial<LoopBudget>,
): string | undefined {
  const sets = (key: "maxCostUsd" | "maxTurns") =>
    (change[key] ?? 0) > 0 && change[key] !== loop.budget[key];
  if (!sets("maxCostUsd") && !sets("maxTurns")) return undefined;
  const problems = selectLoopCapProblems(state, loop);
  return (
    (sets("maxCostUsd") ? problems.cost : undefined) ??
    (sets("maxTurns") ? problems.turns : undefined)
  );
}
