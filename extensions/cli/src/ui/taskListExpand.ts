import { TASK_STATUS_MARKERS } from "core/util/taskPlan.js";

/** The parts of a task list item the expanded view reads. */
export interface ExpandItem {
  id: string;
  text: string;
  status: keyof typeof TASK_STATUS_MARKERS;
  note?: string;
}

/** Rows the expanded list takes above the prompt before it folds the rest. */
export const EXPANDED_TASK_ROWS = 12;

let expanded = false;
const listeners = new Set<(value: boolean) => void>();

export function isTaskListExpanded(): boolean {
  return expanded;
}

/** Ctrl+T: opens or closes the read-only list under the one-line strip. */
export function toggleTaskListExpanded(): boolean {
  expanded = !expanded;
  for (const listener of listeners) listener(expanded);
  return expanded;
}

export function onTaskListExpandedChange(
  listener: (value: boolean) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook: back to the closed state with no listeners. */
export function resetTaskListExpanded(): void {
  expanded = false;
  listeners.clear();
}

function itemLine(item: ExpandItem): string {
  const line = `${TASK_STATUS_MARKERS[item.status]} ${item.id}. ${item.text}`;
  if (item.note && (item.status === "blocked" || item.status === "cancelled")) {
    return `${line} (${item.note})`;
  }
  return line;
}

/**
 * The lines of the expanded list. When there are more items than rows, the
 * window follows the current item (the first one in progress, else the first
 * not done) so the work in hand stays in view, and a last line says how many
 * are out of sight.
 */
export function expandedTaskLines(
  items: readonly ExpandItem[],
  maxRows: number = EXPANDED_TASK_ROWS,
): string[] {
  if (items.length <= maxRows) return items.map(itemLine);
  const inProgress = items.findIndex((i) => i.status === "in_progress");
  const pending = items.findIndex((i) => i.status === "pending");
  const focus = inProgress >= 0 ? inProgress : Math.max(0, pending);
  const start = Math.min(
    Math.max(0, focus - Math.floor(maxRows / 2)),
    items.length - maxRows,
  );
  const lines = items.slice(start, start + maxRows).map(itemLine);
  lines.push(`(${items.length - maxRows} more not shown)`);
  return lines;
}
