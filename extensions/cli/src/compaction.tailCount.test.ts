import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem } from "core/index.js";
import { describe, expect, it, vi } from "vitest";

import { summaryItem, tailStart } from "./compaction.js";

const counted = vi.hoisted(() => new Set<unknown>());
vi.mock("./util/tokenizer.js", async (original) => {
  const real = await original<typeof import("./util/tokenizer.js")>();
  return {
    ...real,
    countChatHistoryItemTokens: (item: ChatHistoryItem, model: ModelConfig) => {
      counted.add(item.message.content);
      return real.countChatHistoryItemTokens(item, model);
    },
  };
});

const item = (role: "user" | "assistant", content: string): ChatHistoryItem =>
  ({ message: { role, content }, contextItems: [] }) as ChatHistoryItem;

describe("a compacted session is measured from its newest summary", () => {
  it("the turns before the summary are not counted again", () => {
    const history: ChatHistoryItem[] = [];
    for (let i = 0; i < 50; i++) {
      history.push(item("user", `old ${i}`), item("assistant", `answer ${i}`));
    }
    history.push(summaryItem("SUMMARY", history.length + 1));
    history.push(item("user", "new 0"), item("assistant", "new answer"));
    counted.clear();
    tailStart(history, {
      name: "m",
      provider: "openai",
      model: "gpt-4",
    } as ModelConfig);
    expect([...counted].some((c) => String(c).startsWith("old "))).toBe(false);
    expect(counted.has("new 0")).toBe(true);
  });
});
