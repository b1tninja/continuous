import {
  FINISHED_SUBAGENT_STATUSES,
  type SubagentRunStatus,
} from "../../../subagents/result";
import { BuiltInToolNames, CLIENT_TOOLS_IMPLS } from "../../builtIn";
import type { AuditErrorType } from "./errorType";
import type { AuditAgent } from "./record";

/**
 * How a tool call the chat page ran ended, as the page tells core (ROADMAP
 * UR2). The edit tools, `subagent`, `task_list`, `present_plan` and the Loop
 * tools never reach core's `tools/call`, so without this their decisions in
 * the audit trail had no outcome. Pure: the page builds the report and core
 * checks and writes it (clientOutcome.ts).
 */

/** The tools subagents started together answer in the page (sessionMessaging.ts) */
export const SESSION_TOOL_NAMES: readonly string[] = [
  BuiltInToolNames.ListSessions,
  BuiltInToolNames.SendMessage,
];

/** Whether the chat page, and not core, runs this tool. */
export function isWebviewTool(name: unknown): name is string {
  return (
    typeof name === "string" &&
    ((CLIENT_TOOLS_IMPLS as readonly string[]).includes(name) ||
      SESSION_TOOL_NAMES.includes(name))
  );
}

export const CLIENT_OUTCOME_RESULTS = [
  "done",
  "errored",
  "cancelled",
  /** The person refused the call when asked */
  "declined",
] as const;
export type ClientOutcomeResult = (typeof CLIENT_OUTCOME_RESULTS)[number];

/** Most error text core reads; the trail keeps 200 characters of one line */
export const MAX_REPORTED_ERROR_CHARS = 4000;
/** Most output text core hashes; the size is the whole output's */
export const MAX_REPORTED_OUTPUT_CHARS = 64 * 1024;

export interface AuditSubagentEnd {
  status: SubagentRunStatus;
  /** Tool calls the subagent made */
  calls: number;
}

export interface ClientOutcomeReport {
  callId: string;
  tool: string;
  result: ClientOutcomeResult;
  /** False when the call ended before the tool started */
  started: boolean;
  /** The person approved the call when asked */
  approved?: true;
  /** The error as the tool gave it. Core masks and bounds it. */
  error?: string;
  /** The kind of failure, when the page knows it. Core works it out otherwise. */
  errType?: AuditErrorType;
  /** The result's text. Core hashes it and never stores it. */
  output?: string;
  /** The whole output's size, when `output` was cut */
  outBytes?: number;
  durMs?: number;
  subagent?: AuditSubagentEnd;
  /**
   * A call that failed while its arguments were checked, before any
   * decision: where the outcome is written, since no decision says.
   */
  undecided?: { sessionId: string; agent?: AuditAgent };
}

export function isFinishedSubagentStatus(
  status: unknown,
): status is SubagentRunStatus {
  return (FINISHED_SUBAGENT_STATUSES as unknown[]).includes(status);
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** A first line of an edit failure whose cause is on the next line */
const NEEDS_DETAIL =
  /: (?:the apply step failed(?: part-way)?|the arguments are not a valid edit)\.$/;
/** `<tool> did not change <file>.`, with no cause after it */
const BARE_LEAD = /^\S+ did not change (?:[a-zA-Z]:)?[^:]*\.$/;
/** What follows the first line when the failing step gave no detail */
const NO_DETAIL = / is unchanged\b|^An apply that fails/;

/**
 * A refusal of bad arguments without the text of the edit it quotes back to
 * the model (core/edit/searchAndReplace/multiEditValidation.ts): the example
 * filled with the call's own values, and the JSON parser's excerpt.
 */
function withoutEditText(detail: string): string {
  return detail
    .replace(
      /^(edits arrived as a string that is not valid JSON) \(.*\)(, so nothing was changed)/,
      "$1$2",
    )
    .replace(
      /(?:; each edit is| Send only "[^"]*":|:)?\s*(?:\{"filepath": |(?:"edits": \[)?\{"old_string": ).*$/,
      ".",
    )
    .replace(/\.\.$/, ".");
}

/**
 * The one line of an edit failure (core/edit/editFailure.ts) the trail keeps:
 * the first, which names the file and the cause, and the failing step's own
 * words when the first line names no cause. A repeat's result gives the line
 * of the failure it repeats, so the same failure reads the same each time.
 */
export function editErrorLine(result: string): string {
  const [first = "", second] = lines(result.slice(0, MAX_REPORTED_ERROR_CHARS));
  const repeated =
    /(?:identical to the one just before it, which failed|identical \S+ call in a row, and each one failed the same way): ("(?:[^"\\]|\\.)*")/.exec(
      first,
    );
  if (repeated) {
    try {
      return String(JSON.parse(repeated[1]));
    } catch {
      return first;
    }
  }
  if (
    second &&
    (NEEDS_DETAIL.test(first) || BARE_LEAD.test(first)) &&
    !NO_DETAIL.test(second)
  ) {
    const detail = first.endsWith("not a valid edit.")
      ? withoutEditText(second)
      : second;
    return `${first} ${detail}`;
  }
  return first;
}

/** The cause each first line of an edit failure names */
const EDIT_CAUSES: [RegExp, AuditErrorType][] = [
  [/: the old text was not found in the file\./, "not-found"],
  [/: the old text was found more than once\./, "not-unique"],
  [/: the file changed since it was read\b/, "file-changed"],
  [/: the file does not exist\./, "file-missing"],
  [/: the arguments are not a valid edit\./, "invalid-arguments"],
  [/: the apply step failed\b/, "apply-failed"],
];

/** The kind of failure an edit's error line names; undefined when it names none. */
export function editErrorType(line: string): AuditErrorType | undefined {
  if (!/^\S+ did not (?:change|finish editing) /.test(line)) return undefined;
  return EDIT_CAUSES.find(([cause]) => cause.test(line))?.[1];
}
