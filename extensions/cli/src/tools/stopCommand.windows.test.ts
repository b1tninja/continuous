import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { stopCommandTree, stoppedResult } from "./stopCommand.js";
import { addDescendants } from "./windowsProcessTree.js";

/** Stop on Windows when `taskkill` does not do its part. */

const fake = vi.hoisted(() => ({
  /** Milliseconds after which taskkill fails; undefined runs the real one */
  taskkillFailsAfter: undefined as number | undefined,
  listingFails: false,
}));

vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  const failing = (after: number) =>
    actual.spawn(process.execPath, [
      "-e",
      `setTimeout(() => process.exit(1), ${after})`,
    ]);
  const spawn = ((command: string, args: string[], options: any) => {
    if (command === "taskkill" && fake.taskkillFailsAfter !== undefined) {
      return failing(fake.taskkillFailsAfter);
    }
    if (fake.listingFails && args?.join(" ").includes("Win32_Process")) {
      return failing(0);
    }
    return actual.spawn(command, args, options);
  }) as typeof actual.spawn;
  return { ...actual, spawn, default: { ...actual, spawn } };
});

const pids: number[] = [];
let dir: string | undefined;

afterEach(() => {
  fake.taskkillFailsAfter = undefined;
  fake.listingFails = false;
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone, which is what the test wanted
    }
  }
  if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  dir = undefined;
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const start = (script: string): ChildProcess => {
  const child = spawn(process.execPath, ["-e", script], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.resume();
  child.stderr!.resume();
  pids.push(child.pid!);
  return child;
};

/** A process with a child of its own that holds none of its pipes. */
const startTree = async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cn-winstop-"));
  const file = path.join(dir, "child.pid");
  const child = start(
    `const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore" });
require("fs").writeFileSync(${JSON.stringify(file)}, String(c.pid));
setTimeout(() => {}, 120000);`,
  );
  const since = Date.now();
  while (!fs.existsSync(file) || !fs.readFileSync(file, "utf8")) {
    if (Date.now() - since > 30000) throw new Error("the tree did not start");
    await new Promise((r) => setTimeout(r, 50));
  }
  const grandchild = Number(fs.readFileSync(file, "utf8"));
  pids.push(grandchild);
  return { child, grandchild };
};

describe.skipIf(process.platform !== "win32")("Stop on Windows", () => {
  it("confirms a command that ended by itself while taskkill was failing", async () => {
    fake.taskkillFailsAfter = 1500;
    const child = start("setTimeout(() => {}, 300)");
    const since = Date.now();

    const outcome = await stopCommandTree(child);

    expect(outcome).toEqual({ confirmed: true, survivors: [] });
    expect(Date.now() - since).toBeLessThan(4500);
  }, 60000);

  it("ends what the command started when taskkill fails", async () => {
    const { child, grandchild } = await startTree();
    fake.taskkillFailsAfter = 0;

    const outcome = await stopCommandTree(child);

    expect(alive(grandchild)).toBe(false);
    expect(outcome.confirmed).toBe(true);
  }, 60000);

  it("says where to look when the processes cannot be listed either", async () => {
    const { child } = await startTree();
    fake.taskkillFailsAfter = 0;
    fake.listingFails = true;

    const outcome = await stopCommandTree(child);

    expect(outcome.confirmed).toBe(false);
    expect(
      stoppedResult("", outcome, { kind: "local", executable: "powershell" }),
    ).toContain(`ParentProcessId=${child.pid}`);
  }, 60000);
});

describe("the Windows tree walk", () => {
  it("does not take an older process for a child of a reused id", () => {
    const tracked = new Map([[10, 0]]);
    addDescendants(tracked, [
      { pid: 10, ppid: 1, created: 500 },
      { pid: 11, ppid: 10, created: 400 },
      { pid: 12, ppid: 10, created: 600 },
      { pid: 13, ppid: 12, created: 700 },
    ]);
    expect([...tracked.keys()]).toEqual([10, 12, 13]);
  });
});
