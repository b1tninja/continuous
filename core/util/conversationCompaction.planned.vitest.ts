import { describe, expect, it, vi } from "vitest";
import type { ChatHistoryItem, Session } from "..";
import {
  compactConversation,
  summarizeConversation,
  summarySpan,
} from "./conversationCompaction";

/** Planned compaction (C105): a summary made ahead, then saved as it is. */

function history(): ChatHistoryItem[] {
  return [
    { message: { role: "user", content: "start" }, contextItems: [] },
    {
      message: { role: "assistant", content: "first reply" },
      contextItems: [],
    },
    { message: { role: "user", content: "more" }, contextItems: [] },
    { message: { role: "assistant", content: "latest" }, contextItems: [] },
  ];
}

function session(): Session {
  return {
    sessionId: "s1",
    title: "t",
    workspaceDirectory: "",
    history: history(),
  };
}

describe("planned compaction in core", () => {
  it("saves a prepared summary without asking the model, keeping every message", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    const currentModel = { chat: vi.fn() } as any;

    await compactConversation({
      sessionId: "s1",
      index: 1,
      historyManager,
      currentModel,
      summary: "prepared",
    });

    expect(currentModel.chat).not.toHaveBeenCalled();
    const saved = historyManager.save.mock.calls[0][0] as Session;
    expect(saved.history).toHaveLength(4);
    expect(saved.history[1].conversationSummary).toBe("prepared");
    expect(saved.history.map((h) => h.message.content)).toEqual(
      history().map((h) => h.message.content),
    );
  });

  it("refuses an index the saved session does not have", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    await expect(
      compactConversation({
        sessionId: "s1",
        index: 9,
        historyManager,
        currentModel: { chat: vi.fn() } as any,
        summary: "prepared",
      }),
    ).rejects.toThrow("No message 9");
    expect(historyManager.save).not.toHaveBeenCalled();
  });

  it("summarizeConversation returns the summary, saves nothing, and passes the signal", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    const chat = vi.fn(async () => ({
      role: "assistant",
      content: "the summary",
    }));
    const controller = new AbortController();

    const summary = await summarizeConversation({
      sessionId: "s1",
      index: 1,
      historyManager,
      currentModel: { chat } as any,
      signal: controller.signal,
    });

    expect(summary.startsWith("the summary")).toBe(true);
    expect(historyManager.save).not.toHaveBeenCalled();
    const [messages, signal] = chat.mock.calls[0] as unknown as [
      { role: string; content: string }[],
      AbortSignal,
    ];
    expect(signal).toBe(controller.signal);
    // Only the span is sent, as one transcript: items 0 and 1
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain("#1 USER:\nstart");
    expect(messages[0].content).toContain("#2 ASSISTANT:\nfirst reply");
    expect(messages[0].content).not.toContain("latest");
  });

  it("with a conversation prefix, keeps its system message and tools as the head, not its history", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    const chat = vi.fn(async () => ({ role: "assistant", content: "s" }));
    const prefix = [
      { role: "system" as const, content: "sys" },
      ...history().map((h) => h.message),
    ];
    const tools = [{ function: { name: "read_file" } }] as any;
    await summarizeConversation({
      sessionId: "s1",
      index: 1,
      historyManager,
      currentModel: { chat } as any,
      conversationPrefix: { messages: prefix, options: { tools } },
    });
    const [messages, , options] = chat.mock.calls[0] as unknown as [
      { role: string; content: string }[],
      AbortSignal,
      any,
    ];
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: "system", content: "sys" });
    expect(messages[1].content).not.toContain("latest");
    expect(options.tools).toBe(tools);
    expect(options.reasoning).toBe(false);
    expect(options.maxTokens).toBeGreaterThanOrEqual(256);
  });

  it("keeps reasoning out of the summary when the model streams it", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    async function* streamChat() {
      yield { role: "thinking", content: "We need produce a summary" };
      yield { role: "assistant", content: "## Goals and requests\nok" };
    }
    const summary = await summarizeConversation({
      sessionId: "s1",
      index: 3,
      historyManager,
      currentModel: { streamChat, chat: vi.fn() } as any,
    });
    expect(summary).toContain("## Goals and requests");
    expect(summary).not.toContain("We need produce");
  });

  it("an aborted summary request rejects", async () => {
    const historyManager = { load: vi.fn(session), save: vi.fn() } as any;
    const controller = new AbortController();
    const chat = vi.fn(
      (_m: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const pending = summarizeConversation({
      sessionId: "s1",
      index: 1,
      historyManager,
      currentModel: { chat } as any,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toThrow("aborted");
    expect(historyManager.save).not.toHaveBeenCalled();
  });
});

describe("summarySpan", () => {
  it("starts after the newest summary and carries it as the previous summary", () => {
    const h: ChatHistoryItem[] = [
      { message: { role: "user", content: "old" }, contextItems: [] },
      {
        message: { role: "assistant", content: "old answer" },
        contextItems: [],
        conversationSummary: "SUMMARY-1",
      },
      {
        message: { role: "user", content: "new" },
        contextItems: [
          { name: "a.ts", description: "", content: "ATTACHED", id: {} as any },
        ],
      },
      { message: { role: "thinking", content: "hmm" }, contextItems: [] },
      {
        message: {
          role: "assistant",
          content: "",
          toolCalls: [
            {
              id: "c1",
              type: "function",
              function: { name: "read_file", arguments: "{}" },
            },
          ],
        },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "c1",
            status: "done",
            output: [{ name: "o", description: "", content: "STATE OUTPUT" }],
          } as any,
        ],
      },
      {
        message: { role: "user", content: "gone" },
        contextItems: [],
        removedByUser: { turn: true },
      },
    ];
    const span = summarySpan(h, 5);
    expect(span.previousSummary).toBe("SUMMARY-1");
    const text = JSON.stringify(span.messages);
    expect(text).not.toContain("old answer");
    expect(text).toContain("ATTACHED");
    expect(text).toContain("STATE OUTPUT");
    expect(text).not.toContain("hmm");
    expect(text).not.toContain("gone");
    expect(span.notes).toHaveLength(2);
  });
});
