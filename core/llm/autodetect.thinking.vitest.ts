import { describe, expect, it } from "vitest";

import type { ModelDescription } from "../index.js";

import {
  isLocalModel,
  localThinkingUnknown,
  modelSupportsReasoning,
  modelThinksByDefault,
  serverThinkingDefault,
} from "./autodetect.js";

const model = (
  over: Partial<ModelDescription> & { thinking?: Record<string, unknown> },
): ModelDescription => {
  const { thinking, ...rest } = over;
  return {
    title: "m",
    model: "my-finetune",
    provider: "openai",
    underlyingProviderName: "openai",
    apiBase: "http://127.0.0.1:8000/v1/",
    ...rest,
    ...(thinking
      ? {
          serverFacts: {
            endpoint: "127.0.0.1:8000",
            base: "http://127.0.0.1:8000/v1",
            model: "my-finetune",
            seenAt: "2026-12-12T00:00:00Z",
            facts: { fingerprint: "x", thinking: { from: "t", ...thinking } },
          } as ModelDescription["serverFacts"],
        }
      : {}),
  } as ModelDescription;
};

describe("which says a model thinks: config > server > name > card", () => {
  it("the config wins over the server", () => {
    const m = model({
      completionOptions: { reasoning: false },
      thinking: { thinks: true },
    });
    expect(modelSupportsReasoning(m)).toBe(false);
  });

  it("the server wins over a name the rules know", () => {
    const m = model({ model: "qwen3.5:9b", thinking: { thinks: false } });
    expect(modelSupportsReasoning(m)).toBe(false);
    expect(modelThinksByDefault(m)).toBe(false);
  });

  it("the server's stated default decides thinking before a choice", () => {
    expect(
      modelThinksByDefault(
        model({ thinking: { thinks: true, default: "off" } }),
      ),
    ).toBe(false);
    expect(
      modelThinksByDefault(
        model({ thinking: { thinks: true, default: "on" } }),
      ),
    ).toBe(true);
  });

  it("the name decides when the server said nothing", () => {
    expect(modelSupportsReasoning(model({ model: "qwen3.5:9b" }))).toBe(true);
  });

  it("a hosted model's server facts are not read", () => {
    const m = model({
      apiBase: "https://api.example.com/v1/",
      model: "qwen3.5",
      thinking: { thinks: false },
    });
    expect(modelSupportsReasoning(m)).toBe(true);
  });
});

describe("the Thinking menu's first entry for a local model", () => {
  it("is unspecified for a model nothing says thinks", () => {
    const m = model({});
    expect(localThinkingUnknown(m)).toBe(true);
    expect(serverThinkingDefault(m)).toBe("unspecified");
  });

  it("names the default the server states", () => {
    expect(
      serverThinkingDefault(
        model({ thinking: { thinks: true, default: "on" } }),
      ),
    ).toBe("thinking on");
    expect(
      serverThinkingDefault(
        model({ thinking: { thinks: true, default: "medium" } }),
      ),
    ).toBe("thinking medium");
  });

  it("is the model's own setting when the rules or the config know it", () => {
    expect(serverThinkingDefault(model({ model: "qwen3.5:9b" }))).toBe(
      undefined,
    );
    expect(
      serverThinkingDefault(model({ completionOptions: { reasoning: true } })),
    ).toBe(undefined);
  });

  it("is not offered for a hosted model", () => {
    const m = model({ apiBase: "https://api.example.com/v1/" });
    expect(localThinkingUnknown(m)).toBe(false);
    expect(serverThinkingDefault(m)).toBe(undefined);
  });

  it("counts Ollama with no address as local", () => {
    expect(
      isLocalModel(
        model({
          apiBase: undefined,
          provider: "ollama",
          underlyingProviderName: "ollama",
        }),
      ),
    ).toBe(true);
  });
});
