/**
 * The kind of failure an outcome records as `errType`, beside the error line
 * in `errSig` (plans/research/audit-sota-2027-01-01.md). A value from this
 * fixed list holds no path and no text of the call, so failures can be
 * counted and grouped by it. The edit kinds are the causes
 * core/edit/editFailure.ts names. Pure: the page and core both read it.
 */
export const AUDIT_ERROR_TYPES = [
  /** old_string is not in the file */
  "not-found",
  /** old_string is in the file more than once */
  "not-unique",
  /** The file changed after the edit read it */
  "file-changed",
  "file-missing",
  /** The arguments could not be read or are not what the tool takes */
  "invalid-arguments",
  /** Writing the edit into the editor failed */
  "apply-failed",
  /** A check the call waits for did not answer in time */
  "timeout",
  /** The call was allowed and then stopped before it started (a Loop hold) */
  "not-started",
  /** The run of a subagent failed */
  "subagent-failed",
  "other",
] as const;

export type AuditErrorType = (typeof AUDIT_ERROR_TYPES)[number];

export function isAuditErrorType(value: unknown): value is AuditErrorType {
  return (AUDIT_ERROR_TYPES as readonly unknown[]).includes(value);
}
