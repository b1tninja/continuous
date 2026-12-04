import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { measureSet, type SetMeasurement } from "./toolOverhead";
import {
  checkSection,
  median,
  overRelativeLimit,
  snapshotSection,
} from "./toolOverheadGolden";
import {
  TOOL_OVERHEAD_GOLDEN,
  verifyToolOverheadGolden,
} from "./toolOverheadGoldenFile";

// one token per 4 characters, so a description of 4n characters costs n
const tool = (name: string, tokens: number) => ({
  name,
  description: "x".repeat(tokens * 4),
});
const count = (s: string) => Math.ceil(s.length / 4);
const listOf = (...tools: [string, number][]): SetMeasurement =>
  measureSet(
    "agent",
    tools.map(([n, t]) => tool(n, t)),
    count,
  );

const base = () => listOf(["a", 100], ["b", 110], ["c", 120], ["d", 105]);

describe("tool overhead golden (Z6)", () => {
  it("median of an even and an odd count", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it("a list that matches its golden has no problems", () => {
    const set = base();
    expect(checkSection(snapshotSection([set]), [set])).toEqual([]);
  });

  it("a tool whose description grew fails, naming the tool and both numbers", () => {
    const golden = snapshotSection([base()]);
    const grown = listOf(["a", 100], ["b", 130], ["c", 120], ["d", 105]);
    const problems = checkSection(golden, [grown]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/b is 138 tokens, the golden says 118/);
  });

  it("a new tool and a removed tool both fail", () => {
    const golden = snapshotSection([base()]);
    const changed = listOf(["a", 100], ["b", 110], ["c", 120], ["e", 90]);
    const problems = checkSection(golden, [changed]).join("\n");
    expect(problems).toMatch(/new tool e/);
    expect(problems).toMatch(/d is gone/);
  });

  it("a host-dependent tool may differ by its stated tolerance and no more", () => {
    const base = snapshotSection([
      listOf(["a", 100], ["b", 110], ["shell", 105]),
    ]);
    const golden = {
      ...base,
      hostDependent: { shell: { tolerance: 5, why: "names the platform" } },
    };
    const near = listOf(["a", 100], ["b", 110], ["shell", 102]);
    const far = listOf(["a", 100], ["b", 110], ["shell", 98]);
    expect(checkSection(golden, [near])).toEqual([]);
    expect(checkSection(golden, [far]).join()).toMatch(
      /shell is \d+ tokens, the golden says/,
    );
    // the same difference in a tool that is not host-dependent still fails
    const other = listOf(["a", 97], ["b", 110], ["shell", 105]);
    expect(checkSection(golden, [other]).join()).toMatch(/a is \d+ tokens/);
    // and the tolerance survives WRITE_GOLDEN=1
    expect(snapshotSection([far], golden).hostDependent).toEqual(
      golden.hostDependent,
    );
  });

  it("a tool above twice the median of the others fails unless the golden excepts it", () => {
    const heavy = listOf(["a", 100], ["b", 110], ["c", 120], ["big", 400]);
    expect(overRelativeLimit({ a: 100, b: 110, c: 120, big: 400 })).toEqual([
      { name: "big", tokens: 400, limit: 220 },
    ]);
    const golden = snapshotSection([heavy]);
    // a first golden names what is already over, so it is green
    expect(Object.keys(golden.relativeExceptions)).toEqual(["big"]);
    expect(checkSection(golden, [heavy])).toEqual([]);
    // with the exception removed it fails
    const without = { ...golden, relativeExceptions: {} };
    expect(checkSection(without, [heavy]).join()).toMatch(
      /big is 408 tokens, over twice the median/,
    );
  });

  it("a list above its ceiling fails, and rewriting the golden does not raise the ceiling", () => {
    const set = base();
    const golden = snapshotSection([set]);
    expect(golden.lists.agent.ceiling % 250).toBe(0);
    const tight = {
      ...golden,
      lists: { agent: { ...golden.lists.agent, ceiling: set.tokens - 1 } },
    };
    expect(checkSection(tight, [set]).join()).toMatch(/over its ceiling/);
    const grown = listOf(
      ["a", 100],
      ["b", 110],
      ["c", 120],
      ["d", 105],
      ["e", 100],
    );
    const rewritten = snapshotSection([grown], tight);
    expect(rewritten.lists.agent.ceiling).toBe(set.tokens - 1);
    expect(rewritten.lists.agent.tokens).toBe(grown.tokens);
  });

  it("an exception for a tool that no longer exists is reported", () => {
    const set = base();
    const golden = snapshotSection([set]);
    golden.relativeExceptions = { gone: "was heavy" };
    expect(checkSection(golden, [set]).join()).toMatch(
      /relative exception gone names no tool/,
    );
  });

  it("a missing section asks for WRITE_GOLDEN", () => {
    expect(checkSection(undefined, [base()])).toEqual([
      "no golden section: run with WRITE_GOLDEN=1",
    ]);
  });
});

describe("verifyToolOverheadGolden", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "golden-"));
  afterEach(() => vi.unstubAllEnvs());

  it("WRITE_GOLDEN=1 writes the section, keeps the others, and a plain run checks against it", () => {
    const file = path.join(dir, "g.json");
    writeFileSync(
      file,
      JSON.stringify({
        cli: { relativeExceptions: {}, lists: {} },
      }),
    );
    vi.stubEnv("WRITE_GOLDEN", "1");
    expect(verifyToolOverheadGolden("ide", [base()], file)).toEqual([]);
    const written = JSON.parse(readFileSync(file, "utf8"));
    expect(Object.keys(written)).toEqual(["cli", "ide"]);
    vi.stubEnv("WRITE_GOLDEN", "");
    expect(verifyToolOverheadGolden("ide", [base()], file)).toEqual([]);
    const grown = listOf(["a", 300], ["b", 110], ["c", 120], ["d", 105]);
    expect(verifyToolOverheadGolden("ide", [grown], file)).not.toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it("the committed golden has an ide section with a ceiling on every list", () => {
    const all = JSON.parse(readFileSync(TOOL_OVERHEAD_GOLDEN, "utf8"));
    for (const key of ["ide"]) {
      expect(all[key], key).toBeDefined();
      for (const list of Object.values<any>(all[key].lists)) {
        expect(list.ceiling).toBeGreaterThanOrEqual(list.tokens);
        expect(Object.keys(list.tools).length).toBeGreaterThan(0);
      }
    }
  });
});
