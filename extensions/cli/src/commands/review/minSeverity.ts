/**
 * `cn review --min-severity`. The level only changes the review prompt: the
 * reviewer's answer has no severity field, so nothing here filters a result.
 */

export type MinSeverity = "high";

/** Validate the flag's value. Throws before any review starts. */
export function parseMinSeverity(
  value: string | undefined,
): MinSeverity | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "high") {
    return "high";
  }
  throw new Error(`--min-severity accepts "high", not "${value}"`);
}

/** Prompt text that narrows a review to high-severity findings. */
export function severityInstruction(min: MinSeverity | undefined): string {
  if (min !== "high") {
    return "";
  }
  return `
## Severity
- Report and fix ONLY high-severity violations: a defect that breaks behaviour, loses data, or opens a security hole.
- Do NOT edit any file for a medium or low severity finding, and do not list one. If every finding is below high severity, state that no high-severity issues were found and do not edit any files.
`;
}
