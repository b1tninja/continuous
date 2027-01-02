import { describe, expect, it } from "vitest";
import type { ChatHistoryItem } from "..";
import {
  COMPACTION_THRESHOLDS,
  isCompactionPlan,
  planCompaction,
} from "./compactionPlan";
import {
  captureSpan,
  continuedPast,
  continueKey,
  freshPlan,
  planAtBoundary,
  spanChange,
  splitsToolCall,
} from "./compactionSpan";

const user = (content: string, extra: Partial<ChatHistoryItem> = {}) =>
  ({
    message: { role: "user", content },
    contextItems: [],
    ...extra,
  }) as ChatHistoryItem;
const reply = (content: string, extra: Partial<ChatHistoryItem> = {}) =>
  ({
    message: { role: "assistant", content },
    contextItems: [],
    ...extra,
  }) as ChatHistoryItem;
const call = (id: string): ChatHistoryItem => ({
  message: {
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id,
        type: "function",
        function: { name: "read_file", arguments: "{}" },
      },
    ],
  },
  contextItems: [],
});
const result = (id: string, content = "out"): ChatHistoryItem => ({
  message: { role: "tool", content, toolCallId: id },
  contextItems: [],
});

const base = () => [user("a"), reply("b"), user("c"), reply("d")];

describe("spanChange", () => {
  it("ignores what happens after the span", () => {
    const span = captureSpan(base(), 2);
    expect(span).toMatchObject({ start: 0, end: 2 });
    expect(spanChange(base(), span)).toBeUndefined();
    expect(spanChange([...base(), user("e")], span)).toBeUndefined();
    expect(
      spanChange([user("a"), reply("b"), user("edited")], span),
    ).toBeUndefined();
    expect(spanChange(base().slice(0, 2), span)).toBeUndefined();
  });

  it("ignores ids, usage, metadata and reasoning", () => {
    const think = (content: string): ChatHistoryItem => ({
      message: { role: "thinking", content },
      contextItems: [],
    });
    const span = captureSpan([user("a"), think("hm"), reply("b")], 3);
    const noisy = [
      {
        ...user("a"),
        message: { role: "user", content: "a", id: "x", metadata: { k: 1 } },
      },
      think("other"),
      {
        ...reply("b"),
        createdAt: 5,
        message: {
          role: "assistant",
          content: "b",
          usage: { promptTokens: 1, completionTokens: 1 },
        },
      },
    ] as ChatHistoryItem[];
    expect(spanChange(noisy, span)).toBeUndefined();
  });

  it("sees an edit, a removal and a cut inside the span", () => {
    const span = captureSpan(base(), 2);
    expect(spanChange([user("A"), ...base().slice(1)], span)).toBe("edited");
    expect(
      spanChange(
        [user("a", { removedByUser: { turn: true } }), ...base().slice(1)],
        span,
      ),
    ).toBe("edited");
    expect(spanChange(base().slice(0, 1), span)).toBe("shortened");
  });

  it("sees another summary, and a change to the one before", () => {
    const h = [
      user("a"),
      reply("b", { conversationSummary: "S1" }),
      user("c"),
      reply("d"),
      user("e"),
    ];
    const span = captureSpan(h, 4);
    expect(span.start).toBe(2);
    const withSummary = (i: number, s?: string) =>
      h.map((item, k) =>
        k === i ? { ...item, conversationSummary: s } : item,
      );
    expect(spanChange(withSummary(1, undefined), span)).toBe("compacted");
    expect(spanChange(withSummary(1, "S9"), span)).toBe("edited");
    expect(spanChange(withSummary(4, "S2"), span)).toBe("compacted");
    expect(
      spanChange(withSummary(4, "S2"), span, { newest: false }),
    ).toBeUndefined();
    expect(spanChange(withSummary(3, "S2"), span)).toBe("edited");
  });

  it("sees a late tool result that reaches back across the boundary", () => {
    const h = [user("a"), call("c1"), user("b")];
    const span = captureSpan(h, 2);
    expect(spanChange([...h, result("c1")], span)).toBe("split");
    expect(splitsToolCall([...h, call("c1"), result("c1")], 0, 2)).toBe(false);
  });

  it("gives the same answer for frozen store items", () => {
    const h = base().map((item) => Object.freeze(item));
    const span = captureSpan(h, 2);
    expect(span).toEqual(captureSpan(base(), 2));
    expect(spanChange(h, span)).toBeUndefined();
  });
});

describe("plans at a given boundary", () => {
  const history = Array.from({ length: 10 }, (_, i) =>
    i % 2 ? reply(`r${i}`) : user(`u${i}`),
  );
  const input = {
    history,
    itemTokens: history.map(() => 1000),
    headTokens: 0,
    window: 100_000,
    thresholds: COMPACTION_THRESHOLDS.local,
    modelKey: "m",
  };

  it("sizes a fixed boundary under the threshold", () => {
    expect(isCompactionPlan(planCompaction(input))).toBe(false);
    const plan = planAtBoundary(input, 4)!;
    expect(plan.spanEnd).toBe(4);
    expect(plan.tokens).toEqual({
      head: 0,
      span: 4000,
      tail: 6000,
      total: 10000,
    });
  });

  it("has the id the planner gives the same boundary", () => {
    const big = { ...input, window: 12_000 };
    const planned = planCompaction(big);
    if (!isCompactionPlan(planned)) throw new Error("no plan");
    expect(planAtBoundary(big, planned.spanEnd)?.id).toBe(planned.id);
    expect(freshPlan(big)?.id).toBe(planned.id);
  });

  it("refuses what is not a boundary", () => {
    expect(planAtBoundary(input, 0)).toBeUndefined();
    expect(planAtBoundary(input, 3)).toBeUndefined();
    expect(planAtBoundary(input, 10)).toBeUndefined();
  });

  it("Continue anyway holds for the same stretch", () => {
    const a = planAtBoundary(input, 4)!;
    const b = planAtBoundary(input, 6)!;
    expect(continuedPast(undefined, a)).toBe(false);
    expect(continuedPast(a.id, b)).toBe(true);
    expect(continuedPast("other", a)).toBe(false);
    expect(continuedPast("other", { id: "other", spanStart: 0 })).toBe(true);
    const later = history.map((item, i) =>
      i === 3 ? { ...item, conversationSummary: "S" } : item,
    );
    const c = planAtBoundary({ ...input, history: later }, 6)!;
    expect(continuedPast(a.id, c)).toBe(false);
    expect(continueKey(a, history)).toBe(a.id);
    expect(continuedPast(continueKey(a, later), c)).toBe(true);
  });
});
