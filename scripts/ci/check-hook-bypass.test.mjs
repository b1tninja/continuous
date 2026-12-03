import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { ALLOWED, scan } from "./check-hook-bypass.mjs";

const f = (path, text) => ({ path, text });

test("flags each bypass idiom with file and line", () => {
  const r = scan(
    [
      f("scripts/a.sh", "echo hi\ngit commit -m x --no-verify\n"),
      f("scripts/b.mjs", 'run("HUSKY=0 git commit")'),
      f(
        ".github/workflows/x.yml",
        "run: git -c core.hooksPath=/dev/null commit",
      ),
    ],
    {},
  );
  assert.deepEqual(
    r.violations.map((v) => `${v.path}:${v.line}:${v.idiom}`),
    [
      "scripts/a.sh:2:--no-verify",
      "scripts/b.mjs:1:HUSKY=0",
      ".github/workflows/x.yml:1:core.hooksPath override",
      ".github/workflows/x.yml:1:-c core.hooksPath",
    ],
  );
});

test("an allowed file passes; an allowed file without a bypass is stale", () => {
  const allowed = { "scripts/a.sh": "reason", "scripts/b.sh": "reason" };
  const r = scan(
    [
      f("scripts/a.sh", "git commit --no-verify"),
      f("scripts/b.sh", "git commit"),
    ],
    allowed,
  );
  assert.deepEqual(r.violations, []);
  assert.deepEqual(r.stale, ["scripts/b.sh"]);
});

test("docs, tests and lockfiles are not scanned", () => {
  const r = scan(
    [
      f("scripts/README.md", "never use --no-verify"),
      f("scripts/x.test.mjs", "--no-verify"),
      f("package-lock.json", "--no-verify"),
    ],
    {},
  );
  assert.deepEqual(r.violations, []);
});

test("the real allow list names files that exist in the repository", () => {
  for (const p of Object.keys(ALLOWED))
    assert.ok(existsSync(resolve(import.meta.dirname, "../..", p)), p);
});
