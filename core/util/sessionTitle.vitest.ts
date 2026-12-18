import { describe, expect, it } from "vitest";

import { NEW_SESSION_TITLE } from "./constants";
import {
  MAX_SESSION_TITLE_LENGTH,
  normalizeSessionTitle,
} from "./sessionTitle";

describe("normalizeSessionTitle", () => {
  it("keeps an ordinary title", () => {
    expect(normalizeSessionTitle("Fix the build")).toBe("Fix the build");
  });

  it("trims the ends", () => {
    expect(normalizeSessionTitle("  Fix the build \t")).toBe("Fix the build");
  });

  it("turns line breaks and runs of whitespace into one space", () => {
    expect(normalizeSessionTitle("Fix\n the \r\n  build")).toBe(
      "Fix the build",
    );
  });

  it("answers undefined for empty or blank text", () => {
    expect(normalizeSessionTitle("")).toBeUndefined();
    expect(normalizeSessionTitle("   \n\t ")).toBeUndefined();
  });

  it("answers undefined for the placeholder title", () => {
    expect(normalizeSessionTitle(NEW_SESSION_TITLE)).toBeUndefined();
    expect(normalizeSessionTitle(`  ${NEW_SESSION_TITLE} `)).toBeUndefined();
  });

  it("keeps a title of exactly the longest length", () => {
    const title = "a".repeat(MAX_SESSION_TITLE_LENGTH);
    expect(normalizeSessionTitle(title)).toBe(title);
  });

  it("cuts a title one over the longest length", () => {
    const title = "a".repeat(MAX_SESSION_TITLE_LENGTH + 1);
    expect(normalizeSessionTitle(title)).toBe(
      "a".repeat(MAX_SESSION_TITLE_LENGTH),
    );
  });

  it("does not leave a space at the cut", () => {
    const title = `${"a".repeat(MAX_SESSION_TITLE_LENGTH - 1)} bcd`;
    expect(normalizeSessionTitle(title)).toBe(
      "a".repeat(MAX_SESSION_TITLE_LENGTH - 1),
    );
  });

  it("never splits a surrogate pair when cutting", () => {
    const title = "😀".repeat(MAX_SESSION_TITLE_LENGTH + 5);
    const result = normalizeSessionTitle(title)!;
    expect(Array.from(result)).toHaveLength(MAX_SESSION_TITLE_LENGTH);
    expect(result).toBe("😀".repeat(MAX_SESSION_TITLE_LENGTH));
  });
});
