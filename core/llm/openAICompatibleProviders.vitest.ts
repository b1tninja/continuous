import { describe, expect, it } from "vitest";

import { LLMClasses } from "./llms/index.js";
import { OPENAI_COMPATIBLE_PROVIDERS } from "./openAICompatibleProviders.js";

describe("OPENAI_COMPATIBLE_PROVIDERS", () => {
  it("is every provider class that takes OpenAI chat requests", () => {
    const fromClasses = LLMClasses.filter(
      (c) => (c as { openAICompatible?: boolean }).openAICompatible,
    )
      .map((c) => c.providerName)
      .sort();
    expect([...OPENAI_COMPATIBLE_PROVIDERS].sort()).toEqual(fromClasses);
  });
});
