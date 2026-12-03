import type { CommandHookHandler } from "./types.js";

/** What to start for a command hook, and how its arguments reach the program. */
export interface CommandInvocation {
  file: string;
  args: string[];
  /** Windows only: pass the arguments to the program exactly as written. */
  verbatim: boolean;
}

/**
 * A command hook with an `args` list starts the program in `command` directly,
 * with no shell: nothing in an argument is split, expanded or quoted again. A
 * command hook without `args` goes through the shell, as it always has.
 */
export function isExecForm(handler: CommandHookHandler): boolean {
  return Array.isArray(handler.args);
}

/**
 * The file and arguments to spawn for a command hook.
 *
 * Shell form on Windows: the command line must reach cmd.exe verbatim. With an
 * argv array Node escapes every inner double quote as \", so a quoted script
 * path arrives mangled and the hook never runs. This is the same construction
 * `shell: true` uses: `cmd.exe /d /s /c "<command>"`, where /s strips exactly
 * the outer pair of quotes and keeps the rest as typed, and /d skips AutoRun
 * commands.
 */
export function commandInvocation(
  handler: CommandHookHandler,
  isWindows: boolean,
  comSpec: string | undefined,
): CommandInvocation {
  if (handler.args && isExecForm(handler)) {
    return { file: handler.command, args: [...handler.args], verbatim: false };
  }
  if (isWindows) {
    return {
      file: comSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", `"${handler.command}"`],
      verbatim: true,
    };
  }
  return { file: "/bin/sh", args: ["-c", handler.command], verbatim: false };
}

function quoteWord(word: string): string {
  return /^[\w@%+=:,./\\-]+$/.test(word) ? word : JSON.stringify(word);
}

/**
 * One line that stands for the hook, for showing it and for finding the
 * workspace scripts it runs: the command alone, or the program and its
 * arguments with the ones that need it in double quotes.
 */
export function commandLine(handler: CommandHookHandler): string {
  if (!isExecForm(handler)) return handler.command;
  return [handler.command, ...(handler.args ?? [])].map(quoteWord).join(" ");
}
