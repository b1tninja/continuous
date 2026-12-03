import { describe, expect, it } from "vitest";

import { GeminiApi } from "./Gemini.js";

const api = () =>
  new GeminiApi({ provider: "gemini", apiKey: "k" } as any) as any;

async function* stream(chunks: any[]) {
  for (const c of chunks) yield c;
}

async function collect(chunks: any[]) {
  const out: any[] = [];
  for await (const c of api().processStreamResponse(
    stream(chunks),
    "gemini-3-pro-preview",
  )) {
    out.push(c);
  }
  return out;
}

const toolCallOf = (chunks: any[]) =>
  chunks
    .flatMap((c) => c.choices?.[0]?.delta?.tool_calls ?? [])
    .find((t) => t?.function?.name);

const signedReply = (sig: string) => [
  {
    candidates: [
      {
        content: {
          parts: [
            {
              functionCall: { id: "fc-1", name: "read_file", args: { p: 1 } },
              thoughtSignature: sig,
            },
          ],
        },
        finishReason: "STOP",
      },
    ],
  },
];

const modelParts = (calls: any[]) =>
  api()
    ._convertBody(
      {
        model: "gemini-3-pro-preview",
        messages: [
          { role: "user", content: "go" },
          { role: "assistant", content: "", tool_calls: calls },
        ],
      },
      false,
      true,
    )
    .contents.find((c: any) => c.role === "model").parts;

describe("Gemini signed function calls on the adapters path", () => {
  it("carries the signature of a streamed function call in extra_content", async () => {
    const call = toolCallOf(await collect(signedReply("SIG-A")));
    expect(call.id).toBe("fc-1");
    expect(call.function.arguments).toBe('{"p":1}');
    expect(call.extra_content.google.thought_signature).toBe("SIG-A");
  });

  it("sends the same signature back on the call in the next request", async () => {
    const call = toolCallOf(await collect(signedReply("SIG-A")));
    const parts = modelParts([call]);
    expect(parts[0].functionCall.name).toBe("read_file");
    expect(parts[0].thoughtSignature).toBe("SIG-A");
  });

  it("signs the first parallel call only, and uses the documented placeholder when none was recorded", () => {
    const mk = (id: string, sig?: string) => ({
      id,
      type: "function",
      function: { name: "f", arguments: "{}" },
      ...(sig && { extra_content: { google: { thought_signature: sig } } }),
    });

    const signed = modelParts([mk("a", "S1"), mk("b", "S2")]);
    expect(signed[0].thoughtSignature).toBe("S1");
    expect(signed[1]).not.toHaveProperty("thoughtSignature");

    const unsigned = modelParts([mk("a")]);
    expect(unsigned[0].thoughtSignature).toBe(
      "skip_thought_signature_validator",
    );
  });
});
