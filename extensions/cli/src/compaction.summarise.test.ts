import { ModelConfig } from "@continuedev/config-yaml";
import { BaseLlmApi } from "@continuedev/openai-adapters";
import type { ChatHistoryItem } from "core/index.js";
import { convertToUnifiedHistory } from "core/util/messageConversion.js";
import { describe, expect, it, vi } from "vitest";

import { compactChatHistory, compactionSpan } from "./compaction.js";
import { streamChatResponse } from "./stream/streamChatResponse.js";

vi.mock("./stream/streamChatResponse.js", () => ({
  streamChatResponse: vi.fn(),
}));

const model = {
  name: "small",
  provider: "openai",
  model: "small",
  defaultCompletionOptions: { contextLength: 16_000, maxTokens: 1_000 },
} as ModelConfig;

/** A fake model that answers with every topic marker it was shown. */
function echo(prompts: string[]) {
  vi.mocked(streamChatResponse).mockImplementation(
    async (history, _m, _a, _c, callbacks) => {
      const prompt = history[history.length - 1].message.content as string;
      prompts.push(prompt);
      const markers = [...new Set(prompt.match(/TOPIC-\d+|OLD-\d+/g) ?? [])];
      const text = markers.join(" ");
      callbacks?.onContent?.(text);
      return text;
    },
  );
}

describe("CLI compaction summarises everything since the checkpoint", () => {
  it("sends every topic of a long history to the model, in parts, instead of pruning the newest", async () => {
    const turns: { role: "user" | "assistant"; content: string }[] = [];
    for (let t = 0; t < 60; t++) {
      turns.push({ role: "user", content: `Work on TOPIC-${t}` });
      turns.push({
        role: "assistant",
        content: `TOPIC-${t} done. ${"detail ".repeat(300)}`,
      });
    }
    const history = convertToUnifiedHistory([
      { role: "system", content: "System" },
      ...turns,
    ]);
    const prompts: string[] = [];
    echo(prompts);

    const result = await compactChatHistory(history, model, {} as BaseLlmApi);

    expect(prompts.length).toBeGreaterThan(2);
    const seen = prompts.join("\n");
    for (let t = 0; t < 60; t++) {
      expect(seen).toContain(`TOPIC-${t}`);
      expect(result.compactionContent).toContain(`TOPIC-${t}`);
    }
    expect(result.compactionContent).toMatch(/in \d+ parts, then merged/);
  });

  it("a second compaction summarises only what came after the first, and carries the first forward", async () => {
    const summaryItem: ChatHistoryItem = {
      message: { role: "assistant", content: "OLD-1 summary" },
      contextItems: [],
      conversationSummary: "OLD-1 summary",
    };
    const history: ChatHistoryItem[] = [
      { message: { role: "system", content: "System" }, contextItems: [] },
      summaryItem,
      ...convertToUnifiedHistory([
        { role: "user", content: "now TOPIC-7" },
        { role: "assistant", content: "ok" },
      ]),
    ];
    const span = compactionSpan(history);
    expect(span.previousSummary).toBe("OLD-1 summary");
    expect(span.messages.map((m) => m.content)).toEqual(["now TOPIC-7", "ok"]);

    const prompts: string[] = [];
    echo(prompts);
    const result = await compactChatHistory(history, model, {} as BaseLlmApi);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("<previous_summary>\nOLD-1 summary");
    expect(result.compactionContent).toContain("OLD-1");
    expect(result.compactionContent).toContain("TOPIC-7");
  });
});
