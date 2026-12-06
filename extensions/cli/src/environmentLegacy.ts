import { execSync } from "child_process";
import fs from "fs";

import { getCommandExecutor } from "core/util/commandExecutor.js";
import { sanitiseEnvValue } from "core/util/envDisclosure.js";
import { getTerminalShellPreference } from "core/util/shell.js";
import { TERMINAL_ENV_NOTICE } from "core/util/terminalEnvironment.js";

import { GIT_QUERY_TIMEOUT_MS } from "./util/git.js";

/**
 * The rollback switch (`environment.detail: off`, `--env-detail off`,
 * `CONTINUOUS_ENV_DISCLOSURE=legacy`): the environment texts of the terminal
 * agent as they were before the environment disclosure, copied from main
 * (9d4b6521a) and not changed, so a request with the switch on carries
 * main's bytes. The system message's part stays in systemMessage.ts, where
 * main had it (the folder it names is the one that module was loaded in).
 * Nothing here reads the session snapshot.
 */

/**
 * The facts about a session that change between two runs in the same folder:
 * the date and the git status. They used to sit in the system message, where
 * a changed working tree invalidated the cached prefix (tool list, system
 * text, AGENTS.md and rules) on every provider that caches it. They now go in
 * the first user message of the request, after the system checkpoint, so two
 * sessions started from the same config in the same folder read the same
 * cached prefix. Computed once per process, so the request is stable from
 * turn to turn; the stable facts (working directory, platform) stay in the
 * system message.
 */

function isGitRepo(): boolean {
  try {
    execSync("git rev-parse --is-inside-work-tree", {
      stdio: "ignore",
      timeout: GIT_QUERY_TIMEOUT_MS,
    });
    return true;
  } catch {
    return false;
  }
}

/** Most changed files listed in the block, and most characters they may take. */
export const MAX_GIT_STATUS_LINES = 40;
export const MAX_GIT_STATUS_CHARS = 4000;

/**
 * The porcelain lines in a fixed order (by path text), cut at the line and
 * character caps with an explicit "... and N more changed files" line, so a
 * large working tree cannot bloat the first user message.
 */
export function capGitStatus(
  status: string,
  maxLines: number = MAX_GIT_STATUS_LINES,
  maxChars: number = MAX_GIT_STATUS_CHARS,
): string {
  const lines = status
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
    .sort((a, b) => {
      const [pa, pb] = [a.slice(3), b.slice(3)];
      if (pa !== pb) return pa < pb ? -1 : 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  const kept: string[] = [];
  let chars = 0;
  for (const line of lines) {
    if (kept.length >= maxLines || chars + line.length + 1 > maxChars) break;
    kept.push(line);
    chars += line.length + 1;
  }
  const more = lines.length - kept.length;
  if (more > 0) kept.push(`... and ${more} more changed files`);
  return kept.join("\n");
}

/**
 * The porcelain text as the model may read it. File names come from the
 * repository: hidden and control characters are removed (a name spelled in
 * Unicode tag characters reaches the porcelain output as is when
 * `core.quotePath` is false) and `&`, `<` and `>` are escaped, so a path such
 * as `</context>x` cannot close the environment block. A line says how many
 * characters were removed. Nothing else changes: a clean tree and names
 * without those characters give the same bytes as before. The line and
 * character caps are `capGitStatus`; this runs after that cap. Only a trailing
 * newline is dropped, so the status column's leading space stays.
 */
export function gitStatusForPrompt(status: string): string {
  // Quotes stay as git wrote them: the shared sanitiser does not escape them,
  // so a name with a space keeps its porcelain quotes. trimEnd keeps the
  // status column's leading space that capGitStatus preserved.
  const { text, removed } = sanitiseEnvValue(status.trimEnd(), {
    maxChars: Number.POSITIVE_INFINITY,
  });
  if (removed === 0) return text;
  const what = removed === 1 ? "character was" : "characters were";
  return `${text}\n(${removed} hidden or control ${what} removed from file names.)`;
}

function getGitStatus(): string {
  try {
    if (!isGitRepo()) {
      return "Not a git repository";
    }
    const result = execSync("git status --porcelain", {
      encoding: "utf-8",
      cwd: process.cwd(),
      timeout: GIT_QUERY_TIMEOUT_MS,
    });
    return gitStatusForPrompt(capGitStatus(result)) || "Working tree clean";
  } catch {
    return "Git status not available";
  }
}

const ENVIRONMENT_BLOCK_OPEN = '<context name="environment">';
const ENVIRONMENT_BLOCK_CLOSE = "</context>";

let block: string | undefined;

/** The block for this process, built on first use (main's environmentContextBlock). */
export function legacyEnvironmentContextBlock(): string {
  if (block === undefined) {
    const today = new Date().toISOString().split("T")[0];
    block = `${ENVIRONMENT_BLOCK_OPEN}
Today's date: ${today}
Git status at the start of the session (a snapshot; it does not update during the conversation):
${getGitStatus()}
${ENVIRONMENT_BLOCK_CLOSE}`;
  }
  return block;
}

/** Forget the block, so the next request builds it again. For tests. */
export function resetLegacyEnvironmentContextBlock(): void {
  block = undefined;
}

/**
 * When running on Windows, but inside WSL, shell commands need to run using the WSL environment.
 */
function isRunningInWsl(): boolean {
  // WSL only applies when platform reports as Linux
  if (process.platform !== "linux") {
    return false;
  }

  if (process.env.WSL_DISTRO_NAME) {
    return true;
  }

  // Check /proc/version for Microsoft/WSL indicators
  try {
    const procVersion = fs.readFileSync("/proc/version", "utf8").toLowerCase();
    return procVersion.includes("microsoft") || procVersion.includes("wsl");
  } catch {
    return false;
  }
}

/**
 * One sentence for the tool description naming the shell the command runs in
 * (the same choice as getShellCommand), so the model writes for it: without
 * it, models wrote `a && b` on Windows, which Windows PowerShell rejects, and
 * lost several calls per run.
 */
export function legacyDescribeShell(
  platform: NodeJS.Platform = process.platform,
  shell: string | undefined = process.env.SHELL,
  wsl: boolean = platform === "linux" && isRunningInWsl(),
): string {
  const preference = getTerminalShellPreference();
  if (preference?.kind === "container") {
    return `Runs in ${getCommandExecutor().describe()}: use bash syntax and Linux paths; the command starts in the workspace folder and cannot see anything else.`;
  }
  const wslShell =
    platform === "win32" && preference?.kind === "wsl" ? preference : undefined;
  if (wslShell) {
    return `Runs in bash as a login shell inside WSL${wslShell.distro ? ` (${wslShell.distro})` : ""}, started from the workspace folder (a Windows drive appears as /mnt/c): use bash syntax and Linux paths.`;
  }
  if (platform === "win32") {
    return "Runs in Windows PowerShell 5.1 (powershell.exe) on Windows: chain commands with ; or a newline, not &&, and use PowerShell cmdlets and syntax.";
  }
  const name =
    (shell || "/bin/bash")
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.exe$/i, "") || "bash";
  const where = wsl ? "WSL" : platform === "darwin" ? "macOS" : platform;
  return `Runs in ${name} as a login shell on ${where}.`;
}

/**
 * The Bash tool's description as main built it. Main built it when
 * tools/runTerminalCommand.ts loaded, so that module calls this as it loads,
 * with the folder and the shell setting of that moment.
 */
export function legacyBashDescription(): string {
  return `Executes a terminal command and returns the output. ${legacyDescribeShell()}
${TERMINAL_ENV_NOTICE}

Commands are executed from the current working directory (${process.cwd()}). The shell keeps nothing between calls, so to run in a folder inside it, pass cwd instead of starting the command with 'cd'.

IMPORTANT: To edit files, use Edit/MultiEdit tools instead of bash commands (sed, awk, etc). A command that writes a file (redirection, Set-Content, node -e or python -c calling a write) counts as a file edit: use Write or Edit for it, and if Write or Edit was refused, the command is refused too.
`;
}
