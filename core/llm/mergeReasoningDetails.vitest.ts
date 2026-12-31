import { describe, expect, it } from "vitest";
import { mergeReasoningDetails } from "./openaiTypeConverters";

const text = (t: string, extra: object = {}) => ({
  type: "reasoning.text",
  text: t,
  ...extra,
});

describe("mergeReasoningDetails: inputs", () => {
  it("returns what it had when the delta has no details", () => {
    const existing = [text("a")];
    expect(mergeReasoningDetails(existing, undefined)).toBe(existing);
    expect(mergeReasoningDetails(undefined, undefined)).toBeUndefined();
  });

  it("starts from a copy of the delta, not the delta itself", () => {
    const delta = [text("a", { signature: "S" })];
    const out = mergeReasoningDetails(undefined, delta)!;
    expect(out).toEqual(delta);
    expect(out).not.toBe(delta);
    expect(out[0]).not.toBe(delta[0]);
  });

  it("does not fold a delta into itself (the first chunk of a reply)", () => {
    const delta = [text("abc", { signature: "SIG1", id: "r1", index: 0 })];
    expect(mergeReasoningDetails(delta, delta)).toEqual([
      text("abc", { signature: "SIG1", id: "r1", index: 0 }),
    ]);
  });

  it("changes neither the existing array nor the delta", () => {
    const existing = [text("ab", { index: 0 })];
    const delta = [text("cd", { index: 0, signature: "S" })];
    const before = JSON.stringify([existing, delta]);
    const out = mergeReasoningDetails(existing, delta)!;
    expect(JSON.stringify([existing, delta])).toBe(before);
    expect(out[0]).not.toBe(existing[0]);
  });
});

describe("mergeReasoningDetails: numbered blocks (OpenRouter)", () => {
  it("joins fragments of one block: text and signature concatenate, other fields take the newest", () => {
    let acc = mergeReasoningDetails(undefined, [
      text("ab", { id: "r1", index: 0, format: "f1" }),
    ]);
    acc = mergeReasoningDetails(acc, [
      text("cd", { id: "r1", index: 0, signature: "SIG", format: "f2" }),
    ]);
    expect(acc).toEqual([
      text("abcd", { id: "r1", index: 0, signature: "SIG", format: "f2" }),
    ]);
  });

  it("keeps blocks of the same type with different indexes apart, in arrival order", () => {
    let acc = mergeReasoningDetails(undefined, [
      text("A", { index: 0, signature: "S0", id: "r0" }),
    ]);
    acc = mergeReasoningDetails(acc, [
      text("B", { index: 1, signature: "S1", id: "r1" }),
    ]);
    acc = mergeReasoningDetails(acc, [
      text("C", { index: 2, signature: "S2", id: "r2" }),
    ]);
    expect(acc).toEqual([
      text("A", { index: 0, signature: "S0", id: "r0" }),
      text("B", { index: 1, signature: "S1", id: "r1" }),
      text("C", { index: 2, signature: "S2", id: "r2" }),
    ]);
  });

  it("keeps a text, an encrypted and a text block in the order the model produced them", () => {
    let acc = mergeReasoningDetails(undefined, [
      text("A", { index: 0, signature: "S0" }),
    ]);
    acc = mergeReasoningDetails(acc, [
      {
        type: "reasoning.encrypted",
        data: "ENC",
        id: "e1",
        index: 1,
        format: "f",
      },
    ]);
    acc = mergeReasoningDetails(acc, [
      text("B", { index: 2, signature: "S2" }),
    ]);
    expect(acc!.map((d) => [d.type, d.index])).toEqual([
      ["reasoning.text", 0],
      ["reasoning.encrypted", 1],
      ["reasoning.text", 2],
    ]);
    expect(acc![0].signature).toBe("S0");
    expect(acc![2].signature).toBe("S2");
    expect(acc![1]).toMatchObject({ data: "ENC", id: "e1", format: "f" });
  });

  it("puts a late fragment of an earlier block back in that block, not at the end", () => {
    let acc = mergeReasoningDetails(undefined, [text("A", { index: 0 })]);
    acc = mergeReasoningDetails(acc, [text("B", { index: 1 })]);
    acc = mergeReasoningDetails(acc, [
      text("a2", { index: 0, signature: "S0" }),
    ]);
    expect(acc).toEqual([
      text("Aa2", { index: 0, signature: "S0" }),
      text("B", { index: 1 }),
    ]);
  });

  it("two encrypted blocks stay two, each with its own data", () => {
    let acc = mergeReasoningDetails(undefined, [
      { type: "reasoning.encrypted", data: "ONE", index: 0 },
    ]);
    acc = mergeReasoningDetails(acc, [
      { type: "reasoning.encrypted", data: "TWO", index: 1 },
    ]);
    expect(acc!.map((d) => d.data)).toEqual(["ONE", "TWO"]);
  });

  it("treats index 0 as an index, not as missing", () => {
    let acc = mergeReasoningDetails(undefined, [text("x", { index: 0 })]);
    acc = mergeReasoningDetails(acc, [text("y")]);
    // The un-numbered entry is not part of block 0
    expect(acc).toEqual([text("x", { index: 0 }), text("y")]);
  });

  it.each([["1"], [Number.NaN], [null], [undefined]])(
    "does not take %j for an index",
    (index) => {
      let acc = mergeReasoningDetails(undefined, [
        text("x", { index } as object),
      ]);
      acc = mergeReasoningDetails(acc, [text("y")]);
      expect(acc).toHaveLength(1);
      expect(acc![0].text).toBe("xy");
    },
  );

  it("does not let a null or undefined field overwrite a value", () => {
    let acc = mergeReasoningDetails(undefined, [
      text("a", { index: 0, id: "r0", signature: "S" }),
    ]);
    acc = mergeReasoningDetails(acc, [
      text("b", { index: 0, id: null, signature: undefined } as object),
    ]);
    expect(acc).toEqual([text("ab", { index: 0, id: "r0", signature: "S" })]);
  });
});

describe("mergeReasoningDetails: shapes that carry no index (unchanged)", () => {
  it("joins summary fragments of the Responses API into one entry", () => {
    let acc = mergeReasoningDetails(undefined, [
      { type: "summary_text", text: "A" },
      { type: "reasoning_id", id: "rs_1" },
    ]);
    acc = mergeReasoningDetails(acc, [
      { type: "summary_text", text: "B" },
      { type: "reasoning_id", id: "rs_1" },
    ]);
    expect(acc).toEqual([
      { type: "summary_text", text: "AB" },
      { type: "reasoning_id", id: "rs_1" },
    ]);
  });

  it("keeps a Claude signature that arrives as the first delta", () => {
    expect(
      mergeReasoningDetails(undefined, [{ signature: "S" }] as any),
    ).toEqual([{ signature: "S" }]);
  });

  it("leaves a typeless entry out of a later delta, as before", () => {
    const acc = mergeReasoningDetails(
      [{ type: "reasoning.encrypted", data: "E" }],
      [{ signature: "S" }] as any,
    );
    expect(acc).toEqual([{ type: "reasoning.encrypted", data: "E" }]);
  });

  it("keeps a redacted block and its data", () => {
    expect(
      mergeReasoningDetails(undefined, [
        { type: "reasoning.encrypted", data: "REDACTED" },
      ]),
    ).toEqual([{ type: "reasoning.encrypted", data: "REDACTED" }]);
  });

  it("does not join a numbered block to an un-numbered entry of the same type", () => {
    let acc = mergeReasoningDetails(undefined, [text("a")]);
    acc = mergeReasoningDetails(acc, [text("b", { index: 0 })]);
    expect(acc).toEqual([text("a"), text("b", { index: 0 })]);
  });
});
