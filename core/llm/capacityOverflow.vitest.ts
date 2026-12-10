import { describe, expect, it } from "vitest";

import { isCapacityOverflow, parseCapacityOverflow } from "./capacityOverflow";

const BASALT =
  "Error streaming response: the KV pool had no room for this conversation to grow while every running request waited for room; the conversation is kept, so asking again continues it";

describe("parseCapacityOverflow", () => {
  it("reads Basalt's in-stream error as a capacity overflow", () => {
    expect(parseCapacityOverflow(BASALT)).toEqual({});
    expect(isCapacityOverflow(BASALT)).toBe(true);
  });

  it("reads other wordings that name the KV cache or pool", () => {
    for (const message of [
      "KV cache is full",
      "the kv-cache was full, request preempted",
      "no free space in the KV cache",
      "KV pool out of blocks",
    ]) {
      expect(isCapacityOverflow(message), message).toBe(true);
    }
  });

  it("takes the size when the message gives one", () => {
    expect(
      parseCapacityOverflow("KV cache is full at 625,000 positions"),
    ).toEqual({ positions: 625000 });
  });

  it("is not a context overflow, and not any other error", () => {
    for (const message of [
      "prompt is too long: 1067710 tokens > 1000000 maximum",
      "This model's maximum context length is 128000 tokens. However, your messages resulted in 130001 tokens",
      "CUDA out of memory",
      "overloaded_error",
      "429 Too Many Requests",
      "The response was cancelled mid-stream. Try again. (Premature Close).",
      "",
    ]) {
      expect(isCapacityOverflow(message), message).toBe(false);
    }
    expect(parseCapacityOverflow(undefined)).toBeUndefined();
  });
});
