import fs from "fs";
import os from "os";
import path from "path";

import type { LoopState } from "core/index.js";
import { addAutoDecision, createLoop, stopLoop } from "core/util/loopMode.js";
import { render } from "ink-testing-library";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetLoopMemory, startLoopFromPlan } from "../../loop/loopSession.js";
import {
  getPolicyLevels,
  resetPolicyLevels,
  setPolicyLevels,
} from "../../permissions/policyLevels.js";
import { createSession, updateSessionLoop } from "../../session.js";
import { presentPlanTool } from "../../tools/presentPlan.js";
import {
  registerFlowServices,
  resetFlowState,
  ScriptedLlm,
  tick,
} from "../__tests__/TUIChat.flowHarness.js";

import { LoopInbox, LoopStrip } from "./LoopInbox.js";

function answered(): LoopState {
  const now = new Date();
  const loop = createLoop(
    {
      items: [{ id: "1", text: "Lexer", status: "pending" }],
      updatedAt: now.toISOString(),
    },
    { now, sessionTokens: 0 },
  );
  const source = "Questions: Delegate";
  return addAutoDecision(
    addAutoDecision(loop, {
      kind: "question",
      source,
      text: "Auto-answered: Drop it? -> drop",
      basis: "pick",
      type: "irreversible",
    }),
    {
      kind: "question",
      source,
      text: "Auto-answered: Name? -> a",
      basis: "first",
      type: "detail",
    },
  );
}

describe("reviewing answers given for the person in the CLI", () => {
  let cwd: string;
  beforeEach(async () => {
    await resetFlowState();
    resetPolicyLevels();
    resetLoopMemory();
    await registerFlowServices({ llm: new ScriptedLlm([]), mode: "plan" });
    createSession([]);
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cn-review-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
  });
  afterEach(async () => {
    updateSessionLoop(undefined);
    resetLoopMemory();
    resetPolicyLevels();
    await resetFlowState();
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it("points at high-stakes answers when the loop has stopped", async () => {
    updateSessionLoop(answered());
    const strip = render(<LoopStrip />);
    expect(strip.lastFrame()).not.toContain("high-stakes");
    updateSessionLoop(stopLoop(answered(), "done", "Done."));
    await tick();
    expect(strip.lastFrame()).toContain(
      "Review 1 high-stakes question answered for you (/loop)",
    );
    strip.unmount();

    const inbox = render(<LoopInbox onClose={() => {}} />);
    await tick();
    expect(inbox.lastFrame()).toContain("Drop it? -> drop (irreversible");
    expect(inbox.lastFrame()).not.toContain("Name? -> a");
    inbox.stdin.write("a");
    await tick();
    expect(inbox.lastFrame()).toContain("Name? -> a (detail · first option");
    inbox.stdin.write("a");
    await tick();
    expect(inbox.lastFrame()).not.toContain("Name? -> a");
    inbox.unmount();
  });

  it("keeps the recent lines while the loop runs", () => {
    updateSessionLoop(answered());
    const inbox = render(<LoopInbox onClose={() => {}} />);
    expect(inbox.lastFrame()).toContain("Auto-answered: Name? -> a");
    expect(inbox.lastFrame()).not.toContain("high-stakes");
    inbox.unmount();
  });

  it("records decisions PresentPlan answered before the loop started", async () => {
    setPolicyLevels({ ...getPolicyLevels(), questions: "delegate" });
    await presentPlanTool.run({
      title: "Work",
      plan: "The work.",
      todos: ["One"],
      decisions: [
        {
          question: "Drop the table?",
          options: ["keep", "drop"],
          pick: "drop",
          type: "irreversible",
        },
      ],
    });
    const loop = startLoopFromPlan("normal");
    expect(loop?.autoDecisions).toMatchObject([
      {
        source: "Questions: Delegate",
        text: "Auto-answered: Drop the table? -> drop",
        basis: "pick",
        type: "irreversible",
      },
    ]);
    updateSessionLoop(undefined);
    expect(startLoopFromPlan("normal")?.autoDecisions).toBeUndefined();
  });
});
