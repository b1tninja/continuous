/**
 * Saves of a session that have been asked for but are not yet queued with
 * `saveSessionToCore` (the title is still being generated). Leaving a session
 * waits for them (sessionOpenMiddleware), so core is told the session is
 * closed only after its last save, which would otherwise mark it open again.
 */
const pending = new Map<string, Set<Promise<void>>>();

/** Marks a save of `sessionId` as under way; call the returned function when it has settled. */
export function trackPendingSave(sessionId: string): () => void {
  let done: () => void = () => {};
  const promise = new Promise<void>((resolve) => (done = resolve));
  const set = pending.get(sessionId) ?? new Set();
  set.add(promise);
  pending.set(sessionId, set);
  return () => {
    set.delete(promise);
    if (set.size === 0 && pending.get(sessionId) === set) {
      pending.delete(sessionId);
    }
    done();
  };
}

/** Resolves once no save of `sessionId` is marked as under way. */
export async function pendingSavesSettled(sessionId: string): Promise<void> {
  for (;;) {
    const set = pending.get(sessionId);
    if (!set || set.size === 0) return;
    await Promise.all([...set]);
  }
}
