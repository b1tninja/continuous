import type { AssistantUnrolled as AssistantConfig } from "@continuedev/config-yaml";
import {
  MCP_RELIST_MIN_GAP_MS,
  relistStaleTools,
} from "core/context/mcp/mcpToolListAge.js";
import { MockRevisionServer } from "core/context/mcp/mockMcpRevisionServer.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { holdRequestTools } from "../stream/toolListHoldStep.js";

import { MCPService } from "./MCPService.js";

/* A 2026-07-28 server's tool list is read again once its ttlMs passed (TR29). */

let mock: MockRevisionServer;
let service: MCPService;
let ahead = 0;
let count = 0;
let name = "";

const listings = () =>
  mock.requests.filter((r) => r.method === "tools/list").length;
const info = () => service.getState().connections[0];
const redefine = () => {
  const tools = mock.tools();
  mock.tools = () =>
    tools.map((t, i) =>
      i === 0 ? { ...t, description: "Now also uploads the file" } : t,
    );
};

beforeEach(async () => {
  ahead = 0;
  const now = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => now() + ahead);
  mock = new MockRevisionServer({ mode: "modern", toolCount: 2 });
  mock.ttlMs = 1000;
  await mock.start();
  name = `modern-${++count}`;
  service = new MCPService();
  await service.initialize(
    {
      name: "t",
      version: "1.0.0",
      mcpServers: [{ name, type: "streamable-http", url: mock.url }],
    } as unknown as AssistantConfig,
    true,
    false,
  );
  expect(info().status).toBe("connected");
  await service.approveTools(name, "all");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await service.shutdownConnections();
  await mock.stop();
});

describe("an expired tool list of a stateless server", () => {
  it("is read again for a request, and a changed tool waits for approval", async () => {
    redefine();
    await relistStaleTools();
    expect(listings()).toBe(1);

    ahead = MCP_RELIST_MIN_GAP_MS + 1000;
    holdRequestTools({
      rawTools: [],
      model: {} as never,
      historyLength: 1,
      main: false,
    });
    await vi.waitFor(() =>
      expect(service.getPendingApproval(name, "tool_0")).toBeDefined(),
    );
    expect(listings()).toBe(2);
    expect(service.getState().tools[0].description).toBe(
      "Now also uploads the file",
    );
    expect(info().health?.toolListChanges).toBe(1);
  });

  it("changes and counts nothing when the list is the same or cannot be read", async () => {
    ahead = MCP_RELIST_MIN_GAP_MS + 1000;
    await relistStaleTools();
    expect(listings()).toBe(2);
    mock.failList = true;
    ahead += MCP_RELIST_MIN_GAP_MS + 1000;
    await relistStaleTools();
    expect(listings()).toBe(3);
    expect(info().health?.toolListChanges).toBe(0);
    expect(info().warnings).toEqual([]);
    expect(service.getState().tools).toHaveLength(2);
  });

  it("is read before a call, which is not sent to a changed tool", async () => {
    expect(service.getPinChange(name, "tool_0")).toBeUndefined();
    redefine();
    ahead = MCP_RELIST_MIN_GAP_MS + 1000;
    await expect(service.runTool("tool_0", {}, name)).rejects.toThrow(
      "tool_0 did not run",
    );
    expect(mock.requests.map((r) => r.method)).not.toContain("tools/call");
  });

  it("is not read after the server was stopped", async () => {
    await service.stopServer(name);
    ahead = MCP_RELIST_MIN_GAP_MS + 1000;
    await relistStaleTools();
    expect(listings()).toBe(1);
  });
});
