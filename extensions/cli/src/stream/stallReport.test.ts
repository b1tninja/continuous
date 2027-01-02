import { StreamStalledError } from "core/llm/streamDeadline.js";
import { LOOP_LIMITS } from "core/util/loopMode.js";
import { describe, expect, it } from "vitest";

import { isMidReplyDrop } from "./midReplyDrop.js";
import {
  loopFailureStop,
  loopStallStop,
  serveStallMessage,
  workerStallError,
} from "./stallReport.js";
import { stallFailure, stallOf } from "./streamStall.js";

const before = stallFailure(new StreamStalledError(600_000, false))!;
const during = stallFailure(new StreamStalledError(120_000, true))!;

describe("naming a stalled stream", () => {
  it("knows the error a turn fails with, and nothing else", () => {
    expect(stallOf(during)).toEqual({ silentMs: 120_000, sawChunk: true });
    expect(stallOf(new StreamStalledError(5, false))).toEqual({
      silentMs: 5,
      sawChunk: false,
    });
    for (const other of [new Error("stalled"), "x", undefined]) {
      expect(stallOf(other)).toBeUndefined();
      expect(workerStallError(other)).toBeUndefined();
      expect(loopStallStop(other)).toBeUndefined();
      expect(serveStallMessage(other)).toBeUndefined();
    }
  });

  it("says how long the model was silent", () => {
    expect(serveStallMessage(before)).toBe(
      'Error: The model\'s stream stalled: it sent nothing for 10 minutes, so the request was ended and not retried. The message is kept. Send "continue" to ask again, or allow a longer silence with CONTINUE_STREAM_STALL_SECONDS.',
    );
    expect(loopStallStop(during)).toBe(
      "The model's stream stalled: it was silent for 2 minutes in the middle of its reply, so the loop stopped. Resume to go on.",
    );
  });

  it("gives the reason a failed turn stopped the loop", () => {
    expect(loopFailureStop(during)).toBe(loopStallStop(during));
    expect(loopFailureStop(new Error("x"))).toBe(
      "A turn failed while the loop was running. Resume to go on.",
    );
  });

  it("still names a stall that carries no figures", () => {
    const bare = Object.assign(new Error("x"), { name: "StreamStalledError" });
    expect(workerStallError(bare)).toContain(
      "The model's stream stalled: it stopped sending.",
    );
  });

  it("fits an item's summary and is not taken for a failure to retry", () => {
    for (const error of [before, during]) {
      const worker = `The worker ended without reporting: ${workerStallError(error)}`;
      expect(worker.length).toBeLessThanOrEqual(LOOP_LIMITS.maxSummaryLength);
      for (const text of [
        worker,
        loopStallStop(error)!,
        serveStallMessage(error)!,
      ]) {
        expect(isMidReplyDrop(new Error(text))).toBe(false);
        expect(text.toLowerCase()).not.toMatch(
          /aborted|overloaded|premature|connection reset|socket hang up/,
        );
      }
    }
  });
});
