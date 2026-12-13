import { describe, expect, it } from "vitest";
import type { ChatHistoryItem } from "..";
import {
  defaultRows,
  formatReplayScores,
  policyAge,
  policyNone,
  policyOldestFirst,
  policyStaleFirst,
  poolScores,
  prepareSession,
  replaySession,
  REPLAY_STUB_CHARS,
  simulate,
} from "./contextReplay";
import { calls, edit, read, say, user } from "./historyTestFixtures";

/** A file body of about `chars` characters that names `identifier` once. */
const file = (identifier: string, chars = 4000) =>
  `export function ${identifier}() {}\n${"// padding line\n".repeat(Math.ceil(chars / 16))}`;

const WINDOW = 4000; // tokens: 16,000 characters

describe("context replay: the baseline", () => {
  const history: ChatHistoryItem[] = [
    user("start"),
    calls("", read("a.ts", file("alphaHelper"))),
    calls("", read("b.ts", file("betaHelper"))),
    say("alphaHelper and betaHelper are both unused."),
  ];

  it("counts every request's context and finds no loss without masking or compaction", () => {
    const score = simulate(prepareSession(history), policyNone(), {
      windowTokens: WINDOW,
      compaction: "none",
    });
    expect(score.requests).toBe(3);
    expect(score.masked).toBe(0);
    expect(score.compactions).toBe(0);
    // The last request holds both files
    expect(score.peakTokens).toBeGreaterThan(2000);
    expect(score.references).toBe(2);
    expect(score.resultReferences).toBe(2);
    expect(score.danglingCompacted + score.danglingMasked).toBe(0);
  });

  it("a recorded compaction makes a later reference dangle, unless the summary names it", () => {
    const compacted = history.map((item, i) =>
      i === 2
        ? {
            ...item,
            conversationSummary: "Read b.ts; betaHelper is unused.",
            conversationSummaryHistoryLength: 3,
          }
        : item,
    );
    const score = simulate(prepareSession(compacted), policyNone(), {
      windowTokens: WINDOW,
      compaction: "recorded",
    });
    expect(score.compactions).toBe(1);
    // Both results are before the summary: alphaHelper is gone, betaHelper is in the summary
    expect(score.danglingCompacted).toBe(2);
    expect(score.lost).toBe(1);
  });
});

describe("context replay: masking policies", () => {
  // a.ts read, then read again: the first copy is stale. b.ts read once.
  const history: ChatHistoryItem[] = [
    user("start"),
    calls("", read("a.ts", file("alphaHelper", 6000))),
    calls("", read("b.ts", file("betaHelper", 6000))),
    calls("", read("a.ts", file("alphaHelper", 6000))),
    calls("", read("c.ts", file("gammaHelper", 2000))),
    say("alphaHelper calls betaHelper."),
  ];
  const session = prepareSession(history);
  const options = { windowTokens: WINDOW, compaction: "none" as const };

  it("stale only masks the copy a later read replaced, and nothing dangles", () => {
    const score = simulate(
      session,
      policyStaleFirst({ trigger: 0.5, reasons: ["reread"], keepRecent: 1 }),
      options,
    );
    expect(score.masked).toBe(1);
    expect(score.maskedTokens).toBe(
      Math.ceil((file("alphaHelper", 6000).length - REPLAY_STUB_CHARS) / 4),
    );
    expect(score.danglingMasked).toBe(0);
    expect(score.maskEvents).toBe(1);
    expect(score.rewrittenTokens).toBeGreaterThan(0);
  });

  it("age masks by position: both copies of a.ts and the only copy of b.ts go", () => {
    const score = simulate(
      session,
      policyAge({ trigger: 0.5, keepRecent: 1 }),
      options,
    );
    expect(score.masked).toBe(3);
    expect(score.danglingMasked).toBe(2);
    expect(score.lost).toBe(2);
  });

  it("stale first reaches the same target as oldest first with less lost", () => {
    const target = 0.6;
    const stale = simulate(
      session,
      policyStaleFirst({
        trigger: 0.7,
        target,
        keepRecent: 1,
        reasons: ["reread"],
      }),
      options,
    );
    const oldest = simulate(
      session,
      policyOldestFirst({ trigger: 0.7, target, keepRecent: 1 }),
      options,
    );
    expect(stale.peakTokens).toBeLessThanOrEqual(oldest.peakTokens);
    expect(stale.lost).toBeLessThanOrEqual(oldest.lost);
    expect(stale.danglingMasked).toBeLessThanOrEqual(oldest.danglingMasked);
  });

  it("a small pass waits: nothing is masked for less than the batch", () => {
    const score = simulate(
      session,
      policyStaleFirst({ trigger: 0.1, reasons: ["reread"], minBatch: 0.9 }),
      options,
    );
    expect(score.masked).toBe(0);
  });

  it("counts a re-read by where the earlier copy was", () => {
    const none = simulate(session, policyNone(), options);
    expect(none.rereads).toBe(1);
    expect(none.rereadsPriorVisible).toBe(1);
    const aged = simulate(
      session,
      policyAge({ trigger: 0.3, keepRecent: 1 }),
      options,
    );
    expect(aged.rereadsPriorMasked).toBe(1);
    expect(aged.forcedRereadTokens).toBe(
      Math.ceil(file("alphaHelper", 6000).length / 4),
    );
  });

  it("an edit marks the read stale only when the policy counts edits", () => {
    const edited = prepareSession([
      user("start"),
      calls("", read("a.ts", file("alphaHelper", 9000))),
      calls("", edit("a.ts")),
      calls("", read("b.ts", file("betaHelper", 2000))),
      say("alphaHelper is fixed."),
    ]);
    const without = simulate(
      edited,
      policyStaleFirst({ trigger: 0.5 }),
      options,
    );
    const withEdits = simulate(
      edited,
      policyStaleFirst({
        trigger: 0.5,
        reasons: ["reread", "edited", "rerun"],
      }),
      options,
    );
    expect(without.masked).toBe(0);
    expect(withEdits.masked).toBe(1);
    expect(withEdits.danglingMasked).toBe(1);
  });
});

describe("context replay: simulated compaction", () => {
  const history: ChatHistoryItem[] = [
    user("start"),
    ...Array.from({ length: 12 }, (_, i) =>
      calls("", read(`f${i}.ts`, file(`helperNumber${i}`, 4000))),
    ),
    say("helperNumber0 is where it starts."),
  ];
  const session = prepareSession(history);

  it("compacts when the context passes the force share and keeps a tail", () => {
    const score = simulate(session, policyNone(), {
      windowTokens: WINDOW,
      compaction: "simulated",
    });
    expect(score.compactions).toBeGreaterThan(0);
    expect(score.peakTokens).toBeLessThan(WINDOW * 1.5);
    expect(score.danglingCompacted).toBe(1);
  });

  it("masking takes the place of some compactions", () => {
    const [, none, aged] = replaySession(session, { windowTokens: WINDOW }, [
      { compaction: "recorded", policy: policyNone },
      { compaction: "simulated", policy: policyNone },
      {
        compaction: "simulated",
        policy: () => policyAge({ trigger: 0.5, keepRecent: 2 }),
      },
    ]);
    expect(aged.compactions).toBeLessThan(none.compactions);
    expect(aged.masked).toBeGreaterThan(0);
  });
});

describe("context replay: the report", () => {
  it("pools sessions row by row and prints one line per policy", () => {
    const session = prepareSession([
      user("start"),
      calls("", read("a.ts", file("alphaHelper"))),
      say("alphaHelper"),
    ]);
    const one = replaySession(session, { windowTokens: WINDOW });
    const pooled = poolScores([one, one]);
    expect(pooled).toHaveLength(defaultRows().length);
    expect(pooled[0].requests).toBe(one[0].requests * 2);
    expect(pooled[0].peakTokens).toBe(one[0].peakTokens);
    expect(pooled[0].meanTokens).toBe(one[0].meanTokens);
    const table = formatReplayScores(pooled).split("\n");
    expect(table).toHaveLength(pooled.length + 2);
    expect(table[2]).toContain("| recorded | none |");
  });

  it("the first row is the baseline: recorded compaction, no masking", () => {
    const rows = defaultRows();
    expect(rows[0].compaction).toBe("recorded");
    expect(rows[0].policy().name).toBe("none");
  });
});
