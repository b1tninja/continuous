import type { LoopBudget, TaskPlan } from "core/index.js";
import { createLoop, startItemRun, stopLoop } from "core/util/loopMode.js";
import { render } from "ink-testing-library";
import React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  budgetNotesNow,
  stopLoopItemOverBudget,
} from "../../loop/loopBudget.js";
import {
  resetLoopMemory,
  sessionCostMark,
  sessionTokens,
} from "../../loop/loopSession.js";
import {
  createSession,
  getSessionLoop,
  trackSessionUsage,
  updateSessionLoop,
  updateSessionTaskPlan,
} from "../../session.js";
import { appendItemBudgetNote } from "../../stream/streamChatResponse.helpers.js";
import {
  registerFlowServices,
  resetFlowState,
  ScriptedLlm,
} from "../__tests__/TUIChat.flowHarness.js";

import { loopBudgetNoteNow } from "./LoopBudgetNote.js";
import { LoopInbox, LoopStrip } from "./LoopInbox.js";

const PLAN: TaskPlan = {
  items: [{ id: "1", text: "Lexer", status: "pending" }],
  updatedAt: "2026-11-10T00:00:00Z",
};

function run(budget: Partial<LoopBudget>, plan = PLAN) {
  updateSessionTaskPlan(plan);
  const now = new Date();
  const start = { sessionTokens: sessionTokens(), costMark: sessionCostMark() };
  const loop = startItemRun(
    createLoop(plan, {
      now,
      ...start,
      budget: { maxTokens: 0, maxWallMs: 0, ...budget },
    }),
    "1",
    0,
    now,
    start,
  );
  updateSessionLoop(loop);
  return loop;
}

/** `n` requests on a model that lists at $3 per million input tokens. */
function spend(n: number, input = 100) {
  for (let i = 0; i < n; i++) {
    trackSessionUsage(
      0,
      { promptTokens: input, completionTokens: 0 },
      "anthropic",
      "claude-sonnet-4-6",
    );
  }
}

describe("the 80% note for a loop limit in the CLI", () => {
  beforeEach(async () => {
    await resetFlowState();
    resetLoopMemory();
    await registerFlowServices({ llm: new ScriptedLlm([]), mode: "normal" });
    createSession([]);
  });

  afterEach(async () => {
    updateSessionLoop(undefined);
    updateSessionTaskPlan(undefined);
    resetLoopMemory();
    await resetFlowState();
  });

  it("counts from a loop started before the session's first request", () => {
    expect(sessionCostMark()).toEqual({});
    run({ maxTurns: 10 });
    spend(10);
    expect(stopLoopItemOverBudget()).toBe(true);
    expect(getSessionLoop()?.stopReason).toBe("turns");
  });

  it("goes once at the end of the last tool result", () => {
    run({ maxCostUsd: 3.5 });
    spend(1, 500_000);
    expect(budgetNotesNow()).toBeUndefined();
    spend(1, 500_000);
    const entries = [{ tool_call_id: "t1", content: "ok", status: "done" }];
    appendItemBudgetNote(entries as any);
    expect(entries[0].content).toMatch(
      /^ok\n\nNote: the loop has used 85% of its cost budget \(\$3\.00 of \$3\.50\)/,
    );
    expect(getSessionLoop()?.capWarned?.cost).toBe(3.5);
    expect(budgetNotesNow()).toBeUndefined();
  });

  it("follows the item's own note when both are due", () => {
    const plan: TaskPlan = {
      ...PLAN,
      items: [{ ...PLAN.items[0], budget: { tokens: 1000 } }],
    };
    run({ maxTurns: 10 }, plan);
    spend(8, 100);
    const note = budgetNotesNow();
    expect(note).toContain("this item has used 80% of its tokens");
    expect(note).toContain("the loop has used 80% of its request budget");
    expect(getSessionLoop()?.current?.budgetWarned).toEqual(["tokens"]);
    expect(getSessionLoop()?.capWarned?.turns).toBe(10);
  });

  it("shows above the prompt and in the inbox", () => {
    const loop = run({ maxTurns: 10 });
    expect(loopBudgetNoteNow(loop)).toBeUndefined();
    spend(9);
    const expected = "The loop has used 90% of its request budget";
    const strip = render(<LoopStrip />);
    expect(strip.lastFrame()).toContain(expected);
    strip.unmount();
    const inbox = render(<LoopInbox onClose={() => {}} />);
    expect(inbox.lastFrame()).toContain(expected);
    inbox.unmount();
    expect(loopBudgetNoteNow(stopLoop(loop, "stopped", "x"))).toBeUndefined();
  });
});
