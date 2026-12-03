import { describe, expect, it } from "vitest";
import { commandCandidateSet } from "./candidates";
import { matchTerminalCommand, parseToolPermissions } from "./rules";

const rules = parseToolPermissions({
  deny: [
    "runTerminalCommand(Remove-Item *)",
    "runTerminalCommand(git push --force*)",
  ],
  ask: ["runTerminalCommand(git push*)"],
  allow: ["runTerminalCommand(echo *)", "runTerminalCommand(Start-Process *)"],
});

const decision = (command: string, shell: "powershell" | "cmd") =>
  matchTerminalCommand(rules, command, shell)?.decision;

describe("deny and ask rules read inside Start-Process and cmd start (SH6)", () => {
  it.each([
    "Start-Process git -ArgumentList 'push --force'",
    "Start-Process -FilePath git -ArgumentList 'push --force' -Wait",
    "Start-Process -NoNewWindow git -ArgumentList 'push','--force'",
    "saps git -Args 'push --force'",
    "start git 'push --force'",
    'Start-Process "git" -ArgumentList "push --force" -PassThru',
  ])("denies: %s", (command) => {
    expect(decision(command, "powershell")).toBe("deny");
  });

  it.each([
    ["Start-Process git -ArgumentList 'push --force'", "powershell"],
    [
      "Start-Process -FilePath git -ArgumentList 'push','--force'",
      "powershell",
    ],
    ["saps git -Args 'push --force'", "powershell"],
    ['cmd /c start "" /wait git push --force', "cmd"],
    ["cmd /c start /b git push --force", "cmd"],
  ] as const)("candidates include the started command line: %s", (c, shell) => {
    expect(commandCandidateSet(c, shell).list).toContain("git push --force");
  });

  it("asks for a plain push", () => {
    expect(
      decision(
        "Start-Process git -ArgumentList 'push origin main'",
        "powershell",
      ),
    ).toBe("ask");
  });

  it("reads a program named with -FilePath after other options", () => {
    expect(
      decision(
        "Start-Process -WorkingDirectory C:/x -FilePath Remove-Item -ArgumentList 'a'",
        "powershell",
      ),
    ).toBe("deny");
  });

  it.each([
    "cmd /c start git push --force",
    'cmd /c start "" /wait git push --force',
    'cmd /c start "title" git push --force',
    "cmd /c start /b git push --force",
  ])("cmd start: %s", (command) => {
    expect(decision(command, "cmd")).toBe("deny");
  });

  it("leaves an unrelated Start-Process allowed", () => {
    expect(decision("Start-Process notepad", "powershell")).toBe("allow");
  });
});
