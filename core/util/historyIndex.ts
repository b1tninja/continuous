import type { ChatHistoryItem, ChatMessage, ToolCallState } from "../index.js";
import {
  renderChatMessage,
  renderContextItems,
  renderContextItemsWithStatus,
} from "./messageContent";

/**
 * An index of a session's own history: every tool result with a stable id,
 * what it read or wrote, and which later call made it stale.
 *
 * The id of a tool result is `rN`, N being the call's position among the
 * tool calls of the saved history (1 for the first). The history is saved
 * with the session and a compaction keeps every item, so the same call has
 * the same id before and after a compaction and after the session is loaded
 * again. An edit that cuts the history renumbers only what was cut. A
 * message is `mN`, N being its position in the history (0 for the first).
 *
 * Shared by the recall and search tools (historyRecall.ts, historySearch.ts),
 * by stale-first masking (contextAgeing.ts) and by the replay harness
 * (contextReplay.ts), so all four agree on what a result is and when it is
 * stale. Plain TypeScript with no node imports: the GUI, core and the CLI
 * share it.
 */

export type ResultKind =
  "read" | "write" | "search" | "list" | "shell" | "other";

/** Why a result is stale: what a later call did. */
export type StaleReason = "reread" | "edited" | "rerun";

export interface StaleMark {
  /** Ordinal of the first later call that made the result stale. */
  by: number;
  reason: StaleReason;
}

/** What a call was, worked out from its name and arguments. */
export interface CallFacts {
  tool: string;
  kind: ResultKind;
  /** Tool name and arguments, key order ignored: the same call again has the same key. */
  argKey: string;
  /** The file the call read or wrote, as the call named it. */
  path?: string;
  /** `path` as a key: the last two segments, lower case, forward slashes. */
  pathKey?: string;
  /** First and last line read, 1-based; unset for the whole file. */
  startLine?: number;
  endLine?: number;
}

export interface HistoryResult extends CallFacts {
  /** `rN`. */
  id: string;
  /** N, counted from 1. */
  ordinal: number;
  /** Index in the history of the assistant item that made the call. */
  at: number;
  toolCallId: string;
  /** One line that names the call: the tool and its file or command. */
  label: string;
  /** The result as the model was sent it. */
  text: string;
  error: boolean;
  /** The result is a read note or diff that points at an earlier copy. */
  note: boolean;
  /** The person took the result out of the conversation ("Choose what to keep"). */
  removed: boolean;
}

export const RESULT_ID = /^r(\d+)$/i;
export const MESSAGE_ID = /^m(\d+)$/i;

export function resultId(ordinal: number): string {
  return `r${ordinal}`;
}

const READ_TOOLS = new Set([
  "read_file",
  "read_file_range",
  "read_currently_open_file",
  "Read",
]);
const WRITE_TOOLS = new Set([
  "create_new_file",
  "edit_existing_file",
  "single_find_and_replace",
  "multi_edit",
  "Write",
  "Edit",
  "MultiEdit",
]);
const SEARCH_TOOLS = new Set([
  "grep_search",
  "file_glob_search",
  "code_navigation",
  "Search",
]);
const LIST_TOOLS = new Set(["ls", "List"]);
const SHELL_TOOLS = new Set(["run_terminal_command", "Bash"]);

/** A path as a key: the last two segments, so `./src/a.ts` and `C:\repo\src\a.ts` agree. */
export function pathKey(path: unknown): string | undefined {
  if (typeof path !== "string") return undefined;
  const cleaned = path
    .trim()
    .replace(/^['"`]|['"`]$/g, "")
    .replace(/\\/g, "/")
    .replace(/^file:\/+/i, "")
    .toLowerCase();
  const parts = cleaned.split("/").filter((p) => p && p !== ".");
  if (!parts.length) return undefined;
  return parts.slice(-2).join("/");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(record[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** A command without the `cd X &&` it starts with. */
function withoutLeadingCd(command: string): string {
  let c = command.trim();
  for (let k = 0; k < 4; k++) {
    const m =
      /^(?:cd|Set-Location|pushd)\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;|\|\|)\s*/i.exec(
        c,
      );
    if (!m) break;
    c = c.slice(m[0].length);
  }
  return c;
}

const SHELL_READERS = /^(?:cat|type|get-content|gc|head|tail|nl|bat)$/;

/** The file a read-like command prints (`cat a.ts`, `sed -n 1,40p a.ts`), if it is one. */
function shellRead(
  command: string,
): { path: string; startLine?: number; endLine?: number } | undefined {
  const head = withoutLeadingCd(command).split(/\s*\|\s*/)[0];
  const words = head.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const first = words[0]?.toLowerCase() ?? "";
  const rest = words.slice(1).filter((w) => !w.startsWith("-"));
  if (first === "sed") {
    if (!/\s-n\s/.test(head)) return undefined;
    const range = /(\d+)\s*,\s*(\d+)\s*p/.exec(head);
    const path = rest.filter((w) => !/^['"]?\d+(?:,\d+)?p/.test(w)).pop();
    if (!path) return undefined;
    return range
      ? { path, startLine: Number(range[1]), endLine: Number(range[2]) }
      : { path };
  }
  if (!SHELL_READERS.test(first)) return undefined;
  const path = rest.find((w) => !/^\d+$/.test(w));
  if (!path) return undefined;
  // head and tail print a part: a range that covers nothing else
  if (
    first === "head" ||
    first === "tail" ||
    /-(?:tail|totalcount|first|last)\b/i.test(head)
  ) {
    return { path, startLine: -1, endLine: -1 };
  }
  return { path };
}

function numberArg(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

/** What a call was. `args` is the parsed arguments, or their JSON text. */
export function describeCall(tool: string, rawArgs: unknown): CallFacts {
  let args: Record<string, unknown> = {};
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object") args = parsed;
    } catch {
      // Arguments that do not parse describe no file
    }
  } else if (rawArgs && typeof rawArgs === "object") {
    args = rawArgs as Record<string, unknown>;
  }
  const argKey = `${tool}|${stableJson(args)}`;
  const file = args.filepath ?? args.file_path ?? args.path;
  const path = typeof file === "string" && file.trim() ? file : undefined;

  if (READ_TOOLS.has(tool)) {
    const start = numberArg(args.startLine ?? args.offset);
    const end =
      numberArg(args.endLine) ??
      (start !== undefined && numberArg(args.limit) !== undefined
        ? start + numberArg(args.limit)! - 1
        : undefined);
    return {
      tool,
      kind: "read",
      argKey,
      path,
      pathKey: pathKey(path),
      ...(start !== undefined && { startLine: start }),
      ...(end !== undefined && { endLine: end }),
    };
  }
  if (WRITE_TOOLS.has(tool)) {
    return { tool, kind: "write", argKey, path, pathKey: pathKey(path) };
  }
  if (SEARCH_TOOLS.has(tool)) return { tool, kind: "search", argKey };
  if (LIST_TOOLS.has(tool)) return { tool, kind: "list", argKey };
  if (SHELL_TOOLS.has(tool)) {
    const command = typeof args.command === "string" ? args.command : "";
    const read = shellRead(command);
    if (read) {
      return {
        tool,
        kind: "read",
        argKey,
        path: read.path.replace(/^['"]|['"]$/g, ""),
        pathKey: pathKey(read.path),
        ...(read.startLine !== undefined && { startLine: read.startLine }),
        ...(read.endLine !== undefined && { endLine: read.endLine }),
      };
    }
    return { tool, kind: "shell", argKey };
  }
  return { tool, kind: "other", argKey };
}

/** One line that names a call: the tool and the file or command it was given. */
export function callLabel(tool: string, rawArgs: unknown, max = 80): string {
  let args: Record<string, unknown> = {};
  if (typeof rawArgs === "string") {
    try {
      args = JSON.parse(rawArgs) ?? {};
    } catch {
      // The tool name alone
    }
  } else if (rawArgs && typeof rawArgs === "object") {
    args = rawArgs as Record<string, unknown>;
  }
  const subject =
    args.filepath ??
    args.file_path ??
    args.command ??
    args.query ??
    args.pattern ??
    args.url ??
    args.path ??
    args.dirPath;
  if (typeof subject !== "string" || !subject.trim()) return tool;
  const one = subject.replace(/\s+/g, " ").trim();
  const range =
    numberArg(args.startLine) !== undefined &&
    numberArg(args.endLine) !== undefined
      ? ` lines ${args.startLine}-${args.endLine}`
      : "";
  return `${tool} ${one.length > max ? `${one.slice(0, max - 3)}...` : one}${range}`;
}

function resultText(
  state: ToolCallState,
  toolMessage: ChatMessage | undefined,
): string {
  if (toolMessage) return renderChatMessage(toolMessage);
  if (!state.output) return "";
  return SHELL_TOOLS.has(state.toolCall?.function?.name ?? "")
    ? renderContextItemsWithStatus(state.output)
    : renderContextItems(state.output);
}

/**
 * Every tool call of a history that has a result, in order, with its id.
 * A call still running has no result and no entry, but it keeps its number:
 * ids never move when a call finishes.
 */
export function indexResults(
  history: readonly ChatHistoryItem[],
): HistoryResult[] {
  const toolMessages = new Map<string, ChatMessage>();
  for (const item of history) {
    if (item.message.role === "tool") {
      toolMessages.set(item.message.toolCallId, item.message);
    }
  }
  const results: HistoryResult[] = [];
  let ordinal = 0;
  history.forEach((item, at) => {
    // Calls of an item left on disk keep their numbers
    if (item.historyUnloaded) {
      ordinal += item.unloadedHistory?.calls?.length ?? 0;
      return;
    }
    for (const state of item.toolCallStates ?? []) {
      ordinal++;
      const toolMessage = toolMessages.get(state.toolCallId);
      if (!toolMessage && !state.output) continue;
      const tool = state.toolCall?.function?.name ?? "tool";
      const args = state.parsedArgs ?? state.toolCall?.function?.arguments;
      results.push({
        ...describeCall(tool, args),
        label: callLabel(tool, args),
        id: resultId(ordinal),
        ordinal,
        at,
        toolCallId: state.toolCallId,
        text: resultText(state, toolMessage),
        error: state.status === "errored",
        note: !!state.output?.[0]?.readDedup,
        removed:
          !!item.removedByUser?.turn ||
          !!item.removedByUser?.toolResults?.includes(state.toolCallId),
      });
    }
  });
  return results;
}

/** `toolCallId -> rN` for every call of a history, finished or not. */
export function resultIdsByCallId(
  history: readonly ChatHistoryItem[],
): Map<string, string> {
  const ids = new Map<string, string>();
  let ordinal = 0;
  for (const item of history) {
    if (item.historyUnloaded) {
      for (const call of item.unloadedHistory?.calls ?? []) {
        ordinal++;
        if (call.id) ids.set(call.id, resultId(ordinal));
      }
      continue;
    }
    for (const state of item.toolCallStates ?? []) {
      ordinal++;
      if (state.toolCallId) ids.set(state.toolCallId, resultId(ordinal));
    }
  }
  return ids;
}

/** Where the id rides on a tool message built for a request (metadata is not sent). */
export const RESULT_ID_METADATA_KEY = "resultId";

/** The messages with each tool result's id in its metadata. */
export function stampResultIds(
  messages: ChatMessage[],
  ids: ReadonlyMap<string, string>,
): ChatMessage[] {
  if (!ids.size) return messages;
  return messages.map((m) => {
    if (m.role !== "tool") return m;
    const id = ids.get(m.toolCallId);
    if (!id || m.metadata?.[RESULT_ID_METADATA_KEY] === id) return m;
    return { ...m, metadata: { ...m.metadata, [RESULT_ID_METADATA_KEY]: id } };
  });
}

/** What staleness needs of a result; `HistoryResult` is one. */
export interface StaleInput {
  ordinal: number;
  kind: ResultKind;
  argKey: string;
  pathKey?: string;
  startLine?: number;
  endLine?: number;
  error: boolean;
  note: boolean;
}

function covers(later: StaleInput, earlier: StaleInput): boolean {
  if (later.startLine === undefined) return true;
  if (later.startLine < 0 || earlier.startLine === undefined) return false;
  if (earlier.startLine < 0) return false;
  return (
    later.startLine <= earlier.startLine &&
    (later.endLine ?? Infinity) >= (earlier.endLine ?? Infinity)
  );
}

export interface StaleOptions {
  /** A later write to the file makes an earlier read stale. Default true. */
  edited?: boolean;
  /** A later read that covers it makes an earlier read stale. Default true. */
  reread?: boolean;
  /** The same call again makes the earlier result stale. Default true. */
  rerun?: boolean;
}

/**
 * Which results a later call made stale, by ordinal, each with the first
 * call that did:
 *
 *  - `reread`: a read of a file that a later read covers (the whole file, or
 *    a range that contains it). The later copy is in the history, so nothing
 *    is lost when the earlier one goes. A read note does not count: it points
 *    at the earlier copy and holds no text.
 *  - `edited`: a read of a file that a later call wrote. The text is no
 *    longer what the file holds.
 *  - `rerun`: any result but a write whose exact call was made again.
 *
 * `results` must be in call order. A failed call makes nothing stale.
 */
export function staleResults(
  results: readonly StaleInput[],
  options: StaleOptions = {},
): Map<number, StaleMark> {
  const { edited = true, reread = true, rerun = true } = options;
  const stale = new Map<number, StaleMark>();
  const mark = (ordinal: number, by: number, reason: StaleReason) => {
    if (!stale.has(ordinal)) stale.set(ordinal, { by, reason });
  };
  /** Reads of a file not yet stale, newest last. */
  const liveReads = new Map<string, StaleInput[]>();
  const lastByArgs = new Map<string, StaleInput>();

  for (const r of results) {
    if (r.error) continue;
    if (r.kind === "read" && r.pathKey && !r.note) {
      const earlier = liveReads.get(r.pathKey) ?? [];
      const kept: StaleInput[] = [];
      for (const e of earlier) {
        if (reread && covers(r, e)) mark(e.ordinal, r.ordinal, "reread");
        else kept.push(e);
      }
      kept.push(r);
      liveReads.set(r.pathKey, kept);
    } else if (r.kind === "write" && r.pathKey) {
      if (edited) {
        for (const e of liveReads.get(r.pathKey) ?? []) {
          mark(e.ordinal, r.ordinal, "edited");
        }
        liveReads.delete(r.pathKey);
      }
    }
    if (r.kind !== "write" && !r.note) {
      const prev = lastByArgs.get(r.argKey);
      if (prev && rerun) mark(prev.ordinal, r.ordinal, "rerun");
      lastByArgs.set(r.argKey, r);
    }
  }
  return stale;
}

/** The newest conversation summary of a history, or -1. */
export function newestSummaryIndex(
  history: readonly ChatHistoryItem[],
): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary) return i;
  }
  return -1;
}
