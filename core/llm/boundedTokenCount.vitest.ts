import { encodingForModel } from "js-tiktoken";
import { beforeEach, describe, expect, it } from "vitest";

import {
  clearTokenCountMemos,
  countBounded,
  MAX_UNBROKEN_RUN,
  memoFor,
  TokenCountMemo,
} from "./boundedTokenCount";

/** Records the pieces it is asked to count; a piece costs one token per 4 characters. */
function recorder() {
  const pieces: string[] = [];
  return {
    pieces,
    count: (piece: string) => {
      pieces.push(piece);
      return Math.ceil(piece.length / 4);
    },
  };
}

describe("countBounded: text with no long run is counted in one piece, as before", () => {
  it("empty text", () => {
    const r = recorder();
    expect(countBounded(r.count, "")).toBe(0);
    expect(r.pieces).toEqual([""]);
  });

  it("short text", () => {
    const r = recorder();
    countBounded(r.count, "hello world");
    expect(r.pieces).toEqual(["hello world"]);
  });

  it("long text made of short words and spaces", () => {
    const text = "the quick brown fox ".repeat(2_000);
    const r = recorder();
    expect(countBounded(r.count, text)).toBe(Math.ceil(text.length / 4));
    expect(r.pieces).toEqual([text]);
  });

  it("a run exactly as long as the limit is not cut; one longer is", () => {
    const exact = recorder();
    countBounded(
      exact.count,
      "x".repeat(MAX_UNBROKEN_RUN + 100).slice(0, MAX_UNBROKEN_RUN) + " tail",
      MAX_UNBROKEN_RUN,
    );
    expect(exact.pieces).toHaveLength(1);

    const over = recorder();
    countBounded(
      over.count,
      "x".repeat(MAX_UNBROKEN_RUN + 1) + " tail",
      MAX_UNBROKEN_RUN,
    );
    expect(Math.max(...over.pieces.map((p) => p.length))).toBeLessThanOrEqual(
      MAX_UNBROKEN_RUN,
    );
  });
});

describe("countBounded: a long run is counted in slices", () => {
  it("no piece is longer than the limit, and every character is counted once", () => {
    const text = "a".repeat(5_000);
    const r = recorder();
    countBounded(r.count, text);
    expect(r.pieces.every((p) => p.length <= MAX_UNBROKEN_RUN)).toBe(true);
    expect(r.pieces.join("")).toBe(text);
  });

  it("the text around a long run is counted whole, in order", () => {
    const text = `before words here ${"=".repeat(3_000)} after words here`;
    const r = recorder();
    countBounded(r.count, text);
    expect(r.pieces[0]).toBe("before words here ");
    expect(r.pieces[r.pieces.length - 1]).toBe(" after words here");
    // nothing is dropped or counted twice
    expect(r.pieces.join("")).toBe(text);
    expect(
      r.pieces
        .filter((p) => p.includes("="))
        .every((p) => p.length <= MAX_UNBROKEN_RUN),
    ).toBe(true);
  });

  it("a long run of whitespace is cut too", () => {
    const text = `a${" ".repeat(4_000)}b`;
    const r = recorder();
    countBounded(r.count, text);
    expect(r.pieces.every((p) => p.length <= MAX_UNBROKEN_RUN)).toBe(true);
    expect(r.pieces.join("")).toBe(text);
  });

  it("several long runs, with short text between them", () => {
    const text = `${"-".repeat(2_000)} mid ${"_".repeat(2_000)} end`;
    const r = recorder();
    countBounded(r.count, text);
    expect(r.pieces.every((p) => p.length <= MAX_UNBROKEN_RUN)).toBe(true);
    expect(r.pieces.join("")).toBe(text);
    expect(r.pieces.some((p) => p.includes("mid"))).toBe(true);
  });

  it("a long run at the very start and at the very end", () => {
    for (const text of [
      "z".repeat(2_000) + " end",
      "start " + "z".repeat(2_000),
      "z".repeat(2_000),
    ]) {
      const r = recorder();
      countBounded(r.count, text);
      expect(r.pieces.every((p) => p.length <= MAX_UNBROKEN_RUN)).toBe(true);
      expect(r.pieces.join("")).toBe(text);
    }
  });

  it("never cuts between the two halves of a surrogate pair", () => {
    const text = "😀".repeat(1_500); // each is two UTF-16 units, no whitespace
    const r = recorder();
    countBounded(r.count, text, 513); // an odd limit lands inside a pair
    for (const p of r.pieces) {
      const first = p.charCodeAt(0);
      const last = p.charCodeAt(p.length - 1);
      expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
    expect(r.pieces.join("")).toBe(text);
  });

  it("makes progress for a limit of 1, even on a pair", () => {
    const r = recorder();
    countBounded(r.count, "ab😀cd".repeat(3), 1);
    expect(r.pieces.join("")).toBe("ab😀cd".repeat(3));
  });
});

describe("countBounded with the real tokenizer", () => {
  const enc = encodingForModel("gpt-4");
  const real = (piece: string) => enc.encode(piece, "all", []).length;

  it("counts a long run in a fraction of the time, and the same", () => {
    const text = "a".repeat(8_000);
    const t0 = Date.now();
    const bounded = countBounded(real, text);
    const took = Date.now() - t0;
    // the unbounded count of this text takes about 2.8 s here
    expect(took).toBeLessThan(1_500);
    expect(bounded).toBe(1_000);
  });

  it("is exact for ordinary text", () => {
    const text = "function f(a, b) { return a + b; }\n".repeat(400);
    expect(countBounded(real, text)).toBe(real(text));
  });

  it("stays within 2% of the exact count, over, for text with a long run", () => {
    const text = `${"lorem ipsum dolor sit amet ".repeat(40)}${"=".repeat(1_500)}${" consectetur ".repeat(40)}`;
    const exact = real(text);
    const bounded = countBounded(real, text);
    expect(bounded).toBeGreaterThanOrEqual(exact);
    expect(bounded).toBeLessThanOrEqual(exact * 1.02);
  });
});

describe("TokenCountMemo", () => {
  const long = (n: number, c = "x") => c.repeat(n);

  it("remembers a long string and answers without counting", () => {
    const m = new TokenCountMemo(10_000, 100);
    expect(m.get(long(200))).toBeUndefined();
    m.set(long(200), 50);
    expect(m.get(long(200))).toBe(50);
  });

  it("does not keep a string that is too short to matter", () => {
    const m = new TokenCountMemo(10_000, 100);
    m.set(long(99), 5);
    expect(m.size).toBe(0);
    expect(m.get(long(99))).toBeUndefined();
  });

  it("does not keep a string bigger than the whole bound", () => {
    const m = new TokenCountMemo(1_000, 100);
    m.set(long(1_001), 5);
    expect(m.size).toBe(0);
  });

  it("holds no more than its bound, dropping the oldest first", () => {
    const m = new TokenCountMemo(1_000, 100);
    m.set(long(400, "a"), 1);
    m.set(long(400, "b"), 2);
    m.set(long(400, "c"), 3); // 1,200 characters: the oldest goes
    expect(m.heldChars).toBeLessThanOrEqual(1_000);
    expect(m.get(long(400, "a"))).toBeUndefined();
    expect(m.get(long(400, "b"))).toBe(2);
    expect(m.get(long(400, "c"))).toBe(3);
  });

  it("keeps the first answer for a string it already holds", () => {
    const m = new TokenCountMemo(10_000, 100);
    m.set(long(200), 7);
    m.set(long(200), 9);
    expect(m.get(long(200))).toBe(7);
    expect(m.heldChars).toBe(200);
  });
});

describe("memoFor", () => {
  beforeEach(() => clearTokenCountMemos());

  it("is one memo per model, and the same one each time", () => {
    expect(memoFor("a")).toBe(memoFor("a"));
    expect(memoFor("a")).not.toBe(memoFor("b"));
  });
});
