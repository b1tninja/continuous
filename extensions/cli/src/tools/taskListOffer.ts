/**
 * Whether the TaskList tool stays in the request's tool list (ROADMAP C70).
 *
 * The tool list sits in front of the cache breakpoints, so adding TaskList the
 * first time a plan leaves a list changes the tools segment and rebuilds the
 * whole cached prefix mid-conversation. Offering it from the first agent
 * request puts the tool in the prefix once. The cost is about 455 tokens of
 * description on every request, so it is behind a flag until the bench shows
 * the model does not over-call it.
 */

/** True when CONTINUE_TASK_LIST_FROM_START is "1" or "true" (default off). */
export function taskListFromStartEnabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

export interface TaskListOfferInput {
  mode: string;
  /** A loop item is running: it reports with FinishItem and the loop owns the list. */
  loopItem: boolean;
  /** The session already holds a task list (a plan left one). */
  hasItems: boolean;
  /** CONTINUE_TASK_LIST_FROM_START. */
  fromStart: boolean;
}

export function offersTaskList(input: TaskListOfferInput): boolean {
  // Plan mode never offers it: PresentPlan's to-dos become the list.
  if (input.mode === "plan") return false;
  // A loop item reports with FinishItem; the loop owns the list.
  if (input.loopItem) return false;
  return input.hasItems || input.fromStart;
}
