/**
 * Every hook input carries `timestamp` and, once a model is chosen, `model`
 * (D8). The input a hook receives is what the HookService is handed.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  fireNotification,
  firePreToolUse,
  fireSessionStart,
} from "./fireHook.js";

const seen: any[] = [];
let modelId: { provider: string; model: string } | null = null;

vi.mock("../services/index.js", () => ({
  services: {
    hooks: {
      isReady: () => true,
      fireEvent: async (input: any) => {
        seen.push(input);
        return { blocked: false, results: [] };
      },
    },
    toolPermissions: { isReady: () => false },
    model: { getModelId: () => modelId },
  },
}));
vi.mock("../session.js", () => ({
  getCurrentSession: () => ({ sessionId: "s1" }),
}));

beforeEach(() => {
  seen.length = 0;
  modelId = null;
});

describe("common hook input fields", () => {
  it("adds an ISO timestamp to every event", async () => {
    const before = Date.now();
    await firePreToolUse("Bash", { command: "ls" }, "t1");
    await fireNotification("hello", "idle_prompt");
    expect(seen).toHaveLength(2);
    for (const input of seen) {
      expect(new Date(input.timestamp).toISOString()).toBe(input.timestamp);
      expect(Date.parse(input.timestamp)).toBeGreaterThanOrEqual(before);
    }
  });

  it("adds the active model's API id when one is chosen", async () => {
    modelId = { provider: "anthropic", model: "claude-x" };
    await firePreToolUse("Bash", {}, "t1");
    expect(seen[0].model).toBe("claude-x");
  });

  it("leaves model out before one is chosen", async () => {
    await firePreToolUse("Bash", {}, "t1");
    expect("model" in seen[0] && seen[0].model !== undefined).toBe(false);
  });

  it("SessionStart keeps the model it was given", async () => {
    modelId = { provider: "anthropic", model: "from-service" };
    await fireSessionStart("startup", "given");
    expect(seen[0].model).toBe("given");
    await fireSessionStart("startup");
    expect(seen[1].model).toBe("from-service");
  });
});
