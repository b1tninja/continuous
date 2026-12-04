#!/usr/bin/env node
// Read-only: fail when a tracked script, workflow or package.json script uses an idiom that skips
// the git hooks (the pre-commit prettier run, the stash guard, the heading-loss check).
//   node scripts/ci/check-hook-bypass.mjs
// A bypass that must stay is listed in ALLOWED with the reason; an entry nobody uses any more
// fails the check too, so the list cannot rot. Only scripts/, bench/, .github/, .husky/ and the root package.json are scanned; documentation is not.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Scripts and automation only: product code that commits into a throw-away worktree, and test data
// that classifies a command string, are not repository scripts.
const SCANNED =
  /^(scripts|bench|\.github|\.husky|\.githooks)\/.*\.(mjs|cjs|js|ts|sh|bash|ps1|ya?ml|json)$|^package\.json$|^\.husky\/[^.]*$/;
const IGNORED_PATHS =
  /(^|\/)(node_modules|package-lock\.json|[^/]*\.test\.[cm]?[jt]s)/;

// One regex per idiom. `-n` is only a bypass for `git commit`/`git push`, so it is not matched.
export const IDIOMS = [
  { name: "--no-verify", re: /--no-verify\b/ },
  { name: "HUSKY=0", re: /\bHUSKY\s*=\s*0\b/ },
  {
    name: "core.hooksPath override",
    re: /core\.hooksPath\s*=?\s*(\/dev\/null|nul|""|'')/i,
  },
  { name: "-c core.hooksPath", re: /-c\s+core\.hooksPath\b/ },
];

/** Files allowed to carry an idiom, with the reason. Keys are repo-relative paths. */
export const ALLOWED = {
  "scripts/ci/check-hook-bypass.mjs":
    "this file spells out the idioms it searches for",
  "scripts/agents/checkpoint.sh":
    "the WIP checkpoint must never fail on a formatter; `wip:` commits are rejected at merge (check-wip-commits.mjs)",
  "bench/runner.mjs":
    "commits a seed into a throw-away repository the runner creates in a temp directory",
};

/** files: [{path, text}]. Returns {violations: [{path, line, idiom}], stale: [path]}. */
export function scan(files, allowed = ALLOWED) {
  const violations = [];
  const used = new Set();
  for (const { path, text } of files) {
    if (!SCANNED.test(path) || IGNORED_PATHS.test(path)) continue;
    text.split(/\r?\n/).forEach((line, i) => {
      for (const { name, re } of IDIOMS) {
        if (!re.test(line)) continue;
        if (path in allowed) used.add(path);
        else violations.push({ path, line: i + 1, idiom: name });
      }
    });
  }
  const stale = Object.keys(allowed).filter((p) => !used.has(p));
  return { violations, stale };
}

function main() {
  const out = execFileSync("git", ["ls-files", "-z"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const files = [];
  for (const path of out.split("\0").filter(Boolean)) {
    if (!SCANNED.test(path) || IGNORED_PATHS.test(path)) continue;
    try {
      files.push({ path, text: readFileSync(path, "utf8") });
    } catch {
      // a tracked file deleted in the working tree
    }
  }
  const { violations, stale } = scan(files);
  for (const v of violations)
    console.error(`${v.path}:${v.line}: ${v.idiom} skips the git hooks`);
  for (const p of stale)
    console.error(
      `${p}: listed in ALLOWED but no longer uses a bypass; remove the entry`,
    );
  if (violations.length || stale.length) process.exit(1);
  console.log(`hook-bypass: ${files.length} files scanned, no unlisted bypass`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
