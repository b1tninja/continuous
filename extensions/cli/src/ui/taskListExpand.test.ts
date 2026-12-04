import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  EXPANDED_TASK_ROWS,
  expandedTaskLines,
  isTaskListExpanded,
  onTaskListExpandedChange,
  resetTaskListExpanded,
  toggleTaskListExpanded,
  type ExpandItem,
} from "./taskListExpand.js";

function items(count: number, status: ExpandItem["status"]): ExpandItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    text: `step ${i + 1}`,
    status,
  }));
}

describe("task list expand toggle", () => {
  beforeEach(() => resetTaskListExpanded());

  it("starts closed and flips on each toggle", () => {
    expect(isTaskListExpanded()).toBe(false);
    expect(toggleTaskListExpanded()).toBe(true);
    expect(isTaskListExpanded()).toBe(true);
    expect(toggleTaskListExpanded()).toBe(false);
  });

  it("tells listeners until they unsubscribe", () => {
    const seen = vi.fn();
    const off = onTaskListExpandedChange(seen);
    toggleTaskListExpanded();
    off();
    toggleTaskListExpanded();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledWith(true);
  });
});

describe("expandedTaskLines", () => {
  it("shows every item with its marker when they fit", () => {
    const lines = expandedTaskLines([
      { id: "1", text: "write test", status: "completed" },
      { id: "2", text: "fix it", status: "in_progress" },
      { id: "3", text: "ship", status: "blocked", note: "waits on review" },
    ]);
    expect(lines).toEqual([
      "[x] 1. write test",
      "[>] 2. fix it",
      "[!] 3. ship (waits on review)",
    ]);
  });

  it("keeps the item in progress in view and counts the rest", () => {
    const list = items(30, "completed");
    list[24].status = "in_progress";
    const lines = expandedTaskLines(list);
    expect(lines).toHaveLength(EXPANDED_TASK_ROWS + 1);
    expect(lines.some((l) => l.startsWith("[>] 25."))).toBe(true);
    expect(lines.at(-1)).toBe("(18 more not shown)");
  });

  it("starts at the top when nothing has begun", () => {
    const lines = expandedTaskLines(items(20, "pending"));
    expect(lines[0]).toBe("[ ] 1. step 1");
  });
});
