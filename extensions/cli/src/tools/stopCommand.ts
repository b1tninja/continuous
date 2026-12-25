import type { ChildProcess, SpawnOptions } from "child_process";

import { killProcessTree } from "core/util/killProcessTree.js";

/*
 * Ending a command the turn started, with everything it started.
 *
 * POSIX: the command is started as the leader of its own process group, and
 * the group is signalled. Windows: taskkill /T /F walks the tree
 * (core/util/killProcessTree.ts).
 */

/** How long a process group gets after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2000;
/** The longest a stop is waited for. */
const STOP_WAIT_MS = 5000;
const POLL_MS = 50;

const isWindows = () => process.platform === "win32";

/** Added to the spawn options of a command that Stop may have to end. */
export function stoppableSpawnOptions(): SpawnOptions {
  return isWindows() ? {} : { detached: true };
}

// A group of its own no longer gets the terminal's signals, so the CLI ends
// the groups of the commands still running when it goes
const groups = new Set<number>();
let exitHooked = false;

function killGroups(): void {
  for (const pid of groups) signalGroup(pid, "SIGKILL");
  groups.clear();
}

function onEndSignal(signal: NodeJS.Signals): void {
  killGroups();
  process.removeListener(signal, onEndSignal);
  // With no other handler the signal did not end the process: send it again
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

/** Remembers a running command's group until its shell has exited. */
export function trackCommand(child: ChildProcess): void {
  const pid = child.pid;
  if (isWindows() || !pid) return;
  if (!exitHooked) {
    exitHooked = true;
    process.on("exit", killGroups);
    process.on("SIGHUP", onEndSignal);
    process.on("SIGTERM", onEndSignal);
  }
  groups.add(pid);
  // A process left behind by a command that finished keeps running
  child.once("exit", () => groups.delete(pid));
}

/** False when the group is gone. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

/** Resolves once the processes are gone, or after a bounded wait. */
export function stopCommandTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  return new Promise((resolve) => {
    if (isWindows() || !pid) {
      const timer = setTimeout(resolve, STOP_WAIT_MS);
      // "close": nothing holds the output pipes any more
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      killProcessTree(child, "SIGTERM");
      return;
    }
    if (!signalGroup(pid, "SIGTERM")) {
      child.kill("SIGTERM");
      resolve();
      return;
    }
    const started = Date.now();
    const poll = setInterval(() => {
      const waited = Date.now() - started;
      if (waited >= KILL_GRACE_MS) signalGroup(pid, "SIGKILL");
      if (!signalGroup(pid, 0) || waited >= STOP_WAIT_MS) {
        clearInterval(poll);
        resolve();
      }
    }, POLL_MS);
  });
}

/** What the model reads for a command that Stop kept from starting. */
export const NOT_RUN_STOPPED =
  "Not run: the person stopped the turn before this command started. Do not run it unless they ask for it.";

/** What the model reads for a command Stop ended. */
export function stoppedResult(outputSoFar: string): string {
  const head =
    "Stopped by the person before the command finished. It did not complete; do not run it again unless they ask for it.";
  const body = outputSoFar.replace(/^\n/, "");
  return body
    ? `${head}\nOutput so far:\n${body}`
    : `${head}\nIt had printed nothing.`;
}
