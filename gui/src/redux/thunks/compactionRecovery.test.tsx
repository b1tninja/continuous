import { createAsyncThunk } from "@reduxjs/toolkit";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ChatHistoryItem } from "core";
import { createElement, type PropsWithChildren } from "react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import InlineErrorMessage from "../../components/mainInput/InlineErrorMessage";
import { IdeMessengerProvider } from "../../context/IdeMessenger";
import { blockedMessage, sentence } from "../../util/compactionBlocked";
import { planClearing } from "../../util/clearOldToolResults";
import { useCompactConversation } from "../../util/compactConversation";
import { compactionHoldFor } from "../../util/compactionHold";
import {
  continueAfterCompactionHold,
  setInlineErrorMessage,
  updateHistoryItemAtIndex,
} from "../slices/sessionSlice";
import type { RootState } from "../store";
import { resetSessionDeltaState } from "../util/sessionDelta";
import {
  cloudModel,
  deferred,
  localModel,
  loopState,
  setupLoop,
  toolRound,
  withReportedTokens,
} from "./compactionRecovery.fixture";
import {
  compactionBlockedDetail,
  toolRoundCompactionNeed,
} from "./compactAtToolRound";
import { resetCompactionMemory } from "./compactionFlights";
import {
  type CompactionRecoveryAction,
  recoverFromBlockedCompaction,
} from "./compactionRecovery";
import { currentCompactionPlan, prepareCompaction } from "./prepareCompaction";
import { resumeTurn } from "./resumeTurn";
import { streamResponseAfterToolCall } from "./streamResponseAfterToolCall";

const opened = vi.fn();
vi.mock("../../components/ModelConfig/useModelConfigDialog", () => ({
  useModelConfigDialog: () => opened,
}));

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

const sent: ChatHistoryItem[][] = [];
vi.mock("./streamNormalInput", () => ({
  streamNormalInput: createAsyncThunk(
    "chat/streamNormalInput",
    async (_: unknown, { getState }) => {
      sent.push((getState() as RootState).session.history);
    },
  ),
}));
vi.mock(
  "../../components/mainInput/TipTapEditor/utils/resolveEditorContent",
  () => ({
    resolveEditorContent: vi.fn(async () => ({
      selectedContextItems: [],
      selectedCode: [],
      content: "Go on",
      legacyCommandWithInput: undefined,
    })),
  }),
);

afterEach(() => {
  sent.length = 0;
  resetSessionDeltaState();
  resetCompactionMemory();
});

type T = ReturnType<typeof setupLoop>;
const shown = (t: T) => t.getState().session.inlineErrorMessage as any;
const act = (t: T, action: CompactionRecoveryAction) =>
  t.dispatch(
    recoverFromBlockedCompaction({ action, recovery: shown(t).compaction }),
  );
const compacted = (h: ChatHistoryItem[]) =>
  h.some((i) => i.conversationSummary);

async function blocked() {
  const t = setupLoop(loopState(21, localModel, { open: true }));
  t.answerWith(async () => ({ error: "odd failure", aborted: false }));
  await t.dispatch(streamResponseAfterToolCall({ toolCallId: "c20" }));
  expect(sent).toHaveLength(0);
  return t;
}

describe("ways on after compaction stopped the turn", () => {
  it("Retry compaction makes the summary and sends the held request", async () => {
    const t = await blocked();
    expect(shown(t).compaction).toMatchObject({
      compact: "retry",
      lighter: true,
    });
    t.answerWith(async () => ({ summary: "Now it works." }));
    await act(t, "compact");
    expect(t.calls.at(-1).lighter).toBe(true);
    expect(sent).toHaveLength(1);
    expect(compacted(sent[0])).toBe(true);
    expect(sent[0].at(-1)?.message.role).toBe("tool");
    expect(shown(t)).toBeUndefined();
  });

  it("shows the notice again when the retry fails", async () => {
    const t = await blocked();
    await act(t, "compact");
    expect(sent).toHaveLength(0);
    expect(shown(t).detail).toContain("odd failure.");
    expect(t.getState().session.isStreaming).toBe(false);
  });

  it("compacts on a cloud model when asked", async () => {
    const t = setupLoop(loopState(24, cloudModel, { open: true }));
    await t.dispatch(streamResponseAfterToolCall({ toolCallId: "c23" }));
    expect(t.calls).toHaveLength(0);
    expect(shown(t).compaction.compact).toBe("compact");
    await act(t, "compact");
    expect(t.calls).toHaveLength(1);
    expect(compacted(sent[0])).toBe(true);
  });

  it("clears old tool results and goes on", async () => {
    const t = await blocked();
    const { count } = shown(t).compaction.clear;
    expect(count).toBeGreaterThan(0);
    await act(t, "clear");
    expect(sent).toHaveLength(1);
    const cleared = sent[0].filter((h) => h.removedByUser?.toolResults);
    expect(cleared).toHaveLength(count);
    expect(sent[0][1].removedByUser?.toolResults).toEqual(["c0"]);
    // The results themselves stay in the session
    expect(sent[0][1].toolCallStates?.[0].output?.[0].content.length).toBe(
      16_002,
    );
  });

  it("clearing also works when the provider's count was over the limit", async () => {
    const state = withReportedTokens(
      loopState(19, localModel, { open: true }),
      90_000,
    );
    const t = setupLoop(state);
    t.answerWith(async () => ({ error: "odd", aborted: false }));
    await t.dispatch(streamResponseAfterToolCall({ toolCallId: "c18" }));
    await act(t, "clear");
    expect(sent).toHaveLength(1);
  });

  it("continues without compacting, and stays continued as the loop grows", async () => {
    const t = await blocked();
    await act(t, "continue");
    expect(sent).toHaveLength(1);
    expect(compacted(sent[0])).toBe(false);
    const state = t.getState();
    const grown = {
      ...state,
      session: {
        ...state.session,
        compactionPlan: undefined,
        history: [...state.session.history, ...toolRound(99, "more")],
      },
    };
    expect(toolRoundCompactionNeed(grown)).toBeUndefined();
  });

  it("puts back the empty reply after the person's message", async () => {
    const state = loopState(21);
    state.session.history.push({
      message: { id: "u9", role: "user", content: "Next" },
      contextItems: [],
    });
    const t = setupLoop(state);
    await t.dispatch(
      recoverFromBlockedCompaction({
        action: "compact",
        recovery: { planId: "x", compact: "retry" },
      }),
    );
    expect(sent[0].at(-1)?.message).toMatchObject({
      role: "assistant",
      content: "",
    });
  });

  it("carries on through Resume when that was stopped", async () => {
    const state = loopState(24, cloudModel);
    state.session.history.at(-1)!.interrupted = "reloaded";
    const t = setupLoop(state);
    await t.dispatch(resumeTurn());
    expect(shown(t).compaction.resume).toBe(true);
    await act(t, "continue");
    expect(sent).toHaveLength(1);
  });

  it("Continue anyway at the hold holds on the unscaled path", () => {
    const state = loopState(21);
    withReportedTokens(state, currentCompactionPlan(state)!.tokens.total * 0.7);
    const hold = compactionHoldFor(state, 10)!;
    const t = setupLoop(state);
    t.dispatch(continueAfterCompactionHold(hold.plan.id));
    t.append({
      message: { id: "u9", role: "user", content: "x".repeat(40_000) },
      contextItems: [],
    });
    expect(toolRoundCompactionNeed(t.getState())).toBeUndefined();
  });
});

describe("the message", () => {
  const plan = toolRoundCompactionNeed(loopState(21))!.plan;

  it("says compaction is off, and where to turn it on", () => {
    const text = compactionBlockedDetail(
      "none",
      { ...localModel, contextManagement: { plannedCompaction: false } },
      plan,
    );
    expect(text).toContain("automatic compaction is off for this model");
    expect(text).not.toContain("cloud");
    expect(text).toContain("Models → Configure → Context & cost");
  });

  it("explains why it stopped below 100%", () => {
    const text = compactionBlockedDetail("failed", localModel, plan, "boom");
    expect(text).toContain("could not be built: boom.");
    expect(text).toMatch(/about 8\d% of the 100,000-token context window/);
    expect(text).toContain("Compaction is due at 81%");
  });

  it("names the settings when the window is a guess or room is short", () => {
    expect(
      compactionBlockedDetail(
        "failed",
        { ...localModel, contextLengthSource: "unknown" },
        plan,
      ),
    ).toContain("Context & cost");
    const facts = {
      result: "failed" as const,
      model: localModel,
      plan,
      forceAt: 80_952,
      local: true,
      enabled: true,
    };
    expect(
      blockedMessage({
        ...facts,
        failure: {
          kind: "room",
          reason: "too long",
          after: 90_000,
          headHeavy: true,
        },
      }),
    ).toMatch(/did not free enough room[\s\S]*90%[\s\S]*tool definitions/);
    expect(
      blockedMessage({
        ...facts,
        failure: { kind: "thrash", reason: "again" },
      }),
    ).toContain("smaller parts");
    expect(
      blockedMessage({ ...facts, failure: { kind: "stale", reason: "" } }),
    ).toContain("discarded");
    expect(
      blockedMessage({
        ...facts,
        failure: { kind: "storage", reason: "disk" },
      }),
    ).toContain("disk.");
    expect(
      blockedMessage({
        ...facts,
        pruned: true,
        plan: { ...plan, tokens: { ...plan.tokens, total: 70_000 } },
      }),
    ).toContain("already had to leave out");
  });

  it("ends every reason with punctuation", () => {
    expect(sentence("a\n b")).toBe("a b.");
    expect(sentence("done!")).toBe("done!");
    expect(sentence("y".repeat(900))).toHaveLength(400);
  });
});

describe("planClearing", () => {
  const history = loopState(10).session.history;
  it("takes the oldest first and keeps the newest rounds", () => {
    const some = planClearing(history, 5000, 1, localModel.model)!;
    expect(Object.keys(some.marks)).toEqual(["a0", "a1"]);
    expect(planClearing(history, 1e9, 1, localModel.model)!.count).toBe(7);
    expect(planClearing(history, 1e9, 1e8, localModel.model)).toBeUndefined();
  });
});

function wrapperFor(t: T) {
  return ({ children }: PropsWithChildren) =>
    createElement(IdeMessengerProvider, {
      messenger: t.messenger,
      children: createElement(Provider, { store: t.store as any, children }),
    });
}

describe("the buttons", () => {
  it("offers each way on", async () => {
    const t = await blocked();
    render(<InlineErrorMessage />, { wrapper: wrapperFor(t) });
    expect(
      screen.getByRole("button", { name: "Retry compaction" }),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: /Clear \d+ old tool results/ }),
    ).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue without compacting" }),
    );
    await vi.waitFor(() => expect(sent).toHaveLength(1));
  });

  it("opens the model's settings when they can help", () => {
    const t = setupLoop(loopState(2));
    t.dispatch(
      setInlineErrorMessage({
        kind: "out-of-context",
        detail: "Too long.",
        compaction: { planId: "cp-0-1-x", compact: "compact", settings: true },
      }),
    );
    render(<InlineErrorMessage />, { wrapper: wrapperFor(t) });
    expect(
      screen.getByRole("button", { name: "Compact and continue" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Model settings" }));
    expect(opened).toHaveBeenCalledWith(
      expect.objectContaining({ title: localModel.title }),
    );
  });
});

describe("Compact now", () => {
  function hook(t: T) {
    return renderHook(() => useCompactConversation(), {
      wrapper: wrapperFor(t),
    }).result.current;
  }
  function core(t: T, during: () => void = () => {}) {
    const asked: string[] = [];
    let at = -1;
    const real = t.messenger.request.bind(t.messenger);
    t.messenger.request = (async (type: any, data: any) => {
      asked.push(type);
      const ok = (content: unknown) => ({
        status: "success",
        content,
        done: true,
      });
      if (type === "conversation/compact") {
        at = data.index;
        during();
        return ok(undefined);
      }
      if (type === "history/deleteCompaction") return ok(undefined);
      if (type === "history/load") {
        return ok({
          sessionId: "s1",
          title: "t",
          workspaceDirectory: "",
          history: t
            .getState()
            .session.history.map((h, i) =>
              i === at ? { ...h, conversationSummary: "Manual." } : h,
            ),
        });
      }
      return real(type, data);
    }) as any;
    return asked;
  }

  it("keeps the summary when messages arrive after the span", async () => {
    const t = setupLoop(loopState(6));
    core(t, () =>
      t.append({
        message: { id: "n", role: "user", content: "new" },
        contextItems: [],
      }),
    );
    expect(await hook(t)(6)).toBe(true);
    expect(t.getState().session.history).toHaveLength(14);
    expect(t.summaryAt(6)).toBe("Manual.");
  });

  it("discards the summary when the span changed", async () => {
    const t = setupLoop(loopState(6));
    const asked = core(t, () =>
      t.dispatch(
        updateHistoryItemAtIndex({
          index: 0,
          updates: {
            message: { id: "u0", role: "user", content: "Edited" },
          } as any,
        }),
      ),
    );
    expect(await hook(t)(6)).toBe(false);
    expect(t.summaryAt(6)).toBeUndefined();
    expect(asked).toContain("history/deleteCompaction");
  });

  it("waits for the background summary of the same span", async () => {
    const t = setupLoop(loopState(18));
    const asked = core(t);
    const pending = deferred();
    t.answerWith(() => pending.promise);
    void t.dispatch(prepareCompaction());
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    const done = hook(t)(t.getState().session.history.length - 1);
    pending.resolve({ summary: "Background." });
    expect(await done).toBe(true);
    expect(asked).not.toContain("conversation/compact");
    expect(t.summaryAt(t.calls[0].index)).toContain("Background.");
    expect(t.getState().session.compactionLoading).toEqual({});
  });
});
