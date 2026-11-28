import { describe, expect, it } from "vitest";
import { evaluateToolPolicyWithRules, type EvaluateInput } from "./evaluate";
import {
  DEFAULT_POLICY_LEVELS,
  levelsOfArea,
  normalizeLevels,
  parsePolicyLevel,
  POLICY_PRESETS,
  presetOf,
} from "./policy";

const command = "echo hello";

function run(
  tools: "permissive" | "idgaf",
  extra: Partial<EvaluateInput> = {},
) {
  return evaluateToolPolicyWithRules({
    tool: { group: "Built-In", readonly: false },
    toolName: "run_terminal_command",
    basePolicy: "allowedWithPermission",
    parsedArgs: { command },
    permissions: { deny: ["run_terminal_command"] },
    approval: {
      levels: { ...DEFAULT_POLICY_LEVELS, tools },
      floor: ["run_terminal_command"],
    },
    ...extra,
  });
}

describe("the IDGAF level", () => {
  it("runs past deny and floor rules, which bind at Permissive", () => {
    expect(run("permissive").policy).toBe("disabled");
    const result = run("idgaf");
    expect(result.policy).toBe("allowedWithoutPermission");
    expect(result.source).toBe("idgaf");
  });

  it("is still held in a Plan turn while that switch is on", () => {
    expect(run("idgaf", { planMode: true }).policy).toBe(
      "allowedWithPermission",
    );
    const off = run("idgaf", {
      planMode: true,
      approval: {
        levels: { ...DEFAULT_POLICY_LEVELS, tools: "idgaf" },
        builtin: { "hold-plan-mode": false },
      },
    });
    expect(off.policy).toBe("allowedWithoutPermission");
  });

  it("respects a safety switch that is on, and not one that is off", () => {
    const profile = (builtin?: Record<string, boolean>) =>
      run("idgaf", {
        parsedArgs: { command: "cat ~/.aws/credentials" },
        approval: {
          levels: { ...DEFAULT_POLICY_LEVELS, tools: "idgaf" },
          builtin,
        },
      }).policy;
    expect(profile()).toBe("allowedWithPermission");
    expect(profile({ "protect-secrets": false })).toBe(
      "allowedWithoutPermission",
    );
  });

  it("leaves a tool the person switched off switched off", () => {
    expect(run("idgaf", { basePolicy: "disabled" }).policy).toBe("disabled");
  });

  it("applies only to the area it is set on", () => {
    const result = run("permissive", {
      approval: {
        levels: { ...DEFAULT_POLICY_LEVELS, edits: "idgaf" },
        floor: ["run_terminal_command"],
      },
    });
    expect(result.policy).toBe("disabled");
  });

  it("is offered where a level guards calls, not where it says who decides", () => {
    for (const area of ["context", "tools", "edits"] as const) {
      expect(levelsOfArea(area)).toContain("idgaf");
    }
    expect(levelsOfArea("plan")).not.toContain("idgaf");
    expect(levelsOfArea("questions")).not.toContain("idgaf");
  });

  it("is read from saved text, per area", () => {
    expect(parsePolicyLevel("yolo")).toBe("idgaf");
    const { levels } = normalizeLevels({
      tools: "IDGAF",
      plan: "idgaf",
      questions: "yolo",
    });
    expect(levels.tools).toBe("idgaf");
    expect(levels.plan).toBe("permissive");
    expect(levels.questions).toBe("delegate");
  });

  it("is what the IDGAF preset sets", () => {
    const levels = POLICY_PRESETS.idgaf.levels;
    expect(levels.tools).toBe("idgaf");
    expect(presetOf(levels)).toBe("idgaf");
  });
});
