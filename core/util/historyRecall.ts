import type { ChatHistoryItem } from "../index.js";
import {
  callLabel,
  indexResults,
  MESSAGE_ID,
  RESULT_ID,
  staleResults,
  type HistoryResult,
} from "./historyIndex";
import { renderChatMessage } from "./messageContent";

/**
 * The text the recall tool answers with (the `recall` tool of core and the
 * CLI's `Recall`). An id is `rN` for a tool result or `mN` for a message
 * (historyIndex.ts); both are read from the session's saved history, so an
 * id from before a compaction, or from before the editor was restarted,
 * still answers.
 *
 * Every answer that is not the text itself says where the text went: the
 * file and lines to read, the call that replaced it, or the search to run.
 * None of them asks for the same call again.
 */

/** Most characters of a result returned by one call (about 3,000 tokens). */
export const RECALL_MAX_CHARS = 12_000;

/** The names an answer uses for the other tools, which differ between the IDE and the CLI. */
export interface RecallToolNames {
  recall: string;
  search: string;
  /** The tool that reads a file, for a result that was a file read. */
  readFile: string;
}

export interface RecallRequest {
  id: string;
  /** First line to return, 1-based. Default 1. */
  line?: number;
}

function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length;
}

/** `{"id":"r12","line":181}` as the model would write the call. */
function recallCall(names: RecallToolNames, id: string, line?: number): string {
  return `${names.recall} ${JSON.stringify(line === undefined ? { id } : { id, line })}`;
}

function searchHint(names: RecallToolNames): string {
  return `${names.search} with a few words from what you are looking for lists the ids that hold them.`;
}

/** Where the text of a file read is now: the file itself. */
function rereadHint(
  result: HistoryResult,
  names: RecallToolNames,
): string | undefined {
  if (result.kind !== "read" || !result.path) return undefined;
  const range =
    result.startLine !== undefined &&
    result.startLine > 0 &&
    result.endLine !== undefined
      ? `, lines ${result.startLine}-${result.endLine}`
      : "";
  return `${names.readFile} ${result.path}${range} reads the file as it is now.`;
}

/**
 * A window of `text` that starts at `line` and holds at most `maxChars`
 * characters, on line boundaries when a line fits.
 */
export function pageOfLines(
  text: string,
  line: number,
  maxChars: number,
): { body: string; first: number; last: number; total: number; cut: boolean } {
  const lines = text.split("\n");
  const total = lines.length;
  const first = Math.min(Math.max(1, Math.floor(line)), total);
  let chars = 0;
  let last = first - 1;
  while (last < total) {
    const next = lines[last].length + 1;
    if (chars + next > maxChars && last >= first) break;
    if (chars + next > maxChars) {
      // One line longer than the page: its start, and say so
      return {
        body: lines[last].slice(0, maxChars),
        first,
        last: first,
        total,
        cut: true,
      };
    }
    chars += next;
    last++;
  }
  return {
    body: lines.slice(first - 1, last).join("\n"),
    first,
    last,
    total,
    cut: false,
  };
}

/** `text` as the recall tool returns it: a heading, then the lines asked for. */
export function pagedAnswer(
  id: string,
  heading: string,
  note: string,
  text: string,
  request: RecallRequest,
  names: RecallToolNames,
  maxChars = RECALL_MAX_CHARS,
): string {
  const total = lineCount(text);
  if (total === 0) return `${heading}${note}\n(the result was empty)`;
  const asked = request.line ?? 1;
  if (asked > total) {
    return `${id} has ${total} lines, so there is no line ${asked}. ${recallCall(names, id, Math.max(1, total - 40))} returns its end.`;
  }
  const page = pageOfLines(text, asked, maxChars);
  const whole = page.first === 1 && page.last === page.total && !page.cut;
  const parts = [
    `${whole ? heading : `${heading}, lines ${page.first}-${page.last} of ${page.total}`}${note}`,
    page.body,
  ];
  if (page.cut) {
    const rest =
      page.last < page.total
        ? ` ${recallCall(names, id, page.last + 1)} continues after it.`
        : "";
    parts.push(
      `[Line ${page.first} is ${text.split("\n")[page.first - 1].length} characters long; its first ${maxChars} are shown.${rest}]`,
    );
  } else if (page.last < page.total) {
    parts.push(
      `[${page.total - page.last} more lines. Next part: ${recallCall(names, id, page.last + 1)}]`,
    );
  }
  return parts.join("\n");
}

/** An answer, and whether it is the text asked for or where to look instead. */
export interface RecallAnswer {
  found: boolean;
  text: string;
}

const miss = (text: string): RecallAnswer => ({ found: false, text });

function recallResult(
  results: HistoryResult[],
  ordinal: number,
  calls: number,
  request: RecallRequest,
  names: RecallToolNames,
  maxChars: number,
  describeMissing: (ordinal: number) => string | undefined,
): RecallAnswer {
  const id = `r${ordinal}`;
  if (ordinal < 1 || ordinal > calls) {
    return miss(
      calls === 0
        ? `There is no ${id}: this conversation has no tool results yet. ${searchHint(names)}`
        : `There is no ${id}: this conversation's tool results are r1 to r${calls}. ${searchHint(names)}`,
    );
  }
  const result = results.find((r) => r.ordinal === ordinal);
  if (!result) {
    const label = describeMissing(ordinal) ?? "that call";
    return miss(
      `${id} (${label}) has no stored result: the call was stopped or never finished. ${searchHint(names)}`,
    );
  }
  const label = result.label;
  if (result.removed) {
    const where = rereadHint(result, names);
    return miss(
      `${id} (${label}) was taken out of the conversation by the person, so its text is not returned. ${where ?? "Ask them if you need it."}`,
    );
  }
  const stale = staleResults(results).get(ordinal);
  const reread = rereadHint(result, names);
  const staleNote = !stale
    ? ""
    : stale.reason === "edited"
      ? `. This is the text as it was read then; r${stale.by} changed the file afterwards.${reread ? ` ${reread}` : ""}`
      : stale.reason === "reread"
        ? `. The same file was read again later (r${stale.by}).`
        : `. The same call was made again later (r${stale.by}).`;
  return {
    found: true,
    text: pagedAnswer(
      id,
      `${id} ${label}${result.error ? " (failed)" : ""}`,
      staleNote,
      result.text,
      request,
      names,
      maxChars,
    ),
  };
}

/** What `recall` answers for `request` over a session's saved history. */
export function recallFromHistory(
  history: readonly ChatHistoryItem[],
  request: RecallRequest,
  names: RecallToolNames,
  maxChars = RECALL_MAX_CHARS,
): string {
  return resolveRecall(history, request, names, maxChars).text;
}

/** The same, saying whether the text was found: a caller with another store asks it on a miss. */
export function resolveRecall(
  history: readonly ChatHistoryItem[],
  request: RecallRequest,
  names: RecallToolNames,
  maxChars = RECALL_MAX_CHARS,
): RecallAnswer {
  const id = String(request.id ?? "").trim();
  const asResult = RESULT_ID.exec(id);
  if (asResult) {
    const calls = history.reduce(
      (n, item) => n + (item.toolCallStates?.length ?? 0),
      0,
    );
    return recallResult(
      indexResults(history),
      Number(asResult[1]),
      calls,
      request,
      names,
      maxChars,
      (ordinal) => {
        let n = 0;
        for (const item of history) {
          for (const state of item.toolCallStates ?? []) {
            if (++n === ordinal) {
              return callLabel(
                state.toolCall?.function?.name ?? "tool",
                state.parsedArgs ?? state.toolCall?.function?.arguments,
              );
            }
          }
        }
        return undefined;
      },
    );
  }
  const asMessage = MESSAGE_ID.exec(id);
  if (asMessage) {
    const at = Number(asMessage[1]);
    const item = history[at];
    const role = item?.message.role;
    if (!item || (role !== "user" && role !== "assistant")) {
      return miss(
        `There is no message m${at} in this conversation (messages are m0 to m${Math.max(0, history.length - 1)}, and a tool result has an id that starts with r). ${searchHint(names)}`,
      );
    }
    if (item.removedByUser?.turn) {
      return miss(
        `m${at} was taken out of the conversation by the person, so its text is not returned. Ask them if you need it.`,
      );
    }
    return {
      found: true,
      text: pagedAnswer(
        `m${at}`,
        `m${at} ${role === "user" ? "message from the person" : "your earlier message"}`,
        "",
        renderChatMessage(item.message),
        request,
        names,
        maxChars,
      ),
    };
  }
  return miss(
    `"${id.slice(0, 40)}" is not an id of this conversation. A tool result is r and a number (r12), a message is m and a number (m40). ${searchHint(names)}`,
  );
}
