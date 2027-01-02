import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { describe, expect, it, vi } from "vitest";

import {
  type ClipboardDeps,
  type ClipboardHelper,
  clipboardHelpers,
  copyToClipboard,
  OSC52_MAX_BASE64,
  osc52Sequence,
  runHelper,
  writeCopyTempFile,
} from "./clipboardWrite.js";

/* No test here reaches a real clipboard: every helper is a stand-in. */

const MS =
  " 192: kbs: (string) \\177\n 193: Ms: (string) \\033]52;%p1%s;%p2%s\\a\n";

/** A stand-in tmux server. */
const tmuxServer =
  (line = "external 1 /dev/pts/3\n", info = MS) =>
  async (args: string[]) =>
    args[0] === "display-message" ? line : info;

const TMUX = { TMUX: "/tmp/t,1,0", TMUX_PANE: "%4" };
const LOAD = expect.objectContaining({
  command: "tmux",
  args: ["load-buffer", "-w", "-t", "/dev/pts/3", "-"],
});
/** Only tmux works. */
const onlyTmux = () =>
  vi.fn(async (h: ClipboardHelper, _i: string) => h.command === "tmux");

function deps(over: Partial<ClipboardDeps> = {}) {
  return {
    platform: "darwin" as NodeJS.Platform,
    env: { TERM: "xterm-256color" },
    isTTY: true,
    run: vi.fn(async (_h: ClipboardHelper, _i: string) => true),
    tmux: vi.fn(tmuxServer()),
    writeTerminal: vi.fn(),
    writeTempFile: vi.fn(() => "/tmp/x/reply.md"),
    ...over,
  };
}
const failing = () => vi.fn(async () => false);
const names = (p: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  clipboardHelpers(p, env).map((h) => h.name);

describe("clipboardHelpers", () => {
  it("picks the platform's helpers", () => {
    expect(names("darwin", {})).toEqual(["pbcopy"]);
    expect(names("win32", {})).toEqual(["PowerShell"]);
    expect(names("linux", { WAYLAND_DISPLAY: "w", DISPLAY: ":0" })).toEqual([
      "wl-copy",
      "xclip",
      "xsel",
    ]);
    expect(names("linux", { WSL_DISTRO_NAME: "Ubuntu" })).toEqual([
      "PowerShell",
    ]);
    expect(names("linux", {})).toEqual([]);
  });

  it("runs Windows PowerShell by its full path", () => {
    const [h] = clipboardHelpers("win32", { SystemRoot: "D:\\Win" });
    expect(h.command).toBe(
      "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
  });

  it.runIf(process.platform === "win32")(
    "gives PowerShell a script that parses (parsed, never run)",
    () => {
      const [h] = clipboardHelpers("win32", process.env);
      const parsed = spawnSync(
        h.command,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:CN_TEST_SCRIPT, [ref]$null, [ref]$e); exit $e.Count",
        ],
        {
          env: { ...process.env, CN_TEST_SCRIPT: h.args.at(-1) },
          windowsHide: true,
        },
      );
      expect(parsed.status).toBe(0);
    },
  );

  it("over SSH uses only a forwarded display", () => {
    const ssh = { SSH_CONNECTION: "1 2 3 4" };
    expect(names("darwin", ssh)).toEqual([]);
    expect(names("win32", ssh)).toEqual([]);
    expect(names("linux", { ...ssh, DISPLAY: "localhost:10" })).toEqual([
      "xclip",
      "xsel",
    ]);
  });
});

describe("copyToClipboard", () => {
  it("uses the helper first", async () => {
    const d = deps();
    expect(await copyToClipboard("hi", d)).toEqual({
      method: "helper",
      helper: "pbcopy",
    });
    expect(d.run).toHaveBeenCalledWith(expect.anything(), "hi");
    expect(d.writeTerminal).not.toHaveBeenCalled();
    expect(d.tmux).not.toHaveBeenCalled();
  });

  it("tries the next helper when one fails", async () => {
    const run = vi.fn(async (h: ClipboardHelper) => h.name === "xsel");
    const d = deps({ platform: "linux", env: { DISPLAY: ":0" }, run });
    expect(await copyToClipboard("hi", d)).toEqual({
      method: "helper",
      helper: "xsel",
    });
  });

  it("falls back to OSC 52", async () => {
    const d = deps({ run: failing() });
    expect(await copyToClipboard("héllo", d)).toEqual({ method: "osc52" });
    expect(d.writeTerminal).toHaveBeenCalledWith(
      `\x1b]52;c;${Buffer.from("héllo").toString("base64")}\x07`,
    );
  });

  it("never sends the OSC 52 read query", () => {
    expect(osc52Sequence("?")).not.toContain(";?");
  });

  it.each<[string, Partial<ClipboardDeps>]>([
    ["no terminal", { isTTY: false }],
    ["a dumb terminal", { env: { TERM: "dumb" } }],
    ["a VTE terminal", { env: { VTE_VERSION: "7000" } }],
    ["tmux that cannot be asked", { env: TMUX, tmux: async () => undefined }],
    ["tmux before 3.2 with its default", { env: TMUX }],
  ])("writes a file with %s", async (_name, over) => {
    const d = deps({ run: failing(), ...over });
    expect(await copyToClipboard("hi", d)).toEqual({
      method: "file",
      path: "/tmp/x/reply.md",
    });
    expect(d.writeTerminal).not.toHaveBeenCalled();
  });

  it("writes a file for text too long for OSC 52, and says why", async () => {
    const d = deps({ run: failing() });
    const long = "a".repeat(OSC52_MAX_BASE64);
    expect(await copyToClipboard(long, d)).toEqual({
      method: "file",
      path: "/tmp/x/reply.md",
      tooLong: true,
    });
    const fits = "a".repeat((OSC52_MAX_BASE64 / 4) * 3);
    expect((await copyToClipboard(fits, d)).method).toBe("osc52");
  });

  it("passes OSC 52 through GNU screen in short pieces", async () => {
    const d = deps({ run: failing(), env: { STY: "1.pts" } });
    const text = "x".repeat(1000);
    expect(await copyToClipboard(text, d)).toEqual({
      method: "osc52",
      via: "screen",
    });
    const sent: string = vi.mocked(d.writeTerminal).mock.calls[0][0];
    const pieces = sent.split("\x1b\\").filter(Boolean);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((p) => p.startsWith("\x1bP") && p.length < 256)).toBe(
      true,
    );
    expect(pieces.map((p) => p.slice(2)).join("")).toBe(osc52Sequence(text));
  });

  it("refuses the real clipboard under test", async () => {
    await expect(copyToClipboard("hi")).rejects.toThrow(/not available/);
  });
});

describe("copyToClipboard in tmux", () => {
  it("loads a tmux buffer for the attached client with the default setting", async () => {
    const run = onlyTmux();
    const d = deps({ run, env: TMUX });
    expect(await copyToClipboard("hi", d)).toEqual({
      method: "osc52",
      via: "tmux",
    });
    expect(run).toHaveBeenLastCalledWith(LOAD, "hi");
    expect(d.writeTerminal).not.toHaveBeenCalled();
    expect(vi.mocked(d.tmux).mock.calls[0][0]).toContain("%4");
  });

  it("also tells tmux after a helper worked", async () => {
    const d = deps({ env: TMUX });
    expect(await copyToClipboard("hi", d)).toEqual({
      method: "helper",
      helper: "pbcopy",
      tmux: true,
    });
    expect(d.run).toHaveBeenLastCalledWith(LOAD, "hi");
  });

  it.each([
    ["set-clipboard off", tmuxServer("off 1 /dev/pts/3\n")],
    ["no client on this session", tmuxServer("on 0 /dev/pts/9\n")],
    [
      "a client without Ms",
      tmuxServer("on 1 /dev/pts/3\n", " 193: Ms: [missing]\n"),
    ],
  ])("leaves tmux alone with %s", async (_name, tmux) => {
    const d = deps({ run: onlyTmux(), env: TMUX, tmux });
    expect((await copyToClipboard("hi", d)).method).toBe("file");
    expect(d.run).not.toHaveBeenCalledWith(LOAD, "hi");
    expect(d.writeTerminal).not.toHaveBeenCalled();
    expect(await copyToClipboard("hi", deps({ env: TMUX, tmux }))).toEqual({
      method: "helper",
      helper: "pbcopy",
    });
  });

  it("writes the sequence itself to an old tmux with set-clipboard on", async () => {
    const d = deps({
      run: failing(),
      env: TMUX,
      tmux: tmuxServer("on 1 /dev/pts/3\n"),
    });
    expect((await copyToClipboard("hi", d)).method).toBe("osc52");
    expect(d.writeTerminal).toHaveBeenCalledWith(osc52Sequence("hi"));
  });
});

describe("runHelper", () => {
  const node = (script: string): ClipboardHelper => ({
    name: "node",
    command: process.execPath,
    args: ["-e", script],
  });

  it("passes the text on stdin and reports the exit code", async () => {
    const check =
      "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.exit(s==='a\\nb\\u00e9'?0:3))";
    expect(await runHelper(node(check), "a\nbé")).toBe(true);
    expect(await runHelper(node(check), "other")).toBe(false);
  });

  it("fails for a missing program and for one that hangs", async () => {
    expect(
      await runHelper(
        { name: "none", command: "no-such-clipboard-helper-x", args: [] },
        "a",
      ),
    ).toBe(false);
    expect(await runHelper(node("setTimeout(()=>{},60000)"), "a", 300)).toBe(
      false,
    );
  });
});

describe("writeCopyTempFile", () => {
  it("writes a new owner-only file each time", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cn-copy-test-"));
    try {
      const a = writeCopyTempFile("one", base);
      const b = writeCopyTempFile("two", base);
      expect(a).not.toBe(b);
      expect(fs.readFileSync(a, "utf8")).toBe("one");
      if (process.platform !== "win32") {
        expect(fs.statSync(a).mode & 0o777).toBe(0o600);
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
