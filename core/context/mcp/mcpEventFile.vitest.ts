import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { McpEventKind, type McpLifecycleEvent } from "./lifecycleEvents";
import {
  createMcpEventFile,
  getMcpEventSink,
  MCP_EVENT_FILE,
  readMcpEventFile,
  setMcpEventSink,
} from "./mcpEventFile";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-events-"));
});
afterEach(() => {
  setMcpEventSink(undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

const event = (
  n: number,
  extra: Partial<McpLifecycleEvent> = {},
): McpLifecycleEvent => ({
  at: 1_000 + n,
  lastAt: 1_000 + n,
  kind: McpEventKind.Connected,
  count: 1,
  ...extra,
});
const server = { id: "datadog", name: "Datadog" };

describe("the MCP event file", () => {
  it("appends one line per event, and reads them back in order", () => {
    const sink = createMcpEventFile(dir);
    sink.write(server, event(1, { detail: "first", durationMs: 2_000 }));
    sink.write(server, event(2, { kind: McpEventKind.Stopped }));
    const records = readMcpEventFile(path.join(dir, MCP_EVENT_FILE));
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      server: "Datadog",
      id: "datadog",
      at: 1_001,
      kind: "connected",
      detail: "first",
      durationMs: 2_000,
      count: 1,
    });
    expect(records[1].kind).toBe("stopped");
  });

  it("creates the folder when it is not there", () => {
    const nested = path.join(dir, "a", "b");
    createMcpEventFile(nested).write(server, event(1));
    expect(readMcpEventFile(path.join(nested, MCP_EVENT_FILE))).toHaveLength(1);
  });

  it("moves a full file aside, replacing the earlier one, and starts a new one", () => {
    const sink = createMcpEventFile(dir, 200);
    for (let n = 0; n < 12; n++)
      sink.write(server, event(n, { detail: "x".repeat(40) }));
    const main = readMcpEventFile(path.join(dir, MCP_EVENT_FILE));
    const old = readMcpEventFile(path.join(dir, "mcp-events.1.jsonl"));
    expect(old.length).toBeGreaterThan(0);
    expect(main.length).toBeGreaterThan(0);
    // two files hold the newest events, in order, with no file past about twice the cap
    const all = [...old, ...main].map((r) => r.at);
    expect([...all].sort((a, b) => a - b)).toEqual(all);
    expect(all[all.length - 1]).toBe(1_011);
    for (const f of [MCP_EVENT_FILE, "mcp-events.1.jsonl"]) {
      expect(fs.statSync(path.join(dir, f)).size).toBeLessThan(200 * 2);
    }
  });

  it("skips a torn last line and unreadable text", () => {
    const file = path.join(dir, MCP_EVENT_FILE);
    fs.writeFileSync(
      file,
      JSON.stringify({ kind: "connected", at: 1, count: 1 }) +
        '\nnot json\n{"no":"kind"}\n{"kind":"stopped","at":',
    );
    expect(readMcpEventFile(file).map((r) => r.kind)).toEqual(["connected"]);
  });

  it("reads nothing from a file that is not there", () => {
    expect(readMcpEventFile(path.join(dir, "missing.jsonl"))).toEqual([]);
  });

  it("never throws, even when the folder cannot be made", () => {
    const blocker = path.join(dir, "file");
    fs.writeFileSync(blocker, "x");
    // a folder under a regular file cannot be created
    const sink = createMcpEventFile(path.join(blocker, "under"));
    expect(() => sink.write(server, event(1))).not.toThrow();
  });

  it("writes nowhere until a sink is set, and again nowhere when it is cleared", () => {
    expect(getMcpEventSink()).toBeUndefined();
    const sink = createMcpEventFile(dir);
    setMcpEventSink(sink);
    expect(getMcpEventSink()).toBe(sink);
    setMcpEventSink(undefined);
    expect(getMcpEventSink()).toBeUndefined();
  });
});
