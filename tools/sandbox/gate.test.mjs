import assert from "node:assert/strict";
import test from "node:test";
import { diffGates, formatDiff } from "./gate-diff.mjs";
import { compareBuilds, verifyGate } from "./gate-verify.mjs";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const SHA = "a".repeat(64);

function good(over = {}) {
  return {
    schema: 1,
    commit: "abc123",
    tag: "v2.18.0",
    artifacts: [{ name: "cli-tgz", sha256: SHA }],
    host: { os_build: "10.0.26300", wsb_version: "1.0.0" },
    guest: {
      os_build: "10.0.26100",
      pins: { node: "22.11.0", vscode: "1.95.0" },
      networking: "disabled",
    },
    started: "2026-12-02T10:00:00Z",
    finished: "2026-12-02T10:10:00Z",
    results: [
      { id: "a", status: "pass" },
      { id: "b", status: "pass" },
    ],
    summary: { pass: 2, fail: 0, na: 0, skip: 0 },
    waivers: [],
    ...over,
  };
}

const ctx = { commit: "abc123", now: NOW };
const none = { waivers: [] };
const waiver = (over = {}) => ({
  id: "b",
  statuses: ["skip"],
  ticket: "SB2",
  reason: "needs an adapter",
  expires: "2027-01-01",
  ...over,
});

test("a clean result passes", () => {
  assert.deepEqual(verifyGate(good(), none, ctx), []);
});

test("the commit, tag and artifact hashes must match", () => {
  const p = verifyGate(good(), none, {
    ...ctx,
    commit: "other",
    tag: "v9",
    artifacts: { "cli-tgz": "b".repeat(64), vsix: SHA },
  });
  assert.equal(p.length, 4);
});

test("a failure without a waiver fails, with a matching one passes", () => {
  const r = good({
    results: [
      { id: "a", status: "pass" },
      { id: "b", status: "skip" },
    ],
    summary: { pass: 1, fail: 0, na: 0, skip: 1 },
  });
  assert.match(
    verifyGate(r, none, ctx).join("\n"),
    /b is skip and has no waiver/,
  );
  assert.deepEqual(verifyGate(r, { waivers: [waiver()] }, ctx), []);
  assert.equal(
    verifyGate(r, { waivers: [waiver({ statuses: ["na"] })] }, ctx).length,
    1,
  );
});

test("an expired waiver fails even when no test needs it", () => {
  const p = verifyGate(
    good(),
    { waivers: [waiver({ expires: "2026-12-01" })] },
    ctx,
  );
  assert.match(p.join("\n"), /expired/);
});

test("the summary must agree with the results", () => {
  const p = verifyGate(
    good({ summary: { pass: 9, fail: 0, na: 0, skip: 0 } }),
    none,
    ctx,
  );
  assert.match(p.join("\n"), /summary.pass is 9 but the results count 2/);
});

test("an empty result and duplicate ids are rejected", () => {
  assert.match(
    verifyGate(
      good({ results: [], summary: { pass: 0, fail: 0, na: 0, skip: 0 } }),
      none,
      ctx,
    ).join(),
    /no tests/,
  );
  const dup = good({
    results: [
      { id: "a", status: "pass" },
      { id: "a", status: "pass" },
    ],
  });
  assert.match(verifyGate(dup, none, ctx).join(), /appears twice/);
});

test("stale, future and pre-commit results are rejected", () => {
  assert.match(
    verifyGate(good({ finished: "2026-11-01T00:00:00Z" }), none, ctx).join(),
    /14 days/,
  );
  assert.match(
    verifyGate(good({ finished: "2026-12-04T00:00:00Z" }), none, ctx).join(),
    /future/,
  );
  assert.match(
    verifyGate(good(), none, {
      ...ctx,
      commitTime: "2026-12-03T00:00:00Z",
    }).join(),
    /before the commit/,
  );
});

test("fidelity fields are required and the guest build has a floor", () => {
  assert.match(
    verifyGate(good({ host: {}, guest: {} }), none, ctx).join("\n"),
    /host.os_build[\s\S]*wsb_version[\s\S]*guest.os_build[\s\S]*pins.node[\s\S]*networking/,
  );
  const p = verifyGate(good(), none, { ...ctx, minGuestBuild: "10.0.26200" });
  assert.match(p.join(), /older than the oldest supported build/);
  assert.deepEqual(
    verifyGate(good(), none, { ...ctx, minGuestBuild: "10.0.22621" }),
    [],
  );
});

test("compareBuilds compares numerically", () => {
  assert.ok(compareBuilds("10.0.26100", "10.0.9999") > 0);
  assert.equal(compareBuilds("10.0.26100", "10.0.26100.0"), 0);
  assert.ok(compareBuilds("10.0.22621", "10.0.26100") < 0);
});

test("a wrong schema stops at once", () => {
  assert.deepEqual(verifyGate({ schema: 2 }, none, ctx), [
    "schema is 2, expected 1",
  ]);
});

test("diffGates reports new failures, waivers, added and removed ids", () => {
  const older = good({
    results: [
      { id: "a", status: "pass" },
      { id: "gone", status: "pass" },
      { id: "old-fail", status: "fail" },
    ],
    summary: { pass: 2, fail: 1, na: 0, skip: 0 },
  });
  const newer = good({
    results: [
      { id: "a", status: "fail" },
      { id: "new", status: "pass" },
      { id: "old-fail", status: "fail" },
    ],
    summary: { pass: 1, fail: 2, na: 0, skip: 0 },
    waivers: ["w1"],
  });
  const d = diffGates(older, newer);
  assert.deepEqual(d.newFailures, ["a"]);
  assert.deepEqual(d.added, ["new"]);
  assert.deepEqual(d.removed, ["gone"]);
  assert.deepEqual(d.newWaivers, ["w1"]);
  assert.deepEqual(d.pass, { before: 2, after: 1 });
  const text = formatDiff(d);
  assert.match(text, /pass count: 2 -> 1/);
  assert.match(text, /test ids removed: gone/);
  assert.doesNotMatch(text, /shrank/);
});

test("formatDiff warns when the matrix shrinks", () => {
  const d = diffGates(good(), good({ results: [{ id: "a", status: "pass" }] }));
  assert.match(formatDiff(d), /WARNING: the matrix shrank/);
});
