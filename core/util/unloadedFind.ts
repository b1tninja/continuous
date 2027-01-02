/**
 * Find inside the part of one chat that was left on disk
 * (unloadedHistory.ts). Core matches the messages the stubs stand for and
 * answers with their indexes only, so the chat loads just the stretch
 * around the match the person goes to.
 *
 * Like find in the chat, the match is literal. Like search in History
 * (sessionSearch.ts), only the text of user and assistant messages is
 * searched: tool output stays unread.
 *
 * Plain TypeScript with no node imports: core and the GUI share it.
 */

/** Shorter queries than this are not searched for in unloaded history. */
export const UNLOADED_FIND_MIN_CHARS = 2;
/** Longer queries than this are refused. */
export const UNLOADED_FIND_MAX_CHARS = 1_000;

export interface UnloadedFind {
  query: string;
  caseSensitive?: boolean;
}

export interface UnloadedFound {
  query: string;
  /** History indexes of the messages that hold the query, oldest first. */
  matches: number[];
}

export function isUnloadedFind(value: unknown): value is UnloadedFind {
  const f = value as UnloadedFind | undefined;
  return (
    !!f &&
    typeof f === "object" &&
    typeof f.query === "string" &&
    f.query.length > 0 &&
    f.query.length <= UNLOADED_FIND_MAX_CHARS
  );
}

/** Whether a message of this role is searched. */
export function isFindableRole(role: unknown): boolean {
  return role === "user" || role === "assistant";
}

/** The text parts of a message's content. */
export function findableText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && typeof part.text === "string"
        ? part.text
        : "",
    )
    .filter(Boolean)
    .join("\n");
}

/** Whether a message's content holds the query. */
export function unloadedMatcher(
  find: UnloadedFind,
): (content: unknown) => boolean {
  const fold = (s: string) => (find.caseSensitive ? s : s.toLowerCase());
  const needle = fold(find.query);
  return (content) => {
    const text = findableText(content);
    return !!text && fold(text).includes(needle);
  };
}
