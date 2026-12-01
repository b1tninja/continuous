import { describe, expect, it } from "vitest";
import { calculateRequestCost } from "./calculateRequestCost";

const MTOK = 1_000_000;
const DAYBREAK = "openai.gpt-daybreak-blue-5.6-sol";
const price = (model: string, usage: object, provider = "bedrock-mantle") =>
  calculateRequestCost(provider, model, usage as any, { community: false });

// AWS model card for Daybreak Blue: GPT-5.6 Sol, Standard tier, in-region
describe("Daybreak Blue pricing", () => {
  it("short context: $4.40 in, $22 out", () => {
    const r = price(DAYBREAK, {
      promptTokens: MTOK / 10,
      completionTokens: MTOK / 10,
    });
    expect(r?.cost).toBeCloseTo(0.44 + 2.2, 6);
  });

  it("long context: every token of the request at $8.80 in, $33 out", () => {
    const r = price(DAYBREAK, {
      promptTokens: 300_000,
      completionTokens: 10_000,
    });
    expect(r?.cost).toBeCloseTo(0.3 * 8.8 + 0.01 * 33, 6);
  });

  it("the limit is 272K: exactly 272K is still short", () => {
    const at = price(DAYBREAK, { promptTokens: 272_000, completionTokens: 0 });
    const over = price(DAYBREAK, {
      promptTokens: 272_001,
      completionTokens: 0,
    });
    expect(at?.cost).toBeCloseTo(0.272 * 4.4, 6);
    expect(over?.cost).toBeCloseTo(0.272001 * 8.8, 6);
  });

  it("cache reads and writes count toward the tier and use its rates", () => {
    const r = price(DAYBREAK, {
      promptTokens: 1_000,
      completionTokens: 0,
      promptTokensDetails: { cachedTokens: 250_000, cacheWriteTokens: 30_000 },
    });
    // 281,000 whole prompt: long tier. 1k input, 30k written, 250k read.
    expect(r?.cost).toBeCloseTo(0.001 * 8.8 + 0.03 * 11 + 0.25 * 0.88, 6);
  });

  it("short-context cache rates: write $5.50, read $0.44", () => {
    const r = price(DAYBREAK, {
      promptTokens: 0,
      completionTokens: 0,
      promptTokensDetails: {
        cachedTokens: MTOK / 10,
        cacheWriteTokens: MTOK / 10,
      },
    });
    expect(r?.cost).toBeCloseTo(0.1 * 0.44 + 0.1 * 5.5, 6);
  });

  it("the geographic profile is not charged the 10% again", () => {
    const r = price(
      `us.${DAYBREAK}`,
      { promptTokens: MTOK / 10, completionTokens: 0 },
      "bedrock",
    );
    expect(r?.cost).toBeCloseTo(0.44, 6);
  });

  it("names where the price came from", () => {
    const r = price(DAYBREAK, { promptTokens: 1000, completionTokens: 10 });
    expect(r?.priceSource?.label).toMatch(/AWS/);
  });
});
