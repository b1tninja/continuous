import type { ChatHistoryItem, ToolCallState } from "core";
import type { EditStep } from "core/edit/editRepeat";

/** What the model was told about a call: its result's text, joined. */
export function toolCallResultText(state: ToolCallState): string | undefined {
  const parts = (state.output ?? [])
    .map((item) => item.content)
    .filter((c): c is string => typeof c === "string" && c.length > 0);
  return parts.length ? parts.join("\n") : undefined;
}

/**
 * The session as the steps the repeat checks read (core/edit/editRepeat.ts),
 * oldest first: each message from the person, and each finished tool call.
 * Calls in `exclude` (the reply being checked) are left out, and so is any
 * call that has not finished.
 */
export function toolStepsOf(
  history: readonly ChatHistoryItem[],
  exclude: ReadonlySet<string> = new Set(),
): EditStep[] {
  const steps: EditStep[] = [];
  for (const item of history) {
    if (item.message.role === "user") {
      steps.push({ kind: "user" });
      continue;
    }
    for (const state of item.toolCallStates ?? []) {
      if (exclude.has(state.toolCallId)) continue;
      const failed = state.status === "errored" || state.status === "canceled";
      if (!failed && state.status !== "done") continue;
      const fileText = state.processedArgs?.editingFileContents;
      steps.push({
        kind: "call",
        tool: state.toolCall.function.name,
        args: state.parsedArgs,
        failed,
        readonly: state.tool?.readonly === true,
        result: toolCallResultText(state),
        ...(typeof fileText === "string" ? { fileText } : {}),
      });
    }
  }
  return steps;
}
