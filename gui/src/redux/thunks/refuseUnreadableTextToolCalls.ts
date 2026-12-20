import { ContextItem, ToolCallState } from "core";
import { textToolCallProblem } from "core/tools/systemMessageTools/textToolCallProblem";
import {
  clearToolCallArguments,
  errorToolCall,
  updateToolCallOutput,
} from "../slices/sessionSlice";
import { AppThunkDispatch } from "../store";

/**
 * A call written in the text tool format that the parser could not read
 * (core/tools/systemMessageTools/textToolCallProblem.ts) is answered with
 * what was wrong and how to write it, and never runs. Its arguments are
 * cleared, so the next request shows the call without the parser's note.
 * Returns the calls it refused.
 */
export function refuseUnreadableTextToolCalls(
  dispatch: AppThunkDispatch,
  generatedToolCalls: ToolCallState[],
): ToolCallState[] {
  const refused: ToolCallState[] = [];
  for (const call of generatedToolCalls) {
    const problem = textToolCallProblem(
      call.parsedArgs ?? call.toolCall.function.arguments,
    );
    if (!problem) continue;
    refused.push(call);
    dispatch(errorToolCall({ toolCallId: call.toolCallId }));
    dispatch(clearToolCallArguments({ toolCallId: call.toolCallId }));
    dispatch(
      updateToolCallOutput({
        toolCallId: call.toolCallId,
        contextItems: [unreadableToolCallItem(problem)],
      }),
    );
  }
  return refused;
}

/** The output shown for a call that could not be read. */
export function unreadableToolCallItem(problem: string): ContextItem {
  return {
    icon: "problems",
    name: "Tool call not read",
    description: "Written in a form that could not be read; not run",
    content: problem,
    hidden: false,
  };
}
