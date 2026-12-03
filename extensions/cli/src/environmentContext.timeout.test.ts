import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  environmentContextBlock,
  resetEnvironmentContextBlock,
} from "./environmentContext.js";
import { GIT_QUERY_TIMEOUT_MS } from "./util/git.js";

const execSync = vi.hoisted(() => vi.fn());

vi.mock("child_process", () => ({ execSync, exec: vi.fn() }));

describe("environmentContextBlock git calls", () => {
  beforeEach(() => {
    execSync.mockReset();
    resetEnvironmentContextBlock();
  });

  it("gives every git call a timeout, so a hung git cannot stall the first request", () => {
    execSync.mockImplementation((cmd: string) =>
      cmd.startsWith("git status") ? " M a.ts\n" : Buffer.from(""),
    );

    const block = environmentContextBlock();

    expect(block).toContain("M a.ts");
    expect(execSync).toHaveBeenCalledTimes(2);
    for (const call of execSync.mock.calls) {
      expect(call[1]).toMatchObject({ timeout: GIT_QUERY_TIMEOUT_MS });
    }
  });

  it("reads a git that timed out as not a repository", () => {
    execSync.mockImplementation(() => {
      throw new Error("spawnSync git ETIMEDOUT");
    });

    expect(environmentContextBlock()).toContain("Not a git repository");
  });
});
