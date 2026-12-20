import fs from "fs";
import os from "os";
import path from "path";

import { scrubProviderCredentialsAndReport } from "./liveProviderGuard";

function removeStaleRunDirs() {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith("continuous-core-test-")) continue;
      const dir = path.join(tmp, name);
      try {
        if (fs.statSync(dir).mtimeMs < cutoff) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        // in use, or gone
      }
    }
  } catch {
    // the temp folder cannot be listed
  }
}

// Sets up the GLOBAL directory for testing - equivalent to ~/.continuous
// IMPORTANT: the CONTINUE_GLOBAL_DIR environment variable is used in utils/paths for getting all local paths
// One folder per test run, outside the checkout: the fixed core/test/.continue-test was removed
// by every run at its start, so a second run beside the first (another agent, another terminal)
// deleted folders the first still had open (EPERM, or ENOENT in files that pass alone).
export default async function () {
  // Before any worker starts, so child processes inherit the scrubbed environment too.
  scrubProviderCredentialsAndReport();
  removeStaleRunDirs();
  const runDir = fs.mkdtempSync(
    path.join(fs.realpathSync.native(os.tmpdir()), "continuous-core-test-"),
  );
  process.env.CONTINUE_GLOBAL_DIR = path.join(runDir, ".continue-test");
  return () => {
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {
      // A worker still holds a file open (Windows): the folder stays, and a failed
      // clean-up must not fail a run whose tests passed. A later run removes it.
    }
  };
}
