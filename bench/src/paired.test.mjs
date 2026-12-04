// node --test bench/src/paired.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  bootstrapMedianCI,
  clusteredPairedDifference,
  median,
  medianText,
  passHatK,
  passKText,
  prng,
} from "./paired.mjs";

/** The few matchers this file uses, over node:assert. */
function expect(v) {
  return {
    toBe: (x) => assert.equal(v, x),
    toEqual: (x) => assert.deepEqual(v, x),
    toBeNull: () => assert.equal(v, null),
    toBeCloseTo: (x, digits = 2) =>
      assert.ok(
        Math.abs(v - x) < 10 ** -digits / 2,
        `${v} is not close to ${x}`,
      ),
    toBeGreaterThan: (x) => assert.ok(v > x, `${v} is not above ${x}`),
    toBeGreaterThanOrEqual: (x) => assert.ok(v >= x, `${v} is below ${x}`),
    toBeLessThan: (x) => assert.ok(v < x, `${v} is not below ${x}`),
    toBeLessThanOrEqual: (x) => assert.ok(v <= x, `${v} is above ${x}`),
    toThrow: (type) => assert.throws(v, type),
  };
}

describe("passHatK", () => {
  it("is the plain pass rate for k = 1", () => {
    const r = passHatK(
      [
        { passed: 2, runs: 3 },
        { passed: 3, runs: 3 },
        { passed: 0, runs: 3 },
      ],
      1,
    );
    expect(r.value).toBeCloseTo(5 / 9, 10);
    expect(r.scenarios).toBe(3);
  });

  it("falls to 0 when every scenario passes 2 of 3 and k is 3", () => {
    const s = Array.from({ length: 4 }, () => ({ passed: 2, runs: 3 }));
    expect(passHatK(s, 1).value).toBeCloseTo(2 / 3, 10);
    expect(passHatK(s, 3).value).toBe(0);
  });

  it("is the unbiased C(c,k)/C(n,k) per scenario", () => {
    // 4 of 5 runs pass: C(4,2) / C(5,2) = 6 / 10
    expect(passHatK([{ passed: 4, runs: 5 }], 2).value).toBeCloseTo(0.6, 10);
  });

  it("leaves out scenarios with fewer than k runs, and says how many counted", () => {
    const r = passHatK(
      [
        { passed: 1, runs: 1 },
        { passed: 3, runs: 3 },
      ],
      3,
    );
    expect(r).toEqual({ value: 1, scenarios: 1 });
    expect(passHatK([{ passed: 1, runs: 1 }], 2)).toBeNull();
  });

  it("rejects a bad k and an impossible count", () => {
    expect(() => passHatK([{ passed: 1, runs: 2 }], 0)).toThrow(RangeError);
    expect(() => passHatK([{ passed: 3, runs: 2 }], 1)).toThrow(RangeError);
  });
});

describe("bootstrapMedianCI", () => {
  it("brackets the median and repeats for one seed", () => {
    const xs = [3, 5, 8, 9, 12, 15, 21];
    const a = bootstrapMedianCI(xs, { seed: 7 });
    const b = bootstrapMedianCI(xs, { seed: 7 });
    expect(a).toEqual(b);
    expect(a.median).toBe(9);
    expect(a.low).toBeLessThanOrEqual(9);
    expect(a.high).toBeGreaterThanOrEqual(9);
    expect(a.low).toBeGreaterThanOrEqual(3);
    expect(a.high).toBeLessThanOrEqual(21);
    expect(a.n).toBe(7);
  });

  it("collapses to a point when every value is the same", () => {
    const r = bootstrapMedianCI([4, 4, 4, 4]);
    expect([r.low, r.median, r.high]).toEqual([4, 4, 4]);
  });

  it("is wider for scattered data than for tight data", () => {
    const tight = bootstrapMedianCI([10, 10, 11, 10, 11, 10, 10, 11]);
    const wide = bootstrapMedianCI([1, 30, 2, 40, 5, 60, 8, 90]);
    expect(wide.high - wide.low).toBeGreaterThan(tight.high - tight.low);
  });

  it("ignores non-numbers and returns null for nothing", () => {
    expect(bootstrapMedianCI([])).toBeNull();
    expect(bootstrapMedianCI([NaN, undefined])).toBeNull();
    expect(bootstrapMedianCI([1, NaN, 3]).n).toBe(2);
  });
});

describe("median and prng", () => {
  it("takes the middle, or the mean of the two middles", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("gives numbers in [0, 1) and the same stream for the same seed", () => {
    const a = prng(3);
    const b = prng(3);
    for (let i = 0; i < 50; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("clusteredPairedDifference", () => {
  const runs = (scenario, passes) => passes.map((pass) => ({ scenario, pass }));

  it("is the mean of per-scenario differences, each scenario counted once", () => {
    // scenario s1: A 1/3, B 3/3 (+2/3); s2: A 0/1, B 1/1 (+1); s3: equal (0)
    const a = [
      ...runs("s1", [true, false, false]),
      ...runs("s2", [false]),
      ...runs("s3", [true, true]),
    ];
    const b = [
      ...runs("s1", [true, true, true]),
      ...runs("s2", [true]),
      ...runs("s3", [true, true]),
    ];
    const d = clusteredPairedDifference(a, b);
    expect(d.scenarios).toBe(3);
    expect(d.difference).toBeCloseTo((2 / 3 + 1 + 0) / 3, 10);
    // sample sd of [2/3, 1, 0] over sqrt(3)
    const diffs = [2 / 3, 1, 0];
    const m = diffs.reduce((x, y) => x + y) / 3;
    const sd = Math.sqrt(diffs.reduce((s, x) => s + (x - m) ** 2, 0) / 2);
    expect(d.se).toBeCloseTo(sd / Math.sqrt(3), 10);
    expect(d.low).toBeCloseTo(d.difference - 1.959963984540054 * d.se, 10);
    expect(d.high).toBeCloseTo(d.difference + 1.959963984540054 * d.se, 10);
  });

  it("is not narrowed by running one scenario more times", () => {
    const a = [...runs("s1", [false]), ...runs("s2", [true])];
    const b = [...runs("s1", [true]), ...runs("s2", [true])];
    const few = clusteredPairedDifference(a, b);
    const many = clusteredPairedDifference(
      [...runs("s1", Array(50).fill(false)), ...runs("s2", [true])],
      [...runs("s1", Array(50).fill(true)), ...runs("s2", [true])],
    );
    expect(many.se).toBeCloseTo(few.se, 10);
    expect(many.scenarios).toBe(2);
  });

  it("uses only scenarios both arms ran", () => {
    const d = clusteredPairedDifference(
      [...runs("s1", [true]), ...runs("only-a", [false])],
      [...runs("s1", [false]), ...runs("only-b", [true])],
    );
    expect(d.scenarios).toBe(1);
    expect(d.difference).toBe(-1);
  });

  it("gives no interval for one scenario, and null for none", () => {
    const one = clusteredPairedDifference(
      runs("s", [true]),
      runs("s", [false]),
    );
    expect(one.se).toBeNull();
    expect(one.low).toBeNull();
    expect(
      clusteredPairedDifference(runs("a", [true]), runs("b", [true])),
    ).toBeNull();
  });
});

describe("the Aggregate table text", () => {
  it("says pass@1 and pass^3 side by side", () => {
    const s = Array.from({ length: 4 }, () => ({ passed: 2, runs: 3 }));
    expect(passKText(s)).toBe("pass@1 67%, pass^3 0% (4 scenarios)");
  });

  it("says there is no pass^k with one run per scenario, and n/a with none", () => {
    expect(passKText([{ passed: 1, runs: 1 }])).toBe(
      "pass@1 100% (one run per scenario: no pass^k)",
    );
    expect(passKText([])).toBe("n/a");
  });

  it("writes a median with its interval", () => {
    expect(medianText([4, 4, 4])).toBe("4 (95% bootstrap 4 to 4, n=3)");
    expect(medianText([])).toBe("n/a");
  });
});
