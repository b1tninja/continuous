import {
  DEFAULT_POLICY_LEVELS,
  POLICY_PRESETS,
  type PolicyLevels,
} from "core/tools/permissions/policy.js";
import { builtinForPreset } from "core/tools/permissions/safetyDegrees.js";
import { describe, expect, it } from "vitest";

import {
  updateForState,
  withPolicyChange,
  type PolicyFileState,
} from "./policyFileState.js";

const fileState = (over: Partial<PolicyFileState> = {}): PolicyFileState => ({
  levels: { ...DEFAULT_POLICY_LEVELS },
  extras: {},
  ...over,
});

describe("the file's own state, apart from a flag's overlay", () => {
  it("a change to levels alone keeps the file's switches", () => {
    const file = fileState({
      extras: { builtin: { "ask-outside-paths": false } },
    });
    const levels: PolicyLevels = { ...file.levels, tools: "manual" };
    const next = withPolicyChange(file, { levels });
    expect(next.levels.tools).toBe("manual");
    expect(next.extras.builtin).toEqual({ "ask-outside-paths": false });
    // the file's state is not mutated
    expect(file.levels.tools).toBe(DEFAULT_POLICY_LEVELS.tools);
  });

  it("a preset change brings its switches with it", () => {
    const next = withPolicyChange(fileState(), {
      levels: { ...POLICY_PRESETS.idgaf.levels },
      builtin: builtinForPreset("idgaf"),
    });
    expect(next.levels.tools).toBe("idgaf");
    expect(Object.values(next.extras.builtin ?? {})).toContain(false);
  });

  it("the update written has the file's switches only, and always names web", () => {
    const update = updateForState(fileState());
    expect(update.builtin).toBeUndefined();
    expect(Object.hasOwn(update.levels ?? {}, "web")).toBe(true);
    expect(update.levels?.web).toBeUndefined();
    const withSwitch = updateForState(
      fileState({ extras: { builtin: { "ask-outside-paths": false } } }),
    );
    expect(withSwitch.builtin).toEqual({ "ask-outside-paths": false });
  });

  it("--policy idgaf then /policy tools=manual: the file gets tools=manual and nothing of the flag", () => {
    // what the file held, kept apart when the flag overlaid the run
    const file = fileState();
    // the person's command, applied to the file's levels
    const next = withPolicyChange(file, {
      levels: { ...file.levels, tools: "manual" },
    });
    const update = updateForState(next);
    expect(update.builtin).toBeUndefined();
    expect(update.levels?.tools).toBe("manual");
    expect(update.levels?.edits).toBe(DEFAULT_POLICY_LEVELS.edits);
    expect(update.levels?.web).toBeUndefined();
  });
});
