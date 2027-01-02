import type { ContextItem, SubagentRunState } from "core";
import {
  editErrorLine,
  isFinishedSubagentStatus,
  MAX_REPORTED_ERROR_CHARS,
  MAX_REPORTED_OUTPUT_CHARS,
  type ClientOutcomeReport,
  type ClientOutcomeResult,
} from "core/tools/permissions/audit/clientOutcomeReport";
import type { AuditErrorType } from "core/tools/permissions/audit/errorType";
import { isIdeEditTool } from "core/edit/editFailure";
import { ContinueError, ContinueErrorReason } from "core/util/errors";
import { stripStuckNote } from "core/util/stuckNotes";
import type { IIdeMessenger } from "../../context/IdeMessenger";

/**
 * Tells core how a tool call this page ran ended, for the audit trail
 * (ROADMAP UR2). Sent and forgotten: nothing here waits, throws or changes
 * what the tool does. Core masks and bounds the text.
 */

export interface CallEnding {
  result: ClientOutcomeResult;
  started?: boolean;
  approved?: boolean;
  error?: string;
  errType?: AuditErrorType;
  output?: readonly ContextItem[];
  durMs?: number;
  subagent?: Pick<SubagentRunState, "status" | "toolCalls">;
  undecided?: ClientOutcomeReport["undecided"];
}

const invalidArgumentErrors = new WeakSet<object>();

/**
 * What a tool throws when it refuses its arguments. It reads as any other
 * refusal; the mark only tells the audit trail what kind of failure it was.
 */
export function invalidArgumentsError(message: string): ContinueError {
  const error = new ContinueError(ContinueErrorReason.Unspecified, message);
  invalidArgumentErrors.add(error);
  return error;
}

export function errorTypeOfThrown(error: object): AuditErrorType | undefined {
  return invalidArgumentErrors.has(error) ? "invalid-arguments" : undefined;
}

function textOf(items: readonly ContextItem[] | undefined): string {
  return (items ?? []).map((item) => item?.content ?? "").join("\n");
}

/** The error line to report for a call of `tool` that failed with `text`. */
export function errorLineOf(tool: string, text: string | undefined): string {
  const clean = stripStuckNote(
    (text ?? "").slice(0, MAX_REPORTED_ERROR_CHARS),
  ).trim();
  return isIdeEditTool(tool) ? editErrorLine(clean) : clean;
}

function reportOf(
  callId: string,
  tool: string,
  ending: CallEnding,
): ClientOutcomeReport {
  const error = errorLineOf(tool, ending.error);
  const output =
    ending.result === "done"
      ? stripStuckNote(textOf(ending.output))
      : undefined;
  const cut = output !== undefined && output.length > MAX_REPORTED_OUTPUT_CHARS;
  const run = ending.subagent;
  return {
    callId,
    tool,
    result: ending.result,
    started: ending.started ?? true,
    ...(ending.approved ? { approved: true as const } : {}),
    ...(error ? { error } : {}),
    ...(ending.errType && ending.result === "errored"
      ? { errType: ending.errType }
      : {}),
    ...(output === undefined
      ? {}
      : { output: output.slice(0, MAX_REPORTED_OUTPUT_CHARS) }),
    ...(cut ? { outBytes: new TextEncoder().encode(output).length } : {}),
    ...(ending.durMs === undefined ? {} : { durMs: Math.max(0, ending.durMs) }),
    ...(run && isFinishedSubagentStatus(run.status)
      ? {
          subagent: {
            status: run.status,
            calls: run.toolCalls?.length ?? 0,
          },
        }
      : {}),
    ...(ending.undecided ? { undecided: ending.undecided } : {}),
  };
}

export function reportClientOutcome(
  messenger: Pick<IIdeMessenger, "post"> | undefined,
  callId: string,
  tool: string,
  ending: CallEnding | (() => CallEnding),
): void {
  try {
    const report = reportOf(
      callId,
      tool,
      typeof ending === "function" ? ending() : ending,
    );
    messenger?.post("audit/outcome", report);
  } catch {
    // the audit never breaks a tool call
  }
}

/** How a subagent's run reads as its call's ending. */
export function subagentEnding(
  run: Pick<SubagentRunState, "status" | "toolCalls" | "error">,
  output: readonly ContextItem[] | undefined,
): CallEnding {
  switch (run.status) {
    case "completed":
    // Stopped at its turn limit with a report: the status says so
    case "partial":
      return { result: "done", output, subagent: run };
    case "failed":
      return { result: "errored", error: run.error, subagent: run };
    default:
      return {
        result: "cancelled",
        error: run.error,
        subagent: isFinishedSubagentStatus(run.status)
          ? run
          : { status: "cancelled", toolCalls: run.toolCalls },
      };
  }
}
