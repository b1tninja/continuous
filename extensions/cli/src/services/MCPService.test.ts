import type { AssistantUnrolled as AssistantConfig } from "@continuedev/config-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MCP_REMOTE_FALLBACK_ENV } from "./mcpRemoteFallback.js";
import { MCPService } from "./MCPService.js";

// Mock the MCP SDK
const mockClient = {
  connect: vi.fn(),
  getServerCapabilities: vi.fn(() => ({ prompts: true, tools: true })),
  listPrompts: vi.fn(() => Promise.resolve({ prompts: [] })),
  listTools: vi.fn(() => Promise.resolve({ tools: [] })),
  callTool: vi.fn(() => Promise.resolve({})),
  close: vi.fn(() => Promise.resolve()),
};

// No network in unit tests: the revision probe finds no modern server.
vi.mock("core/context/mcp/mcpModernConnect.js", () => ({
  connectModernIfSupported: vi.fn(async () => undefined),
}));

vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  // vitest 4 mocks invoked with `new` need a function, not an arrow
  Client: vi.fn(function () {
    return mockClient;
  }),
}));

vi.mock("@modelcontextprotocol/sdk/client/stdio.js", () => ({
  StdioClientTransport: vi.fn(),
}));

vi.mock("@modelcontextprotocol/sdk/client/sse.js", () => ({
  SSEClientTransport: vi.fn(),
}));

vi.mock("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: vi.fn(),
}));

const { createWebFetchMock } = vi.hoisted(() => ({
  createWebFetchMock: vi.fn(() => vi.fn()),
}));
vi.mock("@continuedev/fetch", () => ({ createWebFetch: createWebFetchMock }));

vi.mock("https", () => ({
  Agent: vi.fn().mockImplementation(function () {
    return { rejectUnauthorized: false };
  }),
}));

describe("MCPService", () => {
  let mcpService: MCPService;
  let mockAssistant: AssistantConfig;

  beforeEach(() => {
    mcpService = new MCPService();
    mockAssistant = {
      name: "Test Config",
      version: "1.0.0",
      mcpServers: [
        {
          name: "test-server",
          command: "npx",
          args: ["-v"],
          env: { TEST: "value" },
        },
      ],
    } as AssistantConfig;
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await mcpService.cleanup();
  });

  describe("initialization", () => {
    it("should initialize with empty state", () => {
      const state = mcpService.getState();
      expect(mcpService.isReady()).toBe(false);
      expect(state.connections).toEqual([]);
      expect(state.tools.length).toBe(0);
      expect(state.prompts.length).toBe(0);
    });

    it("should initialize with no servers", async () => {
      const emptyAssistant = {
        name: "empty",
        version: "1.0.0",
      } as AssistantConfig;
      const state = await mcpService.initialize(emptyAssistant);

      expect(mcpService.isReady()).toBe(true);
      expect(state.connections).toEqual([]);
      expect(state.tools.length).toBe(0);
      expect(state.prompts.length).toBe(0);
    });

    it("should initialize and return immediately even with server configs", async () => {
      const state = await mcpService.initialize(mockAssistant);

      // Should return immediately with ready state
      expect(mcpService.isReady()).toBe(true);
      expect(state.mcpService).toBe(mcpService);
    });
  });

  describe("service management", () => {
    beforeEach(async () => {
      await mcpService.initialize(mockAssistant);
    });

    it("should get overall status", async () => {
      const firstStatus = mcpService.getOverallStatus();
      expect(firstStatus.status).toBe("connected");
      expect(firstStatus.hasWarnings).toBe(false);
      await mcpService.cleanup();
      const secondStatus = mcpService.getOverallStatus();
      expect(secondStatus.status).toBe("idle");
    });
  });

  describe("server management", () => {
    beforeEach(async () => {
      await mcpService.initialize(mockAssistant);
    });

    it("should handle restart all servers", async () => {
      await expect(mcpService.restartAllServers()).resolves.not.toThrow();
    });

    it("should handle stop all servers", async () => {
      await expect(mcpService.shutdownConnections()).resolves.not.toThrow();
    });

    it("should handle server not found error", async () => {
      await expect(mcpService.restartServer("nonexistent")).rejects.toThrow(
        "Server nonexistent not found in configuration",
      );
    });

    it("should handle stop individual server", async () => {
      await expect(mcpService.stopServer("test-server")).resolves.not.toThrow();
    });
  });

  describe("tools and prompts", () => {
    beforeEach(async () => {
      await mcpService.initialize(mockAssistant);
    });

    it("should return empty arrays for tools and prompts initially", () => {
      expect(Array.isArray(mcpService.getState().tools)).toBe(true);
      expect(Array.isArray(mcpService.getState().tools)).toBe(true);
    });

    it("should throw error for unknown tool", async () => {
      await expect(mcpService.runTool("unknown-tool", {})).rejects.toThrow(
        "Tool unknown-tool not found",
      );
    });
  });

  describe("shutdown", () => {
    it("should handle shutdown gracefully", async () => {
      await mcpService.initialize(mockAssistant);
      await mcpService.cleanup();

      const state = mcpService.getState();
      expect(
        state.mcpService
          ?.getState()
          .connections.filter((c) => c.status === "connected"),
      ).toHaveLength(0);
    });

    it("should handle multiple shutdown calls", async () => {
      await mcpService.initialize(mockAssistant);
      await mcpService.cleanup();
      await expect(mcpService.cleanup()).resolves.not.toThrow();
    });
  });

  describe("transport types", () => {
    it("should support SSE transport", async () => {
      const sseAssistant: AssistantConfig = {
        name: "sse-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "sse-server",
            type: "sse",
            url: "https://example.com/sse",
          },
        ],
      } as AssistantConfig;

      await expect(mcpService.initialize(sseAssistant)).resolves.not.toThrow();
    });

    it("should support streamable-http transport", async () => {
      const httpAssistant: AssistantConfig = {
        name: "http-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "http-server",
            type: "streamable-http",
            url: "https://example.com/http",
          },
        ],
      } as AssistantConfig;

      await expect(mcpService.initialize(httpAssistant)).resolves.not.toThrow();
    });

    it("should default to stdio transport when type is not specified", async () => {
      const defaultAssistant: AssistantConfig = {
        name: "Default Config",
        version: "1.0.0",
        mcpServers: [
          {
            name: "default-server",
            command: "npx",
            args: ["-v"],
          },
        ],
      } as AssistantConfig;

      await expect(
        mcpService.initialize(defaultAssistant),
      ).resolves.not.toThrow();
    });

    it("should pass verifySsl: false to the shared fetch for SSE transport", async () => {
      const { SSEClientTransport } =
        await import("@modelcontextprotocol/sdk/client/sse.js");

      const sseAssistant: AssistantConfig = {
        name: "sse-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "sse-server",
            type: "sse",
            url: "https://example.com/sse",
            requestOptions: {
              verifySsl: false,
            },
          },
        ],
      } as AssistantConfig;

      await mcpService.initialize(sseAssistant);

      expect(SSEClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({
          fetch: expect.any(Function),
          eventSourceInit: expect.objectContaining({
            fetch: expect.any(Function),
          }),
        }),
      );
      expect(createWebFetchMock).toHaveBeenCalledWith({ verifySsl: false });
    });

    it("should not create HttpsAgent when verifySsl is true for SSE transport", async () => {
      const { SSEClientTransport } =
        await import("@modelcontextprotocol/sdk/client/sse.js");
      const { Agent: HttpsAgent } = await import("https");

      const sseAssistant: AssistantConfig = {
        name: "sse-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "sse-server",
            type: "sse",
            url: "https://example.com/sse",
            requestOptions: {
              verifySsl: true,
            },
          },
        ],
      } as AssistantConfig;

      await mcpService.initialize(sseAssistant);

      expect(SSEClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({
          eventSourceInit: expect.objectContaining({
            fetch: expect.any(Function),
          }),
          requestInit: expect.objectContaining({
            headers: {},
          }),
        }),
      );
      expect(SSEClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.not.objectContaining({
          requestInit: expect.objectContaining({
            agent: expect.anything(),
          }),
        }),
      );
      expect(HttpsAgent).not.toHaveBeenCalled();
    });

    it("should pass verifySsl: false to the shared fetch for streamable-http transport", async () => {
      const { StreamableHTTPClientTransport } =
        await import("@modelcontextprotocol/sdk/client/streamableHttp.js");

      const httpAssistant: AssistantConfig = {
        name: "http-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "http-server",
            type: "streamable-http",
            url: "https://example.com/http",
            requestOptions: {
              verifySsl: false,
            },
          },
        ],
      } as AssistantConfig;

      await mcpService.initialize(httpAssistant);

      expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({ fetch: expect.any(Function) }),
      );
      expect(createWebFetchMock).toHaveBeenCalledWith({ verifySsl: false });
    });

    it("should not create HttpsAgent when verifySsl is true for streamable-http transport", async () => {
      const { StreamableHTTPClientTransport } =
        await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
      const { Agent: HttpsAgent } = await import("https");

      const httpAssistant: AssistantConfig = {
        name: "http-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "http-server",
            type: "streamable-http",
            url: "https://example.com/http",
            requestOptions: {
              verifySsl: true,
            },
          },
        ],
      } as AssistantConfig;

      await mcpService.initialize(httpAssistant);

      expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({
          requestInit: expect.objectContaining({
            headers: {},
          }),
        }),
      );
      expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.not.objectContaining({
          requestInit: expect.objectContaining({
            agent: expect.anything(),
          }),
        }),
      );
      expect(HttpsAgent).not.toHaveBeenCalled();
    });

    it("should not create HttpsAgent when verifySsl is not specified", async () => {
      const { StreamableHTTPClientTransport } =
        await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
      const { Agent: HttpsAgent } = await import("https");

      const httpAssistant: AssistantConfig = {
        name: "http-assistant",
        version: "1.0.0",
        mcpServers: [
          {
            name: "http-server",
            type: "streamable-http",
            url: "https://example.com/http",
          },
        ],
      } as AssistantConfig;

      await mcpService.initialize(httpAssistant);

      expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({
          requestInit: expect.objectContaining({
            headers: {},
          }),
        }),
      );
      expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(
        expect.any(URL),
        expect.not.objectContaining({
          requestInit: expect.objectContaining({
            agent: expect.anything(),
          }),
        }),
      );
      expect(HttpsAgent).not.toHaveBeenCalled();
    });
  });

  // A remote server that answers 401: `npx -y mcp-remote` is a program from
  // the network, so it runs only when the person turned the fallback on.
  describe("mcp-remote fallback", () => {
    const url = "https://example.com/mcp";
    const remoteAssistant = {
      name: "remote-assistant",
      version: "1.0.0",
      mcpServers: [{ name: "remote", type: "streamable-http", url }],
    } as AssistantConfig;
    /** What the SDK's transport throws for a response with this status. */
    const httpError = (status: number) =>
      Object.assign(new Error(`Error POSTing to endpoint (HTTP ${status})`), {
        code: status,
      });
    /** Not headless; the agent-file argument makes initialize wait for the connection. */
    const connect = () => mcpService.initialize(remoteAssistant, true, false);

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("starts nothing without the opt-in, and says how to allow it", async () => {
      const { StdioClientTransport } =
        await import("@modelcontextprotocol/sdk/client/stdio.js");
      vi.stubEnv(MCP_REMOTE_FALLBACK_ENV, "");
      mockClient.connect.mockRejectedValueOnce(httpError(401));

      await connect();

      expect(StdioClientTransport).not.toHaveBeenCalled();
      expect(mockClient.connect).toHaveBeenCalledTimes(1);
      const [connection] = mcpService.getState().connections;
      expect(connection.status).toBe("error");
      expect(connection.error).toContain("authentication error (HTTP 401)");
      expect(connection.warnings).toHaveLength(1);
      expect(connection.warnings[0]).toContain(`npx -y mcp-remote ${url}`);
      expect(connection.warnings[0]).toContain(`${MCP_REMOTE_FALLBACK_ENV}=1`);
    });

    it("runs mcp-remote with the opt-in, and says so on the connection", async () => {
      const { StdioClientTransport } =
        await import("@modelcontextprotocol/sdk/client/stdio.js");
      vi.stubEnv(MCP_REMOTE_FALLBACK_ENV, "1");
      mockClient.connect.mockRejectedValueOnce(httpError(401));

      await connect();

      expect(StdioClientTransport).toHaveBeenCalledTimes(1);
      expect(StdioClientTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          command: "npx",
          args: ["-y", "mcp-remote", url],
        }),
      );
      const [connection] = mcpService.getState().connections;
      expect(connection.status).toBe("connected");
      expect(connection.warnings[0]).toContain(
        `Running \`npx -y mcp-remote ${url}\``,
      );
    });

    it("does not treat a 405 as a sign-in request, even with the opt-in", async () => {
      const { StdioClientTransport } =
        await import("@modelcontextprotocol/sdk/client/stdio.js");
      vi.stubEnv(MCP_REMOTE_FALLBACK_ENV, "1");
      mockClient.connect.mockRejectedValueOnce(httpError(405));

      await connect();

      expect(StdioClientTransport).not.toHaveBeenCalled();
      const [connection] = mcpService.getState().connections;
      expect(connection.status).toBe("error");
      expect(connection.warnings).toEqual([]);
    });

    it("never runs mcp-remote in a headless run", async () => {
      const { StdioClientTransport } =
        await import("@modelcontextprotocol/sdk/client/stdio.js");
      vi.stubEnv(MCP_REMOTE_FALLBACK_ENV, "1");
      mockClient.connect.mockRejectedValueOnce(httpError(401));

      await expect(
        mcpService.initialize(remoteAssistant, false, true),
      ).rejects.toThrow("MCP server(s) failed to load");

      expect(StdioClientTransport).not.toHaveBeenCalled();
    });
  });
});
