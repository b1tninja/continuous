// `compare` over more than two result sets (MR22). Pure functions of the
// records; nothing is sent or written.
//
// Many arms means many pairs, and the chance that at least one pair looks
// different by luck grows with the number of pairs. `compareMany` compares
// every pair of arms with `compareRuns` and corrects the exact McNemar
// p-values for the number of pairs with Holm's step-down method (it controls
// the chance of any false claim and is never less powerful than Bonferroni).
// Every pair counts toward the correction, including a pair too small for a
// verdict: the number of comparisons is a property of the design, not of what
// came out.
import { CompareError, MIN_PAIRS, compareRuns } from "./compare.mjs";

const ALPHA = 0.05;

/**
 * Holm step-down adjusted p-values, returned in the order given. The i-th
 * smallest p (1-based, of m) is multiplied by m - i + 1, the running maximum
 * keeps the adjusted values ordered, and the result is capped at 1.
 */
export function holmAdjust(ps) {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
  const out = new Array(m);
  let running = 0;
  order.forEach(([p, i], rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    out[i] = running;
  });
  return out;
}

/**
 * Compare every pair of result sets. `sets` is [{ label, records }], three or
 * more (two sets are `compareRuns`). Each set must hold one model. Returns
 * the labels, the number of pairs, and one row per pair with its p, its
 * Holm-adjusted p and what to say about it.
 */
export function compareMany(sets, opts = {}) {
  if (sets.length < 3)
    throw new CompareError("compareMany needs three or more result sets");
  const labels = sets.map((s) => s.label);
  if (new Set(labels).size !== labels.length)
    throw new CompareError(
      `result sets need distinct labels, got ${labels.join(", ")}`,
    );
  const rows = [];
  for (let i = 0; i < sets.length; i++)
    for (let j = i + 1; j < sets.length; j++)
      rows.push({
        a: sets[i].label,
        b: sets[j].label,
        res: compareRuns(sets[i].records, sets[j].records, {
          unit: opts.unit,
          bootstrap: opts.bootstrap,
        }),
      });
  const adjusted = holmAdjust(rows.map((r) => r.res.p));
  rows.forEach((r, i) => {
    r.pAdjusted = adjusted[i];
    if (!r.res.enough) r.result = "not enough pairs";
    else if (r.pAdjusted >= ALPHA) r.result = "no detectable difference";
    else r.result = r.res.rateB.rate > r.res.rateA.rate ? r.b : r.a;
  });
  return { labels, pairs: rows.length, rows };
}

export function formatCompareMany(many) {
  const L = [
    `# Lab compare: ${many.labels.join(", ")}`,
    "",
    `${many.labels.length} arms make ${many.pairs} pairs. Each pair is compared as \`compare\` compares two, and the exact McNemar p-values are corrected for the ${many.pairs} comparisons with Holm's method (every pair counts, including a pair with too few results for a verdict). A pair is called only when its corrected p is below ${ALPHA} and it has at least ${MIN_PAIRS} pairs at its unit; the arm named in the last column is the better one.`,
    "",
    "| A | B | unit | n | A rate | B rate | A only / B only | p | Holm p | result |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  const pct = (s) => `${Math.round(s.rate * 100)}%`;
  for (const r of many.rows) {
    const x = r.res;
    L.push(
      `| ${r.a} | ${r.b} | ${x.unit} | ${x.pairs} | ${x.pairs ? pct(x.rateA) : "-"} | ${x.pairs ? pct(x.rateB) : "-"} | ${x.onlyA} / ${x.onlyB} | ${x.p.toFixed(4)} | ${r.pAdjusted.toFixed(4)} | ${r.result} |`,
    );
  }
  L.push(
    "",
    "Pairs are matched on suite, arm, case id and pass index, so two sets are only compared on the cases both ran. Run `compare A B` on one pair for its intervals and its flipped cases.",
  );
  return L.join("\n") + "\n";
}
