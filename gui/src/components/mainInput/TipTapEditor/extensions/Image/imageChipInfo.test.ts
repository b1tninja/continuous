import { describe, expect, it } from "vitest";
import {
  estimateImageTokens,
  formatImageBytes,
  imageChipCaption,
} from "./imageChipInfo";

describe("estimateImageTokens", () => {
  it("is ceil(w/28) * ceil(h/28)", () => {
    expect(estimateImageTokens(28, 28)).toBe(1);
    expect(estimateImageTokens(29, 28)).toBe(2);
    expect(estimateImageTokens(1568, 1000)).toBe(56 * 36);
  });

  it("is 0 for an image with no size", () => {
    expect(estimateImageTokens(0, 100)).toBe(0);
    expect(estimateImageTokens(NaN, 100)).toBe(0);
  });
});

describe("formatImageBytes", () => {
  it("uses B, KB and MB", () => {
    expect(formatImageBytes(812)).toBe("812 B");
    expect(formatImageBytes(48 * 1024)).toBe("48 KB");
    expect(formatImageBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("imageChipCaption", () => {
  // 3 bytes of payload: "AAAA" is 3 bytes in base64
  const src = "data:image/png;base64,AAAAAAAA";

  it("gives dimensions, size and an about-tokens estimate", () => {
    expect(imageChipCaption(src, { width: 56, height: 28 })).toBe(
      "56 x 28, 6 B, about 2 tokens",
    );
  });

  it("gives the size alone before the image has loaded", () => {
    expect(imageChipCaption(src, null)).toBe("6 B");
  });

  it("is empty for a remote image that has not loaded", () => {
    expect(imageChipCaption("https://example.com/a.png", null)).toBe("");
  });
});
