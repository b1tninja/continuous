import { describe, expect, it } from "vitest";

import type { McpProbeResult } from "./probeMcpServer";
import { describeProbe } from "./probeOutcome";
import {
  aboutTokens,
  describeToolCost,
  estimateToolCost,
  heaviestTools,
  noteForToolCost,
  shareOfWindow,
  toolCostOf,
  toolCostNote,
  TOOL_COST_NOTE_THRESHOLD,
} from "./toolCost";

const tool = (name: string) => ({
  name,
  description: "",
  truncated: false,
  instructionLike: [],
});

const connected = (count: number): McpProbeResult => ({
  ok: true,
  status: "connected",
  durationMs: 500,
  timeoutMs: 20_000,
  transport: "stdio",
  tools: Array.from({ length: count }, (_, i) => tool(`t${i}`)),
  resources: [],
  prompts: [],
  errors: [],
  infos: [],
  stderr: { lines: [], truncated: false },
  hints: [],
  needsSignIn: false,
  notice: "",
});

describe("estimateToolCost", () => {
  it("uses 100 to 125 tokens a tool", () => {
    expect(estimateToolCost(3)).toEqual({ low: 300, high: 375, heavy: false });
    expect(estimateToolCost(0)).toEqual({ low: 0, high: 0, heavy: false });
  });

  it("is heavy only above the threshold", () => {
    expect(estimateToolCost(16).heavy).toBe(false);
    expect(estimateToolCost(16).high).toBe(TOOL_COST_NOTE_THRESHOLD);
    expect(estimateToolCost(17).heavy).toBe(true);
  });
});

describe("cost sentences", () => {
  it("says nothing for no tools", () => {
    expect(describeToolCost(0)).toBe("");
  });

  it("gives the range with a thousands separator", () => {
    expect(describeToolCost(20)).toBe(
      "Its tools add about 2,000 to 2,500 tokens to every request.",
    );
  });

  it("adds the note only above the threshold", () => {
    expect(toolCostNote(16)).toBe("");
    expect(toolCostNote(17)).toContain("2,000");
  });
});

describe("measured cost", () => {
  it("prefers the measured size over the per-tool range", () => {
    expect(toolCostOf(30, 1240.4)).toEqual({
      low: 1240,
      high: 1240,
      heavy: false,
    });
    expect(aboutTokens(toolCostOf(30, 1240))).toBe("about 1,240 tokens");
  });

  it("uses the same threshold for a measured size", () => {
    expect(noteForToolCost(toolCostOf(3, TOOL_COST_NOTE_THRESHOLD))).toBe("");
    expect(noteForToolCost(toolCostOf(3, 2001))).toBe(toolCostNote(17));
  });

  it("falls back to the range without a measurement", () => {
    for (const none of [undefined, 0, Number.NaN]) {
      expect(toolCostOf(3, none)).toEqual(estimateToolCost(3));
    }
    expect(aboutTokens(toolCostOf(3))).toBe("about 300 to 375 tokens");
    expect(toolCostOf(0, 500)).toEqual(estimateToolCost(0));
  });
});

describe("describeProbe cost", () => {
  it("shows the cost line without a note for a small server", () => {
    const o = describeProbe({ ran: true, result: connected(4) });
    expect(o.costLine).toBe(
      "Its tools add about 400 to 500 tokens to every request.",
    );
    expect(o.details.join(" ")).not.toContain("That is a lot");
  });

  it("adds the note for a heavy server", () => {
    const o = describeProbe({ ran: true, result: connected(30) });
    expect(o.details.join(" ")).toContain("That is a lot");
  });

  it("has no cost line for a server with no tools", () => {
    expect(describeProbe({ ran: true, result: connected(0) }).costLine).toBe(
      undefined,
    );
  });
});

describe("share of the window and heaviest tools", () => {
  it("gives the share only for a known window", () => {
    expect(shareOfWindow(toolCostOf(5, 5000), 200_000)).toBe(
      "2.5% of a 200,000-token context window",
    );
    expect(shareOfWindow(toolCostOf(5, 4000), 32_000)).toBe(
      "13% of a 32,000-token context window",
    );
    expect(shareOfWindow(toolCostOf(1, 100), 1_000_000)).toBe(
      "under 0.1% of a 1,000,000-token context window",
    );
    expect(shareOfWindow(toolCostOf(5, 5000))).toBe("");
  });

  it("names the heaviest tools of several", () => {
    const t = (name: string, tokens: number) => ({ name, tokens });
    expect(heaviestTools([t("a", 1200)])).toBe("");
    expect(heaviestTools([t("a", 100), t("b", 1500)])).toBe(
      "Heaviest: b (1,500).",
    );
    expect(heaviestTools([t("a", 1), t("b", 4), t("c", 3), t("d", 2)])).toBe(
      "Heaviest: b (4), c (3), d (2).",
    );
  });
});
