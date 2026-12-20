import { describe, expect, it } from "vitest";
import { BedrockApi } from "./Bedrock.js";
import {
  bedrockWantsTextBeforeToolResults,
  textBeforeToolResults,
} from "./bedrockHelpers.js";

const NOVA = "us.amazon.nova-lite-v1:0";

const result = (id: string) => ({
  toolResult: { toolUseId: id, content: [{ text: "ok" }] },
});

describe("textBeforeToolResults", () => {
  it("moves the text of a steer ahead of the tool result", () => {
    const messages = [
      { role: "user", content: [{ text: "read it" }] },
      { role: "assistant", content: [{ toolUse: { toolUseId: "a" } }] },
      { role: "user", content: [result("a"), { text: "also the last word" }] },
    ];
    const out = textBeforeToolResults(messages, NOVA);
    expect(out[2].content).toEqual([
      { text: "also the last word" },
      result("a"),
    ]);
    // The input is not changed
    expect(messages[2].content[0]).toEqual(result("a"));
  });

  it("keeps the results in order and a cache point with its text", () => {
    const out = textBeforeToolResults(
      [
        {
          role: "user",
          content: [
            result("a"),
            result("b"),
            { text: "steer" },
            { cachePoint: { type: "default" } },
          ],
        },
      ],
      NOVA,
    );
    expect(out[0].content).toEqual([
      { text: "steer" },
      { cachePoint: { type: "default" } },
      result("a"),
      result("b"),
    ]);
  });

  it("returns a message that is already in order as it is", () => {
    const messages = [
      { role: "user", content: [result("a"), result("b")] },
      { role: "user", content: [{ text: "hi" }, result("c")] },
      { role: "assistant", content: [{ text: "x" }] },
    ];
    const out = textBeforeToolResults(messages, NOVA);
    expect(out[0]).toBe(messages[0]);
    expect(out[1]).toBe(messages[1]);
    expect(out[2]).toBe(messages[2]);
  });

  it("leaves the other models alone", () => {
    const messages = [
      { role: "user", content: [result("a"), { text: "steer" }] },
    ];
    for (const model of [
      "us.anthropic.claude-haiku-4-5-20251001-v1:0",
      "qwen.qwen3-coder-30b-a3b-v1:0",
      "us.amazon.nova-2-lite-v1:0",
    ]) {
      expect(textBeforeToolResults(messages, model)).toBe(messages);
    }
    expect(bedrockWantsTextBeforeToolResults(NOVA)).toBe(true);
  });
});

describe("BedrockApi puts the steer ahead of the tool result for Nova", () => {
  const tool = {
    type: "function",
    function: { name: "read_file", description: "Read", parameters: {} },
  };
  const call = (id: string) => ({
    id,
    type: "function",
    function: { name: "read_file", arguments: '{"path":"a.ts"}' },
  });
  const convert = (model: string, messages: any[]) =>
    (
      new BedrockApi({ provider: "bedrock", env: {} } as any) as any
    )._convertBody({ model, messages, tools: [tool] }).messages;
  const steer = [
    { role: "user", content: "read a.ts" },
    { role: "assistant", content: null, tool_calls: [call("t1")] },
    { role: "tool", content: "export {}", tool_call_id: "t1" },
    { role: "user", content: "and the last word" },
  ];
  const kinds = (message: any) =>
    message.content.map((b: any) => Object.keys(b)[0]);

  it("a steer after a tool result", () => {
    expect(kinds(convert(NOVA, steer)[2])).toEqual(["text", "toolResult"]);
  });

  it("a steer after one result and one stopped call", () => {
    const parallel = [
      { role: "user", content: "read both" },
      {
        role: "assistant",
        content: "Reading both.",
        tool_calls: [call("p1"), call("p2")],
      },
      { role: "tool", content: "export {}", tool_call_id: "p1" },
      { role: "tool", content: "cancelled", tool_call_id: "p2" },
      { role: "user", content: "and the last word" },
    ];
    expect(kinds(convert(NOVA, parallel)[2])).toEqual([
      "text",
      "toolResult",
      "toolResult",
    ]);
  });

  it("Claude keeps the tool result first", () => {
    expect(
      kinds(convert("us.anthropic.claude-haiku-4-5-20251001-v1:0", steer)[2]),
    ).toEqual(["toolResult", "text"]);
  });
});
