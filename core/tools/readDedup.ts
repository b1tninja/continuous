import { structuredPatch } from "diff";

import type { ChatHistoryItem, ReadDedupNoteMeta } from "../index.js";
import {
  CONTEXT_THRESHOLDS,
  type ContextClass,
} from "../llm/contextThresholds.js";
import { DEFAULT_CONTEXT_LENGTH } from "../llm/constants.js";
import { INJECTION_NOTICE_MARKER } from "./permissions/injection.js";
import type { HeldCopy, HeldWindow } from "./readDedupWindow.js";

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
 * A note carries the full text (ContextItem.readDedup). When a request is
 * assembled without the copy a note points at (a compaction, a block drop,
 * "Choose what to keep", ageing), the note is sent as the full text, or as a
 * short line that says to read again (readDedupWindow.ts). So no request
 * holds a note whose copy is not in it.
 *
 * The full text is always one request away: a read of the file in the round of
 * calls right after a note (or the same round) returns the whole text. That is
 * the sure way to get it for a model that does not follow the pointer, and it
 * cannot loop: two reads in a row always end with the full text. A read much
 * later, after other work, gets a note again when the copy is still held. A
 * parameter was the alternative, but it changes every tool list sent (and its
 * cache) and needs a model that reads parameter descriptions, which the
 * models that need the fallback most are the least likely to do.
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

/** The text without the injection notice a flagged result starts with. */
export function withoutInjectionNotice(content: string): string {
  if (!content.startsWith(INJECTION_NOTICE_MARKER)) return content;
  const end = content.indexOf("]\n\n");
  return end < 0 ? content : content.slice(end + 3);
}

/** True when a result text is one of this module's notes, flagged or not. */
export function isReadDedupNote(content: string | undefined): boolean {
  if (typeof content !== "string") return false;
  const text = withoutInjectionNotice(content);
  return text.startsWith(READ_HELD_TAG) || text.startsWith(READ_DIFF_TAG);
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
  | {
      kind: "held" | "diff";
      text: string;
      copyOf: string;
      copySource: "read" | "write";
    };

export interface ReadDedupOptions {
  /** The setting; default true. */
  enabled?: boolean;
  /**
   * The conversation is near the point where a compaction is planned or the
   * oldest messages are dropped (nearContextLimit): a note would soon be
   * sent as the full text again, so the full text is returned now.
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
  // "Identical to", not "unchanged since": the file may have changed and
  // changed back between the two reads
  return copy.source === "write"
    ? `exactly what you wrote with ${copy.tool} (${when})`
    : `identical to your ${copy.tool} result (${when})`;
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
      copyOf: copy.toolCallId,
      copySource: copy.source,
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
      ? `what you wrote with ${base.tool} (${ago(window, base)})`
      : `your ${base.tool} result (${ago(window, base)})`;
  return {
    kind: "diff",
    copyOf: base.toolCallId,
    copySource: base.source,
    text: `${READ_DIFF_TAG} ${request.path} differs from ${since}, which holds ${heldSpan(base)}. The changes against that copy, as a unified diff (@@ -old line,count +new line,count @@):\n${diff}\nEvery other line is as in that copy; the file now has ${freshLines.length} lines. ${again}`,
  };
}

/** The metadata a note carries (ContextItem.readDedup). */
export function noteMeta(
  request: ReadRequest,
  outcome: { copyOf: string; copySource: "read" | "write" },
  full: string,
): ReadDedupNoteMeta {
  return {
    copyOf: outcome.copyOf,
    copySource: outcome.copySource,
    full,
    startLine: request.range?.start ?? 1,
    whole: !request.range,
    path: request.path,
    tool: request.tool,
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

/**
 * Past the share of the window where a compaction is prepared (the same
 * table core's pruning and compaction use, contextThresholds.ts), the copy a
 * note points at may soon be summarised or dropped. An unknown window is the
 * one core assumes for pruning.
 */
export function nearContextLimit(
  history: readonly ChatHistoryItem[],
  contextLength: number | undefined,
  contextClass: ContextClass = "cloud",
): boolean {
  const window =
    contextLength && contextLength > 0 ? contextLength : DEFAULT_CONTEXT_LENGTH;
  return (
    roughHistoryTokens(history) >
    window * CONTEXT_THRESHOLDS[contextClass].prepare
  );
}
