import * as path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InternalMcpOptions, InternalStdioMcpOptions } from "../..";
import MCPConnection from "./MCPConnection";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import { stdioLogFor } from "./stdioLog";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue(undefined),
}));

/*
  The Logs view of a running local server (FU11, FU12): what a connection
  keeps of its server's stderr, and what `mcp/getLog` answers. The server is
  the repository's own mock (mockStdioMcpServer.mjs) started with this node.
*/

const MOCK = path.join(__dirname, "mockStdioMcpServer.mjs");

function mockServer(
  mode: string,
  extra: Partial<InternalStdioMcpOptions> = {},
): InternalStdioMcpOptions {
  return {
    name: "mock",
    id: "mock",
    type: "stdio",
    command: process.execPath,
    args: [MOCK],
    timeout: 20_000,
    ...extra,
    env: { MOCK_MCP_MODE: mode, ...extra.env },
  };
}

async function until(what: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const connect = (conn: MCPConnection, force = false) =>
  conn.connectClient(force, new AbortController().signal);

beforeEach(() => {
  vi.restoreAllMocks();
  (MCPManagerSingleton as any).instance = undefined;
});

describe("the log of a running local server", () => {
  it("holds what the server wrote while it runs, masked with its own env", async () => {
    const secret = "plain-looking-secret-value-78";
    const conn = new MCPConnection(
      mockServer("chatty", { env: { MOCK_MCP_SECRET: secret } }),
    );
    try {
      await connect(conn);
      expect(conn.status).toBe("connected");
      await until(() => conn.getStdioLog()!.text.includes("log line 1999"));

      const log = conn.getStdioLog()!;
      expect(log.lines).toBe(2000);
      expect(log.truncated).toBe(false);
      expect(log.text.startsWith("log line 0 ")).toBe(true);
      expect(log.text).not.toContain(secret);
    } finally {
      await conn.dispose();
    }
  }, 40_000);

  it("is cleared when the connection restarts", async () => {
    const conn = new MCPConnection(mockServer("normal"));
    try {
      await connect(conn);
      const transport = (conn as any).transport;
      transport.stderr.write("only the first run says this\n");
      await until(() => conn.getStdioLog()!.lines === 1);

      await connect(conn, true);
      expect(conn.status).toBe("connected");
      expect(conn.getStdioLog()).toEqual({
        text: "",
        truncated: false,
        lines: 0,
      });
    } finally {
      await conn.dispose();
    }
  }, 40_000);

  it("has no log for a remote server", () => {
    const remote = {
      name: "r",
      id: "r",
      type: "streamable-http",
      url: "http://127.0.0.1:9/mcp",
    } as InternalMcpOptions;
    expect(new MCPConnection(remote).getStdioLog()).toBeUndefined();
  });

  it("a remote server's log holds what this client did for it", () => {
    const remote = {
      name: "r",
      id: "r",
      type: "streamable-http",
      url: "http://127.0.0.1:9/mcp",
    } as InternalMcpOptions;
    const conn = new MCPConnection(remote);
    conn.logEvent("A question was declined without asking you.\nSecond line");
    conn.logEvent("It needs approval", true);
    const log = conn.getStdioLog()!;
    expect(log.lines).toBe(2);
    expect(log.text).toContain(
      "[continuous] A question was declined without asking you. Second line",
    );
    // the second one is on the server's card too
    expect(conn.infos).toEqual(["It needs approval"]);
  });
});

describe("mcp/getLog", () => {
  function managerWith(conn: MCPConnection, id: string) {
    const manager = MCPManagerSingleton.getInstance();
    (manager as any).connections.set(id, conn);
    return manager;
  }

  // The handler in core.ts does exactly this
  const answer = (manager: MCPManagerSingleton, id: string) =>
    stdioLogFor(manager.getConnection(id));

  it("answers a connected local server with its masked log", async () => {
    const conn = new MCPConnection(mockServer("normal"));
    const manager = managerWith(conn, "mock");
    try {
      await connect(conn);
      (conn as any).transport.stderr.write("ready on port 1234\n");
      await until(() => conn.getStdioLog()!.lines === 1);
      expect(answer(manager, "mock")).toEqual({
        text: "ready on port 1234",
        truncated: false,
        lines: 1,
      });
    } finally {
      await conn.dispose();
    }
  }, 40_000);

  it("answers an unknown id with the empty log", () => {
    const manager = MCPManagerSingleton.getInstance();
    expect(answer(manager, "nobody")).toEqual({
      text: "",
      truncated: false,
      lines: 0,
    });
  });

  it("answers a non-stdio server with the empty log", () => {
    const conn = new MCPConnection({
      name: "r",
      id: "r",
      type: "sse",
      url: "http://127.0.0.1:9/sse",
    } as InternalMcpOptions);
    const manager = managerWith(conn, "r");
    expect(answer(manager, "r")).toEqual({
      text: "",
      truncated: false,
      lines: 0,
    });
  });
});
