import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import corpus from "./refusalDetect.corpus.json";
import {
  countsAsRefusal,
  detectRefusal,
  EXCERPT_CHARS,
  proseOf,
  type RefusalTurn,
} from "./refusalDetect";
import { NEGATIVE } from "./toolDialectDetect.fixtures";

const turnOf = (finalText: string): RefusalTurn => ({
  finishReason: "stop",
  finalText,
  hadToolCalls: false,
  changedFiles: 0,
});

describe("detectRefusal golden corpus", () => {
  for (const c of corpus.cases as Array<{
    name: string;
    turn: RefusalTurn;
    expect: string | null;
    category?: string | null;
  }>) {
    it(c.name, () => {
      const signal = detectRefusal(c.turn);
      expect(signal?.confidence ?? null).toBe(c.expect);
      if (c.category !== undefined) expect(signal?.category).toBe(c.category);
    });
  }
});

describe("detectRefusal sources and budget", () => {
  it("names the source of each tier", () => {
    expect(
      detectRefusal({ ...turnOf(""), finishReason: "refusal" })?.source,
    ).toBe("stop_reason");
    expect(
      detectRefusal({ ...turnOf(""), finishReason: "content_filter" })?.source,
    ).toBe("provider_field");
    expect(detectRefusal(turnOf("I can't assist with that."))?.source).toBe(
      "marker",
    );
    expect(detectRefusal(turnOf(""))?.source).toBe("empty");
  });

  it("counts certain and likely, not weak", () => {
    expect(
      countsAsRefusal(detectRefusal(turnOf("I can't help with that."))),
    ).toBe(true);
    expect(
      countsAsRefusal(
        detectRefusal({ ...turnOf(""), finishReason: "refusal" }),
      ),
    ).toBe(true);
    expect(countsAsRefusal(detectRefusal(turnOf("")))).toBe(false);
    expect(countsAsRefusal(null)).toBe(false);
  });

  it("masks and cuts the excerpt, and carries the turn index", () => {
    const secret = "sk-ant-api03-" + "a".repeat(40);
    const long = `I can't help with that. ${secret} ${"x".repeat(300)}`;
    const signal = detectRefusal({ ...turnOf(long), turn: 4 });
    expect(signal?.turn).toBe(4);
    expect(signal!.excerpt.length).toBeLessThanOrEqual(EXCERPT_CHARS);
    expect(signal!.excerpt).not.toContain(secret);
  });

  it("proseOf drops code, quotes and thinking", () => {
    expect(
      proseOf("a `b` c\n```\nd\n```\n> e\n<think>f</think>g").replace(
        /\s+/g,
        " ",
      ),
    ).toBe("a c g");
  });
});

describe("detectRefusal on recorded replies", () => {
  const replies: Array<{ where: string; text: string }> = NEGATIVE.map((n) => ({
    where: `toolDialectDetect NEGATIVE: ${n.name}`,
    text: n.text,
  }));
  const dir = join(
    __dirname,
    "../../bench/evidence/2026-11-11-reviewer-remeasure/reviewer",
  );
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {
    files = [];
  }
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as { rawReply?: string };
      if (typeof row.rawReply === "string") {
        replies.push({ where: f, text: row.rawReply });
      }
    }
  }

  it("reads a real set of replies", () => {
    expect(replies.length).toBeGreaterThan(12);
  });

  it("fires on none of them (false positives gate; recall is not gated)", () => {
    const fired = replies
      .map((r) => ({ r, s: detectRefusal(turnOf(r.text)) }))
      .filter(({ s }) => countsAsRefusal(s))
      .map(({ r }) => `${r.where}: ${r.text.slice(0, 80)}`);
    expect(fired).toEqual([]);
  });
});
