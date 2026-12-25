import { describe, expect, it } from "vitest";

import {
  eventDetail,
  eventDuration,
  eventStamp,
  formatMcpEvent,
  MCP_EVENT_DETAIL_MAX,
  MCP_EVENT_REPEAT_WINDOW_MS,
  McpEventHistory,
  McpEventKind,
} from "./lifecycleEvents";

const T0 = Date.UTC(2026, 11, 21, 16, 44, 50);

describe("eventDuration", () => {
  it.each([
    [0, "0 ms"],
    [850, "850 ms"],
    [2_100, "2.1 s"],
    [9_949, "9.9 s"],
    [10_000, "10 s"],
    [59_400, "59 s"],
    [60_000, "1 min"],
    [185_000, "3 min 5 s"],
    [3_600_000, "1 h"],
    [7_440_000, "2 h 4 min"],
  ])("%d ms reads %s", (ms, text) => {
    expect(eventDuration(ms)).toBe(text);
  });

  it("gives nothing for a negative or non-finite span", () => {
    expect(eventDuration(-1)).toBe("");
    expect(eventDuration(Number.NaN)).toBe("");
    expect(eventDuration(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("eventStamp", () => {
  it("is month-day and time, padded, in UTC when asked", () => {
    expect(eventStamp(Date.UTC(2026, 0, 3, 4, 5, 6), true)).toBe(
      "01-03 04:05:06",
    );
    expect(eventStamp(T0, true)).toBe("12-21 16:44:50");
  });
});

describe("eventDetail", () => {
  it("is one line, trimmed", () => {
    expect(eventDetail("  a\n\n b\t c  ")).toBe("a b c");
  });

  it("is undefined for nothing", () => {
    expect(eventDetail(undefined)).toBeUndefined();
    expect(eventDetail("")).toBeUndefined();
    expect(eventDetail("   \n ")).toBeUndefined();
  });

  it("is capped, with an ellipsis, and never longer than the cap", () => {
    const long = eventDetail("x".repeat(1_000))!;
    expect(long.length).toBeLessThanOrEqual(MCP_EVENT_DETAIL_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(eventDetail("x".repeat(MCP_EVENT_DETAIL_MAX))).toBe(
      "x".repeat(MCP_EVENT_DETAIL_MAX),
    );
  });

  it("scrubs a recognised secret", () => {
    const secret = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const out = eventDetail(`failed with token ${secret} in the header`)!;
    expect(out).not.toContain(secret);
  });
});

describe("formatMcpEvent", () => {
  const base = { at: T0, lastAt: T0, count: 1 };

  it("a plain event", () => {
    expect(
      formatMcpEvent({ ...base, kind: McpEventKind.Disconnected }, true),
    ).toBe("12-21 16:44:50  disconnected");
  });

  it("a connect says how long it took", () => {
    expect(
      formatMcpEvent(
        { ...base, kind: McpEventKind.Connected, durationMs: 2_100 },
        true,
      ),
    ).toBe("12-21 16:44:50  connected (2.1 s)");
  });

  it("a stop says how long the server had been up, and why", () => {
    expect(
      formatMcpEvent(
        {
          ...base,
          kind: McpEventKind.Stopped,
          durationMs: 4_000_000,
          detail: "the server stopped",
        },
        true,
      ),
    ).toBe("12-21 16:44:50  stopped after 1 h 6 min up: the server stopped");
  });

  it("a repeated event says how many and when last", () => {
    expect(
      formatMcpEvent(
        {
          ...base,
          kind: McpEventKind.Failed,
          detail: "timed out",
          count: 3,
          lastAt: T0 + 20_000,
        },
        true,
      ),
    ).toBe("12-21 16:44:50  did not start: timed out  (x3, last 16:45:10)");
  });
});

describe("McpEventHistory", () => {
  it("keeps events in order", () => {
    const h = new McpEventHistory();
    h.add(McpEventKind.Disconnected, {}, T0);
    h.add(McpEventKind.Connected, { durationMs: 1_000 }, T0 + 1_000);
    expect(h.list().map((e) => e.kind)).toEqual([
      McpEventKind.Disconnected,
      McpEventKind.Connected,
    ]);
    expect(h.last()?.kind).toBe(McpEventKind.Connected);
  });

  it("counts the same event again inside the window instead of adding a line", () => {
    const h = new McpEventHistory();
    h.add(McpEventKind.Failed, { detail: "timed out" }, T0);
    h.add(McpEventKind.Failed, { detail: "timed out" }, T0 + 5_000);
    h.add(McpEventKind.Failed, { detail: "timed out" }, T0 + 10_000);
    expect(h.list()).toHaveLength(1);
    expect(h.list()[0]).toMatchObject({
      count: 3,
      at: T0,
      lastAt: T0 + 10_000,
    });
  });

  it("does not merge a different detail or kind, or one after the window", () => {
    const h = new McpEventHistory();
    h.add(McpEventKind.Failed, { detail: "timed out" }, T0);
    h.add(McpEventKind.Failed, { detail: "refused" }, T0 + 1_000);
    h.add(McpEventKind.Stopped, { detail: "refused" }, T0 + 2_000);
    h.add(
      McpEventKind.Stopped,
      { detail: "refused" },
      T0 + 2_000 + MCP_EVENT_REPEAT_WINDOW_MS + 1,
    );
    expect(h.list()).toHaveLength(4);
  });

  it("merges exactly at the edge of the window", () => {
    const h = new McpEventHistory();
    h.add(McpEventKind.Failed, {}, T0);
    h.add(McpEventKind.Failed, {}, T0 + MCP_EVENT_REPEAT_WINDOW_MS);
    expect(h.list()).toHaveLength(1);
  });

  it("is bounded: the oldest go first and the view says so", () => {
    const h = new McpEventHistory(3);
    for (let i = 0; i < 5; i++) {
      h.add(McpEventKind.Disconnected, { detail: `n${i}` }, T0 + i * 1_000);
    }
    expect(h.list().map((e) => e.detail)).toEqual(["n2", "n3", "n4"]);
    const v = h.view(true);
    expect(v.truncated).toBe(true);
    expect(v.lines).toBe(3);
  });

  it("is not truncated until something is dropped", () => {
    const h = new McpEventHistory(3);
    h.add(McpEventKind.Disconnected, {}, T0);
    expect(h.view(true).truncated).toBe(false);
  });

  it("an empty history has an empty view", () => {
    expect(new McpEventHistory().view()).toEqual({
      text: "",
      lines: 0,
      truncated: false,
    });
  });

  it("the view is one line per event", () => {
    const h = new McpEventHistory();
    h.add(McpEventKind.Disconnected, {}, T0);
    h.add(McpEventKind.Connected, { durationMs: 2_000 }, T0 + 2_000);
    expect(h.view(true).text).toBe(
      "12-21 16:44:50  disconnected\n12-21 16:44:52  connected (2.0 s)",
    );
  });

  it("scrubs and caps what it is given", () => {
    const h = new McpEventHistory();
    const e = h.add(McpEventKind.Failed, { detail: "a\n".repeat(500) }, T0);
    expect(e.detail!.includes("\n")).toBe(false);
    expect(e.detail!.length).toBeLessThanOrEqual(MCP_EVENT_DETAIL_MAX);
  });
});
