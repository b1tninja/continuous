import { describe, expect, it } from "vitest";
import type { ChatHistoryItem } from "..";
import { measureSessionMemory } from "./sessionMemoryStats";

function item(
  partial: Partial<ChatHistoryItem> & Pick<ChatHistoryItem, "message">,
) {
  return { contextItems: [], ...partial } as ChatHistoryItem;
}

describe("measureSessionMemory", () => {
  it("is all zero for an empty history", () => {
    const stats = measureSessionMemory([]);
    expect(stats.items).toBe(0);
    expect(stats.totalBytes).toBe(0);
    expect(stats.largestItem).toBeUndefined();
  });

  it("counts UTF-8 bytes, not characters", () => {
    const stats = measureSessionMemory([
      item({ message: { role: "user", content: "héllo" } }),
    ]);
    expect(stats.byCategory.userText).toBe(6);
  });

  it("splits a session by category", () => {
    const history: ChatHistoryItem[] = [
      item({
        message: {
          role: "user",
          content: [
            { type: "text", text: "look" },
            {
              type: "imageUrl",
              imageUrl: { url: "data:image/png;base64,AAAA" },
            },
          ],
        },
        contextItems: [
          {
            id: { providerTitle: "file", itemId: "a" },
            content: "file body",
            name: "a.ts",
            description: "a.ts",
          },
        ],
      }),
      item({
        message: {
          role: "assistant",
          content: "ok",
          toolCalls: [
            {
              id: "1",
              type: "function",
              function: { name: "read", arguments: '{"p":1}' },
            },
          ],
        },
        reasoning: { active: false, text: "think", startAt: 0 },
      }),
      item({
        message: { role: "tool", content: "output", toolCallId: "1" },
        toolCallStates: [
          {
            toolCallId: "1",
            status: "done",
            output: [{ content: "output", name: "r", description: "r" }],
          } as never,
        ],
      }),
    ];
    const { byCategory, items, totalBytes, largestItem } =
      measureSessionMemory(history);
    expect(items).toBe(3);
    expect(byCategory).toEqual({
      userText: 4,
      assistantText: 2,
      toolCalls: "read".length + '{"p":1}'.length,
      toolOutput: 12, // the message and the copy on the call state
      reasoning: 5,
      images: "data:image/png;base64,AAAA".length,
      contextItems: 9,
    });
    expect(totalBytes).toBe(
      Object.values(byCategory).reduce((a, b) => a + b, 0),
    );
    expect(largestItem?.index).toBe(0);
  });
});
