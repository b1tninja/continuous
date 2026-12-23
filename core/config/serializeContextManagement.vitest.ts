import { describe, expect, it } from "vitest";
import type { ILLM } from "..";
import { llmToSerializedModelDescription } from "./load.js";

function llmWith(contextManagement?: ILLM["contextManagement"]): ILLM {
  return {
    title: "m",
    providerName: "openai",
    underlyingProviderName: "openai",
    model: "m",
    contextLength: 100_000,
    completionOptions: {},
    getConfigurationStatus: () => "configured",
    contextManagement,
  } as unknown as ILLM;
}

describe("llmToSerializedModelDescription contextManagement", () => {
  it("keeps autoCompactTokens when it is the only setting", () => {
    const d = llmToSerializedModelDescription(
      llmWith({ autoCompactTokens: 120_000 }),
    );
    expect(d.contextManagement).toEqual({ autoCompactTokens: 120_000 });
  });

  it("keeps all three settings together", () => {
    const d = llmToSerializedModelDescription(
      llmWith({
        plannedCompaction: true,
        autoCompactTokens: 50_000,
        prewarm: "local",
      }),
    );
    expect(d.contextManagement).toEqual({
      plannedCompaction: true,
      autoCompactTokens: 50_000,
      prewarm: "local",
    });
  });

  it("leaves contextManagement out when nothing is set", () => {
    expect(
      llmToSerializedModelDescription(llmWith()).contextManagement,
    ).toBeUndefined();
    expect(
      llmToSerializedModelDescription(llmWith({})).contextManagement,
    ).toBeUndefined();
  });
});
