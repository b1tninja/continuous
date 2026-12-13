import { describe, expect, it } from "vitest";
import {
  lingerMs,
  MAX_LINGER_MS,
  MIN_LINGER_MS,
  MS_PER_WORD,
  wordCount,
} from "./thinkingLinger";

describe("wordCount", () => {
  it("counts runs of non-space characters", () => {
    expect(wordCount("one two  three\nfour\tfive")).toBe(5);
    expect(wordCount("  padded  ")).toBe(1);
  });
  it("is zero for nothing or only space", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount(" \n\t ")).toBe(0);
  });
});

describe("lingerMs", () => {
  it("is zero when there is no text to read", () => {
    expect(lingerMs("")).toBe(0);
    expect(lingerMs("   \n")).toBe(0);
  });
  it("is at least the floor for a short thought", () => {
    expect(lingerMs("hmm")).toBe(MIN_LINGER_MS);
    expect(lingerMs("word ".repeat(10))).toBe(MIN_LINGER_MS);
  });
  it("grows with the length of a longer thought", () => {
    const words = Math.ceil(MIN_LINGER_MS / MS_PER_WORD) + 20;
    expect(lingerMs("word ".repeat(words))).toBe(words * MS_PER_WORD);
    expect(lingerMs("word ".repeat(words + 10))).toBeGreaterThan(
      lingerMs("word ".repeat(words)),
    );
  });
  it("is capped for a very long thought", () => {
    expect(lingerMs("word ".repeat(10_000))).toBe(MAX_LINGER_MS);
  });
  it("is exactly the floor and the cap at their boundaries", () => {
    const atFloor = Math.ceil(MIN_LINGER_MS / MS_PER_WORD);
    expect(lingerMs("w ".repeat(atFloor - 1))).toBe(MIN_LINGER_MS);
    expect(lingerMs("w ".repeat(atFloor))).toBe(atFloor * MS_PER_WORD);
    const atCap = Math.ceil(MAX_LINGER_MS / MS_PER_WORD);
    expect(lingerMs("w ".repeat(atCap - 1))).toBe((atCap - 1) * MS_PER_WORD);
    expect(lingerMs("w ".repeat(atCap))).toBe(MAX_LINGER_MS);
    expect(lingerMs("w ".repeat(atCap + 1))).toBe(MAX_LINGER_MS);
  });
});
