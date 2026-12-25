import { describe, expect, it } from "vitest";
import type { ShellKind } from "../../util/shell";
import { protectedCommandHit } from "./protectedCall";

/**
 * The network-path check reads the words of every candidate as well as the
 * raw text, so a UNC path the shell would open is seen however it is quoted.
 */
const LDQ = "\u201c";
const RDQ = "\u201d";
const LSQ = "\u2018";
const RSQ = "\u2019";
const HOME = "C:/Users/me";
const UNC = "\\\\host\\share\\f.txt";

const hit = (command: string, shell?: ShellKind, skip: "network"[] = []) =>
  protectedCommandHit(command, HOME, skip, "C:/work", shell);

describe("a network path in a command", () => {
  it.each<[string, ShellKind | undefined]>([
    [`Get-Content ${LDQ}${UNC}${RDQ}`, "powershell"],
    [`Get-Content ${LDQ}${UNC}${RDQ}`, undefined],
    [`Get-Content ${LDQ}${UNC}${RDQ}`, "unknown"],
    [`Get-Content ${LSQ}${UNC}${RSQ}`, "powershell"],
    [`Get-Content ${LSQ}${UNC}${RSQ}`, undefined],
    [`dir ${LDQ}//host/share/f.txt${RDQ}`, "powershell"],
  ])("is seen in curly quotes: %j (%s)", (command, shell) => {
    expect(hit(command, shell)?.kind).toBe("network");
  });

  it("reports the curly-quoted path without its quotes", () => {
    expect(hit(`Get-Content ${LDQ}${UNC}${RDQ}`, "powershell")).toEqual({
      kind: "network",
      path: UNC,
    });
  });

  it("a POSIX shell keeps curly quotes as ordinary characters", () => {
    // In bash the word starts with the quote character: a relative file name
    expect(hit(`cat ${LDQ}//host/share/f.txt${RDQ}`, "bash")).toBeUndefined();
    expect(hit(`cat ${LSQ}//host/share/f.txt${RSQ}`, "zsh")).toBeUndefined();
  });

  it("stays off for the curly-quoted form when the rule is switched off", () => {
    const command = `Get-Content ${LDQ}${UNC}${RDQ}`;
    expect(hit(command, "powershell", ["network"])).toBeUndefined();
    expect(hit(command, undefined, ["network"])).toBeUndefined();
  });

  it("is seen after an option's equals sign", () => {
    expect(hit("robocopy --path=\\\\host\\share\\d x", "powershell")).toEqual({
      kind: "network",
      path: "\\\\host\\share\\d",
    });
    expect(hit("tool --src=//host/share/d", "bash")?.kind).toBe("network");
  });

  it("is seen where bash escapes each backslash", () => {
    // bash hands the program \\host\share\f
    expect(hit("cat \\\\\\\\host\\\\share\\\\f", "bash")?.kind).toBe("network");
  });

  it.each<[string, ShellKind | undefined, string]>([
    ["dir \\\\host\\share", "powershell", "\\\\host\\share"],
    ["dir \\\\host\\share", undefined, "\\\\host\\share"],
    ["ls //host/share", "bash", "//host/share"],
    ['type "\\\\host\\share\\f.txt"', "cmd", "\\\\host\\share\\f.txt"],
    ["cat '//host/share/f'", "bash", "//host/share/f"],
    ["ls /net/host/x", "bash", "/net/host/x"],
    // The raw text is read whatever the shell: bash would unescape this one
    ["cat \\\\host\\share", "bash", "\\\\host\\share"],
  ])("still reports %j (%s) as %j", (command, shell, path) => {
    expect(hit(command, shell)).toEqual({ kind: "network", path });
  });

  it.each<[string, ShellKind | undefined]>([
    ["curl https://host/x", "bash"],
    ["curl https://host/x", "powershell"],
    ["curl --url=https://host/x", "bash"],
    ["Invoke-WebRequest -Uri https://host/x", "powershell"],
    ["sed s//x/g f", "bash"],
    ["echo // comment", "bash"],
    ["echo // comment", undefined],
    ['node -e "// a comment"', "bash"],
    ["git clone https://github.com/a/b", undefined],
    ["ls a//b/c", "bash"],
    ["dir C:\\work\\src", "powershell"],
  ])("does not take %j (%s) for a network path", (command, shell) => {
    expect(hit(command, shell)?.kind).not.toBe("network");
  });
});
