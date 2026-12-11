import type {
  ChatHistoryItem,
  ChatMessage,
  ContextItem,
  ReadDedupNoteMeta,
  ToolCallState,
} from "../index.js";
import { AGEING_METADATA_KEY } from "../util/contextAgeing.js";
import { normalizeFileText } from "./readDedup.js";

/**
 * Which copies of files a history holds as it will be sent, and the rule
 * that keeps a note from outliving its copy (readDedup.ts).
 *
 * A note's copy is "in" a request when the tool call that holds it is: its
 * result for a read, its arguments for the agent's own whole-file write. When
 * it is not (the history the request is built from starts after it, the
 * person removed it, a block drop or ageing took it), the note goes out as
 * the full text it carries, or, where the size of the request is already
 * fixed, as one line that says to read the file again. Both are functions of
 * the history alone, so the same history always gives the same bytes; they
 * change a sent message only where a compaction, a drop or a removal already
 * changed the request.
 */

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
  | { kind: "note"; key: string; meta?: ReadDedupNoteMeta };

export interface HeldCopy {
  key: string;
  lines: string[];
  startLine: number;
  whole: boolean;
  source: "read" | "write";
  tool: string;
  /** The tool call that holds it. */
  toolCallId: string;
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

/** The part of a history a request sends: after its newest summary. */
export function afterNewestSummary<T extends ChatHistoryItem>(
  history: readonly T[],
): T[] {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary !== undefined) {
      return history.slice(i + 1);
    }
  }
  return [...history];
}

interface Presence {
  /** Finished calls whose result or arguments the request sends. */
  present: Set<string>;
  /** Calls in the window whose result the person took out. */
  taken: Set<string>;
}

function presence(window: readonly ChatHistoryItem[]): Presence {
  const present = new Set<string>();
  const taken = new Set<string>();
  for (const item of window) {
    const out = item.removedByUser?.toolResults ?? [];
    for (const state of item.toolCallStates ?? []) {
      if (item.removedByUser?.turn || out.includes(state.toolCallId)) {
        taken.add(state.toolCallId);
        continue;
      }
      if (state.status !== "done" || !state.output?.length) continue;
      present.add(state.toolCallId);
    }
  }
  return { present, taken };
}

/**
 * How a note is sent: as itself while its copy is in the request; as the
 * full text it carries when the request starts after the copy (a summary, a
 * Loop run's fresh context); as one line that says to read again when the
 * person took the copy out, which they did to make room.
 */
function fate(
  meta: ReadDedupNoteMeta | undefined,
  { present, taken }: Presence,
): "note" | "full" | "line" {
  if (!meta || present.has(meta.copyOf)) return "note";
  return taken.has(meta.copyOf) ? "line" : "full";
}

/**
 * What `window` holds, as it will be sent. `window` is the history the next
 * request is built from, after its newest summary; items and results the
 * person took out with "Choose what to keep" are skipped here, and a note
 * whose copy is not in the window counts as the full text it is sent as.
 */
export function heldWindow(
  window: readonly ChatHistoryItem[],
  describe: DescribeHeld,
): HeldWindow {
  const seen = presence(window);
  const copies: HeldCopy[] = [];
  /** The item of each file's newest result, while that result is a note. */
  const noteAt = new Map<string, number>();
  const rounds: number[] = [];
  let results = 0;
  for (const [index, item] of window.entries()) {
    if (item.toolCallStates?.length) rounds.push(index);
    if (item.removedByUser?.turn) continue;
    for (const state of item.toolCallStates ?? []) {
      if (state.status !== "done" && state.status !== "errored") continue;
      if (!state.output?.length) continue;
      const position = results++;
      if (!seen.present.has(state.toolCallId)) continue;
      let fact = describe(state, item);
      const sent = fact?.kind === "note" ? fate(fact.meta, seen) : "note";
      // A note sent as "read again" holds nothing and asks nothing
      if (sent === "line") continue;
      if (fact?.kind === "note" && sent === "full") {
        const meta = fact.meta!;
        fact = {
          kind: "copy",
          key: fact.key,
          text: meta.full,
          startLine: meta.startLine,
          whole: meta.whole,
          source: "read",
          tool: meta.tool,
        };
      }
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
        toolCallId: state.toolCallId,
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

/** The output of a note as it is sent without its copy. */
function settledOutput(
  output: ContextItem[],
  how: "full" | "line",
): ContextItem[] {
  const [first, ...rest] = output;
  const { readDedup, ...plain } = first;
  const content =
    how === "full"
      ? readDedup!.full
      : orphanedNoteText(readDedup!.path, readDedup!.tool);
  return [{ ...plain, content }, ...rest];
}

/**
 * The history a request is built from, with every note whose copy the sent
 * part (after the newest summary) does not hold replaced by its full text,
 * or by a "read again" line when the person took the copy out (`fate`).
 * Items before the summary are returned as they are: they are not sent.
 * Unchanged items are the same objects, and nothing changes when no note is
 * orphaned.
 */
export function expandOrphanedReadNotes<T extends ChatHistoryItem>(
  history: readonly T[],
): T[] {
  const window = afterNewestSummary(history);
  const start = history.length - window.length;
  const seen = presence(window);
  return history.map((item, i) => {
    if (i < start || !item.toolCallStates?.length) return item;
    let changed = false;
    const states = item.toolCallStates.map((state) => {
      if (!state.output?.length) return state;
      const how = fate(state.output[0].readDedup, seen);
      if (how === "note") return state;
      changed = true;
      return { ...state, output: settledOutput(state.output, how) };
    });
    return changed ? { ...item, toolCallStates: states } : item;
  });
}

/**
 * The item with every note in it as its full text. For counting what a
 * stretch of history will cost before it is known which copies the request
 * will hold (a compaction's verbatim tail): never less than what is sent.
 */
export function withReadNotesAsFull<T extends ChatHistoryItem>(item: T): T {
  if (!item.toolCallStates?.some((s) => s.output?.[0]?.readDedup)) {
    return item;
  }
  return {
    ...item,
    toolCallStates: item.toolCallStates.map((state) =>
      state.output?.[0]?.readDedup
        ? { ...state, output: settledOutput(state.output, "full") }
        : state,
    ),
  };
}

/** Where a note's metadata rides on its tool message (constructMessages). */
export const READ_NOTE_METADATA_KEY = "readDedupNote";

/** The metadata for a tool message built from `output`, if it is a note. */
export function readNoteMessageMetadata(
  output: readonly ContextItem[] | undefined,
): Record<string, unknown> | undefined {
  const meta = output?.[0]?.readDedup;
  if (!meta) return undefined;
  return {
    [READ_NOTE_METADATA_KEY]: {
      copyOf: meta.copyOf,
      copySource: meta.copySource,
      path: meta.path,
      tool: meta.tool,
    },
  };
}

/** What a note is sent as when its copy was dropped after its size was counted. */
export function orphanedNoteText(path: string, tool: string): string {
  return `The earlier copy of ${path} that this result pointed at is no longer in the conversation. Call ${tool} for ${path} to read it again.`;
}

/**
 * The messages of a request after a block drop or ageing: a note whose copy
 * is no longer among them, or was masked, becomes one line that says to read
 * the file again. Shorter than the note, so the request still fits.
 */
export function settleOrphanedNoteMessages(
  messages: ChatMessage[],
): ChatMessage[] {
  const results = new Set<string>();
  const writes = new Set<string>();
  for (const m of messages) {
    if (m.role === "tool" && !m.metadata?.[AGEING_METADATA_KEY]) {
      results.add(m.toolCallId);
    } else if (m.role === "assistant") {
      for (const call of m.toolCalls ?? []) if (call.id) writes.add(call.id);
    }
  }
  let changed = false;
  const out = messages.map((m) => {
    if (m.role !== "tool") return m;
    const note = m.metadata?.[READ_NOTE_METADATA_KEY] as
      | { copyOf: string; copySource?: string; path: string; tool: string }
      | undefined;
    const held = note?.copySource === "write" ? writes : results;
    if (!note || held.has(note.copyOf)) {
      return m;
    }
    changed = true;
    return { ...m, content: orphanedNoteText(note.path, note.tool) };
  });
  return changed ? out : messages;
}
