import type { Command } from "commander";

import { HOOK_SHELL_HELP } from "../hooks/hookShell.js";
import { gracefulExit } from "../util/exit.js";

import { hooksCommand } from "./hooks.js";

/** `hooks`: show, trust or revoke hooks, or try them on a sample event. Kept out of index.ts to hold its line limit. */
export function registerHooksCommand(program: Command): void {
  program
    .command("hooks [action] [event]")
    .description(
      "Show, trust or revoke hooks (list, trust, revoke), or try the hooks for a sample event without running a tool (test <event>)",
    )
    .addHelpText("after", `\n${HOOK_SHELL_HELP}`)
    .option("-y, --yes", "Trust without asking, for scripts")
    .option(
      "--tool <name>",
      "test: the tool name for a tool event (default Bash)",
    )
    .option("--server <name>", "test: the MCP server, for a tool event")
    .option(
      "--input <json>",
      "test: a JSON object merged over the sample hook input",
    )
    .action(
      async (
        action: string | undefined,
        event: string | undefined,
        options,
      ) => {
        const code = await hooksCommand(action, {
          yes: options.yes,
          event,
          tool: options.tool,
          server: options.server,
          input: options.input,
        });
        await gracefulExit(code);
      },
    );
}
