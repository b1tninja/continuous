import type {
  ChatHistoryItem,
  PromptLog,
  Tool,
  ToolCall,
  ToolCallDelta,
  ToolCallState,
} from "../index.js";

/**
 * What a session keeps of each history item, and what it does not.
 *
 * Measured on the two largest real sessions (52 and 42 MB on disk, 57 and
 * 40 MB once parsed), conversation text was about a quarter. The rest was
 * data nothing reads back:
 *
 *  - every tool call carried a full copy of its tool definition (the
 *    model-facing description, parameters and system-message text, 94% of the
 *    copy and 17 to 24% of the session). The transcript reads only the
 *    display fields of it (title, icons, group, readonly).
 *  - every request's `completion` in `promptLogs` was a second, garbled
 *    transcript of the streamed chunks (`undefined()`, `<assistant>`), 20% of
 *    the session. The real answer is the message itself.
 *  - `toolCall` repeated `message.toolCalls`; sharing the object costs nothing.
 *
 * `slimHistory` is applied when a session is saved and when it is loaded, so
 * a session written before this shrinks in memory too, and an item has the
 * same bytes either way (the log writer compares items by hash).
 * `toolCall` and `parsedArgs` stay on disk: a build that does not know about
 * this still reads the file.
 */

/** A call that has finished: its tool definition is only history now. */
const FINISHED = new Set(["done", "errored", "canceled"]);

/**
 * The tool without its model-facing text. The name stays: the transcript and
 * the usage log name the function by it.
 */
export function slimTool(tool: Tool): Tool {
  const fn = tool.function;
  const heavy =
    fn.description !== undefined ||
    fn.parameters !== undefined ||
    fn.strict !== undefined ||
    tool.systemMessageDescription !== undefined;
  if (!heavy) return tool;
  const {
    systemMessageDescription: _systemMessage,
    function: _function,
    ...display
  } = tool;
  return { ...display, function: { name: fn.name } };
}

function slimToolCallState(
  state: ToolCallState,
  messageCalls: readonly ToolCallDelta[] | undefined,
): ToolCallState {
  if (!FINISHED.has(state.status)) return state;
  const tool = state.tool ? slimTool(state.tool) : state.tool;
  // The same call as the message holds: one object, not two copies. Id, name
  // and arguments all equal the state's own, so the delta is a whole call.
  const same = messageCalls?.find(
    (call) =>
      (call as unknown) !== state.toolCall &&
      call.id === state.toolCall?.id &&
      call.function?.name === state.toolCall.function.name &&
      call.function?.arguments === state.toolCall.function.arguments,
  ) as ToolCall | undefined;
  if (tool === state.tool && !same) return state;
  return {
    ...state,
    ...(tool !== state.tool ? { tool } : {}),
    ...(same ? { toolCall: same } : {}),
  };
}

function slimLog(log: PromptLog): PromptLog {
  return log.completion === "" ? log : { ...log, completion: "" };
}

/** One item, slimmed; the same object when there is nothing to slim. */
export function slimItem(item: ChatHistoryItem): ChatHistoryItem {
  let next = item;
  const states = item.toolCallStates;
  if (states?.length) {
    const messageCalls =
      item.message.role === "assistant" ? item.message.toolCalls : undefined;
    const slimmed = states.map((s) => slimToolCallState(s, messageCalls));
    if (slimmed.some((s, i) => s !== states[i])) {
      next = { ...next, toolCallStates: slimmed };
    }
  }
  const logs = item.promptLogs;
  if (logs?.some((log) => log.completion !== "")) {
    next = { ...next, promptLogs: logs.map(slimLog) };
  }
  return next;
}

/**
 * The history with every item slimmed. Items that need nothing are returned
 * as they are, and a history that needs nothing is the same array, so a
 * caller that compares by reference sees no change.
 */
export function slimHistory(history: ChatHistoryItem[]): ChatHistoryItem[] {
  let changed = false;
  const out = history.map((item) => {
    const slim = slimItem(item);
    if (slim !== item) changed = true;
    return slim;
  });
  return changed ? out : history;
}
