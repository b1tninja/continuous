import type { LoopState, ModelUsage, SessionUsage } from "core/index.js";
import { describe, expect, it } from "vitest";

import { RunBudget } from "../budget/runBudget.js";

import { budgetProgress, contextCost, contextTotals } from "./spend.js";

const priced = { provider: "anthropic", model: "claude-sonnet-5-5" };

const modelUsage = (over: Partial<ModelUsage> = {}): ModelUsage => ({
  ...priced,
  requests: 2,
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 3000,
  cacheWriteTokens: 1000,
  cost: 0.5,
  pricedRequests: 2,
  priceSource: {
    kind: "curated",
    label: "Anthropic list prices",
    url: "https://example.test/pricing",
    asOf: "2026-11-02",
  },
  ...over,
});

const usage = (over: Partial<ModelUsage> = {}): SessionUsage => ({
  promptTokens: 5000,
  completionTokens: 500,
  promptTokensDetails: { cachedTokens: 3000, cacheWriteTokens: 1000 },
  totalCost: over.cost ?? 0.5,
  byModel: { "anthropic/claude-sonnet-5-5": modelUsage(over) },
});

const run = (spent: number | "unknown", model = priced) =>
  new RunBudget({
    limits: { maxBudgetUsd: 4 },
    model,
    spentUsd: () => spent,
  });

describe("context totals and cost", () => {
  it("splits processed input", () => {
    expect(contextTotals(usage())).toEqual({
      input: 1000,
      output: 500,
      cacheRead: 3000,
      cacheWrite: 1000,
      processedInput: 5000,
    });
    expect(contextTotals(undefined).processedInput).toBe(0);
  });

  it("gives the recorded cost and its source, without the source's address", () => {
    expect(contextCost(usage())).toEqual({
      usd: 0.5,
      estimated: false,
      sources: [
        { kind: "curated", label: "Anthropic list prices", asOf: "2026-11-02" },
      ],
    });
  });

  it("marks catalogue prices and partial totals", () => {
    const cost = contextCost(
      usage({
        pricedRequests: 1,
        priceEstimate: { source: "openrouter", fetchedAt: "2026-11-10" },
      }),
    );
    expect(cost).toMatchObject({ usd: 0.5, partial: true, estimated: true });
  });

  it("never shows an unpriced session as zero", () => {
    expect(contextCost(usage({ cost: 0, pricedRequests: 0 }))?.usd).toBe(
      "unknown",
    );
    expect(
      contextCost({ promptTokens: 0, completionTokens: 0, totalCost: 0 }),
    ).toBeUndefined();
  });
});

describe("budgetProgress", () => {
  it("reports spend against the run's cap", () => {
    expect(budgetProgress({ run: run(1) })).toEqual([
      {
        scope: "run",
        capUsd: 4,
        spentUsd: 1,
        remainingUsd: 3,
        fraction: 0.25,
        enforced: true,
        estimated: false,
      },
    ]);
  });

  it("says a cap on an unpriced model or unknown spend is not enforced", () => {
    for (const b of [
      run(0, { provider: "nowhere", model: "mystery" }),
      run("unknown"),
    ]) {
      expect(budgetProgress({ run: b })[0]).toMatchObject({
        spentUsd: "unknown",
        enforced: false,
      });
    }
  });

  it("is empty without a dollar cap", () => {
    const turns = new RunBudget({
      limits: { maxTurns: 3 },
      model: priced,
      spentUsd: () => 0,
    });
    expect(budgetProgress({ run: turns })).toEqual([]);
    expect(budgetProgress({})).toEqual([]);
  });

  it("reports a loop's cost limit", () => {
    const loop = { budget: { maxCostUsd: 10 }, costAtStart: {} } as LoopState;
    const [b] = budgetProgress({ loop, usage: usage() });
    expect(b).toMatchObject({ scope: "loop", capUsd: 10, enforced: true });
    expect(b.spentUsd).toBeGreaterThan(0);
    const unpriced = usage({ provider: "nowhere", model: "mystery" });
    expect(budgetProgress({ loop, usage: unpriced })[0]).toMatchObject({
      spentUsd: "unknown",
      enforced: true,
    });
    expect(
      budgetProgress({ loop, loopMark: () => undefined })[0],
    ).toMatchObject({ spentUsd: "unknown", enforced: false });
  });
});
