// MR22 (compare over more than two sets, Holm correction) and MR23 (the power
// note of compare). Pure maths over hand-made records: no model, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CompareError, compareRuns, formatCompare } from "../lib/compare.mjs";
import {
  compareMany,
  formatCompareMany,
  holmAdjust,
} from "../lib/compareMany.mjs";
import { mcnemarPower, pairsNeeded, powerNote } from "../lib/comparePower.mjs";

const close = (a, b, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

const rec = (model, id, valid) => ({
  suite: "dialect-probe",
  kind: "dialect-probe",
  model,
  caseId: id,
  pass: 1,
  mode: "native",
  outcome: valid ? "structured" : "prose",
  score: { valid },
});
/** n cases c0..; case i is valid when validFn(i). */
const set = (model, n, validFn) =>
  Array.from({ length: n }, (_, i) => rec(model, `c${i}`, validFn(i)));

test("holmAdjust: step-down, ordered, capped, in the order given", () => {
  const a = holmAdjust([0.01, 0.04, 0.03]);
  close(a[0], 0.03);
  close(a[1], 0.06);
  close(a[2], 0.06);
  assert.deepEqual(holmAdjust([0.9, 0.8]), [1, 1]);
  assert.deepEqual(holmAdjust([]), []);
  // one comparison is left alone
  close(holmAdjust([0.2])[0], 0.2);
});

test("mcnemarPower: a one-sided split needs six discordant pairs", () => {
  // 5 of 5 on one side has p = 2/32 = 0.0625, not below 0.05: it can never reject
  assert.equal(mcnemarPower(5, 1), 0);
  // 6 of 6 has p = 2/64: it rejects, so with pi = 1 the power is 1
  close(mcnemarPower(6, 1), 1);
  // a fair split rarely rejects
  assert.ok(mcnemarPower(40, 0.5) < 0.06);
});

test("pairsNeeded: scales the discordant count back to all pairs", () => {
  assert.deepEqual(pairsNeeded(0, 6, 20), {
    kind: "needed",
    discordant: 6,
    pairs: 20,
  });
  // 3 discordant of 30 pairs is a 10% discordance rate: 6 discordant is 60 pairs
  assert.deepEqual(pairsNeeded(0, 3, 30), {
    kind: "needed",
    discordant: 6,
    pairs: 60,
  });
  // symmetric in the arms
  assert.deepEqual(pairsNeeded(3, 0, 30), pairsNeeded(0, 3, 30));
  // no difference as measured, no n will show one
  assert.equal(pairsNeeded(4, 4, 30).kind, "no-difference");
  assert.equal(pairsNeeded(0, 0, 30).kind, "no-difference");
  // a tiny tilt in a big discordance would take more than the search allows
  assert.equal(pairsNeeded(1000, 1100, 5000).kind, "too-many");
});

test("compare prints a power note beside the pair floor", () => {
  const A = set("m", 10, (i) => i < 7);
  const B = set("m", 10, () => true);
  const res = compareRuns(A, B);
  assert.ok(!res.enough);
  const md = formatCompare(res);
  assert.match(
    md,
    /\*\*Power\.\*\* The floor for a verdict is 25 pass pairs; this comparison has 10\./,
  );
  assert.match(md, /about \d+ pass pairs/);
  assert.match(
    powerNote(1, 1, 10, "pass", 25),
    /no number of pairs would show a difference/,
  );
});

test("compareMany: every pair, corrected for the number of pairs", () => {
  const A = set("a", 30, () => true);
  const B = set("b", 30, () => true);
  const C = set("c", 30, (i) => i >= 20); // 20 of 30 invalid
  const many = compareMany([
    { label: "A", records: A },
    { label: "B", records: B },
    { label: "C", records: C },
  ]);
  assert.equal(many.pairs, 3);
  const by = (a, b) => many.rows.find((r) => r.a === a && r.b === b);
  assert.equal(by("A", "B").result, "no detectable difference");
  assert.equal(by("A", "C").result, "A");
  assert.equal(by("B", "C").result, "B");
  // the correction only ever raises a p-value
  for (const r of many.rows) assert.ok(r.pAdjusted >= r.res.p);
  const md = formatCompareMany(many);
  assert.match(md, /3 arms make 3 pairs/);
  assert.match(md, /\| A \| C \|/);
});

test("compareMany: a pair significant alone can fail the correction; small pairs are named", () => {
  // 6 discordant against 0: p = 2/64 = 0.03125 alone; the smallest of 3 p-values
  // is multiplied by 3 (0.094), so it is no longer called
  const A = set("a", 30, () => true);
  const C = set("c", 30, (i) => i >= 6);
  const B = set("b", 12, () => true);
  const many = compareMany([
    { label: "A", records: A },
    { label: "B", records: B },
    { label: "C", records: C },
  ]);
  const ac = many.rows.find((r) => r.a === "A" && r.b === "C");
  assert.equal(ac.res.onlyA, 6);
  assert.ok(ac.res.p < 0.05);
  assert.ok(ac.pAdjusted >= 0.05);
  assert.equal(ac.result, "no detectable difference");
  assert.equal(
    many.rows.find((r) => r.a === "A" && r.b === "B").result,
    "not enough pairs",
  );
});

test("compareMany refuses fewer than three sets and repeated labels", () => {
  const A = set("a", 3, () => true);
  assert.throws(() => compareMany([{ label: "A", records: A }]), CompareError);
  assert.throws(
    () =>
      compareMany([
        { label: "A", records: A },
        { label: "A", records: A },
        { label: "B", records: A },
      ]),
    CompareError,
  );
});
