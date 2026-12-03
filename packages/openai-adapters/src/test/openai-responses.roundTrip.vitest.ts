import { describe, expect, it } from "vitest";

import type { ChatCompletionAssistantMessageParam } from "openai/resources/index.js";
import type { Response } from "openai/resources/responses/responses.js";

import {
  responseToChatCompletion,
  toResponsesInput,
} from "../apis/openaiResponses.js";

describe("tool round trip through the Responses adapter", () => {
  const reply = {
    id: "resp_rt",
    object: "response",
    status: "completed",
    model: "gpt-5-mini",
    created_at: 1710000001,
    error: null,
    incomplete_details: null,
    output: [
      {
        id: "rs_1",
        type: "reasoning",
        summary: [{ type: "summary_text", text: "Look the file up first." }],
      },
      {
        id: "fc_item_1",
        type: "function_call",
        call_id: "call_rt",
        name: "read_file",
        arguments: '{"path":"a.ts"}',
        status: "completed",
      },
    ],
  } as unknown as Response;

  function nextRequestInput() {
    const assistant = responseToChatCompletion(reply).choices[0].message;
    return toResponsesInput([
      { role: "user", content: "open a.ts" },
      assistant as ChatCompletionAssistantMessageParam,
      { role: "tool", tool_call_id: "call_rt", content: "file text" },
    ]) as any[];
  }

  it("answers a returned function_call with a function_call_output of the same call_id", () => {
    const items = nextRequestInput();
    const call = items.find((i) => i.type === "function_call");
    const output = items.find((i) => i.type === "function_call_output");
    expect(call.call_id).toBe("call_rt");
    expect(output.call_id).toBe("call_rt");
    expect(output.output).toBe("file text");
  });

  // Known gap (Q64): the chat-shaped history has no place for the reasoning
  // item, so `responseToChatCompletion` drops it and the next request goes out
  // without it. Vitest reports this test as failing the day the item is kept,
  // which is the signal to turn it into a plain `it`.
  it.fails(
    "returns the reasoning item that came with the function_call",
    () => {
      const items = nextRequestInput();
      expect(items.some((i) => i.type === "reasoning" && i.id === "rs_1")).toBe(
        true,
      );
    },
  );
});
