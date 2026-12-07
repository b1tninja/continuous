import {
  buildFamilyIndex,
  cardFamilyKeys,
  familyKey,
  findLlmInfo,
  LOCAL_SERVER_PROVIDERS,
  openWeightsWindow,
} from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

describe("familyKey", () => {
  it("gives one key for one model however a provider names it", () => {
    const key = familyKey("qwen3-coder-30b-a3b-instruct");
    expect(familyKey("Qwen/Qwen3-Coder-30B-A3B-Instruct")).toBe(key);
    expect(familyKey("qwen/qwen3-coder-30b-a3b-instruct:free")).toBe(key);
    expect(familyKey("Qwen3-Coder-30B-A3B-Instruct-FP8")).toBe(key);
    expect(key).toBe("qwen3coder30ba3b");
  });
  it("matches Bedrock's dashes to the dots others use", () => {
    expect(familyKey("meta-llama/Llama-3.3-70B-Instruct")).toBe(
      familyKey("llama3-3-70b-instruct-v1:0"),
    );
  });
  it("drops a Bedrock version and an OpenRouter variant", () => {
    expect(familyKey("gpt-oss-120b-1:0")).toBe("gptoss120b");
    expect(familyKey("openai/gpt-oss-120b:nitro")).toBe("gptoss120b");
  });
  it("keeps what tells two models apart", () => {
    expect(familyKey("qwen3-235b-a22b-2507")).not.toBe(
      familyKey("qwen3-235b-a22b"),
    );
    expect(familyKey("Llama-3.1-8B")).not.toBe(familyKey("Llama-3-8B"));
    expect(familyKey("gemma-3-27b-it")).not.toBe(familyKey("gemma-3-12b-it"));
  });
  it("is empty for an empty name", () => {
    expect(familyKey("")).toBe("");
    expect(familyKey("  ")).toBe("");
  });
});

describe("cardFamilyKeys", () => {
  it("finds an open-weight card with and without its vendor", () => {
    expect(cardFamilyKeys("qwen.qwen3-coder-next")).toEqual([
      "qwenqwen3codernext",
      "qwen3codernext",
    ]);
    expect(cardFamilyKeys("moonshotai.kimi-k2-thinking")).toContain(
      "kimik2thinking",
    );
  });
  it("needs the vendor when the rest is only a version", () => {
    // DeepSeek's `v3.1` alone would match any "v3.1"
    expect(cardFamilyKeys("deepseek.v3.1")).toEqual(["deepseekv31"]);
  });
  it("skips closed models, and OpenAI and Google beyond their open families", () => {
    expect(cardFamilyKeys("anthropic.claude-sonnet-4-6")).toEqual([]);
    expect(cardFamilyKeys("amazon.nova-pro-v1:0")).toEqual([]);
    expect(cardFamilyKeys("openai.gpt-6-sol")).toEqual([]);
    expect(cardFamilyKeys("openai.gpt-oss-20b")).toContain("gptoss20b");
    expect(cardFamilyKeys("google.gemma-3-4b-it")).toContain("gemma34b");
    expect(cardFamilyKeys("no-vendor-id")).toEqual([]);
  });
});

describe("buildFamilyIndex", () => {
  it("keeps the smaller window when two cards disagree", () => {
    const index = buildFamilyIndex([
      { model: "qwen.qwen3-32b-v1:0", contextLength: 40_000 },
      { model: "qwen.qwen3-32b", contextLength: 32_000 },
    ]);
    expect(index.get("qwen332b")).toBe(32_000);
  });
  it("leaves out a card with no window", () => {
    expect(buildFamilyIndex([{ model: "qwen.qwen3-x" }]).size).toBe(0);
  });
});

describe("openWeightsWindow", () => {
  it("gives a hosted provider the card's window", () => {
    expect(
      openWeightsWindow("Qwen/Qwen3-Coder-30B-A3B-Instruct", "together"),
    ).toBe(256_000);
    expect(openWeightsWindow("openai/gpt-oss-120b:free", "openrouter")).toBe(
      128_000,
    );
    expect(openWeightsWindow("deepseek-ai/DeepSeek-V3.1", "fireworks")).toBe(
      128_000,
    );
  });
  it("never for a server on this machine, or with no provider", () => {
    for (const provider of LOCAL_SERVER_PROVIDERS) {
      expect(openWeightsWindow("gpt-oss-120b", provider)).toBeUndefined();
    }
    expect(openWeightsWindow("gpt-oss-120b", undefined)).toBeUndefined();
  });
  it("nothing for a family no card names", () => {
    expect(openWeightsWindow("acme/unknown-7b", "openrouter")).toBeUndefined();
  });
});

describe("findLlmInfo with the model cards", () => {
  it("finds a Bedrock model the hand-written list lacks, under a profile", () => {
    const info = findLlmInfo("us.zai.glm-5.3", "bedrock");
    expect(info?.contextLength).toBe(1_000_000);
    expect(info?.maxCompletionTokens).toBe(128_000);
  });
  it("prefers the card to another provider's loose pattern on Bedrock", () => {
    // zAI's /glm-5/ says 128,000; Bedrock's card for GLM 5.3 says 1M
    expect(findLlmInfo("zai.glm-5.3", "bedrock-mantle")?.contextLength).toBe(
      1_000_000,
    );
  });
  it("keeps the hand-written Bedrock values over the card", () => {
    // The card's 16K reads as 16,000; the hand-written entry has 16,384
    expect(
      findLlmInfo("openai.gpt-oss-120b", "bedrock-mantle")?.maxCompletionTokens,
    ).toBe(16384);
  });
  it("gives an open-weight model elsewhere only the window", () => {
    const info = findLlmInfo("google/gemma-3-27b-it", "openrouter");
    expect(info?.contextLength).toBe(128_000);
    // Bedrock's output cap is its service limit, not the model's
    expect(info?.maxCompletionTokens).toBeUndefined();
  });
  it("leaves a local server to report its own window", () => {
    expect(findLlmInfo("qwen3-coder-30b-a3b", "lmstudio")).toBeUndefined();
  });
});
