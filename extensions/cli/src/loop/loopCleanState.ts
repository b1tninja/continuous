import { execFile } from "child_process";

import {
  itemsToNoteDirty,
  parsePorcelainPaths,
  recordDirtyForDue,
} from "core/util/loopCleanState.js";

import { logger } from "../util/logger.js";

import { commitLoop, getSessionLoop } from "./loopSession.js";

/** The paths `git status --porcelain` lists in `cwd`; undefined when git cannot say. */
export function gitDirtyPaths(
  cwd: string = process.cwd(),
): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["status", "--porcelain"],
      { cwd, timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) =>
        resolve(error ? undefined : parsePorcelainPaths(String(stdout))),
    );
  });
}

/**
 * Notes the uncommitted files of every finished item not noted yet (core's
 * itemsToNoteDirty). It informs: a git that cannot answer leaves the item
 * un-noted and the loop goes on.
 */
export async function noteCleanState(
  list: (cwd?: string) => Promise<string[] | undefined> = gitDirtyPaths,
): Promise<void> {
  const before = getSessionLoop();
  if (!before || itemsToNoteDirty(before).length === 0) return;
  try {
    const paths = await list();
    if (!paths) return;
    // The loop may have moved while git ran: read it afresh
    const loop = getSessionLoop();
    if (loop) commitLoop(recordDirtyForDue(loop, paths));
  } catch (error) {
    logger.error("Loop clean-state note failed", { error });
  }
}
