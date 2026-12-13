import type { ChatHistoryItem } from "../index.js";
import {
  indexResults,
  resultId,
  staleResults,
  type ResultKind,
} from "./historyIndex";

/**
 * The checkpoint index: a short list, written after a conversation summary,
 * of the tool results the summary replaced that are still worth knowing
 * about, each with the id `recall` returns it by. A summary says what was
 * done; this says what can still be read word for word, so the model does
 * not have to guess whether a file it read 200 turns ago is recoverable or
 * read the file again to find out.
 *
 * The list is made once, when the summary is made, and saved inside it, so
 * the request's bytes do not change afterwards. It is capped in entries and
 * in characters: what it leaves out, `search_history` still finds.
 *
 * Plain TypeScript with no node imports: core and the CLI share it, and the
 * replay harness (contextReplay.ts) uses the same choice of entries to count
 * how many references to compacted results the list covers.
 */

export const CHECKPOINT_MAX_ENTRIES = 24;
export const CHECKPOINT_MAX_CHARS = 2000;
/** A result shorter than this is not worth a line: the summary carries it. */
export const CHECKPOINT_MIN_RESULT_CHARS = 400;
export const CHECKPOINT_LABEL_CHARS = 72;
export const CHECKPOINT_HEADING = "Earlier tool results you can read again";

/** What the choice of entries needs to know of a result. */
export interface CheckpointCandidate {
  ordinal: number;
  kind: ResultKind;
  pathKey?: string;
  /** The same call again has the same key. */
  argKey?: string;
  chars: number;
  error: boolean;
  /** A later call replaced it (a re-read, the same call again). */
  stale: boolean;
}

/**
 * The ordinals the index lists, oldest first: the newest results first when
 * there are too many, one per file read and one per identical call, and
 * never a result a later call replaced, a failed call or a short result.
 */
export function pickCheckpointEntries(
  candidates: readonly CheckpointCandidate[],
  maxEntries = CHECKPOINT_MAX_ENTRIES,
): number[] {
  const seen = new Set<string>();
  const picked: number[] = [];
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (picked.length >= maxEntries) break;
    const c = candidates[i];
    if (c.stale || c.error || c.chars < CHECKPOINT_MIN_RESULT_CHARS) continue;
    // What an edit returned is the edit's own confirmation, not content
    if (c.kind === "write") continue;
    const key =
      c.kind === "read" && c.pathKey
        ? `read:${c.pathKey}`
        : c.argKey
          ? `call:${c.argKey}`
          : undefined;
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    picked.push(c.ordinal);
  }
  return picked.reverse();
}

export interface CheckpointToolNames {
  recall: string;
  search: string;
}

/** The names in the IDE; the CLI passes its own. */
export const CHECKPOINT_TOOL_NAMES: CheckpointToolNames = {
  recall: "recall",
  search: "search_history",
};

export interface CheckpointOptions {
  maxEntries?: number;
  maxChars?: number;
}

const size = (chars: number) =>
  chars >= 10_000 ? `${Math.round(chars / 1000)}k chars` : `${chars} chars`;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 3)}...` : text;

/**
 * The index for a summary that replaces `history[0..upTo]`, or "" when
 * nothing in that span is worth a line.
 */
export function checkpointIndex(
  history: readonly ChatHistoryItem[],
  upTo: number,
  names: CheckpointToolNames,
  options: CheckpointOptions = {},
): string {
  const all = indexResults(history);
  // Stale against the whole history: a read replaced after the summary is
  // in the request again, and needs no line here
  const stale = staleResults(all, { edited: false });
  const covered = all.filter((r) => r.at <= upTo && !r.removed && !r.note);
  const picked = new Set(
    pickCheckpointEntries(
      covered.map((r) => ({
        ordinal: r.ordinal,
        kind: r.kind,
        pathKey: r.pathKey,
        argKey: r.argKey,
        chars: r.text.length,
        error: r.error,
        stale: stale.has(r.ordinal),
      })),
      options.maxEntries ?? CHECKPOINT_MAX_ENTRIES,
    ),
  );
  if (!picked.size) return "";

  const head = `${CHECKPOINT_HEADING} (${names.recall} with the id returns the full text):`;
  const tail = (left: number) =>
    left > 0
      ? `${left} more ${left === 1 ? "is" : "are"} not listed: ${names.search} finds them by keyword.`
      : "";
  const maxChars = options.maxChars ?? CHECKPOINT_MAX_CHARS;
  const total = covered.length;

  // Newest first when the cap cuts, then printed oldest first
  const lines: string[] = [];
  let used = head.length;
  for (const r of covered.filter((c) => picked.has(c.ordinal)).reverse()) {
    const line = `${resultId(r.ordinal)} ${clip(r.label, CHECKPOINT_LABEL_CHARS)}, ${size(r.text.length)}`;
    const closing = tail(total - lines.length - 1);
    if (used + line.length + 1 + closing.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  if (!lines.length) return "";
  return [head, ...lines.reverse(), tail(total - lines.length)]
    .filter(Boolean)
    .join("\n");
}

/** `summary` with the index after it; the summary unchanged when there is no index. */
export function withCheckpointIndex(summary: string, index: string): string {
  if (!index || summary.includes(CHECKPOINT_HEADING)) return summary;
  return `${summary.trimEnd()}\n\n${index}`;
}
