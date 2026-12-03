import { describe, expect, it } from "vitest";

import type { McpProbeResult } from "./probeMcpServer";
import { describeProbe } from "./probeOutcome";
import {
  describeToolCost,
  estimateToolCost,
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
