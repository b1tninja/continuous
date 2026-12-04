import { describe, expect, it } from "vitest";
import { testedShell } from "./testedShell";
import { testToolCall, type TestToolCallInput } from "./testToolCall";

const sources: TestToolCallInput["sources"] = {
  user: { allow: ["runTerminalCommand(npm test*)"] },
};

describe("the rule tester says which shell it tested with", () => {
  it("names a shell it was given, and says it was chosen", () => {
    expect(testedShell("bash")).toEqual({
      kind: "bash",
      source: "chosen",
      label: "bash (chosen for this test)",
    });
    expect(testedShell("unknown").label).toBe(
      "not known (chosen for this test)",
    );
  });

  it("names the terminal tool's own shell when none is given", () => {
    const shell = testedShell(undefined);
    expect(shell.source).toBe("spawned");
    expect(shell.label.length).toBeGreaterThan(0);
  });

  it("is on a terminal command's result and not on a file read's", () => {
    const command = testToolCall({
      tool: "runTerminalCommand",
      command: "npm test",
      sources,
      shell: "powershell",
    });
    expect(command.shell).toEqual({
      kind: "powershell",
      source: "chosen",
      label: "powershell (chosen for this test)",
    });
    const read = testToolCall({
      tool: "readFile",
      path: "a.txt",
      sources,
    });
    expect(read.shell).toBeUndefined();
  });
});
