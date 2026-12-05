import { describe, expect, it, vi } from "vitest";
import { InternalStdioMcpOptions } from "../..";
import MCPConnection from "./MCPConnection";
import { ModernMcpClient } from "./ModernMcpClient";
import { setElicitationAsker } from "./mcpElicitation";
import { META_CLIENT_CAPABILITIES, buildRequestMeta } from "./mcpRevision";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue("/usr/bin"),
}));

// TR26: the classic client offers a server nothing it could use to ask the
// model or the person for anything unless a host can ask (a registered
// elicitation asker, declared in the handshake). Sampling and roots stay
// unadvertised. The modern client declares form elicitation on every request
// while a host can ask, because stateless servers decide per request.
const OFFERS = ["sampling", "elicitation", "roots"];
const HANDLED_METHODS = [
  "sampling/createMessage",
  "elicitation/create",
  "roots/list",
];

function classicClient(): any {
  const options: InternalStdioMcpOptions = {
    name: "t",
    id: "t",
    type: "stdio",
    command: "x",
    args: [],
  };
  return new MCPConnection(options).client;
}

describe("MCP client capabilities", () => {
  it("the classic client advertises no capability", () => {
    const client = classicClient();
    expect(client._capabilities).toEqual({});
    for (const key of OFFERS) {
      expect(client._capabilities).not.toHaveProperty(key);
    }
  });

  it("the classic client answers no server request that needs approval", () => {
    const client = classicClient();
    for (const method of HANDLED_METHODS) {
      expect(client._requestHandlers.has(method)).toBe(false);
    }
  });

  it("the modern request meta carries the capabilities it is given, none by default", () => {
    const meta = buildRequestMeta({ name: "c", version: "1" });
    expect(meta[META_CLIENT_CAPABILITIES]).toEqual({});
    expect(
      buildRequestMeta(
        { name: "c", version: "1" },
        { elicitation: { form: {} } },
      )[META_CLIENT_CAPABILITIES],
    ).toEqual({ elicitation: { form: {} } });
  });

  it("a modern request on the wire declares form elicitation when a host can ask", async () => {
    setElicitationAsker({ ask: async () => ({ action: "cancel" }) });
    try {
      let body: any;
      const fetchFn = vi.fn(async (_url: string, init?: any) => {
        body = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: [] },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });
      const client = new ModernMcpClient({
        url: "https://example.test/mcp",
        clientInfo: { name: "c", version: "1" },
        discover: { supportedVersions: [], capabilities: {} } as any,
        fetch: fetchFn as any,
      });
      await client.listTools();
      expect(body.params._meta[META_CLIENT_CAPABILITIES]).toEqual({
        elicitation: { form: {} },
      });
    } finally {
      setElicitationAsker(undefined);
    }
  });

  it("a modern request on the wire sends empty client capabilities without one", async () => {
    let body: any;
    const fetchFn = vi.fn(async (_url: string, init?: any) => {
      body = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [] } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = new ModernMcpClient({
      url: "https://example.test/mcp",
      clientInfo: { name: "c", version: "1" },
      discover: { supportedVersions: [], capabilities: {} } as any,
      fetch: fetchFn as any,
    });
    await client.listTools();
    expect(body.params._meta[META_CLIENT_CAPABILITIES]).toEqual({});
  });
});
