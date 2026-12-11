import { findLlmInfo, openWeightCardFor } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

import type { ModelDescription } from "../index.js";
import { modelSupportsReasoning, modelThinksByDefault } from "./autodetect";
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

  it("give the window only to the maker's own API, never a reseller or a local server", () => {
    // Resellers serve qwen4-35b-a3b at 65,536 to 1,048,576: the trained
    // window is not theirs, so a refusal is left to teach the real one
    expect(findLlmInfo("qwen/qwen4-35b-a3b", "openrouter")).toBeUndefined();
    expect(findLlmInfo("qwen4-35b-a3b", "together")).toBeUndefined();
    const card = openWeightCardFor("deepseek-v4-pro");
    expect(card?.hfRepo?.startsWith("deepseek-ai/")).toBe(true);
    expect(findLlmInfo("deepseek-v4-pro", "deepseek")?.contextLength).toBe(
      card?.contextLength,
    );
    expect(findLlmInfo("deepseek-v4-pro", "openrouter")).toBeUndefined();
    expect(findLlmInfo("qwen4-35b-a3b", "ollama")).toBeUndefined();
    const local = new OpenAI({ model: "qwen4-35b-a3b", apiBase: LOCAL });
    expect(local.contextLengthSource).toBe("unknown");
    expect(local.maxTokensSource).toBe("none");
  });

  it("show the thinking controls for a model its maker lists as reasoning, on any provider", () => {
    for (const [model, provider] of [
      ["deepseek-v3.1", "together"],
      ["glm-4.6", "openrouter"],
      ["kimi-k2.5", "openai"],
      ["minimax-m2.5", "minimax"],
      ["gpt-oss-120b", "groq"],
      ["gemma-4-31b-it", "openai"],
      ["qwen3-32b", "ollama"],
    ]) {
      expect(modelSupportsReasoning(description(model, provider)), model).toBe(
        true,
      );
    }
  });

  it("do not turn thinking on by themselves: a hybrid model may default it off", () => {
    // Shown, not forced: the card says the model can think
    expect(modelThinksByDefault(description("glm-4.6", "openrouter"))).toBe(
      false,
    );
    // A model the hand-written rules know thinks by default
    expect(modelThinksByDefault(description("deepseek-r1", "deepseek"))).toBe(
      true,
    );
  });

  it("never override the config", () => {
    const off = {
      ...description("deepseek-v3.1", "together"),
      completionOptions: { reasoning: false },
    } as ModelDescription;
    expect(modelSupportsReasoning(off)).toBe(false);
    expect(modelThinksByDefault(off)).toBe(false);
  });

  it("give a local OpenAI-compatible model its behaviour", () => {
    expect(modelSupportsNativeTools(description("qwen4-35b-a3b"))).toBe(true);
    expect(modelSupportsReasoning(description("qwen4-35b-a3b"))).toBe(true);
    // Tool support from a card stays with the OpenAI-compatible provider
    expect(
      modelSupportsNativeTools(description("qwen4-35b-a3b", "together")),
    ).toBe(false);
    expect(modelSupportsNativeTools(description("not-a-known-model"))).toBe(
      false,
    );
  });
});
