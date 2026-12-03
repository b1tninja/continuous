/**
 * Fitting a request into the model's window when compaction has not made
 * room. Items are removed from the end of the history, the newest first,
 * until the request fits (`pruneLastMessage` in compaction.ts decides how
 * many go at a time so that a tool call is never left without its result).
 *
 * Two rules the loop did not have before:
 *  - The person's latest message is never removed. Without it the model
 *    answers an older turn and the person is not told why. When only that
 *    message and what is before it are left and the request still does not
 *    fit, the request fails with a message that says what to do.
 *  - Whatever is removed is said, once per request.
 */

/** One history item, as far as fitting needs to see it. */
interface FitItem {
  message: { role: string };
}

/** What a validation says, as far as fitting needs to see it. */
interface FitCheck {
  isValid: boolean;
  error?: string;
}

export interface PruneToFitResult<T, V> {
  /** The history to send. */
  history: T[];
  /** The check of that history. */
  validation: V;
  /** How many items were left out, from the end. */
  removed: number;
  /** Pruning stopped because the next step would remove the person's latest message. */
  stoppedAtPersonMessage: boolean;
}

export function pruneToFit<T extends FitItem, V extends FitCheck>(
  history: T[],
  validate: (history: T[]) => V,
  prune: (history: T[]) => T[],
): PruneToFitResult<T, V> {
  let current = history;
  let validation = validate(current);
  let stoppedAtPersonMessage = false;
  const lastUser = history.map((item) => item.message.role).lastIndexOf("user");

  while (current.length > 1 && !validation.isValid) {
    const pruned = prune(current);
    if (pruned.length === current.length) break;
    if (lastUser >= 0 && pruned.length <= lastUser) {
      stoppedAtPersonMessage = true;
      break;
    }
    current = pruned;
    validation = validate(current);
  }

  return {
    history: current,
    validation,
    removed: history.length - current.length,
    stoppedAtPersonMessage,
  };
}

/** What the person is told when items were left out and the request went on. */
export function prunedNotice(removed: number): string {
  const items = removed === 1 ? "item" : "items";
  return `The conversation no longer fits the model's context window, so the newest ${removed} ${items} (tool calls and their results) were left out of this request. Your message is kept. Run /compact to make room, or lower maxTokens if it reserves most of the window.`;
}

/** The error when the request cannot be made to fit. */
export function cannotFitMessage(
  result: Pick<
    PruneToFitResult<unknown, FitCheck>,
    "removed" | "stoppedAtPersonMessage" | "validation"
  >,
): string {
  const detail = result.validation.error ?? "the request is too large";
  if (!result.stoppedAtPersonMessage) {
    return `Context length validation failed: ${detail}`;
  }
  const tried =
    result.removed > 0
      ? ` even with the newest ${result.removed} ${result.removed === 1 ? "item" : "items"} left out`
      : "";
  return `Context length validation failed: ${detail}. The request does not fit${tried}, and your latest message is never left out to make room. Run /compact, or lower maxTokens if it reserves most of the window.`;
}
