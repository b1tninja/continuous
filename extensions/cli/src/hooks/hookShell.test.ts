import { describe, expect, it } from "vitest";

import { HOOK_SHELL_HELP, hookShellName, hookShellNote } from "./hookShell.js";

describe("the shell a hook command is run by", () => {
  it("is cmd.exe on Windows and /bin/sh elsewhere", () => {
    expect(hookShellName("win32")).toBe("cmd.exe /d /s /c");
    expect(hookShellName("linux")).toBe("/bin/sh -c");
    expect(hookShellName("darwin")).toBe("/bin/sh -c");
  });

  it("says it is not the terminal tool's shell", () => {
    expect(hookShellNote("win32")).toContain("cmd.exe /d /s /c");
    expect(hookShellNote("linux")).toContain("/bin/sh -c");
    expect(hookShellNote("linux")).toContain(
      "not by the terminal tool's shell",
    );
    expect(HOOK_SHELL_HELP).toContain("not by the terminal tool's shell");
  });
});
