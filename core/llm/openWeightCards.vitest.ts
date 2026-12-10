import { findLlmInfo, openWeightCardFor } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

import type { ModelDescription } from "../index.js";
import { modelSupportsReasoning } from "./autodetect";
import OpenAI from "./llms/OpenAI";
import { modelSupportsNativeTools } from "./toolSupport";

const LOCAL = "http://127.0.0.1:8088/v1/";

const description = (model: string, provider = "openai"): ModelDescription =>
  ({ title: model, provider, model, apiBase: LOCAL }) as ModelDescription;

describe("open-weight model cards", () => {
  it("know a model released last week by the maker's own figures", () => {
    const card = openWeightCardFor("qwen4-35b-a3b");
    expect(card).toMatchObject({
      hfRepo: "Qwen/Qwen4-35B-A3B",
      contextLength: 1_048_576,
      contextSource: "huggingface config.json",
      temperature: 1,
      topP: 0.95,
      topK: 20,
    });
    // The same model under OpenRouter's and Hugging Face's names
    expect(openWeightCardFor("qwen/qwen4-35b-a3b:tee")).toBe(card);
    expect(openWeightCardFor("Qwen/Qwen4-35B-A3B")).toBe(card);
  });

  it("match the whole family name only", () => {
    expect(openWeightCardFor("qwen4-35b-a3b-my-finetune")).toBeUndefined();
    expect(openWeightCardFor("my-qwen4-35b-a3b")).toBeUndefined();
  });

  it("give a hosted provider the window, never a local server", () => {
    expect(findLlmInfo("qwen/qwen4-35b-a3b", "openrouter")?.contextLength).toBe(
      1_048_576,
    );
    expect(findLlmInfo("qwen4-35b-a3b", "ollama")).toBeUndefined();
    const local = new OpenAI({ model: "qwen4-35b-a3b", apiBase: LOCAL });
    expect(local.contextLengthSource).toBe("unknown");
    expect(local.maxTokensSource).toBe("none");
  });

  it("give a local OpenAI-compatible model its behaviour", () => {
    expect(modelSupportsNativeTools(description("qwen4-35b-a3b"))).toBe(true);
    expect(modelSupportsReasoning(description("qwen4-35b-a3b"))).toBe(true);
    // Other providers keep their own rules
    expect(
      modelSupportsReasoning(description("qwen4-35b-a3b", "together")),
    ).toBe(false);
    expect(modelSupportsNativeTools(description("not-a-known-model"))).toBe(
      false,
    );
  });
});
