import { describe, expect, it } from "vitest";
import { formatElapsed } from "../../util/formatElapsed";
import { compactionStatusText } from "./compactionStatus";

describe("compactionStatusText", () => {
  it("gives the size and the time when the size is known", () => {
    expect(
      compactionStatusText({ startedAt: 0, spanTokens: 182_000 }, 35_400),
    ).toBe("Summarizing 182k tokens, 35 s");
  });

  it("gives the time alone when the size is not known", () => {
    expect(compactionStatusText({ startedAt: 1000 }, 4000)).toBe(
      "Summarizing conversation, 3 s",
    );
  });

  it("does not show a size of zero", () => {
    expect(compactionStatusText({ startedAt: 0, spanTokens: 0 }, 0)).toBe(
      "Summarizing conversation, 0 s",
    );
  });

  it("moves to minutes", () => {
    expect(
      compactionStatusText({ startedAt: 0, spanTokens: 900 }, 125_000),
    ).toBe("Summarizing 900 tokens, 2 min 5 s");
  });
});

describe("formatElapsed", () => {
  it("never goes negative and covers hours", () => {
    expect(formatElapsed(-5000)).toBe("0 s");
    expect(formatElapsed(60_000)).toBe("1 min");
    expect(formatElapsed(3_660_000)).toBe("1 h 1 min");
  });
});
