import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  acquireWriter,
  checkoutKey,
  currentWriter,
  releaseWriter,
  writerLockPath,
} from "./checkoutWriterLock.js";

describe("one writer per checkout", () => {
  let base: string;
  let globalDir: string;
  let checkout: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "continued writer lock-"));
    globalDir = path.join(base, "global dir");
    checkout = path.join(base, "my project");
    fs.mkdirSync(checkout, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  test("a second session is kept out and told who writes; the first gets it again", () => {
    const first = acquireWriter({ checkout, sessionId: "s1" }, { globalDir });
    expect(first).toMatchObject({
      acquired: true,
      writer: { sessionId: "s1", pid: process.pid },
    });

    // Another live process (this one, under another id) holds it for s1.
    const second = acquireWriter(
      { checkout, sessionId: "s2" },
      { globalDir, pid: process.pid + 1 },
    );
    expect(second).toMatchObject({
      acquired: false,
      owner: { sessionId: "s1" },
    });
    expect(second.acquired === false && second.message).toContain("s1");
    expect(second.acquired === false && second.message).toContain("worktree");

    expect(
      acquireWriter({ checkout, sessionId: "s1" }, { globalDir }),
    ).toMatchObject({ acquired: true });
    expect(currentWriter({ checkout }, { globalDir })).toMatchObject({
      sessionId: "s1",
      stale: false,
    });
  });

  test("the same checkout under another spelling is the same lock", () => {
    acquireWriter({ checkout, sessionId: "s1" }, { globalDir });
    const other =
      process.platform === "win32"
        ? `${checkout.toUpperCase()}\\`
        : `${checkout}/`;
    expect(
      acquireWriter(
        { checkout: other, sessionId: "s2" },
        { globalDir, pid: process.pid + 1 },
      ),
    ).toMatchObject({
      acquired: false,
    });
    expect(checkoutKey(other)).toBe(checkoutKey(checkout));
  });

  test("an owner whose process is gone is taken over and reported", () => {
    const deadPid = 999_999;
    expect(
      acquireWriter({ checkout, sessionId: "old" }, { globalDir, pid: deadPid })
        .acquired,
    ).toBe(true);
    const isProcessAlive = (pid: number) => pid !== deadPid;
    expect(
      currentWriter({ checkout }, { globalDir, isProcessAlive }),
    ).toMatchObject({ sessionId: "old", stale: true });

    const taken = acquireWriter(
      { checkout, sessionId: "new" },
      { globalDir, isProcessAlive },
    );
    expect(taken).toMatchObject({
      acquired: true,
      writer: { sessionId: "new" },
      tookOverFrom: { sessionId: "old" },
    });
    expect(
      currentWriter({ checkout }, { globalDir, isProcessAlive }),
    ).toMatchObject({ sessionId: "new", stale: false });
  });

  test("the real liveness probe sees a dead process as gone", async () => {
    const { spawn } = await import("child_process");
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    const pid = child.pid!;
    await new Promise((r) => child.once("exit", r));
    acquireWriter({ checkout, sessionId: "old" }, { globalDir, pid });
    expect(
      acquireWriter({ checkout, sessionId: "new" }, { globalDir }),
    ).toMatchObject({
      acquired: true,
      tookOverFrom: { pid },
    });
  });

  test("release frees it only for the session that holds it", () => {
    acquireWriter({ checkout, sessionId: "s1" }, { globalDir });
    expect(releaseWriter({ checkout, sessionId: "s2" }, { globalDir })).toBe(
      false,
    );
    expect(currentWriter({ checkout }, { globalDir })).toMatchObject({
      sessionId: "s1",
    });
    expect(releaseWriter({ checkout, sessionId: "s1" }, { globalDir })).toBe(
      true,
    );
    expect(currentWriter({ checkout }, { globalDir })).toBeUndefined();
    expect(
      acquireWriter(
        { checkout, sessionId: "s2" },
        { globalDir, pid: process.pid + 1 },
      ).acquired,
    ).toBe(true);
  });

  test("a damaged record names no process and is replaced", () => {
    const file = writerLockPath(checkout, globalDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");
    expect(
      acquireWriter({ checkout, sessionId: "s1" }, { globalDir }).acquired,
    ).toBe(true);
    // No temp or aside files are left beside it.
    expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)]);
  });
});
