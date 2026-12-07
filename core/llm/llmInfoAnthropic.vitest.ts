import { findLlmInfo } from "@continuedev/llm-info";
import { describe, expect, it } from "vitest";

// Window and output limits from
// https://platform.claude.com/docs/en/models/overview (read 2026-12-06).
describe("Anthropic models: the 1M line and the 200K line", () => {
  it.each([
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-sonnet-4-6",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-mythos-5",
    "claude-mythos-5-1",
    "claude-mythos-5-2",
  ])("%s has a 1M window and a 128K output limit", (model) => {
    const info = findLlmInfo(model, "anthropic");
    expect(info?.contextLength).toBe(1_000_000);
    expect(info?.maxCompletionTokens).toBe(128_000);
  });

  it.each([
    ["claude-opus-4-5", 64_000],
    ["claude-haiku-4-5", 64_000],
    ["claude-sonnet-4-5-20250929", 64_000],
  ])("%s stays at 200K", (model, output) => {
    const info = findLlmInfo(model, "anthropic");
    expect(info?.contextLength).toBe(200_000);
    expect(info?.maxCompletionTokens).toBe(output);
  });

  it("keeps each version to its own entry", () => {
    // The plain -5 pattern must not take -5.5, nor -4-8 the generic opus-4
    const name = (m: string) => findLlmInfo(m, "anthropic")?.displayName;
    expect(name("claude-opus-5")).toBe("Claude Opus 5");
    expect(name("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(name("claude-sonnet-5")).toBe("Claude Sonnet 5");
    expect(name("claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
    expect(name("claude-fable-5")).toBe("Claude Fable 5");
    expect(name("claude-fable-5-2")).toBe("Claude Fable 5.2");
    expect(name("claude-opus-4-8")).toBe("Claude Opus 4.8");
  });

  it("finds a Claude served by another provider under its dotted name", () => {
    expect(
      findLlmInfo("anthropic/claude-opus-4.8", "openrouter")?.contextLength,
    ).toBe(1_000_000);
  });

  it("agrees with the Bedrock cards for the same model", () => {
    for (const [direct, bedrock] of [
      ["claude-opus-4-8", "anthropic.claude-opus-4-8"],
      ["claude-sonnet-4-6", "us.anthropic.claude-sonnet-4-6"],
      ["claude-opus-5-5", "anthropic.claude-opus-5-5"],
    ]) {
      expect(findLlmInfo(direct, "anthropic")?.contextLength).toBe(
        findLlmInfo(bedrock, "bedrock")?.contextLength,
      );
    }
  });
});
