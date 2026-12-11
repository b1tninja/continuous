import { describe, expect, it } from "vitest";
import { liftUnopenedThinking } from "./unopenedThinking";

describe("thinking whose <think> the template opened (issue #1072)", () => {
  it("is split off when </think> arrives", () => {
    expect(
      liftUnopenedThinking("The user wants a list.\n", "\n</think>\n\nHere"),
    ).toEqual({ reasoning: "The user wants a list.", answer: "Here" });
  });

  it("is left alone while it has not closed, after a <think> or a code block", () => {
    expect(liftUnopenedThinking("thinking", " more")).toBeUndefined();
    expect(liftUnopenedThinking("<think>a", "</think>b")).toBeUndefined();
    expect(
      liftUnopenedThinking("```xml\n", "<a></think>\n```"),
    ).toBeUndefined();
  });
});
