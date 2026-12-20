import type { TaskPlan } from "core/index.js";
import { describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ plan: undefined as TaskPlan | undefined }));
vi.mock("../session.js", async () => {
  const actual = await vi.importActual<object>("../session.js");
  return {
    ...actual,
    getSessionTaskPlan: () => store.plan,
    getSessionLoop: () => undefined,
  };
});
vi.mock("../services/index.js", () => ({
  services: { toolPermissions: { getCurrentMode: () => "normal" } },
}));

import { planFromToolArgs } from "./taskList.js";

describe("planFromToolArgs", () => {
  it("keeps check, files and after of items the model resends whole", () => {
    store.plan = {
      items: [
        {
          id: "1",
          text: "A",
          status: "pending",
          check: "node a",
          files: ["a"],
        },
        { id: "2", text: "B", status: "pending", after: ["1"] },
      ],
      updatedAt: "2026-11-06T12:00:00.000Z",
    };
    const plan = planFromToolArgs({
      items: [
        { id: "1", text: "A", status: "in_progress" },
        { id: "2", text: "B", status: "pending" },
      ],
    });
    expect(plan.items[0]).toMatchObject({ check: "node a", files: ["a"] });
    expect(plan.items[1].after).toEqual(["1"]);
  });
});
