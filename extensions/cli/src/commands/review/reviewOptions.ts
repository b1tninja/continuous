import type { Command } from "commander";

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
    .option(
      "--min-severity <level>",
      'Report only findings at this severity ("high")',
    )
    .option(
      "--working-tree-instructions",
      "Read review instruction files from the working tree, not the base ref",
    )
    .option("--verbose", "Enable verbose logging");
}
