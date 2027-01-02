import { describe, expect, it } from "vitest";
import type { LoopBudget, LoopCostMark, LoopState, TaskPlan } from "..";
import {
  loopBudgetWarning,
  loopBudgetWarnings,
  loopCapNoteDue,
} from "./loopBudgetWarning";
import {
  hasLoopCap,
  loopCapProblems,
  loopCostMarkOf,
  reportPassesCap,
} from "./loopCap";
import {
  createLoop,
  decideNext,
  finishItemRun,
  resumeLoop,
  startItemRun,
  stopLoop,
} from "./loopMode";
import {
  costLimitUsage,
  describeCostLimitUsage,
  describeRequestUsage,
  loopUsage,
} from "./loopUsage";
import { loopWaitingFor } from "./loopWaiting";

const T0 = new Date("2026-11-10T10:00:00Z");
const plan: TaskPlan = {
  items: [{ id: "1", text: "A", status: "pending" }],
  updatedAt: T0.toISOString(),
};
const SONNET = { provider: "anthropic", model: "claude-sonnet-4-6" };
const LOCAL = { provider: "ollama", model: "llama3" };

// Sonnet 4.6 lists at $3 per million input tokens
function mark(requests: number, input = 0, m = SONNET): LoopCostMark {
  return {
    [`${m.provider}/${m.model}`]: {
      ...m,
      requests,
      input,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  };
}

function loopWith(budget: Partial<LoopBudget>): LoopState {
  return createLoop(plan, {
    now: T0,
    sessionTokens: 0,
    costMark: {},
    budget: { maxTokens: 0, maxWallMs: 0, ...budget },
  });
}

const running = (budget: Partial<LoopBudget>) =>
  startItemRun(loopWith(budget), "1", 0, T0);

describe("the cost and request meters", () => {
  it("says what was used of each limit", () => {
    const u = loopUsage(loopWith({ maxCostUsd: 6, maxTurns: 1000 }), {
      now: T0,
      sessionTokens: 0,
      costMark: mark(250, 1_000_000),
    });
    expect(costLimitUsage(u)).toMatchObject({ max: 6, fraction: 0.5 });
    expect(describeCostLimitUsage(u)).toBe("$3.00 of $6.00");
    expect(describeRequestUsage(u.turns)).toBe("250 of 1,000 requests");
  });

  it("gives an unknown cost no share of its limit", () => {
    const u = { cost: "unknown" as const, costMax: 5 };
    expect(costLimitUsage(u)).toBeUndefined();
    expect(describeCostLimitUsage(u)).toBe("cost unknown, limit $5.00");
    expect(costLimitUsage({ cost: 2, costMax: 0 })).toBeUndefined();
    expect(describeCostLimitUsage({ cost: 2, costMax: 0 })).toBe("$2.00");
  });

  it("counts requests without a limit", () => {
    const free = { max: 0, left: undefined, fraction: undefined };
    expect(describeRequestUsage({ ...free, used: 1 })).toBe("1 request");
    expect(describeRequestUsage({ ...free, used: 7 })).toBe("7 requests");
  });
});

describe("the 80% warning", () => {
  const usage = (loop: LoopState, costMark: LoopCostMark, tokens = 0) =>
    loopUsage(loop, { now: T0, sessionTokens: tokens, costMark });

  it("names the limit and its figures from 80%", () => {
    const loop = loopWith({ maxCostUsd: 5 });
    expect(loopBudgetWarning(loop, usage(loop, mark(3, 1_300_000)))).toBe(
      undefined,
    );
    const w = loopBudgetWarning(loop, usage(loop, mark(4, 1_340_000)));
    expect(w?.kind).toBe("cost");
    expect(w?.text).toBe(
      "The loop has used 80% of its cost budget ($4.02 of $5.00).",
    );
  });

  it("shows the limit closest to its end", () => {
    const loop = loopWith({ maxTurns: 100, maxTokens: 10_000 });
    const u = usage(loop, mark(85), 9_000);
    expect(loopBudgetWarnings(u).map((w) => w.kind)).toEqual([
      "tokens",
      "turns",
    ]);
    expect(loopBudgetWarning(loop, u)?.text).toBe(
      "The loop has used 90% of its token budget (9K of 10K tokens).",
    );
  });

  it("covers time, and never reads 100%", () => {
    const loop = loopWith({ maxWallMs: 60 * 60_000 });
    const u = loopUsage(loop, {
      now: new Date(T0.getTime() + 60 * 60_000 - 1),
      sessionTokens: 0,
    });
    expect(loopBudgetWarning(loop, u)?.text).toContain(
      "99% of its time budget",
    );
  });

  it("is silent at the limit, on a stopped loop and for an unknown cost", () => {
    const loop = loopWith({ maxTurns: 10, maxCostUsd: 5 });
    expect(loopBudgetWarning(loop, usage(loop, mark(10)))).toBeUndefined();
    expect(
      loopBudgetWarning(loop, usage(loop, mark(2, 5_000_000, LOCAL))),
    ).toBeUndefined();
    const stopped = stopLoop(loop, "stopped", "x");
    expect(loopBudgetWarning(stopped, usage(loop, mark(9)))).toBeUndefined();
  });
});

describe("the 80% note for the model", () => {
  it("is due once per limit", () => {
    const loop = running({ maxCostUsd: 3.5, maxTurns: 10 });
    const ctx = { now: T0, costMark: mark(8, 1_000_000) };
    const first = loopCapNoteDue(loop, ctx)!;
    expect(first.kind).toBe("cost");
    expect(first.note).toBe(
      'Note: the loop has used 85% of its cost budget ($3.00 of $3.50). The loop stops at the limit, so work toward a point where you can report with finish_item. Report "done" only if the item is finished; if you cannot finish it, say what is left in the summary and report "later" with a reminder.',
    );
    const second = loopCapNoteDue(first.loop, ctx)!;
    expect(second.kind).toBe("turns");
    expect(second.note).toContain("80% of its request budget (8 of 10");
    expect(loopCapNoteDue(second.loop, ctx)).toBeUndefined();
  });

  it("is due again for a changed limit and after a resume", () => {
    const loop = running({ maxTurns: 10 });
    const told = loopCapNoteDue(loop, { now: T0, costMark: mark(8) })!.loop;
    const raised = { ...told, budget: { ...told.budget, maxTurns: 20 } };
    expect(loopCapNoteDue(raised, { now: T0, costMark: mark(16) })?.kind).toBe(
      "turns",
    );
    const later = new Date(T0.getTime() + 60_000);
    const resumed = startItemRun(
      resumeLoop(stopLoop(told, "turns", "x"), {
        now: later,
        sessionTokens: 0,
        costMark: mark(10),
      }),
      "1",
      0,
      later,
    );
    expect(
      loopCapNoteDue(resumed, { now: later, costMark: mark(18) })?.kind,
    ).toBe("turns");
  });

  it("is due again in a later run with a context of its own", () => {
    const ctx = { now: T0, costMark: mark(8), finishTool: "FinishItem" };
    const first = loopCapNoteDue(running({ maxTurns: 10 }), ctx)!;
    expect(first.note).toContain("report with FinishItem.");
    const next = startItemRun(first.loop, "1", 12, T0);
    expect(loopCapNoteDue(next, ctx)?.kind).toBe("turns");
    // One shared context still holds the note
    const shared = loopCapNoteDue(
      { ...running({ maxTurns: 10 }), freshContext: false },
      ctx,
    )!;
    expect(
      loopCapNoteDue(startItemRun(shared.loop, "1", 12, T0), ctx),
    ).toBeUndefined();
  });

  it("is not due outside a run, after its report, or at a limit", () => {
    const ctx = { now: T0, costMark: mark(8, 1_000_000) };
    expect(loopCapNoteDue(loopWith({ maxTurns: 10 }), ctx)).toBeUndefined();
    const loop = running({ maxTurns: 10 });
    const reported = {
      ...loop,
      current: { ...loop.current!, report: { outcome: "done" as const } },
    };
    expect(loopCapNoteDue(reported, ctx)).toBeUndefined();
    expect(
      loopCapNoteDue(running({ maxTurns: 10, maxCostUsd: 2 }), ctx),
    ).toBeUndefined();
    expect(loopCapNoteDue(running({}), ctx)).toBeUndefined();
  });
});

describe("finishing on the request that reaches a cap", () => {
  const ctx = { now: T0, sessionTokens: 0, costMark: mark(10) };
  const reported = (check?: string) =>
    finishItemRun(running({ maxTurns: 10 }), { outcome: "done" }, { check });

  it("lets only a lone report through a cost or request cap", () => {
    expect(reportPassesCap("turns", ["finish_item"])).toBe(true);
    expect(reportPassesCap("cost", ["FinishItem"], "FinishItem")).toBe(true);
    expect(reportPassesCap("turns", ["finish_item", "read_file"])).toBe(false);
    expect(reportPassesCap("turns", ["read_file"])).toBe(false);
    expect(reportPassesCap("turns", [])).toBe(false);
    expect(reportPassesCap("tokens", ["finish_item"])).toBe(false);
  });

  it("ends a finished loop as done", () => {
    expect(decideNext(reported(), plan, ctx)).toMatchObject({
      kind: "stop",
      reason: "done",
    });
  });

  it("runs the last check first", () => {
    const checked = { ...plan, items: [{ ...plan.items[0], check: "make" }] };
    expect(decideNext(reported("make"), checked, ctx)).toMatchObject({
      kind: "check",
    });
    // A check that cannot run leaves the cap in force
    expect(decideNext(reported("make"), plan, ctx)).toMatchObject({
      reason: "turns",
    });
  });

  it("stops at the cap when a request would still be needed", () => {
    expect(
      decideNext({ ...reported(), replanRequested: true }, plan, ctx),
    ).toMatchObject({ reason: "turns" });
    expect(decideNext(loopWith({ maxTurns: 10 }), plan, ctx)).toMatchObject({
      reason: "turns",
    });
    const tokens = finishItemRun(running({ maxTokens: 100 }), {
      outcome: "done",
    });
    expect(
      decideNext(tokens, plan, { ...ctx, sessionTokens: 100 }),
    ).toMatchObject({ reason: "tokens" });
  });
});

describe("whether a cap can be set", () => {
  const loop = loopWith({});

  it("takes both on a priced model", () => {
    expect(loopCapProblems(loop, { costMark: {}, models: [SONNET] })).toEqual(
      {},
    );
    expect(hasLoopCap(loop)).toBe(false);
    expect(hasLoopCap(loopWith({ maxTurns: 10 }))).toBe(true);
  });

  it("refuses a cost cap on a model without a price, and keeps requests", () => {
    const ahead = loopCapProblems(loop, {
      costMark: {},
      models: [SONNET, { ...LOCAL, title: "Llama" }],
    });
    expect(ahead.cost).toContain("Llama has no price here");
    expect(ahead.turns).toBeUndefined();
    const used = loopCapProblems(loop, {
      costMark: mark(1, 100, LOCAL),
      models: [SONNET],
    });
    expect(used.cost).toContain("ollama/llama3 has no price here");
  });

  it("refuses both when usage by model was not recorded", () => {
    const old = { ...loop, costAtStart: undefined };
    const problems = loopCapProblems(old, { costMark: {} });
    expect(problems.cost).toContain("not recorded");
    expect(problems.turns).toBe(problems.cost);
  });

  it("reads zero totals of a new session as nothing used", () => {
    const zero = { promptTokens: 0, completionTokens: 0, totalCost: 0 };
    expect(loopCostMarkOf(zero)).toEqual({});
    expect(loopCostMarkOf({ ...zero, promptTokens: 5 })).toBeUndefined();
    expect(loopCostMarkOf(undefined)).toEqual({});
  });

  it("judges a stopped loop from its resume", () => {
    const stopped = stopLoop(loop, "cost", "x");
    expect(
      loopCapProblems(stopped, {
        costMark: mark(1, 100, LOCAL),
        models: [SONNET],
      }),
    ).toEqual({});
  });

  it("says on the status line which cap stopped the loop", () => {
    expect(loopWaitingFor(stopLoop(loop, "cost", "x"))?.text).toContain(
      "cost limit reached",
    );
    expect(loopWaitingFor(stopLoop(loop, "turns", "x"))?.text).toContain(
      "request limit reached",
    );
  });
});
