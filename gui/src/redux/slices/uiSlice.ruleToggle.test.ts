import { describe, expect, it } from "vitest";
import {
  DEFAULT_RULE_SETTING,
  DEFAULT_UI_SLICE,
  toggleRuleSetting,
  uiSlice,
} from "./uiSlice";

describe("toggleRuleSetting", () => {
  it("the first click turns off a rule the UI shows as on", () => {
    // no stored policy: the UI shows the default
    const state = { ...DEFAULT_UI_SLICE, ruleSettings: {} };
    expect(DEFAULT_RULE_SETTING).toBe("on");
    const next = uiSlice.reducer(state, toggleRuleSetting("my-rule"));
    expect(next.ruleSettings["my-rule"]).toBe("off");
  });

  it("then toggles back and forth", () => {
    let state: typeof DEFAULT_UI_SLICE = {
      ...DEFAULT_UI_SLICE,
      ruleSettings: {},
    };
    state = uiSlice.reducer(state, toggleRuleSetting("r"));
    state = uiSlice.reducer(state, toggleRuleSetting("r"));
    expect(state.ruleSettings["r"]).toBe("on");
    state = uiSlice.reducer(state, toggleRuleSetting("r"));
    expect(state.ruleSettings["r"]).toBe("off");
  });
});
