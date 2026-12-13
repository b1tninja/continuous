import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import { buildReasoningCompletionOptions } from "./buildChatRequest";

const local = (model: string): ModelDescription => ({
  title: model,
  model,
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8080/v1/",
});

describe("thinking a model has no controls for (issue #1072)", () => {
  it("is not turned off on a local server, so its template decides", () => {
    expect(
      buildReasoningCompletionOptions({}, false, local("my-finetune-v2")),
    ).toEqual({});
  });

  it("is still turned off where it was before: a hosted API, or a model with controls", () => {
    expect(
      buildReasoningCompletionOptions({}, false, {
        ...local("my-finetune-v2"),
        apiBase: "https://api.example.com/v1/",
      }),
    ).toEqual({ reasoning: false });
    // The person chose off for a model with the controls
    expect(
      buildReasoningCompletionOptions({}, false, local("Qwen3.8-Flash-Next")),
    ).toEqual({ reasoning: false });
    expect(
      buildReasoningCompletionOptions({}, true, local("Qwen3.8-Flash-Next")),
    ).toEqual({ reasoning: true, reasoningBudgetTokens: 2048 });
  });
});
