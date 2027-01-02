import { isIdeEditTool } from "../../../edit/editFailure";
import { BuiltInToolNames } from "../../builtIn";
import {
  CLIENT_OUTCOME_RESULTS,
  editErrorType,
  isFinishedSubagentStatus,
  isWebviewTool,
  MAX_REPORTED_ERROR_CHARS,
  MAX_REPORTED_OUTPUT_CHARS,
  type AuditSubagentEnd,
  type ClientOutcomeReport,
  type ClientOutcomeResult,
} from "./clientOutcomeReport";
import { isAuditErrorType, type AuditErrorType } from "./errorType";
import { clipMasked, maskText } from "./mask";
import type { AuditAgent } from "./record";
import type { AuditTrail, OutcomeRecordInput } from "./trail";

/**
 * Writes the outcome of a tool call the chat page ran (ROADMAP UR2), in the
 * shape core's own `handleToolCall` writes: `ran`, `exit: 1` and the error
 * line for a failure, the size and hash of the output for a success. A
 * failure also gets its kind, `errType`.
 *
 * The report comes from the page, so it is checked field by field. It can
 * only close a decision this trail wrote and still waits on, once, and only
 * for a tool the page runs. The one exception is a call that failed while
 * its arguments were checked: most edit failures end there, before any
 * decision, and an identical edit sent again is stopped there too. Such an
 * outcome is marked `undecided`, so stuck detection sees it and the lists of
 * decisions skip it.
 */

const MAX_ID_CHARS = 512;
const MAX_KEPT_ERROR_CHARS = 1000;
const MAX_DURATION_MS = 7 * 24 * 3600 * 1000;
const MAX_SUBAGENT_CALLS = 100_000;
const MAX_UNDECIDED_SEEN = 500;
const CANCELLED = "cancelled";

/** Undecided outcomes written, so one call is not written twice */
const undecidedSeen = new WeakMap<AuditTrail, Set<string>>();

const isId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS;

const count = (v: unknown, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0
    ? Math.min(Math.round(v), max)
    : undefined;

/** The first line of the error text, masked and bounded. */
export function reportedError(error: unknown): string | undefined {
  if (typeof error !== "string") return undefined;
  const cut = error.length > MAX_REPORTED_ERROR_CHARS;
  const text = error.slice(0, MAX_REPORTED_ERROR_CHARS).trim();
  if (!text) return undefined;
  const masked = maskText(text, { open: cut }).text;
  const first =
    masked
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return clipMasked(first, MAX_KEPT_ERROR_CHARS) || undefined;
}

function subagentEnd(
  tool: string,
  value: unknown,
): AuditSubagentEnd | undefined {
  if (tool !== BuiltInToolNames.Subagent) return undefined;
  if (!value || typeof value !== "object") return undefined;
  const { status, calls } = value as Partial<AuditSubagentEnd>;
  const n = count(calls, MAX_SUBAGENT_CALLS);
  return isFinishedSubagentStatus(status) && n !== undefined
    ? { status, calls: n }
    : undefined;
}

function outputOf(report: ClientOutcomeReport) {
  if (typeof report.output !== "string") return {};
  const output = report.output.slice(0, MAX_REPORTED_OUTPUT_CHARS);
  const outBytes = count(report.outBytes, Number.MAX_SAFE_INTEGER);
  return { output, ...(outBytes === undefined ? {} : { outBytes }) };
}

/** The kind of a failure: the page's when it is a known one, else worked out. */
function errorTypeOf(
  report: ClientOutcomeReport,
  tool: string,
  error: string | undefined,
  fallback: AuditErrorType,
): AuditErrorType {
  if (isAuditErrorType(report.errType)) return report.errType;
  const named = error && isIdeEditTool(tool) ? editErrorType(error) : undefined;
  return named ?? fallback;
}

function endingOf(
  report: ClientOutcomeReport,
  tool: string,
): Omit<OutcomeRecordInput, "callId"> {
  const subagent = subagentEnd(tool, report.subagent);
  const durMs = count(report.durMs, MAX_DURATION_MS);
  const common = {
    ...(subagent ? { subagent } : {}),
    ...(durMs === undefined ? {} : { durMs }),
  };
  const error = reportedError(report.error);
  if (report.result === "done") {
    return { ran: true, ...common, ...outputOf(report) };
  }
  if (report.result === "errored") {
    const why = error ?? `${tool} failed`;
    if (!report.started) {
      const errType = errorTypeOf(report, tool, error, "not-started");
      return { ran: false, error: why, errType };
    }
    const errType = errorTypeOf(
      report,
      tool,
      error,
      subagent ? "subagent-failed" : "other",
    );
    return { ran: true, exit: 1, ...common, error: why, errType };
  }
  // No exit code for a cancelled call, as for a command a signal ended
  return report.started
    ? { ran: true, cancelled: true, ...common, error: error ?? CANCELLED }
    : { ran: false, cancelled: true, ...(error ? { error } : {}) };
}

function isReport(data: unknown): data is ClientOutcomeReport {
  if (!data || typeof data !== "object") return false;
  const r = data as Partial<ClientOutcomeReport>;
  return (
    isId(r.callId) &&
    isWebviewTool(r.tool) &&
    CLIENT_OUTCOME_RESULTS.includes(r.result as ClientOutcomeResult) &&
    typeof r.started === "boolean"
  );
}

function recordUndecided(trail: AuditTrail, report: ClientOutcomeReport) {
  const where = report.undecided;
  if (!where || !isId(where.sessionId) || report.result !== "errored") return;
  let seen = undecidedSeen.get(trail);
  if (!seen) undecidedSeen.set(trail, (seen = new Set()));
  const key = `${where.sessionId}\u0000${report.callId}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (seen.size > MAX_UNDECIDED_SEEN) {
    seen.delete(seen.values().next().value!);
  }
  const agent =
    where.agent && typeof where.agent === "object"
      ? (where.agent as AuditAgent)
      : undefined;
  const error = reportedError(report.error);
  trail.outcome({
    callId: report.callId,
    tool: report.tool,
    session: where.sessionId,
    ...(agent ? { agent } : {}),
    ran: false,
    undecided: true,
    error: error ?? `${report.tool} failed`,
    errType: errorTypeOf(report, report.tool, error, "other"),
  });
}

/**
 * Record what the page reported. Returns true when the person's approval of
 * an ask was written with it. Never throws.
 */
export function recordClientOutcome(trail: AuditTrail, data: unknown): boolean {
  try {
    if (!trail.enabled || !isReport(data)) return false;
    const { callId } = data;
    const pending = trail.pendingCall(callId);
    if (!pending) {
      recordUndecided(trail, data);
      return false;
    }
    if (pending.tool !== data.tool || data.undecided) return false;
    if (data.result === "declined" && pending.policy === "ask") {
      trail.answer(callId, false);
      return false;
    }
    // As `handleToolCall` does: a call that ran after an ask was approved.
    // An edit is the exception, since an ordinary ask about one runs unasked
    // (its diff is the review), so there the page has to say it was asked.
    const approved =
      pending.policy === "ask" &&
      data.started &&
      (data.approved === true || !isIdeEditTool(pending.tool));
    if (approved) trail.answer(callId, true);
    trail.outcome({ callId, ...endingOf(data, pending.tool) });
    return approved;
  } catch {
    // the audit never blocks a call
    return false;
  }
}
