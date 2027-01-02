import type { ChatHistoryItem } from "../index.js";

import type { ResultKind } from "./historyIndex";

/**
 * Stubs for history left on disk (V5). A large compacted session opens from
 * its newest summary; most items before it come as stubs
 * (`historyUnloaded`). A stub names the saved item it stands for, so it is
 * only ever filled with that item, and keeps the few facts a later request
 * reads of turns before the summary. The next request is then the same
 * bytes whether the session was opened whole or in part.
 *
 * Plain TypeScript with no node imports: core and the GUI share it.
 */

/** Which saved item a stub stands for. */
export interface UnloadedHandle {
  /** The session the item was read from. */
  sessionId: string;
  /** Its index in that session when it was read. */
  index: number;
  /** A hash of the item as it was read. */
  key: string;
}

/** What the list after a later summary (historyCheckpoint.ts) needs of a result. */
export interface UnloadedResult {
  kind: ResultKind;
  /** `shortArgKey` of the call's arguments. */
  argKey: string;
  pathKey?: string;
  startLine?: number;
  endLine?: number;
  label: string;
  chars: number;
  /** The call failed. */
  error?: true;
  /** The result reads like a failure. */
  looksFailed?: true;
  note?: true;
  removed?: true;
}

/** One tool call of an item left on disk. */
export interface UnloadedCall {
  id: string;
  tool: string;
  result?: UnloadedResult;
  /**
   * The files rule matching reads from the call's result, in the order
   * getApplicableRules lists them.
   */
  files?: string[];
  /** What the permission reviewer is shown, on the newest calls only. */
  review?: { args?: unknown; flagged?: true };
}

export interface UnloadedHistory extends UnloadedHandle {
  /** One per tool call state of the item, in order. */
  calls?: UnloadedCall[];
}

export function isUnloaded(item: ChatHistoryItem | undefined): boolean {
  return !!item?.historyUnloaded;
}

export function hasUnloaded(history: readonly ChatHistoryItem[]): boolean {
  for (let i = 0; i < history.length; i++) {
    if (history[i]?.historyUnloaded) return true;
  }
  return false;
}

/** The index after the last stub: 0 when every item is loaded. */
export function unloadedEnd(history: readonly ChatHistoryItem[]): number {
  if (!hasUnloaded(history)) return 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.historyUnloaded) return i + 1;
  }
  return 0;
}

/** The newest item with a summary, as the request builder finds it, or -1. */
export function lastSummaryIndex(history: readonly ChatHistoryItem[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.conversationSummary) return i;
  }
  return -1;
}

/** True when a stub lies in the part of the history a request sends. */
export function unloadedInContext(
  history: readonly ChatHistoryItem[],
): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const item = history[i];
    if (item?.historyUnloaded) return true;
    if (item?.conversationSummary) return false;
  }
  return false;
}

export function unloadedCalls(item: ChatHistoryItem): UnloadedCall[] {
  return item.historyUnloaded ? (item.unloadedHistory?.calls ?? []) : [];
}

export function handleOf(item: ChatHistoryItem): UnloadedHandle | undefined {
  const h = item.unloadedHistory;
  if (!item.historyUnloaded || !h) return undefined;
  return { sessionId: h.sessionId, index: h.index, key: h.key };
}

export function sameHandle(
  a: ChatHistoryItem | undefined,
  b: ChatHistoryItem | undefined,
): boolean {
  const x = a?.unloadedHistory;
  const y = b?.unloadedHistory;
  return (
    !!x &&
    !!y &&
    x.key === y.key &&
    x.index === y.index &&
    x.sessionId === y.sessionId
  );
}

/** A short, stable stand-in for a call's argument key. */
export function shortArgKey(key: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = (Math.imul(b, 31) + c) >>> 0;
  }
  return `${a.toString(36)}.${b.toString(36)}.${key.length.toString(36)}`;
}

/** An item read from disk without the mark an earlier build saved on it. */
export function withoutSavedStubMark(item: ChatHistoryItem): ChatHistoryItem {
  if (!item || typeof item !== "object") return item;
  if (!("historyUnloaded" in item) && !("unloadedHistory" in item)) {
    return item;
  }
  const { historyUnloaded: _mark, unloadedHistory: _handle, ...rest } = item;
  return rest;
}

export function withoutSavedStubMarks(
  history: ChatHistoryItem[],
): ChatHistoryItem[] {
  if (!Array.isArray(history)) return history;
  let changed = false;
  const out = history.map((item) => {
    const clean = withoutSavedStubMark(item);
    if (clean !== item) changed = true;
    return clean;
  });
  return changed ? out : history;
}
