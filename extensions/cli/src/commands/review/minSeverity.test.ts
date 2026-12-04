import { describe, expect, it } from "vitest";

import { parseMinSeverity, severityInstruction } from "./minSeverity.js";
import { buildReviewPrompt } from "./reviewWorker.js";

describe("parseMinSeverity", () => {
  it('accepts no value and "high"', () => {
    expect(parseMinSeverity(undefined)).toBeUndefined();
    expect(parseMinSeverity("high")).toBe("high");
  });

  it.each(["low", "medium", "HIGH", ""])("rejects %j", (value) => {
    expect(() => parseMinSeverity(value)).toThrow(/accepts "high"/);
  });
});

describe("severityInstruction", () => {
  it("adds nothing without a level and a rule with one", () => {
    expect(severityInstruction(undefined)).toBe("");
    expect(severityInstruction("high")).toContain("ONLY high-severity");
  });
});

describe("buildReviewPrompt", () => {
  const ctx = {
    baseBranch: "main",
    changedFiles: ["a.ts"],
    diff: "+x",
    truncated: false,
  } as Parameters<typeof buildReviewPrompt>[0];

  it("leaves the prompt unchanged without a level", () => {
    expect(buildReviewPrompt(ctx)).not.toContain("## Severity");
  });

  it("ends the prompt with the severity section when a level is set", () => {
    const prompt = buildReviewPrompt(ctx, "high");
    expect(prompt).toContain("## Severity");
    expect(prompt.indexOf("## Rules")).toBeLessThan(
      prompt.indexOf("## Severity"),
    );
  });
});
