import type { BranchAndDir, IDE } from "..";
import { SqliteDb } from "./refreshIndex";

/** How long a search waits for the editor to name the current branch. */
export const BRANCH_LOOKUP_TIMEOUT_MS = 500;

const lastKnownBranch = new Map<string, string>();

/** Remember the branch `directory` was last seen on. */
export function rememberBranch(directory: string, branch: string): void {
  lastKnownBranch.set(directory, branch);
}

async function lastIndexedBranch(
  directory: string,
): Promise<string | undefined> {
  try {
    const db = await SqliteDb.get();
    const row = await db.get(
      `SELECT branch FROM tag_catalog WHERE dir = ?
       ORDER BY lastUpdated DESC, id DESC LIMIT 1`,
      [directory],
    );
    return row ? String(row.branch) : undefined;
  } catch (e) {
    console.warn(`Could not read the indexed branch of ${directory}: ${e}`);
    return undefined;
  }
}

async function lookUp(
  ide: IDE,
  directory: string,
  timeoutMs: number,
): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookup = (async () => {
    const branch = await ide.getBranch(directory);
    if (typeof branch !== "string") return undefined;
    // A late answer still serves the next search
    rememberBranch(directory, branch);
    return branch;
  })().catch((e) => {
    console.warn(`Branch lookup failed for ${directory}: ${e}`);
    return undefined;
  });
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  try {
    return await Promise.race([lookup, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The (folder, branch) pairs to read the index for. When the editor is slow
 * to name a branch, the branch last seen for that folder is used, then the
 * one most recently indexed. A folder with neither is left out: nothing is
 * indexed for it, and a made-up branch name would match nothing.
 */
export async function resolveBranchTags(
  ide: IDE,
  directories: string[],
  timeoutMs: number = BRANCH_LOOKUP_TIMEOUT_MS,
): Promise<BranchAndDir[]> {
  const tags = await Promise.all(
    directories.map(async (directory): Promise<BranchAndDir | undefined> => {
      let branch = await lookUp(ide, directory, timeoutMs);
      if (branch === undefined) {
        branch =
          lastKnownBranch.get(directory) ??
          (await lastIndexedBranch(directory));
        console.warn(
          branch === undefined
            ? `No branch known for ${directory}; its index is not searched`
            : `Branch lookup for ${directory} gave no answer; using "${branch}"`,
        );
      }
      return branch === undefined ? undefined : { directory, branch };
    }),
  );
  return tags.filter((tag): tag is BranchAndDir => tag !== undefined);
}
