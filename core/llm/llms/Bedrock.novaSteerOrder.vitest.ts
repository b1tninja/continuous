import { describe, expect, it } from "vitest";
import Bedrock from "./Bedrock";

const tool: any = {
  type: "function",
  displayTitle: "Read file",
  readonly: true,
  group: "test",
  function: {
    name: "read_file",
    description: "Read a file in the workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
};

const call = (id: string, path = "README.md") => ({
  id,
  type: "function" as const,
  function: { name: "read_file", arguments: JSON.stringify({ path }) },
});

const steer: any[] = [
  { role: "user", content: "Read README.md, then tell me its first word." },
  { role: "assistant", content: "", toolCalls: [call("tooluse_a1")] },
  { role: "tool", toolCallId: "tooluse_a1", content: "Hello. Goodbye." },
  { role: "user", content: "Also its last word, in one line." },
];

function lastUserBlocks(model: string, cache = false): string[] {
  const llm: any = new Bedrock({
    model,
    region: "us-east-1",
    capabilities: { tools: true },
    ...(cache
      ? { cacheBehavior: { cacheConversation: true, cacheSystemMessage: true } }
      : {}),
  } as any);
  const input = llm._generateConverseInput(steer, {
    model,
    tools: [tool],
    maxTokens: 300,
    stream: true,
  });
  const last = input.messages[input.messages.length - 1];
  return last.content.map((b: any) => Object.keys(b)[0]);
}

// Nova Lite ended its turn after one <thinking> line, with no answer, in 4 of
// 10 live requests for this shape with the tool result first and 0 of 10 with
// the text first (2026-12-20)
describe("Bedrock: the steer after a tool result", () => {
  it("goes ahead of the tool result for Nova Lite", () => {
    expect(lastUserBlocks("us.amazon.nova-lite-v1:0")).toEqual([
      "text",
      "toolResult",
    ]);
  });

  it("keeps its cache point right after the text", () => {
    expect(lastUserBlocks("us.amazon.nova-lite-v1:0", true)).toEqual([
      "text",
      "cachePoint",
      "toolResult",
    ]);
  });

  it("stays after the tool result for Claude", () => {
    expect(
      lastUserBlocks("us.anthropic.claude-haiku-4-5-20251001-v1:0"),
    ).toEqual(["toolResult", "text"]);
  });
});
