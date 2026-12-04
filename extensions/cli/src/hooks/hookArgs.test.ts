import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandInvocation, commandLine } from "./commandInvocation.js";
import { runHooks } from "./hookRunner.js";
import { fingerprintProjectHooks, listProjectHandlers } from "./hookTrust.js";
import type {
  CommandHookHandler,
  HooksConfig,
  PreToolUseInput,
} from "./types.js";

const input: PreToolUseInput = {
  session_id: "s",
  transcript_path: "",
  cwd: process.cwd(),
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "ls" },
  tool_use_id: "id",
};

const handler = (command: string, args?: string[]): CommandHookHandler => ({
  type: "command",
  command,
  ...(args ? { args } : {}),
});

describe("command hooks in exec form (args)", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "hook-args-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("starts the program with each argument as one word and no shell", async () => {
    const script = path.join(root, "hook.js");
    fs.writeFileSync(
      script,
      "process.stdout.write(JSON.stringify(process.argv.slice(2)));",
    );
    const nasty = ["a & echo pwned | echo x ; $HOME 'q' %PATH%", "*"];
    const config: HooksConfig = {
      PreToolUse: [
        { hooks: [handler(process.execPath, [script, "two words", ...nasty])] },
      ],
    };
    const res = (await runHooks(config, input)).results[0];
    expect(res.stderr).toBe("");
    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual(["two words", ...nasty]);
  });

  it("fails closed when the program does not exist", async () => {
    const config: HooksConfig = {
      PreToolUse: [{ hooks: [handler(path.join(root, "missing"), [])] }],
    };
    const res = (await runHooks(config, input)).results[0];
    expect(res.failed).toBe(true);
  });

  it("builds the shell line for a command without args", () => {
    expect(commandInvocation(handler("echo hi"), false, undefined)).toEqual({
      file: "/bin/sh",
      args: ["-c", "echo hi"],
      verbatim: false,
    });
    expect(commandInvocation(handler("echo hi"), true, "C:\\cmd.exe")).toEqual({
      file: "C:\\cmd.exe",
      args: ["/d", "/s", "/c", '"echo hi"'],
      verbatim: true,
    });
  });

  it("treats an empty args list as exec form on every platform", () => {
    for (const win of [true, false]) {
      expect(commandInvocation(handler("node", []), win, undefined)).toEqual({
        file: "node",
        args: [],
        verbatim: false,
      });
    }
  });

  it("shows the program and quoted arguments on one line", () => {
    expect(commandLine(handler("echo hi"))).toBe("echo hi");
    expect(commandLine(handler("node", ["./a.js", "two words"]))).toBe(
      'node ./a.js "two words"',
    );
  });
});

describe("project trust and exec form", () => {
  const cwd = path.join(os.tmpdir(), "hook-args-project");
  const file = (arg: string) => [
    {
      path: path.join(cwd, "settings.json"),
      hooks: {
        PreToolUse: [{ hooks: [handler("node", ["a.js", arg])] }],
      } as HooksConfig,
    },
  ];

  it("changes the fingerprint when an argument changes", () => {
    expect(fingerprintProjectHooks(cwd, file("x"))).not.toBe(
      fingerprintProjectHooks(cwd, file("y")),
    );
  });

  it("lists the arguments in what would run", () => {
    expect(listProjectHandlers(file("b c"))).toEqual([
      '[PreToolUse] command: node a.js "b c"',
    ]);
  });
});
