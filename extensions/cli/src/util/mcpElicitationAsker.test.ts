import type { ElicitField } from "core/context/mcp/mcpElicitationForm.js";
import { describe, expect, it } from "vitest";

import { QuizService, type QuizQuestion } from "../services/QuizService.js";

import {
  createCliElicitationAsker,
  fieldQuestion,
} from "./mcpElicitationAsker.js";

const f = (over: Partial<ElicitField>): ElicitField => ({
  name: "x",
  title: "X",
  required: true,
  kind: "string",
  ...over,
});

/** Answers the quiz from a script and records what was asked. */
function scripted(answers: string[]) {
  const asked: QuizQuestion[] = [];
  const queue = [...answers];
  return {
    asked,
    ask: async (q: QuizQuestion) => {
      asked.push(q);
      return queue.shift() ?? "";
    },
  };
}

const base = { server: "docs", message: "Need details" };

describe("fieldQuestion", () => {
  it("offers Yes/No for a boolean and maps its default", () => {
    const q = fieldQuestion("s", f({ kind: "boolean", default: true }));
    expect(q.options).toEqual(["Yes", "No"]);
    expect(q.defaultAnswer).toBe("Yes");
    expect(
      fieldQuestion("s", f({ kind: "boolean", default: false })).defaultAnswer,
    ).toBe("No");
  });

  it("offers the labels of an enum and the label of its default", () => {
    const q = fieldQuestion(
      "s",
      f({
        kind: "enum",
        options: [
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
        ],
        default: "b",
      }),
    );
    expect(q.options).toEqual(["Alpha", "Beta"]);
    expect(q.defaultAnswer).toBe("Beta");
  });

  it("names the server, notes optional and carries a text default", () => {
    const q = fieldQuestion(
      "docs",
      f({ required: false, description: "d", default: "z" }),
    );
    expect(q.question).toBe("docs: X - d (optional)");
    expect(q.defaultAnswer).toBe("z");
    expect(q.options).toBeUndefined();
  });
});

describe("the terminal asker", () => {
  const mk = (answers: string[], headless = false) => {
    const s = scripted(answers);
    const asker = createCliElicitationAsker({
      ask: s.ask,
      isHeadless: () => headless,
    });
    return { s, asker };
  };

  it("declines without asking when headless", async () => {
    const { s, asker } = mk([], true);
    expect(await asker.ask({ ...base, fields: [f({})] })).toEqual({
      action: "decline",
    });
    expect(s.asked).toHaveLength(0);
  });

  it("declines when the person declines the gate, asking nothing more", async () => {
    const { s, asker } = mk(["Decline"]);
    expect(await asker.ask({ ...base, fields: [f({})] })).toEqual({
      action: "decline",
    });
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0].question).toContain(
      "docs asks for one answer: Need details",
    );
    expect(s.asked[0].defaultAnswer).toBe("Decline");
  });

  it("collects typed answers after the gate", async () => {
    const { asker } = mk(["Answer", "hello", "3", "Yes", "Beta"]);
    const out = await asker.ask({
      ...base,
      fields: [
        f({ name: "s" }),
        f({ name: "n", kind: "integer" }),
        f({ name: "b", kind: "boolean" }),
        f({
          name: "e",
          kind: "enum",
          options: [{ value: "b", label: "Beta" }],
        }),
      ],
    });
    expect(out).toEqual({
      action: "accept",
      content: { s: "hello", n: 3, b: true, e: "b" },
    });
  });

  it("leaves an optional field out when skipped", async () => {
    const { asker } = mk(["Answer", ""]);
    expect(
      await asker.ask({ ...base, fields: [f({ required: false })] }),
    ).toEqual({
      action: "accept",
      content: {},
    });
  });

  it("asks again after a bad answer, then declines after three", async () => {
    const ok = mk(["Answer", "abc", "7"]);
    expect(
      await ok.asker.ask({ ...base, fields: [f({ kind: "integer" })] }),
    ).toEqual({
      action: "accept",
      content: { x: 7 },
    });
    const bad = mk(["Answer", "a", "b", "c", "9"]);
    expect(
      await bad.asker.ask({ ...base, fields: [f({ kind: "integer" })] }),
    ).toEqual({
      action: "decline",
    });
    expect(bad.s.asked).toHaveLength(4);
  });

  it("cancels when the request is aborted mid-form", async () => {
    const ctl = new AbortController();
    const asker = createCliElicitationAsker({
      ask: async (q) => {
        if (q.options?.[0] === "Answer") {
          ctl.abort();
          return "Answer";
        }
        return "x";
      },
      isHeadless: () => false,
    });
    expect(
      await asker.ask({ ...base, fields: [f({})], signal: ctl.signal }),
    ).toEqual({
      action: "cancel",
    });
  });

  it("withdraws the open question and cancels when the server aborts while it waits", async () => {
    const ctl = new AbortController();
    const quiz = new QuizService();
    const asker = createCliElicitationAsker({
      ask: (q, signal) => quiz.askQuestion(q, signal),
      isHeadless: () => false,
    });
    const result = asker.ask({ ...base, fields: [f({})], signal: ctl.signal });
    expect(quiz["currentState"].pendingQuestion).not.toBeNull();
    ctl.abort();
    expect(await result).toEqual({ action: "cancel" });
    expect(quiz["currentState"].pendingQuestion).toBeNull();
  });

  it("withdraws a field question that is open when the server aborts", async () => {
    const ctl = new AbortController();
    const quiz = new QuizService();
    quiz.on("questionRequested", (e) => {
      if (e.question.options?.[0] === "Answer") {
        quiz.answerQuestion(e.requestId, "Answer");
      } else {
        queueMicrotask(() => ctl.abort());
      }
    });
    const asker = createCliElicitationAsker({
      ask: (q, signal) => quiz.askQuestion(q, signal),
      isHeadless: () => false,
    });
    expect(
      await asker.ask({ ...base, fields: [f({})], signal: ctl.signal }),
    ).toEqual({ action: "cancel" });
    expect(quiz["currentState"].pendingQuestion).toBeNull();
  });

  it("does not open a question for a request that was aborted already", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const s = scripted(["Answer"]);
    const asker = createCliElicitationAsker({
      ask: s.ask,
      isHeadless: () => false,
    });
    expect(
      await asker.ask({ ...base, fields: [f({})], signal: ctl.signal }),
    ).toEqual({ action: "cancel" });
    expect(s.asked).toHaveLength(0);
  });
});

describe("forms the terminal used to decline unseen", () => {
  it("a form with no fields is one question: Accept or Decline", async () => {
    const s = scripted(["Accept", "Decline"]);
    const asker = createCliElicitationAsker({
      ask: s.ask,
      isHeadless: () => false,
    });
    expect(await asker.ask({ ...base, fields: [] })).toEqual({
      action: "accept",
      content: {},
    });
    expect(s.asked[0].options).toEqual(["Accept", "Decline"]);
    expect(await asker.ask({ ...base, fields: [] })).toEqual({
      action: "decline",
    });
  });

  it("a form it cannot show in full is read out and can only be declined", async () => {
    const s = scripted(["Accept"]);
    const asker = createCliElicitationAsker({
      ask: s.ask,
      isHeadless: () => false,
    });
    expect(await asker.ask({ ...base, fields: [], complete: false })).toEqual({
      action: "decline",
    });
    expect(s.asked[0].options).toEqual(["Decline"]);
    expect(s.asked[0].question).toContain("cannot show in full");
  });

  it("a headless run says why nobody was asked", async () => {
    const reasons: string[] = [];
    const asker = createCliElicitationAsker({
      ask: scripted([]).ask,
      isHeadless: () => true,
    });
    expect(
      await asker.ask({
        ...base,
        fields: [f({})],
        unasked: (r) => reasons.push(r),
      }),
    ).toEqual({ action: "decline" });
    expect(reasons[0]).toContain("no person at a terminal");
  });
});
