import { describe, expect, it } from "vitest";

import { GeminiApi } from "./Gemini.js";

async function* stream(chunks: any[]) {
  for (const c of chunks) yield c;
}

async function toolCalls(chunks: any[]) {
  const api = new GeminiApi({ provider: "gemini", apiKey: "k" } as any) as any;
  const out: any[] = [];
  for await (const c of api.processStreamResponse(
    stream(chunks),
    "gemini-2.5-pro",
  )) {
    out.push(...(c.choices?.[0]?.delta?.tool_calls ?? []));
  }
  return out;
}

const reply = (parts: any[]) => [
  { candidates: [{ content: { parts }, finishReason: "STOP" }] },
];

describe("Gemini adapter tool calls", () => {
  it("gives each call in a reply its own index", async () => {
    const calls = await toolCalls(
      reply([
        { functionCall: { id: "a", name: "read_file", args: { p: 1 } } },
        { functionCall: { id: "b", name: "read_file", args: { p: 2 } } },
      ]),
    );
    expect(calls.map((c) => c.index)).toEqual([0, 1]);
  });

  it("numbers calls across the chunks of one reply", async () => {
    const calls = await toolCalls([
      {
        candidates: [
          {
            content: {
              parts: [{ functionCall: { id: "a", name: "x", args: {} } }],
            },
          },
        ],
      },
      {
        candidates: [
          {
            content: {
              parts: [{ functionCall: { id: "b", name: "y", args: {} } }],
            },
            finishReason: "STOP",
          },
        ],
      },
    ]);
    expect(calls.map((c) => c.index)).toEqual([0, 1]);
  });

  it("does not forward a functionCall with no name", async () => {
    const calls = await toolCalls(
      reply([
        { functionCall: { args: { p: 1 } } },
        { functionCall: { name: "read_file", args: { p: 2 } } },
      ]),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].function.name).toBe("read_file");
    expect(calls[0].index).toBe(0);
  });
});
