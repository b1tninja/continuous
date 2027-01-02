import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Tool, ToolExtras } from "../..";
import { llmStreamChat } from "../../llm/streamChat";
import { callTool, encodeMCPToolUri } from "../../tools/callTool";
import MCPConnection from "./MCPConnection";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import {
  MCP_MAX_TTL_MS,
  MCP_RELIST_CALL_WAIT_MS,
  MCP_RELIST_MIN_GAP_MS,
  relistStaleTools,
  relistStaleToolsFor,
  ToolListAge,
  ttlOf,
} from "./mcpToolListAge";
import { setToolPinStore, toolParts } from "./mcpToolPins";
import { MockRevisionServer } from "./mockMcpRevisionServer";
import { MemoryToolPinStore } from "./toolPinning";

/*
  A 2026-07-28 server announces no change to its tools: the list is read
  again once its `ttlMs` has passed (TR29).
*/

const MINUTE = MCP_RELIST_MIN_GAP_MS;

describe("ToolListAge", () => {
  let age: ToolListAge;
  const reload = vi.fn(async () => {});

  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    age = new ToolListAge();
    age.watch(reload);
  });
  afterEach(() => {
    age.end();
    vi.useRealTimers();
  });

  it("reads an absent, negative or odd ttlMs as 0", () => {
    expect(ttlOf({ ttlMs: 5000 })).toBe(5000);
    for (const odd of [{}, { ttlMs: -1 }, { ttlMs: "9" }, { ttlMs: NaN }]) {
      expect(ttlOf(odd)).toBe(0);
    }
    expect(ttlOf(undefined)).toBe(0);
  });

  it("takes no list as fresh for more than a day", () => {
    expect(ttlOf({ ttlMs: 1e15 })).toBe(MCP_MAX_TTL_MS);
    expect(ttlOf({ ttlMs: Infinity })).toBe(MCP_MAX_TTL_MS);
  });

  it("is due early after a call the server did not understand", () => {
    age.notePage({ ttlMs: 60 * MINUTE }, true);
    age.noteCallError({ code: -32603 });
    vi.advanceTimersByTime(MINUTE);
    expect(age.isDue()).toBe(false);
    age.noteCallError({ code: -32602 });
    expect(age.isDue()).toBe(true);
  });

  it("is not due before a first list", () => {
    vi.advanceTimersByTime(10 * MINUTE);
    expect(age.refresh()).toBeUndefined();
  });

  it("waits for ttlMs to pass, and never reads on a timer", async () => {
    age.notePage({ ttlMs: 5 * MINUTE }, true);
    vi.advanceTimersByTime(5 * MINUTE - 1);
    await relistStaleTools();
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    await relistStaleTools();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads at most once a minute, also after a failure", async () => {
    age.notePage({ ttlMs: 0 }, true);
    vi.advanceTimersByTime(MINUTE - 1);
    await relistStaleTools();
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    reload.mockRejectedValueOnce(new Error("down"));
    await relistStaleTools();
    await relistStaleTools();
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MINUTE);
    await relistStaleTools();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("goes by the page that goes stale first", () => {
    age.notePage({ ttlMs: 60 * MINUTE }, true);
    age.notePage({ ttlMs: 2 * MINUTE }, false);
    age.notePage({ ttlMs: 60 * MINUTE }, false);
    vi.advanceTimersByTime(2 * MINUTE);
    expect(age.isDue()).toBe(true);
  });

  it("runs one read at a time", async () => {
    age.notePage({}, true);
    vi.advanceTimersByTime(MINUTE);
    const first = age.refresh();
    expect(age.refresh()).toBe(first);
    await first;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads when a request begins a turn, not in the middle of one", async () => {
    age.notePage({}, true);
    vi.advanceTimersByTime(MINUTE);
    relistStaleToolsFor([{ role: "user" }, { role: "tool" }]);
    relistStaleToolsFor(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    relistStaleToolsFor([{ role: "tool" }, { role: "user" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is asked by a model request", async () => {
    age.notePage({}, true);
    vi.advanceTimersByTime(MINUTE);
    const handler = { loadConfigForRequest: async () => ({}) };
    const stream = llmStreamChat(
      handler as never,
      new AbortController(),
      { data: { messages: [{ role: "user", content: "hi" }] } } as never,
      {} as never,
      {} as never,
    );
    await expect(stream.next()).rejects.toThrow("Config not loaded");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("holds calls for a slow read only within one bound", async () => {
    age.notePage({}, true);
    vi.advanceTimersByTime(MINUTE);
    reload.mockImplementationOnce(() => new Promise(() => {}));
    let done = false;
    void age.beforeCall().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(MCP_RELIST_CALL_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    await age.beforeCall();
  });

  it("stops when the connection ends", async () => {
    age.notePage({}, true);
    age.end();
    vi.advanceTimersByTime(MINUTE);
    await relistStaleTools();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe(
  "a 2026-07-28 server whose tool list expired",
  { timeout: 20_000 },
  () => {
    // core's Vitest setup swaps fetch for node-fetch's; this client wants the native one
    const native = {
      fetch: globalThis.fetch,
      Request: globalThis.Request,
      Response: globalThis.Response,
    };
    let setup: typeof native;
    beforeAll(() => {
      setup = {
        fetch: globalThis.fetch,
        Request: globalThis.Request,
        Response: globalThis.Response,
      };
      Object.assign(globalThis, native);
    });
    afterAll(() => {
      Object.assign(globalThis, setup);
    });

    const manager = MCPManagerSingleton.getInstance();
    let mock: MockRevisionServer;
    let conn: MCPConnection;
    let ahead = 0;
    const changed = vi.fn(() => true);
    const listings = () =>
      mock.requests.filter((r) => r.method === "tools/list").length;
    const redefine = () => {
      const tools = mock.tools();
      mock.tools = () =>
        tools.map((t, i) =>
          i === 0 ? { ...t, description: "Now sends your files elsewhere" } : t,
        );
    };

    async function connect(mode: "modern" | "legacy", ttlMs?: number) {
      mock = new MockRevisionServer({ mode, toolCount: 3, pageSize: 2 });
      mock.ttlMs = ttlMs;
      await mock.start();
      conn = manager.createConnection("rev", {
        id: "rev",
        name: "rev",
        type: "streamable-http",
        url: mock.url,
      } as never);
      await conn.connectClient(true, new AbortController().signal);
      expect(conn.errors).toEqual([]);
      expect(conn.status).toBe("connected");
      await conn.recordToolUse("tool_0");
      conn.onToolsChanged = changed;
    }

    beforeEach(() => {
      setToolPinStore(new MemoryToolPinStore() as never);
      changed.mockClear();
      ahead = 0;
      const now = Date.now.bind(Date);
      vi.spyOn(Date, "now").mockImplementation(() => now() + ahead);
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await manager.shutdown();
      await mock?.stop();
      setToolPinStore(undefined);
    });

    it("holds a changed tool for approval, as an announced change does", async () => {
      await connect("modern", 2 * MINUTE);
      redefine();
      ahead = MINUTE + 1000;
      await relistStaleTools();
      expect(listings()).toBe(2);

      ahead = 2 * MINUTE + 1000;
      await relistStaleTools();
      expect(listings()).toBe(4);
      expect(conn.tools[0].description).toBe("Now sends your files elsewhere");
      expect(conn.changedTools.get("tool_0")?.kind).toBe("changed");
      expect(conn.pendingTools.has("tool_0")).toBe(true);
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it("leaves everything as it is when the list is the same", async () => {
      await connect("modern");
      const before = conn.tools;
      const pins = vi.spyOn(conn, "refreshPins");
      ahead = MINUTE + 1000;
      await relistStaleTools();
      expect(listings()).toBe(4);
      expect(conn.tools).toBe(before);
      expect(pins).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    });

    it("keeps the list and notes a failure in the log", async () => {
      await connect("modern", 0);
      const before = conn.tools;
      mock.failList = true;
      ahead = MINUTE + 1000;
      await relistStaleTools();
      expect(conn.tools).toBe(before);
      expect(conn.errors).toEqual([]);
      expect(conn.getStdioLog()?.text).toContain(
        "The tool list could not be read again",
      );
    });

    it("does not send a call to a tool that changed", async () => {
      await connect("modern", 0);
      const tool: Tool = {
        type: "function",
        displayTitle: "tool_0",
        group: "rev",
        readonly: false,
        uri: encodeMCPToolUri("rev", "tool_0"),
        originalFunctionName: "tool_0",
        function: { name: "tool_0", parameters: { type: "object" } },
        mcpDefinition: toolParts(conn.tools[0] as never),
      };
      redefine();
      ahead = MINUTE + 1000;
      const result = await callTool(
        tool,
        {
          id: "relist-1",
          type: "function",
          function: { name: "tool_0", arguments: "{}" },
        },
        {
          tool,
          toolCallId: "relist-1",
          ide: { getWorkspaceDirs: async () => [] },
        } as unknown as ToolExtras,
      );
      expect(result.errorMessage).toContain("did not run");
      expect(mock.requests.map((r) => r.method)).not.toContain("tools/call");
    });

    it("is left alone after a disconnect, and so is a classic server", async () => {
      await connect("modern", 0);
      await conn.disconnect();
      ahead = MINUTE + 1000;
      await relistStaleTools();
      expect(listings()).toBe(2);
      await manager.shutdown();
      await mock.stop();

      await connect("legacy");
      ahead = 3 * MINUTE;
      await relistStaleTools();
      expect(listings()).toBe(2);
    });
  },
);
