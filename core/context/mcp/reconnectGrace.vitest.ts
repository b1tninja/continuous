import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalMcpOptions } from "../..";
import MCPConnection, {
  MCP_CALL_RECONNECT_WAIT_MS,
  MCP_RECONNECT_GRACE_MS,
} from "./MCPConnection";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import { mcpCallReady } from "./mcpCallReady";

const TOOLS = [
  {
    name: "load_tool_group",
    description: "Load a group",
    inputSchema: { type: "object", properties: { group: { type: "string" } } },
  },
  { name: "list", inputSchema: { type: "object" } },
];

function server(manager: MCPManagerSingleton, name: string) {
  const c = manager.createConnection(name, {
    id: name,
    name,
    type: "stdio",
    command: `${name}-mcp`,
  } as InternalMcpOptions);
  c.tools = structuredClone(TOOLS) as never;
  c.status = "connected";
  return c;
}

/** What connectClient does when a reconnect starts */
function startReconnect(c: MCPConnection) {
  c.status = "connecting";
  c.tools = [];
  c.prompts = [];
  c.errors = [];
  c.infos = [];
  c.changedTools = new Map();
  c.pendingTools = new Map();
}

/** What the config builds the tool list and server list from */
function offered(manager: MCPManagerSingleton) {
  return JSON.stringify(
    manager.getStatuses().map(({ client, held, ...rest }) => rest),
  );
}

let manager: MCPManagerSingleton;
let reloads: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  vi.useFakeTimers();
  manager = MCPManagerSingleton.getInstance();
  manager.connections.clear();
  // The singleton remembers what it last told the config
  (manager as unknown as { lastNotified?: string }).lastNotified = undefined;
  reloads = vi.fn<() => void>();
  manager.onConnectionsRefreshed = reloads;
});
afterEach(() => {
  manager.connections.clear();
  manager.onConnectionsRefreshed = undefined;
  vi.useRealTimers();
});

describe("a server that drops and reconnects inside the grace", () => {
  it("offers the same tools before, during and after, and reloads nothing", async () => {
    const b = server(manager, "ghidra");
    manager.notifyIfChanged();
    expect(reloads).toHaveBeenCalledTimes(1);
    const before = offered(manager);

    startReconnect(b);
    manager.notifyIfChanged();
    const during = offered(manager);

    await vi.advanceTimersByTimeAsync(MCP_RECONNECT_GRACE_MS / 2);
    b.tools = structuredClone(TOOLS) as never;
    b.status = "connected";
    manager.notifyIfChanged();
    const after = offered(manager);

    expect(during).toBe(before);
    expect(after).toBe(before);
    // The reload that sends a new tool list to the webview never ran
    await vi.advanceTimersByTimeAsync(MCP_RECONNECT_GRACE_MS * 2);
    expect(reloads).toHaveBeenCalledTimes(1);
  });

  it("an identical tools/list_changed (a tool group loaded and unloaded) reloads nothing", () => {
    const b = server(manager, "ghidra");
    manager.notifyIfChanged();
    b.tools = structuredClone(TOOLS) as never;
    b.onToolsChanged?.();
    expect(reloads).toHaveBeenCalledTimes(1);
    b.tools = [...structuredClone(TOOLS), { name: "decompile" }] as never;
    b.onToolsChanged?.();
    expect(reloads).toHaveBeenCalledTimes(2);
  });

  it("a server still down past the grace leaves the list once, the others untouched", async () => {
    const a = server(manager, "docs");
    const b = server(manager, "ghidra");
    manager.notifyIfChanged();
    startReconnect(b);
    manager.notifyIfChanged();
    expect(reloads).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(MCP_RECONNECT_GRACE_MS + 100);
    expect(reloads).toHaveBeenCalledTimes(2);
    const statuses = manager.getStatuses();
    expect(statuses.find((s) => s.name === "ghidra")?.status).toBe(
      "connecting",
    );
    expect(statuses.find((s) => s.name === "ghidra")?.tools).toEqual([]);
    expect(statuses.find((s) => s.name === "docs")?.tools).toEqual(TOOLS);
    expect(a.status).toBe("connected");
  });

  it("keeps a held tool's approval mark, so a tool waiting for approval is not offered", () => {
    const b = server(manager, "ghidra");
    b.pendingTools.set("list", { reason: "new" } as never);
    startReconnect(b);
    expect(manager.offeredMarks("ghidra")?.pendingTools.has("list")).toBe(true);
  });

  it("a server the person turns off is not held", () => {
    const b = server(manager, "ghidra");
    b.status = "disabled";
    expect(b.offeredView()).toBeUndefined();
  });
});

describe("a call depends only on its own server", () => {
  it("a call to server A's tool runs at once while server B stays connecting", async () => {
    const a = server(manager, "docs");
    const b = server(manager, "ghidra");
    startReconnect(b);
    let ready = false;
    void mcpCallReady(a, "list").then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
  });

  it("a call to server B's tool waits for the reconnect, and runs when it lands", async () => {
    const b = server(manager, "ghidra");
    startReconnect(b);
    let ready = false;
    void mcpCallReady(b, "list").then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ready).toBe(false);
    b.status = "connected";
    await vi.advanceTimersByTimeAsync(500);
    expect(ready).toBe(true);
  });

  it("a call to server B's tool is answered at the bound with the server's name and state", async () => {
    const b = server(manager, "ghidra");
    startReconnect(b);
    b.errors.push("spawn ghidra-mcp ETIMEDOUT\nmore detail");
    let error: Error | undefined;
    void mcpCallReady(b, "list").catch((e) => (error = e));
    await vi.advanceTimersByTimeAsync(MCP_CALL_RECONNECT_WAIT_MS - 500);
    expect(error).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(error?.message).toContain(
      'the MCP server "ghidra" is still connecting after 15 s',
    );
    expect(error?.message).toContain(
      "Its last error: spawn ghidra-mcp ETIMEDOUT",
    );
    expect(error?.message).not.toContain("more detail");
    expect(error?.message).toMatch(/Use another tool/);
    expect(error?.message).not.toMatch(/try again|same call/i);
  });

  it("a stopped server answers at once: nobody restarts it but the person", async () => {
    const b = server(manager, "ghidra");
    b.status = "error";
    await expect(mcpCallReady(b, "list")).rejects.toThrow(
      /stopped with an error/,
    );
  });
});
