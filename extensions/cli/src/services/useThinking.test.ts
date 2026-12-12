import { describe, expect, test } from "vitest";

import { withReasoningEffort } from "./ModelService.js";
import { thinkingBodyFor } from "./useThinking.js";

const model = (provider: string, apiBase?: string, extra?: object) =>
  ({
    provider,
    model: "qwen3:8b",
    name: "Q",
    ...(apiBase ? { apiBase } : {}),
    ...(extra ? { requestOptions: { extraBodyProperties: extra } } : {}),
  }) as any;

describe("a use's thinking effort in the CLI", () => {
  test("off on a local server sends that server's off", () => {
    expect(thinkingBodyFor(model("ollama"), "off")).toEqual({
      reasoning_effort: "none",
    });
    expect(
      thinkingBodyFor(model("vllm", "http://127.0.0.1:8000/v1/"), "off"),
    ).toEqual({ chat_template_kwargs: { enable_thinking: false } });
    expect(
      thinkingBodyFor(model("openai", "http://127.0.0.1:8080/v1/"), "off"),
    ).toEqual({ chat_template_kwargs: { enable_thinking: false } });
  });

  test("a level goes only where the engine takes one", () => {
    expect(
      thinkingBodyFor(model("lmstudio", "http://127.0.0.1:1234/v1/"), "high"),
    ).toEqual({ reasoning_effort: "high" });
    expect(
      thinkingBodyFor(model("vllm", "http://127.0.0.1:8000/v1/"), "low"),
    ).toEqual({
      reasoning_effort: "low",
      chat_template_kwargs: { enable_thinking: true },
    });
    // A local server nothing names, with no levels listed
    expect(
      thinkingBodyFor(model("openai", "http://127.0.0.1:9999/v1/"), "high"),
    ).toBeUndefined();
  });

  test("a hosted provider is sent what it was before", () => {
    expect(thinkingBodyFor(model("openai"), "off")).toBeUndefined();
    expect(thinkingBodyFor(model("openai"), "medium")).toEqual({
      reasoning_effort: "medium",
    });
  });

  test("the config's other kwargs are kept", () => {
    const m = withReasoningEffort(
      model("vllm", "http://127.0.0.1:8000/v1/", {
        chat_template_kwargs: { preserve_thinking: true },
      }),
      "off",
    );
    expect(m.requestOptions?.extraBodyProperties).toEqual({
      chat_template_kwargs: { preserve_thinking: true, enable_thinking: false },
    });
  });
});
