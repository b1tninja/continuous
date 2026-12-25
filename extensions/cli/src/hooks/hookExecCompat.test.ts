import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandInvocation } from "./commandInvocation.js";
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
  tool_input: {},
  tool_use_id: "id",
};

const hook = (rest: Partial<CommandHookHandler>): CommandHookHandler => ({
  type: "command",
  command: process.execPath,
  ...rest,
});

const run = (cwd: string, ...handlers: CommandHookHandler[]) =>
  runHooks({ PreToolUse: [{ hooks: handlers }] }, input, cwd);

describe("command hooks, Claude Code compatibility", () => {
  let root: string;
  let echo: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "hook compat-"));
    echo = path.join(root, "echo.js");
    fs.writeFileSync(
      echo,
      "process.stdout.write(JSON.stringify({a: process.argv.slice(2), p: process.env.CONTINUOUS_PROJECT_DIR}));",
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("gives the hook CONTINUOUS_PROJECT_DIR", async () => {
    const res = (await run(root, hook({ args: [echo] }))).results[0];
    expect(JSON.parse(res.stdout).p).toBe(root);
  });

  it("fills the project dir placeholders in exec form", async () => {
    const res = (
      await run(
        root,
        hook({
          args: [
            "${CLAUDE_PROJECT_DIR}/echo.js",
            "${CONTINUOUS_PROJECT_DIR}",
            "${CONTINUE_PROJECT_DIR}",
            "${HOME}",
          ],
        }),
      )
    ).results[0];
    expect(res.stderr).toBe("");
    expect(JSON.parse(res.stdout).a).toEqual([root, root, "${HOME}"]);
  });

  it("runs both hooks that differ only in their args", async () => {
    const res = await run(
      root,
      hook({ args: [echo, "one"] }),
      hook({ args: [echo, "two"] }),
    );
    expect(res.results.map((r) => JSON.parse(r.stdout).a)).toEqual([
      ["one"],
      ["two"],
    ]);
  });

  it("uses command_windows on Windows only", () => {
    const h = hook({ command: "./a.sh", command_windows: "a.cmd" });
    expect(commandInvocation(h, true, "cmd.exe").args.at(-1)).toBe('"a.cmd"');
    expect(commandInvocation(h, false, undefined).args.at(-1)).toBe("./a.sh");
    const exec = hook({ command: "a", command_windows: "b.exe", args: ["x"] });
    expect(commandInvocation(exec, true, undefined).file).toBe("b.exe");
    expect(commandInvocation(exec, false, undefined).file).toBe("a");
  });

  it("runs the command for this platform", async () => {
    const mine = `"${process.execPath}" "${echo}" mine`;
    const h =
      process.platform === "win32"
        ? hook({ command: "exit 1", command_windows: mine })
        : hook({ command: mine, command_windows: "exit 1" });
    const res = (await run(root, h)).results[0];
    expect(JSON.parse(res.stdout).a).toEqual(["mine"]);
  });

  it("fills ${...PROJECT_DIR} in a cmd.exe line, unless the path could be read as a command", () => {
    const h = hook({ command: 'node "${CLAUDE_PROJECT_DIR}/a.js"' });
    expect(
      commandInvocation(h, true, undefined, "C:\\my repo").args.at(-1),
    ).toBe('"node "C:\\my repo/a.js""');
    expect(commandInvocation(h, true, undefined, "C:\\a&b").args.at(-1)).toBe(
      '"node "${CLAUDE_PROJECT_DIR}/a.js""',
    );
    // sh expands the variable itself.
    expect(commandInvocation(h, false, undefined, "/r").args.at(-1)).toBe(
      h.command,
    );
  });

  it.runIf(process.platform === "win32")(
    "reports a .cmd file in exec form as a failed hook, not a crash",
    async () => {
      const cmd = path.join(root, "x.cmd");
      fs.writeFileSync(cmd, "@exit /b 0\r\n");
      const res = await run(root, hook({ command: cmd, args: [] }));
      expect(res.results[0].failureReason).toContain("could not start");
      expect(res.blocked).toBe(true);
    },
  );

  it("trusts and shows command_windows and the script it runs", () => {
    fs.writeFileSync(path.join(root, "w.js"), "1");
    const files = () => [
      {
        path: path.join(root, "settings.json"),
        hooks: {
          PreToolUse: [
            {
              hooks: [
                hook({ command: "./a.sh", command_windows: "node w.js" }),
              ],
            },
          ],
        } as HooksConfig,
      },
    ];
    expect(listProjectHandlers(files(), root)[0]).toContain(
      "on Windows: node w.js",
    );
    const before = fingerprintProjectHooks(root, files());
    fs.writeFileSync(path.join(root, "w.js"), "2");
    expect(fingerprintProjectHooks(root, files())).not.toBe(before);
  });
});
