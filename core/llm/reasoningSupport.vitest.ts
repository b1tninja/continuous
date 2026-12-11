import { describe, expect, it } from "vitest";
import { modelSupportsReasoning } from "./autodetect";
import { localOutputLimit } from "./outputLimit";

const model = (name: string, reasoning?: boolean) =>
  ({
    model: name,
    provider: "openai",
    title: name,
    underlyingProviderName: "openai",
    ...(reasoning === undefined ? {} : { completionOptions: { reasoning } }),
  }) as any;

describe("which local models can think (issue #1049)", () => {
  it("knows Qwen 3.5 and later, and Qwen 4", () => {
    for (const name of [
      "Qwen3.8-Flash-Next",
      "qwen3.5-35b",
      "Qwen/Qwen4-35B-A3B",
      "qwen4-35b-a3b",
    ]) {
      expect(modelSupportsReasoning(model(name)), name).toBe(true);
    }
  });

  it("does not claim it for older Qwen models, and config still wins", () => {
    for (const name of ["qwen2.5-coder-32b", "qwen3-coder-30b", "qwen-40b"]) {
      expect(modelSupportsReasoning(model(name)), name).toBe(false);
    }
    expect(modelSupportsReasoning(model("qwen4-35b-a3b", false))).toBe(false);
  });
});

describe("the reply limit sent to a local server (issue #1082)", () => {
  it("is a whole number", () => {
    expect(
      localOutputLimit({
        apiBase: "http://127.0.0.1:1234/v1/",
        maxTokens: 4096,
        // The 4096 stand-in, not a limit the person chose
        maxTokensSource: "fallback",
        outputTokensAvailable: 12_112.64,
      }),
    ).toBe(12_112);
  });
});
