import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  check,
  envNamesInSource,
  settingsInPackage,
} from "./docs-coverage.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function put(root, rel, text) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function repo({ code = {}, docs = "", settings = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "docs-coverage-"));
  put(
    root,
    "extensions/vscode/package.json",
    JSON.stringify({
      contributes: { configuration: { properties: settings } },
    }),
  );
  put(root, "README.md", "");
  put(root, "extensions/cli/README.md", "");
  put(root, "docs/page.mdx", docs);
  for (const [rel, text] of Object.entries(code)) put(root, rel, text);
  return root;
}

test("a documented name and setting pass", () => {
  const root = repo({
    code: { "core/a.ts": "process.env.CONTINUE_FOO_BAR;" },
    docs: "`CONTINUE_FOO_BAR` and `continuous.thing`",
    settings: { "continuous.thing": {} },
  });
  assert.deepEqual(check(root, []), []);
});

test("a new undocumented name or setting fails", () => {
  const root = repo({
    code: { "extensions/cli/src/a.ts": 'process.env["CONTINUOUS_NEW_ONE"]' },
    settings: { "continuous.newSetting": {} },
  });
  assert.deepEqual(check(root, []), [
    "undocumented env CONTINUOUS_NEW_ONE (read in extensions/cli/src/a.ts)",
    "undocumented setting continuous.newSetting (read in extensions/vscode/package.json)",
  ]);
});

test("test files and fixtures are not shipped code", () => {
  const root = repo({
    code: {
      "core/a.test.ts": "CONTINUE_ONLY_TEST",
      "core/b.vitest.ts": "CONTINUE_ONLY_VITEST",
      "core/test/c.ts": "CONTINUE_ONLY_FOLDER",
      "extensions/cli/src/smoke-api/d.ts": "CONTINUE_ONLY_SMOKE",
      "core/node_modules/e.ts": "CONTINUE_ONLY_MODULES",
      "core/prefix.ts": 'const p = "CONTINUOUS_" + x;',
    },
  });
  assert.equal(envNamesInSource(root).size, 0);
});

test("an allowlisted gap passes, and a stale entry fails", () => {
  const root = repo({
    code: { "core/a.ts": "CONTINUE_GAP" },
    docs: "CONTINUE_NOW_DOCUMENTED",
  });
  const gap = { kind: "env", name: "CONTINUE_GAP", reason: "internal" };
  assert.deepEqual(check(root, [gap]), []);
  const stale = [
    gap,
    { kind: "env", name: "CONTINUE_NOW_DOCUMENTED", reason: "x" },
    { kind: "env", name: "CONTINUE_GONE", reason: "x" },
  ];
  assert.equal(check(root, stale).length, 2);
  assert.match(
    check(root, [{ kind: "env", name: "CONTINUE_GAP" }])[0],
    /no reason/,
  );
});

test("today's tree: every environment name and setting is documented", () => {
  const root = join(here, "..", "..");
  const allowlist = JSON.parse(
    readFileSync(join(here, "docs-coverage.allowlist.json"), "utf8"),
  ).allowed;
  assert.deepEqual(check(root, allowlist), []);
  // The scan really finds things: a few names that must be read, and the setting list is not empty.
  const names = envNamesInSource(root);
  for (const n of ["CONTINUE_TERMINAL_ENV", "CONTINUOUS_SERVE_TOKEN"]) {
    assert.ok(names.has(n), n);
  }
  assert.ok(settingsInPackage(root).length > 10);
});
