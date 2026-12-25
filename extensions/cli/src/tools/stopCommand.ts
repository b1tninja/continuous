import { spawn, spawnSync, type ChildProcess } from "child_process";
import fs from "fs";

/*
 * Ending a command the turn started, with everything it started.
 *
 * The command stays in the CLI's own process group and session: the terminal's
 * Ctrl+C reaches it and it can prompt on /dev/tty. Node can only give a child
 * a group of its own together with a new session, so at stop time the tree is
 * found by parent pid instead. Windows: taskkill /T /F walks the tree.
 */

/** How long the processes get after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2000;
/** The longest a stop is waited for. */
const STOP_WAIT_MS = 5000;
const POLL_MS = 100;

/** Where the command's shell runs (core/util/commandExecutor.ts). */
export interface CommandPlace {
  kind: "local" | "wsl" | "container";
  executable: string;
}

export interface StopOutcome {
  /** True only when the processes are known to be gone */
  confirmed: boolean;
  /** Process ids still seen running */
  survivors: number[];
}

const hasExited = (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null;

export interface ProcessRow {
  pid: number;
  ppid: number;
  dead: boolean;
}

function procTable(): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      // "pid (name) state ppid ...": the name may itself hold ")" and spaces
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      rows.push({ pid: Number(name), ppid: Number(ppid), dead: state === "Z" });
    } catch {
      // ended while we were reading
    }
  }
  return rows;
}

/**
 * The rows of `ps -o pid= -o ppid= -o stat=`. Undefined when a line has no
 * parent column: a listing that cannot name parents finds no child, and must
 * not be read as "nothing is left running".
 */
export function parsePsRows(stdout: string): ProcessRow[] | undefined {
  const rows: ProcessRow[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const [pid, ppid, stat] = line.trim().split(/\s+/);
    if (!/^\d+$/.test(pid ?? "") || !/^\d+$/.test(ppid ?? "")) return undefined;
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      dead: !!stat?.startsWith("Z"),
    });
  }
  return rows.length > 0 ? rows : undefined;
}

/** Undefined when the processes cannot be listed. */
function processTable(): ProcessRow[] | undefined {
  try {
    if (process.platform === "linux") return procTable();
    // One -o for each column: BSD ps (macOS) reads everything after the first
    // "=" of "pid=,ppid=,stat=" as the header of the pid column and prints
    // the pid alone, so no child would ever be found
    const ps = spawnSync(
      "ps",
      ["-A", "-o", "pid=", "-o", "ppid=", "-o", "stat="],
      { encoding: "utf8", timeout: 2000 },
    );
    if (ps.status !== 0) return undefined;
    return parsePsRows(ps.stdout);
  } catch {
    return undefined;
  }
}

/**
 * Brings `tracked` up to date: adds the children of the processes in it and
 * drops those that have gone, so a pid is never signalled after it was seen
 * to end. False when the processes cannot be listed.
 */
function rescan(child: ChildProcess, tracked: Set<number>): boolean {
  const root = child.pid!;
  const table = processTable();
  if (table) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const row of table) {
        if (tracked.has(row.ppid) && !tracked.has(row.pid)) {
          tracked.add(row.pid);
          grew = true;
        }
      }
    }
    const live = new Set(table.filter((r) => !r.dead).map((r) => r.pid));
    for (const pid of tracked) if (!live.has(pid)) tracked.delete(pid);
  }
  if (hasExited(child)) tracked.delete(root);
  return !!table;
}

function signalAll(pids: Set<number>, signal: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // gone, or not ours to signal: the next scan tells which
    }
  }
}

function stopPosixTree(
  child: ChildProcess,
  closed: () => boolean,
): Promise<StopOutcome> {
  return new Promise((resolve) => {
    const tracked = new Set<number>(hasExited(child) ? [] : [child.pid!]);
    let listed = rescan(child, tracked);
    signalAll(tracked, "SIGTERM");
    // Without a list only the shell is known, and what it started is not
    if (!listed && !hasExited(child)) child.kill("SIGTERM");
    const started = Date.now();
    const poll = setInterval(() => {
      const waited = Date.now() - started;
      listed = rescan(child, tracked) && listed;
      if (waited >= KILL_GRACE_MS) signalAll(tracked, "SIGKILL");
      // Open output pipes mean something the tree walk lost still runs
      const gone = listed && tracked.size === 0 && hasExited(child) && closed();
      if (gone || waited >= STOP_WAIT_MS) {
        clearInterval(poll);
        resolve({ confirmed: gone, survivors: [...tracked] });
      }
    }, POLL_MS);
  });
}

function stopWindowsTree(
  child: ChildProcess,
  closed: () => boolean,
): Promise<StopOutcome> {
  return new Promise((resolve) => {
    let killed = false;
    const killShell = () => {
      if (!hasExited(child)) child.kill("SIGTERM");
    };
    const done = (confirmed: boolean) => {
      clearTimeout(timer);
      clearInterval(poll);
      const survivors = confirmed || hasExited(child) ? [] : [child.pid!];
      resolve({ confirmed, survivors });
    };
    const timer = setTimeout(() => done(false), STOP_WAIT_MS);
    // "close": nothing holds the output pipes any more
    const poll = setInterval(() => {
      if (killed && closed()) done(true);
    }, POLL_MS);
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.on("error", killShell);
    killer.on("exit", (code) => {
      killed = code === 0;
      if (!killed) killShell();
    });
  });
}

/**
 * Ends the command's processes and says whether they are known to be gone.
 * For WSL and a container only the client on this side can be signalled, so
 * their end is never confirmed. The caller must not pass a command whose
 * shell has already exited.
 */
export async function stopCommandTree(
  child: ChildProcess,
  kind: CommandPlace["kind"] = "local",
): Promise<StopOutcome> {
  if (!child.pid) return { confirmed: false, survivors: [] };
  let isClosed = false;
  child.once("close", () => (isClosed = true));
  const stopTree =
    process.platform === "win32" ? stopWindowsTree : stopPosixTree;
  const outcome = await stopTree(child, () => isClosed);
  return kind === "local" ? outcome : { confirmed: false, survivors: [] };
}

/** What the model reads for a command that Stop kept from starting. */
export const NOT_RUN_STOPPED =
  "Not run: the person stopped the turn before this command started. Do not run it unless they ask for it.";

function howToEnd(place: CommandPlace, survivors: number[]): string {
  if (place.kind === "container") {
    const runtime = place.executable;
    return `Its container may still be running. Ask the person to find it with \`${runtime} ps\` on the host and end it with \`${runtime} kill <id>\`.`;
  }
  if (place.kind === "wsl") {
    return "Its processes in WSL may still be running. Find them with `ps -ef` and end them with `kill <pid>`.";
  }
  const [list, end] =
    process.platform === "win32"
      ? ["Get-Process", "Stop-Process -Id <pid>"]
      : ["ps -ef", "kill -9 <pid>"];
  const seen = survivors.length
    ? ` Still seen running: ${survivors.join(", ")}.`
    : "";
  return `Find what is left with \`${list}\` and end it with \`${end}\`.${seen}`;
}

/** What the model reads for a command Stop was asked to end. */
export function stoppedResult(
  outputSoFar: string,
  outcome: StopOutcome,
  place: CommandPlace,
): string {
  const head = outcome.confirmed
    ? "Stopped by the person before the command finished. It did not complete; do not run it again unless they ask for it."
    : `The person asked to stop this command, but it could not be confirmed that it ended: it may still be running and changing files. Do not start it again. Before going on, check: ${howToEnd(place, outcome.survivors)}`;
  const body = outputSoFar.replace(/^\n/, "");
  return body
    ? `${head}\nOutput so far:\n${body}`
    : `${head}\nIt had printed nothing.`;
}
