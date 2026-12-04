import { promptCacheMinTokens } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";
import { countTokens } from "../../../llm/countTokens";
import { REVIEWER_SYSTEM_PROMPT } from "./prompt";
import { REVIEWER_SYSTEM_PROMPT_V3 } from "./promptV3";
import { reviewCompletionOptions } from "./review";
import {
  reviewerCacheDecision,
  reviewerCacheHint,
  reviewerPromptTokens,
} from "./reviewerCache";

const free = {
  configuredPromptCaching: undefined,
  configuredCacheBehavior: undefined,
};

describe("reviewerCacheDecision", () => {
  it("marks the system prompt on Bedrock Claude when it clears the minimum", () => {
    expect(
      reviewerCacheDecision({
        model: "us.anthropic.claude-sonnet-5-v1:0",
        providerName: "bedrock",
        systemPromptTokens: 1300,
        ...free,
      }),
    ).toEqual({ hint: true, minTokens: 1024 });
  });

  it("marks Nova 2 Lite (1,024 minimum) and Anthropic's own API", () => {
    expect(
      reviewerCacheDecision({
        model: "us.amazon.nova-2-lite-v1:0",
        providerName: "bedrock",
        systemPromptTokens: 1300,
        ...free,
      }).hint,
    ).toBe(true);
    expect(
      reviewerCacheDecision({
        model: "claude-sonnet-5",
        providerName: "anthropic",
        systemPromptTokens: 1300,
        ...free,
      }).hint,
    ).toBe(true);
  });

  it("does not mark a prompt under the model's minimum (Haiku 4.5 needs 4,096)", () => {
    expect(
      reviewerCacheDecision({
        model: "us.anthropic.claude-haiku-4-5-20251001-v1:0",
        providerName: "bedrock",
        systemPromptTokens: 1300,
        ...free,
      }),
    ).toEqual({ hint: false, reason: "below-minimum" });
  });

  it("does not mark a family that takes no cache point or a model with no stated minimum", () => {
    expect(
      reviewerCacheDecision({
        model: "us.openai.gpt-6.1-sol",
        providerName: "bedrock",
        systemPromptTokens: 9000,
        ...free,
      }),
    ).toEqual({ hint: false, reason: "family" });
    expect(
      reviewerCacheDecision({
        model: "claude-sonnet-5-9",
        providerName: "anthropic",
        systemPromptTokens: 9000,
        ...free,
      }),
    ).toEqual({ hint: false, reason: "no-minimum" });
  });

  it("does not mark on a provider whose request builder ignores the hint", () => {
    expect(
      reviewerCacheDecision({
        model: "claude-sonnet-5",
        providerName: "openrouter",
        systemPromptTokens: 9000,
        ...free,
      }),
    ).toEqual({ hint: false, reason: "provider" });
  });

  it("leaves the person's own caching setting alone, on or off", () => {
    for (const configuredPromptCaching of [true, false]) {
      expect(
        reviewerCacheDecision({
          model: "claude-sonnet-5",
          providerName: "anthropic",
          systemPromptTokens: 9000,
          configuredPromptCaching,
          configuredCacheBehavior: undefined,
        }),
      ).toEqual({ hint: false, reason: "configured" });
    }
    expect(
      reviewerCacheDecision({
        model: "claude-sonnet-5",
        providerName: "anthropic",
        systemPromptTokens: 9000,
        configuredPromptCaching: undefined,
        configuredCacheBehavior: { cacheSystemMessage: false },
      }).hint,
    ).toBe(false);
  });

  it("reviewerCacheHint reads the model's own entry", () => {
    const prompt = REVIEWER_SYSTEM_PROMPT;
    expect(
      reviewerCacheHint(
        { model: "claude-sonnet-5", providerName: "anthropic" },
        prompt,
      ),
    ).toBe(true);
    expect(
      reviewerCacheHint(
        {
          model: "claude-sonnet-5",
          providerName: "anthropic",
          completionOptions: { promptCaching: false },
        },
        prompt,
      ),
    ).toBe(false);
    expect(reviewerCacheHint(undefined, prompt)).toBe(false);
    expect(reviewerCacheHint({}, prompt)).toBe(false);
  });
});

describe("the hint reaches the request options", () => {
  it("adds system-only caching when on and nothing when off", () => {
    expect(reviewCompletionOptions(undefined, true)).toMatchObject({
      promptCaching: true,
      promptCacheSystemOnly: true,
    });
    expect(reviewCompletionOptions(undefined, false)).not.toHaveProperty(
      "promptCaching",
    );
    expect(reviewCompletionOptions()).not.toHaveProperty(
      "promptCacheSystemOnly",
    );
  });
});

/**
 * U6: the reviewer's system prompt against each cache minimum in the shared
 * table. Caching turns on for a family when the prompt reaches its minimum, so
 * an edit that crosses one must be a visible decision: update the recorded
 * matrix below in the same change, and say so in the release note.
 *
 * Counts come from two non-vendor tokenizers (the smaller is used), so a
 * prompt within 10% of a minimum cannot be told from either side and also
 * fails: move the prompt away from the minimum or measure with the vendor's
 * count endpoint.
 */
describe("the reviewer's system prompt against the cache minimums (U6)", () => {
  const MINIMUMS = [512, 1024, 2048, 4096];
  const RECORDED: Record<string, Record<number, boolean>> = {
    default: { 512: true, 1024: true, 2048: false, 4096: false },
    v3: { 512: true, 1024: true, 2048: false, 4096: false },
  };
  const prompts = {
    default: REVIEWER_SYSTEM_PROMPT,
    v3: REVIEWER_SYSTEM_PROMPT_V3,
  };

  it("every minimum in the table is one of the four recorded here", () => {
    const seen = new Set<number>();
    for (const [model, provider] of [
      ["us.anthropic.claude-sonnet-5-v1:0", "bedrock"],
      ["us.anthropic.claude-opus-4-7-v1:0", "bedrock"],
      ["us.anthropic.claude-opus-4-6-v1:0", "bedrock"],
      ["us.anthropic.claude-haiku-4-5-v1:0", "bedrock"],
      ["us.anthropic.claude-sonnet-4-6-v1:0", "bedrock"],
      ["us.anthropic.claude-sonnet-4-5-v1:0", "bedrock"],
      ["us.amazon.nova-2-lite-v1:0", "bedrock"],
      ["claude-opus-4-7", "anthropic"],
      ["claude-haiku-4-5", "anthropic"],
      ["claude-sonnet-5", "anthropic"],
    ]) {
      const min = promptCacheMinTokens(model, provider);
      if (min !== undefined) seen.add(min);
    }
    for (const min of seen) expect(MINIMUMS).toContain(min);
  });

  for (const [name, text] of Object.entries(prompts)) {
    it(`${name} prompt: which minimums it clears has not changed`, () => {
      const tokens = reviewerPromptTokens(text);
      const clears = Object.fromEntries(MINIMUMS.map((m) => [m, tokens >= m]));
      expect(
        clears,
        `the ${name} reviewer prompt is ${tokens} tokens; caching turns on or off for a model family with this edit`,
      ).toEqual(RECORDED[name]);
    });

    // The decision never calls a tokenizer (it is bundled into the terminal
    // agent, where the tokenizer worker pool cannot start), so its figure has
    // to be a bound the real count does not fall under. If it were higher than
    // a real tokenizer's count, a prompt could be told it clears a minimum it
    // does not.
    it(`${name} prompt: the figure is not above either tokenizer's count`, () => {
      const bound = reviewerPromptTokens(text);
      expect(bound).toBeLessThanOrEqual(countTokens(text, "gpt-4"));
      expect(bound).toBeLessThanOrEqual(countTokens(text, "llama2"));
    });
  }
});
