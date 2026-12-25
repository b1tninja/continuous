import type { ConfigValidationError } from "@continuedev/config-yaml";

import { CONFIG_ROUTES } from "./navigation";

/** The most server names the tooltip lists before "and N more". */
export const MCP_ERROR_NAMES_SHOWN = 3;

export interface ConfigErrorDestination {
  /** The settings page the alert opens */
  route: string;
  /** What the alert says, on hover */
  tooltip: string;
}

/**
 * Where the toolbar's warning triangle leads, and what it says, for the
 * errors that are not a missing key (those have their own panel).
 *
 * An error about an MCP server is not about the config file: the servers page
 * is where it is read, retried and fixed, so that is where it goes when every
 * such error is about a server. Anything else, or a mix, goes to the Configs
 * page as before.
 */
export function configErrorDestination(
  errors: readonly ConfigValidationError[] | undefined,
  missingSecretSummary?: string,
): ConfigErrorDestination {
  const list = errors ?? [];
  const servers: string[] = [];
  for (const error of list) {
    if (error.action?.kind === "openMcpServers") {
      if (!servers.includes(error.action.server)) {
        servers.push(error.action.server);
      }
    }
  }
  const onlyMcp =
    list.length > 0 &&
    servers.length > 0 &&
    list.every((error) => error.action?.kind === "openMcpServers");

  if (onlyMcp && !missingSecretSummary) {
    const shown = servers.slice(0, MCP_ERROR_NAMES_SHOWN).join(", ");
    const more = servers.length - MCP_ERROR_NAMES_SHOWN;
    return {
      route: CONFIG_ROUTES.MCP,
      tooltip: `A problem with MCP ${servers.length === 1 ? "server" : "servers"} ${shown}${more > 0 ? ` and ${more} more` : ""}. View MCP servers`,
    };
  }
  return {
    route: CONFIG_ROUTES.CONFIGS,
    tooltip: missingSecretSummary
      ? `${missingSecretSummary}. View configuration errors`
      : "View configuration errors",
  };
}
