import { ChatCompletionCreateParams } from "openai/resources/index";
import { describe, expect, it } from "vitest";

import Azure from "./llms/Azure";
import Deepseek from "./llms/Deepseek";
import OpenAI from "./llms/OpenAI";
import OpenRouter from "./llms/OpenRouter";

// K27: which requests go to the Responses path, and what the other providers'
// Chat Completions bodies carry.
const canUseResponses = (llm: object, model: string): boolean =>
  (llm as any).canUseOpenAIResponses({ model });

const toolBody = (model: string): ChatCompletionCreateParams => ({
  model,
  messages: [{ role: "user", content: "hi" }],
  tools: [
    {
      type: "function",
      function: { name: "t", description: "d", parameters: {} },
    },
  ],
});

describe("OpenAI models that go through the Responses API", () => {
  const openai = new OpenAI({ model: "gpt-5.4", apiKey: "k" });

  it("routes gpt-5 and later and the o-series on provider openai", () => {
    for (const m of ["gpt-5", "gpt-5.4", "gpt-5.4-mini", "o3", "o4-mini"]) {
      expect(canUseResponses(openai, m), m).toBe(true);
    }
  });

  it("keeps older models on Chat Completions", () => {
    for (const m of ["gpt-4o", "gpt-4.1", "gpt-4.5"]) {
      expect(canUseResponses(openai, m), m).toBe(false);
    }
  });

  it("honours useResponsesApi: false", () => {
    const off = new OpenAI({
      model: "gpt-5.4",
      apiKey: "k",
      useResponsesApi: false,
    });
    expect(canUseResponses(off, "gpt-5.4")).toBe(false);
  });

  it("never routes other providers, even for a gpt-5 model name", () => {
    const others = [
      new OpenRouter({ model: "x", apiKey: "k" }),
      new Azure({
        model: "gpt-5",
        apiKey: "k",
        apiBase: "https://a.example/",
      }),
      new Deepseek({ model: "deepseek-chat", apiKey: "k" }),
    ];
    for (const llm of others) {
      expect(canUseResponses(llm, "gpt-5"), llm.providerName).toBe(false);
    }
  });
});

describe("Chat Completions bodies with tools on other providers", () => {
  it("an OpenAI-compatible server gets no reasoning_effort from the toggle", () => {
    const compatible = new OpenAI({
      model: "gpt-5.4",
      apiKey: "k",
      apiBase: "http://localhost:8080/v1/",
    });
    for (const reasoning of [true, false]) {
      const body = compatible["modifyChatBody"](toolBody("gpt-5.4"), {
        model: "gpt-5.4",
        reasoning,
        reasoningBudgetTokens: 16384,
      });
      expect(body).not.toHaveProperty("reasoning_effort");
      expect(body.tools).toHaveLength(1);
    }
  });

  it("Azure gets no reasoning_effort from the toggle", () => {
    const azure = new Azure({
      model: "gpt-5",
      apiKey: "k",
      apiBase: "https://a.example/",
    });
    const body = azure["modifyChatBody"](toolBody("gpt-5"), {
      model: "gpt-5",
      reasoning: true,
    });
    expect(body).not.toHaveProperty("reasoning_effort");
  });
});
