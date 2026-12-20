import { describe, expect, test } from "vitest";

import type { TaskPlan } from "../index.js";

import { buildTaskPlan } from "./taskPlan.js";

/** A plan whose items carry what the model's schema has no field for. */
function planned(): TaskPlan {
  const built = buildTaskPlan(
    [
      { text: "A", check: "node a", files: "src/a.ts", model: "Opus" },
      { text: "B", after: "1", check: "node b" },
    ],
    { reset: true, updatedBy: "user" },
  );
  if (!built.ok) throw new Error(built.error);
  return built.plan;
}

/** What the model sends: only the fields its schema carries. */
const wholeList = [
  { id: "1", text: "A", status: "in_progress" },
  { id: "2", text: "B", status: "pending" },
];

describe("a whole list from the model keeps the fields it cannot send", () => {
  for (const keepOpen of [true, false]) {
    test(`keepOpen ${keepOpen}: check, files, model and after survive`, () => {
      const built = buildTaskPlan(wholeList, {
        previous: planned(),
        keepOpen,
        keepUnsentFields: true,
      });
      if (!built.ok) throw new Error(built.error);
      expect(built.plan.items[0]).toMatchObject({
        check: "node a",
        files: ["src/a.ts"],
        model: "Opus",
        status: "in_progress",
      });
      expect(built.plan.items[1]).toMatchObject({
        check: "node b",
        after: ["1"],
      });
    });
  }

  test("a field sent empty is cleared", () => {
    const built = buildTaskPlan(
      [
        { id: "1", text: "A", check: "", files: [], model: null },
        { id: "2", text: "B", after: [] },
      ],
      { previous: planned(), keepUnsentFields: true },
    );
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items[0].check).toBeUndefined();
    expect(built.plan.items[0].files).toBeUndefined();
    // null counts as not sent: models send null for an absent field
    expect(built.plan.items[0].model).toBe("Opus");
    expect(built.plan.items[1].after).toBeUndefined();
    expect(built.plan.items[1].check).toBe("node b");
  });

  test("a field sent with a value replaces the old one", () => {
    const built = buildTaskPlan([{ id: "1", text: "A", check: "node z" }], {
      previous: planned(),
      keepUnsentFields: true,
      keepOpen: true,
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items[0].check).toBe("node z");
  });

  test("after drops a reference to an item the list no longer has", () => {
    const built = buildTaskPlan([{ id: "2", text: "B" }], {
      previous: planned(),
      keepUnsentFields: true,
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items.find((i) => i.id === "2")?.after).toBeUndefined();
  });

  test("a new item with a reused text takes the old item's fields", () => {
    const built = buildTaskPlan(
      [{ text: "A", status: "pending" }, { text: "B" }],
      { previous: planned(), keepUnsentFields: true },
    );
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items[0].check).toBe("node a");
  });

  test("without the option, a plan file's removed line still removes it", () => {
    const built = buildTaskPlan(wholeList, { previous: planned() });
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items[0].check).toBeUndefined();
  });
});
