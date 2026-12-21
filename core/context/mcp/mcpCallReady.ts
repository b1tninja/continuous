import type { McpHealthRecorder } from "./mcpHealth";
import { MCP_CALL_RECONNECT_WAIT_MS } from "./mcpReconnect";

/** What mcpCallReady reads of a connection */
export interface ReadyConnection {
  status: string;
  options: { name: string };
  errors: string[];
  waitUntilConnected(ms: number): Promise<boolean>;
  /** Counts the calls that waited and the calls that were not sent */
  health?: Pick<McpHealthRecorder, "callWaited" | "callNotSent">;
}

/**
 * Before a call to an MCP server's tool: a server that is connecting (a
 * reconnect) is waited for, up to `waitMs`. A server that is not connected
 * then answers the call with its name, its state and its last error, and
 * what the model can do instead. Only a call to this server's own tools
 * waits here; no other call depends on it.
 */
export async function mcpCallReady(
  connection: ReadyConnection,
  toolName: string,
  waitMs: number = MCP_CALL_RECONNECT_WAIT_MS,
): Promise<void> {
  if (connection.status === "connected") return;
  const waited =
    connection.status === "connecting" || connection.status === "reconnecting";
  const started = Date.now();
  const ready = await connection.waitUntilConnected(waitMs);
  if (waited) connection.health?.callWaited(Date.now() - started);
  if (ready) return;
  connection.health?.callNotSent();
  throw new Error(mcpUnavailableText(connection, toolName, waited, waitMs));
}

export function mcpUnavailableText(
  connection: Pick<ReadyConnection, "status" | "options" | "errors">,
  toolName: string,
  waited: boolean,
  waitMs: number,
): string {
  const name = connection.options.name;
  const state =
    connection.status === "connecting"
      ? `is still connecting after ${Math.round(waitMs / 1000)} s`
      : connection.status === "reconnecting"
        ? `is still reconnecting after ${Math.round(waitMs / 1000)} s`
        : connection.status === "disabled"
          ? "is turned off"
          : connection.status === "error"
            ? "stopped with an error"
            : waited
              ? "did not finish connecting"
              : "is not connected";
  const lastError = connection.errors.at(-1)?.split("\n", 1)[0];
  return [
    `${toolName} did not run: the MCP server "${name}" ${state}.${lastError ? ` Its last error: ${lastError}` : ""}`,
    `Nothing was sent to the server. Use another tool for this, or tell the person that "${name}" needs to be started again from the MCP servers list; calls to its tools fail the same way until it is connected.`,
  ].join("\n");
}
