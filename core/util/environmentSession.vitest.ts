import { afterEach, describe, expect, it } from "vitest";

import type { EnvironmentOff, SessionEnvironment } from "..";

import {
  runTerminalCommandTool,
  withTerminalToolSentence,
} from "../tools/definitions/runTerminalCommand";
import {
  placeEnvironment,
  withLeadingText,
  withTrailingText,
} from "./environmentMessages";
import { editorSessionEnvironment } from "./environmentSession";
import {
  getTerminalShellPreference,
  resolveShell,
  setSessionTerminalShell,
  setTerminalShellPreference,
} from "./shell";

const machine = {
  homedir: "/home/zzcanaryuser",
  userName: "zzcanaryuser",
  hostName: "box-1234",
  addresses: [],
  arch: "x64",
  release: "6.8.0",
  timeZone: undefined,
  locale: undefined,
};

afterEach(() => {
  setSessionTerminalShell(undefined);
  setTerminalShellPreference(undefined);
});

/** The answer as a session environment: the disclosure is on in these tests. */
function on(x: SessionEnvironment | EnvironmentOff): SessionEnvironment {
  if ("off" in x) throw new Error("the disclosure is off");
  return x;
}

describe("editorSessionEnvironment (ENV13, ENV14)", () => {
  it("gathers a new session once and freezes the executor at its shell", async () => {
    setTerminalShellPreference({ kind: "container", image: "node:22" });
    const env = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => ["file:///home/zzcanaryuser/acme-api"],
        gather: { platform: "linux", env: {}, machine, skipGit: true },
      }),
    );
    expect(env.detail).toBe("standard");
    expect(env.snapshot.shell.container?.image).toBe("node:22");
    expect(env.strings?.toolSentence).toContain("container");
    expect(env.strings?.firstMessageBlock).toContain("~/acme-api");
    expect(JSON.stringify(env.strings)).not.toContain("zzcanaryuser");
    // The setting changes mid-session: the executor keeps the session's shell
    setTerminalShellPreference(undefined);
    expect(getTerminalShellPreference({})).toEqual({
      kind: "container",
      image: "node:22",
    });
    expect(resolveShell({ platform: "linux", env: {} }).executable).toBe(
      "docker",
    );
  });

  it("a new session names the editor and its version once, in the first-message block", async () => {
    const env = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => ["file:///home/zzcanaryuser/acme-api"],
        editor: async () => ({
          name: "Visual Studio Code",
          version: "1.146.0",
        }),
        gather: { platform: "linux", env: {}, machine, skipGit: true },
      }),
    );
    expect(env.snapshot.editor).toEqual({
      name: "Visual Studio Code",
      version: "1.146.0",
    });
    expect(env.strings?.firstMessageBlock).toContain(
      "Editor: Visual Studio Code 1.146.0",
    );
    expect(env.strings?.systemLine).not.toContain("Visual Studio Code");
    // An editor that cannot say: no line, and the session still starts
    const without = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => ["file:///home/zzcanaryuser/acme-api"],
        editor: async () => {
          throw new Error("no ide info");
        },
        gather: { platform: "linux", env: {}, machine, skipGit: true },
      }),
    );
    expect(without.strings?.firstMessageBlock).not.toContain("Editor:");
  });

  it("a saved session in the same folder with the same setting keeps its texts and its shell", async () => {
    setTerminalShellPreference({ kind: "wsl", distro: "archlinux" });
    const gather = {
      platform: "win32" as const,
      env: {},
      machine,
      skipGit: true,
    };
    const roots = ["file:///c%3A/code/acme-api"];
    const first = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => roots,
        gather,
      }),
    );
    setSessionTerminalShell(undefined);
    const resumed = await editorSessionEnvironment({
      saved: first,
      workspaceDirs: async () => roots,
      gather,
    });
    expect(resumed).toBe(first);
    expect(getTerminalShellPreference({})).toEqual({
      kind: "wsl",
      distro: "archlinux",
    });
  });

  it("a resume after the shell setting changed runs the shell set now, with a notice (ENV33)", async () => {
    setTerminalShellPreference({ kind: "wsl", distro: "archlinux" });
    const gather = {
      platform: "win32" as const,
      env: {},
      machine,
      skipGit: true,
    };
    const first = on(
      await editorSessionEnvironment({ workspaceDirs: async () => [], gather }),
    );
    setTerminalShellPreference(undefined);
    const resumed = on(
      await editorSessionEnvironment({
        saved: first,
        workspaceDirs: async () => [],
        gather,
      }),
    );
    // The first bytes stay the session's; the executor follows the setting
    expect(resumed.strings).toEqual(first.strings);
    expect(getTerminalShellPreference({})).toBeUndefined();
    expect(resumed.pendingUpdate).toContain(
      "The terminal shell is not the one this session started with",
    );
    expect(resumed.pendingUpdate).toContain("Windows PowerShell 5.1");
    expect(resumed.pendingUpdate).not.toContain("zzcanaryuser");
    // Told once: the next resume with the same setting adds nothing
    const again = on(
      await editorSessionEnvironment({
        saved: { ...resumed, pendingUpdate: undefined },
        workspaceDirs: async () => [],
        gather,
      }),
    );
    expect(again.pendingUpdate).toBeUndefined();
  });

  it("a resume in other workspace folders reads them again, and keeps the first bytes", async () => {
    const calls: string[] = [];
    const git = async (args: string[], cwd: string) => {
      calls.push(`${cwd}: ${args.join(" ")}`);
      if (args[0] === "rev-parse") return "true\n";
      if (args[0] === "branch") return "release\n";
      if (args[0] === "status") return " M lib/new.ts\0";
      throw new Error("not set");
    };
    const gather = { platform: "linux" as const, env: {}, machine, git };
    const first = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => ["file:///home/zzcanaryuser/acme-api"],
        gather,
      }),
    );
    calls.length = 0;
    const resumed = on(
      await editorSessionEnvironment({
        saved: first,
        workspaceDirs: async () => ["file:///home/zzcanaryuser/other-app"],
        gather,
      }),
    );
    expect(resumed.strings).toEqual(first.strings);
    expect(calls[0]).toBe(
      "/home/zzcanaryuser/other-app: rev-parse --is-inside-work-tree",
    );
    expect(resumed.pendingUpdate).toContain("another folder");
    expect(resumed.pendingUpdate).toContain("other-app (~/other-app)");
    expect(resumed.pendingUpdate).toContain("on branch release");
    expect(resumed.pendingUpdate).not.toContain("zzcanaryuser");
    expect(resumed.told?.roots).toEqual([
      "file:///home/zzcanaryuser/other-app",
    ]);
  });

  it("a new session reads the setting, not the shell an earlier session froze", async () => {
    setSessionTerminalShell({ kind: "wsl" });
    setTerminalShellPreference(undefined);
    const env = on(
      await editorSessionEnvironment({
        workspaceDirs: async () => [],
        gather: { platform: "win32", env: {}, machine, skipGit: true },
      }),
    );
    expect(env.snapshot.shell.wsl).toBeUndefined();
    expect(env.strings?.toolSentence).toContain("Windows PowerShell 5.1");
    expect(getTerminalShellPreference({})).toBeUndefined();
  });

  it("with the disclosure off nothing is gathered and the executor follows the setting", async () => {
    setSessionTerminalShell({ kind: "wsl" });
    let asked = 0;
    const answer = await editorSessionEnvironment({
      workspaceDirs: async () => {
        asked++;
        return [];
      },
      disclosure: {
        mode: "legacy",
        detail: "standard",
        source: "CONTINUOUS_ENV_DISCLOSURE=legacy",
      },
      gather: {
        git: async () => {
          throw new Error("no git with the disclosure off");
        },
      },
    });
    expect(answer).toEqual({
      off: true,
      source: "CONTINUOUS_ENV_DISCLOSURE=legacy",
    });
    expect(asked).toBe(0);
    expect(getTerminalShellPreference({})).toBeUndefined();
  });
});

describe("the terminal tool's shell sentence", () => {
  it("the definition is main's text; a session's sentence replaces only the terminal tool's", () => {
    // Before the disclosure, and with it off, the tool names the host
    expect(runTerminalCommandTool.function.description).toContain(
      "Choose terminal commands",
    );
    expect(runTerminalCommandTool.function.description).not.toContain(
      process.cwd(),
    );
    const other = {
      function: { name: "read_file", description: "Reads." },
    };
    const [terminal, read] = withTerminalToolSentence(
      [runTerminalCommandTool, other],
      "Runs in TESTSHELL.",
      "posix",
    );
    expect(terminal.function.description).toMatch(/Runs in TESTSHELL\.$/);
    expect(terminal.function.description).not.toContain(
      "Choose terminal commands",
    );
    expect(
      (terminal as typeof runTerminalCommandTool).systemMessageDescription
        ?.prefix,
    ).toContain("Runs in TESTSHELL.");
    expect(read).toBe(other);
  });
});

describe("placing the texts in messages", () => {
  const msgs: Array<{ role: string; content: unknown }> = [
    { role: "system", content: "s" },
    { role: "user", content: "one" },
    { role: "assistant", content: "a" },
    { role: "user", content: [{ type: "text", text: "two" }] },
  ];
  const isUser = (m: { role: string }) => m.role === "user";

  it("the first block goes on the first user message, notices on theirs", () => {
    const out = placeEnvironment(
      msgs,
      isUser,
      (m, add) => ({
        ...m,
        content: withTrailingText(
          withLeadingText(m.content, add.first ?? ""),
          add.notices.join("\n\n"),
        ),
      }),
      "BLOCK",
      [{ userTurn: 1, localDay: "2026-11-13", text: "NOTICE" }],
    );
    expect(out[1].content).toBe("BLOCK\n\none");
    expect(out[3].content).toEqual([
      { type: "text", text: "two" },
      { type: "text", text: "NOTICE" },
    ]);
    expect(out[0]).toBe(msgs[0]);
    expect(msgs[1].content).toBe("one");
  });

  it("a removed turn's block, changes and last date go on the next sent turn", () => {
    const three = [
      { role: "user", content: "zero", removed: true },
      { role: "user", content: "one", removed: true },
      { role: "user", content: "two" },
    ];
    const at = (userTurn: number, text: string, kind?: string) =>
      ({ userTurn, localDay: "2026-11-13", text, kind }) as never;
    const out = placeEnvironment(
      three,
      isUser,
      (m, add) => ({
        ...m,
        content: [add.first, m.content, ...add.notices].join("|"),
      }),
      "BLOCK",
      [
        at(0, "OLD-DATE"),
        at(0, "CHANGE", "change"),
        at(1, "EDITOR", "editor"),
        at(1, "NEW-DATE", "date"),
        at(2, "MINE"),
      ],
      (m) => !!m.removed,
    );
    expect(out[0]).toBe(three[0]);
    expect(out[1]).toBe(three[1]);
    expect(out[2].content).toBe("BLOCK|two|CHANGE|NEW-DATE|MINE");
  });
});
