import { describe, expect, it, vi } from "vitest";

import { ChatMessage } from "..";
import { toChatMessage, toResponsesInput } from "./openaiTypeConverters";
import { ReplyToolCalls, resetReportedToolCalls } from "./toolArguments";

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
  it("marks arguments that were cut off, the same way every time", () => {
    const [chat, responses] = sent('{"filepath": "a.py", "contents": "def f(');
    expect(JSON.parse(chat)._parse_error).toMatch(
      /^arguments were not valid JSON \(position \d+ of 40\)$/,
    );
    expect(responses).toBe(chat);
  });

  it("warns once per call and keeps the arguments out of the log", () => {
    resetReportedToolCalls();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sent('{"contents": "secret-value');
    sent('{"contents": "secret-value');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("[tool-args-parse-error] history");
    expect(warn.mock.calls[0][0]).toContain("tool=create_new_file call=call_1");
    expect(warn.mock.calls[0][0]).not.toContain("secret-value");
    warn.mockRestore();
  });

  it("says why a reply with a cut-off call ended", () => {
    resetReportedToolCalls();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = new ReplyToolCalls();
    calls.add([
      { index: 0, id: "c9", function: { name: "edit", arguments: '{"a": ' } },
    ]);
    calls.add([{ index: 0, function: { arguments: '"b' } }]);
    calls.add([
      { index: 1, id: "ok", function: { name: "ls", arguments: "{}" } },
    ]);
    calls.report("m", "length");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(
      "tool=edit call=c9 model=m stop=length",
    );
    warn.mockRestore();
  });

  it("leaves complete arguments byte for byte", () => {
    const args = '{ "filepath": "a.py",\n  "contents": "x" }';
    expect(sent(args)).toEqual([args, args]);
  });
});
