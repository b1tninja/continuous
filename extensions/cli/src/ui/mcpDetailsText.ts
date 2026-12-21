import {
  mcpDuration,
  mcpElapsed,
  mcpStateSentence,
} from "core/context/mcp/mcpStateWords.js";

import type { MCPConnectionInfo } from "../services/types.js";

/*
  An MCP server's state and counts as plain text, for `/mcp status` and the
  server's page in `/mcp`: the same sentence and the same rows as the
  editor's server card (gui McpServerDetails). A count is a number, zero
  included; a time or a length that does not exist yet says "none yet".
*/

const NONE_YET = "none yet";
/** What `/mcp` calls the action that starts a server again */
const RESTART = "Restart server";

const STATE: Record<string, string> = {
  idle: "stopped",
  connecting: "connecting",
  reconnecting: "reconnecting",
  connected: "connected",
  error: "error",
};

/** The one sentence of a state that needs one (core mcpStateWords.ts). */
export function mcpStateLine(
  conn: Pick<MCPConnectionInfo, "status" | "health">,
  now: number = Date.now(),
): string | undefined {
  return mcpStateSentence(conn.status, conn.health, now, RESTART);
}

export function mcpDetailLines(
  conn: Pick<MCPConnectionInfo, "status" | "health">,
  now: number = Date.now(),
): string[] {
  const h = conn.health;
  if (!h) return [`State: ${STATE[conn.status] ?? conn.status}`];
  const ago = (at: number) => `${mcpDuration(now - at)} ago`;
  const state = STATE[conn.status] ?? conn.status;
  return [
    h.since !== undefined
      ? `State: ${state} for ${mcpDuration(now - h.since)}`
      : `State: ${state}`,
    `Connects: ${h.connects}, disconnects: ${h.disconnects}${h.drops > 0 ? ` (${h.drops} by itself)` : ""}${h.lastDisconnectedAt !== undefined ? `, last ${ago(h.lastDisconnectedAt)}` : ""}`,
    `Time to connect: ${h.lastConnectMs !== undefined ? mcpElapsed(h.lastConnectMs) : NONE_YET}`,
    `Last error: ${h.lastError !== undefined ? `${h.lastError.split("\n", 1)[0]}${h.lastErrorAt !== undefined ? ` (${ago(h.lastErrorAt)})` : ""}` : NONE_YET}`,
    `Tool-list changes: ${h.toolListChanges} received, ${h.toolListReloads} changed the list`,
    `Calls: ${h.calls}, failed: ${h.callsFailed}, timed out: ${h.callsTimedOut}, waited for the server: ${h.callsWaited}, not sent: ${h.callsNotSent}`,
    `Call time: ${h.calls > 0 ? `total ${mcpElapsed(h.totalCallMs)}` : NONE_YET}${h.lastCallMs !== undefined ? `, last ${mcpElapsed(h.lastCallMs)}` : ""}`,
  ];
}

/** Every server, for `/mcp status`. */
export function mcpStatusText(
  connections: MCPConnectionInfo[],
  now: number = Date.now(),
): string {
  if (!connections.length) return "No MCP servers configured.";
  return connections
    .flatMap((conn) => {
      const sentence = mcpStateLine(conn, now);
      return [
        `${conn.config.name}`,
        ...(sentence ? [`  ${sentence}`] : []),
        ...mcpDetailLines(conn, now).map((line) => `  ${line}`),
      ];
    })
    .join("\n");
}
