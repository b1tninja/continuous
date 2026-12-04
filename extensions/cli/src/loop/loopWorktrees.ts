import path from "node:path";

import {
  applyPatch,
  createItemWorktree,
  dirtyFiles,
  execFileGit,
  removeStaleItemWorktree,
  removeWorktree,
  type GitRunner,
  type WorktreeDeps,
  type WorktreeInfo,
} from "core/util/worktree.js";

/** The worktree operations a wave needs (the seam `loopWave.ts` fakes in tests). */
export interface LoopWorktreeOps {
  /** A worktree for the item, with the main checkout's uncommitted changes */
  create(itemId: string): Promise<string>;
  /** Applies a worker's patch to the main checkout; a refusal says why */
  apply(patch: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  remove(path: string): Promise<void>;
}

/** The plan's slug, for the branch and the folder: its file's name. */
export function planSlug(planFile: string | undefined): string {
  const base = planFile?.split(/[\\/]/).pop() ?? "";
  return base.replace(/\.md$/i, "") || "plan";
}

export interface CoreLoopWorktreeOptions {
  /** Where the CLI was started; the main checkout is found from here. */
  cwd: () => string;
  /** The running plan's slug. */
  slug: () => string;
  git?: GitRunner;
  /** Told when the repository's setup commands were skipped. */
  notify?: (message: string) => void;
  /** Where worktrees live; core's default when absent. */
  root?: string;
}

/**
 * The CLI's wave worktrees on the core service (`core/util/worktree.ts`), the
 * one the IDE uses: a `continued/loop-<slug>-<itemId>` branch per item cut
 * from HEAD plus the checkout's uncommitted state, a baseline commit, setup
 * commands behind project trust, stale worktrees of the same item removed,
 * and a patch refused when it touches a file the checkout changed since the
 * wave started (the files the person edited, or earlier workers of this wave
 * merged) or does not apply. The main checkout is the repository's top level,
 * not the directory `cn` was started in.
 */
export function createCoreLoopWorktrees(
  options: CoreLoopWorktreeOptions,
): LoopWorktreeOps {
  const git = options.git ?? execFileGit;
  const deps: WorktreeDeps = { git, notify: options.notify };
  const live = new Map<string, WorktreeInfo>();
  let repo: string | undefined;
  /** The checkout's uncommitted files when the wave's first worktree was made */
  let dirtyBefore = new Set<string>();

  const mainCheckout = async (): Promise<string> => {
    const top = (
      await git(["rev-parse", "--show-toplevel"], options.cwd())
    ).trim();
    return path.resolve(top);
  };

  return {
    async create(itemId) {
      repo ??= await mainCheckout();
      if (live.size === 0) {
        dirtyBefore = new Set(await dirtyFiles(repo, deps));
      }
      const slug = options.slug();
      await removeStaleItemWorktree(repo, slug, itemId, deps);
      const info = await createItemWorktree(
        { repo, slug, itemId, root: options.root },
        deps,
      );
      if (info.setupNotice) options.notify?.(info.setupNotice);
      live.set(info.path, info);
      return info.path;
    },
    async apply(patch) {
      if (!patch.trim()) return { ok: true };
      try {
        repo ??= await mainCheckout();
        const touchedSince = (await dirtyFiles(repo, deps)).filter(
          (f) => !dirtyBefore.has(f),
        );
        const result = await applyPatch(repo, patch, { touchedSince }, deps);
        return result.applied
          ? { ok: true }
          : { ok: false, reason: result.message };
      } catch (e) {
        return { ok: false, reason: (e as Error).message };
      }
    },
    async remove(worktree) {
      const info = live.get(worktree);
      if (!info || !repo) return;
      live.delete(worktree);
      await removeWorktree(repo, info, { deleteBranch: true }, deps);
    },
  };
}
