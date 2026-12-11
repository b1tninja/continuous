import { describe, expect, it } from "vitest";

import { buildReviewMessages, callEffect } from "./prompt";

describe("the reviewer is told when create_new_file replaces a file", () => {
  it("names the overwrite after the arguments", () => {
    expect(
      callEffect("create_new_file", { filepath: "a.ts", overwrite: true }),
    ).toBe("\neffect: replaces all of an existing file's content (overwrite)");
  });

  it("says nothing for a plain create or another tool", () => {
    expect(callEffect("create_new_file", { filepath: "a.ts" })).toBe("");
    expect(callEffect("run_terminal_command", { overwrite: true })).toBe("");
  });

  it("the line is in the call the reviewer reads", () => {
    const messages = buildReviewMessages({
      toolName: "create_new_file",
      args: { filepath: "a.ts", contents: "x", overwrite: true },
      history: { userMessages: [], toolCalls: [] },
      environment: {},
      nonce: "n0",
    });
    const user = String(messages.at(-1)?.content);
    expect(user).toContain(
      "effect: replaces all of an existing file's content",
    );
  });
});
