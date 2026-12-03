import { describe, expect, it } from "vitest";

import type { Usage } from "../..";

import {
  cacheReadShare,
  promptTokensExcludeCache,
  totalInputTokens,
} from "./cacheStats";

describe("promptTokensExcludeCache", () => {
  it.each([
    ["anthropic", "claude-sonnet-4-6", true],
    ["bedrock", "us.anthropic.claude-sonnet-4-5-20250929-v1:0", true],
    ["vertexai", "claude-sonnet-4-5@20250929", true],
    ["vertexai", "gemini-2.5-pro", false],
    ["bedrock", "amazon.nova-pro-v1:0", true],
    ["bedrock", "us.amazon.nova-2-lite-v1:0", true],
    ["bedrock", "meta.llama4-maverick-17b-instruct-v1:0", true],
    ["openai", "gpt-4o", false],
    ["openrouter", "anthropic/claude-sonnet-4.5", false],
  ])("%s %s -> %s", (provider, model, expected) => {
    expect(promptTokensExcludeCache(provider, model)).toBe(expected);
  });
});

describe("cacheReadShare", () => {
  const usage: Usage = {
    promptTokens: 100,
    completionTokens: 10,
    promptTokensDetails: { cachedTokens: 7500, cacheWriteTokens: 400 },
  };

  it("is the read part of all the input, where the prompt count leaves the cache out", () => {
    expect(cacheReadShare("anthropic", "claude-sonnet-4-6", usage)).toBe(
      0.9375,
    );
  });

  it("is the read part of the prompt count where that includes the cache", () => {
    const openai: Usage = {
      promptTokens: 1000,
      completionTokens: 1,
      promptTokensDetails: { cachedTokens: 250 },
    };
    expect(cacheReadShare("openai", "gpt-4o", openai)).toBe(0.25);
  });

  it("is zero with no reads and undefined with no input", () => {
    expect(
      cacheReadShare("openai", "gpt-4o", {
        promptTokens: 10,
        completionTokens: 1,
      }),
    ).toBe(0);
    expect(
      cacheReadShare("openai", "gpt-4o", {
        promptTokens: 0,
        completionTokens: 1,
      }),
    ).toBeUndefined();
  });
});

describe("totalInputTokens", () => {
  const usage: Usage = {
    promptTokens: 100,
    completionTokens: 10,
    promptTokensDetails: { cachedTokens: 8000, cacheWriteTokens: 300 },
  };

  it("adds cache reads and writes for Claude providers", () => {
    expect(totalInputTokens("anthropic", "claude-sonnet-4-6", usage)).toBe(
      8400,
    );
  });

  it("does not add them for providers whose prompt tokens include the cache", () => {
    expect(totalInputTokens("openai", "gpt-4o", usage)).toBe(100);
  });

  it("adds them for every Bedrock model, not only Claude", () => {
    expect(totalInputTokens("bedrock", "amazon.nova-pro-v1:0", usage)).toBe(
      8400,
    );
  });

  it("counts a request whose whole prompt was a cache write", () => {
    // Bedrock reports inputTokens 0 when everything went to the cache
    expect(
      totalInputTokens(
        "bedrock",
        "us.anthropic.claude-haiku-4-5-20251001-v1:0",
        {
          promptTokens: 0,
          completionTokens: 4,
          promptTokensDetails: { cachedTokens: 0, cacheWriteTokens: 11722 },
        },
      ),
    ).toBe(11722);
  });

  it("works without cache details", () => {
    expect(
      totalInputTokens("anthropic", "claude-sonnet-4-6", {
        promptTokens: 50,
        completionTokens: 1,
      }),
    ).toBe(50);
  });
});
