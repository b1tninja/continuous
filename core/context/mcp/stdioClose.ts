import type { ChildProcess } from "node:child_process";

import { killProcessTree } from "../../util/killProcessTree";

/**
 * How long a close waits for the server's process to be gone after the SDK
 * gave up on it. The SDK itself waits up to four seconds, and shutdown allows
 * five (MCP_SHUTDOWN_CLOSE_MS).
 */
export const STDIO_CLOSE_SETTLE_MS = 750;

/** What of the SDK's `StdioClientTransport` is used here. */
interface StdioTransport {
  start?(): Promise<void>;
  close(): Promise<void>;
  readonly stderr?: unknown;
  onclose?: () => void;
  onmessage?: (...args: any[]) => void;
}

export interface StdioCloseOptions {
  platform?: NodeJS.Platform;
  killTree?: (child: ChildProcess, signal: NodeJS.Signals) => void;
  settleMs?: number;
  /** Keep it for `closeShimServers`, for a host that exits without closing. */
  trackForExit?: boolean;
}

/** Transports whose server runs behind cmd.exe, or is being closed. */
const shimServers = new Set<StdioTransport>();

/**
 * Before the host exits on Windows: closes the servers started through a
 * `.cmd` shim such as npx. When the host is gone only cmd.exe goes with it,
 * and the tree behind it can no longer be found. `closeAll` is the host's own
 * way to close its servers; it runs only when such a server is open.
 */
export async function closeShimServers(
  closeAll: () => Promise<unknown> = async () => {},
  ms = 5_000,
): Promise<void> {
  if (!shimServers.size) return;
  const all = Promise.resolve()
    .then(closeAll)
    .catch(() => {})
    // What the host no longer holds, such as a close already under way
    .then(() => Promise.allSettled([...shimServers].map((t) => t.close())))
    .then(() => {});
  await within(all, ms);
}

/** `name` of `transport`, looked up at each call so a later spy on the class sees it. */
function methodOf<K extends "start" | "close">(
  transport: StdioTransport,
  name: K,
): () => Promise<void> {
  const own = Object.prototype.hasOwnProperty.call(transport, name)
    ? transport[name]
    : undefined;
  return () => (own ?? Object.getPrototypeOf(transport)[name]).call(transport);
}

function track(transport: StdioTransport): void {
  if (typeof transport.start !== "function") return;
  const sdkStart = methodOf(transport, "start");
  transport.start = () => {
    const started = sdkStart();
    const child = childOf(transport);
    if (child && /(^|[\\/])cmd(\.exe)?$/i.test(child.spawnfile ?? "")) {
      shimServers.add(transport);
      child.once("close", () => shimServers.delete(transport));
    }
    return started;
  };
}

/** The process the SDK's transport started; it has no public way to it. */
function childOf(transport: StdioTransport): ChildProcess | undefined {
  const child = (transport as { _process?: ChildProcess })._process;
  return typeof child?.once === "function" ? child : undefined;
}

const hasExited = (child: ChildProcess) =>
  (child.exitCode ?? null) !== null || (child.signalCode ?? null) !== null;

/**
 * On Windows `kill` ends the one process. Behind `npx.cmd` and other shims
 * that is cmd.exe, and the server it started goes on running. The SDK's own
 * kill is turned into one of the whole tree, so the server still gets the
 * SDK's two seconds to exit by itself. When the tree cannot be killed,
 * `killTree` ends the one process.
 */
function killTreeInstead(
  child: ChildProcess,
  killTree: (child: ChildProcess, signal: NodeJS.Signals) => void,
): void {
  const target = {
    pid: child.pid,
    kill: child.kill.bind(child),
  } as ChildProcess;
  let asked = false;
  child.kill = () => {
    if (hasExited(child)) return false;
    // Once: ending cmd.exe while taskkill still looks for its tree loses it
    if (!asked) {
      asked = true;
      killTree(target, "SIGKILL");
    }
    return true;
  };
}

function within(done: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    done,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Ends the transport for its client although the process has not closed. */
function letGo(transport: StdioTransport, child: ChildProcess): void {
  const onclose = transport.onclose;
  // Whatever comes later from this process is not the client's any more
  transport.onclose = undefined;
  transport.onmessage = undefined;
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    stream?.destroy();
  }
  // The SDK's own stderr stream does not end when its source is destroyed
  const stderr = transport.stderr as { end?: () => void } | null | undefined;
  stderr?.end?.();
  child.unref?.();
  onclose?.();
}

/**
 * Makes the close of an SDK stdio transport one that a reconnect can rely on.
 *
 * The SDK's client lets go of a transport only when the process emits
 * "close". The transport's `close()` can return before that: after SIGKILL,
 * when something the server started holds its output open, and at once when
 * another `close()` is already running. The next connect then fails with
 * "Already connected to a transport". Here every caller waits for the one
 * close, and when it returns the client has let go.
 *
 * On Windows a server that has to be killed is killed with what it started.
 */
export function settleStdioClose<T extends StdioTransport>(
  transport: T,
  options: StdioCloseOptions = {},
): T {
  // Tests of the terminal agent stand in objects without a close
  if (typeof transport?.close !== "function") return transport;
  const {
    platform = process.platform,
    killTree = killProcessTree,
    settleMs = STDIO_CLOSE_SETTLE_MS,
  } = options;
  const sdkClose = methodOf(transport, "close");
  if (options.trackForExit && platform === "win32") track(transport);

  const closeChild = async (child: ChildProcess): Promise<void> => {
    let closed = false;
    const gone = new Promise<void>((resolve) => {
      child.once("close", () => {
        closed = true;
        resolve();
      });
    });
    if (platform === "win32" && child.pid) killTreeInstead(child, killTree);
    await sdkClose();
    if (!closed) await within(gone, settleMs);
    if (!closed) letGo(transport, child);
  };

  let closing: Promise<void> | undefined;
  transport.close = () => {
    if (closing) return closing;
    const child = childOf(transport);
    if (!child) return sdkClose();
    closing = closeChild(child).finally(() => shimServers.delete(transport));
    return closing;
  };
  return transport;
}
