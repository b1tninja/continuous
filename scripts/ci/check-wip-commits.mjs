#!/usr/bin/env node
// Read-only: fail when a branch carries a `wip:` commit (the checkpoint script makes them, and they
// are squashed or reworded before merge).
//   node scripts/ci/check-wip-commits.mjs [--base origin/main] [--head HEAD]
// Looks at the commits in base..head, merge commits excluded. Matches a subject that starts with
// `wip:`, `wip ` or is just `wip` (any case), and `fixup!` / `squash!` markers, which a merge must
// not carry either.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const WIP = /^(wip(:|\s|$)|fixup!|squash!)/i;

/** commits: [{sha, subject}]. Returns the ones a merge must not carry. */
export function findWip(commits) {
  return commits.filter((c) => WIP.test(c.subject.trim()));
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function main() {
  const base = arg("--base", "origin/main");
  const head = arg("--head", "HEAD");
  const out = execFileSync(
    "git",
    ["log", "--no-merges", "--format=%H%x09%s", `${base}..${head}`],
    { encoding: "utf8" },
  );
  const commits = out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [sha, ...rest] = l.split("\t");
      return { sha, subject: rest.join("\t") };
    });
  const bad = findWip(commits);
  for (const c of bad)
    console.error(
      `${c.sha.slice(0, 9)} ${c.subject}: squash or reword before merge`,
    );
  if (bad.length) process.exit(1);
  console.log(
    `wip-commits: ${commits.length} commits in ${base}..${head}, none wip`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
