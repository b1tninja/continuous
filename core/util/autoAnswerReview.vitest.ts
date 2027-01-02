import { describe, expect, it } from "vitest";
import type { LoopAutoDecision, LoopState, TaskPlan } from "..";
import { autoAnswerFor, basisLabel } from "./autoAnswer";
import { autoAnswerDecisions } from "./autoAnswerPlan";
import {
  answersToCheck,
  keepAutoDecisions,
  reviewAutoAnswers,
  reviewHeading,
} from "./autoAnswerReview";
import {
  addAutoDecision,
  createLoop,
  finishParallelRun,
  holdQuestion,
  setLoopPolicy,
  startItemRun,
  startParallelRun,
  stopLoop,
} from "./loopMode";

const T0 = new Date("2026-11-12T10:00:00Z");
const PLAN: TaskPlan = {
  items: [{ id: "1", text: "A", status: "pending" }],
  updatedAt: T0.toISOString(),
};

const loopAt = (questions: "delegate" | "cautious" = "delegate") =>
  createLoop(PLAN, {
    now: T0,
    sessionTokens: 0,
    policy: { plan: "cautious", questions },
  });

function ask(
  loop: LoopState,
  question: string,
  type?: string,
  options = ["yes", "no"],
): LoopState {
  const r = holdQuestion(
    loop,
    { itemId: "1", question, kind: "blocking", type, options },
    T0,
  );
  if (!r.ok) throw new Error(r.error);
  return r.loop;
}

const decision = (text: string, type?: LoopAutoDecision["type"]) =>
  ({
    kind: "question",
    by: "system",
    source: "Questions: Delegate",
    text,
    at: T0.toISOString(),
    ...(type && { type }),
  }) as LoopAutoDecision;

describe("reviewing the questions answered for the person", () => {
  const base = () => startItemRun(loopAt(), "1", 0, T0);

  it("records the question's type", () => {
    expect(ask(base(), "Drop?", "irreversible").autoDecisions?.[0].type).toBe(
      "irreversible",
    );
    expect(ask(base(), "Name?").autoDecisions?.[0]).not.toHaveProperty("type");
    const held = ask(
      startItemRun(loopAt("cautious"), "1", 0, T0),
      "Open the port?",
      "security",
    );
    const moved = setLoopPolicy(held, {
      plan: "cautious",
      questions: "delegate",
    });
    expect(moved.autoDecisions?.[0].type).toBe("security");
  });

  it("puts high-stakes questions first, then first-option answers", () => {
    let loop = ask(base(), "Name?", "detail", ["a", "b (recommended)"]);
    loop = ask(loop, "Lib?", "design");
    loop = ask(loop, "Buy?", "cost");
    loop = ask(loop, "Key?", "access");
    loop = addAutoDecision(loop, { kind: "plan", source: "s", text: "p" });
    const review = reviewAutoAnswers(loop);
    expect(review.map((r) => r.type)).toEqual([
      "access",
      "cost",
      "design",
      "detail",
    ]);
    expect(review[0].how).toBe(
      "access · went on without it · Questions: Delegate",
    );
    expect(review[1]).toEqual({
      text: "Buy? -> yes",
      type: "cost",
      consequential: true,
      how: "cost · first option · Questions: Delegate",
    });
    expect(review[3].how).toContain("recommended option");
  });

  it("asks for review only once the loop has stopped", () => {
    const loop = ask(ask(base(), "Drop?", "irreversible"), "Name?", "detail");
    expect(answersToCheck(loop)).toEqual([]);
    expect(answersToCheck(stopLoop(loop, "done", "x"))).toHaveLength(1);
    expect(reviewHeading(1)).toBe(
      "Review 1 high-stakes question answered for you",
    );
    expect(reviewHeading(2)).toContain("2 high-stakes questions");
  });

  it("finds the type of an answer recorded without one", () => {
    const loop = ask(base(), "Drop?", "irreversible");
    const { type: _type, ...old } = loop.autoDecisions![0];
    expect(
      reviewAutoAnswers({ ...loop, autoDecisions: [old] })[0].consequential,
    ).toBe(true);
  });

  it("drops small decisions before high-stakes ones", () => {
    const kept = keepAutoDecisions(
      [decision("a", "cost"), decision("b"), decision("c"), decision("d")],
      3,
    );
    expect(kept.map((d) => d.text)).toEqual(["a", "c", "d"]);
    const all = ["a", "b", "c"].map((t) => decision(t, "cost"));
    expect(keepAutoDecisions(all, 2).map((d) => d.text)).toEqual(["b", "c"]);
  });

  it("answers a worker's question from the options it offered", () => {
    const loop = finishParallelRun(
      startParallelRun(loopAt(), "1", T0),
      "1",
      {
        report: { outcome: "done" },
        questions: [
          {
            question: "Drop?",
            kind: "assumption",
            type: "irreversible",
            options: ["keep", "drop (recommended)"],
          },
        ],
        tokens: 100,
        cost: 0.5,
      },
      T0,
    );
    expect(loop.autoDecisions?.[0]).toMatchObject({
      text: "Auto-answered: Drop? -> drop",
      basis: "recommended",
      type: "irreversible",
    });
    expect(loop.items[0].usage?.cost).toBe(0.5);
  });
});

describe("the model's pick as a basis of its own", () => {
  it("is told apart from a labelled option", () => {
    expect(autoAnswerFor(["a", "b"], "b")).toEqual({
      text: "b",
      basis: "pick",
    });
    expect(autoAnswerFor(["a (recommended)", "b"], "b").basis).toBe(
      "recommended",
    );
    expect(basisLabel("pick")).toBe("the model's pick");
    expect(basisLabel("recommended")).toBe("the recommended option");
  });

  it("comes with the plan decision's type when that is known", () => {
    expect(
      autoAnswerDecisions([
        { question: "q", options: ["a", "b"], pick: "b", type: "cost" },
        { question: "r", options: ["a", "b"], type: "odd" },
      ]),
    ).toEqual([
      { question: "q", answer: "b", basis: "pick", type: "cost" },
      { question: "r", answer: "a", basis: "first" },
    ]);
  });
});
