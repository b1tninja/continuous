import { describe, expect, it } from "vitest";
import { lintCommand } from "./commandLint";
import { blankLauncherPayloads } from "./launcherPayload";

/**
 * The text a launcher hands to another shell is that shell's: `wsl ls -la`
 * runs `ls` in Linux and `cmd /c dir /b` runs `dir` in cmd. Reading it as
 * PowerShell made a correct command a lint finding (UR4,
 * plans/research/usage-review-2026-11-21.md, section 2.6). What PowerShell
 * itself reads in the same line is still checked.
 */
const codes = (command: string) =>
  lintCommand(command, "powershell").map((f) => f.code);

const LAUNCHER_OK: [string, string][] = [
  [
    "wsl bash -c with chmod and a redirect inside double quotes",
    'wsl -d Ubuntu -- bash -c "chmod +x /tmp/x.sh; ls /tmp 2>/dev/null"',
  ],
  ["wsl bash -c with xargs", 'wsl bash -c "ls | xargs -n1 echo"'],
  [
    "wsl bash -c with a for loop over several lines",
    'wsl -d Ubuntu -- bash -c "for f in *.txt; do\n  cat $f 2>/dev/null\ndone"',
  ],
  [
    "wsl bash -lc in single quotes with export",
    "wsl.exe -d Ubuntu bash -lc 'export A=1; cd ~/x && make 2>&1 | tail'",
  ],
  ["cmd /c in quotes with set and &&", 'cmd.exe /c "set A=1 && dir /b"'],
  ["wsl with a bare Unix utility", "wsl -d Ubuntu -- chmod +x a.sh"],
  ["wsl with a bare utility and bundled flags", "wsl ls -la /mnt/c/Users"],
  ["wsl with a bare rm", "wsl -d Ubuntu -- rm -rf /tmp/build"],
  ["cmd /c with a %VAR% and a switch", "cmd /c dir /b %TEMP%"],
  ["cmd /c if exist", "cmd /c if exist a.txt type a.txt"],
  [
    "a launcher after another statement",
    "cd D:\\code\\x; wsl -d Ubuntu -- chmod +x a.sh",
  ],
];

describe("a launcher's own text is not read as PowerShell", () => {
  for (const [name, command] of LAUNCHER_OK) {
    it(`${name} raises no finding`, () => {
      expect(codes(command)).toEqual([]);
    });
  }
});

describe("a PowerShell mistake beside a launcher is still found", () => {
  it("a /dev/null redirect on a wsl call is PowerShell's and is still found", () => {
    expect(codes("wsl -d Ubuntu -- ls 2>/dev/null")).toContain("CL042");
  });

  it("a /dev/null redirect after a quoted bash -c payload", () => {
    expect(codes("wsl -d Ubuntu -- bash -c 'ls' 2>/dev/null")).toContain(
      "CL042",
    );
  });

  it("a bash heredoc after the launcher text", () => {
    expect(codes("wsl -- cat <<EOF\nx\nEOF")).toContain("CL001");
  });

  it("an export line on its own after a wsl call", () => {
    expect(codes("wsl -- ls\nexport FOO=1")).toContain("CL002");
  });

  it("a Unix utility after the launcher's line ends", () => {
    expect(codes("wsl -- ls; rm -rf build")).toContain("CL042");
  });

  it("a Unix utility piped from a wsl call", () => {
    expect(codes("wsl -- ls | rm -rf build")).toContain("CL042");
  });
});

describe("blankLauncherPayloads", () => {
  it("blanks to the next operator and keeps offsets", () => {
    const text = "wsl ls -la ; dir";
    const out = blankLauncherPayloads(text);
    expect(out).toHaveLength(text.length);
    expect(out).toBe(`wsl${" ".repeat(8)}; dir`);
  });

  it("leaves a command with no launcher alone", () => {
    expect(blankLauncherPayloads("Get-ChildItem -Force")).toBe(
      "Get-ChildItem -Force",
    );
  });

  it("does not take a name that merely contains wsl", () => {
    expect(blankLauncherPayloads("newsl ls -la")).toBe("newsl ls -la");
  });
});
