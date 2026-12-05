import { DEFAULT_REQUEST_TIMEOUT_MSEC } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

/*
  How long one MCP tool call may take, in milliseconds.

  `toolTimeout` is the server's own setting. Before it existed the call used
  `connectionTimeout`, so a config that raised that one to let slow tools
  finish relied on it; that still holds while `toolTimeout` is not set, so no
  existing config gets a shorter limit. With neither set, the MCP library's
  own limit applies.
*/

/** The limit when neither setting is there: the MCP library's own. */
export const DEFAULT_MCP_TOOL_TIMEOUT = DEFAULT_REQUEST_TIMEOUT_MSEC;

export interface McpToolTimeout {
  ms: number;
  /** Which setting gave the number. */
  from: "toolTimeout" | "connectionTimeout" | "built-in";
}

export function resolveMcpToolTimeout(options: {
  /** `connectionTimeout` */
  timeout?: number;
  toolTimeout?: number;
}): McpToolTimeout {
  if (typeof options.toolTimeout === "number" && options.toolTimeout > 0) {
    return { ms: options.toolTimeout, from: "toolTimeout" };
  }
  if (typeof options.timeout === "number" && options.timeout > 0) {
    return { ms: options.timeout, from: "connectionTimeout" };
  }
  return { ms: DEFAULT_MCP_TOOL_TIMEOUT, from: "built-in" };
}

/** The number handed to the MCP client for one `tools/call`. */
export function mcpToolCallTimeout(options: {
  timeout?: number;
  toolTimeout?: number;
}): number {
  return resolveMcpToolTimeout(options).ms;
}

/**
 * The largest timer the SDK (and `setTimeout`) accept. Handed to the SDK as
 * its own per-request limit, so the one that counts is `withPausableDeadline`.
 */
export const SDK_NO_TIMEOUT = 2_147_483_647;

/**
 * Run one request with a deadline that stands still while `paused()` is true.
 * The SDK's own timer cannot do that, and a person who reads a server's form
 * for longer than the tool limit must not lose the form: the call is cancelled
 * when `ms` of waiting on the server have passed, not `ms` of waiting on a
 * person. `outer` (the chat's stop button) cancels it too. An expiry rejects
 * with the SDK's own "Request timed out" error.
 */
export async function withPausableDeadline<T>(
  ms: number,
  paused: () => boolean,
  run: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
  tickMs = 250,
): Promise<T> {
  const controller = new AbortController();
  const onOuter = () => controller.abort(outer?.reason);
  if (outer?.aborted) onOuter();
  else outer?.addEventListener("abort", onOuter, { once: true });
  let waited = 0;
  const timer = setInterval(() => {
    if (paused()) return;
    waited += tickMs;
    if (waited >= ms) {
      controller.abort(
        new McpError(ErrorCode.RequestTimeout, "Request timed out", {
          timeout: ms,
        }),
      );
    }
  }, tickMs);
  try {
    return await run(controller.signal);
  } finally {
    clearInterval(timer);
    outer?.removeEventListener("abort", onOuter);
  }
}
