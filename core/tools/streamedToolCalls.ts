/**
 * Which call a streamed tool-call delta belongs to, for the IDE's reducer
 * (gui/src/redux/slices/sessionSlice.ts) and the CLI's stream
 * (extensions/cli/src/stream/streamChatResponse.helpers.ts), so both merge a
 * stream the same way.
 *
 * Providers disagree on what a fragment carries. OpenAI sends the id and the
 * name on the first delta and the index on every one; Bedrock's converter
 * sends no index; some OpenAI-compatible servers send the index only after
 * the first delta, the id only after the first delta, or a new id on every
 * delta. Matching only by id, then by index, then "the last call when there is
 * neither" turned a fragment that matched nothing into a new call with no
 * name, answered "There is no tool named ." while the real call ran without
 * its arguments.
 *
 * The rule here: a delta that carries no name never starts a call while there
 * is one it can continue. A name is what a new call starts with.
 */

/** What the matcher needs to know of a call assembled so far. */
export interface StreamedCallKey {
  /** The provider's id; empty when none came yet. */
  id: string;
  /** The stream index, once a delta gave one. */
  index?: number;
  name: string;
}

/** The parts of a delta the matcher reads. */
export interface StreamedDeltaKey {
  id?: string;
  index?: number;
  function?: { name?: string };
}

export interface DeltaMatch {
  /** The call to merge into, or -1 to start a new call. */
  at: number;
  /**
   * The delta's id is not the matched call's (a server that sends a new id on
   * every delta): merge it without its id, so the call keeps its first one.
   */
  dropId: boolean;
}

/** One name the other continues (`read` then `read_file`), or the same name. */
function sameNameSoFar(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

function findLast<T>(items: readonly T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (test(items[i])) return i;
  }
  return -1;
}

export function matchStreamedToolCall(
  delta: StreamedDeltaKey,
  calls: readonly StreamedCallKey[],
): DeltaMatch {
  const id = delta.id || undefined;
  const name = delta.function?.name || "";
  const index = typeof delta.index === "number" ? delta.index : undefined;
  const differentId = (at: number) =>
    !!id && !!calls[at].id && calls[at].id !== id;

  if (id) {
    const at = findLast(calls, (c) => c.id === id);
    if (at >= 0) return { at, dropId: false };
  }
  if (index !== undefined) {
    const at = findLast(calls, (c) => c.index === index);
    if (at >= 0) {
      // Another id with a name at the same index is another call: the
      // Gemini and Anthropic adapters give every call index 0 and tell calls
      // apart by id (two read_file calls in parallel included)
      if (differentId(at) && name) {
        return { at: -1, dropId: false };
      }
      return { at, dropId: differentId(at) };
    }
    // A new id at a new index is a new call, named or not
    if (id) return { at: -1, dropId: false };
  }
  if (calls.length === 0) return { at: -1, dropId: false };
  // The call whose first delta came without an index
  const unindexed = findLast(calls, (c) => c.index === undefined);
  if (name) {
    // Neither id nor index: a single call streamed as fragments, its name
    // in parts or in full each time
    if (!id && index === undefined) {
      return { at: calls.length - 1, dropId: false };
    }
    // The same name again, now with an index: that call, still streaming its
    // name in full each time. Any other name starts a call.
    if (
      !id &&
      index !== undefined &&
      unindexed >= 0 &&
      calls[unindexed].name &&
      sameNameSoFar(calls[unindexed].name, name)
    ) {
      return { at: unindexed, dropId: false };
    }
    return { at: -1, dropId: false };
  }
  // No name: a fragment of a call already open
  const at =
    index !== undefined && unindexed >= 0 ? unindexed : calls.length - 1;
  return { at, dropId: differentId(at) };
}

/**
 * A call that came with no name and no arguments: a stray delta, not a call.
 * It is dropped before anything answers it.
 */
export function isPhantomToolCall(name: string, args: string | undefined) {
  if (name.trim() !== "") return false;
  const text = (args ?? "").trim();
  return text === "" || text === "{}";
}
