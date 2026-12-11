import { describe, expect, it } from "vitest";

import { editTool } from "./edit.js";

import { validateToolCallArgsPresent } from "./index.js";

describe("a call missing a required argument", () => {
  it("is told the tool's parameters, so the next call can copy them", () => {
    const call = {
      id: "1",
      name: editTool.name,
      arguments: {},
      argumentsStr: "{}",
      startNotified: false,
    };
    expect(() => validateToolCallArgsPresent(call, editTool)).toThrow(
      /^Required parameter "\w+" missing for tool "Edit"\nEdit takes \{"/,
    );
  });
});
