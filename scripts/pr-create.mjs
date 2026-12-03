#!/usr/bin/env node
// Open a pull request against this fork, never against the parent repository.
//   node scripts/pr-create.mjs --title "..." --body "..."     (every argument goes to `gh pr create`)
// `gh pr create` in a fork clone targets the parent repository until `gh repo set-default` has been run
// in that clone, and every new worktree starts without it. This wrapper always passes --repo.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const TARGET = "b1tninja/continuous";

/** The owner/name in the output of `gh repo set-default --view`, or null when none is set. */
export function parseDefault(output) {
  const m = /^\s*([\w.-]+\/[\w.-]+)\s*$/m.exec(output ?? "");
  return m ? m[1] : null;
}

/** The repository named by --repo, -R, --repo=x or -Rx in args, or null. */
export function repoFlag(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--repo" || a === "-R") return args[i + 1] ?? "";
    if (a.startsWith("--repo=")) return a.slice(7);
    if (a.startsWith("-R") && a.length > 2) return a.slice(2);
  }
  return null;
}

/** Returns {ok: true, args} (the arguments for `gh`) or {ok: false, error}. */
export function plan(args, defaultView, target = TARGET) {
  const given = repoFlag(args);
  if (given !== null && given.toLowerCase() !== target.toLowerCase()) {
    return { ok: false, error: `refusing: --repo ${given} is not ${target}` };
  }
  const dflt = parseDefault(defaultView);
  if (dflt && dflt.toLowerCase() !== target.toLowerCase()) {
    return {
      ok: false,
      error: `refusing: the default repository of this clone is ${dflt}; run: gh repo set-default ${target}`,
    };
  }
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--repo" || args[i] === "-R") i++;
    else if (!/^(--repo=|-R.)/.test(args[i])) rest.push(args[i]);
  }
  return { ok: true, args: ["pr", "create", "--repo", target, ...rest] };
}

function main() {
  const view = spawnSync("gh", ["repo", "set-default", "--view"], {
    encoding: "utf8",
  });
  const result = plan(process.argv.slice(2), view.stdout);
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  return spawnSync("gh", result.args, { stdio: "inherit" }).status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(main());
}
