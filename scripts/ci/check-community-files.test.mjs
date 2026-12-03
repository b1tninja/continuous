import assert from "node:assert/strict";
import test from "node:test";
import { findProblems, readFiles } from "./check-community-files.mjs";

test("flags an upstream mailbox in any community file", () => {
  assert.deepEqual(
    findProblems({ "CODE_OF_CONDUCT.md": "write to hi@continue.dev now" }),
    ["CODE_OF_CONDUCT.md: upstream mailbox hi@continue.dev"],
  );
  assert.equal(findProblems({ "SECURITY.md": "a@continuedev.com" }).length, 1);
});

test("flags conditional wording only in PRIVACY.md", () => {
  const text = "`doctor network`, if present in your build, reports.";
  assert.equal(findProblems({ "PRIVACY.md": text }).length, 1);
  assert.equal(findProblems({ "SECURITY.md": text }).length, 0);
  assert.equal(
    findProblems({ "PRIVACY.md": "It depends on [#638](https://x)." }).length,
    1,
  );
  assert.equal(
    findProblems({
      "PRIVACY.md": "after the egress fix ([#627](https://x))",
    }).length,
    1,
  );
});

test("flags the consent-banner dependency in docs/package.json", () => {
  assert.equal(
    findProblems({ "docs/package.json": '{"@c15t/react": "^3"}' }).length,
    1,
  );
});

test("the repository's own files are clean", () => {
  assert.deepEqual(findProblems(readFiles()), []);
});
