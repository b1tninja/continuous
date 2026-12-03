import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check, checkFragment } from "./check-release-fragments.mjs";

test("a well-formed fragment passes", () => {
  const text =
    "## New\n\n- One thing,\n  continued here.\n\n## Fixes\n\n- Another.\n";
  assert.deepEqual(checkFragment(text), []);
});

test("unknown heading, duplicate heading and stray text are reported", () => {
  const text = "Intro\n## Added\n- x\n## New\n- y\n## New\n- z\nprose\n";
  const msgs = checkFragment(text).map((p) => p.message);
  assert.ok(msgs.some((m) => /text outside/.test(m)));
  assert.ok(msgs.some((m) => /"## Added" is not one of/.test(m)));
  assert.ok(msgs.some((m) => /appears twice/.test(m)));
  assert.ok(msgs.some((m) => /bullet or an indented/.test(m)));
});

test("an empty fragment has no bullet", () => {
  assert.match(checkFragment("## New\n")[0].message, /no bullet/);
});

test("check skips README.md and reads the others", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rf-"));
  fs.writeFileSync(path.join(dir, "README.md"), "# readme\n");
  fs.writeFileSync(path.join(dir, "a.md"), "## Fixes\n- ok\n");
  fs.writeFileSync(path.join(dir, "b.md"), "## Nope\n- x\n");
  const f = check(dir);
  assert.equal(f.length, 1);
  assert.equal(f[0].file, "b.md");
  fs.rmSync(dir, { recursive: true });
});
