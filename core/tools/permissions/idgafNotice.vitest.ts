import { describe, expect, it } from "vitest";

import {
  idgafAreasOf,
  idgafMarkOf,
  idgafStartLine,
  webAtIdgaf,
} from "./idgafNotice";
import { DEFAULT_POLICY_LEVELS } from "./policy";
import { builtinForPreset } from "./safetyDegrees";

const checksOn = builtinForPreset("careful");
const noChecks = builtinForPreset("idgaf");

describe("what a session marks as run at IDGAF", () => {
  it("includes Web when it is the only area at IDGAF and the checks are on", () => {
    const levels = { ...DEFAULT_POLICY_LEVELS, web: "idgaf" as const };
    expect(webAtIdgaf(levels)).toBe(true);
    expect(idgafAreasOf(levels, checksOn)).toEqual([]);
    expect(idgafMarkOf(levels, checksOn)).toEqual(["web"]);
    expect(idgafStartLine({ levels, builtin: checksOn })).toContain("Web");
  });

  it("lists the areas in order, then Web", () => {
    const levels = {
      ...DEFAULT_POLICY_LEVELS,
      tools: "idgaf" as const,
      web: "idgaf" as const,
    };
    expect(idgafMarkOf(levels, checksOn)).toEqual(["tools", "web"]);
  });

  it("is the areas alone when Web is not at IDGAF", () => {
    const levels = {
      ...DEFAULT_POLICY_LEVELS,
      tools: "idgaf" as const,
      web: "permissive" as const,
    };
    expect(idgafMarkOf(levels, checksOn)).toEqual(["tools"]);
    expect(idgafMarkOf(DEFAULT_POLICY_LEVELS, checksOn)).toEqual([]);
  });

  it("with no check on, every area, and Web when it is at IDGAF", () => {
    expect(idgafMarkOf(DEFAULT_POLICY_LEVELS, noChecks)).toEqual([
      "context",
      "tools",
      "edits",
      "plan",
      "questions",
    ]);
    expect(
      idgafMarkOf({ ...DEFAULT_POLICY_LEVELS, web: "idgaf" }, noChecks).at(-1),
    ).toBe("web");
  });
});
