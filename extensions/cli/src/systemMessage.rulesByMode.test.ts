import { describe, expect, it, vi } from "vitest";

vi.unmock("./systemMessage.js");
const { constructSystemMessage } = await import("./systemMessage.js");

vi.mock("./services/ServiceContainer.js", () => ({
  serviceContainer: {
    get: vi.fn().mockResolvedValue({
      config: {
        rules: [{ name: "from-config", rule: "CONFIG-RULE-TEXT" }],
        rulesByMode: { plan: false },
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

describe("constructSystemMessage and rulesByMode", () => {
  it("sends config rules in a mode that has no switch", async () => {
    const result = await constructSystemMessage("normal");
    expect(result).toContain("CONFIG-RULE-TEXT");
  });

  it("sends no config rules in a mode switched off", async () => {
    const result = await constructSystemMessage("plan");
    expect(result).not.toContain("CONFIG-RULE-TEXT");
  });

  it("still sends a rule given on the command line", async () => {
    const result = await constructSystemMessage("plan", ["FLAG-RULE"]);
    expect(result).toContain("FLAG-RULE");
  });
});
