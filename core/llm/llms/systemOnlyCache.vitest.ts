import { describe, expect, it } from "vitest";
import { resolveCacheParts } from "./anthropicCache";
import { bedrockCachePartsForModel } from "./bedrockHelpers";

describe("system-only prompt caching", () => {
  it("resolveCacheParts: promptCaching true caches everything unless systemOnly", () => {
    expect(resolveCacheParts(true, undefined, true)).toEqual({
      tools: true,
      system: true,
      conversation: true,
    });
    expect(resolveCacheParts(true, undefined, true, true)).toEqual({
      tools: false,
      system: true,
      conversation: false,
    });
    expect(resolveCacheParts(true, undefined, false, true)).toEqual({
      tools: false,
      system: false,
      conversation: false,
    });
  });

  it("an explicit false still wins over systemOnly", () => {
    expect(resolveCacheParts(false, undefined, true, true)).toEqual({
      tools: false,
      system: false,
      conversation: false,
    });
  });

  it("bedrock: Claude and Nova get the system point only; GPT gets none", () => {
    for (const model of [
      "us.anthropic.claude-sonnet-5-v1:0",
      "us.amazon.nova-2-lite-v1:0",
    ]) {
      expect(
        bedrockCachePartsForModel(model, true, undefined, true, true),
      ).toEqual({ tools: false, system: true, conversation: false });
    }
    expect(
      bedrockCachePartsForModel(
        "us.openai.gpt-6.1-sol",
        true,
        undefined,
        true,
        true,
      ),
    ).toEqual({ tools: false, system: false, conversation: false });
  });
});
