import fs from "fs";
import os from "os";
import path from "path";
import { localPathOrUriToPath, localPathToUri } from "../util/pathToUri";

// Want this outside of the git repository so we can change branches in tests.
// One folder per test process: every vitest worker, worktree and agent on a machine used to set
// up, write into and remove one shared "testWorkspaceDir", so two runs at once deleted each
// other's fixtures (ENOENT in files that pass alone). The native realpath gives the spelling the
// product compares against: os.tmpdir() can be an 8.3 short path on Windows.
export function testDirPathFor(processId: string | number): string {
  return path.join(
    fs.realpathSync.native(os.tmpdir()),
    `testWorkspaceDir-${processId}`,
  );
}

export const TEST_DIR_PATH = testDirPathFor(process.pid);
export const TEST_DIR = localPathToUri(TEST_DIR_PATH); // URI

/** A killed worker cannot remove its folder: one that is a day old is not a live run's. */
function removeStaleTestDirs() {
  const tmp = path.dirname(TEST_DIR_PATH);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith("testWorkspaceDir")) continue;
      const dir = path.join(tmp, name);
      if (dir === TEST_DIR_PATH) continue;
      try {
        if (fs.statSync(dir).mtimeMs < cutoff) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        // gone, or in use
      }
    }
  } catch {
    // the temp folder cannot be listed
  }
}

export function setUpTestDir() {
  removeStaleTestDirs();
  if (fs.existsSync(TEST_DIR_PATH)) {
    fs.rmSync(TEST_DIR_PATH, { recursive: true });
  }
  fs.mkdirSync(TEST_DIR_PATH);
}

export function tearDownTestDir() {
  if (fs.existsSync(TEST_DIR_PATH)) {
    fs.rmSync(TEST_DIR_PATH, { recursive: true });
  }
}

/*
  accepts array of items in 3 formats, e.g.
  "index/" creates index directory
  "index/index.ts" creates an empty index/index.ts
  ["index/index.ts", "hello"] creates index/index.ts with contents "hello"
*/
export function addToTestDir(pathsOrUris: (string | [string, string])[]) {
  // Allow tests to use URIs or local paths
  const paths = pathsOrUris.map((val) => {
    if (Array.isArray(val)) {
      return [localPathOrUriToPath(val[0]), val[1]];
    } else {
      return localPathOrUriToPath(val);
    }
  });

  for (const p of paths) {
    const filepath = path.join(TEST_DIR_PATH, Array.isArray(p) ? p[0] : p);
    fs.mkdirSync(path.dirname(filepath), { recursive: true });

    if (Array.isArray(p)) {
      fs.writeFileSync(filepath, p[1]);
    } else if (p.endsWith("/")) {
      fs.mkdirSync(filepath, { recursive: true });
    } else {
      fs.writeFileSync(filepath, "");
    }
  }
}
