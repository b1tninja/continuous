import { GIT_TIMEOUT_MS } from "core/util/environmentSnapshot.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ensureSessionEnvironment,
  environmentContextBlock,
  resetEnvironmentContextBlock,
} from "./environmentContext.js";
import { startNewSession } from "./session.js";

// The session's git facts come from the gatherer (core/util/environmentSnapshot.ts),
// which runs git through execFile: no shell, and a time limit on every call
type Callback = (
  error: (Error & { killed?: boolean }) | null,
  stdout: string,
) => void;
const execFile = vi.hoisted(() => vi.fn());
const execSync = vi.hoisted(() => vi.fn());

vi.mock("child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("child_process")>()),
  execFile,
  execSync,
}));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile,
  execSync,
}));

describe("the session environment's git calls", () => {
  beforeEach(() => {
    execFile.mockReset();
    execSync.mockReset();
    resetEnvironmentContextBlock();
    startNewSession();
  });

  it("gives every git call a time limit, so a hung git cannot stall the first request", async () => {
    execFile.mockImplementation(
      (_file: string, args: string[], _options: unknown, cb: Callback) => {
        cb(null, args[0] === "rev-parse" ? "true\n" : " M a.ts\0");
      },
    );

    await ensureSessionEnvironment();

    expect(environmentContextBlock()).toContain(" M a.ts");
    expect(execSync).not.toHaveBeenCalled();
    const gitCalls = execFile.mock.calls.filter(([file]) => file === "git");
    expect(gitCalls.length).toBeGreaterThan(0);
    for (const call of gitCalls) {
      expect(call[2]).toMatchObject({ timeout: GIT_TIMEOUT_MS });
    }
  });

  it("reads a git that timed out as not a repository", async () => {
    execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, cb: Callback) => {
        cb(Object.assign(new Error("timed out"), { killed: true }), "");
      },
    );

    await ensureSessionEnvironment();

    const block = environmentContextBlock();
    expect(block).not.toContain("Git status");
    expect(block).not.toContain("on branch");
  });
});
