import * as path from "path";

import type { ChatHistoryItem, ToolCallState } from "core/index.js";
import { isFlaggedOutput } from "core/tools/permissions/injection.js";
import {
  dedupFileRead,
  fileKey,
  heldWindow,
  isReadDedupNote,
  type HeldFact,
} from "core/tools/readDedup.js";
import { DEDUP_FILE_READS_DEFAULT } from "core/util/constants.js";

/**
 * The CLI's side of core/tools/readDedup.ts: a Read of a file the history
 * already holds unchanged (an earlier Read, or the agent's own Write) returns
 * a note that points at that copy, or a diff when the file changed. The
 * history is the one the request sends: the service's after its compaction,
 * or a subagent's own, so a note never points into another context.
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
  const content = state.output?.[0]?.content;
  if (!key || typeof content !== "string") return undefined;
  if (isFlaggedOutput(content)) return undefined;
  if (tool === READ_TOOL) {
    if (isReadDedupNote(content)) return { kind: "note", key };
    if (!READ_PREFIX.test(content)) return undefined;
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

/** The part of `history` after its newest summary: what a request sends. */
function afterSummary(history: readonly ChatHistoryItem[]) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary !== undefined) {
      return history.slice(i + 1);
    }
  }
  return history;
}

/**
 * The result a Read call stores: `result` unchanged, or a note or diff when
 * `history` already holds the file.
 */
export function dedupCliReadResult(
  call: { name: string; arguments: Record<string, unknown> },
  result: string,
  history: readonly ChatHistoryItem[] | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (call.name !== READ_TOOL || !history || !readDedupEnabled(env)) {
    return result;
  }
  const filepath = call.arguments?.filepath;
  const key = keyOf(filepath);
  if (!key || !READ_PREFIX.test(result)) return result;
  const window = heldWindow(afterSummary(history), describeCliHeld);
  const outcome = dedupFileRead(
    { key, path: String(filepath), tool: READ_TOOL },
    result.replace(READ_PREFIX, ""),
    window,
  );
  return outcome.kind === "full" ? result : outcome.text;
}
