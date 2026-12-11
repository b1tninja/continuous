import { describe, expect, it } from "vitest";

import props from "../../llm/__fixtures__/basalt/props-2026-12-10.json";
import models from "../../llm/__fixtures__/basalt/v1-models-2026-12-10.json";
import status from "../../llm/__fixtures__/basalt/v1-status-2026-12-10.json";
import { parseServerFacts } from "../../llm/serverFacts";
import {
  fieldFor,
  notSetSentence,
  summarizeServerFacts,
  type NotSetContext,
} from "./modelEditFields";

const f = (key: string) => fieldFor(key.split("."))!;
const stored = {
  endpoint: "127.0.0.1:8088",
  base: "http://127.0.0.1:8088/v1",
  model: "qwen4-35b-a3b",
  seenAt: "2026-12-10T05:38:00.000Z",
  facts: parseServerFacts({ models, props, status }, "qwen4-35b-a3b"),
};

function context(stale = false): NotSetContext {
  return {
    provider: "openai",
    model: "qwen4-35b-a3b",
    local: true,
    facts: {
      contextLength: 1_048_576,
      contextLengthSource: "provider",
      maxTokensSource: "none",
      server: summarizeServerFacts({ ...stored, ...(stale && { stale }) }),
    },
  };
}

describe("model settings name the server field a value came from", () => {
  it("the window", () => {
    expect(notSetSentence(f("contextLength"), context())).toBe(
      "Not set: 1,048,576 from the server (/props n_ctx)",
    );
    // Stale facts size nothing, so the window in use is not credited to them
    expect(notSetSentence(f("contextLength"), context(true))).toBe(
      "Not set: 1,048,576 from the server",
    );
    // A window the server did not report (learned from a refusal)
    const learned = context();
    learned.facts = { ...learned.facts, contextLength: 65_536 };
    expect(notSetSentence(f("contextLength"), learned)).toBe(
      "Not set: 65,536 from the server",
    );
  });

  it("the output limit", () => {
    expect(
      notSetSentence(f("defaultCompletionOptions.maxTokens"), context()),
    ).toBe(
      "Not set: none sent; the server fills the room left (/props params.n_predict -1)",
    );
  });

  it("the sampling defaults, which are shown and not sent", () => {
    expect(
      notSetSentence(f("defaultCompletionOptions.temperature"), context()),
    ).toBe(
      "Not set: not sent; the server's default is 1 (/props default_generation_settings.params)",
    );
    expect(notSetSentence(f("defaultCompletionOptions.topK"), context())).toBe(
      "Not set: not sent; the server's default is 20 (/props default_generation_settings.params)",
    );
  });
});
