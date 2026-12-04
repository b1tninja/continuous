import type { Command } from "commander";

import { AGENTS_FLAG_HELP } from "../review.js";

/** The options of `cn review`, kept out of index.ts so that file stays short. */
export function addReviewOptions(command: Command): Command {
  return command
    .option(
      "--base <ref>",
      "Base git ref to diff against (default: auto-detect)",
    )
    .option("--format <format>", "Output format")
    .option("--fix", "Automatically apply suggested fixes")
    .option("--patch", "Show patches")
    .option("--fail-fast", "Stop on first failure")
    .option("--review-agents <agents...>", "Specific review agents to run")
    .option("--agents-from-working-tree", AGENTS_FLAG_HELP)
    .option(
      "--min-severity <level>",
      'Ask the reviewer to report and fix only findings at this severity ("high")',
    )
    .option("--verbose", "Enable verbose logging");
}
