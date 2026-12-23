import { describe, expect, it } from "vitest";
import { QUIET_HINT_MS, subagentTimingText } from "./subagentTiming";

describe("subagentTimingText", () => {
  it("running: elapsed time and the last activity", () => {
    expect(
      subagentTimingText({
        live: true,
        startedAt: 0,
        lastActivityAt: 63_000,
        now: 75_000,
      }),
    ).toEqual({
      run: "1 min 15 s",
      last: "last activity 12 s ago",
      lastAgo: "12 s",
    });
  });

  it("running with no recorded activity: the run time only", () => {
    expect(subagentTimingText({ live: true, startedAt: 0, now: 5000 })).toEqual(
      { run: "5 s" },
    );
  });

  it("finished: the total, no last activity, no hint", () => {
    expect(
      subagentTimingText({
        live: false,
        startedAt: 0,
        endedAt: 42_000,
        lastActivityAt: 1000,
        now: 10_000_000,
      }),
    ).toEqual({ run: "42 s" });
  });

  it("gives nothing for a run with no start time", () => {
    expect(subagentTimingText({ live: false, now: 1 })).toEqual({});
  });

  it("hints after a long silence, and the hint asks for nothing to be repeated", () => {
    const quiet = subagentTimingText({
      live: true,
      startedAt: 0,
      lastActivityAt: 0,
      now: QUIET_HINT_MS,
    });
    expect(quiet.hint).toContain("Stop ends this run");
    expect(quiet.quiet).toBe(true);
    expect(quiet.hint).not.toMatch(/again|retry|repeat/i);
    expect(
      subagentTimingText({
        live: true,
        startedAt: 0,
        lastActivityAt: 0,
        now: QUIET_HINT_MS - 1,
      }).hint,
    ).toBeUndefined();
  });
});
