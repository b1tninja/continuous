import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Tool, ToolExtras } from "../..";
import { callTool, encodeMCPToolUri } from "../../tools/callTool";
import {
  MCP_TOOL_RESULT_CHAR_CAP,
  mcpToolResultItems,
  mcpToolResultText,
} from "../../tools/mcpToolResult";
import MCPConnection from "./MCPConnection";
import { MCPManagerSingleton } from "./MCPManagerSingleton";
import { checkedMcpResult, checkOutput } from "./mcpOutputCheck";
import { MockRevisionServer } from "./mockMcpRevisionServer";

const schema = {
  type: "object",
  properties: { count: { type: "integer" }, at: { type: "string" } },
  required: ["count"],
};
const tool = { name: "t", outputSchema: schema };
const text = (t: string) => ({ type: "text", text: t });
const mismatch = (s: unknown, v: unknown) => checkOutput(s, v).mismatch;
const DRAFT_07 = "http://json-schema.org/draft-07/schema#";

describe("checkOutput", () => {
  it("passes what matches and says what does not", () => {
    expect(checkOutput(schema, { count: 2 })).toEqual({});
    expect(mismatch(schema, { count: "2" })).toContain("count");
    expect(mismatch(schema, {})).toContain("count");
  });

  it("checks content that is not an object", () => {
    const list = { type: "array", items: { type: "string" } };
    expect(mismatch(list, ["a"])).toBeUndefined();
    expect(mismatch(list, [1])).toBeDefined();
    expect(mismatch({ type: "integer" }, 0)).toBeUndefined();
    expect(mismatch({ type: "object" }, null)).toBeDefined();
  });

  it("follows local references", () => {
    const s = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: "https://example.com/s",
      $defs: { n: { type: "integer" } },
      type: "object",
      properties: { n: { $ref: "#/$defs/n" } },
    };
    expect(checkOutput(s, { n: 1 })).toEqual({});
    expect(mismatch(s, { n: "x" })).toBeDefined();
  });

  it("reads 2020-12 keywords as 2020-12 means them", () => {
    const tuple = {
      type: "array",
      prefixItems: [{ type: "string" }],
      items: { type: "number" },
    };
    expect(checkOutput(tuple, ["a", 1])).toEqual({});
    expect(mismatch(tuple, ["a", "b"])).toBeDefined();
    const closed = { prefixItems: [{ type: "string" }], items: false };
    expect(checkOutput(closed, ["a"])).toEqual({});
    expect(mismatch(closed, ["a", 1])).toBeDefined();
    expect(
      mismatch({ dependentRequired: { a: ["b"] } }, { a: 1 }),
    ).toBeDefined();
    const both = {
      dependentRequired: { a: ["b"] },
      dependentSchemas: { a: { required: ["c"] } },
    };
    expect(mismatch(both, { a: 1, b: 1 })).toBeDefined();
    expect(checkOutput(both, { a: 1, b: 1, c: 1 })).toEqual({});
    expect(
      checkOutput({ contains: { type: "string" }, minContains: 0 }, [1]),
    ).toEqual({});
  });

  it("reads a declared draft-07 schema as draft-07", () => {
    const s = { $schema: DRAFT_07, items: [{ type: "string" }] };
    expect(checkOutput(s, ["a"])).toEqual({});
    expect(mismatch(s, [1])).toBeDefined();
  });

  it("keeps two schemas with one $id apart", () => {
    const a = { $id: "https://example.com/same", type: "string" };
    const b = { $id: "https://example.com/same", type: "number" };
    expect(mismatch(a, "x")).toBeUndefined();
    expect(mismatch(b, 1)).toBeUndefined();
  });

  it("treats format as a note, and a property named format as a property", () => {
    expect(
      checkOutput({ type: "string", format: "date-time" }, "yesterday"),
    ).toEqual({});
    expect(
      mismatch(
        { type: "object", properties: { format: { type: "string" } } },
        { format: 1 },
      ),
    ).toBeDefined();
  });

  it("checks an $async schema like any other", () => {
    expect(mismatch({ $async: true, type: "string" }, 1)).toBeDefined();
  });

  it("says once why a schema cannot be checked", () => {
    const other = { $schema: "http://json-schema.org/draft-04/schema#" };
    expect(checkOutput(other, 1).unchecked).toContain("draft-04");
    expect(checkOutput(other, 1)).toEqual({});
    for (const s of [
      { $ref: "https://example.com/elsewhere.json" },
      { type: "string", pattern: "(" },
      { $ref: "#" },
      { $ref: "#/hidden", hidden: { $async: true, type: "string" } },
    ]) {
      expect(checkOutput(s, ["a"])).toEqual({ unchecked: expect.any(String) });
    }
    expect(checkOutput(undefined, 1)).toEqual({});
  });

  it("refuses a schema whose references multiply without end", () => {
    const $defs: Record<string, unknown> = { d40: { type: "string" } };
    for (let i = 0; i < 40; i++) {
      const next = { $ref: `#/$defs/d${i + 1}` };
      $defs[`d${i}`] = { anyOf: [next, { ...next }] };
    }
    expect(checkOutput({ $defs, $ref: "#/$defs/d0" }, 1).unchecked).toContain(
      "too much work",
    );
  });

  it("accepts a recursive schema", () => {
    const tree = {
      $defs: {
        n: {
          type: "object",
          properties: { kids: { type: "array", items: { $ref: "#/$defs/n" } } },
        },
      },
      $ref: "#/$defs/n",
    };
    expect(checkOutput(tree, { kids: [{ kids: [] }] })).toEqual({});
    expect(mismatch(tree, { kids: [1] })).toBeDefined();
  });
});

describe("checkedMcpResult", () => {
  it("returns a matching result, an error and an unchecked one as they are", () => {
    const good = { content: [], structuredContent: { count: 1 } };
    expect(checkedMcpResult(good, tool)).toBe(good);
    const failed = {
      isError: true,
      content: [],
      structuredContent: { error: "no" },
    };
    expect(checkedMcpResult(failed, tool)).toBe(failed);
    const plain = { content: [text("hi")] };
    expect(checkedMcpResult(plain, tool)).toBe(plain);
    const bad = { content: [], structuredContent: { count: "x" } };
    expect(checkedMcpResult(bad, { name: "t" })).toBe(bad);
    expect(checkedMcpResult(bad, undefined)).toBe(bad);
  });

  it("keeps a mismatching result and says what is wrong first", () => {
    const result = {
      content: [text("Counted.")],
      structuredContent: { count: "many" },
    };
    const items = mcpToolResultItems(checkedMcpResult(result, tool));
    expect(items[0].description).toBe("Output schema mismatch");
    expect(items[0].content).toMatch(/the tool ran.*output schema.*count/);
    expect(items.slice(1)).toEqual(mcpToolResultItems(result));
  });

  it("keeps the notice whole beside a long result, and bounds the reason", () => {
    const name = "n".repeat(2000);
    const result = checkedMcpResult(
      {
        content: [text("a".repeat(MCP_TOOL_RESULT_CHAR_CAP))],
        structuredContent: {},
      },
      { outputSchema: { required: [name] } },
    );
    const [notice, body] = mcpToolResultItems(result);
    expect(notice.content.length).toBeLessThan(500);
    expect(body.content).toContain("of MCP tool result truncated");
  });

  it("logs a schema it cannot check", () => {
    const log = vi.fn();
    const odd = { name: "odd", outputSchema: { $schema: "urn:odd" } };
    const result = { content: [], structuredContent: {} };
    expect(checkedMcpResult(result, odd, log)).toBe(result);
    checkedMcpResult(result, odd, log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain("Results of odd are not checked");
  });
});

describe("a call through a connection", { timeout: 20_000 }, () => {
  // core's Vitest setup swaps fetch for node-fetch's; the clients want the native one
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
  afterEach(async () => {
    await manager.shutdown();
    await mock?.stop();
  });

  async function connect(
    mode: "legacy" | "modern",
    outputSchema: unknown = schema,
  ): Promise<MCPConnection> {
    mock = new MockRevisionServer({ mode, toolCount: 2, pageSize: 1 });
    const tools = mock.tools().map((t) => ({ ...t, outputSchema }));
    mock.tools = () => tools;
    await mock.start();
    const conn = manager.createConnection("out", {
      id: "out",
      name: "out",
      type: "streamable-http",
      url: mock.url,
    } as never);
    conn.refreshPins = async () => {};
    conn.recordToolUse = async () => {};
    await conn.connectClient(true, new AbortController().signal);
    expect(conn.errors).toEqual([]);
    return conn;
  }

  const call = (name: string) => {
    const offered: Tool = {
      type: "function",
      displayTitle: name,
      group: "out",
      readonly: false,
      uri: encodeMCPToolUri("out", name),
      function: { name, parameters: { type: "object" } },
    };
    return callTool(
      offered,
      { id: "c1", type: "function", function: { name, arguments: "{}" } },
      {
        tool: offered,
        ide: { getWorkspaceDirs: async () => [] },
      } as unknown as ToolExtras,
    );
  };

  it.each(["legacy", "modern"] as const)(
    "checks the tools of every page of a %s server",
    async (mode) => {
      await connect(mode);
      for (const name of ["tool_0", "tool_1"]) {
        mock.callResult = {
          content: [text("done")],
          structuredContent: { count: "x" },
        };
        const bad = await call(name);
        expect(bad.errorMessage).toBeUndefined();
        expect(bad.contextItems.map((i) => i.description)).toEqual([
          "Output schema mismatch",
          "Tool output",
          "Tool output",
        ]);

        mock.callResult = {
          content: [text("done")],
          structuredContent: { count: 3 },
        };
        const good = await call(name);
        expect(good.contextItems.map((i) => i.content)).toEqual([
          "done",
          mcpToolResultText({ structuredContent: { count: 3 } }),
        ]);

        mock.callResult = { content: [text("deleted")] };
        const none = await call(name);
        expect(none.contextItems.map((i) => i.content)).toEqual(["deleted"]);
      }
    },
  );

  it("still lists tools whose schema cannot be read", async () => {
    const conn = await connect("legacy", {
      type: "object",
      properties: { a: { $ref: "https://example.com/elsewhere.json" } },
    });
    expect(conn.tools).toHaveLength(2);
    mock.callResult = { content: [], structuredContent: { a: 1 } };
    const result = await call("tool_1");
    expect(result.contextItems[0].content).toContain('"a": 1');
    expect(conn.getStdioLog()?.text).toContain(
      "Results of tool_1 are not checked",
    );
  });
});
