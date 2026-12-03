import { describe, expect, it } from "vitest";

import type { ChatMessage, CompletionOptions } from "../index.js";
import { BaseLLM } from "./index.js";
import Msty from "./llms/Msty.js";
import Ollama from "./llms/Ollama.js";
import {
  fitCompiledRequest,
  fitRequestMaxTokens,
  SENDS_WINDOW_AS_NUM_CTX,
  windowIsStandIn,
} from "./requestFit.js";

describe("fitRequestMaxTokens with a stand-in window", () => {
  const big = { configured: 4096, window: 32_768, promptTokens: 30_000 };

  it("a known window still shortens the reply", () => {
    expect(fitRequestMaxTokens(big).maxTokens).toBeLessThan(4096);
  });

  it("a stand-in window does not", () => {
    expect(fitRequestMaxTokens({ ...big, windowIsStandIn: true })).toEqual({
      maxTokens: 4096,
      ceiling: 4096,
    });
  });

  it("the model's published cap still binds", () => {
    expect(
      fitRequestMaxTokens({
        ...big,
        configured: 128_000,
        modelMax: 64_000,
        windowIsStandIn: true,
      }),
    ).toEqual({ maxTokens: 64_000, ceiling: 64_000 });
  });

  it("a stand-in that is not set means a real window", () => {
    expect(fitRequestMaxTokens({ ...big, windowIsStandIn: false })).toEqual(
      fitRequestMaxTokens(big),
    );
  });
});

class CaptureLLM extends BaseLLM {
  static providerName = "mistral";
  seen?: CompletionOptions;
  protected async *_streamChat(
    _messages: ChatMessage[],
    _signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    this.seen = options;
    yield { role: "assistant", content: "ok" };
  }
}

async function sent(llm: CaptureLLM, text: string) {
  for await (const _ of llm.streamChat(
    [{ role: "user", content: text }],
    new AbortController().signal,
    { model: llm.model },
  )) {
    // one chunk
  }
  return llm.seen?.maxTokens;
}

describe("streamChat and a model with no known window", () => {
  const prompt = "word ".repeat(26_000);

  it("keeps its output cap beside a prompt that nearly fills the stand-in", async () => {
    const llm = new CaptureLLM({
      model: "nobody-published-this-model-x",
      completionOptions: {
        model: "nobody-published-this-model-x",
        maxTokens: 8000,
      },
    });
    expect(llm.contextLengthSource).toBe("unknown");
    expect(await sent(llm, prompt)).toBe(8000);
  });

  it("shortens it when the window was set and is small", async () => {
    const llm = new CaptureLLM({
      model: "nobody-published-this-model-x",
      contextLength: 32_768,
      completionOptions: {
        model: "nobody-published-this-model-x",
        maxTokens: 8000,
      },
    });
    expect(llm.contextLengthSource).toBe("config");
    expect(await sent(llm, prompt)).toBeLessThan(8000);
  });
});

describe("windowIsStandIn", () => {
  it("is a window nobody configured, published or reported", () => {
    expect(windowIsStandIn("unknown", "openai")).toBe(true);
    expect(windowIsStandIn("published", "openai")).toBe(false);
    expect(windowIsStandIn("config", "openai")).toBe(false);
    expect(windowIsStandIn(undefined, "openai")).toBe(false);
  });

  it("is not Ollama's: its stand-in is the num_ctx it sends", () => {
    expect(windowIsStandIn("unknown", "ollama")).toBe(false);
  });

  it("is not Msty's either: it is Ollama under another provider name", () => {
    expect(Object.getPrototypeOf(Msty)).toBe(Ollama);
    expect(SENDS_WINDOW_AS_NUM_CTX).toContain(Ollama.providerName);
    expect(SENDS_WINDOW_AS_NUM_CTX).toContain(Msty.providerName);
    expect(windowIsStandIn("unknown", Msty.providerName)).toBe(false);
    expect(windowIsStandIn("unknown", undefined)).toBe(true);
  });

  it("keeps the chat's record of a request at what core sends", () => {
    const request = {
      model: "some-unlisted-model",
      provider: "openai",
      configured: 4096,
      contextLength: 32_768,
      promptTokens: 30_000,
    };
    expect(fitCompiledRequest(request).maxTokens).toBeLessThan(4096);
    expect(
      fitCompiledRequest({
        ...request,
        contextLengthUnknown: windowIsStandIn("unknown", "openai"),
      }).maxTokens,
    ).toBe(4096);
  });
});
