import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { packageDirs, run } from "./check-lockfile-sync.mjs";

function write(root, file, data) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

/** A tree with core and gui; overrides adjust gui's lockfile and core's dependencies. */
function fixture({ guiLockVersion = "1.0.0", embedded, coreDeps } = {}) {
  const root = mkdtempSync(join(tmpdir(), "lockfile-sync-"));
  const deps = { a: "^1.0.0", b: "^2.0.0" };
  write(root, "core/package.json", {
    name: "@continuedev/core",
    version: "1.1.0",
    dependencies: coreDeps ?? deps,
  });
  write(root, "core/package-lock.json", {
    name: "@continuedev/core",
    version: "1.1.0",
    packages: { "": { name: "@continuedev/core", version: "1.1.0" } },
  });
  write(root, "gui/package.json", { name: "gui", version: "1.0.0" });
  write(root, "gui/package-lock.json", {
    name: "gui",
    version: guiLockVersion,
    packages: {
      "": { name: "gui", version: guiLockVersion },
      "../core": {
        name: "@continuedev/core",
        version: "1.1.0",
        dependencies: embedded ?? deps,
      },
      "node_modules/core": { resolved: "../core", link: true },
    },
  });
  return root;
}

function withFixture(opts, fn) {
  const root = fixture(opts);
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a tree in sync has no findings", () => {
  withFixture({}, (root) => {
    assert.deepEqual(packageDirs(root), ["core", "gui"]);
    assert.deepEqual(run(root).findings, []);
  });
});

test("a lockfile version behind package.json is reported with both values", () => {
  withFixture({ guiLockVersion: "0.9.0" }, (root) => {
    const { findings } = run(root);
    assert.equal(findings.length, 2); // top-level and packages[""]
    for (const f of findings) {
      assert.match(f, /gui\/package-lock\.json/);
      assert.match(f, /"0\.9\.0"/);
      assert.match(f, /"1\.0\.0"/);
    }
  });
});

test("a lockfile without a version field is reported", () => {
  withFixture({}, (root) => {
    write(root, "gui/package-lock.json", {
      name: "gui",
      packages: { "": { name: "gui" } },
    });
    const { findings } = run(root);
    assert.equal(findings.length, 2); // top-level and packages[""]
    for (const f of findings) {
      assert.match(f, /gui\/package-lock\.json.*version: lockfile has null/);
    }
  });
});

test("a package directory with no lockfile is reported", () => {
  withFixture({}, (root) => {
    rmSync(join(root, "gui/package-lock.json"));
    assert.deepEqual(packageDirs(root), ["core", "gui"]);
    assert.deepEqual(run(root).findings, ["gui/package-lock.json: missing"]);
  });
});

test("a changed range in the embedded core entry is reported", () => {
  withFixture({ embedded: { a: "^1.0.0", b: "^1.0.0" } }, (root) => {
    const { findings } = run(root);
    assert.equal(findings.length, 1);
    assert.match(findings[0], /dependencies\.b/);
    assert.match(findings[0], /"\^1\.0\.0"/);
    assert.match(findings[0], /"\^2\.0\.0"/);
  });
});

test("a dependency present on one side only is reported as null on the other", () => {
  withFixture({ embedded: { a: "^1.0.0" } }, (root) => {
    const { findings } = run(root);
    assert.equal(findings.length, 1);
    assert.match(findings[0], /dependencies\.b: lockfile has null/);
  });
  withFixture(
    { coreDeps: { a: "^1.0.0", b: "^2.0.0", c: "^3.0.0" } },
    (root) => {
      // the embedded entry still lists only a and b
      const { findings } = run(root);
      assert.equal(findings.length, 1);
      assert.match(findings[0], /dependencies\.c: lockfile has null/);
    },
  );
});
