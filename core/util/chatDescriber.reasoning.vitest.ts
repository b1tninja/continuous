import { describe, expect, it } from "vitest";

import type { ChatMessage, LLMFullCompletionOptions } from "../index.js";
import MockLLM from "../llm/llms/Mock";
import { ChatDescriber, titleFromReply } from "./chatDescriber";

/**
 * A thinking model on a local OpenAI-compatible server named sessions with
 * its reasoning ('The user wants a title. The chat content: "Let me check
 * the'): the reasoning streamed as "thinking" messages and chat() joined them
 * into the answer, and the title's 16 tokens ran out before any answer.
 */
describe("a session title from a reasoning model", () => {
  const reasoningModel = (stream: ChatMessage[]) =>
    new MockLLM({
      model: "local-thinker",
      apiBase: "http://127.0.0.1:8088/v1",
      requestOptions: { extraBodyProperties: { chatStream: [stream] } },
    });

  it("is the answer, never the reasoning", async () => {
    const llm = reasoningModel([
      { role: "thinking", content: "The user wants a title. The chat content" },
      { role: "assistant", content: "Repository State Check" },
    ]);
    expect(await ChatDescriber.describe(llm, {}, "Let me check the repo")).toBe(
      "Repository State Check",
    );
  });

  it("is nothing when the reply ran out inside the reasoning", async () => {
    const llm = reasoningModel([
      {
        role: "thinking",
        content: "The user says \"I'll start by checking the current state",
      },
    ]);
    expect(
      await ChatDescriber.describe(llm, {}, "I'll start by checking"),
    ).toBeUndefined();
  });

  it("asks for no reasoning", async () => {
    const llm = reasoningModel([{ role: "assistant", content: "A title" }]);
    const options: LLMFullCompletionOptions = {};
    await ChatDescriber.describe(llm, options, "Fix the login bug");
    expect(options.reasoning).toBe(false);
    expect(options.maxTokens).toBe(ChatDescriber.maxTokens);
  });

  it("chat() leaves reasoning out of the answer", async () => {
    const llm = reasoningModel([
      { role: "thinking", content: "thinking..." },
      { role: "assistant", content: "answer" },
    ]);
    const reply = await llm.chat(
      [{ role: "user", content: "q" }],
      new AbortController().signal,
    );
    expect(reply.content).toBe("answer");
  });

  it("from `cn`: thinking off on a local server, and only the content is read", async () => {
    let sent: any;
    const llmApi = {
      chatCompletionNonStream: async (body: any) => {
        sent = body;
        return {
          choices: [
            {
              message: {
                content: "Login Bug Fix",
                reasoning_content: "The user wants a title",
              },
            },
          ],
        };
      },
    };
    const title = await ChatDescriber.describeWithBaseLlmApi(
      llmApi,
      {
        model: "local-thinker",
        provider: "openai",
        apiBase: "http://127.0.0.1:8088/v1",
      },
      "Fix the login bug",
    );
    expect(title).toBe("Login Bug Fix");
    expect(sent.chat_template_kwargs).toEqual({ enable_thinking: false });

    // An empty answer (all reasoning) is no title
    const empty = {
      chatCompletionNonStream: async () => ({
        choices: [{ message: { content: "", reasoning_content: "The user" } }],
      }),
    };
    expect(
      await ChatDescriber.describeWithBaseLlmApi(
        empty,
        { model: "m", provider: "openai", apiBase: "http://127.0.0.1:8088/v1" },
        "Fix the login bug",
      ),
    ).toBeUndefined();
  });
});

describe("titleFromReply", () => {
  it("drops think blocks, an unclosed one, and what a template opened", () => {
    expect(titleFromReply("<think>hmm</think>\nLogin Fix")).toBe("Login Fix");
    expect(titleFromReply("<think>The user wants a title")).toBeUndefined();
    expect(titleFromReply("The user wants...</think>Login Fix")).toBe(
      "Login Fix",
    );
    expect(titleFromReply('"Quoted Title"\nmore')).toBe("Quoted Title");
    expect(titleFromReply("   ")).toBeUndefined();
    expect(titleFromReply(undefined)).toBeUndefined();
  });
});
