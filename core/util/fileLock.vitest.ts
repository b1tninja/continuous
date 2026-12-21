import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  STALE_LOCK_MS,
  tryLockSync,
  withFileLock,
  withFileLockSync,
} from "./fileLock";

let dir: string;
let lock: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "file-lock-"));
  lock = path.join(dir, "thing.json.lock");
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function age(file: string, ms: number): void {
  const t = new Date(Date.now() - ms);
  fs.utimesSync(file, t, t);
}

describe("file lock", () => {
  it("one holder at a time; released on return and on throw", () => {
    const release = tryLockSync(lock)!;
    expect(release).toBeDefined();
    expect(tryLockSync(lock)).toBeUndefined();
    release();
    expect(fs.existsSync(lock)).toBe(false);
    expect(withFileLockSync(lock, () => 42)).toBe(42);
    expect(() =>
      withFileLockSync(lock, () => {
        throw new Error("inside");
      }),
    ).toThrow("inside");
    expect(fs.existsSync(lock)).toBe(false);
  });

  it("takes over a lock left by a process that died", () => {
    fs.writeFileSync(lock, "dead holder");
    age(lock, STALE_LOCK_MS + 1000);
    // The first attempt moves the stale lock aside, the next one takes it
    expect(tryLockSync(lock)).toBeUndefined();
    const release = tryLockSync(lock);
    expect(release).toBeDefined();
    expect(fs.readFileSync(lock, "utf8")).not.toBe("dead holder");
    release!();
    // Nothing left beside it
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("leaves a fresh lock alone and gives up after the wait", () => {
    fs.writeFileSync(lock, "live holder");
    expect(() => withFileLockSync(lock, () => 1, { waitMs: 50 })).toThrow(
      /locked for more than/,
    );
    expect(fs.readFileSync(lock, "utf8")).toBe("live holder");
  });

  it("a holder whose lock was taken over does not remove the new one", () => {
    const release = tryLockSync(lock)!;
    // Taken over as stale while this holder hung
    fs.rmSync(lock);
    fs.writeFileSync(lock, "the new holder");
    release();
    expect(fs.readFileSync(lock, "utf8")).toBe("the new holder");
  });

  it("waits without blocking the event loop", async () => {
    const release = tryLockSync(lock)!;
    let ticked = false;
    setTimeout(() => {
      ticked = true;
      release();
    }, 30);
    await expect(withFileLock(lock, async () => ticked)).resolves.toBe(true);
  });

  it("creates the folder the lock goes in", () => {
    const nested = path.join(dir, "a", "b", "x.lock");
    expect(withFileLockSync(nested, () => fs.existsSync(nested))).toBe(true);
  });
});
