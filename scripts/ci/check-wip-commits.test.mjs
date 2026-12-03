import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { findWip } from "./check-wip-commits.mjs";

const c = (subject) => ({ sha: "abc1234567", subject });

test("matches wip and autosquash subjects, not words that merely start with wip", () => {
  const bad = findWip(
    [
      "wip: checkpoint 2026-11-12T10:00:00Z",
      "WIP stuff",
      "wip",
      "fixup! feat: x",
      "squash! feat: x",
    ].map(c),
  );
  assert.equal(bad.length, 5);
  const good = findWip(
    [
      "feat: wip indicator",
      "fix: wipe the cache",
      "wipeout handling",
      "ci: x",
    ].map(c),
  );
  assert.deepEqual(good, []);
});

test("the script reads base..head and exits 1 on a wip commit", () => {
  const d = mkdtempSync(join(tmpdir(), "wip-"));
  const g = (...a) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@t");
  g("config", "user.name", "t");
  writeFileSync(join(d, "f"), "1\n");
  g("add", "f");
  g("commit", "-qm", "wip: below the base, out of range");
  g("switch", "-qc", "feat");
  writeFileSync(join(d, "f"), "2\n");
  g("commit", "-qam", "feat: real");
  const script = resolve(import.meta.dirname, "check-wip-commits.mjs");
  const run = () =>
    spawnSync("node", [script, "--base", "main", "--head", "feat"], {
      cwd: d,
      encoding: "utf8",
    });
  assert.equal(run().status, 0);
  writeFileSync(join(d, "f"), "3\n");
  g("commit", "-qam", "wip: checkpoint");
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /wip: checkpoint/);
});
