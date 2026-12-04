import assert from "node:assert/strict";
import test from "node:test";
import { parseDefault, plan, repoFlag, TARGET } from "./pr-create.mjs";

test("parseDefault reads owner/name and ignores prose", () => {
  assert.equal(parseDefault("continuedev/continue\n"), "continuedev/continue");
  assert.equal(parseDefault("no default repository has been set"), null);
  assert.equal(parseDefault(undefined), null);
});

test("repoFlag finds every spelling", () => {
  assert.equal(repoFlag(["--repo", "a/b"]), "a/b");
  assert.equal(repoFlag(["-R", "a/b"]), "a/b");
  assert.equal(repoFlag(["--repo=a/b"]), "a/b");
  assert.equal(repoFlag(["-Ra/b"]), "a/b");
  assert.equal(repoFlag(["--title", "x"]), null);
});

test("plan always passes --repo, whether or not a default is set", () => {
  for (const view of ["", "no default repository", `${TARGET}\n`]) {
    const p = plan(["--title", "t"], view);
    assert.deepEqual(p, {
      ok: true,
      args: ["pr", "create", "--repo", TARGET, "--title", "t"],
    });
  }
});

test("plan refuses when the default repository is the parent", () => {
  const p = plan(["--title", "t"], "continuedev/continue\n");
  assert.equal(p.ok, false);
  assert.match(p.error, /gh repo set-default b1tninja\/continuous/);
});

test("plan refuses a --repo naming another repository, and de-duplicates ours", () => {
  assert.equal(plan(["--repo", "continuedev/continue"], "").ok, false);
  assert.equal(plan(["-Rcontinuedev/continue"], "").ok, false);
  assert.deepEqual(plan(["--repo=B1tninja/Continuous", "--fill"], "").args, [
    "pr",
    "create",
    "--repo",
    TARGET,
    "--fill",
  ]);
});
