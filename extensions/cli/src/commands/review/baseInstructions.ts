import * as path from "path";

/**
 * Where a review's instruction file is read from (GAP29). A pull request
 * must not change its own review policy, so a file that lives in the
 * repository is read from the base ref, not from the working tree.
 */

export type GitRunner = (args: string[]) => string | null;

export type InstructionSource =
  | { kind: "base"; text: string }
  | { kind: "missing-at-base" }
  | { kind: "disk" };

export type MinSeverity = "high";

function toRepoPath(
  source: string,
  cwd: string,
  topLevel: string,
): string | null {
  const absolute = path.resolve(cwd, source);
  const relative = path.relative(topLevel, absolute);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return relative.split(path.sep).join("/");
}

/**
 * Read `source` as it is at `baseRef`. A file outside the repository, or a
 * repository that git cannot read, is left to the disk. A file inside the
 * repository that the base ref does not hold (the pull request adds it) is
 * "missing-at-base" and does not apply.
 */
export function readInstructionFromBase(
  source: string,
  baseRef: string,
  cwd: string,
  git: GitRunner,
): InstructionSource {
  const topLevel = git(["rev-parse", "--show-toplevel"])?.trim();
  if (!topLevel) {
    return { kind: "disk" };
  }
  const repoPath = toRepoPath(source, cwd, topLevel);
  if (!repoPath) {
    return { kind: "disk" };
  }
  if (
    git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]) === null
  ) {
    return { kind: "disk" };
  }
  const text = git(["show", `${baseRef}:${repoPath}`]);
  return text === null ? { kind: "missing-at-base" } : { kind: "base", text };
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
