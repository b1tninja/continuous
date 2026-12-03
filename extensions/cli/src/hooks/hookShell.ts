/**
 * The shell a hook command is run by. It is not the shell the terminal tool
 * uses: a hook is started with `cmd.exe /d /s /c` on Windows and `/bin/sh -c`
 * everywhere else, whatever `terminal.shell` says.
 */

export function hookShellName(platform: string = process.platform): string {
  return platform === "win32" ? "cmd.exe /d /s /c" : "/bin/sh -c";
}

/** One sentence for `continuous hooks`, naming the shell on this machine. */
export function hookShellNote(platform: string = process.platform): string {
  return `A hook command is run by ${hookShellName(platform)}, not by the terminal tool's shell, so write it for that shell.`;
}

/** The same fact for `--help`, which cannot know the machine it is read on. */
export const HOOK_SHELL_HELP =
  "A hook command is run by `cmd.exe /d /s /c` on Windows and `/bin/sh -c` elsewhere, not by the terminal tool's shell.";
