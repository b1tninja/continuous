import { cancelledEditResult } from "../edit/editFailure";
import type { ChatHistoryItem, ChatMessage, ToolCallState } from "../index.js";
import { chatMessageIsEmpty } from "../llm/messages";
import { extractPathsFromCodeBlocks } from "../llm/utils/extractPathsFromCodeBlocks";
import { isSubagentRunFinished } from "../subagents/result";
import { BuiltInToolNames } from "../tools/builtIn";
import { isFlaggedOutput } from "../tools/permissions/injection";

import { wasRunningAtClose } from "./backgroundNotice";
import { toldKeys } from "./boundaryReports";
import { unloadedResultOf } from "./historyCheckpoint";
import { indexResults, type HistoryResult } from "./historyIndex";
import {
  renderContextItems,
  renderContextItemsWithStatus,
} from "./messageContent";
import {
  lastSummaryIndex,
  type UnloadedCall,
  type UnloadedHistory,
} from "./unloadedHistory";

/**
 * Which items of a large compacted session stay on disk when it is opened,
 * and the stubs that stand for them (unloadedHistory.ts).
 *
 * Kept loaded before the newest summary: the person's messages, earlier
 * summaries, and the few items whose content something still reads (a call
 * that never finished, a background command, a tool search). Anything this
 * cannot describe exactly makes the session open whole.
 *
 * Plain TypeScript with no node imports, so the GUI's tests build the same
 * stubs core does.
 */

/** Prefix length at which opening from the newest checkpoint is worth it. */
export const OPEN_FROM_CHECKPOINT_MIN = 80;

/** The newest calls the permission reviewer reads (MAX_TOOL_CALLS). */
export const REVIEWED_CALLS = 30;
/** Longer arguments than this for the reviewer keep their item loaded. */
const REVIEW_ARGS_MAX_CHARS = 8_000;

const FINISHED = new Set(["done", "errored", "canceled"]);
const STUBBED_ROLES = new Set(["assistant", "tool", "thinking", "system"]);
const COMMAND_STATE_TOOLS = new Set(["read_command_output", "stop_command"]);

export interface OpenOptions {
  sessionId?: string;
  /** The hash that names item `index`. */
  keyOf?: (index: number) => string;
  /** Tool calls of commands core still holds for this session. */
  liveCommands?: ReadonlySet<string>;
  minPrefix?: number;
}

const callsOf = (item: ChatHistoryItem): ToolCallState[] =>
  item.toolCallStates ?? [];

function messageCalls(item: ChatHistoryItem) {
  const m = item.message;
  return m.role === "assistant" || m.role === "thinking"
    ? (m.toolCalls ?? [])
    : [];
}

function wellFormed(item: ChatHistoryItem): boolean {
  const m = item?.message;
  if (!m || typeof m.role !== "string") return false;
  if (item.toolCallStates !== undefined && !Array.isArray(item.toolCallStates))
    return false;
  if (item.contextItems !== undefined && !Array.isArray(item.contextItems))
    return false;
  const calls = (m as { toolCalls?: unknown }).toolCalls;
  if (calls !== undefined && !Array.isArray(calls)) return false;
  return callsOf(item).every(
    (s) =>
      !!s &&
      typeof s === "object" &&
      !!s.toolCall?.function &&
      (s.output === undefined || Array.isArray(s.output)),
  );
}

/**
 * Where the loaded part starts: at the newest summary, or earlier so that
 * no tool result after it answers a call before it and no reasoning is cut
 * from its answer.
 */
export function openBoundary(history: readonly ChatHistoryItem[]): number {
  let at = lastSummaryIndex(history);
  if (at <= 0) return 0;
  const callAt = new Map<string, number>();
  const answers: number[] = [];
  history.forEach((item, i) => {
    const m = item.message;
    if (m.role === "tool") {
      const c = callAt.get(m.toolCallId);
      if (c !== undefined) answers[i] = c;
      return;
    }
    for (const call of messageCalls(item)) if (call?.id) callAt.set(call.id, i);
    for (const s of callsOf(item))
      if (s.toolCallId) callAt.set(s.toolCallId, i);
  });
  for (let i = history.length - 1; i >= at && i > 0; i--) {
    const c = answers[i];
    if (c !== undefined && c < at) at = c;
  }
  while (at > 0 && history[at - 1].message.role === "thinking") at--;
  return at;
}

function lastUserIndex(history: readonly ChatHistoryItem[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].message.role === "user") return i;
  }
  return -1;
}

/** The text constructMessages sends for a finished call's result. */
function sentResult(state: ToolCallState): string {
  const name = state.toolCall.function?.name;
  if (state.status === "canceled") {
    return cancelledEditResult(name, state.parsedArgs) ?? "";
  }
  if (!state.output) return "";
  return name === BuiltInToolNames.RunTerminalCommand
    ? renderContextItemsWithStatus(state.output)
    : renderContextItems(state.output);
}

/** The files getApplicableRules reads from that result. */
function ruleFiles(state: ToolCallState): string[] {
  const text = sentResult(state);
  const files = text.includes("```") ? extractPathsFromCodeBlocks(text) : [];
  for (const out of state.output ?? []) {
    if (out?.uri?.type === "file" && out.uri.value) files.push(out.uri.value);
  }
  return files;
}

/** Whether constructMessages sends this item's tool results. */
function sendsResults(item: ChatHistoryItem): boolean {
  const m = item.message;
  if (m.role !== "assistant") return false;
  if (!m.toolCalls) return !chatMessageIsEmpty(m);
  const complete = m.toolCalls.filter((c) => !!c?.id && !!c.function?.name);
  return !chatMessageIsEmpty({
    ...m,
    toolCalls: complete.length ? complete : undefined,
  });
}

function needsWhole(item: ChatHistoryItem, inLastTurn: boolean): boolean {
  if (!STUBBED_ROLES.has(item.message.role)) return true;
  if (item.conversationSummary !== undefined) return true;
  if (item.reasoning?.active) return true;
  if (inLastTurn && item.interrupted) return true;
  if (item.message.role === "thinking" && item.message.toolCalls?.length)
    return true;
  if (item.message.role !== "assistant" && callsOf(item).length) return true;
  return callsOf(item).some(
    (s) =>
      !FINISHED.has(s.status) ||
      (!!s.subagent && !isSubagentRunFinished(s.subagent.status)) ||
      s.toolCall.function.name === BuiltInToolNames.SearchTools ||
      // Resume and the repeat guard read these of the last turn
      (inLastTurn && s.status !== "done"),
  );
}

function idsOf(item: ChatHistoryItem): string[] {
  const m = item.message;
  if (m.role === "tool") return [m.toolCallId];
  return [
    ...messageCalls(item).map((c) => c?.id ?? ""),
    ...callsOf(item).map((s) => s.toolCallId),
  ].filter(Boolean);
}

function readsCommandState(item: ChatHistoryItem): boolean {
  return (
    messageCalls(item).some((c) =>
      COMMAND_STATE_TOOLS.has(c?.function?.name ?? ""),
    ) ||
    callsOf(item).some((s) => COMMAND_STATE_TOOLS.has(s.toolCall.function.name))
  );
}

function unknownCommands(history: readonly ChatHistoryItem[]) {
  return wasRunningAtClose(history as never, () => false, toldKeys(history));
}

/** Items of background commands that a later request may still report. */
function commandItems(
  history: readonly ChatHistoryItem[],
  end: number,
  live: ReadonlySet<string>,
): Set<number> {
  const wanted = new Set<string>(live);
  for (const c of unknownCommands(history)) wanted.add(c.key);
  const keep = new Set<number>();
  if (!wanted.size) return keep;
  const stateCalls = new Set<string>();
  history.forEach((item, i) => {
    const ids = idsOf(item);
    const state =
      readsCommandState(item) || ids.some((id) => stateCalls.has(id));
    if (state) for (const id of ids) stateCalls.add(id);
    if (i < end && (state || ids.some((id) => wanted.has(id)))) keep.add(i);
  });
  return keep;
}

function stubMessage(m: ChatMessage): ChatMessage {
  const id = (m as { id?: string }).id;
  const base = id === undefined ? {} : { id };
  switch (m.role) {
    case "tool":
      return { ...base, role: "tool", content: "", toolCallId: m.toolCallId };
    case "assistant":
      return {
        ...base,
        role: "assistant",
        content: "",
        ...(m.toolCalls?.length && {
          toolCalls: m.toolCalls.map((c) => ({
            id: c?.id,
            type: "function" as const,
            function: { name: c?.function?.name, arguments: "" },
          })),
        }),
      };
    default:
      return { ...base, role: m.role, content: "" } as ChatMessage;
  }
}

function reviewArgsFit(state: ToolCallState): boolean {
  const json: string | undefined = JSON.stringify(state.parsedArgs);
  return (json?.length ?? 0) <= REVIEW_ARGS_MAX_CHARS;
}

function unloadedCall(
  state: ToolCallState,
  result: HistoryResult | undefined,
  sends: boolean,
  reviewed: boolean,
): UnloadedCall {
  const complete = !!state.toolCall.id && !!state.toolCall.function.name;
  const files = sends && complete ? ruleFiles(state) : [];
  const flagged =
    reviewed && !!state.output?.some((o) => isFlaggedOutput(o?.content));
  return {
    id: state.toolCallId,
    tool: state.toolCall.function.name,
    ...(result && { result: unloadedResultOf(result) }),
    ...(files.length && { files }),
    ...(reviewed && {
      review: {
        ...(state.parsedArgs !== undefined && { args: state.parsedArgs }),
        ...(flagged && { flagged: true as const }),
      },
    }),
  };
}

/**
 * A loaded call whose result is the text of a stubbed tool message (a call
 * id used twice): that message stays loaded, so both read the same.
 */
function keepSharedResults(
  history: readonly ChatHistoryItem[],
  stub: boolean[],
): void {
  const lastResult = new Map<string, number>();
  history.forEach((item, i) => {
    if (item.message.role === "tool")
      lastResult.set(item.message.toolCallId, i);
  });
  history.forEach((item, i) => {
    if (stub[i]) return;
    for (const s of callsOf(item)) {
      const at = lastResult.get(s.toolCallId);
      if (at !== undefined && stub[at]) stub[at] = false;
    }
  });
}

function build(
  history: ChatHistoryItem[],
  options: OpenOptions,
): { history: ChatHistoryItem[]; from: number } {
  const whole = { history, from: 0 };
  const min = options.minPrefix ?? OPEN_FROM_CHECKPOINT_MIN;
  if (history.length <= min || !history.every(wellFormed)) return whole;
  const end = openBoundary(history);
  if (end < min) return whole;

  let total = 0;
  for (const item of history) total += callsOf(item).length;
  const reviewedFrom = total - REVIEWED_CALLS;
  const turn = lastUserIndex(history);
  const commands = commandItems(
    history,
    end,
    options.liveCommands ?? new Set(),
  );

  const firstCall: number[] = [];
  let seen = 0;
  const stub = history.map((item, i) => {
    firstCall[i] = seen;
    seen += callsOf(item).length;
    if (i >= end || commands.has(i)) return false;
    if (needsWhole(item, turn >= 0 && i > turn)) return false;
    return callsOf(item).every(
      (s, k) => firstCall[i] + k < reviewedFrom || reviewArgsFit(s),
    );
  });
  keepSharedResults(history, stub);
  if (!stub.includes(true)) return whole;

  const results = new Map(indexResults(history).map((r) => [r.ordinal, r]));
  const sessionId = options.sessionId ?? "";
  const opened = history.map((item, i): ChatHistoryItem => {
    if (!stub[i]) return item;
    const sends = sendsResults(item);
    const calls = callsOf(item).map((s, k) =>
      unloadedCall(
        s,
        results.get(firstCall[i] + k + 1),
        sends,
        firstCall[i] + k >= reviewedFrom,
      ),
    );
    const unloadedHistory: UnloadedHistory = {
      sessionId,
      index: i,
      key: options.keyOf ? options.keyOf(i) : String(i),
      ...(calls.length && { calls }),
    };
    return {
      message: stubMessage(item.message),
      contextItems: [],
      historyUnloaded: true,
      unloadedHistory,
    };
  });

  // The background commands a request would report must not change
  if (
    JSON.stringify(unknownCommands(opened)) !==
    JSON.stringify(unknownCommands(history))
  ) {
    return whole;
  }
  return { history: opened, from: end };
}

/**
 * History for opening a session: from the newest compaction checkpoint to
 * the end, with stubs for most items before it. A short prefix, no
 * checkpoint, or a history this cannot read is returned whole.
 */
export function openFromCheckpoint(
  history: ChatHistoryItem[],
  options: OpenOptions = {},
): { history: ChatHistoryItem[]; from: number } {
  try {
    return build(history, options);
  } catch {
    return { history, from: 0 };
  }
}
