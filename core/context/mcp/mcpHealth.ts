import type { MCPConnectionStatus, MCPServerHealth } from "../..";

/** The most of an error's text that is kept */
export const MCP_HEALTH_ERROR_MAX = 600;

/** How a call to a server's tool ended */
export type McpCallOutcome = "ok" | "failed" | "timed-out";

/**
 * What one MCP server did since the editor (or `cn`) started: how often it
 * connected and went away, and how its calls went. Numbers, times and the
 * text of the last connection error, and nothing else: no method here takes
 * a tool's arguments or its result, so neither can be kept. Held in memory
 * only; nothing writes it to disk, and it starts again with the process.
 *
 * The editor's connection (MCPConnection) and the CLI's MCP service both
 * count with this class, so the two report the same things.
 */
export class McpHealthRecorder {
  private status: MCPConnectionStatus | "idle" = "not-connected";
  private since: number | undefined;
  private attemptStartedAt: number | undefined;
  private lastError: string | undefined;
  private lastErrorAt: number | undefined;
  private lastConnectedAt: number | undefined;
  private lastDisconnectedAt: number | undefined;
  private lastConnectMs: number | undefined;
  private lastCallMs: number | undefined;
  private lastToolListChangeAt: number | undefined;
  private n = {
    connects: 0,
    disconnects: 0,
    drops: 0,
    calls: 0,
    callsFailed: 0,
    callsTimedOut: 0,
    callsWaited: 0,
    callsNotSent: 0,
    totalCallMs: 0,
    toolListChanges: 0,
    toolListReloads: 0,
  };

  /** The connection's state changed from `was` to `next`. */
  state(was: string, next: string, now: number = Date.now()): void {
    if (was === next) return;
    this.status = next as MCPConnectionStatus;
    this.since = now;
    if (next === "connecting" || next === "reconnecting") {
      this.attemptStartedAt = now;
    }
    if (next === "connected") {
      this.n.connects++;
      this.lastConnectedAt = now;
      if (this.attemptStartedAt !== undefined) {
        this.lastConnectMs = Math.max(0, now - this.attemptStartedAt);
      }
      this.attemptStartedAt = undefined;
    }
    if (was === "connected") {
      this.n.disconnects++;
      this.lastDisconnectedAt = now;
    }
  }

  /** A connected server went away by itself (not a Refresh, not turned off). */
  dropped(): void {
    this.n.drops++;
  }

  /** A connection error: a failed connect, or a server that stopped. */
  error(text: string, now: number = Date.now()): void {
    this.lastError =
      text.length > MCP_HEALTH_ERROR_MAX
        ? `${text.slice(0, MCP_HEALTH_ERROR_MAX)}…`
        : text;
    this.lastErrorAt = now;
  }

  /** A call waited for the server to finish connecting. */
  callWaited(): void {
    this.n.callsWaited++;
  }

  /** A call was answered without reaching the server: it was not connected. */
  callNotSent(): void {
    this.n.callsNotSent++;
  }

  /** A call was sent to the server and ended after `ms`. */
  call(outcome: McpCallOutcome, ms: number): void {
    const took = Math.max(0, Math.round(ms));
    this.n.calls++;
    if (outcome !== "ok") this.n.callsFailed++;
    if (outcome === "timed-out") this.n.callsTimedOut++;
    this.n.totalCallMs += took;
    this.lastCallMs = took;
  }

  /** The server said its tool list changed; `reloaded`: the config was reloaded for it. */
  toolListChanged(reloaded: boolean, now: number = Date.now()): void {
    this.n.toolListChanges++;
    if (reloaded) this.n.toolListReloads++;
    this.lastToolListChangeAt = now;
  }

  /**
   * What is shown. A value that does not exist yet is left out, never zero:
   * a server that was never called has no `lastCallMs`.
   */
  snapshot(toolsHeldUntil?: number): MCPServerHealth {
    return {
      ...this.n,
      ...defined({
        since: this.since,
        toolsHeldUntil,
        lastError: this.lastError,
        lastErrorAt: this.lastErrorAt,
        lastConnectedAt: this.lastConnectedAt,
        lastDisconnectedAt: this.lastDisconnectedAt,
        lastConnectMs: this.lastConnectMs,
        lastCallMs: this.lastCallMs,
        lastToolListChangeAt: this.lastToolListChangeAt,
      }),
    };
  }
}

function defined<T extends Record<string, unknown>>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/** Whether a call's error is the limit passing (mcpTimeouts.ts, or the SDK's own) */
export function isMcpTimeout(error: unknown): boolean {
  // ErrorCode.RequestTimeout. By its code, not its text: a server's own
  // error can say "timed out" about something else
  return (error as { code?: unknown } | undefined)?.code === -32001;
}

/**
 * Run one call to a server's tool and count it: sent, how it ended and how
 * long it took. Only the outcome and the time are read; the arguments and the
 * result pass through untouched and unseen. `failed` says whether an answer
 * that arrived is the tool's own error (`isError`).
 */
export async function countMcpCall<T>(
  health: McpHealthRecorder,
  run: () => Promise<T>,
  failed: (result: T) => boolean = () => false,
  now: () => number = Date.now,
): Promise<T> {
  const started = now();
  try {
    const result = await run();
    health.call(failed(result) ? "failed" : "ok", now() - started);
    return result;
  } catch (e) {
    health.call(isMcpTimeout(e) ? "timed-out" : "failed", now() - started);
    throw e;
  }
}
