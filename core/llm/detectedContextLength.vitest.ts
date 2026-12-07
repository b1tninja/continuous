import { describe, expect, it } from "vitest";
import Anthropic from "./llms/Anthropic";
import OpenAI from "./llms/OpenAI";

describe("detectedContextLength", () => {
  it("is the published window, whatever the config set", () => {
    const own = new Anthropic({
      model: "claude-sonnet-4-6",
      apiKey: "k",
      contextLength: 200_000,
    });
    expect(own.contextLength).toBe(200_000);
    expect(own.contextLengthSource).toBe("config");
    expect(own.detectedContextLength).toBe(1_000_000);
  });

  it("matches the window when the config sets none", () => {
    const plain = new Anthropic({ model: "claude-sonnet-4-6", apiKey: "k" });
    expect(plain.contextLengthSource).toBe("published");
    expect(plain.detectedContextLength).toBe(plain.contextLength);
  });

  it("is undefined for a model nobody published a window for", () => {
    const llm = new OpenAI({
      model: "some-unpublished-model-xyz",
      apiKey: "k",
      apiBase: "http://127.0.0.1:9/v1",
      contextLength: 20_000,
    });
    expect(llm.detectedContextLength).toBeUndefined();
  });

  it("follows what the provider's own models API says", () => {
    const llm = new OpenAI({
      model: "some-unpublished-model-xyz",
      apiKey: "k",
      apiBase: "http://127.0.0.1:9/v1",
      contextLength: 20_000,
    });
    llm.applyProviderModelFacts({ contextLength: 64_000 });
    expect(llm.detectedContextLength).toBe(64_000);
    // The person's own value still wins for the window in use
    expect(llm.contextLength).toBe(20_000);
  });
});
