/**
 * A short lock between processes on one machine (two IDE windows, the CLI):
 * a file beside the one being changed, created with `wx` so that only one
 * process can create it. It is held for the few milliseconds a read and a
 * write take, never across a model request.
 *
 * A lock file older than `staleMs` belongs to a process that died or hung
 * while holding it. It is taken over by renaming it to a name of the taker's
 * own: a rename succeeds for one process only, so two waiters cannot both
 * break it, and one of them cannot remove a lock the other just created.
 *
 * Node only.
 */
import fs from "node:fs";
import path from "node:path";

/** A lock older than this was left by a process that died or hung. */
export const STALE_LOCK_MS = 10_000;
/** How long a caller waits for a lock before giving up. */
export const LOCK_WAIT_MS = 5_000;

export interface FileLockOptions {
  /** Give up after this long. Default LOCK_WAIT_MS. */
  waitMs?: number;
  /** Take over a lock older than this. Default STALE_LOCK_MS. */
  staleMs?: number;
  /** What the lock protects, for the error message ("the session list"). */
  what?: string;
}

/** Codes Windows answers while another process creates or removes the file. */
const BUSY = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);

let counter = 0;

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? "";
}

export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * A short wait with jitter, so that waiters do not retry in step. It does
 * not grow: a waiter that backed off far would lose every time to a holder
 * that locks again right after releasing.
 */
function pollMs(): number {
  return 2 + Math.random() * 10;
}

/** Removes the lock if it is still the one `token` created. */
function release(lockPath: string, token: string): void {
  try {
    if (fs.readFileSync(lockPath, "utf8") !== token) return; // taken over
    fs.unlinkSync(lockPath);
  } catch {
    // gone already: taken over as stale, or removed by hand
  }
}

/**
 * Renames a lock older than `staleMs` aside and removes it. When the lock
 * turns out to be fresh after all (its holder released it and another
 * process locked again between the stat and the rename), it is linked back
 * under its name, which fails if a third process has locked meanwhile.
 */
function breakIfStale(lockPath: string, staleMs: number): void {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(lockPath).mtimeMs;
  } catch {
    return; // released meanwhile
  }
  if (Date.now() - mtimeMs <= staleMs) return;
  const aside = `${lockPath}.${process.pid}.${++counter}.stale`;
  try {
    fs.renameSync(lockPath, aside);
  } catch {
    return; // another waiter took it over first, or it was released
  }
  try {
    if (Date.now() - fs.statSync(aside).mtimeMs <= staleMs) {
      try {
        fs.linkSync(aside, lockPath);
      } catch {
        // another process locked meanwhile: the fresh lock stays its own
      }
    }
  } catch {
    // nothing to restore
  }
  try {
    fs.unlinkSync(aside);
  } catch {
    // removed already
  }
}

/**
 * Takes the lock when it is free (or stale). Answers the function that
 * releases it, or undefined when another process holds it now.
 */
export function tryLockSync(
  lockPath: string,
  staleMs: number = STALE_LOCK_MS,
): (() => void) | undefined {
  const token = `${process.pid} ${Date.now()} ${Math.random()}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeSync(fd, token);
      } finally {
        fs.closeSync(fd);
      }
      return () => release(lockPath, token);
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT" && attempt === 0) {
        fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
        continue;
      }
      if (!BUSY.has(code)) throw error;
      breakIfStale(lockPath, staleMs);
      return undefined;
    }
  }
  return undefined;
}

function lockError(lockPath: string, options: FileLockOptions): Error {
  const what = options.what ?? path.basename(lockPath, ".lock");
  return new Error(
    `Another process kept ${what} locked for more than ${Math.round((options.waitMs ?? LOCK_WAIT_MS) / 1000)} s (${lockPath}); nothing was changed.`,
  );
}

/**
 * Fairness between processes: a process that has waited for a while writes
 * its pid to `<lock>.wait`, and a process that is not waiting yields to it
 * (it waits a few polls before trying), so a process that changes the file in a
 * loop cannot keep another out for good.
 */
const WAIT_MARK_AFTER_MS = 100;
/** A wait mark older than this belongs to a waiter that gave up or died. */
const WAIT_MARK_FRESH_MS = 1_000;
/** At most this many polls are yielded to a waiter. */
const YIELD_POLLS = 5;

function waitMarkPath(lockPath: string): string {
  return `${lockPath}.wait`;
}

/** True when another process marked that it has been waiting. */
function anotherIsWaiting(lockPath: string): boolean {
  try {
    const mark = waitMarkPath(lockPath);
    if (Date.now() - fs.statSync(mark).mtimeMs > WAIT_MARK_FRESH_MS) {
      return false;
    }
    return fs.readFileSync(mark, "utf8") !== String(process.pid);
  } catch {
    return false;
  }
}

function markWaiting(lockPath: string): void {
  try {
    fs.writeFileSync(waitMarkPath(lockPath), String(process.pid));
  } catch {
    // fairness is best effort
  }
}

function clearOwnWaitMark(lockPath: string): void {
  try {
    const mark = waitMarkPath(lockPath);
    if (fs.readFileSync(mark, "utf8") === String(process.pid)) {
      fs.unlinkSync(mark);
    }
  } catch {
    // none, or another waiter's
  }
}

/** Runs `fn` holding the lock, waiting for it synchronously. */
export function withFileLockSync<T>(
  lockPath: string,
  fn: () => T,
  options: FileLockOptions = {},
): T {
  const started = Date.now();
  const deadline = started + (options.waitMs ?? LOCK_WAIT_MS);
  for (let i = 0; i < YIELD_POLLS && anotherIsWaiting(lockPath); i++) {
    sleepSync(pollMs());
  }
  for (;;) {
    const unlock = tryLockSync(lockPath, options.staleMs);
    if (unlock) {
      clearOwnWaitMark(lockPath);
      try {
        return fn();
      } finally {
        unlock();
      }
    }
    if (Date.now() > deadline) {
      clearOwnWaitMark(lockPath);
      throw lockError(lockPath, options);
    }
    if (Date.now() - started > WAIT_MARK_AFTER_MS) markWaiting(lockPath);
    sleepSync(pollMs());
  }
}

/**
 * Waits for the lock without blocking the event loop, then runs `fn`
 * holding it. `fn` should be short: other processes wait for it.
 */
export async function withFileLock<T>(
  lockPath: string,
  fn: () => T | Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const started = Date.now();
  const deadline = started + (options.waitMs ?? LOCK_WAIT_MS);
  const pause = () => new Promise((resolve) => setTimeout(resolve, pollMs()));
  for (let i = 0; i < YIELD_POLLS && anotherIsWaiting(lockPath); i++) {
    await pause();
  }
  for (;;) {
    const unlock = tryLockSync(lockPath, options.staleMs);
    if (unlock) {
      clearOwnWaitMark(lockPath);
      try {
        return await fn();
      } finally {
        unlock();
      }
    }
    if (Date.now() > deadline) {
      clearOwnWaitMark(lockPath);
      throw lockError(lockPath, options);
    }
    if (Date.now() - started > WAIT_MARK_AFTER_MS) markWaiting(lockPath);
    await pause();
  }
}
