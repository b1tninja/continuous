import type { ModelDescription } from "core";
import { minCacheableTokens } from "core/llm/utils/cacheMinimums";
import { describe, expect, it } from "vitest";
import type { CacheLedgerEntry } from "./cacheLedger";
import { entry, MODEL } from "./cacheLedger.testUtils";
import { cacheTips, SILENT_CACHE_TIP_MIN } from "./cacheTips";

const sonnet: ModelDescription = {
  title: "Sonnet",
  provider: "anthropic",
  model: MODEL,
  underlyingProviderName: "anthropic",
};
const MIN_TOKENS = minCacheableTokens(MODEL, "anthropic")!;

const tip = (m: ModelDescription, ledger: CacheLedgerEntry[]) =>
  cacheTips(m, "5m", ledger).find((t) => t.id === "cache-not-reported");

const silent = (over: Partial<CacheLedgerEntry> = {}) =>
  entry({ uncached: MIN_TOKENS + 500, ...over });
const run = (n: number, over: Partial<CacheLedgerEntry> = {}) =>
  Array.from({ length: n }, () => silent(over));

describe("tip: the endpoint is not reporting cache use", () => {
  it("has a minimum to test against", () => {
    expect(MIN_TOKENS).toBeGreaterThan(0);
  });

  it("appears after the threshold of silent requests above the minimum", () => {
    const t = tip(sonnet, run(SILENT_CACHE_TIP_MIN));
    expect(t?.severity).toBe("info");
    expect(t?.body).toContain(MIN_TOKENS.toLocaleString("en-US"));
    expect(t?.body).toContain("may be dropping the markers");
  });

  it("looks only at the most recent requests", () => {
    const ledger = [
      entry({ read: 5_000, uncached: MIN_TOKENS }),
      ...run(SILENT_CACHE_TIP_MIN),
    ];
    expect(tip(sonnet, ledger)).toBeDefined();
  });

  it("is quiet below the threshold", () => {
    expect(tip(sonnet, run(SILENT_CACHE_TIP_MIN - 1))).toBeUndefined();
  });

  it("is quiet when one recent request read from the cache", () => {
    const ledger = [...run(SILENT_CACHE_TIP_MIN - 1), silent({ read: 10 })];
    expect(tip(sonnet, ledger)).toBeUndefined();
  });

  it("is quiet when one recent request wrote to the cache", () => {
    expect(tip(sonnet, [...run(2), silent({ write5m: 10 })])).toBeUndefined();
    expect(tip(sonnet, [...run(2), silent({ write1h: 10 })])).toBeUndefined();
  });

  it("is quiet when a prompt was below the minimum", () => {
    const small = entry({ uncached: MIN_TOKENS - 1 });
    expect(tip(sonnet, [...run(2), small])).toBeUndefined();
  });

  it("is quiet when a request sent no markers", () => {
    expect(
      tip(sonnet, [...run(2), silent({ cachingOn: false })]),
    ).toBeUndefined();
  });

  it("claims nothing for a model the table does not list", () => {
    const unknown: ModelDescription = {
      ...sonnet,
      model: "some-local-model",
      provider: "ollama",
    };
    expect(tip(unknown, run(SILENT_CACHE_TIP_MIN + 2))).toBeUndefined();
  });
});
