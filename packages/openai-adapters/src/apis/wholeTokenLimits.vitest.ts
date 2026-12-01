import { describe, expect, it } from "vitest";
import { wholeTokens, withWholeTokenLimits } from "./wholeTokenLimits.js";

describe("wholeTokens", () => {
  it("rounds a fraction down", () => {
    expect(wholeTokens(3554.64)).toBe(3554);
    expect(wholeTokens(0.99)).toBe(0);
  });
  it("leaves whole numbers, non-numbers and non-finite numbers alone", () => {
    expect(wholeTokens(4096)).toBe(4096);
    expect(wholeTokens(undefined)).toBeUndefined();
    expect(wholeTokens(null)).toBeNull();
    expect(wholeTokens(Number.NaN)).toBeNaN();
    expect(wholeTokens(Number.POSITIVE_INFINITY)).toBe(Infinity);
    expect(wholeTokens("12.5")).toBe("12.5");
  });
});

describe("withWholeTokenLimits", () => {
  it("fixes the field that broke Mantle", () => {
    const body = { model: "m", max_tokens: 3554.64 };
    expect(JSON.stringify(withWholeTokenLimits(body))).toBe(
      '{"model":"m","max_tokens":3554}',
    );
  });
  it("fixes all three limit fields", () => {
    expect(
      withWholeTokenLimits({
        max_tokens: 1.5,
        max_completion_tokens: 2.5,
        max_output_tokens: 3.5,
      }),
    ).toEqual({
      max_tokens: 1,
      max_completion_tokens: 2,
      max_output_tokens: 3,
    });
  });
  it("does not add fields or touch other numbers", () => {
    const body = { temperature: 0.7, max_tokens: 100 };
    expect(withWholeTokenLimits(body)).toEqual({
      temperature: 0.7,
      max_tokens: 100,
    });
    expect(withWholeTokenLimits({ temperature: 0.7 })).toEqual({
      temperature: 0.7,
    });
  });
  it("leaves undefined limits (an unset cap) undefined", () => {
    const body = { max_tokens: undefined as number | undefined };
    expect(withWholeTokenLimits(body).max_tokens).toBeUndefined();
  });
});
