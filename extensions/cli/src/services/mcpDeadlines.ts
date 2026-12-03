import { mcpToolCallTimeout } from "core/context/mcp/mcpTimeouts.js";

/**
 * How long `cn` waits for an MCP server, by the same rules as the editor
 * (core/context/mcp/MCPConnection.ts): a server's `connectionTimeout` is how
 * long it may take to connect, 20 seconds when not set; `toolTimeout` is how
 * long one tool call may take, `connectionTimeout` when only that is set, and
 * the MCP library's own 60 seconds when neither is.
 */

/** The wait for a connection when the entry has no `connectionTimeout`. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 20_000;

/** The timing settings of a server entry (a local copy: core's types do not resolve here). */
export interface McpDeadlineSettings {
  connectionTimeout?: number;
  toolTimeout?: number;
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Milliseconds a server may take to connect. */
export function connectTimeoutMs(settings: McpDeadlineSettings): number {
  return positive(settings.connectionTimeout)
    ? settings.connectionTimeout
    : DEFAULT_CONNECT_TIMEOUT_MS;
}

/** The options for one `callTool`: the third argument of the SDK's method. */
export function toolCallOptions(settings: McpDeadlineSettings): {
  timeout: number;
} {
  return {
    timeout: mcpToolCallTimeout({
      timeout: positive(settings.connectionTimeout)
        ? settings.connectionTimeout
        : undefined,
      toolTimeout: positive(settings.toolTimeout)
        ? settings.toolTimeout
        : undefined,
    }),
  };
}

export class McpConnectTimeoutError extends Error {
  constructor(
    readonly serverName: string,
    readonly ms: number,
  ) {
    super(
      `MCP server ${serverName} did not connect within ${ms / 1000} seconds (set connectionTimeout on the server to wait longer)`,
    );
    this.name = "McpConnectTimeoutError";
  }
}

/**
 * Settles with `work`, or rejects with `timedOut()` after `ms`. The timer is
 * cleared as soon as `work` settles, so a finished call keeps nothing alive.
 * A result that arrives after the timeout is handed to `onLate` (to close a
 * client nobody will use) and a late failure is dropped.
 */
export function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  timedOut: () => Error,
  onLate?: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(timedOut());
    }, ms);
    work.then(
      (value) => {
        if (settled) {
          onLate?.(value);
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
