import { describe, expect, it } from "vitest";
import { resolveModelLimits } from "./providerModelLimits.js";

const base = { defaultContextLength: 32_768, defaultMaxTokens: 4096 };

describe("resolveModelLimits gives whole tokens", () => {
  it("the quarter-window cap is floored (14,218.56 / 4)", () => {
    expect(
      resolveModelLimits({
        ...base,
        userContextLength: 14_218.56,
        llmInfo: { maxCompletionTokens: 64_000 },
      }).maxTokens,
    ).toBe(3554);
  });

  it("a whole quarter is unchanged", () => {
    expect(
      resolveModelLimits({
        ...base,
        userContextLength: 100_000,
        llmInfo: { maxCompletionTokens: 64_000 },
      }).maxTokens,
    ).toBe(25_000);
  });

  it("the published cap wins when it is lower than the quarter", () => {
    expect(
      resolveModelLimits({
        ...base,
        userContextLength: 200_000,
        llmInfo: { maxCompletionTokens: 16_383 },
      }).maxTokens,
    ).toBe(16_383);
  });
});
