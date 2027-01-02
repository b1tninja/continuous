/**
 * `history/loadRange` with `find`: which of the stubs of a range stand for
 * a message that holds the query (unloadedFind.ts). Reads only, and sends
 * back indexes, never the messages.
 *
 * Node only.
 */
import type { SessionHistoryRange } from "./sessionRange.js";
import { isUnloadedFind, unloadedMatcher } from "./unloadedFind.js";
import {
  UNLOADED_NOT_READ,
  type UnloadedHistoryStore,
} from "./unloadedHistoryStore.js";

/** Items matched between two turns of the event loop. */
const ITEMS_PER_TURN = 200;

const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));

/**
 * Searches the stubs `expect` names in `[from, to)`. The caller sends null
 * for items it searches itself or that hold no message text. Throws when a
 * stub's item cannot be read, so that a gap is not taken for no match.
 */
export async function findInUnloaded(
  store: UnloadedHistoryStore,
  sessionId: string,
  from: unknown,
  to: unknown,
  expect: unknown,
  find: unknown,
): Promise<SessionHistoryRange> {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    (from as number) < 0 ||
    !Array.isArray(expect) ||
    expect.length !== (to as number) - (from as number) ||
    !isUnloadedFind(find)
  ) {
    throw new Error(UNLOADED_NOT_READ);
  }
  const start = from as number;
  const holds = unloadedMatcher({
    query: find.query,
    caseSensitive: find.caseSensitive === true,
  });
  const contentOf = store.contentFinder(sessionId);
  const matches: number[] = [];
  let read = 0;
  for (let i = 0; i < expect.length; i++) {
    const handle = expect[i];
    if (handle === null) continue;
    const content = contentOf(handle);
    if (content === undefined) throw new Error(UNLOADED_NOT_READ);
    if (holds(content)) matches.push(start + i);
    if (++read % ITEMS_PER_TURN === 0) await yieldToLoop();
  }
  return {
    sessionId,
    from: start,
    to: to as number,
    length: to as number,
    items: [],
    checkpoints: [],
    found: { query: find.query, matches },
  };
}
