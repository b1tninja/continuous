import * as nodeFs from "fs/promises";
import * as path from "path";

import {
  defaultWorktreeFs,
  listLoopWorktrees,
  removeWorktree,
  type LoopWorktree,
  type WorktreeDeps,
} from "./worktree.js";

/** How many loop worktrees are kept when the person has not set a number. */
export const DEFAULT_KEEP_WORKTREES = 15;

function normalize(rel: string): string {
  return rel.replace(/\\/g, "/");
}

export interface AgedWorktree extends LoopWorktree {
  /** Last-modified time of the worktree folder, milliseconds. */
  mtimeMs: number;
}

/**
 * The worktrees to remove so that at most `keep` remain: the oldest first.
 * `protectedPaths` (worktrees a running loop is using) are never chosen and
 * count towards the kept ones.
 */
export function selectWorktreesToPrune(
  worktrees: readonly AgedWorktree[],
  keep: number,
  protectedPaths: Iterable<string> = [],
): AgedWorktree[] {
  const guarded = new Set([...protectedPaths].map(normalize));
  const limit = Math.max(0, Math.floor(keep));
  const excess = worktrees.length - limit;
  if (excess <= 0) {
    return [];
  }
  return [...worktrees]
    .filter((w) => !guarded.has(normalize(w.path)))
    .sort((a, b) => a.mtimeMs - b.mtimeMs)
    .slice(0, excess);
}

function safeName(branch: string): string {
  return branch.replace(/[^A-Za-z0-9._-]+/g, "-");
}

/**
 * Writes the worktree's whole change (everything since it branched from the
 * repository, uncommitted work included) to `<dir>/<branch>.patch` and returns
 * the file, or undefined when there is nothing to save.
 */
export async function saveWorktreeDiff(
  repo: string,
  worktree: Pick<LoopWorktree, "path" | "branch">,
  dir: string,
  deps: Pick<WorktreeDeps, "git" | "fs">,
): Promise<string | undefined> {
  const fs = deps.fs ?? defaultWorktreeFs;
  const base = (
    await deps.git(["merge-base", "HEAD", worktree.branch], repo)
  ).trim();
  await deps.git(["add", "-A"], worktree.path);
  const patch = await deps.git(
    ["diff", "--binary", "--cached", base],
    worktree.path,
  );
  if (patch.trim() === "") {
    return undefined;
  }
  await fs.mkdir(dir);
  const file = path.join(dir, `${safeName(worktree.branch)}.patch`);
  await fs.writeFile(file, patch);
  return file;
}

export interface PruneOptions {
  /** At most this many loop worktrees stay; the default is `DEFAULT_KEEP_WORKTREES`. */
  keep?: number;
  /** Where each removed worktree's patch is saved first. */
  diffDir: string;
  /** Worktrees in use; never removed. */
  protectedPaths?: Iterable<string>;
  /** Overridable for tests; the folder's mtime by default. */
  mtimeOf?: (dir: string) => Promise<number>;
}

export interface PruneResult {
  removed: { path: string; branch: string; patch?: string }[];
  /** Worktrees left in place because their diff could not be saved. */
  kept: { path: string; branch: string; reason: string }[];
}

/**
 * Removes the oldest loop worktrees beyond the cap. The diff of each is saved
 * before it goes; a worktree whose diff cannot be saved is kept and reported,
 * so removal never loses work.
 */
export async function pruneLoopWorktrees(
  repo: string,
  options: PruneOptions,
  deps: WorktreeDeps,
): Promise<PruneResult> {
  const mtimeOf =
    options.mtimeOf ?? (async (dir) => (await nodeFs.stat(dir)).mtimeMs);
  const listed = await listLoopWorktrees(repo, deps);
  const aged: AgedWorktree[] = [];
  for (const w of listed) {
    aged.push({ ...w, mtimeMs: await mtimeOf(w.path).catch(() => 0) });
  }
  const victims = selectWorktreesToPrune(
    aged,
    options.keep ?? DEFAULT_KEEP_WORKTREES,
    options.protectedPaths,
  );
  const result: PruneResult = { removed: [], kept: [] };
  for (const w of victims) {
    let patch: string | undefined;
    try {
      patch = await saveWorktreeDiff(repo, w, options.diffDir, deps);
    } catch (e) {
      result.kept.push({
        path: w.path,
        branch: w.branch,
        reason: `its diff could not be saved: ${(e as Error).message}`,
      });
      continue;
    }
    await removeWorktree(repo, w, { deleteBranch: true }, deps);
    result.removed.push({ path: w.path, branch: w.branch, patch });
  }
  return result;
}
