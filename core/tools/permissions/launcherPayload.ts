/**
 * A launcher hands the rest of its line to another shell: `wsl ls -la` runs
 * `ls` in the Linux distribution, and `cmd /c dir /b` runs `dir` in cmd. The
 * text after it is that shell's, so a lint that reads it as PowerShell calls a
 * correct WSL command a mistake (plans/research/usage-review-2026-11-21.md,
 * section 2.6).
 *
 * The text a launcher takes ends where PowerShell takes over again: at `;`,
 * `|`, `&`, a redirection or the end of the line. A redirect is PowerShell's
 * own even when it follows a `wsl` call, so `wsl ls 2>/dev/null` is still
 * wrong and is still seen.
 */

/** `wsl`, `wsl.exe`, `cmd /c` and `cmd.exe /k`, at the start of a statement. */
const LAUNCHER =
  /(^|[;&|({\n]\s*)((?:&\s+)?(?:wsl(?:\.exe)?|cmd(?:\.exe)?\s+\/[ck]))(?=\s|$)/gi;

/** Where the launcher's own text stops. */
const END = /[;|&<>\n]/;

/**
 * `code` with the text each launcher passes on replaced by spaces, offsets and
 * line breaks kept. `code` is the command already read as code (strings
 * blanked), so a quoted payload is gone and an operator found here is real.
 */
export function blankLauncherPayloads(code: string): string {
  LAUNCHER.lastIndex = 0;
  let out = "";
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = LAUNCHER.exec(code)) !== null) {
    const start = m.index + m[0].length;
    if (start < from) continue;
    let stop = start;
    while (stop < code.length && !END.test(code[stop])) stop++;
    out += code.slice(from, start) + " ".repeat(stop - start);
    from = stop;
    LAUNCHER.lastIndex = stop;
  }
  return out + code.slice(from);
}
