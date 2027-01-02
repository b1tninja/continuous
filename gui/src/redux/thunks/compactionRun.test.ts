import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeActivity,
  selectActivityInput,
} from "../../util/streamActivity";
import {
  addBoundaryReport,
  addRequestUsageToSession,
  applyPreparedSummary,
  setCompactionPlan,
  setPreparedCompaction,
  streamUpdate,
} from "../slices/sessionSlice";
import { resetSessionDeltaState } from "../util/sessionDelta";
import {
  cloudModel,
  deferred,
  filler,
  localModel,
  loopState,
  setupLoop,
  toolRound,
  withReportedTokens,
} from "./compactionRecovery.fixture";
import {
  compactAtToolRound,
  compactionFailureReason,
  explainCompactionBlocked,
  toolRoundCompactionNeed,
} from "./compactAtToolRound";
import {
  failureOf,
  resetCompactionMemory,
  stopRequest,
} from "./compactionFlights";
import {
  agentLoopRunning,
  type CompactionPreparer,
  currentCompactionPlan,
  estimatedFill,
  prepareCompaction,
  startCompactionPreparer,
  usablePreparedCompaction,
} from "./prepareCompaction";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

let preparer: CompactionPreparer | undefined;
afterEach(() => {
  preparer?.stop();
  preparer = undefined;
  resetSessionDeltaState();
  resetCompactionMemory();
  vi.useRealTimers();
});

type T = ReturnType<typeof setupLoop>;

function grow(t: T, rounds: number, from = 100, tokens = 4000) {
  for (let r = 0; r < rounds; r++) {
    t.append(...toolRound(from + r, filler(`g${from + r}`, tokens)));
  }
}

const report = () =>
  addBoundaryReport({
    content: "A command ended.",
    metadata: { source: "background-commands", keys: ["command-ended:k:1"] },
  });

const usage = (tokens: number, side?: boolean) =>
  addRequestUsageToSession({
    provider: localModel.provider,
    model: localModel.model,
    usage: { promptTokens: Math.floor(tokens), completionTokens: 0 },
    ...(side && { side }),
  });

const last = (t: T) => t.getState().session.history.length - 1;
const summaries = (t: T) =>
  t
    .getState()
    .session.history.flatMap((h, i) => (h.conversationSummary ? [i] : []));

function watch(t: T) {
  preparer = startCompactionPreparer({
    getState: t.getState,
    dispatch: t.dispatch,
    subscribe: t.store.subscribe,
  });
  return preparer;
}

describe("prepared summaries", () => {
  it("survive the count dipping under the prepare threshold", async () => {
    const t = setupLoop(loopState(18));
    const plan = currentCompactionPlan(t.getState())!;
    watch(t);
    await vi.waitFor(() =>
      expect(t.getState().session.preparedCompaction?.status).toBe("ready"),
    );
    t.dispatch(usage(plan.tokens.total * 0.7));
    grow(t, 1, 100, 10);
    expect(currentCompactionPlan(t.getState())).toBeUndefined();
    expect(usablePreparedCompaction(t.getState(), last(t))?.index).toBe(
      plan.spanEnd - 1,
    );
    // Back over the threshold: the same summary, no second request
    t.dispatch(usage(plan.tokens.total));
    grow(t, 1, 200, 10);
    await new Promise((r) => setTimeout(r, 20));
    expect(currentCompactionPlan(t.getState())?.spanEnd).toBe(plan.spanEnd);
    expect(t.calls).toHaveLength(1);
  });

  it("survive the stored plan being lost", async () => {
    const t = setupLoop(loopState(18));
    await t.dispatch(prepareCompaction());
    const end = t.getState().session.preparedCompaction!.spanEnd;
    grow(t, 3);
    t.dispatch(setCompactionPlan(undefined));
    expect(currentCompactionPlan(t.getState())?.spanEnd).toBe(end);
    expect(await t.run()).toBe("applied-prepared");
    expect(summaries(t)).toEqual([end - 1]);
  });

  it("are kept when the count changes while they are made", async () => {
    const t = setupLoop(loopState(18));
    const plan = currentCompactionPlan(t.getState())!;
    t.answerWith(async () => {
      t.dispatch(usage(plan.tokens.total * 0.7));
      return { summary: "Kept." };
    });
    expect((await t.dispatch(prepareCompaction())).payload).toBe("ready");
  });

  it("are replaced once the tail after them is too long", async () => {
    const t = setupLoop(loopState(18));
    await t.dispatch(prepareCompaction());
    const end = t.getState().session.preparedCompaction!.spanEnd;
    grow(t, 8);
    expect(usablePreparedCompaction(t.getState(), last(t))).toBeUndefined();
    expect(currentCompactionPlan(t.getState())!.spanEnd).toBeGreaterThan(end);
  });

  it("are not used with planned compaction off", async () => {
    const t = setupLoop(loopState(18));
    await t.dispatch(prepareCompaction());
    const state = t.getState();
    const off = {
      ...state,
      config: {
        ...state.config,
        config: {
          ...state.config.config,
          selectedModelByRole: {
            ...state.config.config.selectedModelByRole,
            chat: {
              ...localModel,
              contextManagement: { plannedCompaction: false },
            },
          },
        },
      },
    };
    expect(usablePreparedCompaction(off, last(t))).toBeUndefined();
  });
});

describe("a background summary still being made", () => {
  async function inFlight(model = localModel, rounds = 18) {
    const t = setupLoop(loopState(rounds, model));
    const pending = deferred();
    t.answerWith(() => pending.promise);
    void t.dispatch(prepareCompaction());
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    return { t, pending };
  }

  it("is waited for and saved, with no second request", async () => {
    const { t, pending } = await inFlight();
    grow(t, 3);
    const run = t.run();
    const shown = Object.values(t.getState().session.compactionLoading);
    expect(shown[0]?.requestId).toBe(t.calls[0].requestId);
    pending.resolve({ summary: "From the background." });
    expect(await run).toBe("summarized");
    expect(t.calls).toHaveLength(1);
    expect(t.posts.filter((p) => p[0] === "abort")).toHaveLength(0);
    expect(t.summaryAt(t.calls[0].index)).toContain("From the background.");
    expect(t.getState().session.compactionLoading).toEqual({});
  });

  it("is stopped by Stop while the turn waits for it", async () => {
    const { t, pending } = await inFlight();
    grow(t, 3);
    const stop = new AbortController();
    const run = t.run(stop.signal);
    stop.abort();
    expect(t.posts).toContainEqual(["abort", undefined, t.calls[0].requestId]);
    pending.resolve({ error: "aborted", aborted: true });
    expect(await run).toBe("aborted");
    expect(summaries(t)).toEqual([]);
  });

  it("falls back to one request of its own when it fails", async () => {
    const { t, pending } = await inFlight();
    grow(t, 3);
    const run = t.run();
    t.answerWith(async () => ({ summary: "Second." }));
    pending.resolve({ error: "The model returned no summary", aborted: false });
    expect(await run).toBe("summarized");
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1].lighter).toBe(true);
  });

  it("is waited for on a cloud model too, since it is already paid for", async () => {
    const model = {
      ...cloudModel,
      contextManagement: { plannedCompaction: true },
    };
    const { t, pending } = await inFlight(model, 20);
    const need = {
      plan: currentCompactionPlan(t.getState())!,
      model,
    };
    const run = compactAtToolRound({
      need,
      dispatch: t.dispatch,
      getState: t.getState,
      extra: t.extra,
    });
    pending.resolve({ summary: "Cloud." });
    expect(await run).toBe("summarized");
    expect(t.calls).toHaveLength(1);
  });
});

describe("the preparer in a running loop", () => {
  const busy = (rounds = 18) => {
    const state = loopState(rounds);
    state.session.isStreaming = true;
    return setupLoop(state);
  };

  it("keeps going through a background command report and key presses", async () => {
    const t = busy();
    t.answerWith(() => deferred().promise);
    const p = watch(t);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    t.dispatch(report());
    expect(agentLoopRunning(t.getState())).toBe(true);
    t.dispatch(streamUpdate([{ role: "thinking", content: "Let me see" }]));
    expect(agentLoopRunning(t.getState())).toBe(true);
    p.noteActivity();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.posts.filter((x) => x[0] === "abort")).toHaveLength(0);
    expect(t.calls).toHaveLength(1);
  });

  it("does not cancel a summary the turn is waiting for", async () => {
    const t = busy();
    const pending = deferred();
    t.answerWith(() => pending.promise);
    const p = watch(t);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    grow(t, 3);
    const run = t.run();
    p.stop();
    pending.resolve({ summary: "Kept." });
    expect(await run).toBe("summarized");
    expect(t.posts.filter((x) => x[0] === "abort")).toHaveLength(0);
  });

  it("starts nothing beside a compaction in progress", async () => {
    const t = busy(21);
    const pending = deferred();
    t.answerWith(() => pending.promise);
    watch(t);
    const run = t.run();
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    t.dispatch(report());
    expect((await t.dispatch(prepareCompaction())).payload).toBe("busy");
    pending.resolve({ summary: "Only one." });
    expect(await run).toBe("summarized");
    expect(t.calls).toHaveLength(1);
  });

  it("gives up after two failures", async () => {
    const t = busy();
    t.answerWith(async () => ({ error: "nope", aborted: false }));
    watch(t);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 20));
      grow(t, 1, 100 + i, 10);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(t.calls).toHaveLength(2);
  });
});

describe("retries", () => {
  it("tries once more with a lighter request after an empty summary", async () => {
    const t = setupLoop(loopState(21));
    let note: string | undefined;
    let line = "";
    t.answerWith(async (data) => {
      if (!data.lighter) return { summary: "" };
      note = Object.values(t.getState().session.compactionLoading)[0]?.note;
      line = describeActivity(selectActivityInput(t.getState()), 0).text;
      return { summary: "Light." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1].prefix).toBeUndefined();
    expect(note).toBe("Trying again");
    expect(line).toBe("Trying again to compact the conversation");
  });

  it("waits and sends the same request again after a passing fault", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = setupLoop(loopState(21));
    t.answerWith(async () =>
      t.calls.length === 1
        ? { error: "503 Service Unavailable", aborted: false }
        : { summary: "Again." },
    );
    const run = t.run();
    await vi.advanceTimersByTimeAsync(100);
    expect(t.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await run).toBe("summarized");
    expect(t.calls[1].lighter).toBeUndefined();
  });

  it("Stop ends the wait before a retry", async () => {
    const t = setupLoop(loopState(21));
    const stop = new AbortController();
    t.answerWith(async () => {
      setTimeout(() => stop.abort(), 20);
      return { error: "Overloaded", aborted: false };
    });
    expect(await t.run(stop.signal)).toBe("aborted");
    expect(t.calls).toHaveLength(1);
  });

  it("the compaction's own Stop ends that wait too", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => {
      setTimeout(() => {
        const [shown] = Object.values(t.getState().session.compactionLoading);
        stopRequest(shown.requestId!);
      }, 20);
      return { error: "Overloaded", aborted: false };
    });
    expect(await t.run()).toBe("aborted");
    expect(t.calls).toHaveLength(1);
  });

  it("does not retry what cannot work", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => ({ error: "401 Unauthorized", aborted: false }));
    expect(await t.run()).toBe("failed");
    expect(t.calls).toHaveLength(1);
    expect(failureOf("s1")).toMatchObject({ kind: "summary", attempts: 1 });
  });

  it("no background summary starts behind the notice of a failure", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => ({ error: "401", aborted: false }));
    expect(await t.run()).toBe("failed");
    watch(t);
    t.dispatch(report());
    await new Promise((r) => setTimeout(r, 20));
    expect((await t.dispatch(prepareCompaction())).payload).toBe("busy");
    expect(t.calls).toHaveLength(1);
  });

  it("gives up after two tries", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => ({ error: "odd", aborted: false }));
    expect(await t.run()).toBe("failed");
    expect(t.calls).toHaveLength(2);
    expect(failureOf("s1")?.attempts).toBe(2);
  });
});

describe("room after compacting", () => {
  it("moves a boundary whose tail has outgrown the limit", async () => {
    const state = loopState(40);
    const early = currentCompactionPlan(loopState(18))!;
    state.session.compactionPlan = early;
    const t = setupLoop(state);
    expect(toolRoundCompactionNeed(t.getState())!.plan.spanEnd).toBe(
      early.spanEnd,
    );
    expect(await t.run()).toBe("summarized");
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0].index).toBeGreaterThan(early.spanEnd);
    expect(toolRoundCompactionNeed(t.getState())).toBeUndefined();
  });

  it("compacts once more when a ready summary leaves too much", async () => {
    const state = loopState(40);
    const early = currentCompactionPlan(loopState(18))!;
    state.session.compactionPlan = early;
    state.session.preparedCompaction = {
      sessionId: "s1",
      planId: early.id,
      spanStart: 0,
      spanEnd: early.spanEnd,
      status: "ready",
      summary: "Old.",
    };
    const t = setupLoop(state);
    expect(await t.run()).toBe("summarized");
    expect(summaries(t)).toHaveLength(2);
    expect(toolRoundCompactionNeed(t.getState())).toBeUndefined();
  });

  it("says so when even the last boundary leaves too much", async () => {
    const state = loopState(4);
    state.session.history.push(...toolRound("huge", filler("h", 90_000)));
    const t = setupLoop(state);
    expect(await t.run()).toBe("failed");
    expect(failureOf("s1")).toMatchObject({ kind: "room" });
    expect(t.calls).toHaveLength(1);
    // What was freed is kept
    expect(summaries(t)).toHaveLength(1);
  });

  it("does not save a summary longer than what it replaces", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => ({ summary: filler("long", 80_000) }));
    expect(await t.run()).toBe("failed");
    expect(failureOf("s1")?.kind).toBe("room");
    expect(summaries(t)).toEqual([]);
  });

  it("stops compacting when the context refills at once, three times", async () => {
    const t = setupLoop(loopState(21));
    // The first compaction and two quick refills go through
    for (let i = 0; i < 3; i++) {
      expect(await t.run()).toBe("summarized");
      grow(t, 1, 100 + 2 * i, 80_000);
      grow(t, 1, 101 + 2 * i, 8000);
    }
    expect(await t.run()).toBe("failed");
    expect(failureOf("s1")?.kind).toBe("thrash");
    expect(t.calls).toHaveLength(3);
    // The person can still ask for one
    const need = toolRoundCompactionNeed(t.getState())!;
    expect(
      await compactAtToolRound({
        need,
        dispatch: t.dispatch,
        getState: t.getState,
        extra: t.extra,
        asked: {},
      }),
    ).toBe("summarized");
  });
});

describe("failures of chats side by side", () => {
  it("each chat shows its own reason", async () => {
    const a = setupLoop(loopState(21, localModel, { id: "A" }));
    const b = setupLoop(loopState(21, localModel, { id: "B" }));
    a.answerWith(async () => ({ error: "401 for A", aborted: false }));
    b.answerWith(async () => ({ error: "403 for B", aborted: false }));
    const needA = toolRoundCompactionNeed(a.getState())!;
    await Promise.all([a.run(), b.run()]);
    expect(compactionFailureReason("B")).toBe("403 for B");
    explainCompactionBlocked(a.dispatch, "failed", needA, a.getState);
    const shown = a.getState().session.inlineErrorMessage as any;
    expect(shown.detail).toContain("401 for A.");
    expect(compactionFailureReason("B")).toBe("403 for B");
  });
});

describe("measuring the fill", () => {
  it("adds a new tool result to the provider's count", () => {
    const state = loopState(16);
    const before = estimatedFill(state)!.total;
    // The provider counts 90% of the estimate, up to the newest call
    withReportedTokens(state, before * 0.9);
    state.session.history.push(...toolRound("big", filler("big", 16_000)));
    const grown = estimatedFill(state)!.total - before;
    const plan = currentCompactionPlan(state)!;
    expect(plan.tokens.total / ((before + grown) * 0.9)).toBeCloseTo(1, 2);
  });

  it("a subagent's request does not replace the chat's count", () => {
    const t = setupLoop(loopState(18));
    t.dispatch(usage(70_000));
    t.dispatch(usage(40_000, true));
    expect(t.getState().session.usage?.lastRequest?.inputTokens).toBe(70_000);
    expect(t.getState().session.usage?.promptTokens).toBe(110_000);
  });

  it("quotes the first request again on a later compaction", async () => {
    const t = setupLoop(loopState(21));
    t.dispatch(applyPreparedSummary({ index: 2, summary: "Earlier." }));
    grow(t, 3);
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(summaries(t)[1])).toContain("Fix the failing tests.");
  });

  it("a legacy prepared summary without a span still follows its plan id", () => {
    const t = setupLoop(loopState(18));
    const plan = currentCompactionPlan(t.getState())!;
    t.dispatch(
      setPreparedCompaction({
        sessionId: "s1",
        planId: "other",
        spanStart: 0,
        spanEnd: plan.spanEnd,
        status: "ready",
        summary: "x",
      }),
    );
    expect(usablePreparedCompaction(t.getState(), last(t))).toBeUndefined();
  });
});
