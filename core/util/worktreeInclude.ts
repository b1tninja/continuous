import * as path from "path";

import ignore from "ignore";

import type { GitRunner, WorktreeFs } from "./worktree.js";

/** The file in the repository root that names ignored files to copy into a worktree. */
export const WORKTREE_INCLUDE_FILE = ".worktreeinclude";

function normalize(rel: string): string {
  return rel.replace(/\\/g, "/");
}

/**
 * The gitignored files of the repository that `.worktreeinclude` (gitignore
 * syntax) names: `.env` and local config that a new worktree needs and git
 * does not carry. Only files git already ignores are candidates, so the file
 * never pulls in a visible file a second time, and nothing under `.git` is
 * ever listed.
 */
export async function worktreeIncludeFiles(
  repo: string,
  git: GitRunner,
  fs: Pick<WorktreeFs, "exists" | "readFile">,
): Promise<string[]> {
  const file = path.join(repo, WORKTREE_INCLUDE_FILE);
  if (!(await fs.exists(file))) {
    return [];
  }
  const patterns = ignore().add(await fs.readFile(file));
  const ignored = await git(
    ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"],
    repo,
  );
  return ignored
    .split("\0")
    .map(normalize)
    .filter(
      (rel) =>
        rel !== "" &&
        !rel.startsWith("../") &&
        rel.split("/")[0] !== ".git" &&
        patterns.ignores(rel),
    );
}

/** Copies the included files into the worktree; returns the paths copied. */
export async function copyIncludedFiles(
  repo: string,
  worktree: string,
  git: GitRunner,
  fs: Pick<WorktreeFs, "exists" | "readFile" | "mkdir" | "copyFile">,
): Promise<string[]> {
  const files = await worktreeIncludeFiles(repo, git, fs);
  for (const rel of files) {
    const dest = path.join(worktree, rel);
    await fs.mkdir(path.dirname(dest));
    await fs.copyFile(path.join(repo, rel), dest);
  }
  return files;
}
