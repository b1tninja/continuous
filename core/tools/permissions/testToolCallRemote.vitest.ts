import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { testToolCall, type TestToolCallInput } from "./testToolCall";

const sources: TestToolCallInput["sources"] = {
  user: { allow: ["runTerminalCommand(npm test*)"] },
};

const run = (remoteName?: string) =>
  testToolCall({
    tool: "runTerminalCommand",
    command: "npm test",
    sources,
    cwd: tmpdir(),
    ...(remoteName === undefined ? {} : { remoteName }),
  });

describe("the rule tester uses the shell that will run the command (SH3)", () => {
  it("applies an allow rule in a local window", () => {
    expect(run().decision).toBe("allow");
    expect(run("local").decision).toBe("allow");
  });

  it("does not apply an allow rule in a remote window, where the shell is not known", () => {
    for (const name of ["ssh-remote", "wsl", "dev-container"]) {
      expect(run(name).decision).not.toBe("allow");
    }
  });

  it("an explicit shell still wins over the window", () => {
    const r = testToolCall({
      tool: "runTerminalCommand",
      command: "npm test",
      sources,
      cwd: tmpdir(),
      shell: "bash",
      remoteName: "ssh-remote",
    });
    expect(r.decision).toBe("allow");
  });
});
