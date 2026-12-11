import type { ChatHistoryItem, ContextItem, ToolCallState } from "../index.js";

import { BuiltInToolNames } from "./builtIn.js";
import { isFlaggedOutput } from "./permissions/injection.js";
import {
  dedupFileRead,
  fileKey,
  isReadDedupNote,
  noteMeta,
  type ReadDedupOptions,
  type ReadRequest,
} from "./readDedup.js";
import {
  afterNewestSummary,
  heldWindow,
  type HeldFact,
} from "./readDedupWindow.js";

/**
 * The IDE's side of readDedup.ts: which of its tools read or wrote a whole
 * file, and how their results look. The GUI calls `dedupIdeReadOutput` when a
 * read's result arrives, before it is stored on the tool call.
 */

const FENCE = /^```([^\n]*)\n([\s\S]*)\n```$/;

/** The file text of a read_currently_open_file result, without its fence. */
function unfence(content: string): { path: string; text: string } | undefined {
  const m = FENCE.exec(content);
  return m ? { path: m[1], text: m[2] } : undefined;
}

function contentsArg(args: Record<string, unknown> | undefined) {
  const c = args?.contents;
  if (typeof c === "string") return c;
  // Contents sent as a JSON value are written indented (createNewFile.ts)
  if (typeof c === "object" && c !== null) return JSON.stringify(c, null, 2);
  return undefined;
}

/** What one finished IDE tool call holds of a file, if anything. */
export function describeIdeHeld(state: ToolCallState): HeldFact | undefined {
  const tool = state.toolCall?.function?.name;
  const out = state.output?.[0];
  const uri = out?.uri?.type === "file" ? out.uri.value : undefined;
  if (!out || !uri) return undefined;
  const key = fileKey(uri);
  // A note, flagged or not: its metadata says so even with a notice in front
  if (out.readDedup) return { kind: "note", key, meta: out.readDedup };
  if (isReadDedupNote(out.content)) return { kind: "note", key };
  // A result flagged as instruction-like has a notice in front of the text
  if (isFlaggedOutput(out.content)) return undefined;
  switch (tool) {
    case BuiltInToolNames.ReadFile:
      return {
        kind: "copy",
        key,
        text: out.content,
        startLine: 1,
        whole: true,
        source: "read",
        tool,
      };
    case BuiltInToolNames.ReadFileRange: {
      const start = Number(state.parsedArgs?.startLine);
      if (!Number.isInteger(start) || start < 1) return undefined;
      return {
        kind: "copy",
        key,
        text: out.content,
        startLine: start,
        whole: false,
        source: "read",
        tool,
      };
    }
    case BuiltInToolNames.ReadCurrentlyOpenFile: {
      const inner = unfence(out.content);
      if (!inner) return undefined;
      return {
        kind: "copy",
        key,
        text: inner.text,
        startLine: 1,
        whole: true,
        source: "read",
        tool,
      };
    }
    case BuiltInToolNames.CreateNewFile: {
      if (state.parsedArgs?.append === true) return undefined;
      const text = contentsArg(state.parsedArgs);
      if (text === undefined) return undefined;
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
    default:
      return undefined;
  }
}

/** The read tools whose results are checked against what the context holds. */
export const IDE_DEDUP_READ_TOOLS: readonly string[] = [
  BuiltInToolNames.ReadFile,
  BuiltInToolNames.ReadFileRange,
  BuiltInToolNames.ReadCurrentlyOpenFile,
];

function ideRequest(
  toolName: string,
  args: Record<string, unknown> | undefined,
  out: ContextItem,
): { request: ReadRequest; fresh: string } | undefined {
  const uri = out.uri?.type === "file" ? out.uri.value : undefined;
  if (!uri) return undefined;
  const key = fileKey(uri);
  const path = (out.description || out.name || uri).replace(
    / \(lines \d+-\d+\)$/,
    "",
  );
  if (toolName === BuiltInToolNames.ReadFileRange) {
    const start = Number(args?.startLine);
    const end = Number(args?.endLine);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
    return {
      request: { key, path, tool: toolName, range: { start, end } },
      fresh: out.content,
    };
  }
  if (toolName === BuiltInToolNames.ReadCurrentlyOpenFile) {
    const inner = unfence(out.content);
    if (!inner) return undefined;
    return {
      request: { key, path: inner.path || path, tool: toolName },
      fresh: inner.text,
    };
  }
  return { request: { key, path, tool: toolName }, fresh: out.content };
}

/**
 * The output a read stores: unchanged, or with its text replaced by a note or
 * a diff when `history` already holds the file. `history` is exactly what the
 * next request is built from (in a Loop run with a fresh context, from the
 * run's prompt on); the part after its newest summary is what is sent.
 * Call it before the injection check: a flagged read is kept whole, and the
 * note or diff is checked like any other result.
 */
export function dedupIdeReadOutput(
  toolName: string,
  args: Record<string, unknown> | undefined,
  output: ContextItem[],
  history: readonly ChatHistoryItem[],
  options: ReadDedupOptions = {},
): ContextItem[] {
  if (!IDE_DEDUP_READ_TOOLS.includes(toolName) || output.length !== 1) {
    return output;
  }
  if (options.enabled === false) return output;
  const asked = ideRequest(toolName, args, output[0]);
  if (!asked) return output;
  // Text that would be flagged is never matched against a copy (flagged
  // copies are not used), so it is returned whole
  if (isFlaggedOutput(output[0].content)) return output;
  const window = heldWindow(afterNewestSummary(history), describeIdeHeld);
  const outcome = dedupFileRead(asked.request, asked.fresh, window, options);
  if (outcome.kind === "full") return output;
  return [
    {
      ...output[0],
      content: outcome.text,
      readDedup: noteMeta(asked.request, outcome, output[0].content),
    },
  ];
}
