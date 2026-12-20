import { beforeEach, describe, expect, it, vi } from "vitest";

// The provider's HTTP calls and its event stream, faked: no request leaves
// the machine. Each answer is taken from `answers` in turn.
const fake = vi.hoisted(() => ({
  answers: [] as (() => Response)[],
  bodies: [] as string[],
  events: [] as any[],
}));
vi.mock("@continuedev/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@continuedev/fetch")>()),
  fetchwithRequestOptions: async (_url: URL, init: any) => {
    fake.bodies.push(String(init?.body ?? ""));
    const next = fake.answers.shift();
    if (!next) throw new Error("no answer left in the fake");
    return next();
  },
  streamSse: async function* () {
    for (const e of fake.events) yield e;
  },
}));

import type { ChatMessage, PromptLog, RetryNotice } from "../index.js";
import Anthropic from "./llms/Anthropic.js";
import {
  reportRetry,
  retryNoticeMessage,
  retryReasonOf,
  withRetryNotices,
} from "./retryNotice.js";

const rateLimited = (retryAfter: string) => () =>
  new Response(
    JSON.stringify({
      type: "error",
      error: {
        type: "rate_limit_error",
        message: "req_011CSecret sk-ant-api03-SECRET exceeded",
      },
    }),
    {
      status: 429,
      statusText: "Too Many Requests",
      headers: { "retry-after": retryAfter },
    },
  );
const ok = () => new Response("", { status: 200 });

const reply = [
  { type: "message_start", message: { usage: { input_tokens: 5 } } },
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Done." },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "message_delta",
    delta: { stop_reason: "end_turn" },
    usage: { output_tokens: 3 },
  },
  { type: "message_stop" },
];

async function run(): Promise<{
  out: ChatMessage[];
  log?: PromptLog;
  error?: Error;
}> {
  const llm = new Anthropic({ apiKey: "k", model: "claude-opus-5-5" } as any);
  const out: ChatMessage[] = [];
  const gen = llm.streamChat(
    [{ role: "user", content: "hello" }],
    new AbortController().signal,
  );
  try {
    let next = await gen.next();
    while (!next.done) {
      out.push(next.value);
      next = await gen.next();
    }
    return { out, log: next.value };
  } catch (error) {
    return { out, error: error as Error };
  }
}

const notices = (out: ChatMessage[]) =>
  out
    .filter((m) => m.role === "assistant" && m.retryNotice)
    .map((m) => (m as { retryNotice: RetryNotice | "end" }).retryNotice);

beforeEach(() => {
  fake.answers = [];
  fake.bodies = [];
  fake.events = reply;
});

describe("retry notices on a rate limited request (429, faked)", () => {
  it("says which try comes next, of how many, the wait and a fixed reason, then clears when the next try streams", async () => {
    fake.answers = [rateLimited("0.02"), rateLimited("0.03"), ok];
    const { out, log, error } = await run();
    expect(error).toBeUndefined();

    expect(notices(out)).toEqual([
      { attempt: 2, of: 5, waitMs: 20, reason: "rate limited" },
      { attempt: 3, of: 5, waitMs: 30, reason: "rate limited" },
      "end",
    ]);
    // The notices are empty messages, ahead of the reply, ended before it
    const firstText = out.findIndex((m) => m.content === "Done.");
    const end = out.findIndex(
      (m) => m.role === "assistant" && m.retryNotice === "end",
    );
    expect(end).toBeGreaterThan(-1);
    expect(end).toBeLessThan(firstText);
    for (const m of out.filter((m) => m.role === "assistant" && m.retryNotice))
      expect(m.content).toBe("");

    // The provider's words (request id, key) are never in a notice
    expect(JSON.stringify(notices(out))).not.toMatch(/req_|sk-ant|SECRET/);

    // Each try sent the same request, with nothing of the notices in it
    expect(fake.bodies).toHaveLength(3);
    expect(new Set(fake.bodies).size).toBe(1);
    expect(fake.bodies[0]).not.toContain("retryNotice");
    // The prompt log (what was asked and answered) has none of them either
    expect(JSON.stringify(log)).not.toContain("retryNotice");
    expect(log?.completion).not.toMatch(/retry/i);
  });

  it("a request that succeeds at once has no notice", async () => {
    fake.answers = [ok];
    const { out } = await run();
    expect(notices(out)).toEqual([]);
  });

  it("when every try is refused, the error says how many were made and the last status", async () => {
    fake.answers = Array.from({ length: 5 }, () => rateLimited("0.01"));
    const { out, error } = await run();
    expect(notices(out)).toEqual(
      [2, 3, 4, 5].map((attempt) => ({
        attempt,
        of: 5,
        waitMs: 10,
        reason: "rate limited",
      })),
    );
    expect(error?.message).toMatch(
      /^Gave up after 5 attempts with 0 s of waits between them \(last answer HTTP 429\): HTTP 429 Too Many Requests/,
    );
    expect(error?.message).not.toMatch(/try again|resubmit/i);
  });

  it("a Retry-After longer than Continuous waits is reported at once, with the tries made", async () => {
    fake.answers = [rateLimited("3600")];
    const { out, error } = await run();
    expect(notices(out)).toEqual([]);
    expect(error?.message).toMatch(/asked to wait 3600 s/);
    expect(error?.message).toContain("1 attempt made");
  });
});

describe("retryReasonOf", () => {
  it("gives a fixed label, never the provider's text", () => {
    const withStatus = (status: number, message = "x") =>
      Object.assign(new Error(message), { status });
    expect(retryReasonOf(withStatus(429, "req_1 sk-1"))).toBe("rate limited");
    expect(retryReasonOf(new Error("Too Many Requests"))).toBe("rate limited");
    expect(retryReasonOf(withStatus(529))).toBe("server overloaded");
    expect(retryReasonOf(withStatus(503))).toBe("server overloaded");
    expect(
      retryReasonOf(new Error("Error streaming response: overloaded_error")),
    ).toBe("server overloaded");
    expect(
      retryReasonOf(Object.assign(new Error("read"), { code: "ECONNRESET" })),
    ).toBe("connection lost");
    expect(
      retryReasonOf(new Error("Error streaming response: api_error")),
    ).toBe("server error");
  });
});

describe("withRetryNotices", () => {
  const notice = (attempt: number): RetryNotice => ({
    attempt,
    of: 3,
    waitMs: 5,
    reason: "connection lost",
  });

  it("hands a retry reported deep inside the stream over while the stream still waits", async () => {
    async function* source(): AsyncGenerator<unknown> {
      await new Promise((r) => setTimeout(r, 1));
      reportRetry(notice(2));
      await new Promise((r) => setTimeout(r, 5));
      yield "a";
      yield "b";
    }
    const seen: unknown[] = [];
    for await (const item of withRetryNotices(source, retryNoticeMessage)) {
      seen.push(item);
    }
    expect(seen).toEqual([
      retryNoticeMessage(notice(2)),
      retryNoticeMessage("end"),
      "a",
      "b",
    ]);
  });

  it("reports to the stream it belongs to only", async () => {
    const slow = async function* () {
      await new Promise((r) => setTimeout(r, 1));
      reportRetry(notice(2));
      await new Promise((r) => setTimeout(r, 5));
      yield "slow";
    };
    const quiet = async function* () {
      await new Promise((r) => setTimeout(r, 3));
      yield "quiet";
    };
    const collect = async (s: () => AsyncIterable<unknown>) => {
      const out: unknown[] = [];
      for await (const x of withRetryNotices(s, retryNoticeMessage))
        out.push(x);
      return out;
    };
    const [a, b] = await Promise.all([collect(slow), collect(quiet)]);
    expect(a).toHaveLength(3);
    expect(b).toEqual(["quiet"]);
  });

  it("passes a failure on after a notice", async () => {
    async function* source(): AsyncGenerator<unknown> {
      reportRetry(notice(2));
      await new Promise((r) => setTimeout(r, 2));
      throw new Error("gave up");
    }
    const seen: unknown[] = [];
    await expect(async () => {
      for await (const x of withRetryNotices(source, retryNoticeMessage))
        seen.push(x);
    }).rejects.toThrow("gave up");
    expect(seen).toEqual([retryNoticeMessage(notice(2))]);
  });

  it("outside a stream, a retry reports to nobody", () => {
    expect(() => reportRetry(notice(2))).not.toThrow();
  });
});
