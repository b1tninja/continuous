import { describe, expect, it } from "vitest";
import { answeredForYouSummary } from "./autoAnswer";
import { autoAnswerPlanText, stillAnswered } from "./autoAnswerPlan";
import { serializePlanFile } from "./planFile";

const file = (answers: Record<string, string> = {}) =>
  serializePlanFile({
    title: "Add retry",
    body: "Wrap it.",
    items: [{ id: "1", status: "pending", text: "Add a helper" }],
    decisions: [
      { question: "Backoff?", options: ["fixed", "jitter (recommended)"] },
      { question: "Tries?", options: ["3", "5"], pick: "5" },
      { question: "Store?", options: ["sqlite", "postgres"] },
      { question: "Name?" },
      { question: "Token?", options: ["a", "b"], type: "access" as const },
    ].map((d) =>
      answers[d.question] ? { ...d, answer: answers[d.question] } : d,
    ),
  });

function answered() {
  const result = autoAnswerPlanText(file(), true);
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe("the basis of an auto-answered plan decision", () => {
  it("says which rule chose each answer", () => {
    const { answers } = answered();
    expect(answers.map((a) => a.basis)).toEqual([
      "recommended",
      "pick",
      "first",
      "none",
      "none",
    ]);
    expect(
      answeredForYouSummary(answers.map((a) => ({ ...a, kind: "question" }))),
    ).toBe(
      "5 questions answered for you, 1 of them by taking the first option, 2 with no option to pick",
    );
  });

  it("keeps the answers the file still holds", () => {
    const { answers, text } = answered();
    expect(stillAnswered(answers, text)).toEqual(answers);
    expect(
      stillAnswered(answers, file({ "Store?": "sqlite", "Tries?": "3" })).map(
        (a) => a.question,
      ),
    ).toEqual(["Store?"]);
    expect(stillAnswered([], text)).toEqual([]);
  });
});
