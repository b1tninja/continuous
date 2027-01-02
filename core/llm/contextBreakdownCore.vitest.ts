import { describe, expect, it } from "vitest";
import type { ChatHistoryItem } from "..";
import {
  computeContextBreakdownWith,
  type CountedContextItem,
  estimateTextTokens,
} from "./contextBreakdownCore";
import { makeSegment } from "./promptSegments";

const call = (id: string, name: string) => ({
  id,
  type: "function" as const,
  function: { name, arguments: '{"command":"secret-arg"}' },
});

const file = {
  id: { providerTitle: "file", itemId: "a" },
  name: "a.ts",
  description: "a.ts",
  content: "x".repeat(400),
};

const history = [
  { message: { role: "user", content: "before" }, contextItems: [] },
  {
    message: { role: "user", content: "summary" },
    contextItems: [],
    conversationSummary: "summary",
  },
  {
    message: { role: "user", content: "a".repeat(40) },
    contextItems: [file],
  },
  {
    message: { role: "assistant", content: "", toolCalls: [call("1", "Bash")] },
    contextItems: [],
    toolCallStates: [
      {
        toolCallId: "1",
        toolCall: call("1", "Bash"),
        status: "done",
        parsedArgs: {},
        output: [{ name: "r", description: "r", content: "o".repeat(80) }],
      },
    ],
  },
  { message: { role: "user", content: "again" }, contextItems: [file] },
] as ChatHistoryItem[];

const segments = [
  makeSegment({
    id: "preamble",
    source: "builtin",
    stability: "static",
    region: "system",
    text: "s".repeat(400),
  }),
];

function itemsOf(reportedTokens?: number) {
  let items: CountedContextItem[] = [];
  const breakdown = computeContextBreakdownWith(
    { segments, history, reportedTokens },
    estimateTextTokens,
    { onItems: (i) => (items = i), terminalTools: ["Bash"], asSent: true },
  );
  return { items, breakdown };
}

describe("computeContextBreakdownWith", () => {
  it("hands over every counted item with its place and tool, and no text", () => {
    const { items, breakdown } = itemsOf();
    expect(items.reduce((n, i) => n + i.tokens, 0)).toBe(
      breakdown.estimatedTokens,
    );
    expect(items[0]).toEqual({
      category: "system",
      tokens: 100,
      segment: "preamble",
    });
    expect(items).toContainEqual({
      category: "terminal",
      tokens: 20,
      index: 3,
      tool: "Bash",
    });
    expect(items.find((i) => i.category === "toolCalls")?.tool).toBe("Bash");
    expect(JSON.stringify(items)).not.toContain("secret-arg");
  });

  it("scales the items as it scales the categories", () => {
    const plain = itemsOf().breakdown.estimatedTokens;
    const { items } = itemsOf(plain * 2);
    expect(items[0].tokens).toBe(200);
  });

  it("counts a repeated attachment in full only when the history is as sent", () => {
    const context = (asSent: boolean) =>
      computeContextBreakdownWith(
        { segments: [], history },
        estimateTextTokens,
        { asSent },
      ).categories.find((c) => c.key === "context")!.tokens;
    expect(context(true)).toBe(202);
    expect(context(false)).toBeLessThan(202);
  });

  it("keeps the indexes of the given history past a removed turn", () => {
    let items: CountedContextItem[] = [];
    computeContextBreakdownWith(
      {
        segments: [],
        history: [
          {
            message: { role: "user", content: "gone" },
            contextItems: [],
            removedByUser: { turn: true },
          },
          { message: { role: "user", content: "kept" }, contextItems: [] },
        ],
      },
      estimateTextTokens,
      { onItems: (i) => (items = i) },
    );
    expect(items).toEqual([{ category: "user", tokens: 1, index: 1 }]);
  });
});
