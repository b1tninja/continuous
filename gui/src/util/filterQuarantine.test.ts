import { describe, expect, it } from "vitest";
import { planFilterQuarantine, type QuarantineItem } from "./filterQuarantine";

const user: QuarantineItem = { message: { role: "user", content: "hi" } };
const empty: QuarantineItem = { message: { role: "assistant", content: "" } };
const answer: QuarantineItem = {
  message: { role: "assistant", content: "done" },
};
const thinking: QuarantineItem = {
  message: { role: "thinking", content: "hmm" },
};
const call = (id: string, ...ids: string[]): QuarantineItem => ({
  message: { role: "assistant", id, content: "" },
  toolCallStates: [id, ...ids].map((toolCallId) => ({ toolCallId })),
});
const result = (toolCallId: string): QuarantineItem => ({
  message: { role: "tool", content: "output", toolCallId },
});

describe("planFilterQuarantine", () => {
  const history = [user, call("c1"), result("c1"), empty];

  it("withholds the result a filtered empty turn was answering", () => {
    const plan = planFilterQuarantine({
      history,
      stopReason: "content_filtered",
    });
    expect(plan).toEqual({
      marks: { c1: { toolResults: ["c1"] } },
      toolCallIds: ["c1"],
    });
  });

  it.each([
    "content_filtered",
    "CONTENT_FILTER",
    "refusal",
    "guardrail_intervened",
  ])("acts on the %s stop in any case", (stopReason) => {
    expect(planFilterQuarantine({ history, stopReason })).toBeDefined();
  });

  it("withholds every result of a parallel exchange", () => {
    const plan = planFilterQuarantine({
      history: [user, call("a", "b"), result("a"), result("b"), empty],
      stopReason: "content_filtered",
    });
    expect(plan?.toolCallIds).toEqual(["a", "b"]);
    expect(plan?.marks).toEqual({ a: { toolResults: ["a", "b"] } });
  });

  it("looks past reasoning between the call and the empty turn", () => {
    const plan = planFilterQuarantine({
      history: [user, call("c1"), result("c1"), thinking, empty],
      stopReason: "content_filtered",
    });
    expect(plan?.toolCallIds).toEqual(["c1"]);
  });

  it("takes only the newest exchange, leaving earlier results alone", () => {
    const plan = planFilterQuarantine({
      history: [
        user,
        call("old"),
        result("old"),
        call("new"),
        result("new"),
        empty,
      ],
      stopReason: "content_filtered",
    });
    expect(plan?.toolCallIds).toEqual(["new"]);
    expect(plan?.marks).toEqual({ new: { toolResults: ["new"] } });
  });

  it("keeps marks the item already has and does not repeat a removed id", () => {
    const marked: QuarantineItem = {
      ...call("a", "b"),
      removedByUser: { toolResults: ["a"], contextItems: [0] },
    };
    const plan = planFilterQuarantine({
      history: [user, marked, result("a"), result("b"), empty],
      stopReason: "content_filtered",
    });
    expect(plan?.toolCallIds).toEqual(["b"]);
    expect(plan?.marks).toEqual({
      a: { toolResults: ["a", "b"], contextItems: [0] },
    });
  });

  it("names an item with no message id by its position", () => {
    const noId: QuarantineItem = {
      message: { role: "assistant", content: "" },
      toolCallStates: [{ toolCallId: "x" }],
    };
    const plan = planFilterQuarantine({
      history: [user, noId, result("x"), empty],
      stopReason: "content_filtered",
    });
    expect(Object.keys(plan?.marks ?? {})).toEqual(["#1"]);
  });

  it("does nothing when it was already tried once", () => {
    expect(
      planFilterQuarantine({
        history,
        stopReason: "content_filtered",
        alreadyTried: true,
      }),
    ).toBeUndefined();
  });

  it.each([undefined, "stop", "end_turn", "length", "max_tokens"])(
    "does nothing for a %s stop, which is not a filter",
    (stopReason) => {
      expect(planFilterQuarantine({ history, stopReason })).toBeUndefined();
    },
  );

  it("does nothing when the reply has text or a tool call", () => {
    expect(
      planFilterQuarantine({
        history: [user, call("c1"), result("c1"), answer],
        stopReason: "content_filtered",
      }),
    ).toBeUndefined();
    expect(
      planFilterQuarantine({
        history: [user, call("c1"), result("c1"), call("c2")],
        stopReason: "content_filtered",
      }),
    ).toBeUndefined();
  });

  it("does nothing when the turn answers the person, not a tool result", () => {
    expect(
      planFilterQuarantine({
        history: [user, empty],
        stopReason: "content_filtered",
      }),
    ).toBeUndefined();
  });

  it("does nothing when every result is already withheld", () => {
    const marked: QuarantineItem = {
      ...call("c1"),
      removedByUser: { toolResults: ["c1"] },
    };
    expect(
      planFilterQuarantine({
        history: [user, marked, result("c1"), empty],
        stopReason: "content_filtered",
      }),
    ).toBeUndefined();
  });

  it("does nothing for an empty history or results with no call to name", () => {
    expect(
      planFilterQuarantine({ history: [], stopReason: "content_filtered" }),
    ).toBeUndefined();
    expect(
      planFilterQuarantine({
        history: [user, result("orphan"), empty],
        stopReason: "content_filtered",
      }),
    ).toBeUndefined();
  });
});
