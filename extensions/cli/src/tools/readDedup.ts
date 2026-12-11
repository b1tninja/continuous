import * as path from "path";

import type {
  ChatHistoryItem,
  ReadDedupNoteMeta,
  ToolCallState,
} from "core/index.js";
import { isFlaggedOutput } from "core/tools/permissions/injection.js";
import {
  dedupFileRead,
  fileKey,
  isReadDedupNote,
  noteMeta,
  type ReadRequest,
} from "core/tools/readDedup.js";
import {
  afterNewestSummary,
  heldWindow,
  type HeldFact,
} from "core/tools/readDedupWindow.js";
import { DEDUP_FILE_READS_DEFAULT } from "core/util/constants.js";

import { sentHistory } from "../stream/sentHistory.js";

/**
 * The CLI's side of core/tools/readDedup.ts: a Read of a file the history
 * already holds unchanged (an earlier Read, or the agent's own Write) returns
 * a note that points at that copy, or a diff when the file changed. The
 * history is exactly the one the next request is built from (sentHistory.ts:
 * the newest summary on, a Loop run's own turns, or a subagent's own
 * history), so a note never points into another context.
 * `CONTINUE_DEDUP_READS=0` (or off, false, no) turns it off.
 */
export const DEDUP_READS_ENV = "CONTINUE_DEDUP_READS";

export function readDedupEnabled(env: NodeJS.ProcessEnv = process.env) {
  const v = env[DEDUP_READS_ENV]?.trim().toLowerCase();
  if (v === undefined || v === "") return DEDUP_FILE_READS_DEFAULT;
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

const READ_TOOL = "Read";
const WRITE_TOOL = "Write";
const READ_PREFIX = /^Content of [^\n]*:\n/;

function keyOf(filepath: unknown): string | undefined {
  if (typeof filepath !== "string" || !filepath.trim()) return undefined;
  const p = filepath.startsWith("./") ? filepath.slice(2) : filepath;
  return fileKey(path.resolve(p));
}

/** What one finished CLI tool call holds of a file, if anything. */
export function describeCliHeld(state: ToolCallState): HeldFact | undefined {
  const tool = state.toolCall?.function?.name;
  if (tool !== READ_TOOL && tool !== WRITE_TOOL) return undefined;
  const key = keyOf(state.parsedArgs?.filepath);
  const out = state.output?.[0];
  const content = out?.content;
  if (!key || typeof content !== "string") return undefined;
  if (tool === READ_TOOL) {
    // A note, flagged or not: its metadata says so even with a notice
    if (out?.readDedup) return { kind: "note", key, meta: out.readDedup };
    if (isReadDedupNote(content)) return { kind: "note", key };
    if (isFlaggedOutput(content) || !READ_PREFIX.test(content)) {
      return undefined;
    }
    return {
      kind: "copy",
      key,
      text: content.replace(READ_PREFIX, ""),
      startLine: 1,
      whole: true,
      source: "read",
      tool,
    };
  }
  const text = state.parsedArgs?.content;
  if (typeof text !== "string") return undefined;
  return {
    kind: "copy",
    key,
    text,
    startLine: 1,
    whole: true,
    source: "write",
    tool,
  };
}

/**
 * What a Read is compared with: exactly the history the next request is
 * built from (the newest summary on, a Loop run's own turns with a fresh
 * context), never the whole session.
 */
export function cliReadWindow(
  history: ChatHistoryItem[],
): readonly ChatHistoryItem[] {
  return sentHistory(history).history;
}

export interface CliReadResult {
  content: string;
  /** Set when `content` is a note or a diff (ContextItem.readDedup). */
  readDedup?: ReadDedupNoteMeta;
}

/**
 * The result a Read call stores: `result` unchanged, or a note or diff when
 * `history` (what the next request is built from) already holds the file.
 * Call it with the unflagged result; a result that would be flagged is
 * passed whole by the caller.
 */
export function dedupCliReadResult(
  call: { name: string; arguments: Record<string, unknown> },
  result: string,
  history: readonly ChatHistoryItem[] | undefined,
  options: { env?: NodeJS.ProcessEnv; nearLimit?: boolean } = {},
): CliReadResult {
  const env = options.env ?? process.env;
  if (call.name !== READ_TOOL || !history || !readDedupEnabled(env)) {
    return { content: result };
  }
  const filepath = call.arguments?.filepath;
  const key = keyOf(filepath);
  if (!key || !READ_PREFIX.test(result)) return { content: result };
  const window = heldWindow(afterNewestSummary(history), describeCliHeld);
  const request: ReadRequest = { key, path: String(filepath), tool: READ_TOOL };
  const outcome = dedupFileRead(
    request,
    result.replace(READ_PREFIX, ""),
    window,
    { nearLimit: options.nearLimit },
  );
  if (outcome.kind === "full") return { content: result };
  return {
    content: outcome.text,
    readDedup: noteMeta(request, outcome, result),
  };
}
