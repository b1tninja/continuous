import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { elicitationPending } from "core/context/mcp/mcpElicitation.js";
import { enableElicitation } from "core/context/mcp/mcpElicitationClient.js";
import {
  SDK_NO_TIMEOUT,
  withPausableDeadline,
} from "core/context/mcp/mcpTimeouts.js";

import { logger } from "../util/logger.js";

import { toolCallOptions } from "./mcpDeadlines.js";

/** Call a tool. The limit does not run while a form of this server waits for the person. */
export function callToolPausingForForms(
  client: Client,
  server: string,
  name: string,
  args: Record<string, unknown>,
  config: Parameters<typeof toolCallOptions>[0],
) {
  return withPausableDeadline(
    toolCallOptions(config).timeout,
    () => elicitationPending(server) > 0,
    (signal) =>
      client.callTool({ name, arguments: args }, undefined, {
        timeout: SDK_NO_TIMEOUT,
        signal,
      }),
  );
}

/** Let the client answer `elicitation/create`, and say so in the log when it cannot. */
export function enableElicitationLogged(client: Client, server: string): void {
  const elicitation = enableElicitation(client, server, undefined, (line) =>
    logger.warn(line),
  );
  if (!elicitation.enabled) {
    logger.warn(
      `Questions from ${server} are not enabled: ${elicitation.reason}`,
    );
  }
}
