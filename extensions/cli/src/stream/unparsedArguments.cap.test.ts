import { describe, expect, it } from "vitest";

import type { ToolCall } from "../tools/types.js";

import { markUnparsedArguments } from "./unparsedArguments.js";

const cutOffCall = (): ToolCall =>
  ({
    id: "c1",
    name: "Write",
    arguments: {},
    argumentsStr: '{"content":"first',
    startNotified: false,
  }) as ToolCall;

describe("markUnparsedArguments quotes the cap that was sent", () => {
  it("names the fitted cap, not the configured one", () => {
    const call = cutOffCall();
    markUnparsedArguments([call], "length", 2028);
    expect(call.unparsedArguments).toContain(
      "cut off at the output limit of 2028 tokens",
    );
  });

  it("names no number when no cap was sent", () => {
    for (const sent of [undefined, null]) {
      const call = cutOffCall();
      markUnparsedArguments([call], "length", sent);
      expect(call.unparsedArguments).toContain("cut off at the output limit,");
      expect(call.unparsedArguments).not.toContain("undefined");
      expect(call.unparsedArguments).not.toContain("null");
    }
  });
});
