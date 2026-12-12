import { ToolCallState } from "core";
import {
  editArgumentsAreFragment,
  editArgumentsMissing,
  type EditFailure,
  editFailureCauseOf,
  editFailureResult,
  isIdeEditTool,
  notAppliedReasonIn,
  repeatedEditResult,
} from "core/edit/editFailure";
import {
  type EditRepeat,
  editRepeatOf,
  type EditStep,
  failuresInARow,
} from "core/edit/editRepeat";
import { toolCallUsage } from "core/tools/callUsage";
import { ContinueErrorReason } from "core/util/errors";
import {
  incompleteResultPrefix,
  incompleteToolCallResult,
  isTruncatedJson,
  stoppedForLength,
  truncatedToolCallResult,
} from "core/util/truncatedJson";

import { IIdeMessenger } from "../../context/IdeMessenger";
import {
  clearToolCallArguments,
  errorToolCall,
  setProcessedToolCallArgs,
  setRepairedToolCallArgs,
  updateToolCallOutput,
} from "../slices/sessionSlice";
import { AppThunkDispatch } from "../store";

/**
 * A call whose arguments stop part-way is not run. The lenient parser would
 * turn them into a valid-looking object, so create_new_file would write part
 * of the file and report success.
 *
 * The reply's stop reason says why. Only a reply that hit its output limit
 * (or reported no reason) was cut off; for any other the arguments arrived
 * incomplete, and telling the model to send smaller pieces sent it chasing a
 * limit it never reached (a 1,100-character edit was refused as "cut off at
 * 128000 tokens" after its fragments landed on another call).
 */
export function refuseTruncatedToolCalls(
  dispatch: AppThunkDispatch,
  generatedToolCalls: ToolCallState[],
  maxTokens: number | undefined,
  stopReason?: string,
  priorSteps: readonly EditStep[] = [],
): void {
  const cutOff = stoppedForLength(stopReason) !== false;
  for (const { toolCall, toolCallId, tool } of generatedToolCalls) {
    if (!isTruncatedJson(toolCall.function.arguments ?? "")) continue;
    // Calls to this tool in a row whose arguments arrived incomplete: the
    // second is told to change the call's shape, the third to stop
    const name = toolCall.function.name;
    const incompleteCount = failuresInARow(priorSteps, name, (result) =>
      result.startsWith(incompleteResultPrefix(name)),
    );
    dispatch(errorToolCall({ toolCallId }));
    dispatch(clearToolCallArguments({ toolCallId }));
    dispatch(
      updateToolCallOutput({
        toolCallId,
        contextItems: [
          cutOff
            ? {
                icon: "problems",
                name: "Cut off",
                description: "Hit the output limit; not run",
                content: truncatedToolCallResult(
                  toolCall.function.name,
                  maxTokens,
                ),
                hidden: false,
              }
            : {
                icon: "problems",
                name: "Incomplete arguments",
                description: "The arguments arrived incomplete; not run",
                content: withUsage(
                  incompleteToolCallResult(name, incompleteCount),
                  tool,
                ),
                hidden: false,
              },
        ],
      }),
    );
  }
}

/** The first line of a result for an edit whose apply step failed. */
const APPLY_FAILED = /: the apply step failed/;

/**
 * An edit failure's result. When the same call failed just before and has
 * now failed the same way (the same first line), it says so: the check ran
 * on the file and nothing was written, so the result is the repeat's.
 */
function editResult(
  failure: EditFailure,
  repeat: EditRepeat | undefined,
): string {
  const text = editFailureResult(failure);
  if (!repeat) return text;
  // A different failure is news about the file, not a repeat
  if (text.split("\n", 1)[0].trim() !== repeat.firstFailure) return text;
  return repeatedEditResult({
    ...failure,
    count: repeat.count,
    firstFailure: repeat.firstFailure,
  });
}

/** A result with the tool's parameters and an example after it, when known. */
function withUsage(text: string, tool: ToolCallState["tool"]): string {
  const usage = toolCallUsage(tool);
  return usage ? `${text}\n${usage}` : text;
}

export async function preprocessToolCalls(
  dispatch: AppThunkDispatch,
  ideMessenger: IIdeMessenger,
  generatedToolCalls: ToolCallState[],
  allowOutsideWorkspace = false,
  priorSteps: readonly EditStep[] = [],
): Promise<void> {
  // Tool call pre-processing
  await Promise.all(
    generatedToolCalls.map(async (tcState) => {
      let errorReason: ContinueErrorReason | undefined = undefined;
      let errorMessage: string | undefined = undefined;
      let preprocessedArgs: Record<string, unknown> | undefined = undefined;
      const result = await ideMessenger.request("tools/preprocessArgs", {
        toolName: tcState.toolCall.function.name,
        args: tcState.parsedArgs,
        ...(allowOutsideWorkspace ? { allowOutsideWorkspace } : {}),
      });
      if (result.status === "success") {
        if (result.content.args && result.content.argRepairs) {
          dispatch(
            setRepairedToolCallArgs({
              toolCallId: tcState.toolCallId,
              args: result.content.args,
              repairs: result.content.argRepairs,
            }),
          );
        }
        preprocessedArgs = result.content.preprocessedArgs;
        errorMessage = result.content.errorMessage;
        errorReason = result.content.errorReason;
      } else {
        errorMessage = result.error;
        errorReason = ContinueErrorReason.Unknown;
      }
      const toolName = tcState.toolCall.function.name;
      // The same edit call as the failed one just before it, nothing changed
      // in between (core/edit/editRepeat.ts)
      const repeat = isIdeEditTool(toolName)
        ? editRepeatOf(
            priorSteps,
            toolName,
            tcState.parsedArgs,
            typeof preprocessedArgs?.editingFileContents === "string"
              ? preprocessedArgs.editingFileContents
              : undefined,
          )
        : undefined;
      if (!errorReason && repeat && APPLY_FAILED.test(repeat.firstFailure)) {
        // The check passed, as it did the last time; the apply step is what
        // failed, and it would meet the same editor. Not run.
        dispatch(errorToolCall({ toolCallId: tcState.toolCallId }));
        dispatch(
          updateToolCallOutput({
            toolCallId: tcState.toolCallId,
            contextItems: [
              {
                icon: "problems",
                name: "Repeated edit",
                description: "Identical to the edit that just failed; not run",
                content: repeatedEditResult({
                  tool: toolName,
                  file: tcState.parsedArgs?.filepath,
                  cause: "apply-failed",
                  notApplied: notAppliedReasonIn(repeat.firstResult),
                  count: repeat.count,
                  firstFailure: repeat.firstFailure,
                }),
                hidden: false,
              },
            ],
          }),
        );
        return;
      }
      if (errorReason) {
        dispatch(
          errorToolCall({
            toolCallId: tcState.toolCallId,
          }),
        );
        // A fragment is not sent back as the call: the result shows the
        // correct shape instead. The call is the newest message, not yet
        // sent, and keeps its id, so the cached prefix and the pairing hold.
        if (
          isIdeEditTool(toolName) &&
          editArgumentsMissing(errorReason) &&
          editArgumentsAreFragment(
            tcState.toolCall.function.arguments,
            tcState.parsedArgs,
          )
        ) {
          dispatch(clearToolCallArguments({ toolCallId: tcState.toolCallId }));
        }
        dispatch(
          updateToolCallOutput({
            toolCallId: tcState.toolCallId,
            contextItems: [
              {
                icon: "problems",
                name: "Invalid Tool Call",
                description: "",
                // The edit tools search for old_string here, so most edit
                // failures end at this point: the result names the cause
                content: isIdeEditTool(toolName)
                  ? editResult(
                      {
                        tool: toolName,
                        file: tcState.parsedArgs?.filepath,
                        cause: editFailureCauseOf(errorReason),
                        detail: errorMessage,
                        usage: toolCallUsage(tcState.tool),
                      },
                      repeat,
                    )
                  : errorReason === ContinueErrorReason.ToolNotFound &&
                      errorMessage
                    ? // A wrong name, not wrong arguments: core's text as it is
                      errorMessage
                    : // Not always the arguments' fault (a missing file, a
                      // path outside the workspace): the message says which
                      `${toolName} did not run: ${errorMessage}`,
                hidden: false,
              },
            ],
          }),
        );
      } else if (preprocessedArgs) {
        dispatch(
          setProcessedToolCallArgs({
            toolCallId: tcState.toolCallId,
            newArgs: preprocessedArgs,
          }),
        );
      }
    }),
  );
}
