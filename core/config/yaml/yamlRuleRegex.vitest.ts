import { describe, expect, it } from "vitest";
import { shouldApplyRule } from "../../llm/rules/getSystemMessageWithRules";
import { convertYamlRuleToContinueRule } from "./yamlToContinueConfig";

describe("convertYamlRuleToContinueRule regex", () => {
  it("keeps a single regex", () => {
    const converted = convertYamlRuleToContinueRule({
      name: "r",
      rule: "text",
      regex: "^import ",
    });
    expect(converted.regex).toBe("^import ");
  });

  it("keeps an array of regex", () => {
    const converted = convertYamlRuleToContinueRule({
      name: "r",
      rule: "text",
      regex: ["^import ", "^export "],
    });
    expect(converted.regex).toEqual(["^import ", "^export "]);
  });

  it("a rule with a regex applies when a file's content matches", () => {
    const converted = convertYamlRuleToContinueRule({
      name: "r",
      rule: "text",
      regex: "^import ",
    });
    expect(
      shouldApplyRule(converted, ["a.ts"], {}, { "a.ts": "import x\n" }),
    ).toBe(true);
    expect(
      shouldApplyRule(converted, ["a.ts"], {}, { "a.ts": "const x\n" }),
    ).toBe(false);
  });
});
