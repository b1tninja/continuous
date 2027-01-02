import { describe, expect, it } from "vitest";

import type { ContextRecord } from "./record.js";
import { budgetLine, renderContext } from "./render.js";

const record: ContextRecord = {
  version: 1,
  basis: "last-request",
  model: { provider: "anthropic", model: "claude-x", windowTokens: 200_000 },
  usedTokens: 50_000,
  estimatedTokens: 48_000,
  scaled: true,
  estimated: true,
  fraction: 0.25,
  freeTokens: 140_000,
  reservedTokens: 10_000,
  compactAtTokens: 180_000,
  sections: [
    {
      id: "system",
      label: "System prompt",
      tokens: 1000,
      share: 0.005,
      parts: [{ id: "preamble", label: "Base prompt", tokens: 1000 }],
    },
    {
      id: "tools",
      label: "Tool definitions",
      tokens: 9000,
      share: 0.045,
      parts: [
        {
          id: "mcp:tracker",
          label: "MCP server tracker",
          tokens: 9000,
          callsThisSession: 0,
          tools: [
            { name: "find", tokens: 6000, callsThisSession: 0 },
            { name: "list", tokens: 3000, callsThisSession: 0 },
          ],
        },
      ],
    },
    {
      id: "toolResults",
      label: "Tool results",
      tokens: 40_000,
      share: 0.2,
      parts: [
        { id: "Read", label: "Read", tokens: 30_000 },
        { id: "Search", label: "Search", tokens: 10_000 },
      ],
    },
  ],
  largest: [
    { section: "toolResults", label: "Read result", tokens: 20_000, turn: 3 },
    {
      section: "tools",
      label: "Tool definitions: MCP server tracker",
      tokens: 9000,
    },
  ],
  cache: {
    prefixTokens: 41_200,
    changedTokens: 1300,
    firstChanged: "tools.mcp",
    cause: "an MCP server's tools changed",
    readTokens: 41_000,
    writeTokens: 1500,
  },
  totals: {
    input: 5000,
    output: 2000,
    cacheRead: 80_000,
    cacheWrite: 15_000,
    processedInput: 100_000,
  },
  cost: {
    usd: 0.1234,
    estimated: true,
    sources: [
      { kind: "curated", label: "Anthropic list prices", asOf: "2026-11-02" },
    ],
  },
  budgets: [
    {
      scope: "run",
      capUsd: 5,
      spentUsd: 1.25,
      remainingUsd: 3.75,
      fraction: 0.25,
      enforced: true,
      estimated: false,
    },
  ],
};

describe("renderContext", () => {
  it("prints the table, the largest items, the cache, usage and budget", () => {
    expect(renderContext(record, { now: 0 }))
      .toBe(`Context: 50,000 of 200,000 tokens (25%) on claude-x
[########......................]
Estimated split: the provider's count for the last request, shared out by size.

  System prompt             1,000   <1%
  Tool definitions          9,000    5%
    MCP server tracker      9,000  2 tools, not called
  Tool results             40,000   20%
    Read                   30,000
    Search                 10,000
  Free space              140,000   70%
  Reserved for the reply   10,000    5%
Automatic compaction starts at about 180,000 tokens; /compact runs it now.
/context all lists every tool.

Largest items:
  Read result (turn 3)                  20,000
  Tool definitions: MCP server tracker   9,000

Same as the request before: 41,200 tokens. Changed: 1,300 (an MCP server's tools changed).
  The provider read 41,000 tokens from its cache (96%) and wrote 1,500.

Session usage:
  Input 100,000 tokens processed: 5,000 uncached, 80,000 cache read, 15,000 cache write
  Output 2,000 tokens
  Cost: $0.1234 (estimate)
    Prices: Anthropic list prices, as of 2026-11-02

Run budget: $1.25 of $5.00 spent (25%), $3.75 left.`);
  });

  it("lists every tool with all, and folds long part lists otherwise", () => {
    expect(renderContext(record, { all: true })).toMatch(
      /find\s+6,000 {2}not called/,
    );
    const parts = Array.from({ length: 8 }, (_, i) => ({
      id: `t${i}`,
      label: `t${i}`,
      tokens: 100,
    }));
    const many = {
      ...record,
      sections: [{ ...record.sections[2], tokens: 800, parts }],
    };
    expect(renderContext(many)).toMatch(/2 more parts\s+200/);
    expect(renderContext(many, { all: true })).toContain("t7");
  });

  it("says when the figures are an estimate and the cost is unknown", () => {
    const text = renderContext({
      ...record,
      basis: "next-request",
      scaled: false,
      model: { ...record.model, windowAssumed: true },
      cost: { usd: "unknown", estimated: false, sources: [] },
      leftOutResults: 2,
    });
    expect(text).toContain("Estimate for the next request");
    expect(text).toContain("200,000 tokens is assumed");
    expect(text).toContain("Cost: not priced");
    expect(text).toContain("2 old tool results left out");
  });

  it("warns near the top when the context is over the window", () => {
    const over = renderContext({
      ...record,
      usedTokens: 212_000,
      freeTokens: 0,
    }).split("\n");
    expect(over[2]).toBe(
      "Over the window by 12,000 tokens. /compact summarises older turns; /clear starts over.",
    );
    expect(over.join("\n")).toContain(
      "Past the point where automatic compaction starts (about 180,000 tokens)",
    );
    expect(renderContext(record)).not.toContain("Over the window");
  });

  it("adds the run's cache summary, also without a comparison", () => {
    const cacheSummary = ["Prompt cache: 2 requests", "Prompt cache missed"];
    expect(renderContext(record, { cacheSummary })).toContain(
      `wrote 1,500.\n${cacheSummary.join("\n")}\n\nSession usage:`,
    );
    expect(
      renderContext({ ...record, cache: undefined }, { cacheSummary }),
    ).toContain(`9,000\n\n${cacheSummary.join("\n")}\n\nSession usage:`);
    expect(renderContext(record, { all: true })).not.toContain(
      "/context all lists every tool.",
    );
  });

  it("marks a partial cost as a lower bound", () => {
    const text = renderContext({
      ...record,
      cost: { usd: 2, partial: true, estimated: false, sources: [] },
    });
    expect(text).toContain(
      "Cost: at least $2.0000 (some requests have no price)",
    );
  });

  it("says when a budget is not enforced", () => {
    expect(
      budgetLine({
        scope: "run",
        capUsd: 5,
        spentUsd: "unknown",
        enforced: false,
        estimated: false,
      }),
    ).toBe(
      "Run budget: $5.00 cap, not enforced because the spend has no known price.",
    );
    expect(
      budgetLine({
        scope: "loop",
        capUsd: 5,
        spentUsd: "unknown",
        enforced: true,
        estimated: false,
      }),
    ).toBe("Loop budget: $5.00 cap, spend unknown.");
  });
});
