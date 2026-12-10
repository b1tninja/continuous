import { structuredPatch } from "diff";

import type { ChatHistoryItem, ToolCallState } from "../index.js";

/**
 * Reads the context already holds (plans/research: 44% of tool-result tokens
 * in the owner's sessions were re-reads of a file already known, and 89% of
 * those happened while the earlier copy was still in the conversation).
 *
 * At insertion only: when a read is about to return text the conversation
 * already holds verbatim, the new result becomes a short note that points at
 * that copy; when the file changed, a compact diff against the copy. Nothing
 * already sent is rewritten, so the cached prompt prefix is untouched.
 *
 * The full text is always one request away: a read of the file in the round of
 * calls right after a note (or the same round) returns the whole text. That is
 * the sure way to get it for a model that does not follow the pointer, and it
 * cannot loop: two reads in a row always end with the full text. A read much
 * later, after other work, gets a note again when the copy is still held. A
 * parameter
 * was the alternative, but it changes every tool list sent (and its cache)
 * and needs a model that reads parameter descriptions, which the models that
 * need the fallback most are the least likely to do.
 *
 * Plain TypeScript with no node imports: the GUI and the CLI share it.
 */

/** Marks a result that points at an earlier copy. */
export const READ_HELD_TAG = "[already in context]";
/** Marks a result that is a diff against an earlier copy. */
export const READ_DIFF_TAG = "[changed since your read]";
/** A file shorter than this is returned whole: the note would not save much. */
export const MIN_DEDUP_CHARS = 400;
/** A diff is sent only when it is at most this share of the fresh text. */
export const MAX_DIFF_SHARE = 0.5;
/** Unchanged lines shown around each change in a diff. */
export const DIFF_CONTEXT_LINES = 2;

/** What one earlier tool call left in the conversation for a file. */
export type HeldFact =
  | {
      kind: "copy";
      key: string;
      /** The text as the model saw it. */
      text: string;
      /** 1-based line of the file the text starts at. */
      startLine: number;
      /** The text is the whole file. */
      whole: boolean;
      /** A read, or the agent's own whole-file write. */
      source: "read" | "write";
      tool: string;
    }
  | { kind: "note"; key: string };

export interface HeldCopy {
  key: string;
  lines: string[];
  startLine: number;
  whole: boolean;
  source: "read" | "write";
  tool: string;
  /** Position among the tool results of the window, 0 first. */
  position: number;
}

export interface HeldWindow {
  /** Newest last. */
  copies: HeldCopy[];
  /**
   * Files whose newest result is a note of this module, given in the round
   * of tool calls before this one (or this one): the next read is full.
   */
  lastWasNote: Set<string>;
  /** Tool results in the window. */
  results: number;
}

/** Reads a fact from a finished tool call, or undefined when it holds none. */
export type DescribeHeld = (
  state: ToolCallState,
  item: ChatHistoryItem,
) => HeldFact | undefined;

/** Line endings, a byte order mark and trailing newlines do not count. */
export function normalizeFileText(text: string): string {
  return text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}

/** One key per file: a URI or a path, any slash, drive letter case ignored. */
export function fileKey(uriOrPath: string): string {
  let s = uriOrPath.trim();
  try {
    s = decodeURIComponent(s);
  } catch {}
  s = s.replace(/\\/g, "/").replace(/^file:\/*/i, "/");
  // A Windows path: the file system ignores case
  if (/^\/?[a-zA-Z]:\//.test(s)) s = s.replace(/^\//, "").toLowerCase();
  return s.replace(/\/+/g, "/");
}

/** True when a result text is one of this module's notes. */
export function isReadDedupNote(content: string | undefined): boolean {
  return (
    typeof content === "string" &&
    (content.startsWith(READ_HELD_TAG) || content.startsWith(READ_DIFF_TAG))
  );
}

/**
 * What `history` holds, as it will be sent. The caller passes only the part
 * after the newest summary (what a compaction replaced is not sent); items and
 * results the person took out with "Choose what to keep" are skipped here.
 */
export function heldWindow(
  history: readonly ChatHistoryItem[],
  describe: DescribeHeld,
): HeldWindow {
  const copies: HeldCopy[] = [];
  /** The item of each file's newest result, while that result is a note. */
  const noteAt = new Map<string, number>();
  const rounds: number[] = [];
  let results = 0;
  for (const [index, item] of history.entries()) {
    if (item.toolCallStates?.length) rounds.push(index);
    if (item.removedByUser?.turn) continue;
    const removed = item.removedByUser?.toolResults ?? [];
    for (const state of item.toolCallStates ?? []) {
      if (state.status !== "done" && state.status !== "errored") continue;
      if (!state.output?.length) continue;
      const position = results++;
      if (state.status !== "done" || removed.includes(state.toolCallId)) {
        continue;
      }
      const fact = describe(state, item);
      if (!fact) continue;
      if (fact.kind === "note") {
        noteAt.set(fact.key, index);
        continue;
      }
      // A read of the file says what its newest result was; a write does not
      // count as a read the model asked for
      if (fact.source === "read") noteAt.delete(fact.key);
      copies.push({
        key: fact.key,
        lines: normalizeFileText(fact.text).split("\n"),
        startLine: fact.startLine,
        whole: fact.whole,
        source: fact.source,
        tool: fact.tool,
        position,
      });
    }
  }
  // The model asked again right after a note: in the round that holds this
  // call or the one before it. A read much later gets a note again.
  const recent = new Set(rounds.slice(-2));
  const lastWasNote = new Set(
    [...noteAt].filter(([, at]) => recent.has(at)).map(([key]) => key),
  );
  return { copies, lastWasNote, results };
}

export interface ReadRequest {
  key: string;
  /** The path as the model wrote it or as results name it. */
  path: string;
  /** The read tool, named in the note as the way to read again. */
  tool: string;
  /** The lines asked for (1-based, inclusive); undefined for the whole file. */
  range?: { start: number; end: number };
}

export type ReadDedupOutcome =
  | { kind: "full" }
  | { kind: "held"; text: string }
  | { kind: "diff"; text: string };

export interface ReadDedupOptions {
  /** The setting; default true. */
  enabled?: boolean;
  /**
   * The conversation is near the model's window, where the oldest messages
   * can be left out of a request: an older copy may not be sent.
   */
  nearLimit?: boolean;
}

function ago(window: HeldWindow, copy: HeldCopy): string {
  const n = window.results - copy.position;
  return n <= 1 ? "the previous tool result" : `${n} tool results ago`;
}

function heldSpan(copy: HeldCopy): string {
  if (copy.whole) return `all ${copy.lines.length} lines`;
  return `lines ${copy.startLine}-${copy.startLine + copy.lines.length - 1}`;
}

function origin(window: HeldWindow, copy: HeldCopy): string {
  const when = ago(window, copy);
  return copy.source === "write"
    ? `exactly what you wrote with ${copy.tool} (${when})`
    : `unchanged since your ${copy.tool} result (${when})`;
}

/** The newest copy whose lines cover the request, compared with `fresh`. */
function matchingCopy(
  window: HeldWindow,
  request: ReadRequest,
  fresh: string[],
): HeldCopy | undefined {
  for (let i = window.copies.length - 1; i >= 0; i--) {
    const copy = window.copies[i];
    if (copy.key !== request.key) continue;
    if (!request.range) {
      if (copy.whole && sameLines(copy.lines, fresh)) return copy;
      continue;
    }
    const from = request.range.start - copy.startLine;
    if (from < 0 || from + fresh.length > copy.lines.length) continue;
    if (sameLines(copy.lines.slice(from, from + fresh.length), fresh)) {
      return copy;
    }
  }
  return undefined;
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/** The newest whole copy of the file, for a diff. */
function newestWholeCopy(
  window: HeldWindow,
  key: string,
): HeldCopy | undefined {
  for (let i = window.copies.length - 1; i >= 0; i--) {
    const copy = window.copies[i];
    if (copy.key === key && copy.whole) return copy;
  }
  return undefined;
}

/** Unified-diff hunks of `before` to `after`, without file headers. */
export function compactDiff(before: string, after: string): string {
  const patch = structuredPatch("a", "b", before, after, "", "", {
    context: DIFF_CONTEXT_LINES,
  });
  return patch.hunks
    .map((h) =>
      [
        `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`,
        ...h.lines.filter((l) => !l.startsWith("\\")),
      ].join("\n"),
    )
    .join("\n");
}

/**
 * The result a read returns: the fresh text (`full`), a note that points at a
 * copy the conversation holds, or a diff against it.
 */
export function dedupFileRead(
  request: ReadRequest,
  freshText: string,
  window: HeldWindow,
  options: ReadDedupOptions = {},
): ReadDedupOutcome {
  if (options.enabled === false || options.nearLimit) return { kind: "full" };
  // The model asked again right after a note: it gets the whole text
  if (window.lastWasNote.has(request.key)) return { kind: "full" };
  const fresh = normalizeFileText(freshText);
  if (fresh.length < MIN_DEDUP_CHARS) return { kind: "full" };
  const freshLines = fresh.split("\n");
  const again = `If you need the full text anyway, call ${request.tool} for ${request.path} again in your next step: a read right after this note returns it in full.`;

  const copy = matchingCopy(window, request, freshLines);
  if (copy) {
    const what = request.range
      ? `Lines ${request.range.start}-${request.range.start + freshLines.length - 1} of ${request.path} are`
      : `${request.path} is`;
    return {
      kind: "held",
      text: `${READ_HELD_TAG} ${what} ${origin(window, copy)}, which holds ${heldSpan(copy)}. Use that copy. ${again}`,
    };
  }

  // A diff only for a whole file against a whole copy
  if (request.range) return { kind: "full" };
  const base = newestWholeCopy(window, request.key);
  if (!base) return { kind: "full" };
  const diff = compactDiff(base.lines.join("\n") + "\n", fresh + "\n");
  if (!diff || diff.length > fresh.length * MAX_DIFF_SHARE) {
    return { kind: "full" };
  }
  const since =
    base.source === "write"
      ? `you wrote it with ${base.tool} (${ago(window, base)})`
      : `your ${base.tool} result (${ago(window, base)})`;
  return {
    kind: "diff",
    text: `${READ_DIFF_TAG} ${request.path} changed since ${since}, which holds ${heldSpan(base)}. The changes against that copy, as a unified diff (@@ -old line,count +new line,count @@):\n${diff}\nEvery other line is as in that copy; the file now has ${freshLines.length} lines. ${again}`,
  };
}

/** Rough tokens of what a history holds, at four characters a token. */
export function roughHistoryTokens(
  history: readonly ChatHistoryItem[],
): number {
  let chars = 0;
  for (const item of history) {
    const c = item.message.content;
    chars +=
      typeof c === "string"
        ? c.length
        : Array.isArray(c)
          ? c.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0)
          : 0;
    for (const ctx of item.contextItems ?? []) chars += ctx.content.length;
    for (const state of item.toolCallStates ?? []) {
      chars += state.toolCall.function.arguments?.length ?? 0;
      for (const out of state.output ?? []) chars += out.content?.length ?? 0;
    }
  }
  return Math.ceil(chars / 4);
}

/** Past this share of the window the oldest messages may be left out. */
export const NEAR_LIMIT_SHARE = 0.75;

export function nearContextLimit(
  history: readonly ChatHistoryItem[],
  contextLength: number | undefined,
): boolean {
  if (!contextLength || contextLength <= 0) return false;
  return roughHistoryTokens(history) > contextLength * NEAR_LIMIT_SHARE;
}
