import { spawn } from "child_process";

/*
 * The second way through a Windows process tree, for when `taskkill /T` fails:
 * the processes are listed and each is ended by its own id.
 */

export interface WindowsRow {
  pid: number;
  ppid: number;
  /** When it started (ticks); 0 when Windows does not say */
  created: number;
}

const LIST_SCRIPT =
  "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $(if ($_.CreationDate) { $_.CreationDate.Ticks } else { 0 }) }";

/** Undefined when the processes cannot be listed. */
export function listWindowsProcesses(
  timeoutMs: number,
): Promise<WindowsRow[] | undefined> {
  return new Promise((resolve) => {
    let out = "";
    const ps = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", LIST_SCRIPT],
      {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        timeout: timeoutMs,
      },
    );
    ps.stdout?.on("data", (data) => (out += data));
    ps.on("error", () => resolve(undefined));
    ps.on("close", (code) => {
      const rows = out
        .split("\n")
        .map((line) => line.trim().split(/\s+/).map(Number))
        .filter((f) => f.length === 3 && f.every(Number.isFinite))
        .map(([pid, ppid, created]) => ({ pid, ppid, created }));
      resolve(code === 0 && rows.length > 0 ? rows : undefined);
    });
  });
}

/**
 * Adds to `tracked` (pid to start time) what those processes started. Windows
 * keeps the parent id of a process whose parent has ended, and hands ids out
 * again, so a "child" older than its parent belongs to an earlier holder.
 */
export function addDescendants(
  tracked: Map<number, number>,
  rows: WindowsRow[],
): void {
  for (const row of rows) {
    if (tracked.get(row.pid) === 0) tracked.set(row.pid, row.created);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      const parentStart = tracked.get(row.ppid);
      if (parentStart === undefined || tracked.has(row.pid)) continue;
      if (row.created < parentStart) continue;
      tracked.set(row.pid, row.created);
      grew = true;
    }
  }
}

const kill = (pid: number) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // gone, or not ours to end: the next listing tells which
  }
};

export interface WalkOutcome {
  /** False when the processes could not be listed: only the shell was ended */
  listed: boolean;
  /** Tracked processes seen running by the last listing */
  survivors: number[];
}

/**
 * Ends the shell and everything found under it, listing again until nothing
 * is left or `deadline` passes. The tree is listed before the shell is ended.
 */
export async function endWindowsTree(
  root: number,
  endShell: () => void,
  deadline: number,
): Promise<WalkOutcome> {
  const tracked = new Map<number, number>([[root, 0]]);
  let survivors: number[] = [];
  for (let first = true; ; first = false) {
    const rows = await listWindowsProcesses(
      Math.max(1000, deadline - Date.now()),
    );
    if (!rows) {
      endShell();
      return { listed: false, survivors };
    }
    addDescendants(tracked, rows);
    // The same id with another start time is another process
    survivors = rows
      .filter((r) => tracked.get(r.pid) === r.created)
      .map((r) => r.pid);
    if (first) endShell();
    else if (survivors.length === 0) return { listed: true, survivors };
    survivors.filter((pid) => pid !== root).forEach(kill);
    if (Date.now() >= deadline) return { listed: true, survivors };
  }
}
