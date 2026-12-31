import type { ChatHistoryItem } from "core";
import { renderChatMessage } from "core/util/messageContent";
import {
  ACT_TURN_NUDGE,
  announcesStepInChat,
  stopAllowsEmptyRetry,
  TURN_NUDGE_LIMIT,
  TURN_NUDGE_TOTAL,
} from "core/util/turnEnd";
import type { IIdeMessenger } from "../../context/IdeMessenger";
import type { AppThunkDispatch, RootState } from "../store";
import { addUserInputToHistory } from "./addUserInputToHistory";

type Item = Pick<ChatHistoryItem, "message">;

function isNudge(item: Item): boolean {
  return (
    item.message.role === "user" &&
    renderChatMessage(item.message).includes(ACT_TURN_NUDGE)
  );
}

/**
 * Act nudges in the agent's current turn, counted back from the end to the
 * person's last own message: all of them, and the ones since the last tool
 * result (a nudge that led to a tool call has worked, so the run restarts).
 */
export function actNudgesThisTurn(history: readonly Item[]): {
  sinceToolUse: number;
  total: number;
} {
  let sinceToolUse = 0;
  let total = 0;
  let sawToolResult = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const role = history[i].message.role;
    if (role === "tool") {
      sawToolResult = true;
    } else if (role === "user") {
      if (!isNudge(history[i])) break;
      total++;
      if (!sawToolResult) sinceToolUse++;
    }
  }
  return { sinceToolUse, total };
}

/**
 * Whether the agent's reply that just ended should get the act nudge: it
 * named the next step and stopped, with no tool call. Daybreak Blue did this
 * in 13 of 80 agent turns and the person had to type "continue". Only in
 * Agent mode with tools on offer, never in a Loop run (which has its own
 * nudges), never after a filter or a limit (a repeat would meet it again),
 * and at most TURN_NUDGE_LIMIT in a row and TURN_NUDGE_TOTAL in a turn.
 * A reply that offers or asks (`announcesStepInChat`) is a finished turn.
 */
export function shouldNudgeAnnouncedStep(input: {
  history: readonly Item[];
  mode: string;
  loopRunning: boolean;
  toolCount: number;
  stopReason?: string;
  enabled?: boolean;
}): boolean {
  if (input.enabled === false) return false;
  if (input.mode !== "agent" || input.loopRunning || input.toolCount === 0) {
    return false;
  }
  if (!stopAllowsEmptyRetry(input.stopReason)) return false;
  const last = input.history.at(-1)?.message;
  if (last?.role !== "assistant" || (last.toolCalls?.length ?? 0) > 0) {
    return false;
  }
  if (!announcesStepInChat(renderChatMessage(last))) return false;
  const counts = actNudgesThisTurn(input.history);
  return (
    counts.sinceToolUse < TURN_NUDGE_LIMIT && counts.total < TURN_NUDGE_TOTAL
  );
}

/**
 * Adds the act nudge to the history as a user message, as the leaked-call
 * nudge does, and says whether it did; the caller then sends the request.
 */
export async function nudgeAnnouncedStep(args: {
  state: RootState;
  toolCount: number;
  stopReason?: string;
  dispatch: AppThunkDispatch;
  getState: () => RootState;
  ideMessenger: IIdeMessenger;
}): Promise<boolean> {
  const { history, loop, mode } = args.state.session;
  if (
    !shouldNudgeAnnouncedStep({
      history,
      mode,
      loopRunning: !!loop?.current,
      toolCount: args.toolCount,
      stopReason: args.stopReason,
      enabled: args.state.config?.config?.ui?.nudgeAnnouncedSteps,
    })
  ) {
    return false;
  }
  await addUserInputToHistory({
    editorState: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: ACT_TURN_NUDGE }],
        },
      ],
    },
    modifiers: { noContext: true, useCodebase: false },
    index: args.getState().session.history.length,
    dispatch: args.dispatch,
    getState: args.getState,
    ideMessenger: args.ideMessenger,
  });
  return true;
}
