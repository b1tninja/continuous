import fs from "fs";
import os from "os";
import path from "path";

import type {
  LoopBudget,
  LoopState,
  SessionUsage,
  TaskPlan,
} from "core/index.js";
import { loopRequestsUsed } from "core/util/loopCap.js";
import { loopCostUsed } from "core/util/loopCost.js";
import {
  createLoop,
  finishParallelRun,
  startParallelRun,
} from "core/util/loopMode.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/index.js", async (actual) => ({
  ...(await actual<typeof import("../services/index.js")>()),
  initializeServices: vi.fn(async () => undefined),
}));
vi.mock("../commands/review/worktree.js", async (actual) => ({
  ...(await actual<typeof import("../commands/review/worktree.js")>()),
  captureWorktreeDiff: () => "",
}));

import { setActiveRunBudget, startRunLimits } from "../budget/runLimits.js";
import { resetPolicyLevels } from "../permissions/policyLevels.js";
import {
  serviceContainer,
  SERVICE_NAMES,
  services,
} from "../services/index.js";
import {
  createSession,
  getSessionLoop,
  getSessionUsage,
  trackSessionUsage,
  updateSessionLoop,
  updateSessionTaskPlan,
} from "../session.js";
import {
  chunk,
  messageText,
  registerFlowServices,
  resetFlowState,
  ScriptedLlm,
  testModel,
  toolTurn,
  waitUntil,
  type ScriptTurn,
} from "../ui/__tests__/TUIChat.flowHarness.js";
import type { CarriedUsage } from "../usageLedger.js";

import {
  resetLoopMemory,
  sessionCostMark,
  sessionTokens,
} from "./loopSession.js";
import {
  recordWorkerUsage,
  resetLoopWaveDeps,
  setLoopWaveDeps,
  startWave,
} from "./loopWave.js";
import {
  runLoopItemHere,
  type LoopWorkerInput,
  type LoopWorkerMessage,
  type LoopWorkerOutput,
} from "./loopWorker.js";
import { forgetWorkerUsage } from "./workerUsage.js";

// $3 per million input tokens
const PRICED = {
  ...testModel,
  provider: "anthropic",
  name: "Sonnet",
  model: "claude-sonnet-4-6",
  defaultCompletionOptions: { contextLength: 2_000_000, maxTokens: 1000 },
};
const KEY = "anthropic/claude-sonnet-4-6";
const PLAN: TaskPlan = {
  items: [
    { id: "1", text: "Lexer", status: "pending", files: ["a.ts"] },
    { id: "2", text: "Parser", status: "pending", files: ["b.ts"] },
  ],
  updatedAt: "2026-11-10T00:00:00Z",
};

const withUsage = (chunks: any[], input: number): ScriptTurn => [
  ...chunks,
  {
    ...chunk({}),
    choices: [],
    usage: { prompt_tokens: input, completion_tokens: 0 },
  },
];
const finish = (input: number) =>
  withUsage(toolTurn("FinishItem", { outcome: "done", summary: "ok" }), input);
const note = (input: number) =>
  withUsage(toolTurn("RemindMe", { note: "Use LL(1)." }, "r1"), input);

/** A worker's cumulative usage: `requests` requests, `input` tokens in all. */
function used(requests: number, input: number): CarriedUsage {
  const cost = (input * 3) / 1e6;
  return {
    promptTokens: input,
    completionTokens: 0,
    totalCost: cost,
    byModel: {
      [KEY]: {
        provider: PRICED.provider,
        model: PRICED.model,
        requests,
        inputTokens: input,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cost,
        pricedRequests: requests,
      },
    },
  };
}

/** What the parent spent before the wave. */
const spendBefore = (input: number) =>
  trackSessionUsage(
    (input * 3) / 1e6,
    { promptTokens: input, completionTokens: 0 },
    PRICED.provider,
    PRICED.model,
  );

function wave(budget: Partial<LoopBudget>): LoopState {
  const now = new Date();
  const loop = createLoop(PLAN, {
    now,
    sessionTokens: sessionTokens(),
    costMark: sessionCostMark(),
    budget: { maxTokens: 0, maxWallMs: 0, ...budget },
  });
  return startParallelRun(startParallelRun(loop, "1", now), "2", now);
}

describe("usage of a parallel worker", () => {
  let cwd: string;
  const realSend = process.send;

  beforeEach(async () => {
    await resetFlowState();
    resetPolicyLevels();
    updateSessionLoop(undefined);
    createSession([]);
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cn-worker-usage-"));
  });
  afterEach(async () => {
    process.send = realSend;
    resetLoopWaveDeps();
    updateSessionLoop(undefined);
    await resetFlowState();
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  async function runWorker(
    loop: LoopState,
    turns: ScriptTurn[],
    baselineUsage: SessionUsage = getSessionUsage(),
  ) {
    const llm = new ScriptedLlm(turns);
    await registerFlowServices({ llm, mode: "normal" });
    serviceContainer.registerValue(SERVICE_NAMES.MODEL, {
      llmApi: llm.api,
      model: PRICED,
      assistant: { name: "t", version: "1", models: [PRICED] },
      authConfig: null,
    });
    await services.toolPermissions.doInitialize({
      mode: "normal",
      isHeadless: true,
    });
    vi.spyOn(process, "chdir").mockImplementation(() => undefined);
    const reports: any[] = [];
    process.send = ((msg: LoopWorkerMessage) => {
      if (msg.type === "usage") reports.push(JSON.parse(JSON.stringify(msg)));
      return true;
    }) as any;
    const input: LoopWorkerInput = {
      worktree: cwd,
      options: {},
      plan: PLAN,
      prompt: "Build the lexer.",
      baselineUsage: JSON.parse(JSON.stringify(baselineUsage)),
      loop: {
        ...loop,
        current: {
          kind: "item",
          itemId: "1",
          historyIndex: 0,
          startedAt: loop.parallel![0].startedAt,
        },
      },
    };
    const output = await runLoopItemHere(input);
    return { output, reports, llm };
  }

  it("runs under a cost limit and reports its own usage by model", async () => {
    spendBefore(100_000);
    const loop = wave({ maxCostUsd: 5 });
    spendBefore(100_000);
    const { output, reports, llm } = await runWorker(loop, [
      note(200_000),
      finish(100_000),
    ]);
    expect(llm.requests).toHaveLength(2);
    expect(output.report?.outcome).toBe("done");
    expect(output.usage.promptTokens).toBe(300_000);
    expect(output.usage.byModel?.[KEY]).toMatchObject({
      requests: 2,
      inputTokens: 300_000,
    });
    expect(output.usage.totalCost).toBeCloseTo(0.9, 6);
    expect(reports).toHaveLength(2);
    expect(reports[0].usage.byModel[KEY].requests).toBe(1);
    expect(reports[0].reporting).toBeUndefined();
    expect(reports[1].reporting).toBe(true);
  }, 60000);

  it("counts the parent's earlier spend against the worker's limit", async () => {
    const loop = wave({ maxCostUsd: 2 });
    spendBefore(500_000);
    const { output, llm } = await runWorker(loop, [note(200_000), finish(10)]);
    expect(llm.requests).toHaveLength(1);
    expect(output.report).toBeUndefined();
  }, 60000);

  it("keeps the report made on the request that reaches the limit", async () => {
    const { output } = await runWorker(wave({ maxTurns: 2 }), [
      note(100),
      finish(100),
    ]);
    expect(output.report?.outcome).toBe("done");
  }, 60000);

  it("tells the worker of a limit an earlier run was told of", async () => {
    const loop = wave({ maxTurns: 10 });
    for (let i = 0; i < 8; i++) spendBefore(100);
    const { llm } = await runWorker(
      { ...loop, capWarned: { since: loop.startedAt, turns: 10 } },
      [note(100), finish(100)],
    );
    const second = llm.requests[1].messages.map(messageText).join("\n");
    expect(second).toContain("90% of its request budget");
    expect(second).toContain("report with FinishItem");
  }, 60000);

  it("hands back the options of a question it answered", async () => {
    const loop = wave({});
    const { output } = await runWorker(
      { ...loop, policy: { plan: "permissive", questions: "delegate" } },
      [
        withUsage(
          toolTurn("HoldQuestion", {
            question: "Drop the table?",
            kind: "blocking",
            type: "irreversible",
            options: ["keep", "drop (recommended)"],
          }),
          100,
        ),
        finish(100),
      ],
    );
    expect(output.questions[0].options).toEqual(["keep", "drop (recommended)"]);
    const after = finishParallelRun(
      { ...loop, policy: { plan: "permissive", questions: "delegate" } },
      "1",
      output,
      new Date(),
    );
    expect(after.autoDecisions?.[0]).toMatchObject({
      basis: "recommended",
      text: "Auto-answered: Drop the table? -> drop",
    });
  }, 60000);
});

describe("a wave's usage in the parent", () => {
  let cwd: string;
  beforeEach(async () => {
    await resetFlowState();
    resetPolicyLevels();
    resetLoopMemory();
    await registerFlowServices({ llm: new ScriptedLlm([]), mode: "auto" });
    createSession([]);
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cn-wave-usage-"));
  });
  afterEach(async () => {
    setActiveRunBudget(undefined);
    resetLoopWaveDeps();
    forgetWorkerUsage("1");
    forgetWorkerUsage("2");
    updateSessionLoop(undefined);
    resetLoopMemory();
    await resetFlowState();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it("is priced and counted per request, once", () => {
    updateSessionLoop(wave({ maxCostUsd: 5, maxTurns: 20 }));
    expect(recordWorkerUsage("1", used(3, 300_000))).toBe(true);
    expect(recordWorkerUsage("1", used(4, 400_000))).toBe(true);
    expect(recordWorkerUsage("2", used(2, 100_000))).toBe(true);
    const loop = getSessionLoop()!;
    expect(loopCostUsed(loop, sessionCostMark()).amount).toBeCloseTo(1.5, 6);
    expect(loopRequestsUsed(loop, sessionCostMark())).toBe(6);
    expect(getSessionUsage().totalCost).toBeCloseTo(1.5, 6);
    expect(sessionTokens()).toBe(500_000);
  });

  it("stops the wave when the workers together reach the cost limit", () => {
    updateSessionLoop(wave({ maxCostUsd: 2 }));
    expect(recordWorkerUsage("1", used(1, 400_000))).toBe(true);
    expect(recordWorkerUsage("2", used(1, 400_000))).toBe(false);
    expect(getSessionLoop()).toMatchObject({
      stopReason: "cost",
      stopBudget: { kind: "cost", max: 2 },
    });
  });

  it("still stops on usage that names no model", () => {
    updateSessionLoop(wave({ maxCostUsd: 2 }));
    expect(
      recordWorkerUsage("1", { promptTokens: 100, completionTokens: 0 }),
    ).toBe(false);
    expect(getSessionLoop()?.stopDetail).toContain("has no price");
  });

  it("counts toward --max-budget-usd and ends the wave there", () => {
    const budget = startRunLimits({ maxBudgetUsd: 1 }, PRICED, {
      homeDir: cwd,
      warn: () => undefined,
    })!;
    updateSessionLoop(wave({}));
    expect(recordWorkerUsage("1", used(1, 200_000))).toBe(true);
    expect(budget.spentUsd).toBeCloseTo(0.6, 6);
    expect(recordWorkerUsage("2", used(1, 200_000))).toBe(false);
    expect(budget.stop?.reason).toBe("budget");
    expect(getSessionLoop()?.stopDetail).toContain("A run limit was reached");
  });

  async function runWave(
    budget: Partial<LoopBudget>,
    run: (itemId: string, signal: AbortSignal) => Promise<LoopWorkerOutput>,
  ) {
    updateSessionTaskPlan(PLAN);
    updateSessionLoop({
      ...wave(budget),
      parallel: undefined,
      items: PLAN.items.map((i) => ({
        id: i.id,
        status: "pending",
        attempts: 0,
      })),
    });
    let settled = 0;
    setLoopWaveDeps({
      worktrees: {
        create: async (id) => `/wt/${id}`,
        apply: async () => ({ ok: true }),
        remove: async () => undefined,
      },
      runWorker: (input, signal) => run(input.loop.current!.itemId!, signal),
    });
    await startWave(["1", "2"], () => settled++);
    await waitUntil(
      () => settled === 2,
      "the wave to end",
      () => undefined,
    );
    return getSessionLoop()!;
  }

  const ended = (o: Partial<LoopWorkerOutput>): LoopWorkerOutput => ({
    questions: [],
    reminders: [],
    patch: "",
    usage: { promptTokens: 0, completionTokens: 0 },
    duration: 1,
    ...o,
  });

  it("keeps a report made at the limit and stops the other workers", async () => {
    let siblingStopped = false;
    const loop = await runWave({ maxTurns: 10 }, async (id, signal) => {
      if (id === "2") {
        await new Promise((r) => signal.addEventListener("abort", r));
        siblingStopped = true;
        return ended({ error: "The worker was stopped." });
      }
      expect(recordWorkerUsage(id, used(10, 1000), true)).toBe(true);
      return ended({ report: { outcome: "done" }, usage: used(10, 1000) });
    });
    expect(siblingStopped).toBe(true);
    expect(loop.stopReason).toBe("turns");
    expect(loop.items.map((i) => i.status)).toEqual(["done", "pending"]);
    expect(loop.items[0].usage?.cost).toBeCloseTo(0.003, 6);
  });

  it("keeps what a failed worker had reported", async () => {
    const loop = await runWave({}, async (id) => {
      recordWorkerUsage(id, used(2, 1000));
      return ended({ error: "The worker exited with code 1." });
    });
    expect(loop.items[0].usage).toMatchObject({ tokens: 1000 });
    expect(loop.items[0].usage?.cost).toBeCloseTo(0.003, 6);
    expect(getSessionUsage().promptTokens).toBe(2000);
  });
});
