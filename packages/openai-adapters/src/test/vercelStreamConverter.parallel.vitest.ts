import { describe, expect, test } from "vitest";

import {
  convertVercelStream,
  type VercelStreamPart,
} from "../vercelStreamConverter.js";

async function* parts(list: VercelStreamPart[]) {
  for (const p of list) yield p;
}

async function toolDeltas(list: VercelStreamPart[]) {
  const out: any[] = [];
  for await (const c of convertVercelStream(parts(list), { model: "m" })) {
    out.push(...(c.choices[0]?.delta?.tool_calls ?? []));
  }
  return out;
}

const sig = (s: string) => ({ google: { thoughtSignature: s } });

describe("convertVercelStream parallel tool calls", () => {
  test("each call has its own index, and its fragments and signature follow it", async () => {
    const out = await toolDeltas([
      { type: "tool-input-start", id: "a", toolName: "read_file" },
      { type: "tool-input-start", id: "b", toolName: "run_command" },
      { type: "tool-input-delta", id: "a", delta: '{"p":1}' },
      { type: "tool-input-delta", id: "b", delta: '{"c":2}' },
      {
        type: "tool-call",
        toolCallId: "b",
        toolName: "run_command",
        input: {},
        providerMetadata: sig("sig-b"),
      },
      {
        type: "tool-call",
        toolCallId: "a",
        toolName: "read_file",
        input: {},
        providerMetadata: sig("sig-a"),
      },
    ]);
    const starts = out.filter((t) => t.function?.name);
    expect(starts.map((t) => [t.id, t.index])).toEqual([
      ["a", 0],
      ["b", 1],
    ]);
    const args = out.filter((t) => t.function?.arguments);
    expect(args.map((t) => [t.function.arguments, t.index])).toEqual([
      ['{"p":1}', 0],
      ['{"c":2}', 1],
    ]);
    const signed = out.filter((t) => t.extra_content);
    expect(
      signed.map((t) => [t.extra_content.google.thought_signature, t.index]),
    ).toEqual([
      ["sig-b", 1],
      ["sig-a", 0],
    ]);
  });
});
