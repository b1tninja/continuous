import { McpHealthRecorder } from "core/context/mcp/mcpHealth.js";
import { MCP_RECONNECT_GRACE_MS } from "core/context/mcp/mcpReconnect.js";

/**
 * What a server offered when it was last connected, kept while it connects
 * again or after it went away, for MCP_RECONNECT_GRACE_MS: the same rule as
 * the editor's (core/context/mcp/MCPConnection.ts, `offeredView`). A server
 * that is restarted, reloaded with the config, or that drops and comes back
 * with the same tools changes nothing in the next request's tool list, so
 * the prompt cache is not broken by it. A server the person stops is not
 * held.
 */
export interface HeldLists {
  tools: any[];
  prompts: any[];
  pendingTools?: Map<string, any>;
  pinChanges?: Map<string, any>;
  /** The hold ends then */
  until: number;
}

/** What of a connection the hold reads and writes */
export interface HoldableConnection {
  status: string;
  tools: any[];
  prompts: any[];
  pendingTools?: Map<string, any>;
  pinChanges?: Map<string, any>;
  held?: HeldLists;
  recorder?: McpHealthRecorder;
}

/** Keep what a connected server offers, from now. */
export function holdLists(
  connection: HoldableConnection,
  now: number = Date.now(),
): HeldLists {
  return {
    tools: [...connection.tools],
    prompts: [...connection.prompts],
    pendingTools: connection.pendingTools && new Map(connection.pendingTools),
    pinChanges: connection.pinChanges && new Map(connection.pinChanges),
    until: now + MCP_RECONNECT_GRACE_MS,
  };
}

/** The hold of a connection, while it runs. */
export function activeHold(
  connection: HoldableConnection,
  now: number = Date.now(),
): HeldLists | undefined {
  return connection.held && connection.held.until > now
    ? connection.held
    : undefined;
}

/**
 * What a server offers to the next request: the held lists while a hold
 * runs (also for a server that just connected and whose lists are still
 * loading), its own lists when it is connected, nothing otherwise.
 */
export function offeredLists(
  connection: HoldableConnection,
  now: number = Date.now(),
):
  | Pick<HeldLists, "tools" | "prompts" | "pendingTools" | "pinChanges">
  | undefined {
  return (
    activeHold(connection, now) ??
    (connection.status === "connected" ? connection : undefined)
  );
}

/** The connection's counts, made on first use. */
export function recorderOf(connection: HoldableConnection): McpHealthRecorder {
  return (connection.recorder ??= new McpHealthRecorder());
}

/** Change a connection's state and count it. */
export function setConnectionStatus<S extends string>(
  connection: HoldableConnection & { status: S },
  next: S,
): void {
  const was = connection.status;
  connection.status = next;
  recorderOf(connection).state(was, next);
}
