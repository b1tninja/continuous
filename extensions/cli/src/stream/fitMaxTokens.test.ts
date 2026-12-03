import { countingSafetyBuffer } from "core/llm/contextThresholds.js";
import { describe, expect, it } from "vitest";

import { fitSentCap, withFittedMaxTokens } from "./fitMaxTokens.js";

const model = (
  name: string,
  options: { maxTokens?: number; contextLength?: number },
) => ({
  model: name,
  provider: "openai",
  defaultCompletionOptions: options,
});

describe("fitSentCap", () => {
  it("sends the room the prompt leaves, less the safety buffer, as a whole number", () => {
    // A model nothing is published for, so only the window binds
    const cap = fitSentCap(
      model("some-local-model", { maxTokens: 4096, contextLength: 8192 }),
      6000,
    );
    expect(cap.maxTokens).toBe(
      Math.floor(8192 - 6000 - countingSafetyBuffer(8192)),
    );
    expect(Number.isInteger(cap.maxTokens)).toBe(true);
    expect(cap.maxTokens).toBeLessThan(4096);
    expect(cap.ceiling).toBe(cap.maxTokens);
  });

  it("keeps a configured cap that fits", () => {
    const cap = fitSentCap(
      model("some-local-model", { maxTokens: 1000, contextLength: 8192 }),
      2000,
    );
    expect(cap.maxTokens).toBe(1000);
    expect(cap.ceiling).toBeGreaterThan(1000);
  });

  it("lowers a cap above the model's published limit to that limit", () => {
    // gpt-4 publishes 8,192 output tokens
    const cap = fitSentCap(
      model("gpt-4", { maxTokens: 32000, contextLength: 200000 }),
      1000,
    );
    expect(cap.maxTokens).toBe(8192);
    expect(cap.ceiling).toBe(8192);
  });

  it("sends nothing when no cap is configured", () => {
    expect(fitSentCap(model("gpt-4", { contextLength: 8192 }), 6000)).toEqual(
      {},
    );
    expect(fitSentCap({ model: "gpt-4" }, 6000)).toEqual({});
  });

  it("keeps the configured cap when the window is unknown", () => {
    // cn falls back to a default window: a guess must not shorten a reply
    const cap = fitSentCap(
      model("some-local-model", { maxTokens: 4096 }),
      190000,
    );
    expect(cap.maxTokens).toBe(4096);
  });

  it("applies only the model's limit when the prompt was not counted", () => {
    const cap = fitSentCap(
      model("gpt-4", { maxTokens: 32000, contextLength: 8192 }),
      undefined,
    );
    expect(cap.maxTokens).toBe(8192);
  });

  it("makes a fractional configured cap whole", () => {
    const cap = fitSentCap(
      model("some-local-model", { maxTokens: 1000.7, contextLength: 8192 }),
      1000,
    );
    expect(cap.maxTokens).toBe(1000);
  });
});

describe("withFittedMaxTokens", () => {
  it("replaces the configured cap with the fitted one", () => {
    const body = withFittedMaxTokens(
      { model: "m", max_tokens: 4096 },
      model("some-local-model", { maxTokens: 4096, contextLength: 8192 }),
      6000,
    );
    expect(body.max_tokens).toBe(
      Math.floor(8192 - 6000 - countingSafetyBuffer(8192)),
    );
  });

  it("leaves no max_tokens key when none is configured", () => {
    const body = withFittedMaxTokens(
      { model: "m", max_tokens: undefined },
      model("some-local-model", {}),
      6000,
    );
    expect("max_tokens" in body).toBe(false);
  });

  it("does not carry a ceiling field: the adapters' thinking raise gets none on this path", () => {
    const body = withFittedMaxTokens(
      { model: "m", max_tokens: 4096 },
      model("some-local-model", { maxTokens: 4096, contextLength: 8192 }),
      6000,
    );
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "model"]);
  });
});
