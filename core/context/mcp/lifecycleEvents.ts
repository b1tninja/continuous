import { scrubForDisk } from "../../util/secretScan";

/**
 * What happened to an MCP server over time: connecting, connected, failed,
 * stopped, started again, its tools leaving the model's list. A connection's
 * own errors and log say what is wrong now and are cleared by the next
 * attempt; this is what is kept across attempts, so "it was fine at 16:44,
 * stopped at 18:02 and has not come back" can be read afterwards.
 *
 * Kept in memory per server, bounded, and (see mcpEventFile.ts) in a capped
 * file that survives a reload. Nothing leaves the machine. Detail text is one
 * line, scrubbed of recognised secrets and capped; arguments, environment and
 * headers are never recorded.
 */

export enum McpEventKind {
  Connected = "connected",
  Failed = "failed",
  Stopped = "stopped",
  ReconnectScheduled = "reconnect-scheduled",
  GaveUp = "gave-up",
  ToolsLeft = "tools-left",
  Disabled = "disabled",
  Disconnected = "disconnected",
}

export interface McpLifecycleEvent {
  /** When it first happened (ms since the epoch) */
  at: number;
  /** When it last happened, for an event repeated in a row */
  lastAt: number;
  kind: McpEventKind;
  /** One line: why, or what, scrubbed and capped */
  detail?: string;
  /** How long the attempt took, or how long the server had been up */
  durationMs?: number;
  /** How many times in a row (1 for a single event) */
  count: number;
}

export const MCP_EVENT_DETAIL_MAX = 300;
export const MCP_EVENT_HISTORY_MAX = 200;
/** The same event again within this long is the same run of events */
export const MCP_EVENT_REPEAT_WINDOW_MS = 60_000;

/** One line, secrets scrubbed, capped. Empty text gives undefined. */
export function eventDetail(
  text: string | undefined,
  max: number = MCP_EVENT_DETAIL_MAX,
): string | undefined {
  if (!text) return undefined;
  const one = scrubForDisk(text.replace(/\s+/g, " ").trim(), "at-rest");
  if (!one) return undefined;
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** "850 ms", "2.1 s", "3 min 5 s", "2 h 4 min" */
export function eventDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1_000).toFixed(1)} s`;
  const s = Math.round(ms / 1_000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

const two = (n: number) => String(n).padStart(2, "0");

/** "12-21 16:44:50", in local time, or UTC when asked (for tests and files) */
export function eventStamp(at: number, utc = false): string {
  const d = new Date(at);
  return utc
    ? `${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
    : `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

const KIND_WORD: Record<McpEventKind, string> = {
  [McpEventKind.Connected]: "connected",
  [McpEventKind.Failed]: "did not start",
  [McpEventKind.Stopped]: "stopped",
  [McpEventKind.ReconnectScheduled]: "will start again",
  [McpEventKind.GaveUp]: "gave up starting it again",
  [McpEventKind.ToolsLeft]: "tools left the model's list",
  [McpEventKind.Disabled]: "turned off",
  [McpEventKind.Disconnected]: "disconnected",
};

/** One line of the history: "12-21 16:44:50  connected (2.1 s)  detail  (x3, last 16:50:01)" */
export function formatMcpEvent(e: McpLifecycleEvent, utc = false): string {
  const how =
    e.durationMs !== undefined
      ? e.kind === McpEventKind.Stopped
        ? ` after ${eventDuration(e.durationMs)} up`
        : ` (${eventDuration(e.durationMs)})`
      : "";
  const detail = e.detail ? `: ${e.detail}` : "";
  const repeat =
    e.count > 1
      ? `  (x${e.count}, last ${eventStamp(e.lastAt, utc).slice(6)})`
      : "";
  return `${eventStamp(e.at, utc)}  ${KIND_WORD[e.kind]}${how}${detail}${repeat}`;
}

export interface McpEventView {
  text: string;
  lines: number;
  /** Older events were dropped to stay within the cap */
  truncated: boolean;
}

/** A bounded, ordered list of one server's events. */
export class McpEventHistory {
  private events: McpLifecycleEvent[] = [];
  private dropped = false;

  constructor(private readonly max: number = MCP_EVENT_HISTORY_MAX) {}

  /**
   * Record an event. The same kind and detail again within the repeat window
   * counts on the last one, so a server that fails every few seconds is one
   * line with a count, not a page.
   */
  add(
    kind: McpEventKind,
    extra: { detail?: string; durationMs?: number } = {},
    at: number = Date.now(),
  ): McpLifecycleEvent {
    const detail = eventDetail(extra.detail);
    const last = this.events[this.events.length - 1];
    if (
      last &&
      last.kind === kind &&
      last.detail === detail &&
      at - last.lastAt <= MCP_EVENT_REPEAT_WINDOW_MS
    ) {
      last.count++;
      last.lastAt = at;
      if (extra.durationMs !== undefined) last.durationMs = extra.durationMs;
      return last;
    }
    const event: McpLifecycleEvent = {
      at,
      lastAt: at,
      kind,
      detail,
      durationMs: extra.durationMs,
      count: 1,
    };
    this.events.push(event);
    while (this.events.length > this.max) {
      this.events.shift();
      this.dropped = true;
    }
    return event;
  }

  list(): readonly McpLifecycleEvent[] {
    return this.events;
  }

  /** The newest event, if any */
  last(): McpLifecycleEvent | undefined {
    return this.events[this.events.length - 1];
  }

  view(utc = false): McpEventView {
    return {
      text: this.events.map((e) => formatMcpEvent(e, utc)).join("\n"),
      lines: this.events.length,
      truncated: this.dropped,
    };
  }
}
