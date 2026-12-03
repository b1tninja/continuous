import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_FIXTURES } from "./toolOverheadFixtures";
import { searchIndex } from "./toolSearch";
import {
  measureRecall,
  RANKERS,
  RECALL_CASES,
  searchIndexIdf,
} from "./toolSearchRecall";

/**
 * Z12: recall of the tool search over the 5, 20 and 60 tool fixtures. The
 * numbers are in toolSearchRecallGolden.json; a change to the ranking, the
 * phrases or the fixtures that moves them fails here until the golden is
 * rewritten with WRITE_GOLDEN=1 and the new numbers are reviewed.
 */

const GOLDEN = path.join(__dirname, "toolSearchRecallGolden.json");

function current() {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, rank] of Object.entries(RANKERS)) {
    out[name] = {};
    for (const f of MCP_FIXTURES) {
      const { cases, at1, at5, missed } = measureRecall(rank, f.tools);
      out[name][f.label] = { cases, at1, at5, missed };
    }
  }
  return out;
}

describe("tool search recall (offline)", () => {
  it("has about 40 phrases, each naming a real fixture tool", () => {
    expect(RECALL_CASES.length).toBeGreaterThanOrEqual(40);
    const all = new Set(
      MCP_FIXTURES.find((f) => f.label === "mcp-60")!.tools.map((t) => t.name),
    );
    for (const c of RECALL_CASES) {
      expect(all.has(c.expect), c.expect).toBe(true);
    }
    expect(new Set(RECALL_CASES.map((c) => c.phrase)).size).toBe(
      RECALL_CASES.length,
    );
  });

  it("recall at 1 and at 5 matches the golden", () => {
    const now = current();
    if (process.env.WRITE_GOLDEN === "1") {
      writeFileSync(GOLDEN, JSON.stringify(now, null, 2) + "\n");
    }
    expect(now).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
  });

  it("recall at 5 is at least recall at 1 and at most the cases counted", () => {
    for (const rank of Object.values(RANKERS)) {
      for (const f of MCP_FIXTURES) {
        const r = measureRecall(rank, f.tools);
        expect(r.at5).toBeGreaterThanOrEqual(r.at1);
        expect(r.at5).toBeLessThanOrEqual(r.cases);
        expect(r.missed.length).toBe(r.cases - r.at5);
      }
    }
  });

  it("a phrase whose tool is not in the set is not counted against that set", () => {
    const five = MCP_FIXTURES.find((f) => f.label === "mcp-5")!;
    const r = measureRecall(searchIndex, five.tools);
    expect(r.cases).toBe(5);
    expect(RANKERS.keyword).toBe(searchIndex);
  });

  it("the variant ranking is deterministic and returns nothing for an empty query", () => {
    const index = MCP_FIXTURES[1].tools.map((t) => ({
      name: t.name,
      line: t.description,
    }));
    expect(searchIndexIdf(index, "   ", 5)).toEqual([]);
    expect(searchIndexIdf(index, "read a file", 5)).toEqual(
      searchIndexIdf(index, "read a file", 5),
    );
  });
});
