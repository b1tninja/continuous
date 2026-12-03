import { describe, expect, it } from "vitest";

import { cannotFitMessage, prunedNotice, pruneToFit } from "./pruneToFit.js";

type Item = { message: { role: string; toolCalls?: unknown[] }; size: number };

const user = (size = 10): Item => ({ message: { role: "user" }, size });
const reply = (size = 10): Item => ({ message: { role: "assistant" }, size });
const calls = (size = 10): Item => ({
  message: { role: "assistant", toolCalls: [{}] },
  size,
});

/** The same steps as pruneLastMessage in compaction.ts. */
function prune(history: Item[]): Item[] {
  if (history.length <= 1) return [];
  const before = history[history.length - 2];
  if (
    (before.message.role === "assistant" && before.message.toolCalls?.length) ||
    before.message.role === "user"
  ) {
    return history.slice(0, -2);
  }
  return history.slice(0, -1);
}

const fits = (limit: number) => (history: Item[]) => {
  const total = history.reduce((n, item) => n + item.size, 0);
  return total <= limit
    ? { isValid: true }
    : { isValid: false, error: `${total} > ${limit}` };
};

describe("pruneToFit", () => {
  it("leaves a history that fits alone", () => {
    const history = [user(), reply(), user()];
    const result = pruneToFit(history, fits(100), prune);
    expect(result.history).toBe(history);
    expect(result.removed).toBe(0);
    expect(result.validation.isValid).toBe(true);
    expect(result.stoppedAtPersonMessage).toBe(false);
  });

  it("never removes the person's latest message", () => {
    // before: [user1, reply1, user2] lost user2, and the model answered user1 again
    const history = [user(40), reply(40), user(40)];
    const result = pruneToFit(history, fits(100), prune);
    expect(result.history).toEqual(history);
    expect(result.removed).toBe(0);
    expect(result.validation.isValid).toBe(false);
    expect(result.stoppedAtPersonMessage).toBe(true);
  });

  it("removes the newest tool rounds after the person's message, and counts them", () => {
    const history = [user(10), calls(10), calls(50), calls(50)];
    const result = pruneToFit(history, fits(80), prune);
    // a round goes with the one before it when that one made tool calls
    expect(result.history).toEqual(history.slice(0, 2));
    expect(result.removed).toBe(2);
    expect(result.validation.isValid).toBe(true);
    expect(result.stoppedAtPersonMessage).toBe(false);
  });

  it("stops at the person's message when the tool rounds were not enough", () => {
    const history = [user(10), reply(10), user(90), calls(50), calls(50)];
    const result = pruneToFit(history, fits(100), prune);
    // the last step would take the person's message with it, so it is not taken
    expect(result.history.map((i) => i.message.role)).toContain("user");
    expect(result.history[2]).toBe(history[2]);
    expect(result.validation.isValid).toBe(false);
    expect(result.stoppedAtPersonMessage).toBe(true);
  });

  it("prunes as before when the history has no user message", () => {
    const history = [reply(60), reply(60)];
    const result = pruneToFit(history, fits(100), prune);
    expect(result.history).toEqual([history[0]]);
    expect(result.removed).toBe(1);
    expect(result.validation.isValid).toBe(true);
  });

  it("stops when pruning changes nothing", () => {
    const history = [reply(60), reply(60)];
    const result = pruneToFit(history, fits(10), (h) => h);
    expect(result.removed).toBe(0);
    expect(result.validation.isValid).toBe(false);
  });
});

describe("what the person is told", () => {
  it("says how many items were left out", () => {
    expect(prunedNotice(1)).toContain("newest 1 item ");
    expect(prunedNotice(3)).toContain("newest 3 items ");
    expect(prunedNotice(3)).toContain("/compact");
  });

  it("the error says the latest message is kept and what to do", () => {
    const text = cannotFitMessage({
      removed: 2,
      stoppedAtPersonMessage: true,
      validation: { isValid: false, error: "Context length exceeded: x" },
    });
    expect(text).toContain("Context length validation failed");
    expect(text).toContain("Context length exceeded: x");
    expect(text).toContain("newest 2 items left out");
    expect(text).toContain("/compact");
  });

  it("the error is the old one when the person's message was not the limit", () => {
    expect(
      cannotFitMessage({
        removed: 0,
        stoppedAtPersonMessage: false,
        validation: { isValid: false, error: "too big" },
      }),
    ).toBe("Context length validation failed: too big");
  });
});
