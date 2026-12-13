import { beforeEach, describe, expect, it } from "vitest";

import type { ToolCall } from "../tools/types.js";

import {
  markUnparsedArguments,
  resetIncompleteCounts,
} from "./unparsedArguments.js";

function call(name: string, argumentsStr: string): ToolCall {
  return {
    id: "c",
    name,
    arguments: {},
    argumentsStr,
    startNotified: false,
  };
}

/** One reply that ended normally, with this one call. */
function reply(argumentsStr: string, name = "MultiEdit"): string | undefined {
  const c = call(name, argumentsStr);
  markUnparsedArguments([c], "tool_calls", 8192);
  return c.unparsedArguments;
}

// Complete JSON that is not an object closes nothing, so it reads as incomplete
const BROKEN = '{"file_path": "a.ts"} trailing';

describe("calls whose arguments keep arriving incomplete", () => {
  beforeEach(() => resetIncompleteCounts());

  it("the 1st says how to build it differently, the 2nd changes its shape, the 3rd stops", () => {
    expect(reply(BROKEN)).toContain("Build the call differently");
    expect(reply(BROKEN)).toContain(
      "This is the 2nd MultiEdit call in a row to arrive incomplete",
    );
    expect(reply(BROKEN)).toContain("Stop calling MultiEdit");
  });

  it("a call to the tool that parses ends the run", () => {
    reply(BROKEN);
    expect(reply('{"file_path": "a.ts", "edits": []}')).toBeUndefined();
    expect(reply(BROKEN)).toContain("Build the call differently");
  });

  it("counts each tool on its own, and starts again each turn", () => {
    reply(BROKEN);
    expect(reply(BROKEN, "Edit")).toContain("Build the call differently");
    resetIncompleteCounts();
    expect(reply(BROKEN)).toContain("Build the call differently");
  });
});
