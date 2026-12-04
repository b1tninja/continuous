import { describe, expect, it } from "vitest";

import LMStudio from "./LMStudio";
import OpenAI from "./OpenAI";

const route = (llm: object, model: string): boolean =>
  (llm as any).canUseOpenAIResponses({ model });

describe("which requests go through the Responses endpoint (K27)", () => {
  it.each(["gpt-5", "gpt-5.4", "gpt-5.4-mini", "gpt-6", "o3", "o4-mini"])(
    "provider openai sends %s through Responses",
    (model) => {
      expect(route(new OpenAI({ model, apiKey: "k" }), model)).toBe(true);
    },
  );

  it.each(["gpt-4.1", "gpt-4o", "gpt-4.5"])(
    "provider openai keeps %s on Chat Completions",
    (model) => {
      expect(route(new OpenAI({ model, apiKey: "k" }), model)).toBe(false);
    },
  );

  it("useResponsesApi: false keeps a gpt-5 model on Chat Completions", () => {
    const llm = new OpenAI({
      model: "gpt-5.4",
      apiKey: "k",
      useResponsesApi: false,
    });
    expect(route(llm, "gpt-5.4")).toBe(false);
  });

  it("another provider on the same class never uses Responses", () => {
    const llm = new LMStudio({ model: "gpt-5.4" });
    expect(route(llm, "gpt-5.4")).toBe(false);
  });
});

describe("the Chat Completions body of another provider (K27)", () => {
  it("carries no reasoning_effort for a gpt-5.4 model on a non-OpenAI address", () => {
    const llm = new OpenAI({
      model: "gpt-5.4",
      apiBase: "http://127.0.0.1:9400/v1/",
      apiKey: "k",
    });
    const body = (llm as any).modifyChatBody(
      {
        model: "gpt-5.4",
        messages: [{ role: "user", content: "hi" }],
        tools: [{ type: "function", function: { name: "t", parameters: {} } }],
      },
      { model: "gpt-5.4", reasoning: true, reasoningBudgetTokens: 8192 },
    );
    expect(body.reasoning_effort).toBeUndefined();
  });
});
