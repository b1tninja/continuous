import { describe, expect, it } from "vitest";

import type { PromptLog } from "../index.js";

import { REASONING_EFFORT_BUDGET_TOKENS } from "./modelUse.js";
import { describeTurnModel } from "./turnModel.js";

const log = (extra: Partial<PromptLog> = {}): PromptLog => ({
  modelTitle: "Haiku",
  modelProvider: "anthropic",
  prompt: "",
  completion: "",
  ...extra,
});

describe("describeTurnModel", () => {
  it("is undefined without a logged request", () => {
    expect(describeTurnModel(undefined)).toBeUndefined();
    expect(describeTurnModel([])).toBeUndefined();
  });

  it("names the model alone when the request set no reasoning", () => {
    expect(describeTurnModel([log()])).toBe("Haiku");
  });

  it("reads the last request of a turn, not the first", () => {
    expect(
      describeTurnModel([
        log({ modelTitle: "Haiku" }),
        log({ modelTitle: "Opus" }),
      ]),
    ).toBe("Opus");
  });

  it("names the route when the model has several", () => {
    expect(describeTurnModel([log({ route: "work" })])).toBe(
      "Haiku · via work",
    );
  });

  it("maps a known budget back to its effort", () => {
    for (const [effort, budgetTokens] of Object.entries(
      REASONING_EFFORT_BUDGET_TOKENS,
    )) {
      expect(
        describeTurnModel([
          log({ reasoning: { enabled: true, budgetTokens } }),
        ]),
      ).toBe(`Haiku · ${effort} reasoning`);
    }
  });

  it("shows an unknown budget in tokens, and off and on as they are", () => {
    expect(
      describeTurnModel([
        log({ reasoning: { enabled: true, budgetTokens: 5000 } }),
      ]),
    ).toBe("Haiku · 5000 thinking tokens");
    expect(describeTurnModel([log({ reasoning: { enabled: false } })])).toBe(
      "Haiku · reasoning off",
    );
    expect(describeTurnModel([log({ reasoning: { enabled: true } })])).toBe(
      "Haiku · reasoning on",
    );
  });
});
