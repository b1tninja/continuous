import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { cleanMcpText } from "core/tools/mcpDescriptionLimits.js";
import {
  joinMcpItems,
  MCP_TOOL_RESULT_CHAR_CAP,
  mcpResultNotice,
  mcpToolResultText,
  uncappedMcpToolResultItems,
} from "core/tools/mcpToolResult.js";
import { flagToolText } from "core/tools/permissions/injection.js";
import {
  pagedAnswer,
  type RecallRequest,
  type RecallToolNames,
} from "core/util/historyRecall.js";
import { getContinueGlobalPath } from "core/util/paths.js";
import { scrubForDisk } from "core/util/secretScan/scrubForDisk.js";

import { logger } from "../util/logger.js";

/*
  TR27: an MCP result longer than the cap reaches the model cut, as in the
  editor, and the whole of it is kept in a file. Recall reads that file in
  pages. The Read tool could not: it takes no range, and a file outside the
  workspace asks first.
*/

/** The most characters of one result that are kept. */
export const SPILL_MAX_CHARS = 5_000_000;
/** Longer lines are broken, so that every part of them can be paged to. */
export const SPILL_LINE_CHARS = 2_000;
/** Files older than this, and all but the newest, are deleted. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FILES = 100;

const ID = /^mcp-[0-9a-f]{12}$/;
const FILE = /^mcp-[0-9a-f]{16}-[0-9a-f]{12}\.txt$/;

let spilled = false;

/** Whether this process kept a result, so Recall has to be on offer. */
export const hasSpilledMcpResults = () => spilled;

/** Beside the full output of long commands (core/util/commandOutputStore.ts). */
export const spillFolder = () =>
  path.join(getContinueGlobalPath(), "command-output");

/** A file's name carries its session: another session's id finds nothing. */
function fileOf(id: string, sessionId: string | undefined): string {
  const owner = createHash("sha256")
    .update(sessionId ?? "")
    .digest("hex")
    .slice(0, 16);
  return path.join(spillFolder(), `mcp-${owner}-${id.slice(4)}.txt`);
}

function prune(folder: string, now = Date.now()): void {
  const files: { file: string; at: number }[] = [];
  for (const name of fs.readdirSync(folder)) {
    if (!FILE.test(name)) continue;
    const file = path.join(folder, name);
    try {
      files.push({ file, at: fs.statSync(file).mtimeMs });
    } catch {
      // gone already
    }
  }
  files.sort((a, b) => b.at - a.at);
  files.forEach(({ file, at }, i) => {
    if (i < MAX_FILES - 1 && now - at < MAX_AGE_MS) return;
    try {
      fs.unlinkSync(file);
    } catch {
      // in use; the next write tries again
    }
  });
}

/** `text` cut at `max` without splitting a surrogate pair. */
function head(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** The lines of `text`, and the 1-based one that holds character `offset`. */
function wrapLines(
  text: string,
  offset: number,
): { lines: string[]; at: number } {
  const lines: string[] = [];
  let at = 1;
  let seen = 0;
  const push = (line: string, width: number) => {
    if (seen <= offset) at = lines.length + 1;
    lines.push(line);
    seen += width;
  };
  for (const line of text.split("\n")) {
    let rest = line;
    while (rest.length > SPILL_LINE_CHARS) {
      const part = head(rest, SPILL_LINE_CHARS);
      push(part, part.length);
      rest = rest.slice(part.length);
    }
    push(rest, rest.length + 1);
  }
  return { lines, at };
}

function keep(
  text: string,
  label: string,
  sessionId: string | undefined,
): { id: string; lines: string[]; at: number; whole: boolean } | undefined {
  try {
    const kept = head(text, SPILL_MAX_CHARS);
    const { lines, at } = wrapLines(
      scrubForDisk(kept),
      MCP_TOOL_RESULT_CHAR_CAP,
    );
    const folder = spillFolder();
    fs.mkdirSync(folder, { recursive: true });
    prune(folder);
    const id = `mcp-${randomBytes(6).toString("hex")}`;
    // The first line names the tool
    fs.writeFileSync(fileOf(id, sessionId), [label, ...lines].join("\n"), {
      flag: "wx",
      mode: 0o600,
    });
    spilled = true;
    return { id, lines, at, whole: kept.length === text.length };
  } catch (error) {
    logger.warn("Could not keep a long MCP result in a file", error);
    return undefined;
  }
}

/**
 * What the model reads of an MCP result. One over the cap is cut there, and
 * the note at its end says how to read on.
 */
export function cliMcpResultText(
  result: unknown,
  call: { tool: string; sessionId?: string },
): string {
  const response = result ?? {};
  if ((response as { isError?: unknown }).isError) {
    return mcpToolResultText(response);
  }
  const items = uncappedMcpToolResultItems(response);
  const total = items.reduce((n, item) => n + item.content.length, 0);
  if (total <= MCP_TOOL_RESULT_CHAR_CAP) return mcpToolResultText(response);

  const full = joinMcpItems(items);
  const label = cleanMcpText(call.tool, 120).text.replace(/\s+/g, " ");
  const saved = keep(full, label, call.sessionId);
  if (!saved) return mcpToolResultText(response);

  const shown = head(full, MCP_TOOL_RESULT_CHAR_CAP);
  const cut = full.length - shown.length;
  const next = JSON.stringify({ id: saved.id, line: saved.at });
  const what = saved.whole
    ? "The full result"
    : `Its first ${SPILL_MAX_CHARS} characters`;
  const body = `${shown}\n\n(${cut} ${cut === 1 ? "character" : "characters"} of MCP tool result truncated)\n[${what} ${saved.whole ? "is" : "are"} saved as ${saved.id} (${saved.lines.length} lines). Next part: Recall ${next}]`;
  const notice = mcpResultNotice(response);
  return notice ? `${notice}\n\n${body}` : body;
}

/** Recall's answer for a saved result; undefined when `id` is not one. */
export function recallSpilledMcpResult(
  request: RecallRequest,
  names: RecallToolNames,
  sessionId: string | undefined,
): string | undefined {
  const id = request.id.trim().toLowerCase();
  if (!ID.test(id)) return undefined;
  let saved: string;
  try {
    saved = fs.readFileSync(fileOf(id, sessionId), "utf8");
  } catch {
    return `${id} is not kept any more, or belongs to another conversation. Long MCP results are kept for 7 days at most.`;
  }
  const end = saved.indexOf("\n");
  const answer = pagedAnswer(
    id,
    `${id} ${saved.slice(0, end)}`,
    "",
    saved.slice(end + 1),
    { ...request, id },
    names,
  );
  // Treated as the MCP result it is
  return flagToolText(answer, { stripHidden: true }).text;
}
