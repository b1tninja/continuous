import type { PromptSegment } from "core/llm/promptSegments.js";
import { beforeEach, describe, expect, it } from "vitest";

import {
  cacheMissSnapshot,
  formatCacheMiss,
  noteRequestSegments,
  recordCacheOutcome,
  type RequestCacheFacts,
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

  const missAfter = (
    before: RequestCacheFacts,
    after: RequestCacheFacts,
    hash = "m1",
  ) => {
    noteRequestSegments(base("m1"), before);
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base(hash), after);
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    const s = cacheMissSnapshot();
    return s.lastRebuild?.cause ?? s.lastMiss?.cause;
  };

  it("counts a deliberate rebuild apart from misses", () => {
    expect(cacheMissSnapshot()).not.toHaveProperty("expectedRebuilds");
    missAfter({ model: "a" }, { model: "b" });
    expect(cacheMissSnapshot()).toMatchObject({
      misses: 0,
      expectedRebuilds: 1,
      lastRebuild: { rewrittenTokens: 1000, cause: "the model changed" },
    });
    expect(cacheMissSnapshot()).not.toHaveProperty("lastMiss");
    expect(formatCacheMiss()).toBe(
      "Prompt cache rebuilt once as expected (last: the model changed)",
    );
    noteRequestSegments(base("m9"), { model: "b" });
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    expect(formatCacheMiss()).toBe(
      "Prompt cache missed once; the last rewrote 1,000 tokens: an MCP server's tools changed; also rebuilt once as expected (last: the model changed)",
    );
  });

  it("counts more tool results left out to fit as a rebuild", () => {
    expect(missAfter({ leftOut: 0 }, { leftOut: 3 })).toContain("left out");
    resetCacheMiss();
    expect(missAfter({ leftOut: 3 }, { leftOut: 3 })).toBeUndefined();
  });

  it("names a model switch ahead of the segments it changed", () => {
    expect(missAfter({ model: "a" }, { model: "b" }, "m2")).toBe(
      "the model changed",
    );
  });

  it("names a compaction, and not the summary a resumed session starts with", () => {
    expect(missAfter({ checkpoint: "" }, { checkpoint: "c1" }, "m2")).toBe(
      "the conversation was compacted",
    );
    resetCacheMiss();
    expect(
      missAfter({ checkpoint: "c1" }, { checkpoint: "c1" }),
    ).toBeUndefined();
  });

  it("compares across a side request without counting it as a miss", () => {
    noteRequestSegments(base("m1"), { model: "a" });
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base("other"), { side: true });
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    noteRequestSegments(base("m1"), { model: "a" });
    recordCacheOutcome({ inputTokens: 1000, readTokens: 900, writeTokens: 0 });
    expect(cacheMissSnapshot().misses).toBe(0);
  });

  it("reports the share of input read from the cache", () => {
    expect(cacheMissSnapshot()).not.toHaveProperty("readShare");
    recordCacheOutcome({ inputTokens: 1000, readTokens: 0, writeTokens: 900 });
    recordCacheOutcome({ inputTokens: 2000, readTokens: 1000, writeTokens: 0 });
    expect(cacheMissSnapshot().readShare).toBe(0.333);
  });

  it("maps segment ids to causes and never guesses for first or none", () => {
    expect(segmentChangeCause("rules.user")).toContain("rule");
    expect(segmentChangeCause("env.date+git")).toContain("git");
    expect(segmentChangeCause("none")).toBeUndefined();
    expect(segmentChangeCause("first")).toBeUndefined();
  });
});
