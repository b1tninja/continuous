import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { ResolvedReview } from "./resolveReviews.js";

/** The folders that hold review instruction files, in order of precedence. */
export const REVIEW_DIRS = [
  ".continuous/agents",
  ".continue/agents",
  ".continuous/checks",
  ".continue/checks",
] as const;

/** Runs git with these arguments in the current directory and returns stdout. */
export type RefGitRunner = (args: string[]) => string;

export const defaultRefGit: RefGitRunner = (args) =>
  execFileSync("git", args, {
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });

/**
 * The review instruction files as they are at `ref`, written to `outDir` so
 * the worker can read them like any local file. A pull request that edits
 * `.continue/agents/*.md` therefore cannot change the policy that reviews it:
 * the files come from the base branch, not from the working tree. A ref that
 * does not exist, or holds no review files, gives an empty list.
 */
export function resolveReviewsFromRef(
  ref: string,
  outDir: string,
  git: RefGitRunner = defaultRefGit,
): ResolvedReview[] {
  let listing: string;
  try {
    listing = git([
      "ls-tree",
      "-r",
      "--name-only",
      "-z",
      ref,
      "--",
      ...REVIEW_DIRS,
    ]);
  } catch {
    return [];
  }
  const inRef = new Set(listing.split("\0").filter((f) => f !== ""));

  const seen = new Set<string>();
  const results: ResolvedReview[] = [];
  for (const dir of REVIEW_DIRS) {
    const files = [...inRef]
      .filter((f) => path.posix.dirname(f) === dir && f.endsWith(".md"))
      .sort();
    for (const file of files) {
      const base = path.posix.basename(file);
      if (seen.has(base)) {
        continue;
      }
      seen.add(base);
      let content: string;
      try {
        content = git(["show", `${ref}:${file}`]);
      } catch {
        continue;
      }
      const dest = path.join(outDir, dir.replace(/\//g, "_"), base);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
      results.push({
        name: path.basename(base, ".md").replace(/[-_]/g, " "),
        source: dest,
        sourceType: "local",
      });
    }
  }
  return results;
}

/** A fresh temporary folder for the base-ref files, removed when the process exits. */
export function makeBaseRefDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cn-review-base-"));
  process.once("exit", () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort: the operating system clears the temp folder later.
    }
  });
  return dir;
}
