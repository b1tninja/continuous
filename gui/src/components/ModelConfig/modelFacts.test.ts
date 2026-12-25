import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import { modelFacts } from "./modelFacts";

const loaded = (provider: string, model: string) =>
  ({ title: model, provider, model }) as ModelDescription;

describe("modelFacts table price", () => {
  it.each([
    ["bedrock", "openai.gpt-5.6-sol", 5, 30],
    ["bedrock-mantle", "openai.gpt-5.6-sol", 5.5, 33],
    ["bedrock", "openai.gpt-daybreak-blue-5.6-sol", 5, 30],
    ["bedrock", "openai.gpt-6.2-sol", 2, 10],
    ["bedrock", "openai.gpt-6.3-astra", 8, 40],
  ])(
    "is the standard rate, not the long-context one: %s %s",
    (provider, model, input, output) => {
      const { facts } = modelFacts(loaded(provider, model), {});
      expect(facts.tablePrice).toEqual({ input, output });
    },
  );
});
