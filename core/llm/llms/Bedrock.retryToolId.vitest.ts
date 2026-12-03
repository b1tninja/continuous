import { describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("@aws-sdk/client-bedrock-runtime", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BedrockRuntimeClient: vi.fn().mockImplementation(function () {
    return { send, middlewareStack: { add: vi.fn() } };
  }),
  ConverseStreamCommand: vi.fn().mockImplementation(function (input: any) {
    return { input };
  }),
  ConverseCommand: vi.fn().mockImplementation(function (input: any) {
    return { input };
  }),
}));

import Bedrock from "./Bedrock";

/**
 * Q47: when a streamed toolUse block has input that is not JSON, the turn is
 * retried through Converse before anything went out. The call the caller gets
 * (and so the id the history and the tool result use) must be the retry's, and
 * nothing of the abandoned streamed attempt may leak: no id, no partial delta.
 */
const MODEL = "qwen.qwen3-coder-30b-a3b-v1:0";

const readTool = {
  type: "function" as const,
  displayTitle: "Read",
  wouldLikeTo: "read",
  isCurrently: "reading",
  hasAlready: "read",
  readonly: true,
  group: "t",
  function: {
    name: "Read",
    description: "read a file",
    parameters: {
      type: "object",
      properties: { filepath: { type: "string" } },
      required: ["filepath"],
    },
  },
};

async function collect(model: string) {
  const llm = new Bedrock({
    apiKey: "k",
    model,
    region: "us-east-1",
    capabilities: { tools: true },
  } as any);
  const out: any[] = [];
  for await (const m of llm.streamChat(
    [{ role: "user", content: "read a.txt" }],
    new AbortController().signal,
    { tools: [readTool] } as any,
  )) {
    out.push(m);
  }
  return out;
}

describe("Bedrock: the Converse retry of a broken streamed tool input", () => {
  it("returns the retry's tool call id and nothing of the streamed attempt", async () => {
    send.mockReset();
    send.mockResolvedValueOnce({
      $metadata: { requestId: "r1" },
      stream: (async function* () {
        yield {
          contentBlockStart: {
            contentBlockIndex: 0,
            start: { toolUse: { toolUseId: "streamed-id", name: "Read" } },
          },
        };
        // the opening `{"` is missing, as Qwen3 models were seen to do
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { toolUse: { input: 'filepath": "PARTIAL.txt"}' } },
          },
        };
        yield { contentBlockStop: { contentBlockIndex: 0 } };
        yield { messageStop: { stopReason: "tool_use" } };
      })(),
    });
    send.mockResolvedValueOnce({
      $metadata: { requestId: "r2" },
      output: {
        message: {
          role: "assistant",
          content: [
            {
              toolUse: {
                toolUseId: "retry-id",
                name: "Read",
                input: { filepath: "a.txt" },
              },
            },
          ],
        },
      },
      stopReason: "tool_use",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    });

    const out = await collect(`${MODEL}-retry-id`);

    expect(send).toHaveBeenCalledTimes(2);
    const calls = out.flatMap((m) => m.toolCalls ?? []);
    expect(calls).toHaveLength(1);
    expect(calls[0].id).toBe("retry-id");
    expect(JSON.parse(calls[0].function.arguments)).toEqual({
      filepath: "a.txt",
    });
    const everything = JSON.stringify(out);
    expect(everything).not.toContain("streamed-id");
    expect(everything).not.toContain("PARTIAL");
  });
});
