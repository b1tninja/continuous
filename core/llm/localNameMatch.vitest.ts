import { findLlmInfo } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

import OpenAI from "./llms/OpenAI";

const LOCAL = "http://127.0.0.1:8088/v1";

describe("a model on a local OpenAI-compatible server", () => {
  it("gets no window or output limit from a name that matches a hosted model", () => {
    const llm = new OpenAI({ model: "glm-5-next", apiBase: LOCAL });
    expect(llm.contextLengthSource).toBe("unknown");
    expect(llm.maxTokensSource).toBe("none");
    expect(llm.completionOptions.maxTokens).toBeUndefined();
    const gpt = new OpenAI({ model: "gpt-4o", apiBase: LOCAL });
    expect(gpt.contextLengthSource).toBe("unknown");
    expect(gpt.maxTokensSource).toBe("none");
  });

  it("keeps the published window on the hosted API", () => {
    const hosted = new OpenAI({ model: "gpt-4o", apiKey: "k" });
    expect(hosted.contextLengthSource).toBe("published");
  });

  it("keeps a configured 4,096 as configured", () => {
    const llm = new OpenAI({
      model: "qwen4-35b-a3b",
      apiBase: LOCAL,
      completionOptions: { model: "qwen4-35b-a3b", maxTokens: 4096 },
    });
    expect(llm.maxTokensSource).toBe("config");
    expect(llm.completionOptions.maxTokens).toBe(4096);
  });
});

describe("the GLM-5 pattern", () => {
  it("matches GLM-5 and its variants, not names that only contain it", () => {
    expect(findLlmInfo("glm-5")?.model).toBe("glm-5");
    expect(findLlmInfo("z-ai/glm-5")?.model).toBe("glm-5");
    expect(findLlmInfo("glm-5.3")?.model).not.toBe("glm-5");
    expect(findLlmInfo("my-glm-5-finetune")?.model).not.toBe("glm-5");
    expect(findLlmInfo("glm-50")?.model).not.toBe("glm-5");
  });
});
