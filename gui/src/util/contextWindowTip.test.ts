import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import {
  contextWindowTip,
  WINDOW_TIP_TOLERANCE,
  WINDOW_TIP_WARN_BELOW,
} from "./contextWindowTip";

const model = (extra: Partial<ModelDescription> = {}): ModelDescription =>
  ({
    title: "Sonnet",
    provider: "anthropic",
    underlyingProviderName: "anthropic",
    model: "claude-sonnet-4-6",
    contextLength: 200_000,
    contextLengthSource: "config",
    detectedContextLength: 1_000_000,
    ...extra,
  }) as ModelDescription;

describe("contextWindowTip", () => {
  it("names a window saved below the published one", () => {
    const tip = contextWindowTip(model())!;
    expect(tip.id).toBe("context-window-200000");
    expect(tip.title).toBe("Context window is set to 200K, not 1M");
    expect(tip.body).toContain("200,000");
    expect(tip.body).toContain("1,000,000");
    expect(tip.body).toContain("Remove `contextLength`");
    expect(tip.suggestion).toBe("contextLength: 1000000");
  });

  it("is a warning when most of the window is lost, a note when little is", () => {
    expect(contextWindowTip(model())!.severity).toBe("warning");
    const near = contextWindowTip(
      model({ contextLength: 800_000, detectedContextLength: 1_000_000 }),
    )!;
    expect(near.severity).toBe("info");
  });

  it("warns, and says why, for a window above what the model takes", () => {
    const tip = contextWindowTip(
      model({ contextLength: 1_000_000, detectedContextLength: 200_000 }),
    )!;
    expect(tip.severity).toBe("warning");
    expect(tip.title).toBe("Context window is set above what this model takes");
    expect(tip.body).toContain("refused");
  });

  it("is silent when the window is the detected one, or the same written another way", () => {
    expect(
      contextWindowTip(model({ contextLength: 1_000_000 })),
    ).toBeUndefined();
    expect(
      contextWindowTip(
        model({ contextLength: 131_072, detectedContextLength: 128_000 }),
      ),
    ).toBeUndefined();
  });

  it("is silent at the edges of the tolerance, and speaks just past it", () => {
    const at = Math.round(1_000_000 * (1 - WINDOW_TIP_TOLERANCE));
    expect(contextWindowTip(model({ contextLength: at }))).toBeUndefined();
    expect(contextWindowTip(model({ contextLength: at - 1000 }))).toBeDefined();
  });

  it("changes severity at the warning share", () => {
    const edge = 1_000_000 * WINDOW_TIP_WARN_BELOW;
    expect(contextWindowTip(model({ contextLength: edge }))!.severity).toBe(
      "warning",
    );
    expect(
      contextWindowTip(model({ contextLength: edge + 1000 }))!.severity,
    ).toBe("info");
  });

  it("only speaks about a window the person set", () => {
    for (const source of ["published", "provider", "unknown"] as const) {
      expect(
        contextWindowTip(model({ contextLengthSource: source })),
      ).toBeUndefined();
    }
    expect(
      contextWindowTip(model({ contextLengthSource: undefined })),
    ).toBeUndefined();
  });

  it("is silent when nothing is detected to compare with", () => {
    expect(
      contextWindowTip(model({ detectedContextLength: undefined })),
    ).toBeUndefined();
    expect(
      contextWindowTip(model({ detectedContextLength: 0 })),
    ).toBeUndefined();
    expect(
      contextWindowTip(model({ contextLength: undefined })),
    ).toBeUndefined();
    expect(contextWindowTip(model({ contextLength: 0 }))).toBeUndefined();
  });

  it("leaves a local server's window alone", () => {
    expect(
      contextWindowTip(model({ provider: "ollama", contextLength: 8_192 })),
    ).toBeUndefined();
    expect(
      contextWindowTip(
        model({
          provider: "openai",
          apiBase: "http://127.0.0.1:8080/v1/",
          contextLength: 8_192,
        }),
      ),
    ).toBeUndefined();
  });

  it("is silent without a model", () => {
    expect(contextWindowTip(undefined)).toBeUndefined();
    expect(contextWindowTip(null)).toBeUndefined();
  });

  it("keys a dismissal to the value, so a different mismatch comes back", () => {
    expect(contextWindowTip(model({ contextLength: 200_000 }))!.id).not.toBe(
      contextWindowTip(model({ contextLength: 100_000 }))!.id,
    );
  });
});
