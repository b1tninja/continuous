import fs from "fs";
import os from "os";
import path from "path";

import { scrubProviderCredentialsAndReport } from "./liveProviderGuard";

// Sets up the GLOBAL directory for testing - equivalent to ~/.continuous
// IMPORTANT: the CONTINUE_GLOBAL_DIR environment variable is used in utils/paths for getting all local paths
// One folder per test run, outside the checkout: the fixed core/test/.continue-test was removed
// by every run at its start, so a second run beside the first (another agent, another terminal)
// deleted folders the first still had open (EPERM, or ENOENT in files that pass alone).
export default async function () {
  // Before any worker starts, so child processes inherit the scrubbed environment too.
  scrubProviderCredentialsAndReport();
  const runDir = fs.mkdtempSync(
    path.join(fs.realpathSync.native(os.tmpdir()), "continuous-core-test-"),
  );
  process.env.CONTINUE_GLOBAL_DIR = path.join(runDir, ".continue-test");
  return () => {
    fs.rmSync(runDir, { recursive: true, force: true });
  };
}
