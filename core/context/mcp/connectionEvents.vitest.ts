import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalMcpOptions } from "../..";
import MCPConnection, {
  MCP_AUTO_RECONNECT_DELAYS_MS,
  MCP_RECONNECT_GRACE_MS,
} from "./MCPConnection";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import { McpEventKind } from "./lifecycleEvents";
import {
  createMcpEventFile,
  MCP_EVENT_FILE,
  readMcpEventFile,
  setMcpEventSink,
} from "./mcpEventFile";

const options = {
  id: "datadog",
  name: "Datadog",
  type: "stdio",
  command: "datadog-mcp",
} as InternalMcpOptions;

const kinds = (c: MCPConnection) => c.events.list().map((e) => e.kind);
/** The reason the next status change will carry (set by the code that knows it) */
const withReason = (c: MCPConnection, reason: string) => {
  (c as any).pendingEventDetail = reason;
};

beforeEach(() => {
  vi.useFakeTimers();
  (MCPManagerSingleton as any).instance = undefined;
});
afterEach(() => {
  setMcpEventSink(undefined);
  vi.useRealTimers();
});

describe("a connection records what happens to it", () => {
  it("connecting is not an event; connected says how long the attempt took", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    vi.advanceTimersByTime(2_100);
    c.status = "connected";
    expect(kinds(c)).toEqual([McpEventKind.Connected]);
    expect(c.events.list()[0].durationMs).toBe(2_100);
  });

  it("records a change of status once, not a status set to what it already is", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    c.status = "connecting";
    c.status = "error";
    c.status = "error";
    expect(kinds(c)).toEqual([McpEventKind.Failed]);
  });

  it("a server retried over and over is one counted line, not a page", () => {
    const c = new MCPConnection(options);
    for (let n = 0; n < 6; n++) {
      c.status = "connecting";
      vi.advanceTimersByTime(20_000);
      withReason(c, "timed out");
      c.status = "error";
    }
    expect(c.events.list()).toHaveLength(1);
    expect(c.events.list()[0]).toMatchObject({
      kind: McpEventKind.Failed,
      count: 6,
      detail: "timed out",
    });
  });

  it("a failed attempt says why, and how long it took", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    vi.advanceTimersByTime(20_000);
    withReason(
      c,
      "Error: Connection timed out while waiting for the editor to answer getIdeInfo",
    );
    c.status = "error";
    const failed = c.events.last()!;
    expect(failed.kind).toBe(McpEventKind.Failed);
    expect(failed.durationMs).toBe(20_000);
    expect(failed.detail).toBe(
      "Error: Connection timed out while waiting for the editor to answer getIdeInfo",
    );
  });

  it("a connected server that stops is Stopped, with how long it had been up", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    c.status = "connected";
    vi.advanceTimersByTime(3_600_000);
    (c as any).reportServerStopped();
    const stopped = c.events.last()!;
    expect(stopped.kind).toBe(McpEventKind.Stopped);
    expect(stopped.durationMs).toBe(3_600_000);
    expect(stopped.detail).toContain("The server stopped.");
  });

  it("an automatic reconnect is scheduled with its try number, and given up at the end", () => {
    const c = new MCPConnection(options);
    vi.spyOn(c, "connectClient").mockImplementation(async () => {
      c.status = "error";
    });
    c.status = "connected";
    (c as any).reportServerStopped();
    (c as any).scheduleReconnect(false);
    const scheduled = c.events
      .list()
      .filter((e) => e.kind === McpEventKind.ReconnectScheduled);
    expect(scheduled[0].detail).toBe(
      `try 1 of ${MCP_AUTO_RECONNECT_DELAYS_MS.length} in 1.0 s`,
    );
    for (let n = 0; n < MCP_AUTO_RECONNECT_DELAYS_MS.length; n++) {
      vi.advanceTimersByTime(60_000);
      (c as any).scheduleReconnect(false);
    }
    expect(kinds(c)).toContain(McpEventKind.GaveUp);
    expect(c.events.last()!.detail).toContain("Refresh starts it");
  });

  it("turning it off and disconnecting are recorded", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    c.status = "disabled";
    expect(c.events.last()!.kind).toBe(McpEventKind.Disabled);
    const d = new MCPConnection(options);
    d.status = "connected";
    d.status = "not-connected";
    expect(d.events.last()!.kind).toBe(McpEventKind.Disconnected);
  });

  it("a status that was never connecting or connected leaves no Disconnected", () => {
    const c = new MCPConnection(options);
    c.status = "disabled";
    c.status = "not-connected";
    expect(kinds(c)).toEqual([McpEventKind.Disabled]);
  });

  it("the view is the lines the card shows", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    c.status = "connected";
    c.status = "error";
    const v = c.getEventView();
    expect(v.lines).toBe(2);
    expect(v.text.split("\n")[0]).toContain("connected");
    expect(v.text.split("\n")[1]).toContain("stopped");
  });

  it("writes every occurrence to the file when a sink is set, nothing without one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-conn-events-"));
    try {
      const quiet = new MCPConnection(options);
      quiet.status = "connecting";
      quiet.status = "error";
      expect(fs.existsSync(path.join(dir, MCP_EVENT_FILE))).toBe(false);

      setMcpEventSink(createMcpEventFile(dir));
      const c = new MCPConnection(options);
      c.status = "connecting";
      c.status = "error";
      c.status = "connecting";
      c.status = "error";
      const records = readMcpEventFile(path.join(dir, MCP_EVENT_FILE));
      // repeats are one counted line in memory but every one in the file
      expect(records.map((r) => r.kind)).toEqual(["failed", "failed"]);
      expect(
        records.every((r) => r.server === "Datadog" && r.count === 1),
      ).toBe(true);
      expect(c.events.list()).toHaveLength(1);
      expect(c.events.list()[0].count).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the manager records when a server's tools leave the model's list", () => {
  it("when the hold ends and the server is still not back", () => {
    const manager = MCPManagerSingleton.getInstance();
    const c = manager.createConnection("datadog", options);
    c.status = "connected";
    c.status = "error";
    vi.advanceTimersByTime(MCP_RECONNECT_GRACE_MS + 100);
    expect(kinds(c)).toContain(McpEventKind.ToolsLeft);
  });

  it("not when it came back inside the hold", () => {
    const manager = MCPManagerSingleton.getInstance();
    const c = manager.createConnection("datadog", options);
    c.status = "connected";
    c.status = "connecting";
    vi.advanceTimersByTime(5_000);
    c.status = "connected";
    vi.advanceTimersByTime(MCP_RECONNECT_GRACE_MS + 100);
    expect(kinds(c)).not.toContain(McpEventKind.ToolsLeft);
  });

  it("not for a server that was turned off", () => {
    const manager = MCPManagerSingleton.getInstance();
    const c = manager.createConnection("datadog", options);
    c.status = "connected";
    c.status = "error";
    c.status = "disabled";
    vi.advanceTimersByTime(MCP_RECONNECT_GRACE_MS + 100);
    expect(kinds(c)).not.toContain(McpEventKind.ToolsLeft);
  });
});
