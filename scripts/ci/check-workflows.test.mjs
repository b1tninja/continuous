import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check, scanJobs, scanUses } from "./check-workflows.mjs";

const wf = `name: x
on: push
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
  b:
    runs-on: ubuntu-latest
    steps:
      - uses: peter-evans/create-pull-request@v7
      - uses: foo/bar@3ffccacd46053766916f087ce41d627c0b8cf2d1 # v8
  c:
    uses: ./.github/workflows/other.yml
`;

test("scanJobs finds jobs without timeout and skips reusable calls", () => {
  const jobs = scanJobs(wf);
  assert.deepEqual(
    jobs.map((j) => [j.name, j.hasTimeout, j.callsWorkflow]),
    [
      ["a", true, false],
      ["b", false, false],
      ["c", false, true],
    ],
  );
});

test("scanUses flags tag-pinned third parties only", () => {
  const u = scanUses(wf);
  assert.equal(u.length, 1);
  assert.equal(u[0].ref, "peter-evans/create-pull-request@v7");
});

test("check reports both kinds on a directory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-"));
  fs.writeFileSync(path.join(dir, "x.yml"), wf);
  fs.writeFileSync(path.join(dir, "notes.txt"), "ignored");
  const messages = check(dir).map((f) => f.message);
  assert.equal(messages.length, 2);
  assert.match(messages[0], /job b has no timeout-minutes/);
  fs.rmSync(dir, { recursive: true });
});
