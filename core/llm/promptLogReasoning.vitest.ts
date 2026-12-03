import { describe, expect, it } from "vitest";

import type { ChatMessage, PromptLog } from "../index.js";

import { BaseLLM } from "./index.js";

class EchoLLM extends BaseLLM {
  static providerName = "anthropic";
  protected async *_streamChat(): AsyncGenerator<ChatMessage> {
    yield { role: "assistant", content: "ok" };
  }
}

/** The prompt log streamChat returns when its generator finishes (ROADMAP M7). */
async function logFor(
  reasoning: { reasoning?: boolean; reasoningBudgetTokens?: number },
  title = "Haiku",
): Promise<PromptLog> {
  const llm = new EchoLLM({
    model: "claude-haiku-4-5",
    title,
    contextLength: 200_000,
  });
  const gen = llm.streamChat(
    [{ role: "user", content: "hi" }],
    new AbortController().signal,
    { model: "claude-haiku-4-5", ...reasoning },
  );
  let next = await gen.next();
  while (!next.done) next = await gen.next();
  return next.value;
}

describe("the prompt log of a turn records the reasoning it asked for", () => {
  it("keeps the budget of an effort", async () => {
    const log = await logFor({ reasoning: true, reasoningBudgetTokens: 16384 });
    expect(log.modelTitle).toBe("Haiku");
    expect(log.reasoning).toEqual({ enabled: true, budgetTokens: 16384 });
  });

  it("records off as off", async () => {
    expect((await logFor({ reasoning: false })).reasoning).toEqual({
      enabled: false,
    });
  });

  it("records nothing when the request left the model's own setting", async () => {
    expect("reasoning" in (await logFor({}))).toBe(false);
  });
});
