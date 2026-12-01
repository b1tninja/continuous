import { bedrockModelStem, findLlmInfo } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

describe("bedrockModelStem", () => {
  it("drops the profile prefix, version and date", () => {
    expect(
      bedrockModelStem("us.anthropic.claude-haiku-4-5-20251001-v1:0"),
    ).toBe("anthropic.claude-haiku-4-5");
    expect(bedrockModelStem("openai.gpt-oss-120b-1:0")).toBe(
      "openai.gpt-oss-120b",
    );
    expect(bedrockModelStem("qwen.qwen3-32b-v1:0")).toBe("qwen.qwen3-32b");
    expect(bedrockModelStem("global.xai.grok-4.6")).toBe("xai.grok-4.6");
  });
  it("leaves a Mantle id as it is", () => {
    expect(bedrockModelStem("openai.gpt-oss-120b")).toBe("openai.gpt-oss-120b");
    expect(bedrockModelStem("zai.glm-5")).toBe("zai.glm-5");
  });
});

describe("findLlmInfo for Bedrock Mantle ids", () => {
  it("finds GPT OSS 120B under its Mantle id", () => {
    const info = findLlmInfo("openai.gpt-oss-120b", "bedrock-mantle");
    expect(info?.contextLength).toBe(128000);
    expect(info?.maxCompletionTokens).toBe(16384);
  });
  it("finds Haiku 4.5 under its Mantle id", () => {
    expect(
      findLlmInfo("anthropic.claude-haiku-4-5", "bedrock-mantle")
        ?.contextLength,
    ).toBe(200000);
  });
  it("finds Qwen3 32B without its -v1:0", () => {
    expect(findLlmInfo("qwen.qwen3-32b", "bedrock-mantle")?.contextLength).toBe(
      32768,
    );
  });
  it("knows Daybreak Blue's measured window and output limit", () => {
    const info = findLlmInfo(
      "openai.gpt-daybreak-blue-5.6-sol",
      "bedrock-mantle",
    );
    expect(info?.contextLength).toBe(1050000);
    expect(info?.maxCompletionTokens).toBe(128000);
  });
  it("does not guess for a model nobody published", () => {
    expect(
      findLlmInfo("openai.gpt-nobody-published-1", "bedrock-mantle"),
    ).toBeUndefined();
  });
  it("only aliases for the Bedrock providers", () => {
    expect(findLlmInfo("openai.gpt-oss-120b", "ollama")).toBeUndefined();
    expect(findLlmInfo("openai.gpt-oss-120b")).toBeUndefined();
  });
});
