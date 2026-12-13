import { describe, expect, it } from "vitest";
import { budgetAfterOverflow } from "./contextOverflow";

describe("budgetAfterOverflow", () => {
  it("scales the budget by how far over the limit the request was, with room", () => {
    // 1,000,003 against 1,000,000 on an 810k budget
    expect(
      budgetAfterOverflow(
        { actualTokens: 1_000_003, maxTokens: 1_000_000 },
        810_000,
      ),
    ).toBe(Math.floor(810_000 * (1_000_000 / 1_000_003) * 0.85));
  });

  it("shrinks by a fixed share when the provider gave only the limit, or nothing", () => {
    expect(budgetAfterOverflow({ maxTokens: 1_000_000 }, 10_000)).toBe(7_000);
    expect(budgetAfterOverflow({}, 10_000)).toBe(7_000);
  });

  it("follows the proportion for a large overshoot", () => {
    expect(
      budgetAfterOverflow({ actualTokens: 2_000, maxTokens: 1_000 }, 10_000),
    ).toBe(4_250);
  });

  it("is undefined once it would fall below the floor", () => {
    expect(budgetAfterOverflow({}, 1_200)).toBeUndefined();
    expect(budgetAfterOverflow({}, 1_200, 100)).toBe(840);
  });

  it("is undefined when the result would not be smaller", () => {
    // a count under the limit gives a budget above the current one
    expect(
      budgetAfterOverflow({ actualTokens: 500, maxTokens: 1_000 }, 5_000),
    ).toBeUndefined();
    expect(
      budgetAfterOverflow({ actualTokens: 900, maxTokens: 1_000 }, 5_000),
    ).toBe(Math.floor(5_000 * (1_000 / 900) * 0.85));
  });
});
