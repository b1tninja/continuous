// Statistics for scenario results beyond the Wilson interval (roadmap row I33):
// pass^k beside pass@1, a bootstrap interval for a median, and the paired
// difference between two arms with a standard error clustered on the scenario.
// Pure functions of the numbers they are given; no I/O, no clock, and the
// bootstrap uses a seeded generator so a report reproduces.
//
// Why clustered: the runs of one scenario are not independent draws. They share
// the prompt, the fixtures and the model's habits on that task, so n runs of
// one scenario carry less information than n runs of n scenarios. The unit of
// analysis is the scenario; the runs inside it are averaged first.

/** Small seeded PRNG (mulberry32), so a bootstrap interval repeats. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n choose k as a float, by a running product (n is the runs per scenario: small). */
function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * pass^k: the chance that k runs drawn from a scenario's runs all pass, the
 * unbiased estimate C(c, k) / C(n, k) for c passes in n runs, averaged over
 * scenarios. pass^1 is the plain pass rate (pass@1); a model that passes
 * 2 of 3 runs of every scenario has pass@1 0.67 and pass^3 0.
 *
 * Scenarios with fewer than k runs cannot say anything about k runs and are
 * left out; `scenarios` says how many counted.
 *
 * @param {{ passed: number, runs: number }[]} perScenario
 * @param {number} k
 * @returns {{ value: number, scenarios: number } | null} null when none counted
 */
export function passHatK(perScenario, k) {
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k=${k}`);
  const used = perScenario.filter((s) => s.runs >= k);
  if (!used.length) return null;
  const sum = used.reduce((acc, s) => {
    if (s.passed < 0 || s.passed > s.runs)
      throw new RangeError(`passed=${s.passed} is outside 0..${s.runs}`);
    return acc + choose(s.passed, k) / choose(s.runs, k);
  }, 0);
  return { value: sum / used.length, scenarios: used.length };
}

/** The median of the finite numbers in xs, or null when there are none. */
export function median(xs) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function percentile(sorted, q) {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Percentile bootstrap interval for the median of xs.
 *
 * @param {number[]} xs
 * @param {{ resamples?: number, level?: number, seed?: number }} [opts]
 * @returns {{ median: number, low: number, high: number, n: number } | null}
 */
export function bootstrapMedianCI(xs, opts = {}) {
  const { resamples = 2000, level = 0.95, seed = 1 } = opts;
  const v = xs.filter((x) => Number.isFinite(x));
  if (!v.length) return null;
  const rand = prng(seed);
  const meds = [];
  for (let b = 0; b < resamples; b++) {
    const draw = [];
    for (let i = 0; i < v.length; i++)
      draw.push(v[Math.floor(rand() * v.length)]);
    meds.push(median(draw));
  }
  meds.sort((a, b) => a - b);
  const tail = (1 - level) / 2;
  return {
    median: median(v),
    low: percentile(meds, tail),
    high: percentile(meds, 1 - tail),
    n: v.length,
  };
}

/**
 * The paired difference in pass rate between arm B and arm A over the
 * scenarios both ran. Each scenario contributes one difference, B's mean
 * outcome minus A's mean outcome over that scenario's runs, so the runs of a
 * scenario count once. The standard error is that of the mean of those
 * per-scenario differences (the scenario is the cluster), and the interval is
 * the normal one, mean +/- z * se; with fewer than 2 shared scenarios there is
 * no standard error and the interval is null.
 *
 * @param {{ scenario: string, pass: boolean }[]} a runs of arm A
 * @param {{ scenario: string, pass: boolean }[]} b runs of arm B
 * @param {{ z?: number }} [opts]
 * @returns {{ difference: number, se: number | null, low: number | null,
 *   high: number | null, scenarios: number } | null} null with no shared scenario
 */
export function clusteredPairedDifference(a, b, opts = {}) {
  const { z = 1.959963984540054 } = opts;
  const mean = (runs) =>
    runs.reduce((n, r) => n + (r.pass ? 1 : 0), 0) / runs.length;
  const group = (runs) => {
    const m = new Map();
    for (const r of runs) {
      if (!m.has(r.scenario)) m.set(r.scenario, []);
      m.get(r.scenario).push(r);
    }
    return m;
  };
  const ga = group(a);
  const gb = group(b);
  const diffs = [];
  for (const [scenario, runsA] of ga) {
    const runsB = gb.get(scenario);
    if (runsB) diffs.push(mean(runsB) - mean(runsA));
  }
  if (!diffs.length) return null;
  const n = diffs.length;
  const difference = diffs.reduce((s, d) => s + d, 0) / n;
  if (n < 2)
    return { difference, se: null, low: null, high: null, scenarios: n };
  const variance =
    diffs.reduce((s, d) => s + (d - difference) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  return {
    difference,
    se,
    low: difference - z * se,
    high: difference + z * se,
    scenarios: n,
  };
}

const one = (x) => (Math.round(x * 10) / 10).toLocaleString("en-US");

/**
 * The Aggregate table's text for pass@1 and pass^k: `pass@1 67%, pass^3 0%
 * (4 scenarios)`. k is 3, or the most runs any scenario has when that is
 * fewer; with one run per scenario there is no pass^k and the text says so.
 *
 * @param {{ passed: number, runs: number }[]} perScenario
 */
export function passKText(perScenario) {
  const first = passHatK(perScenario, 1);
  if (!first) return "n/a";
  const k = Math.min(3, Math.max(...perScenario.map((s) => s.runs)));
  const many = k > 1 ? passHatK(perScenario, k) : null;
  const pct = (r) => `${Math.round(100 * r.value)}%`;
  return many
    ? `pass@1 ${pct(first)}, pass^${k} ${pct(many)} (${many.scenarios} scenarios)`
    : `pass@1 ${pct(first)} (one run per scenario: no pass^k)`;
}

/** `7 (95% bootstrap 5 to 12, n=9)`: a median with its resampled interval. */
export function medianText(xs) {
  const r = bootstrapMedianCI(xs);
  return r
    ? `${one(r.median)} (95% bootstrap ${one(r.low)} to ${one(r.high)}, n=${r.n})`
    : "n/a";
}
