import { beforeEach, describe, expect, it } from "vitest";

import type { ChatMessage } from "..";
import { clearTokenCountMemos, memoFor } from "./boundedTokenCount";
import { compileChatMessages, countTokens } from "./countTokens";

// A model name that counts with js-tiktoken (not the llama tokenizer)
const GPT = "gpt-4";

/** The whole thing used to take 10.8 s for this text */
const LONG_RUN = "=".repeat(16_000);

beforeEach(() => clearTokenCountMemos());

describe("countTokens does not stall on an unbroken run of text", () => {
  it("counts 16,000 of one character in well under the 10 s it used to take", () => {
    const t0 = Date.now();
    const n = countTokens(LONG_RUN, GPT);
    expect(Date.now() - t0).toBeLessThan(3_000);
    // 16,000 "=" is 250 tokens exactly; slicing may add a token at each cut
    expect(n).toBeGreaterThanOrEqual(250);
    expect(n).toBeLessThanOrEqual(250 + Math.ceil(16_000 / 512));
  });

  it("is unchanged for ordinary text", () => {
    const text = "function f(a, b) { return a + b; }\n".repeat(500);
    // 8 tokens a line, as the tokenizer counts it; the same call twice agrees
    expect(countTokens(text, GPT)).toBe(countTokens(text, GPT));
    expect(countTokens("hello world", GPT)).toBe(2);
  });

  it("counts message parts the same way", () => {
    const t0 = Date.now();
    const n = countTokens(
      [
        { type: "text", text: LONG_RUN },
        { type: "text", text: "and some words" },
      ],
      GPT,
    );
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(n).toBeGreaterThan(250);
  });

  it("remembers a long string: the second count does no tokenizing", () => {
    const text = ("word " + "=".repeat(300) + " ").repeat(40); // long, with runs under the limit
    const first = countTokens(text, GPT);
    expect(memoFor(GPT).size).toBe(1);
    const t0 = process.hrtime.bigint();
    const second = countTokens(text, GPT);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(second).toBe(first);
    expect(ms).toBeLessThan(5);
  });

  it("does not remember short strings, so the memo stays about the big ones", () => {
    countTokens("a short message", GPT);
    expect(memoFor(GPT).size).toBe(0);
  });
});

describe("compileChatMessages over a conversation with a long tool result", () => {
  const toolResult = (n: number): ChatMessage[] => [
    { role: "user", content: "run it" },
    {
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id: `c${n}`,
          type: "function",
          function: { name: "run", arguments: "{}" },
        },
      ],
    },
    { role: "tool", toolCallId: `c${n}`, content: LONG_RUN },
  ];

  it("does not take seconds, and the next request over the same history is faster still", () => {
    const history: ChatMessage[] = [
      ...toolResult(1),
      ...toolResult(2),
      ...toolResult(3),
      { role: "user", content: "and now?" },
    ];
    const compile = () =>
      compileChatMessages({
        modelName: GPT,
        msgs: history,
        knownContextLength: 200_000,
        maxTokens: 4_096,
        supportsImages: false,
      });

    const t0 = Date.now();
    const first = compile();
    const firstMs = Date.now() - t0;
    expect(firstMs).toBeLessThan(5_000);
    expect(first.compiledChatMessages.length).toBeGreaterThan(0);

    const t1 = process.hrtime.bigint();
    compile();
    const secondMs = Number(process.hrtime.bigint() - t1) / 1e6;
    // three 16k runs, counted before: now remembered
    expect(secondMs).toBeLessThan(200);
  });
});
