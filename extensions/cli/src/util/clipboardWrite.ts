import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { PRIVATE_FILE_MODE } from "core/util/privateFiles.js";

import { shellChildEnv } from "../childEnv.js";
import { startupEnv } from "../startupEnv.js";

import { logger } from "./logger.js";
import {
  queryTmux,
  type TmuxQuery,
  tmuxLoadArgs,
  tmuxTarget,
} from "./tmuxClipboard.js";

/**
 * Puts text on the clipboard for `/copy` (plans/ROADMAP.md UX44), in the
 * order of plans/research/copy-as-markdown.md 12.1: the platform's clipboard
 * helper, then the OSC 52 terminal sequence, then a temporary file. The text
 * goes to a helper on stdin, never in its arguments. Inside tmux the
 * sequence goes through tmux itself, also after a helper worked
 * (plans/research/cli-visibility-sota-2027-01-01.md).
 */

export interface ClipboardHelper {
  /** The name shown to the person. */
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export type CopyOutcome =
  /** `tmux`: tmux was also given the text for its attached terminal. */
  | { method: "helper"; helper: string; tmux?: true }
  | { method: "osc52"; via?: "tmux" | "screen" }
  /** `tooLong`: the text was over the limit for the terminal's clipboard. */
  | { method: "file"; path: string; tooLong?: true };

export interface ClipboardDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  isTTY: boolean;
  /** Runs a helper with `input` on stdin; true when it exited 0. */
  run: (helper: ClipboardHelper, input: string) => Promise<boolean>;
  tmux: TmuxQuery;
  writeTerminal: (data: string) => void;
  writeTempFile: (text: string) => string;
}

const HELPER_TIMEOUT_MS = 5_000;
/**
 * The longest base64 payload sent as OSC 52. The protocol sets no limit and
 * terminals drop longer ones without a word; this is the usual convention.
 */
export const OSC52_MAX_BASE64 = 100_000;
/** GNU screen passes on only short DCS strings; older versions hold 256 bytes. */
const SCREEN_CHUNK = 240;

// Raw stdin bytes as UTF-8: clip.exe reads the console code page and
// mangles anything outside it
const POWERSHELL_COPY = [
  "$ErrorActionPreference = 'Stop';",
  "try {",
  "$buffer = New-Object System.IO.MemoryStream;",
  "[Console]::OpenStandardInput().CopyTo($buffer);",
  "Set-Clipboard -Value ([System.Text.Encoding]::UTF8.GetString($buffer.ToArray()))",
  "} catch { exit 1 }",
].join(" ");

const powershell = (command: string): ClipboardHelper => ({
  name: "PowerShell",
  command,
  args: ["-NoProfile", "-NonInteractive", "-Command", POWERSHELL_COPY],
});

const overSsh = (env: NodeJS.ProcessEnv) =>
  !!(env.SSH_CONNECTION || env.SSH_TTY || env.SSH_CLIENT);

function unixHelpers(env: NodeJS.ProcessEnv): ClipboardHelper[] {
  const out: ClipboardHelper[] = [];
  if (env.WSL_DISTRO_NAME && !overSsh(env))
    out.push(powershell("powershell.exe"));
  if (env.WAYLAND_DISPLAY) {
    out.push({ name: "wl-copy", command: "wl-copy", args: [] });
  }
  if (env.DISPLAY) {
    out.push(
      {
        name: "xclip",
        command: "xclip",
        args: ["-selection", "clipboard", "-in"],
      },
      { name: "xsel", command: "xsel", args: ["--clipboard", "--input"] },
    );
  }
  return out;
}

/**
 * The helpers to try, best first. Over SSH the clipboard of the remote
 * machine is not the person's, so only a forwarded display counts.
 */
export function clipboardHelpers(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): ClipboardHelper[] {
  switch (platform) {
    case "darwin":
      return overSsh(env)
        ? []
        : [
            {
              name: "pbcopy",
              command: "/usr/bin/pbcopy",
              args: [],
              // Without a UTF-8 locale pbcopy reads the bytes as Mac Roman
              env: { LC_ALL: "en_US.UTF-8" },
            },
          ];
    case "win32": {
      if (overSsh(env)) return [];
      const root = env.SystemRoot || env.windir || "C:\\Windows";
      return [
        powershell(
          path.win32.join(
            root,
            "System32",
            "WindowsPowerShell",
            "v1.0",
            "powershell.exe",
          ),
        ),
      ];
    }
    case "android":
      return env.TERMUX_VERSION
        ? [
            {
              name: "termux-clipboard-set",
              command: "termux-clipboard-set",
              args: [],
            },
          ]
        : [];
    default:
      return unixHelpers(env);
  }
}

/** OSC 52, selection `c` (clipboard). Only ever a write. */
export function osc52Sequence(text: string): string {
  return `\x1b]52;c;${Buffer.from(text, "utf8").toString("base64")}\x07`;
}

/** The sequence in pieces GNU screen hands to the terminal around it. */
export function screenWrapped(sequence: string): string {
  let out = "";
  for (let i = 0; i < sequence.length; i += SCREEN_CHUNK) {
    out += `\x1bP${sequence.slice(i, i + SCREEN_CHUNK)}\x1b\\`;
  }
  return out;
}

const tooLongForOsc52 = (text: string) =>
  Math.ceil(Buffer.byteLength(text, "utf8") / 3) * 4 > OSC52_MAX_BASE64;

function terminalTakesOsc52({ env, isTTY }: ClipboardDeps): boolean {
  if (!isTTY) return false;
  const term = env.TERM ?? "";
  if (term === "dumb" || term === "linux") return false;
  // VTE terminals (GNOME Terminal and others) do not implement it
  return !env.VTE_VERSION;
}

const attempt = (deps: ClipboardDeps, helper: ClipboardHelper, text: string) =>
  deps.run(helper, text).catch(() => false);

async function viaTmux(
  text: string,
  deps: ClipboardDeps,
  alsoSent: boolean,
): Promise<boolean> {
  const target = await tmuxTarget(deps.env.TMUX_PANE, deps.tmux).catch(
    () => undefined,
  );
  if (!target?.client) return false;
  const load = {
    name: "tmux",
    command: "tmux",
    args: tmuxLoadArgs(target.client),
  };
  if (await attempt(deps, load, text)) return true;
  // tmux before 3.2 has no -w; with set-clipboard on it takes the sequence
  if (alsoSent || target.setting !== "on") return false;
  deps.writeTerminal(osc52Sequence(text));
  return true;
}

async function viaTerminal(
  text: string,
  deps: ClipboardDeps,
): Promise<CopyOutcome | undefined> {
  if (deps.env.TMUX) {
    return (await viaTmux(text, deps, false))
      ? { method: "osc52", via: "tmux" }
      : undefined;
  }
  if (deps.env.STY) {
    deps.writeTerminal(screenWrapped(osc52Sequence(text)));
    return { method: "osc52", via: "screen" };
  }
  deps.writeTerminal(osc52Sequence(text));
  return { method: "osc52" };
}

/** Copies `text` by the first method that works. Throws only when the file fails too. */
export async function copyToClipboard(
  text: string,
  deps: ClipboardDeps = defaultClipboardDeps(),
): Promise<CopyOutcome> {
  const terminal = terminalTakesOsc52(deps);
  const tooLong = tooLongForOsc52(text);
  for (const helper of clipboardHelpers(deps.platform, deps.env)) {
    if (!(await attempt(deps, helper, text))) continue;
    // A tmux session can be attached from another machine later, and the
    // environment still describes where it started
    const also =
      !!deps.env.TMUX &&
      terminal &&
      !tooLong &&
      (await viaTmux(text, deps, true));
    return {
      method: "helper",
      helper: helper.name,
      ...(also && { tmux: true as const }),
    };
  }
  if (terminal && !tooLong) {
    const sent = await viaTerminal(text, deps);
    if (sent) return sent;
  }
  return {
    method: "file",
    path: deps.writeTempFile(text),
    ...(terminal && tooLong && { tooLong: true as const }),
  };
}

/**
 * Runs one helper. Its output is ignored and its exit awaited, not the
 * closing of its streams: xclip and wl-copy leave a child behind that keeps
 * serving the clipboard.
 */
export function runHelper(
  helper: ClipboardHelper,
  input: string,
  timeoutMs = HELPER_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    try {
      const child = spawn(helper.command, helper.args, {
        env: { ...shellChildEnv(), ...helper.env },
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
      timer = setTimeout(() => {
        child.kill();
        logger.debug(`Clipboard helper ${helper.name} timed out`);
        done(false);
      }, timeoutMs);
      child.on("error", (error) => {
        logger.debug(`Clipboard helper ${helper.name} failed:`, error);
        done(false);
      });
      child.on("exit", (code) => done(code === 0));
      child.stdin.on("error", () => {});
      child.stdin.end(input, "utf8");
    } catch (error) {
      logger.debug(`Clipboard helper ${helper.name} failed:`, error);
      done(false);
    }
  });
}

/** A new owner-only file in a new owner-only folder. */
export function writeCopyTempFile(text: string, base = os.tmpdir()): string {
  const dir = fs.mkdtempSync(path.join(base, "continuous-copy-"));
  const file = path.join(dir, "reply.md");
  fs.writeFileSync(file, text, { flag: "wx", mode: PRIVATE_FILE_MODE });
  return file;
}

function defaultClipboardDeps(): ClipboardDeps {
  // A test that reaches the real clipboard is a mistake in the test
  if (process.env.VITEST) {
    throw new Error("The real clipboard is not available in tests");
  }
  return {
    platform: process.platform,
    env: startupEnv,
    isTTY: process.stdout.isTTY === true,
    run: (helper, input) => runHelper(helper, input),
    tmux: queryTmux,
    writeTerminal: (data) => void process.stdout.write(data),
    writeTempFile: (text) => writeCopyTempFile(text),
  };
}
