import { afterEach, describe, expect, it, vi } from "vitest";
import { updateConfig } from "../slices/configSlice";
import {
  addBoundaryReport,
  addRequestUsageToSession,
  setCompactionPlan,
  streamUpdate,
  updateHistoryItemAtIndex,
} from "../slices/sessionSlice";
import { resetSessionDeltaState } from "../util/sessionDelta";
import {
  filler,
  localModel,
  loopState,
  setupLoop,
  withReportedTokens,
} from "./compactionRecovery.fixture";
import {
  compactAtToolRound,
  toolRoundCompactionNeed,
} from "./compactAtToolRound";
import { currentCompactionPlan } from "./prepareCompaction";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

afterEach(() => resetSessionDeltaState());

const report = () =>
  addBoundaryReport({
    content: '<context name="background">A command ended.</context>',
    metadata: { source: "background-commands", keys: ["command-ended:k:1"] },
  });

describe("a finished summary is kept while its span is unchanged", () => {
  it("when the plan came from the unscaled count", async () => {
    // The provider counts 70% of the estimate: the scaled total is under
    // the prepare threshold, the unscaled one is past force
    const state = loopState(21);
    const estimate = currentCompactionPlan(state)!.tokens.total;
    withReportedTokens(state, estimate * 0.7);
    expect(currentCompactionPlan(state)).toBeUndefined();
    const t = setupLoop(state);
    const { plan } = toolRoundCompactionNeed(t.getState())!;
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(plan.spanEnd - 1)).toContain("read the tests");
  });

  it("when the provider's count changes while it is made", async () => {
    const t = setupLoop(loopState(21));
    const { plan } = toolRoundCompactionNeed(t.getState())!;
    t.answerWith(async () => {
      t.dispatch(
        addRequestUsageToSession({
          provider: localModel.provider,
          model: localModel.model,
          usage: {
            promptTokens: Math.floor(plan.tokens.total * 0.6),
            completionTokens: 10,
          },
        }),
      );
      return { summary: "Kept." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(plan.spanEnd - 1)).toContain("Kept.");
  });

  it("when the stored plan is forgotten and the tail grew", async () => {
    const t = setupLoop(loopState(21));
    const { plan } = toolRoundCompactionNeed(t.getState())!;
    t.answerWith(async () => {
      t.dispatch(
        streamUpdate([{ role: "user", content: filler("more", 8000) }]),
      );
      t.dispatch(setCompactionPlan(undefined));
      return { summary: "Kept." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(plan.spanEnd - 1)).toContain("Kept.");
  });

  it("when a background command report arrives after the span", async () => {
    const t = setupLoop(loopState(21));
    const { plan } = toolRoundCompactionNeed(t.getState())!;
    t.answerWith(async () => {
      t.dispatch(report());
      return { summary: "Kept." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(plan.spanEnd - 1)).toContain("Kept.");
  });

  it("when the model's window is lowered while it is made", async () => {
    const t = setupLoop(loopState(21));
    const { plan } = toolRoundCompactionNeed(t.getState())!;
    t.answerWith(async () => {
      const config = t.getState().config.config;
      t.dispatch(
        updateConfig({
          ...config,
          selectedModelByRole: {
            ...config.selectedModelByRole,
            chat: { ...localModel, planningContextLength: 90_000 },
          },
        }),
      );
      return { summary: "Kept." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.summaryAt(plan.spanEnd - 1)).toContain("Kept.");
  });
});

describe("a finished summary is discarded when its span changed", () => {
  const edit = (t: ReturnType<typeof setupLoop>, text: string) =>
    t.dispatch(
      updateHistoryItemAtIndex({
        index: 0,
        updates: {
          message: { id: "u0", role: "user", content: text },
        } as any,
      }),
    );

  it("one edit inside the span: made once more from the edited span", async () => {
    const t = setupLoop(loopState(21));
    t.answerWith(async () => {
      if (t.calls.length > 1) return { summary: "Fresh." };
      edit(t, "Something else.");
      return { summary: "Stale." };
    });
    expect(await t.run()).toBe("summarized");
    expect(t.calls).toHaveLength(2);
    const saved = t
      .getState()
      .session.history.find((h) => h.conversationSummary)!.conversationSummary;
    expect(saved).toContain("Fresh.");
    expect(saved).toContain("Something else.");
  });

  it("edits inside the span every time", async () => {
    const t = setupLoop(loopState(21));
    const need = toolRoundCompactionNeed(t.getState())!;
    t.answerWith(async () => {
      edit(t, `Edit ${t.calls.length}`);
      return { summary: "Stale." };
    });
    const result = await compactAtToolRound({
      need,
      dispatch: t.dispatch,
      getState: t.getState,
      extra: t.extra,
    });
    expect(result).toBe("failed");
    expect(
      t.getState().session.history.some((h) => h.conversationSummary),
    ).toBe(false);
  });
});
