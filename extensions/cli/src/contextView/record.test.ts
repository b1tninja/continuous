import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem } from "core/index.js";
import { summaryMessageText } from "core/util/summaryMessage.js";
import type { ChatCompletionFunctionTool } from "openai/resources.mjs";
import { describe, expect, it } from "vitest";

import { SYSTEM_MARKERS } from "../systemMessageMarkers.js";
import { BUILT_IN_TOOL_NAMES } from "../tools/builtInToolNames.js";

import { cliTokenCounter } from "./counter.js";
import {
  buildContextFill,
  type ContextFill,
  type ContextFillInput,
  shareOut,
  UNKNOWN_TOOL,
} from "./record.js";
import { mcpServersByTool, toolGroupOf } from "./toolGroups.js";

const CANARY = "canary-text-7731";
const model = {
  name: "m",
  provider: "openai",
  model: "gpt-4o",
  defaultCompletionOptions: { contextLength: 100_000, maxTokens: 4000 },
} as ModelConfig;
const count = cliTokenCounter(model.model);
const words = (n: number) => `${CANARY} lorem ipsum dolor `.repeat(n);

const tool = (name: string, size = 5): ChatCompletionFunctionTool => ({
  type: "function",
  function: {
    name,
    description: words(size),
    parameters: { type: "object", properties: {} },
  },
});
const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
const reply = (content: string): ChatHistoryItem => ({
  message: { role: "assistant", content },
  contextItems: [],
});
function called(id: string, name: string, output: string): ChatHistoryItem {
  const call = {
    id,
    type: "function" as const,
    function: { name, arguments: JSON.stringify({ path: `${CANARY}.ts` }) },
  };
  return {
    message: { role: "assistant", content: "", toolCalls: [call] },
    contextItems: [],
    toolCallStates: [
      {
        toolCallId: id,
        toolCall: call,
        status: "done",
        parsedArgs: { path: `${CANARY}.ts` },
        output: [{ name: "r", description: "r", content: output }],
      },
    ],
  };
}

const system = `You are an agent.${SYSTEM_MARKERS.agent}Act now.\n</context>\n${SYSTEM_MARKERS.rules}\n${words(20)}\n</context>`;
const history: ChatHistoryItem[] = [
  {
    ...user(words(10)),
    contextItems: [
      {
        id: { providerTitle: "file", itemId: "1" },
        name: `${CANARY}.md`,
        description: `${CANARY}.md`,
        content: words(30),
      },
    ],
  },
  called("1", "Read", words(400)),
  called("2", "Bash", words(50)),
  called("3", `${CANARY} made up`, words(5)),
  reply(words(10)),
  user("next"),
];

function fill(over: Partial<ContextFillInput> = {}): ContextFill {
  return buildContextFill({
    basis: "last-request",
    model,
    setup: {
      systemMessage: system,
      tools: [tool("Read"), tool("Bash"), tool("search_issues")],
      environmentBlock: `<context name="environment">${CANARY}</context>`,
      taskListBlock: `<task_list>${CANARY}</task_list>`,
    },
    sent: history,
    all: history,
    servers: new Map([["search_issues", "tracker"]]),
    windowTokens: 100_000,
    compactAtTokens: 90_000,
    ...over,
  });
}
const section = (f: ContextFill, id: string) =>
  f.sections.find((s) => s.id === id)!;
const sum = (xs: { tokens: number }[]) => xs.reduce((n, x) => n + x.tokens, 0);

describe("buildContextFill", () => {
  it("splits the context into the IDE meter's categories", () => {
    const f = fill();
    expect(f.version).toBe(1);
    expect(f.sections.map((s) => s.id)).toEqual([
      "system",
      "tools",
      "rules",
      "context",
      "user",
      "assistant",
      "toolCalls",
      "toolResults",
      "terminal",
    ]);
    expect(section(f, "toolResults").tokens).toBe(
      count(words(400)) + count(words(5)),
    );
    expect(section(f, "terminal").tokens).toBe(count(words(50)));
    expect(
      section(f, "system")
        .parts.map((p) => p.label)
        .sort(),
    ).toEqual(["Act mode instructions", "Base prompt", "Environment"]);
    expect(section(f, "rules").parts.map((p) => p.id)).toEqual([
      "rules.user",
      "task-list",
    ]);
    expect(f.compactAtTokens).toBe(90_000);
    expect(f.freeTokens).toBe(100_000 - f.reservedTokens! - f.usedTokens);
  });

  it("holds names and counts, never message text, arguments or file names", () => {
    const json = JSON.stringify(fill());
    expect(json).not.toContain(CANARY);
    expect(json).toContain(UNKNOWN_TOOL);
  });

  it.each([undefined, 1.3, 0.8, 3])(
    "sections add up to the total and parts to their section (scale %s)",
    (scale) => {
      const plain = fill().estimatedTokens;
      const f = fill({
        reportedTokens: scale && Math.round(plain * scale),
      });
      expect(f.scaled).toBe(scale !== undefined);
      expect(Math.abs(sum(f.sections) - f.usedTokens)).toBeLessThanOrEqual(
        f.sections.length,
      );
      for (const s of f.sections) {
        if (s.parts.length) expect(sum(s.parts)).toBe(s.tokens);
        for (const p of s.parts) {
          if (p.tools) expect(sum(p.tools)).toBe(p.tokens);
        }
      }
    },
  );

  it("groups tools, with calls per tool over the whole session", () => {
    const f = fill({ all: [called("0", "Read", "old"), ...history] });
    const parts = section(f, "tools").parts;
    const files = parts.find((p) => p.id === "builtin.files")!;
    expect(files.callsThisSession).toBe(2);
    expect(files.tools).toEqual([
      { name: "Read", tokens: files.tokens, callsThisSession: 2 },
    ]);
    expect(parts.find((p) => p.id === "mcp:tracker")).toMatchObject({
      label: "MCP server tracker",
      callsThisSession: 0,
    });
  });

  it("lists five largest items and names a large MCP server", () => {
    const mcp = Array.from({ length: 60 }, (_, i) => tool(`op_${i}`, 20));
    const f = fill({
      setup: { systemMessage: system, tools: [tool("Read"), ...mcp] },
      servers: new Map(mcp.map((t) => [t.function.name, "warehouse"])),
    });
    expect(f.largest).toHaveLength(5);
    expect(f.largest[0].label).toBe("Tool definitions: MCP server warehouse");
    expect(f.largest[1]).toMatchObject({
      section: "toolResults",
      label: "Read result",
      turn: 1,
    });
  });

  it("counts from the newest summary on, the summary as its own section", () => {
    const summary: ChatHistoryItem = {
      ...user(summaryMessageText(words(20))),
      conversationSummary: words(20),
    };
    const f = fill({ sent: [...history, summary, user("after")], turnBase: 2 });
    expect(section(f, "summary").tokens).toBe(
      count(summaryMessageText(words(20))),
    );
    expect(section(f, "toolResults")).toBeUndefined();
    expect(section(f, "user").tokens).toBe(count("after"));
  });

  it("counts the turn reminder once per user message", () => {
    const f = fill({
      setup: { systemMessage: "", tools: [], turnTail: "Keep going now." },
      sent: [user("a"), reply("b"), user("c")],
    });
    expect(section(f, "rules").tokens).toBe(2 * count("Keep going now."));
  });

  it("adds what came after the provider's count at the same scale", () => {
    const covered = history.slice(0, 1);
    const before = fill({ sent: covered }).estimatedTokens;
    const all = fill().estimatedTokens;
    const f = fill({ covered, reportedTokens: Math.round(before * 1.5) });
    expect(f.usedTokens).toBeCloseTo(all * 1.5, -1);
  });

  it("counts reasoning only where the request sends it back", () => {
    const thought: ChatHistoryItem = {
      ...reply("ok"),
      reasoning: {
        active: false,
        text: words(10),
        startAt: 0,
        details: [
          { type: "reasoning.text", text: words(10), signature: "sig" },
        ],
      },
    };
    const sent = [user("a"), thought];
    expect(section(fill({ sent }), "reasoning")).toBeUndefined();
    const deepseek = { ...model, provider: "deepseek" } as ModelConfig;
    expect(section(fill({ sent, model: deepseek }), "reasoning").tokens).toBe(
      count(words(10)),
    );
    const claude = {
      ...model,
      provider: "anthropic",
      model: "claude-sonnet-4-5",
    } as ModelConfig;
    expect(
      section(fill({ sent, model: claude }), "reasoning").tokens,
    ).toBeGreaterThan(0);
  });

  it("counts a tool result kept as its own message", () => {
    const item = called("9", "Read", "");
    const sent: ChatHistoryItem[] = [
      user("a"),
      { message: item.message, contextItems: [] },
      {
        message: { role: "tool", content: words(10), toolCallId: "9" },
        contextItems: [],
      },
    ];
    expect(section(fill({ sent }), "toolResults").tokens).toBe(
      count(words(10)),
    );
  });

  it("describes an empty conversation as setup only", () => {
    const f = fill({ sent: [], all: [] });
    expect(f.sections.map((s) => s.id)).toEqual(["system", "tools", "rules"]);
  });
});

describe("helpers", () => {
  it("shareOut keeps the total", () => {
    expect(shareOut([1, 1, 1], 10).reduce((a, b) => a + b)).toBe(10);
    expect(shareOut([0, 0], 10)).toEqual([0, 0]);
  });

  it("every built-in tool has a group", () => {
    for (const name of BUILT_IN_TOOL_NAMES) {
      expect(toolGroupOf(name, new Map()).id).not.toBe("builtin.other");
    }
  });

  it("maps MCP tools by the names the model sees", () => {
    const map = mcpServersByTool([
      { name: "find", serverName: "one" },
      { name: "find", serverName: "two" },
      { name: "solo", serverName: "two" },
    ]);
    expect(map.get("one_find")).toBe("one");
    expect(map.get("two_find")).toBe("two");
    expect(map.get("solo")).toBe("two");
  });
});
