import { describe, expect, it } from "vitest";
import { formatMessageTime, formatRunTime } from "./messageTime";

describe("a message's time", () => {
  const now = new Date(2026, 11, 10, 15, 30).getTime();

  it("is the time of day today, in the locale, with the full date for the hover", () => {
    const at = new Date(2026, 11, 10, 9, 5).getTime();
    const time = formatMessageTime(at, now, "en-US")!;
    expect(time.short).toBe("9:05 AM");
    expect(time.full).toContain("December 10, 2026");
    expect(time.iso).toBe(new Date(at).toISOString());
    const afternoon = new Date(2026, 11, 10, 14, 5).getTime();
    expect(formatMessageTime(afternoon, now, "en-US")!.short).toBe("2:05 PM");
    expect(formatMessageTime(afternoon, now, "de-DE")!.short).toBe("14:05");
  });

  it("carries the date for an earlier day, and the year for an earlier year", () => {
    const yesterday = new Date(2026, 11, 9, 18, 0).getTime();
    expect(formatMessageTime(yesterday, now, "en-US")!.short).toBe(
      "Dec 9, 6:00 PM",
    );
    const lastYear = new Date(2025, 0, 2, 8, 0).getTime();
    expect(formatMessageTime(lastYear, now, "en-US")!.short).toContain("2025");
  });

  it("is nothing for an item saved before times were kept", () => {
    expect(formatMessageTime(undefined, now)).toBeUndefined();
    expect(formatMessageTime(Number.NaN, now)).toBeUndefined();
    expect(formatMessageTime(0, now)).toBeUndefined();
  });

  it("gives a tool call's run time", () => {
    expect(formatRunTime(850)).toBe("850 ms");
    expect(formatRunTime(4_200)).toBe("4.2 s");
    expect(formatRunTime(59_990)).toBe("1 m");
    expect(formatRunTime(125_000)).toBe("2 m 5 s");
    expect(formatRunTime(-1)).toBeUndefined();
  });
});
