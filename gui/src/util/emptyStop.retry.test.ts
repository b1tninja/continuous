import { describe, expect, it } from "vitest";
import { shouldRetryEmptyTurn, turnFollowsToolResult } from "./emptyStop";

const user = { message: { role: "user", content: "hi" } };
const tool = { message: { role: "tool", content: "result" } };
const empty = { message: { role: "assistant", content: "" } };
const thinking = { message: { role: "thinking", content: "hmm" } };
const answer = { message: { role: "assistant", content: "done" } };
const call = {
  message: { role: "assistant", content: "" },
  toolCallStates: [{ toolCallId: "1" }],
};

describe("turnFollowsToolResult", () => {
  it("is true when the model turn answers a tool result", () => {
    expect(turnFollowsToolResult([user, call, tool, empty])).toBe(true);
    expect(turnFollowsToolResult([user, call, tool, thinking, empty])).toBe(
      true,
    );
  });
  it("is false for a turn that answers the person", () => {
    expect(turnFollowsToolResult([user, empty])).toBe(false);
    expect(turnFollowsToolResult([])).toBe(false);
  });
  it("is true when a steer sits between the tool result and the reply", () => {
    expect(turnFollowsToolResult([user, call, tool, user, empty])).toBe(true);
    expect(
      turnFollowsToolResult([user, call, tool, user, thinking, empty]),
    ).toBe(true);
  });
  it("is false for a new message after a finished turn", () => {
    expect(turnFollowsToolResult([user, call, tool, answer, user, empty])).toBe(
      false,
    );
  });
});

describe("shouldRetryEmptyTurn", () => {
  const empties = [user, call, tool, empty];

  it("retries an empty turn after a tool result", () => {
    expect(shouldRetryEmptyTurn({ history: empties })).toBe(true);
    expect(shouldRetryEmptyTurn({ history: empties, stopReason: "stop" })).toBe(
      true,
    );
  });

  it("retries a turn that only thought", () => {
    expect(
      shouldRetryEmptyTurn({ history: [user, call, tool, thinking, empty] }),
    ).toBe(true);
  });

  it("retries a turn that only thought after a steer (Nova Lite, 4 of 10)", () => {
    expect(
      shouldRetryEmptyTurn({
        history: [user, call, tool, user, thinking, empty],
      }),
    ).toBe(true);
  });

  it("never twice in a row", () => {
    expect(
      shouldRetryEmptyTurn({ history: empties, alreadyRetried: true }),
    ).toBe(false);
  });

  it.each([
    "length",
    "max_tokens",
    "model_context_window_exceeded",
    "content_filter",
    "refusal",
  ])(
    "does not retry a %s stop, which a repeat would hit again",
    (stopReason) => {
      expect(shouldRetryEmptyTurn({ history: empties, stopReason })).toBe(
        false,
      );
    },
  );

  it("does not retry a turn that has an answer or a tool call", () => {
    expect(shouldRetryEmptyTurn({ history: [user, call, tool, answer] })).toBe(
      false,
    );
    expect(shouldRetryEmptyTurn({ history: [user, call, tool, call] })).toBe(
      false,
    );
  });

  it("does not retry the first reply to a person", () => {
    expect(shouldRetryEmptyTurn({ history: [user, empty] })).toBe(false);
  });
});
