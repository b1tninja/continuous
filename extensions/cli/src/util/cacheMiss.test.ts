import type { PromptSegment } from "core/llm/promptSegments.js";
import { beforeEach, describe, expect, it } from "vitest";

import {
  cacheMissSnapshot,
  formatCacheMiss,
  noteRequestSegments,
  recordCacheOutcome,
  resetCacheMiss,
  segmentChangeCause,
} from "./cacheMiss.js";

const seg = (id: string, hash: string, region: PromptSegment["region"]) =>
  ({
    id,
    hash,
    region,
    source: "builtin",
    stability: "static",
    tokens: 10,
  }) as PromptSegment;

const base = (mcpHash: string) => [
  seg("tools.builtin@agent", "a", "tools"),
  seg("tools.mcp", mcpHash, "tools"),
  seg("preamble", "p", "system"),
  seg("history", "h", "history"),
];

describe("cacheMiss", () => {
  beforeEach(() => resetCacheMiss());

  it("names the first changed prefix segment as the cause", () => {
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base("m2"));
    recordCacheOutcome({ inputTokens: 1100, readTokens: 0, writeTokens: 1000 });
    const s = cacheMissSnapshot(Date.now());
    expect(s.misses).toBe(1);
    expect(s.lastMiss?.cause).toBe("an MCP server's tools changed");
    expect(s.lastMiss?.rewrittenTokens).toBe(1000);
    expect(formatCacheMiss()).toContain("an MCP server's tools changed");
  });

  it("leaves the cause out when no prefix segment changed", () => {
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1100, readTokens: 100, writeTokens: 0 });
    const s = cacheMissSnapshot();
    expect(s.misses).toBe(1);
    expect(s.lastMiss).not.toHaveProperty("cause");
    expect(formatCacheMiss()).not.toContain(":");
  });

  it("counts no miss when the cache was read", () => {
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1100, readTokens: 950, writeTokens: 50 });
    expect(cacheMissSnapshot().misses).toBe(0);
    expect(formatCacheMiss()).toBeUndefined();
  });

  it("does not call a provider that never cached a miss", () => {
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 0 });
    noteRequestSegments(base("m2"));
    recordCacheOutcome({ inputTokens: 1100, readTokens: 0, writeTokens: 0 });
    expect(cacheMissSnapshot().misses).toBe(0);
  });

  it("reports the age of the last miss in seconds", () => {
    noteRequestSegments(base("m1"));
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    recordCacheOutcome({
      inputTokens: 1000,
      readTokens: 0,
      writeTokens: 900,
      now: 10_000,
    });
    expect(cacheMissSnapshot(130_000).lastMiss?.secondsAgo).toBe(120);
  });

  it("maps segment ids to causes and never guesses for first or none", () => {
    expect(segmentChangeCause("rules.user")).toContain("rule");
    expect(segmentChangeCause("env.date+git")).toContain("git");
    expect(segmentChangeCause("none")).toBeUndefined();
    expect(segmentChangeCause("first")).toBeUndefined();
  });
});
