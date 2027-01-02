import fs from "fs";
import os from "os";
import path from "path";

import type { LoopState, TaskPlan } from "core/index.js";
import { StreamStalledError } from "core/llm/streamDeadline.js";
import { createLoop, startItemRun } from "core/util/loopMode.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/index.js", async (actual) => ({
  ...(await actual<typeof import("../services/index.js")>()),
  initializeServices: vi.fn(async () => undefined),
}));

import { resetPolicyLevels } from "../permissions/policyLevels.js";
import { services } from "../services/index.js";
import {
  createSession,
  getCurrentSession,
  getSessionLoop,
  updateSessionLoop,
} from "../session.js";
import { stallFailure } from "../stream/streamStall.js";
import { savePlan } from "../tools/presentPlan.js";
import {
  heldTurn,
  partialHeldTurn,
  registerFlowServices,
  resetFlowState,
  ScriptedLlm,
  waitUntil,
} from "../ui/__tests__/TUIChat.flowHarness.js";

import { nextLoopTurn } from "./loopDriver.js";
import {
  resetLoopMemory,
  setRunningLoopParallel,
  startLoopFromPlan,
} from "./loopSession.js";
import { resetLoopWaveDeps, setLoopWaveDeps, startWave } from "./loopWave.js";
import {
  failedWorkerOutput,
  runLoopWorker,
  type LoopWorkerInput,
  type LoopWorkerMessage,
  type LoopWorkerOutput,
} from "./loopWorker.js";

const PLAN: TaskPlan = {
  items: [{ id: "1", text: "Lexer", status: "pending" }],
  updatedAt: "2026-11-10T00:00:00Z",
};

/** The stalled request a worker's turn fails with. */
const stalled = (silentMs = 120_000, sawChunk = true) =>
  stallFailure(new StreamStalledError(silentMs, sawChunk))!;

describe("a stalled stream in a Loop worker", () => {
  let cwd: string;
  const realSend = process.send;

  beforeEach(async () => {
    await resetFlowState();
    resetPolicyLevels();
    updateSessionLoop(undefined);
    resetLoopMemory();
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cn-worker-stall-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
  });

  afterEach(async () => {
    process.send = realSend;
    resetLoopWaveDeps();
    updateSessionLoop(undefined);
    resetLoopMemory();
    await resetFlowState();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  /** Runs the worker process's entry point here, over a fake IPC channel. */
  async function runWorker(llm: ScriptedLlm): Promise<LoopWorkerOutput> {
    await registerFlowServices({ llm, mode: "normal" });
    await services.toolPermissions.doInitialize({
      mode: "normal",
      isHeadless: true,
    });
    vi.spyOn(process, "chdir").mockImplementation(() => undefined);
    const before = process.listeners("message");
    let answer!: (output: LoopWorkerOutput) => void;
    const answered = new Promise<LoopWorkerOutput>((r) => (answer = r));
    process.send = ((msg: LoopWorkerMessage) => {
      if (msg.type === "result") answer(msg.result);
      return true;
    }) as any;
    await runLoopWorker();
    const listener = process
      .listeners("message")
      .find((l) => !before.includes(l))!;
    const now = new Date();
    const input: LoopWorkerInput = {
      worktree: cwd,
      options: {},
      loop: startItemRun(
        createLoop(PLAN, { now, sessionTokens: 0 }),
        "1",
        0,
        now,
      ),
      plan: PLAN,
      prompt: "Build the lexer.",
    };
    (listener as any)({ type: "run-item", input });
    try {
      return await answered;
    } finally {
      process.removeListener("message", listener);
    }
  }

  it("names the stall in the worker's error and does not send the request again", async () => {
    vi.stubEnv("CONTINUE_STREAM_STALL_SECONDS", "0.2");
    const llm = new ScriptedLlm([partialHeldTurn("Half a", " reply").turn]);
    const output = await runWorker(llm);
    expect(output.error).toMatch(
      /^The model's stream stalled: it was silent for \d+ seconds in the middle of its reply\. The request was ended and not retried/,
    );
    expect(output.error).not.toContain("shown above");
    expect(output.patch).toBe("");
    expect(output.report).toBeUndefined();
    expect(llm.requests).toHaveLength(1);
  }, 60000);

  it("names a stall before the first chunk too", async () => {
    vi.stubEnv("CONTINUE_STREAM_STALL_SECONDS", "0.1");
    const llm = new ScriptedLlm([heldTurn([]).turn]);
    const output = await runWorker(llm);
    expect(output.error).toContain(
      "The model's stream stalled: it sent nothing for",
    );
    expect(llm.requests).toHaveLength(1);
  }, 60000);

  it("leaves any other failure as it was", () => {
    expect(failedWorkerOutput(new Error("boom"), 1).error).toBe("boom");
    expect(failedWorkerOutput("odd", 1).error).toBe("odd");
  });

  it("puts the stall in the item's report and counts the run as one attempt", async () => {
    await registerFlowServices({ llm: new ScriptedLlm([]), mode: "auto" });
    createSession([]);
    await services.chatHistory.initialize(getCurrentSession(), false);
    const runs: string[] = [];
    const applied: string[] = [];
    setLoopWaveDeps({
      worktrees: {
        create: async (id) => `/wt/${id}`,
        apply: async (patch) => {
          applied.push(patch);
          return { ok: true };
        },
        remove: async () => undefined,
      },
      runWorker: async (input) => {
        runs.push(input.loop.current!.itemId!);
        return failedWorkerOutput(stalled(), 120);
      },
    });
    await savePlan(
      {
        title: "Work",
        plan: "The work.",
        todos: [
          { text: "A", files: ["a.ts"] },
          { text: "B", files: ["b.ts"] },
        ],
      },
      cwd,
    );
    startLoopFromPlan("auto");
    setRunningLoopParallel(true);
    const loop = (): LoopState => getSessionLoop()!;
    const wave = async () => {
      const step = nextLoopTurn(services.chatHistory.getHistory().length);
      if (step?.kind !== "wave") throw new Error(`no wave: ${step?.kind}`);
      await startWave(step.itemIds, () => undefined);
      await waitUntil(
        () => loop().parallel === undefined,
        "the wave to end",
        () => undefined,
      );
    };

    await wave();
    // One run each: the wave itself tries nothing again
    expect(runs).toEqual(["1", "2"]);
    expect(applied).toEqual([]);
    expect(loop().items[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(loop().items[0].summary).toBe(
      "The worker ended without reporting: The model's stream stalled: it was silent for 2 minutes in the middle of its reply. The request was ended and not retried, this run's changes were dropped, and the run counts as one attempt.",
    );

    // The loop's attempts limit bounds how often the item runs again
    await wave();
    expect(runs).toHaveLength(4);
    expect(loop().items[0]).toMatchObject({ status: "failed", attempts: 2 });
    expect(loop().items[0].summary).toContain("stream stalled");
  }, 60000);
});
