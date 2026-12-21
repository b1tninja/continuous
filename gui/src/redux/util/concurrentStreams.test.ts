import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../util/chatDebugLog", () => ({ noteAgentCut: vi.fn() }));

import { noteAgentCut } from "../../util/chatDebugLog";
import {
  OVERLAP_NOTICE,
  reportOverlap,
  requestOverlaps,
} from "./concurrentStreams";

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("requestOverlaps", () => {
  it("is false for the first request of a session", () => {
    expect(requestOverlaps(undefined)).toBe(false);
  });

  it("is false once the previous request has ended", () => {
    expect(requestOverlaps({ endedAt: 100 })).toBe(false);
    expect(requestOverlaps({ endedAt: 0 })).toBe(false);
  });

  it("is true while the previous request is still streaming", () => {
    expect(requestOverlaps({})).toBe(true);
    expect(requestOverlaps({ endedAt: undefined })).toBe(true);
  });
});

describe("reportOverlap", () => {
  it("writes to the console and the debug log for an overlap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(reportOverlap({})).toBe(true);
    expect(warn).toHaveBeenCalledWith(OVERLAP_NOTICE);
    expect(noteAgentCut).toHaveBeenCalledWith(OVERLAP_NOTICE);
  });

  it("writes nothing when there is none", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(reportOverlap(undefined)).toBe(false);
    expect(reportOverlap({ endedAt: 5 })).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(noteAgentCut).not.toHaveBeenCalled();
  });
});
