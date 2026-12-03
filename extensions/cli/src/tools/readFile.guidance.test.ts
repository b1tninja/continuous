import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { readFileTool } from "./readFile.js";

vi.mock("./workspaceBoundary.js", () => ({
  secretFilesAllowed: () => true,
}));

/**
 * Points 71 and 72 of plans/research/agent-guidance-review-2026-11-21.md
 * section 3.3: what the model reads when a file cannot be read.
 */
describe("Read tool failure wordings", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("#72 a missing file is named", async () => {
    await expect(
      readFileTool.run({ filepath: "no/such/file.txt" }),
    ).rejects.toThrow("File does not exist: no/such/file.txt");
  });

  it("#71 a file over the limit says its size and to read part of it with head, tail, sed or grep", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guidance-read-"));
    dirs.push(dir);
    const file = path.join(dir, "big.txt");
    fs.writeFileSync(file, "line\n".repeat(20));
    vi.stubEnv("CONTINUE_CLI_READ_FILE_MAX_OUTPUT_LINES", "10");

    const failure = readFileTool.run({ filepath: file });
    await expect(failure).rejects.toThrow(/^File is too large to read: /);
    await expect(failure).rejects.toThrow(
      "Maximum allowed: 100,000 characters or 10 lines.",
    );
    await expect(failure).rejects.toThrow(
      "Consider using terminal commands like 'head', 'tail', 'sed', or 'grep' to read targeted parts of the file.",
    );
  });
});
