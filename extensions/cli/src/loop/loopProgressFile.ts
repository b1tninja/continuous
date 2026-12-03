import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";

import {
  appendProgress,
  formatProgressBlock,
  itemsToRecord,
  loopProgressPath,
  progressKey,
} from "core/util/loopProgress.js";

import { getSessionLoop, getSessionTaskPlan } from "../session.js";
import { logger } from "../util/logger.js";

import { planFilePath } from "./loopSession.js";

/** Paths `git status --porcelain` lists in `cwd`; empty when git cannot say. */
function changedPaths(cwd: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["status", "--porcelain"],
      { cwd, timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) =>
        resolve(
          error
            ? []
            : String(stdout)
                .split(/\r?\n/)
                .map((l) => l.slice(3).trim())
                .filter(Boolean),
        ),
    );
  });
}

/** Ended runs already written, by loop start time. */
const written = new Map<string, Set<string>>();

/**
 * Appends a block for every item run that ended since the last call, to the
 * loop's progress file (ROADMAP Y1). It only records: a failed write is logged
 * and the loop goes on, and nothing reads the file back into a decision.
 */
export async function recordLoopProgress(
  cwd: string = process.cwd(),
  now: Date = new Date(),
): Promise<void> {
  const loop = getSessionLoop();
  const planFile = planFilePath();
  if (!loop || !planFile) return;
  const seen = written.get(loop.startedAt) ?? new Set<string>();
  written.set(loop.startedAt, seen);
  const due = itemsToRecord(loop, seen);
  if (due.length === 0) return;
  try {
    const file = path.join(cwd, loopProgressPath(planFile, loop));
    const files = await changedPaths(cwd);
    const plan = getSessionTaskPlan();
    let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    for (const item of due) {
      const next = loop.items.find((i) => i.status === "pending")?.id;
      text = appendProgress(
        text,
        formatProgressBlock({
          item,
          title: plan?.items.find((p) => p.id === item.id)?.text,
          changedFiles: files,
          next,
          now,
        }),
      );
      seen.add(progressKey(item));
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  } catch (error) {
    logger.error("Loop progress file failed", { error });
  }
}
