/**
 * Finds again the saved items that stubs stand for (unloadedHistory.ts).
 *
 * A stub names its item by a hash, so it is filled with that item or not at
 * all: never with whatever another window, or a shift of the history, put
 * at the same index. Core keeps the items it gave stubs for, as the log
 * stores them, so they can still be had after another process rewrote the
 * file. Past that, the session's files are searched for the same item.
 *
 * Node only.
 */
import type { ChatHistoryItem } from "../index.js";

import { decodeItem } from "./sessionBlobs.js";
import { blobReader, sessionItemHash, type KeptItems } from "./sessionLog.js";
import { isSafeSessionId } from "./sessionTrash.js";
import { slimItem } from "./slimHistory.js";
import {
  withoutSavedStubMark,
  type UnloadedHandle,
} from "./unloadedHistory.js";

/** Sessions whose left-on-disk items core keeps, the newest used last. */
export const MAX_HELD_PREFIXES = 6;

export const UNLOADED_NOT_SAVED =
  "This session could not be saved: earlier messages that were left on disk can no longer be read. Nothing was written. Reopen the session from History.";
export const UNLOADED_NOT_READ =
  "Earlier messages of this session can no longer be read from disk.";

/** A session log as it is now, without adopting it. */
export interface SavedLog {
  /** Items as stored. */
  items: unknown[];
  blobDir: string;
  blobs?: Map<string, string>;
  /** Every item line of the file for `index`, replaced ones included. */
  versions?: (index: number) => unknown[];
}

interface Held {
  /** key -> the item as stored. */
  items: Map<string, unknown>;
  blobDir: string;
}

function decode(encoded: unknown, read: (hash: string) => string | undefined) {
  return withoutSavedStubMark(
    slimItem(decodeItem<ChatHistoryItem>(encoded, read)),
  );
}

/** An encoded object, unwrapped if it was escaped (`sessionBlobs.ts`). */
function unescaped(encoded: unknown): any {
  return encoded && typeof encoded === "object" && "$esc" in encoded
    ? (encoded as any).$esc
    : encoded;
}

export function isHandle(value: unknown): value is UnloadedHandle {
  const h = value as UnloadedHandle | undefined;
  return (
    !!h &&
    typeof h === "object" &&
    isSafeSessionId(h.sessionId) &&
    Number.isInteger(h.index) &&
    h.index >= 0 &&
    typeof h.key === "string" &&
    /^[0-9a-f]{40}$/.test(h.key)
  );
}

export class UnloadedHistoryStore {
  private held = new Map<string, Held>();

  constructor(
    private readonly source: {
      /** The session a client's saves of `id` go to. */
      resolve(id: string): string;
      read(id: string): SavedLog | undefined;
      blobDir(id: string): string;
    },
  ) {}

  /** Keeps the items stubs were just given for. */
  hold(sessionId: string, items: { key: string; encoded: unknown }[]): void {
    const kept = this.held.get(sessionId)?.items ?? new Map<string, unknown>();
    for (const { key, encoded } of items) kept.set(key, encoded);
    this.held.delete(sessionId);
    this.held.set(sessionId, {
      items: kept,
      blobDir: this.source.blobDir(sessionId),
    });
    while (this.held.size > MAX_HELD_PREFIXES) {
      const oldest = this.held.keys().next().value;
      if (oldest === undefined) break;
      this.held.delete(oldest);
    }
  }

  /**
   * A finder for one save or one read on behalf of `target`: each file is
   * read at most once.
   */
  finder(target: string): (handle: unknown) => ChatHistoryItem | undefined {
    const logs = new Map<
      string,
      { log: SavedLog; read: ReturnType<typeof blobReader> } | null
    >();
    const readers = new Map<string, ReturnType<typeof blobReader>>();
    const readerOf = (dir: string) => {
      let read = readers.get(dir);
      if (!read) readers.set(dir, (read = blobReader(dir)));
      return read;
    };
    const logOf = (id: string) => {
      let found = logs.get(id);
      if (found === undefined) {
        let log: SavedLog | undefined;
        try {
          log = isSafeSessionId(id) ? this.source.read(id) : undefined;
        } catch {
          log = undefined;
        }
        found = log ? { log, read: blobReader(log.blobDir, log.blobs) } : null;
        logs.set(id, found);
      }
      return found;
    };
    const matching = (
      encoded: unknown,
      read: (hash: string) => string | undefined,
      key: string,
    ) => {
      if (encoded === undefined) return undefined;
      const item = decode(encoded, read);
      return item && sessionItemHash(item) === key ? item : undefined;
    };

    return (handle) => {
      if (!isHandle(handle)) return undefined;
      const { sessionId, index, key } = handle;
      const ids = [
        ...new Set([
          this.source.resolve(sessionId),
          sessionId,
          this.source.resolve(target),
          target,
        ]),
      ].filter(isSafeSessionId);

      const held = this.held.get(sessionId);
      const encoded = held?.items.get(key);
      if (held && encoded !== undefined) {
        this.held.delete(sessionId);
        this.held.set(sessionId, held);
        for (const id of ids) {
          const item = matching(
            encoded,
            readerOf(this.source.blobDir(id)),
            key,
          );
          if (item) return item;
        }
      }
      for (const id of ids) {
        const found = logOf(id);
        if (!found) continue;
        const item = matching(found.log.items[index], found.read, key);
        if (item) return item;
      }
      for (const id of ids) {
        const found = logOf(id);
        if (!found?.log.versions) continue;
        for (const version of found.log.versions(index)) {
          const item = matching(version, found.read, key);
          if (item) return item;
        }
      }
      return undefined;
    };
  }

  /**
   * A reader of the message content of stubs, for a search on behalf of
   * `target`. Of an item held here only that content is decoded: it was
   * kept under its hash, and its tool output is not needed. Any other item
   * is found and checked whole. Undefined when the item cannot be read.
   */
  contentFinder(target: string): (handle: unknown) => unknown {
    const find = this.finder(target);
    const readers = new Map<string, ReturnType<typeof blobReader>>();
    const readerOf = (id: string) => {
      const dir = this.source.blobDir(id);
      let read = readers.get(dir);
      if (!read) readers.set(dir, (read = blobReader(dir)));
      return read;
    };
    return (handle) => {
      if (!isHandle(handle)) return undefined;
      const encoded = this.held.get(handle.sessionId)?.items.get(handle.key);
      if (encoded !== undefined) {
        const content = unescaped(unescaped(encoded)?.message)?.content;
        for (const id of new Set([
          this.source.resolve(handle.sessionId),
          handle.sessionId,
        ])) {
          if (!isSafeSessionId(id)) continue;
          const stats = { missing: new Set<string>() };
          const text = decodeItem<unknown>(content, readerOf(id), stats);
          if (stats.missing.size === 0) return text ?? "";
        }
      }
      const item = find(handle);
      return item ? (item.message?.content ?? "") : undefined;
    };
  }

  /**
   * The stubs of a whole save of `target`, for the log writer. Throws when
   * one does not name a saved item.
   */
  keptForSave(target: string, history: readonly ChatHistoryItem[]): KeptItems {
    const handles = new Map<number, UnloadedHandle>();
    history.forEach((item, i) => {
      if (!item?.historyUnloaded) return;
      if (!isHandle(item.unloadedHistory)) throw new Error(UNLOADED_NOT_SAVED);
      handles.set(i, item.unloadedHistory);
    });
    const find = this.finder(target);
    return {
      hashAt: (i) => handles.get(i)?.key,
      itemAt: (i) => {
        const item = find(handles.get(i));
        if (!item) throw new Error(UNLOADED_NOT_SAVED);
        return item;
      },
    };
  }
}

/** Every item line per index of a log's text, newest first. */
export function versionsInLog(text: string): (index: number) => unknown[] {
  let byIndex: Map<number, unknown[]> | undefined;
  return (index) => {
    if (!byIndex) {
      byIndex = new Map();
      for (const line of text.split("\n")) {
        if (!line.includes('"item"')) continue;
        try {
          const rec = JSON.parse(line);
          if (rec?.t !== "item" || !Number.isInteger(rec.i)) continue;
          const list = byIndex.get(rec.i) ?? [];
          list.unshift(rec.v);
          byIndex.set(rec.i, list);
        } catch {
          // a line cut short
        }
      }
    }
    return byIndex.get(index) ?? [];
  };
}
