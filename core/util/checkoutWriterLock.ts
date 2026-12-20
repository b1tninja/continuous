/**
 * One writing session per checkout (plans/multi-session.md, Design §4): a
 * record in the global folder, keyed by the checkout's real path, naming the
 * session that writes there and its process. It is held for as long as the
 * session writes, across model requests, so unlike a short file lock it is
 * never broken by age: it is taken over only when the process that holds it
 * is gone.
 *
 * Self-contained on purpose. `core/util/fileLock.ts` (open PR #1330) is the
 * short lock for read-modify-write of shared files; once it is on main, the
 * create and take-over below should move onto it.
 *
 * Node only.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { getContinueGlobalPath } from "./paths.js";

export interface CheckoutWriter {
  /** The checkout as given when the lock was taken. */
  checkout: string;
  sessionId: string;
  pid: number;
  hostname: string;
  /** Milliseconds since the epoch. */
  acquiredAt: number;
}

export interface WriterLockOptions {
  /** The global folder; `~/.continuous` (or `CONTINUOUS_GLOBAL_DIR`) by default. */
  globalDir?: string;
  /** Overridable for tests: whether a process on this machine is running. */
  isProcessAlive?: (pid: number) => boolean;
  /** Overridable for tests: this process's id. */
  pid?: number;
}

export type AcquireWriterResult =
  | { acquired: true; writer: CheckoutWriter; tookOverFrom?: CheckoutWriter }
  | { acquired: false; owner: CheckoutWriter; message: string };

/** `process.kill(pid, 0)`: ESRCH means gone; EPERM means running as someone else. */
export function processIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The key a checkout is locked under: its real path, case folded where the
 * file system usually ignores case, so `C:\Repo` and `c:\repo\` are one.
 */
export function checkoutKey(
  checkout: string,
  platform: NodeJS.Platform = process.platform,
): string {
  let resolved = path.resolve(checkout);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // not there (yet): the resolved path is the key
  }
  resolved = resolved.replace(/[\\/]+$/, "") || resolved;
  return platform === "win32" || platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

export function writerLockPath(checkout: string, globalDir?: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(checkoutKey(checkout))
    .digest("hex")
    .slice(0, 32);
  return path.join(
    globalDir ?? getContinueGlobalPath(),
    "locks",
    "writers",
    `${hash}.json`,
  );
}

function readOwner(file: string): CheckoutWriter | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as CheckoutWriter;
    return typeof parsed.sessionId === "string" &&
      typeof parsed.pid === "number"
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

function ownerIsAlive(
  owner: CheckoutWriter,
  options: WriterLockOptions,
): boolean {
  // A process on another machine (a global folder on a shared drive) cannot
  // be checked from here, so it counts as running.
  if (owner.hostname !== os.hostname()) {
    return true;
  }
  return (options.isProcessAlive ?? processIsAlive)(owner.pid);
}

let counter = 0;

/**
 * Creates `file` with `content` only if it does not exist, never leaving a
 * half-written record: the content goes to a file of our own first, which is
 * then hard-linked under the name (a link fails when the name is taken).
 * Where hard links are not supported, an exclusive create is used instead.
 */
function createExclusive(file: string, content: string): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++counter}.tmp`;
  fs.writeFileSync(tmp, content);
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      return false;
    }
    try {
      fs.writeFileSync(file, content, { flag: "wx" });
      return true;
    } catch (e2) {
      if ((e2 as NodeJS.ErrnoException).code === "EEXIST") {
        return false;
      }
      throw e2;
    }
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // gone already
    }
  }
}

/**
 * Moves a dead owner's record aside so the name is free. A rename succeeds
 * for one process only; if the record moved aside turns out not to be the
 * dead owner's (it was released and taken meanwhile), it is linked back.
 */
function takeOver(file: string, dead: CheckoutWriter): boolean {
  const aside = `${file}.${process.pid}.${++counter}.stale`;
  try {
    fs.renameSync(file, aside);
  } catch {
    return false;
  }
  const moved = readOwner(aside);
  const same =
    moved !== undefined &&
    moved.pid === dead.pid &&
    moved.sessionId === dead.sessionId &&
    moved.acquiredAt === dead.acquiredAt;
  if (!same) {
    try {
      fs.linkSync(aside, file);
    } catch {
      // someone locked meanwhile: theirs stays
    }
  }
  try {
    fs.unlinkSync(aside);
  } catch {
    // removed already
  }
  return same;
}

function busyMessage(owner: CheckoutWriter, checkout: string): string {
  return `Session ${owner.sessionId} (process ${owner.pid}) is already writing in ${checkout}. Wait for it to finish or stop it, or give this session a worktree of its own.`;
}

/**
 * Takes the checkout for `sessionId`. The same session in the same process
 * gets it again; a live other owner keeps it and the answer names it; an
 * owner whose process is gone is taken over and reported.
 */
export function acquireWriter(
  args: { checkout: string; sessionId: string },
  options: WriterLockOptions = {},
): AcquireWriterResult {
  const file = writerLockPath(args.checkout, options.globalDir);
  const pid = options.pid ?? process.pid;
  let tookOverFrom: CheckoutWriter | undefined;
  for (let attempt = 0; attempt < 5; attempt++) {
    const writer: CheckoutWriter = {
      checkout: path.resolve(args.checkout),
      sessionId: args.sessionId,
      pid,
      hostname: os.hostname(),
      acquiredAt: Date.now(),
    };
    if (createExclusive(file, JSON.stringify(writer))) {
      return tookOverFrom
        ? { acquired: true, writer, tookOverFrom }
        : { acquired: true, writer };
    }
    const owner = readOwner(file);
    if (owner === undefined) {
      // Unreadable: a record from an older build, or a damaged file. It names
      // no process, so nobody can be shown to hold it; it is replaced.
      try {
        fs.unlinkSync(file);
      } catch {
        // removed meanwhile
      }
      continue;
    }
    if (
      owner.sessionId === args.sessionId &&
      owner.pid === pid &&
      owner.hostname === os.hostname()
    ) {
      return { acquired: true, writer: owner };
    }
    if (ownerIsAlive(owner, options)) {
      return {
        acquired: false,
        owner,
        message: busyMessage(owner, args.checkout),
      };
    }
    if (takeOver(file, owner)) {
      tookOverFrom = owner;
    }
  }
  const owner = readOwner(file);
  if (owner) {
    return {
      acquired: false,
      owner,
      message: busyMessage(owner, args.checkout),
    };
  }
  throw new Error(
    `The writer record for ${args.checkout} (${file}) kept changing while this session tried to take it; another process is taking and releasing it in a loop. Find that process (the record names it while held) and stop it.`,
  );
}

/**
 * Gives the checkout up. Only the record of this session is removed; true
 * when it was there.
 */
export function releaseWriter(
  args: { checkout: string; sessionId: string },
  options: WriterLockOptions = {},
): boolean {
  const file = writerLockPath(args.checkout, options.globalDir);
  const owner = readOwner(file);
  if (!owner || owner.sessionId !== args.sessionId) {
    return false;
  }
  // Moved aside first, so a record another session wrote meanwhile is not
  // the one removed.
  const aside = `${file}.${process.pid}.${++counter}.release`;
  try {
    fs.renameSync(file, aside);
  } catch {
    return false;
  }
  const moved = readOwner(aside);
  if (!moved || moved.sessionId !== args.sessionId) {
    try {
      fs.linkSync(aside, file);
    } catch {
      // taken meanwhile
    }
    fs.rmSync(aside, { force: true });
    return false;
  }
  fs.rmSync(aside, { force: true });
  return true;
}

/**
 * The session writing in the checkout now, or undefined when none is. A
 * record whose process is gone is reported with `stale: true`; it is not
 * removed here (the next `acquireWriter` takes it over).
 */
export function currentWriter(
  args: { checkout: string },
  options: WriterLockOptions = {},
): (CheckoutWriter & { stale: boolean }) | undefined {
  const owner = readOwner(writerLockPath(args.checkout, options.globalDir));
  if (!owner) {
    return undefined;
  }
  return { ...owner, stale: !ownerIsAlive(owner, options) };
}
