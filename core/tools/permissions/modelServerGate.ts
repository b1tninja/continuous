import { spawnSync } from "node:child_process";

/**
 * A command that stops processes must not stop the server of the model that
 * is running the agent: `Get-Process python | Stop-Process` ends a Python
 * model server along with the scripts it was meant for. Only a model served
 * from this machine is checked, and only commands run on this machine. This
 * holds at every permission level, because the agent cannot go on once its
 * model is gone. What cannot be looked up is not blocked.
 */

export interface ServerProcess {
  pid: number;
  name: string;
}

export interface KillTargets {
  /** Process names, which may hold `*` and `?`. */
  names: string[];
  /** `pkill` patterns: a regular expression found anywhere in the name. */
  patterns: string[];
  pids: number[];
}

const KILL_VERB =
  /(^|[\s;|&({])(stop-process|spps|kill|taskkill|pkill|killall)(\.exe)?(?=$|[\s;|&)}])/i;

const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
]);

/** The port of an API base on this machine; undefined for any other. */
export function localPort(apiBase: string | undefined): number | undefined {
  if (!apiBase) return undefined;
  try {
    const url = new URL(apiBase);
    if (!LOCAL_HOSTS.has(url.hostname)) return undefined;
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    return Number.isInteger(port) ? port : undefined;
  } catch {
    return undefined;
  }
}

function words(list: string): string[] {
  return list
    .split(",")
    .map((w) => w.trim().replace(/^["']|["']$/g, ""))
    .filter((w) => w !== "" && !w.startsWith("-") && !w.startsWith("$"));
}

const LIST = `((?:["']?[\\w.*?-]+["']?)(?:\\s*,\\s*["']?[\\w.*?-]+["']?)*)`;

/** The process names and ids a command would stop, as far as it spells them. */
export function killTargets(command: string): KillTargets {
  const targets: KillTargets = { names: [], patterns: [], pids: [] };
  if (!KILL_VERB.test(command)) return targets;

  const each = (re: RegExp, use: (value: string) => void) => {
    for (const match of command.matchAll(re)) use(match[1]);
  };
  const names = (value: string) => targets.names.push(...words(value));
  const pids = (value: string) =>
    targets.pids.push(...words(value).map(Number).filter(Number.isInteger));

  // Get-Process python | Stop-Process
  each(
    new RegExp(
      `\\b(?:get-process|gps)\\s+(?:-name\\s+)?${LIST}[^;|\\n]*\\|[^;\\n]*\\b(?:stop-process|spps|kill)\\b`,
      "gi",
    ),
    names,
  );
  // ... | Where-Object { $_.Name -eq 'python' } | Stop-Process
  each(
    /\b(?:processname|name)\s+-(?:eq|like|ieq|ilike)\s+["']([\w.*?-]+)["']/gi,
    names,
  );
  each(
    new RegExp(
      `\\b(?:stop-process|spps|kill)\\b[^;|\\n]*?-name\\s+${LIST}`,
      "gi",
    ),
    names,
  );
  each(/\btaskkill(?:\.exe)?\b[^;|&\n]*?\/\/?im\s+["']?([\w.*?-]+)/gi, names);
  each(/\bkillall\s+(?:-\S+\s+)*["']?([\w.-]+)/gi, names);
  each(/\bpkill\s+(?:-\S+\s+)*["']?([\w.*?^$-]+)/gi, (p) =>
    targets.patterns.push(p),
  );
  each(/\btaskkill(?:\.exe)?\b[^;|&\n]*?\/\/?pid\s+(\d+)/gi, pids);
  each(
    /\b(?:stop-process|spps)\s+(?:-force\s+)?(?:-id\s+)?(\d+(?:\s*,\s*\d+)*)/gi,
    pids,
  );
  each(/(?:^|[\s;|&({])kill\s+(?:-(?:\w+)\s+)*(\d+)/gi, pids);
  return targets;
}

const bare = (name: string) => name.toLowerCase().replace(/\.exe$/, "");

function nameMatches(wanted: string, name: string): boolean {
  const pattern = bare(wanted)
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${pattern}$`).test(bare(name));
}

function patternMatches(pattern: string, name: string): boolean {
  try {
    return new RegExp(pattern, "i").test(name);
  } catch {
    return false;
  }
}

export function hitProcess(
  targets: KillTargets,
  processes: ServerProcess[],
): ServerProcess | undefined {
  return processes.find(
    (p) =>
      targets.pids.includes(p.pid) ||
      targets.names.some((n) => nameMatches(n, p.name)) ||
      targets.patterns.some((n) => patternMatches(n, p.name)),
  );
}

/**
 * Parents above the listener that also take the server down with them are
 * counted; a shell, a terminal or the desktop is where counting stops.
 */
const STOP_AT = new Set([
  "cmd",
  "powershell",
  "pwsh",
  "bash",
  "sh",
  "zsh",
  "fish",
  "explorer",
  "code",
  "windowsterminal",
  "conhost",
  "services",
  "wininit",
  "systemd",
  "init",
  "launchd",
  "tmux",
  "screen",
]);

type Lookup = (port: number) => ServerProcess[];

function run(program: string, args: string[]): string {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    timeout: 8000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  return String(result.stdout ?? "");
}

/** "pid ppid name" lines, the listener first, as a chain up its parents. */
function chain(lines: string): ServerProcess[] {
  const found: ServerProcess[] = [];
  for (const line of lines.split(/\r?\n/)) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const name = match[2].split(/[\\/]/).pop()!.trim();
    if (found.length > 0 && STOP_AT.has(bare(name))) break;
    found.push({ pid: Number(match[1]), name: name.replace(/\.exe$/i, "") });
  }
  return found;
}

const windowsLookup: Lookup = (port) =>
  chain(
    run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$c = Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object -First 1; $id = $c.OwningProcess; for ($i = 0; $id -and $i -lt 6; $i++) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"; if (-not $p) { break }; "$($p.ProcessId) $($p.Name)"; $id = $p.ParentProcessId }`,
    ]),
  );

const posixLookup: Lookup = (port) => {
  let pid = Number(
    run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n")[0],
  );
  const lines: string[] = [];
  for (let i = 0; pid > 1 && i < 6; i++) {
    const row = run("ps", ["-o", "ppid=,comm=", "-p", String(pid)])
      .trim()
      .match(/^(\d+)\s+(.+)$/);
    if (!row) break;
    lines.push(`${pid} ${row[2]}`);
    pid = Number(row[1]);
  }
  return chain(lines.join("\n"));
};

export const serverProcesses: Lookup = (port) => {
  try {
    return process.platform === "win32"
      ? windowsLookup(port)
      : posixLookup(port);
  } catch {
    return [];
  }
};

/** Why the command is not run, or undefined when it may run. */
export function modelServerGate(
  command: string,
  executor: { kind: "local" | "wsl" | "container" },
  apiBase: string | undefined,
  lookup: Lookup = serverProcesses,
): string | undefined {
  if (executor.kind !== "local") return undefined;
  const port = localPort(apiBase);
  if (port === undefined) return undefined;
  const targets = killTargets(command);
  if (
    targets.names.length + targets.patterns.length + targets.pids.length ===
    0
  ) {
    return undefined;
  }
  const hit = hitProcess(targets, lookup(port));
  if (!hit) return undefined;
  return (
    `Command not run: it would stop the server of the model you are running on ` +
    `(${hit.name}, process ${hit.pid}, port ${port}). ` +
    `Stop only the processes you started, by their process id, and do not stop processes by name.`
  );
}
