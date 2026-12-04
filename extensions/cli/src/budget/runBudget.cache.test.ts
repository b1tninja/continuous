import { costOf } from "core/util/costOf.js";
import { describe, expect, it, vi } from "vitest";

import { RunBudget } from "./runBudget.js";

vi.mock("../util/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const model = { provider: "anthropic", model: "claude-sonnet-5-5" };
const IN = 100_000;

function budget() {
  return new RunBudget({
    limits: { maxBudgetUsd: 5 },
    model,
    spentUsd: () => 0,
  });
}

function usd(input: number, cacheRead: number, output = 1024) {
  const r = costOf({ input, output, cacheRead, cacheWrite: 0 }, model);
  if (r.amount === "unknown") throw new Error("model has no price");
  return r.amount;
}

describe("RunBudget estimate and the cache read share", () => {
  it("prices every input token at the full rate before a request has been seen", () => {
    expect(budget().estimateUsd(IN)).toBeCloseTo(usd(IN, 0), 10);
  });

  it("discounts by the share the previous request read from the cache", () => {
    const b = budget();
    b.beforeCall(IN);
    b.afterCall(500, 0.8);
    const estimate = b.estimateUsd(IN)!;
    // The output estimate is the largest reply so far
    expect(estimate).toBeCloseTo(usd(IN * 0.2, IN * 0.8, 500), 10);
    expect(estimate).toBeLessThan(usd(IN, 0, 500));
  });

  it("never goes below the model's cache read price", () => {
    const b = budget();
    b.beforeCall(IN);
    b.afterCall(500, 5);
    expect(b.estimateUsd(IN)).toBeCloseTo(usd(0, IN, 500), 10);
    expect(b.estimateUsd(IN)!).toBeGreaterThan(0);
  });

  it("forgets the share after a compaction", () => {
    const b = budget();
    b.beforeCall(IN);
    b.afterCall(500, 0.9);
    b.noteCompaction();
    expect(b.estimateUsd(IN)).toBeCloseTo(usd(IN, 0, 500), 10);
  });

  it("keeps the last share when a reply reports none", () => {
    const b = budget();
    b.beforeCall(IN);
    b.afterCall(500, 0.5);
    b.afterCall(500, undefined);
    expect(b.estimateUsd(IN)).toBeCloseTo(usd(IN * 0.5, IN * 0.5, 500), 10);
  });

  it("lets a cached request through that the full-rate estimate would refuse", () => {
    const full = usd(IN, 0, 1024);
    const cached = usd(IN * 0.1, IN * 0.9, 1024);
    expect(cached).toBeLessThan(full);
    const cap = (full + cached) / 2;
    const make = () =>
      new RunBudget({
        limits: { maxBudgetUsd: cap },
        model,
        spentUsd: () => 0,
      });
    expect(make().beforeCall(IN)?.reason).toBe("budget");
    const b = make();
    expect(b.beforeCall(10)).toBeUndefined();
    b.afterCall(undefined, 0.9);
    expect(b.beforeCall(IN)).toBeUndefined();
  });
});
