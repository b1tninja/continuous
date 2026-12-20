/**
 * The workers of a Loop parallel wave that are live in this window, by the
 * session that started the wave and then by item id: their abort
 * controllers, for the inbox row's Stop, the loop's Stop and "Stop now".
 * Item ids are unique only within a session's plan, so two sessions' waves
 * may both have an item "3"; the session key keeps them apart, and Stop in
 * one session ends only that session's workers. Nothing here is serialized;
 * after a reload the loop comes back stopped (restoreLoop) and the worktrees
 * are left for the person.
 */
const workers = new Map<string, Map<string, AbortController>>();

export const WORKER_STOPPED_BY_USER = "Stopped by the user";
export const WORKERS_STOPPED_WITH_LOOP = "The loop was stopped";

/**
 * Records a worker of `sessionId`'s wave; the returned function removes it,
 * and is called when the worker's run ends.
 */
export function registerLoopWorker(
  sessionId: string,
  itemId: string,
  controller: AbortController,
): () => void {
  let session = workers.get(sessionId);
  if (!session) {
    session = new Map();
    workers.set(sessionId, session);
  }
  session.set(itemId, controller);
  return () => {
    const current = workers.get(sessionId);
    if (current?.get(itemId) !== controller) return;
    current.delete(itemId);
    if (!current.size) workers.delete(sessionId);
  };
}

/** The sessions to look in: one, or every session when none is named. */
function sessionsOf(
  sessionId: string | undefined,
): Map<string, AbortController>[] {
  if (sessionId === undefined) return [...workers.values()];
  const session = workers.get(sessionId);
  return session ? [session] : [];
}

/**
 * The row's Stop: ends one worker; the item's run ends without its report.
 * Without a session id, the item's worker in any session ends.
 */
export function stopLoopWorker(itemId: string, sessionId?: string): boolean {
  let stopped = false;
  for (const session of sessionsOf(sessionId)) {
    const controller = session.get(itemId);
    if (!controller) continue;
    controller.abort(new Error(WORKER_STOPPED_BY_USER));
    stopped = true;
  }
  return stopped;
}

/**
 * The loop's Stop and "Stop now": every worker of the session's wave ends.
 * Without a session id, every session's workers end.
 */
export function abortLoopWorkers(
  reason = WORKERS_STOPPED_WITH_LOOP,
  sessionId?: string,
): number {
  let count = 0;
  for (const session of sessionsOf(sessionId)) {
    for (const controller of session.values()) {
      controller.abort(new Error(reason));
      count++;
    }
  }
  return count;
}

/** Whether the item's worker runs: in the session named, or in any session. */
export function isLoopWorkerLive(itemId: string, sessionId?: string): boolean {
  return sessionsOf(sessionId).some((session) => session.has(itemId));
}

/** The item ids of live workers: of the session named, or of every session. */
export function liveLoopWorkers(sessionId?: string): string[] {
  return sessionsOf(sessionId).flatMap((session) => [...session.keys()]);
}
