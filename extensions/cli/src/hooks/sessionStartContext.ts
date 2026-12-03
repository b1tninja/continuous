/**
 * Context a `SessionStart` hook asked to add to the conversation. The hook
 * runs before the person has typed anything, so the text waits here and is
 * added to the first prompt that is sent (promptHook.ts), once.
 */

let pending: string | undefined;

/** Keeps the context from a SessionStart run; an empty run clears it. */
export function setSessionStartContext(context: string | undefined): void {
  pending = context && context.length > 0 ? context : undefined;
}

/** The waiting context, once: a second call returns undefined. */
export function takeSessionStartContext(): string | undefined {
  const context = pending;
  pending = undefined;
  return context;
}
