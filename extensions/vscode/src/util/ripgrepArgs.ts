/**
 * Arguments and results for the ripgrep the search tools run
 * (VsCodeIde.runRipgrepQuery), as pure functions.
 *
 * ripgrep exits 2 when anything went wrong, "even if matches were found". The
 * IDE always passed `--ignore-file .continuousignore` (and two more), and a
 * folder without one of those files makes ripgrep report "No such file" and
 * exit 2. Every search in such a folder then failed, and the search tool told
 * the model its (valid) regex was invalid.
 */

export const IGNORE_FILE_NAMES = [
  ".continuousignore",
  ".continueignore",
  ".gitignore",
] as const;

/**
 * `--ignore-file <name>` pairs for the names that exist in the folder, in
 * order. `exists` answers for one file name relative to the searched folder.
 */
export function ignoreFileArgs(
  names: readonly string[],
  exists: (name: string) => boolean,
): string[] {
  return names.flatMap((name) => (exists(name) ? ["--ignore-file", name] : []));
}

export const NO_MATCHES =
  "No matches found. Build, secrets, etc. dirs and files are not included.";

export type RipgrepOutcome =
  { kind: "output"; text: string } | { kind: "error"; message: string };

/** The first non-blank line of ripgrep's stderr, trimmed and capped. */
function firstStderrLine(stderr: string): string {
  const line = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  return line ? line.slice(0, 300) : "";
}

/**
 * What a finished ripgrep run means. Exit 0 is its output; 1 is no matches;
 * 2 with output is the output (some file or folder could not be read, which
 * is not a reason to discard what was found); anything else is an error that
 * carries ripgrep's own first line, so the reason reaches the model.
 */
export function ripgrepOutcome(
  code: number | null,
  stdout: string,
  stderr: string,
): RipgrepOutcome {
  if (code === 0) return { kind: "output", text: stdout };
  if (code === 1) return { kind: "output", text: NO_MATCHES };
  if (code === 2 && stdout.trim()) return { kind: "output", text: stdout };
  const reason = firstStderrLine(stderr);
  return {
    kind: "error",
    message: `Process exited with code ${code}${reason ? `: ${reason}` : ""}`,
  };
}

/**
 * The workspace folders a search can run in: those that exist. A folder that
 * was deleted (a removed worktree, a disconnected drive) made `spawn` fail
 * with "spawn <ripgrep> ENOENT", which names the binary though the folder is
 * what is missing, and ended a search that had other folders to look in.
 * Throws when folders were given and none exists.
 */
export function searchableDirs<T>(
  dirs: readonly T[],
  exists: (dir: T) => boolean,
): T[] {
  const present = dirs.filter(exists);
  if (dirs.length > 0 && present.length === 0) {
    throw new Error(
      "None of the workspace folders exists, so nothing was searched",
    );
  }
  return present;
}
