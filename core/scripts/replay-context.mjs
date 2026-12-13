#!/usr/bin/env node
/**
 * Replay recorded sessions under masking policies and print, per policy, the
 * tokens kept, what was rewritten, the references that would dangle and the
 * re-reads a policy forces or avoids. Offline: no model is called, and the
 * sessions are only read.
 *
 *   npm run replay:context -- --sessions ~/.continuous/sessions
 *   npm run replay:context -- --sessions a.jsonl,b.jsonl --window 131072 --per-session
 *
 * A thin wrapper around util/contextReplay.report.vitest.ts, which reads the
 * CONTEXT_REPLAY_* environment variables. Same shape as replay-ageing.mjs.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HELP = `Usage: npm run replay:context -- --sessions <path,...> [options]

  --sessions <path,...>  session files (.jsonl or .json) or folders of them
  --window <tokens>      context window to simulate (default 65536)
  --class <local|cloud>  whose compaction thresholds (default local)
  --min-items <n>        skip sessions shorter than this (default 20)
  --per-session          also print a table per session
  --out <file>           also write the report to a file

The report holds counts only: no message text and no tool output.
`;

const flags = {
  "--sessions": "CONTEXT_REPLAY_SESSIONS",
  "--window": "CONTEXT_REPLAY_WINDOW",
  "--class": "CONTEXT_REPLAY_CLASS",
  "--min-items": "CONTEXT_REPLAY_MIN_ITEMS",
  "--out": "CONTEXT_REPLAY_OUT",
};

const expand = (p) => resolve(p.startsWith("~") ? homedir() + p.slice(1) : p);

const env = { ...process.env };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--help" || a === "-h") {
    console.log(HELP);
    process.exit(0);
  }
  if (a === "--per-session") {
    env.CONTEXT_REPLAY_PER_SESSION = "1";
    continue;
  }
  const name = flags[a];
  if (!name || i + 1 >= args.length) {
    console.error(`Unknown or incomplete option: ${a}\n\n${HELP}`);
    process.exit(2);
  }
  const value = args[++i];
  env[name] =
    a === "--sessions"
      ? value.split(",").map(expand).join(",")
      : a === "--out"
        ? expand(value)
        : value;
}
if (!env.CONTEXT_REPLAY_SESSIONS) {
  console.error(HELP);
  process.exit(2);
}

const coreDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const run = spawnSync(
  "npx",
  [
    "vitest",
    "run",
    "util/contextReplay.report.vitest.ts",
    "--reporter=default",
  ],
  {
    cwd: coreDir,
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);
process.exit(run.status ?? 1);
