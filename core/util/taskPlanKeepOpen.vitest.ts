import { describe, expect, test } from "vitest";

import type { TaskPlan } from "../index.js";

import { buildTaskPlan } from "./taskPlan.js";

function eight(): TaskPlan {
  const built = buildTaskPlan(
    Array.from({ length: 8 }, (_, i) => ({ text: `To-do ${i + 1}` })),
  );
  if (!built.ok) throw new Error(built.error);
  return built.plan;
}

function update(items: unknown[], previous: TaskPlan) {
  const built = buildTaskPlan(items, { previous, keepOpen: true });
  if (!built.ok) throw new Error(built.error);
  return built.plan.items;
}

describe("a partial update while building from a plan", () => {
  test("found in a real session: two items sent, six to-dos kept", () => {
    const items = update(
      [
        { id: "1", text: "To-do 1", status: "completed" },
        { id: "2", text: "To-do 2", status: "in_progress" },
      ],
      eight(),
    );
    expect(items).toHaveLength(8);
    expect(items.slice(0, 3).map((i) => i.status)).toEqual([
      "completed",
      "in_progress",
      "pending",
    ]);
  });

  test("an item named by id may leave out its text", () => {
    const items = update([{ id: "1", text: "", status: "completed" }], eight());
    expect(items[0]).toMatchObject({ text: "To-do 1", status: "completed" });
  });

  test("an unknown id with no text is still refused", () => {
    expect(
      buildTaskPlan([{ id: "99", text: "" }], {
        previous: eight(),
        keepOpen: true,
      }).ok,
    ).toBe(false);
  });

  test("keeps what the update did not say, and the place in the list", () => {
    const first = buildTaskPlan([
      { text: "A", check: "node a" },
      { text: "B" },
    ]);
    if (!first.ok) throw new Error(first.error);
    const items = update([{ id: "2", status: "completed" }], first.plan);
    expect(items.map((i) => i.text)).toEqual(["A", "B"]);
    expect(items[0].check).toBe("node a");
  });

  test("a new item goes last", () => {
    const items = update([{ text: "Extra" }], eight());
    expect(items.at(-1)?.text).toBe("Extra");
    expect(items).toHaveLength(9);
  });

  test("moving on takes the old item out of progress", () => {
    const started = update([{ id: "1", status: "in_progress" }], eight());
    const plan: TaskPlan = {
      items: started,
      updatedAt: "2026-11-08T00:00:00Z",
    };
    const items = update([{ id: "2", status: "in_progress" }], plan);
    expect(items[0].status).toBe("pending");
    expect(items[1].status).toBe("in_progress");
  });

  test("planning still replaces: open items left out are removed", () => {
    const built = buildTaskPlan([{ text: "To-do 1" }], { previous: eight() });
    if (!built.ok) throw new Error(built.error);
    expect(built.plan.items).toHaveLength(1);
  });

  test("an item named without a status keeps the status it has", () => {
    const first = buildTaskPlan([
      { text: "A", status: "completed" },
      { text: "B", status: "in_progress" },
      { text: "C" },
    ]);
    if (!first.ok) throw new Error(first.error);
    const items = update(
      [
        { id: "1", note: "shipped" },
        { id: "2", note: "halfway" },
      ],
      first.plan,
    );
    expect(items.map((i) => i.status)).toEqual([
      "completed",
      "in_progress",
      "pending",
    ]);
    expect(items[1].note).toBe("halfway");
  });

  test("a new item without a status is still pending", () => {
    const items = update([{ text: "Brand new" }], eight());
    expect(items[8].status).toBe("pending");
  });

  test("two items in progress are named, with the change that fixes it", () => {
    const built = buildTaskPlan(
      [
        { id: "1", text: "To-do 1", status: "in_progress" },
        { id: "3", text: "To-do 3", status: "in_progress" },
      ],
      { previous: eight(), keepOpen: true },
    );
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toContain("1");
    expect(built.error).toContain("3");
    expect(built.error).toMatch(/Keep one in_progress/);
    expect(built.error).toMatch(/pending or completed/);
  });

  test("two items without ids are named by their number in the list", () => {
    const built = buildTaskPlan([
      { text: "A", status: "in_progress" },
      { text: "B" },
      { text: "C", status: "in_progress" },
    ]);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toContain("item 1");
    expect(built.error).toContain("item 3");
  });
});
