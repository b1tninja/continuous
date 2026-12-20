import { describe, expect, it } from "vitest";
import { SystemMessageToolCodeblocksFramework } from ".";
import { ChatMessage, PromptLog, Tool } from "../../..";
import { readFileTool } from "../../definitions/readFile";
import { runTerminalCommandTool } from "../../definitions/runTerminalCommand";
import { matchStreamedToolCall } from "../../streamedToolCalls";
import { generateToolsSystemMessage } from "../buildToolsSystemMessage";
import { interceptSystemToolCalls } from "../interceptSystemToolCalls";

/**
 * What the system message teaches a model that has no native tool calling,
 * checked against what the parser reads. The two must agree: the tool
 * definitions repeat once per tool, so a keyword in them that is also a call
 * keyword is taught hundreds of times (Qwen3 Coder and Nova Lite on Bedrock
 * wrote TOOL_ARG: in calls), and a rule the parser does not have makes a model
 * call fewer tools than it was asked to (Claude Haiku and GPT-OSS cited "ONE
 * tool at a time").
 */

const framework = new SystemMessageToolCodeblocksFramework();

const SHARED = {
  displayTitle: "x",
  group: "x",
  readonly: true,
  type: "function" as const,
};

const TOOLS: Tool[] = [
  readFileTool,
  runTerminalCommandTool,
  {
    ...SHARED,
    function: {
      name: "edit",
      description: "Edit a file.\nSecond line of the description.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "The file.\nSecond line." },
          count: { type: "number" },
          edits: { type: "array", description: "A list of edits" },
        },
        required: ["path"],
      },
    },
  },
];

const CALL_KEYWORDS = /TOOL_NAME:|BEGIN_ARG|END_ARG|TOOL_ARG|TOOL_DESCRIPTION/i;

/** Every tool_definition block of a system message, with its fences. */
function definitionBlocks(text: string): string[] {
  return [...text.matchAll(/```tool_definition\n[\s\S]*?\n```/g)].map(
    (m) => m[0],
  );
}

async function callsOf(reply: string, tools: Tool[] = TOOLS) {
  async function* stream(): AsyncGenerator<
    ChatMessage[],
    PromptLog | undefined
  > {
    yield [{ role: "assistant", content: reply }];
    return undefined;
  }
  const calls: { name: string; args: string }[] = [];
  const raw: { id: string; index?: number; name: string; args: string }[] = [];
  for await (const group of interceptSystemToolCalls(
    stream(),
    new AbortController(),
    framework,
    tools,
  )) {
    for (const message of group) {
      if (message.role !== "assistant") continue;
      for (const delta of message.toolCalls ?? []) {
        const { at } = matchStreamedToolCall(delta, raw);
        if (at < 0) {
          raw.push({
            id: delta.id ?? "",
            index: delta.index,
            name: delta.function?.name ?? "",
            args: delta.function?.arguments ?? "",
          });
        } else {
          raw[at].name += delta.function?.name ?? "";
          raw[at].args += delta.function?.arguments ?? "";
        }
      }
    }
  }
  for (const c of raw) calls.push({ name: c.name, args: c.args });
  return calls.map((c) => ({ name: c.name, args: JSON.parse(c.args || "{}") }));
}

describe("tool definitions in the text tools system message", () => {
  it("share no keyword with a call", () => {
    const message = generateToolsSystemMessage(TOOLS, framework);
    const blocks = definitionBlocks(message);
    // The tool with no call example of its own, and the worked example's
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks.some((b) => b.includes("\nedit\n"))).toBe(true);
    for (const block of blocks) {
      expect(block).not.toMatch(CALL_KEYWORDS);
    }
    for (const tool of TOOLS) {
      expect(framework.toolToSystemToolDefinition(tool)).not.toMatch(
        CALL_KEYWORDS,
      );
    }
  });

  it("show a tool as its name, description and one line per parameter", () => {
    const definition = framework.toolToSystemToolDefinition(TOOLS[2]);
    expect(definition).toBe(
      [
        "```tool_definition",
        "edit",
        "Edit a file.",
        "Second line of the description.",
        "- path (string, required): The file.",
        "  Second line.",
        "- count (number, optional)",
        "- edits (array, optional): A list of edits",
        "```",
      ].join("\n"),
    );
  });

  it("do not grow with the number of parameters beyond their own text", () => {
    // The old form spent a keyword and an end tag per parameter
    const one = framework.toolToSystemToolDefinition(TOOLS[2]);
    expect(one.split("\n").length).toBe(9);
  });

  it("the worked example's call is the call its definition describes, and the parser reads it", async () => {
    const message = generateToolsSystemMessage(TOOLS, framework);
    expect(message).toContain(framework.exampleDynamicToolDefinition);
    expect(message).toContain(framework.exampleDynamicToolCall);
    const exampleTool: Tool = {
      ...SHARED,
      function: {
        name: "example_tool",
        description: "",
        parameters: {
          type: "object",
          properties: {
            arg_1: { type: "string" },
            arg_2: { type: "number" },
          },
          required: ["arg_1"],
        },
      },
    };
    // The definition names the tool and the parameters the call uses
    const definition = framework.exampleDynamicToolDefinition;
    expect(definition).toContain("example_tool");
    expect(definition).toContain("- arg_1 (string, required)");
    expect(definition).toContain("- arg_2 (number, optional)");
    expect(
      await callsOf(framework.exampleDynamicToolCall, [exampleTool]),
    ).toEqual([
      {
        name: "example_tool",
        args: { arg_1: "The value\nof arg 1", arg_2: 3 },
      },
    ]);
  });
});

describe("the rule about several calls in one reply", () => {
  it("says several calls may be written in one reply, and not that only one may", () => {
    const message = generateToolsSystemMessage(TOOLS, framework);
    expect(message).toMatch(/call several tools in one reply/i);
    expect(message).not.toMatch(/only call ONE tool/i);
    expect(message).not.toMatch(/one tool at a time/i);
  });

  it("is true: two fenced calls in one reply both become calls, in order", async () => {
    const reply = [
      "I will read both.",
      "```tool",
      "TOOL_NAME: read_file",
      "BEGIN_ARG: filepath",
      "a.ts",
      "END_ARG",
      "```",
      "```tool",
      "TOOL_NAME: read_file",
      "BEGIN_ARG: filepath",
      "b.ts",
      "END_ARG",
      "```",
      "",
    ].join("\n");
    expect(await callsOf(reply)).toEqual([
      { name: "read_file", args: { filepath: "a.ts" } },
      { name: "read_file", args: { filepath: "b.ts" } },
    ]);
  });

  it("reads calls with text between them", async () => {
    const reply = [
      "```tool",
      "TOOL_NAME: read_file",
      "BEGIN_ARG: filepath",
      "a.ts",
      "END_ARG",
      "```",
      "and then",
      "```tool",
      "TOOL_NAME: run_terminal_command",
      "BEGIN_ARG: command",
      "ls",
      "END_ARG",
      "```",
      "",
    ].join("\n");
    const calls = await callsOf(reply);
    expect(calls.map((c) => c.name)).toEqual([
      "read_file",
      "run_terminal_command",
    ]);
  });
});

describe("where a fence may start", () => {
  it("reads a call whose fence follows text on the same line", async () => {
    const reply =
      "Reading it now: ```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\na.ts\nEND_ARG\n```\n";
    expect(await callsOf(reply)).toEqual([
      { name: "read_file", args: { filepath: "a.ts" } },
    ]);
  });
});
