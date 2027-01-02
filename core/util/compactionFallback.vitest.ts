import { describe, expect, it, vi } from "vitest";
import type { ChatMessage, Session } from "..";
import {
  clipMiddle,
  LIGHTER_RESULT_CHARS,
  lighterSpan,
  summaryRetryFor,
} from "./compactionFallback";
import { FIRST_REQUEST_QUOTE_LEAD } from "./compactionPlan";
import {
  compactConversation,
  summarizeConversation,
} from "./conversationCompaction";
import { SharedSummaries } from "./sharedSummaries";

describe("summaryRetryFor", () => {
  it.each([
    ["the model returned no summary", "lighter"],
    ["The model returned no summary", "lighter"],
    ["prompt is too long: 1000003 tokens > 1000000 maximum", "lighter"],
    ["Not enough context. This prompt does not fit", "lighter"],
    ["The part summaries are too large to merge in one request", "lighter"],
    ["something odd", "lighter"],
    ["Overloaded", "again"],
    ["429 Too Many Requests", "again"],
    ["read ECONNRESET", "again"],
    ["No chat model selected", undefined],
    ["No message 4 in this session to summarise", undefined],
    ["401 Unauthorized", undefined],
    ["connect ECONNREFUSED 127.0.0.1:8080", undefined],
  ])("%s -> %s", (reason, retry) => {
    expect(summaryRetryFor(reason)).toBe(retry);
  });
});

describe("lighterSpan", () => {
  it("keeps the start and end of a long text", () => {
    const text = `start${"m".repeat(10_000)}end`;
    const cut = clipMiddle(text, 100);
    expect(cut.startsWith("start")).toBe(true);
    expect(cut.endsWith("end")).toBe(true);
    expect(cut).toContain("characters left out");
    expect(clipMiddle("short", 100)).toBe("short");
  });

  it("does not split a surrogate pair", () => {
    const cut = clipMiddle(`a${"😀".repeat(100)}a`, 20);
    expect(cut).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(cut).not.toMatch(/(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });

  it("cuts tool results and arguments and leaves the conversation whole", () => {
    const long = "w ".repeat(LIGHTER_RESULT_CHARS);
    const messages: ChatMessage[] = [
      { role: "user", content: long },
      {
        role: "assistant",
        content: long,
        toolCalls: [
          {
            id: "1",
            type: "function",
            function: { name: "t", arguments: long },
          },
          {
            id: "2",
            type: "function",
            function: { name: "t", arguments: "{}" },
          },
        ],
      },
      { role: "tool", toolCallId: "1", content: long },
      { role: "tool", toolCallId: "2", content: "ok" },
    ];
    const out = lighterSpan(messages);
    expect(out.clipped).toBe(2);
    expect(out.messages[0]).toBe(messages[0]);
    expect(out.messages[1].content).toBe(long);
    expect(out.messages[3]).toBe(messages[3]);
  });
});

function session(): Session {
  return {
    sessionId: "s",
    title: "t",
    workspaceDirectory: "",
    history: [
      {
        message: { role: "user", content: "Port the parser." },
        contextItems: [],
      },
      {
        message: {
          role: "assistant",
          content: "",
          toolCalls: [
            {
              id: "1",
              type: "function",
              function: { name: "run", arguments: "{}" },
            },
          ],
        },
        contextItems: [],
      },
      {
        message: {
          role: "tool",
          toolCallId: "1",
          content: "line of output\n".repeat(2000),
        },
        contextItems: [],
      },
    ],
  };
}

describe("summaries in core", () => {
  it("a lighter request has no head, shorter results and says so", async () => {
    const chat = vi.fn(async (..._args: any[]) => ({
      role: "assistant",
      content: "Sum.",
    }));
    const summary = await summarizeConversation({
      sessionId: "s",
      index: 2,
      historyManager: { load: () => session(), save: vi.fn() } as any,
      currentModel: { chat, model: "gpt-4", contextLength: 100_000 } as any,
      conversationPrefix: {
        messages: [{ role: "system", content: "SYSTEM" }],
        options: {},
      },
      lighter: true,
    });
    const sent = chat.mock.calls[0][0] as ChatMessage[];
    expect(sent).toHaveLength(1);
    expect(String(sent[0].content).length).toBeLessThan(10_000);
    expect(summary).toContain("Made on a second try");
    expect(summary).toContain("1 long tool results");
  });

  it("quotes the first request on a summary made just now", async () => {
    const save = vi.fn();
    await compactConversation({
      sessionId: "s",
      index: 2,
      historyManager: { load: () => session(), save } as any,
      currentModel: { chat: vi.fn(), model: "gpt-4" } as any,
      summary: "Sum.",
      quoteFirstRequest: true,
    });
    expect(save.mock.calls[0][0].history[2].conversationSummary).toBe(
      `${FIRST_REQUEST_QUOTE_LEAD}\n\nPort the parser.\n\nSum.`,
    );
  });
});

describe("SharedSummaries", () => {
  function work() {
    const runs: { signal: AbortSignal; resolve: (s: string) => void }[] = [];
    const start = (signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        runs.push({ signal, resolve });
        signal.addEventListener("abort", () =>
          setTimeout(() => reject(new Error("aborted")), 5),
        );
      });
    return { runs, start };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const live = () => new AbortController();

  it("shares one request between callers", async () => {
    const shared = new SharedSummaries();
    const w = work();
    const a = shared.run("s", "k", live().signal, w.start);
    const b = shared.run("s", "k", live().signal, w.start);
    await tick();
    expect(w.runs).toHaveLength(1);
    w.runs[0].resolve("S");
    expect(await Promise.all([a, b])).toEqual(["S", "S"]);
  });

  it("keeps going while one caller still waits", async () => {
    const shared = new SharedSummaries();
    const w = work();
    const first = live();
    const a = shared.run("s", "k", first.signal, w.start);
    const b = shared.run("s", "k", live().signal, w.start);
    await tick();
    first.abort(new Error("stop"));
    await expect(a).rejects.toThrow("stop");
    expect(w.runs[0].signal.aborted).toBe(false);
    w.runs[0].resolve("S");
    expect(await b).toBe("S");
  });

  it("does not join a request that was stopped", async () => {
    const shared = new SharedSummaries();
    const w = work();
    const first = live();
    const a = shared.run("s", "k", first.signal, w.start);
    await tick();
    first.abort();
    const b = shared.run("s", "k", live().signal, w.start);
    await expect(a).rejects.toThrow("aborted");
    expect(w.runs).toHaveLength(2);
    // The stopped request ending does not forget the new one
    const c = shared.run("s", "k", live().signal, w.start);
    await tick();
    expect(w.runs).toHaveLength(2);
    w.runs[1].resolve("T");
    expect(await Promise.all([b, c])).toEqual(["T", "T"]);
  });

  it("refuses a caller that already stopped", async () => {
    const c = live();
    c.abort(new Error("gone"));
    await expect(
      new SharedSummaries().run("s", "k", c.signal, async () => "S"),
    ).rejects.toThrow("gone");
  });
});
