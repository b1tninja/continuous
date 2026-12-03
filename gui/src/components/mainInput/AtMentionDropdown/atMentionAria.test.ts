import { describe, expect, it } from "vitest";
import {
  atMentionCountMessage,
  atMentionOptionId,
  atMentionSelectionMessage,
} from "./atMentionAria";

describe("atMentionAria", () => {
  it("gives every option its own id", () => {
    expect(atMentionOptionId(0)).not.toBe(atMentionOptionId(1));
  });

  it("counts results in words", () => {
    expect(atMentionCountMessage(0)).toBe("No results");
    expect(atMentionCountMessage(1)).toBe("1 result");
    expect(atMentionCountMessage(12)).toBe("12 results");
  });

  it("names the highlighted result and its place in the list", () => {
    expect(atMentionSelectionMessage("README.md", 0, 3)).toBe(
      "README.md, 1 of 3",
    );
  });
});
