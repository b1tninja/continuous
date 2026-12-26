import { spawn } from "child_process";

/*
 * The second way through a Windows process tree, for when `taskkill /T` fails:
 * the processes are listed and each is ended by its own id.
 */

export interface WindowsRow {
  pid: number;
  ppid: number;
  /** When it started (ms since 1970); 0 when Windows will not say */
  created: number;
}

/*
 * taskkill and Get-CimInstance both ask WMI, which answers "Call cancelled"
 * on a busy machine, so a second attempt through WMI fails with the first.
 * This reads the kernel's own snapshot instead. It prints one process a line:
 * pid, parent pid, start time.
 */
const LIST_SOURCE = `
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class CnProcessList {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint size, usage, pid; public IntPtr heap; public uint module, threads, ppid;
    public int priority; public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
  }
  [DllImport("kernel32")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref Entry e);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref Entry e);
  [DllImport("kernel32")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32")] static extern bool GetProcessTimes(IntPtr p, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  public static string List() {
    var sb = new StringBuilder();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    if (snap == new IntPtr(-1)) return "";
    var e = new Entry(); e.size = (uint)Marshal.SizeOf(typeof(Entry));
    for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e)) {
      long ms = 0, c, x, k, u;
      IntPtr p = OpenProcess(0x1000, false, e.pid);
      if (p != IntPtr.Zero) {
        if (GetProcessTimes(p, out c, out x, out k, out u)) ms = (c - 116444736000000000L) / 10000;
        CloseHandle(p);
      }
      sb.Append(e.pid).Append(' ').Append(e.ppid).Append(' ').Append(ms).Append('\\n');
    }
    CloseHandle(snap);
    return sb.ToString();
  }
}`;
// Lists once at once, and again for each line it is sent: compiling the type
// is most of a listing's cost, so one process serves every pass
const LIST_SCRIPT = `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition @'\n${LIST_SOURCE}\n'@; do { [Console]::Out.Write([CnProcessList]::List() + 'end' + [char]10) } while ($null -ne [Console]::In.ReadLine())`;
/** Marks the listing among spawned commands (tests look for it). */
export const LIST_COMMAND = Buffer.from(LIST_SCRIPT, "utf16le").toString(
  "base64",
);

export interface ProcessLister {
  /** Undefined when the processes cannot be listed, or not in that time. */
  list(timeoutMs: number): Promise<WindowsRow[] | undefined>;
  close(): void;
}

export function openProcessLister(): ProcessLister {
  let out = "";
  let asked = false;
  let failed = false;
  let waiting: ((rows: WindowsRow[] | undefined) => void) | undefined;
  const settle = (rows: WindowsRow[] | undefined) => {
    const resolve = waiting;
    waiting = undefined;
    resolve?.(rows);
  };
  const ps = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", LIST_COMMAND],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  const fail = () => {
    failed = true;
    settle(undefined);
  };
  ps.on("error", fail);
  ps.on("close", fail);
  ps.stdin?.on("error", fail);
  ps.stdout?.on("data", (data) => {
    out += data;
    const end = /(^|\n)end\r?\n/.exec(out);
    if (!end) return;
    const rows = out
      .slice(0, end.index)
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .filter((f) => f.length === 3 && f.every(Number.isFinite))
      .map(([pid, ppid, created]) => ({ pid, ppid, created }));
    out = out.slice(end.index + end[0].length);
    settle(rows.length > 0 ? rows : undefined);
  });
  return {
    list(timeoutMs) {
      if (failed) return Promise.resolve(undefined);
      // An answer that came too late belongs to no question
      out = "";
      if (asked) ps.stdin?.write("\n");
      asked = true;
      return new Promise((resolve) => {
        const timer = setTimeout(fail, timeoutMs);
        waiting = (rows) => {
          clearTimeout(timer);
          resolve(rows);
        };
      });
    },
    close() {
      failed = true;
      ps.stdin?.end();
      ps.kill();
    },
  };
}

/** The command's shell, as the CLI knows it without asking Windows. */
export interface TreeRoot {
  pid: number;
  /** The shell was started no earlier than this (ms since 1970) */
  startedAfter: number;
  /** When Stop was asked: the shell was running then, so it is older */
  stopAt: number;
}

/** Windows' clock for a process start is coarser than Date.now(). */
const CLOCK_SLACK_MS = 1000;

/**
 * Adds to `tracked` (pid to start time) the shell and what it started.
 * Windows keeps the parent id of a process whose parent has ended, and hands
 * ids out again. So a process counts as a child only if it started while the
 * tracked holder of its parent id was the holder: not before that one started,
 * and before any later process took the id.
 */
export function addDescendants(
  tracked: Map<number, number>,
  rows: WindowsRow[],
  root: TreeRoot,
): void {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const floor = root.startedAfter - CLOCK_SLACK_MS;
  const holder = byPid.get(root.pid);
  // A holder of the shell's id that started after Stop is another process
  if (holder && holder.created >= floor && holder.created <= root.stopAt) {
    tracked.set(root.pid, holder.created);
  }
  const window = (pid: number): [number, number] | undefined => {
    const start = pid === root.pid ? floor : tracked.get(pid);
    if (start === undefined) return undefined;
    const now = byPid.get(pid);
    const ours = now !== undefined && now.created === tracked.get(pid);
    return [start, now && !ours ? now.created : Infinity];
  };
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (row.pid === root.pid || tracked.has(row.pid)) continue;
      const span = window(row.ppid);
      if (!span || row.created < span[0] || row.created >= span[1]) continue;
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
 * is left or `deadline` passes. The shell is ended first: what it started
 * still names it as parent afterwards, and listing takes about a second.
 */
export async function endWindowsTree(
  root: TreeRoot,
  endShell: () => void,
  deadline: number,
): Promise<WalkOutcome> {
  const tracked = new Map<number, number>();
  let survivors: number[] = [];
  endShell();
  const lister = openProcessLister();
  try {
    for (;;) {
      const rows = await lister.list(Math.max(1000, deadline - Date.now()));
      if (!rows) return { listed: false, survivors };
      addDescendants(tracked, rows, root);
      // The same id with another start time is another process
      survivors = rows
        .filter((r) => tracked.get(r.pid) === r.created)
        .map((r) => r.pid);
      if (survivors.length === 0) return { listed: true, survivors };
      // The shell is ended through its handle, never by its id
      survivors.filter((pid) => pid !== root.pid).forEach(kill);
      if (Date.now() >= deadline) return { listed: true, survivors };
      // Ending a process takes a moment to show
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally {
    lister.close();
  }
}
