// The power note of `compare` (MR23): how many pairs it would take to see the
// difference the comparison observed. Pure functions; nothing is sent or
// written. It has no import from compare.mjs (compare.mjs imports it), so the
// exact two-sided McNemar p-value is restated here in four lines.

export const ALPHA = 0.05;
export const POWER = 0.8;
/** The search for a sample size stops here: more than this is "too many". */
export const MAX_DISCORDANT = 2000;

const LOG_FACT = [0];
/** log of n factorial, from a table that grows as needed. */
function logFact(n) {
  for (let i = LOG_FACT.length; i <= n; i++)
    LOG_FACT.push(LOG_FACT[i - 1] + Math.log(i));
  return LOG_FACT[n];
}

/** log of n choose k. */
const logChoose = (n, k) => logFact(n) - logFact(k) - logFact(n - k);

/** Two-sided exact McNemar p for discordant counts b and c. */
function exactP(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  let p = 0;
  for (let k = 0; k <= Math.min(b, c); k++)
    p += Math.exp(logChoose(n, k) - n * Math.LN2);
  return Math.min(1, 2 * p);
}

/**
 * Power of the exact McNemar test given D discordant pairs of which each
 * favours one arm with probability `pi` (the test conditions on D). The test
 * rejects when the smaller discordant count is at most the largest k whose
 * two-sided p is below alpha.
 */
export function mcnemarPower(D, pi, alpha = ALPHA) {
  if (D <= 0) return 0;
  let kc = -1;
  while (kc + 1 <= D / 2 && exactP(kc + 1, D - kc - 1) < alpha) kc++;
  if (kc < 0) return 0;
  let power = 0;
  for (let x = 0; x <= D; x++) {
    if (Math.min(x, D - x) > kc) continue;
    power += Math.exp(
      logChoose(D, x) +
        (x ? x * Math.log(pi) : 0) +
        (D - x ? (D - x) * Math.log(1 - pi) : 0),
    );
  }
  return power;
}

/**
 * How many pairs it would take for the observed difference to be seen: the
 * observed discordance rate (discordant pairs over all pairs) and the observed
 * split of the discordant pairs are held fixed, the smallest number of
 * discordant pairs whose exact test has the wanted power is found, and it is
 * scaled back to all pairs. The power of an exact test saw-tooths with n, so
 * this is the first n that reaches the power, not a promise for every larger
 * n. Returns { kind: "no-difference" } when b equals c or there are no
 * discordant pairs, { kind: "needed", pairs, discordant }, or
 * { kind: "too-many" } past MAX_DISCORDANT discordant pairs.
 */
export function pairsNeeded(b, c, n, { alpha = ALPHA, power = POWER } = {}) {
  const d = b + c;
  if (n <= 0 || d === 0 || b === c) return { kind: "no-difference" };
  const pi = Math.max(b, c) / d;
  for (let D = 1; D <= MAX_DISCORDANT; D++) {
    if (mcnemarPower(D, pi, alpha) >= power)
      return { kind: "needed", discordant: D, pairs: Math.ceil((D * n) / d) };
  }
  return { kind: "too-many" };
}

/** The line `compare` prints, beside the pair floor. */
export function powerNote(onlyA, onlyB, n, unitName, floor) {
  const head = `**Power.** The floor for a verdict is ${floor} ${unitName} pairs; this comparison has ${n}.`;
  const need = pairsNeeded(onlyA, onlyB, n);
  if (need.kind === "no-difference")
    return `${head} The arms disagree equally often in both directions, or never, so no number of pairs would show a difference between them as measured.`;
  const pct = Math.round((100 * Math.max(onlyA, onlyB)) / (onlyA + onlyB));
  const lead = `${head} To see a difference like the observed one (${onlyA} and ${onlyB} discordant of ${n} pairs, ${pct}% of the disagreements to one side) at 80% power and p < 0.05 it would take`;
  if (need.kind === "too-many")
    return `${lead} more than ${Math.ceil((MAX_DISCORDANT * n) / (onlyA + onlyB))} ${unitName} pairs: the observed difference is too small to be worth chasing.`;
  return `${lead} about ${need.pairs} ${unitName} pairs (${need.discordant} discordant), holding the observed rates. An estimate from one small sample: read it as an order of magnitude.`;
}
