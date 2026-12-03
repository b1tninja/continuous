import { describe, expect, it } from "vitest";
import type { LoopCostMark, LoopState, TaskPlan } from "..";
import { loopCapStop, loopRequestsUsed } from "./loopCap";
import {
  createLoop,
  decideNext,
  describeLoopBudget,
  loopBudgetStop,
  setLoopBudget,
} from "./loopMode";
import { loopUsage } from "./loopUsage";

const T0 = new Date("2026-11-10T10:00:00Z");
const plan: TaskPlan = {
  items: [{ id: "1", text: "A", status: "pending" }],
  updatedAt: T0.toISOString(),
};

// Sonnet 4.6 lists at $3 in and $15 out per million tokens
function mark(
  requests: number,
  input = 0,
  output = 0,
  model = "claude-sonnet-4-6",
  provider = "anthropic",
): LoopCostMark {
  return {
    [`${provider}/${model}`]: {
      provider,
      model,
      requests,
      input,
      output,
      cacheRead: 0,
      cacheWrite: 0,
    },
  };
}

function loopWith(budget: object, start: LoopCostMark | undefined): LoopState {
  return createLoop(plan, {
    now: T0,
    sessionTokens: 0,
    costMark: start,
    budget: { maxTokens: 0, maxWallMs: 0, ...budget },
  });
}

describe("the loop's request cap", () => {
  it("counts the requests since the loop started, over every model", () => {
    const loop = loopWith({ maxTurns: 10 }, mark(4));
    expect(loopRequestsUsed(loop, mark(9))).toBe(5);
    expect(loopRequestsUsed(loop, undefined)).toBeUndefined();
    expect(loopRequestsUsed({ ...loop, costAtStart: undefined }, mark(9))).toBe(
      undefined,
    );
  });

  it("stops the loop at the cap with a structured budget", () => {
    const loop = loopWith({ maxTurns: 10 }, mark(4));
    expect(loopCapStop(loop, { costMark: mark(13) })).toBeUndefined();
    const stop = loopBudgetStop(loop, {
      now: T0,
      sessionTokens: 0,
      costMark: mark(14),
    });
    expect(stop?.reason).toBe("turns");
    expect(stop?.budget).toEqual({ kind: "turns", used: 10, max: 10 });
    expect(stop?.detail).toContain("10 model requests");
  });

  it("is no limit when 0 or missing, and when the host passes no totals", () => {
    const none = loopWith({}, mark(0));
    expect(loopCapStop(none, { costMark: mark(10_000) })).toBeUndefined();
    const capped = loopWith({ maxTurns: 10 }, mark(0));
    expect(loopCapStop(capped, {})).toBeUndefined();
  });
});

describe("the loop's dollar cap", () => {
  it("stops once the loop cost reaches the cap", () => {
    const loop = loopWith({ maxCostUsd: 3 }, mark(0));
    // 500k input is $1.50
    expect(loopCapStop(loop, { costMark: mark(1, 500_000) })).toBeUndefined();
    const stop = loopCapStop(loop, { costMark: mark(2, 1_000_000) });
    expect(stop?.reason).toBe("cost");
    expect(stop?.budget).toEqual({ kind: "cost", used: 3, max: 3 });
    expect(stop?.detail).toBe("The loop cost $3.00; its limit is $3.00.");
  });

  it("counts only the loop's own use, not the session before it", () => {
    const loop = loopWith({ maxCostUsd: 3 }, mark(5, 10_000_000));
    expect(
      loopCapStop(loop, { costMark: mark(6, 10_500_000) }),
    ).toBeUndefined();
  });

  it("refuses the next request when its estimate would pass the cap", () => {
    const loop = loopWith({ maxCostUsd: 3 }, mark(0));
    const now = mark(1, 500_000);
    expect(
      loopCapStop(loop, { costMark: now, nextRequestUsd: 1 }),
    ).toBeUndefined();
    const stop = loopCapStop(loop, { costMark: now, nextRequestUsd: 1.6 });
    expect(stop?.reason).toBe("cost");
    expect(stop?.detail).toContain("next request");
  });

  it("stops a loop whose model has no price, instead of running past the cap", () => {
    const start = mark(0);
    const loop = loopWith({ maxCostUsd: 5 }, start);
    const now = { ...mark(1, 100, 0), ...mark(3, 100, 0, "llama3", "ollama") };
    const stop = loopCapStop(loop, { costMark: now });
    expect(stop?.reason).toBe("cost");
    expect(stop?.detail).toContain("ollama/llama3 has no price");
    // Without a dollar cap the same loop is not stopped
    const open = loopWith({}, start);
    expect(loopCapStop(open, { costMark: now })).toBeUndefined();
  });

  it("is checked between items by decideNext", () => {
    const loop = loopWith({ maxCostUsd: 1 }, mark(0));
    const action = decideNext(loop, plan, {
      now: T0,
      sessionTokens: 0,
      costMark: mark(2, 1_000_000),
    });
    expect(action).toMatchObject({ kind: "stop", reason: "cost" });
    expect(
      decideNext(loop, plan, { now: T0, sessionTokens: 0, costMark: mark(1) }),
    ).toMatchObject({ kind: "run" });
  });
});

describe("changing the caps while the loop runs", () => {
  const loop = loopWith({}, mark(0));

  it("takes dollars as a number and requests as a whole number", () => {
    const r = setLoopBudget(loop, { maxCostUsd: 2.5, maxTurns: 200 });
    expect(r.ok && r.loop.budget).toMatchObject({
      maxCostUsd: 2.5,
      maxTurns: 200,
    });
    const cleared =
      r.ok && setLoopBudget(r.loop, { maxCostUsd: 0, maxTurns: 0 });
    expect(cleared && cleared.ok && cleared.loop.budget.maxCostUsd).toBe(0);
  });

  it("refuses values out of range, and a fractional request count", () => {
    expect(setLoopBudget(loop, { maxCostUsd: -1 }).ok).toBe(false);
    expect(setLoopBudget(loop, { maxCostUsd: Number.NaN }).ok).toBe(false);
    expect(setLoopBudget(loop, { maxCostUsd: 0.001 }).ok).toBe(false);
    expect(setLoopBudget(loop, { maxTurns: 2.5 }).ok).toBe(false);
    expect(setLoopBudget(loop, { maxTurns: 3 }).ok).toBe(false);
  });

  it("is named in the limits line and in the usage the controls show", () => {
    const capped = loopWith({ maxCostUsd: 4, maxTurns: 50 }, mark(0));
    expect(describeLoopBudget(capped.budget)).toContain("$4.00, 50 requests");
    const usage = loopUsage(capped, {
      now: T0,
      sessionTokens: 0,
      costMark: mark(20, 1_000_000),
    });
    expect(usage.costMax).toBe(4);
    expect(usage.turns).toMatchObject({ used: 20, max: 50, left: 30 });
    expect(usage.cost).toBeCloseTo(3, 6);
  });
});
