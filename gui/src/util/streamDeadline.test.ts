import * as core from "core/llm/streamDeadline";
import { describe, expect, it } from "vitest";
import { classifyRequestFailure } from "./requestFailures";
import {
  isStreamStalled,
  nextWithDeadline,
  StreamStalledError,
} from "./streamDeadline";

// The helper's own tests are in core/llm/streamDeadline.vitest.ts.
describe("streamDeadline in the editor", () => {
  it("is core's copy, so an error thrown there is recognised here", () => {
    expect(StreamStalledError).toBe(core.StreamStalledError);
    expect(nextWithDeadline).toBe(core.nextWithDeadline);
    expect(isStreamStalled(new core.StreamStalledError(1, true))).toBe(true);
  });

  it("a stall is not classified as an overload, which would be retried", () => {
    for (const e of [
      new StreamStalledError(120_000, true),
      new StreamStalledError(600_000, false),
    ]) {
      expect(classifyRequestFailure(e.message, undefined)).not.toBe(
        "overloaded",
      );
    }
  });
});
