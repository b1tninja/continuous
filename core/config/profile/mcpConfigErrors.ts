import type { ConfigValidationError } from "@continuedev/config-yaml";

/**
 * What an MCP server's own problems look like as config load errors. They are
 * not fatal (the rest of the config works without that server), and they say
 * which server they are about, so the alert that shows them leads to the MCP
 * servers page and not to the config file.
 */
export function mcpServerConfigErrors(server: {
  name: string;
  errors: readonly string[];
}): ConfigValidationError[] {
  return server.errors.map((message) => ({
    fatal: false,
    message,
    action: { kind: "openMcpServers" as const, server: server.name },
  }));
}

/** A server whose tool definitions were cut or cleaned: a notice, about that server. */
export function mcpServerNoticeError(
  serverName: string,
  notices: readonly string[],
): ConfigValidationError {
  return {
    fatal: false,
    message: `MCP server ${serverName}: ${notices.join("; ")}`,
    action: { kind: "openMcpServers" as const, server: serverName },
  };
}
