import { describe, expect, it } from "vitest";

import { geminiFinishReason } from "../util/gemini-types.js";
import { GeminiApi } from "./Gemini.js";
import { geminiResponseToChatCompletion } from "./vertexNonStream.js";

const api = () =>
  new GeminiApi({ provider: "gemini", apiKey: "k" } as any) as any;

async function* stream(chunks: any[]) {
  for (const c of chunks) yield c;
}

async function chunksOf(input: any[]) {
  const out: any[] = [];
  for await (const c of api().processStreamResponse(
    stream(input),
    "gemini-2.5-pro",
  )) {
    out.push(c);
  }
  return out;
}

const usageMetadata = {
  promptTokenCount: 10,
  candidatesTokenCount: 2,
  totalTokenCount: 12,
};

describe("geminiFinishReason", () => {
  it.each([
    ["STOP", "stop"],
    ["MAX_TOKENS", "length"],
    ["SAFETY", "content_filter"],
    ["RECITATION", "content_filter"],
    ["BLOCKLIST", "content_filter"],
    ["PROHIBITED_CONTENT", "content_filter"],
    ["SPII", "content_filter"],
    ["IMAGE_SAFETY", "content_filter"],
    ["OTHER", "stop"],
    ["MALFORMED_FUNCTION_CALL", "stop"],
    ["FINISH_REASON_UNSPECIFIED", "stop"],
    [undefined, "stop"],
  ])("%s is %s", (gemini, openai) => {
    expect(geminiFinishReason(gemini)).toBe(openai);
  });
});

describe("the finish reason of a streamed Gemini reply", () => {
  it("is on the chunk that carries the usage", async () => {
    const chunks = await chunksOf([
      { candidates: [{ content: { parts: [{ text: "par" }] } }] },
      {
        candidates: [
          { content: { parts: [{ text: "t" }] }, finishReason: "MAX_TOKENS" },
        ],
        usageMetadata,
      },
    ]);
    const last = chunks.at(-1);
    expect(last.choices[0].finish_reason).toBe("length");
    expect(last.choices[0].delta).toEqual({});
    expect(last.usage).toMatchObject({
      prompt_tokens: 10,
      completion_tokens: 2,
    });
    // one closing chunk, not a second one for the usage
    expect(chunks.filter((c) => c.usage)).toHaveLength(1);
  });

  it("says a reply with no content was filtered", async () => {
    const chunks = await chunksOf([
      { candidates: [{ finishReason: "SAFETY" }], usageMetadata },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].choices[0].finish_reason).toBe("content_filter");
    expect(chunks[0].usage).toMatchObject({ prompt_tokens: 10 });
  });

  it("is sent even when Gemini reported no usage", async () => {
    const chunks = await chunksOf([
      {
        candidates: [
          { content: { parts: [{ text: "hi" }] }, finishReason: "STOP" },
        ],
      },
    ]);
    expect(chunks.at(-1).choices[0].finish_reason).toBe("stop");
    expect(chunks.at(-1).usage).toBeUndefined();
  });

  it("keeps the plain usage chunk when there is no finish reason", async () => {
    const chunks = await chunksOf([{ usageMetadata }]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].choices).toEqual([]);
    expect(chunks[0].usage).toMatchObject({ prompt_tokens: 10 });
  });
});

describe("the finish reason of a Gemini reply that is not streamed", () => {
  async function nonStream(input: any[]) {
    const gemini = api();
    gemini.chatCompletionStream = () =>
      gemini.processStreamResponse(stream(input), "gemini-2.5-pro");
    return gemini.chatCompletionNonStream(
      { model: "gemini-2.5-pro", messages: [] },
      new AbortController().signal,
    );
  }

  it("is the reason the stream ended with, not always stop", async () => {
    const result = await nonStream([
      {
        candidates: [
          { content: { parts: [{ text: "par" }] }, finishReason: "MAX_TOKENS" },
        ],
        usageMetadata,
      },
    ]);
    expect(result.choices[0].finish_reason).toBe("length");
    expect(result.choices[0].message.content).toBe("par");
    expect(result.usage).toMatchObject({ prompt_tokens: 10 });
  });

  it("is stop for an ordinary reply", async () => {
    const result = await nonStream([
      {
        candidates: [
          { content: { parts: [{ text: "hi" }] }, finishReason: "STOP" },
        ],
        usageMetadata,
      },
    ]);
    expect(result.choices[0].finish_reason).toBe("stop");
  });
});

describe("the finish reason of a Vertex Gemini reply that is not streamed", () => {
  it("is length or content_filter when Gemini says so", () => {
    expect(
      geminiResponseToChatCompletion(
        {
          candidates: [
            {
              content: { parts: [{ text: "par" }] },
              finishReason: "MAX_TOKENS",
            },
          ],
        },
        "gemini-2.5-pro",
      ).choices[0].finish_reason,
    ).toBe("length");
    expect(
      geminiResponseToChatCompletion(
        { candidates: [{ finishReason: "SAFETY" }] },
        "gemini-2.5-pro",
      ).choices[0].finish_reason,
    ).toBe("content_filter");
  });

  it("stays tool_calls for a reply that called a tool, and stop otherwise", () => {
    expect(
      geminiResponseToChatCompletion(
        {
          candidates: [
            {
              content: {
                parts: [{ functionCall: { name: "read_file", args: {} } }],
              },
              finishReason: "STOP",
            },
          ],
        },
        "gemini-2.5-pro",
      ).choices[0].finish_reason,
    ).toBe("tool_calls");
    expect(
      geminiResponseToChatCompletion(
        {
          candidates: [
            { content: { parts: [{ text: "hi" }] }, finishReason: "STOP" },
          ],
        },
        "gemini-2.5-pro",
      ).choices[0].finish_reason,
    ).toBe("stop");
  });
});
