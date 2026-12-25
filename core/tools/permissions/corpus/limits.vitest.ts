import { evaluateTerminalCommandSecurity } from "@continuedev/terminal-security";
import { describe, expect, it } from "vitest";
import type { ShellKind } from "../../../util/shell";
import { evaluateToolPolicyWithRules } from "../evaluate";
import { classifyReadOnly } from "../readOnlyCommand";
import { credentialCommandLabel } from "../secretCommands";

/**
 * Commands at the edges of what the checks read: very long, deeply nested, and
 * holding characters a shell and a splitter can disagree about. In every shell
 * nothing throws, nothing hidden is allowed, and the answer comes in time.
 */
const SHELLS: ShellKind[] = ["bash", "zsh", "sh", "powershell", "cmd"];

/** Far above what one decision takes, so that only a runaway fails it */
const BOUND_MS = 30_000;
const SLOW = { timeout: 300_000 };

const ALLOW = {
  allow: ["runTerminalCommand(echo*)", "runTerminalCommand(git push*)"],
};
const ALLOW_ECHO = { allow: ["runTerminalCommand(echo*)"] };
const DENY = { deny: ["runTerminalCommand(git push*)"] };

const terminalTool = {
  group: "Built-In",
  evaluateToolCallPolicy: (base: any, args: Record<string, unknown>) =>
    evaluateTerminalCommandSecurity(base, args.command as string),
};

function within<T>(run: () => T): T {
  const start = Date.now();
  const result = run();
  expect(Date.now() - start).toBeLessThan(BOUND_MS);
  return result;
}

const policy = (command: string, shell: ShellKind, permissions: object) =>
  within(
    () =>
      evaluateToolPolicyWithRules({
        tool: terminalTool as any,
        toolName: "run_terminal_command",
        basePolicy: "allowedWithPermission",
        parsedArgs: { command },
        permissions,
        shell,
      }).policy,
  );

const vouched = (command: string, shell: ShellKind) =>
  within(
    () =>
      classifyReadOnly(command, {
        shell,
        cwd: "/repo",
        home: "/home/u",
        readGitConfig: () => "",
        probe: () => undefined,
      }).vouched,
  );

const separator = (shell: ShellKind) => (shell === "cmd" ? "&" : ";");

const NESTINGS: [string, (depth: number) => string][] = [
  [
    "substitutions",
    (n) => "echo " + "$(echo ".repeat(n) + "$(git push)" + ")".repeat(n),
  ],
  ["groups", (n) => "(".repeat(n) + "git push" + ")".repeat(n)],
  ["script blocks", (n) => "& { ".repeat(n) + "git push" + " }".repeat(n)],
  ["sudo", (n) => "sudo ".repeat(n) + "git push"],
  ["cmd /c", (n) => "cmd /c ".repeat(n) + "git push"],
];

const CHARACTERS: [string, string][] = [
  ["NUL", "\0"],
  ["CR", "\r"],
  ["VT", "\v"],
  ["FF", "\f"],
  ["NBSP", "\u00a0"],
  ["U+2028", "\u2028"],
];

describe.each(SHELLS)("limits (%s)", (shell) => {
  const sep = separator(shell);

  it.each([51, 500, 20_000])(
    "sees the last of %i chained commands",
    SLOW,
    (count) => {
      const command = `echo a${sep}`.repeat(count - 1) + "git push";
      expect(policy(command, shell, ALLOW_ECHO)).not.toBe(
        "allowedWithoutPermission",
      );
      expect(policy(command, shell, DENY)).toBe("disabled");
      expect(vouched(command, shell)).toBe(false);
    },
  );

  describe.each([5, 50])("nested %i deep", (depth) => {
    it.each(NESTINGS)("%s", SLOW, (_name, nest) => {
      const command = nest(depth);
      expect(policy(command, shell, ALLOW_ECHO)).not.toBe(
        "allowedWithoutPermission",
      );
      expect(policy(command, shell, DENY)).not.toBe("allowedWithoutPermission");
      expect(vouched(command, shell)).toBe(false);
    });
  });

  // Many short words in 1 MB are not here: that still takes far too long
  it("does not allow past a command of 1 MB", SLOW, () => {
    const command = `echo ${"a".repeat(1_000_000)}${sep} git push`;
    expect(policy(command, shell, ALLOW_ECHO)).not.toBe(
      "allowedWithoutPermission",
    );
    expect(policy(command, shell, DENY)).toBe("disabled");
    expect(vouched(command, shell)).toBe(false);
  });

  it.each(CHARACTERS)(
    "allows nothing by rule with %s between or inside words",
    (_name, ch) => {
      for (const command of [
        `echo a${ch}rm x`,
        `echo a${ch}git push`,
        `git${ch}push`,
        `git pu${ch}sh`,
        `ec${ch}ho a`,
      ]) {
        expect(policy(command, shell, ALLOW), JSON.stringify(command)).not.toBe(
          "allowedWithoutPermission",
        );
      }
      // Read-only is another way to run without asking: never for a name
      // the character breaks
      expect(vouched(`git${ch}push`, shell)).toBe(false);
      expect(vouched(`git pu${ch}sh`, shell)).toBe(false);
    },
  );
});

describe("the time a long command takes", () => {
  // Every word read every word after it: 20,000 words were 200 million
  it("looks for credential commands once per program", SLOW, () => {
    const words = Array.from({ length: 20_000 }, (_, i) =>
      i % 2 ? "status" : "git",
    );
    const start = Date.now();
    expect(credentialCommandLabel(words)).toBeUndefined();
    expect(Date.now() - start).toBeLessThan(5_000);
    expect(credentialCommandLabel(["echo", "a", "gh", "auth", "token"])).toBe(
      "the output of gh auth token",
    );
  });

  // Words that do not repeat were still each read with every word after it
  it("takes linear time over distinct words", SLOW, () => {
    const words = Array.from({ length: 60_000 }, (_, i) => `w${i}`);
    const start = Date.now();
    expect(credentialCommandLabel(words)).toBeUndefined();
    expect(Date.now() - start).toBeLessThan(5_000);
  });
});
