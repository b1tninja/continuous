import { describe, expect, test } from "vitest";

import type { LoopState, TaskPlan } from "../index.js";
import { recordAutoAnswer } from "../tools/permissions/audit/autoAnswer.js";
import type { AuditTrail } from "../tools/permissions/audit/trail.js";

import { answeredForYouSummary } from "./autoAnswer.js";
import { createLoop, holdQuestion, startItemRun } from "./loopMode.js";

const T0 = new Date("2026-11-12T10:00:00Z");
const PLAN = {
  items: [{ id: "1", text: "A", status: "pending" as const }],
  updatedAt: T0.toISOString(),
} as TaskPlan;

function delegateLoop(): LoopState {
  const base = createLoop(PLAN, {
    now: T0,
    sessionTokens: 0,
    policy: { plan: "cautious", questions: "delegate" },
  });
  return startItemRun(base, "1", 0, T0, { sessionTokens: 0 });
}

function ask(loop: LoopState, options?: string[]) {
  const result = holdQuestion(
    loop,
    {
      itemId: "1",
      question: `Which? ${options?.join("") ?? "none"}`,
      kind: "blocking",
      type: "irreversible",
      ...(options ? { options } : {}),
    },
    T0,
  );
  if (!result.ok) throw new Error("not held");
  return result.loop;
}

describe("the basis of an auto-answer is recorded", () => {
  test("the loop record carries the basis of each answer", () => {
    let loop = delegateLoop();
    loop = ask(loop, ["Alpha", "Beta (recommended)"]);
    loop = ask(loop, ["Gamma", "Delta"]);
    loop = ask(loop);
    expect(loop.autoDecisions?.map((d) => d.basis)).toEqual([
      "recommended",
      "first",
      "none",
    ]);
    expect(loop.questions.map((q) => q.autoAnswer?.basis)).toEqual([
      "recommended",
      "first",
      "none",
    ]);
  });

  test("the summary counts questions and first-option answers", () => {
    expect(answeredForYouSummary([])).toBeUndefined();
    expect(answeredForYouSummary([{ kind: "plan" }])).toBeUndefined();
    expect(
      answeredForYouSummary([
        { kind: "question", basis: "recommended" },
        { kind: "question", basis: "first" },
        { kind: "question", basis: "first" },
        { kind: "question", basis: "none" },
        { kind: "plan" },
      ]),
    ).toBe(
      "4 questions answered for you, 2 of them by taking the first option, 1 with no option to pick",
    );
    expect(answeredForYouSummary([{ kind: "question", basis: "first" }])).toBe(
      "1 question answered for you, 1 of them by taking the first option",
    );
  });

  test("the audit line names the basis, and stays as before without one", () => {
    const seen: { reason?: string }[] = [];
    const trail = {
      decision: (d: { reason?: string }) => seen.push(d),
    } as unknown as AuditTrail;
    const base = { callId: "c", question: "Q", answer: "A", source: "s" };
    recordAutoAnswer(trail, { ...base, basis: "first" });
    recordAutoAnswer(trail, base);
    expect(seen[0].reason).toContain("the first option");
    expect(seen[1].reason).toBe("Answered for the person; nobody was asked.");
  });
});
