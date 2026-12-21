import { describe, expect, it } from "vitest";

import type { ToolCall } from "../tools/types.js";

import {
  preprocessStreamedToolCalls,
  processToolCallDelta,
  withoutPhantomToolCalls,
} from "./streamChatResponse.helpers.js";

/** The calls a stream of deltas assembles into. */
function assemble(deltas: unknown[]): ToolCall[] {
  const calls = new Map<string, ToolCall>();
  const indexToId = new Map<number, string>();
  for (const delta of deltas) processToolCallDelta(delta, calls, indexToId);
  return [...calls.values()];
}

describe("streamed tool calls that used to lose their name (CLI)", () => {
  it("a first delta with no index, then fragments with one, is one call", () => {
    const calls = assemble([
      { id: "A", function: { name: "Read", arguments: "" } },
      { index: 0, function: { arguments: '{"filepath":' } },
      { index: 0, function: { arguments: '"a.ts"}' } },
    ]);
    expect(calls.map((c) => [c.id, c.name, c.arguments])).toEqual([
      ["A", "Read", { filepath: "a.ts" }],
    ]);
  });

  it("a call made before its id came takes the provider's id", () => {
    const calls = assemble([
      { index: 0, function: { name: "Read", arguments: "" } },
      {
        index: 0,
        id: "call_real",
        function: { arguments: '{"filepath":"a"}' },
      },
    ]);
    expect(calls.map((c) => [c.id, c.name])).toEqual([["call_real", "Read"]]);
  });

  it("a new id on every delta of one call is still one call", () => {
    const calls = assemble([
      { id: "x1", index: 0, function: { name: "Read", arguments: "" } },
      { id: "x2", index: 0, function: { arguments: '{"filepath":' } },
      { id: "x3", index: 0, function: { arguments: '"a"}' } },
    ]);
    expect(calls.map((c) => [c.id, c.name, c.arguments])).toEqual([
      ["x1", "Read", { filepath: "a" }],
    ]);
  });

  it("drops a call with neither name nor arguments, keeps one with arguments", () => {
    const calls = assemble([
      { id: "A", index: 0, function: { name: "Read", arguments: "{}" } },
      { id: "B", index: 1, function: { name: "", arguments: "" } },
      { id: "C", index: 2, function: { arguments: '{"x":1}' } },
    ]);
    expect(withoutPhantomToolCalls(calls).map((c) => c.id)).toEqual(["A", "C"]);
  });

  it("answers a call with no name with the keys it carried, and runs nothing", async () => {
    const [call] = assemble([
      { id: "C", index: 0, function: { arguments: '{"filepath":"a.ts"}' } },
    ]);
    const { preprocessedCalls, errorChatEntries } =
      await preprocessStreamedToolCalls(true, [call]);
    expect(preprocessedCalls).toEqual([]);
    expect(errorChatEntries).toEqual([
      {
        role: "tool",
        tool_call_id: "C",
        content:
          "This tool call arrived without a tool name, so nothing ran. It carried arguments with the keys filepath, which do not say which tool they are for. Send them again in a call that also sets the tool's name.",
      },
    ]);
  });
});
