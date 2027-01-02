import type { ChatHistoryItem, ToolCallState } from "core";
import { withoutPrompts } from "core/util/promptLogs";
import { interruptSubagentRuns } from "../../util/subagents/interrupt";

/** What a saved history item goes through when the chat takes it in. */

const counts = (call: ToolCallState) =>
  call.status === "generated" && !!call.askTimer && !call.askTimer.kept;

/**
 * A tool call that waited when the session was saved waits still, but its
 * countdown went on while nobody could look at it, and may be one that runs the
 * call at its end. It goes, so that a new one starts where the call is shown. One
 * the person stopped stays stopped.
 */
export function historyWithoutCountdowns<T extends ChatHistoryItem>(
  history: T[],
): T[] {
  if (!history.some((item) => item.toolCallStates?.some(counts))) {
    return history;
  }
  return history.map((item) =>
    item.toolCallStates?.some(counts)
      ? {
          ...item,
          toolCallStates: item.toolCallStates.map((call) =>
            counts(call) ? { ...call, askTimer: undefined } : call,
          ),
        }
      : item,
  );
}

/**
 * A session saved mid-turn (the queue saves it at once) can hold a
 * tool call that was running or still being generated. Nothing
 * finishes it after a reload or crash, and a tool that looks running
 * holds the input in the queue, so end it as interrupted. Mutates `history`.
 */
export function endInterruptedToolCalls(history: ChatHistoryItem[]): void {
  for (const item of history) {
    for (const toolCall of item.toolCallStates ?? []) {
      if (toolCall.status === "generating") {
        toolCall.status = "canceled";
      } else if (toolCall.status === "calling") {
        toolCall.status = "errored";
        toolCall.output = [
          {
            icon: "problems",
            name: "Interrupted",
            description: "The tool's run was interrupted",
            content:
              "The tool was running when the window closed or reloaded, so its result is unknown.",
          },
        ];
      }
    }
  }
}

/**
 * Earlier items read after the session opened, prepared as opening the
 * whole session prepares them. They are older than what is shown, so none
 * keeps a prompt. Returns copies.
 */
export function prepareEarlierItems(
  items: ChatHistoryItem[],
): ChatHistoryItem[] {
  const prepared = structuredClone(
    withoutPrompts(historyWithoutCountdowns(items)),
  );
  interruptSubagentRuns(prepared);
  endInterruptedToolCalls(prepared);
  return prepared;
}
