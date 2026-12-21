import { beforeAll, describe, expect, it, vi } from "vitest";

vi.unmock("./systemMessage.js");
const { constructSystemMessage } = await import("./systemMessage.js");

vi.mock("./services/ServiceContainer.js", () => ({
  serviceContainer: {
    get: vi.fn().mockResolvedValue({
      config: {
        rules: [
          "BARE-STRING-RULE",
          { name: "plain", rule: "PLAIN-RULE" },
          { name: "scoped", rule: "GLOB-RULE", globs: "**/*.ts" },
          { name: "matching", rule: "REGEX-RULE", regex: "^import " },
          {
            name: "forced",
            rule: "FORCED-RULE",
            globs: ["**/*.ts"],
            alwaysApply: true,
          },
          {
            name: "manual",
            rule: "MANUAL-RULE",
            description: "when asked about releases",
            alwaysApply: false,
          },
        ],
      },
    }),
    set: vi.fn(),
  },
}));

vi.mock("./hubLoader.js", () => ({
  processRule: vi
    .fn()
    .mockImplementation((spec: string) => Promise.resolve(spec)),
}));

// Each warning is printed once per process, so it is caught on the first build
let warnings = "";
let first = "";
beforeAll(async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  first = await constructSystemMessage("normal");
  warnings = warn.mock.calls.map((c) => c.join(" ")).join("\n");
  warn.mockRestore();
});

describe("config.yaml rules that are scoped", () => {
  it("sends the rules that always apply", async () => {
    const result = await constructSystemMessage("normal");
    expect(result).toContain("BARE-STRING-RULE");
    expect(result).toContain("PLAIN-RULE");
    expect(result).toContain("FORCED-RULE");
  });

  it("does not send a rule scoped by globs, regex or alwaysApply: false as if it always applied", async () => {
    const result = await constructSystemMessage("normal");
    expect(result).not.toContain("GLOB-RULE");
    expect(result).not.toContain("REGEX-RULE");
    expect(result).not.toContain("MANUAL-RULE");
  });

  it("says which rule was left out and how to make it apply", async () => {
    expect(warnings).toContain('"scoped"');
    expect(warnings).toContain("alwaysApply: true");
    expect(warnings).not.toContain('"forced"');
    expect(warnings).not.toContain('"plain"');
    expect(first).not.toContain("GLOB-RULE");
  });
});
