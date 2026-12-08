import { describe, expect, it } from "vitest";

import { ChatMessage } from "..";
import { toChatMessage, toResponsesInput } from "./openaiTypeConverters";

const history = (args: string): ChatMessage[] => [
  { role: "user", content: "write it" },
  {
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id: "call_1",
        type: "function",
        function: { name: "create_new_file", arguments: args },
      },
    ],
  },
  { role: "tool", toolCallId: "call_1", content: "failed" },
];

const sent = (args: string) => [
  (toChatMessage(history(args)[1], { model: "m" }) as any).tool_calls[0]
    .function.arguments,
  (toResponsesInput(history(args)) as any[]).find(
    (item) => item.type === "function_call",
  ).arguments,
];

describe("arguments of a past tool call, sent again", () => {
  it("replaces arguments that were cut off", () => {
    expect(sent('{"filepath": "a.py", "contents": "def f(')).toEqual([
      "{}",
      "{}",
    ]);
  });

  it("leaves complete arguments byte for byte", () => {
    const args = '{ "filepath": "a.py",\n  "contents": "x" }';
    expect(sent(args)).toEqual([args, args]);
  });
});
