import type { ChatHistoryItem, RemovedByUser } from "core";
import { countModelTokens } from "core/llm/contextBreakdown";
import { BuiltInToolNames } from "core/tools/builtIn";
import { firstAfterSummary } from "core/util/compactionPlan";
import { removedToolResultStub } from "core/util/contextRemoval";
import {
  renderContextItems,
  renderContextItemsWithStatus,
} from "core/util/messageContent";
import { historyKey } from "./selectiveCompaction";

/**
 * "Clear old tool results" when compaction cannot make room: the oldest
 * tool results are sent as one-line stubs, in one batch, until the prompt
 * is back under a target. It uses the marks of "Choose what to keep", so
 * the results stay in the session and can be put back there. Only the
 * person starts it.
 */

/** The newest tool rounds are never cleared. */
export const KEPT_ROUNDS = 3;
/** Results smaller than this are not worth a stub. */
const MIN_TOKENS = 200;

export interface ToolResultClearing {
  marks: Record<string, RemovedByUser>;
  count: number;
  tokens: number;
}

/**
 * The oldest results that free `needed` tokens. Undefined when clearing
 * every result that may go frees less than `atLeast`.
 */
export function planClearing(
  history: readonly ChatHistoryItem[],
  needed: number,
  atLeast: number,
  modelName?: string,
): ToolResultClearing | undefined {
  const rounds: number[] = [];
  for (let i = firstAfterSummary(history); i < history.length; i++) {
    const item = history[i];
    if (
      item.message.role === "assistant" &&
      item.toolCallStates?.length &&
      !item.removedByUser?.turn
    ) {
      rounds.push(i);
    }
  }
  const marks: Record<string, RemovedByUser> = {};
  let count = 0;
  let tokens = 0;
  for (const i of rounds.slice(0, Math.max(0, rounds.length - KEPT_ROUNDS))) {
    if (tokens >= needed) break;
    const item = history[i];
    const removed = [...(item.removedByUser?.toolResults ?? [])];
    const before = removed.length;
    for (const state of item.toolCallStates ?? []) {
      if (tokens >= needed) break;
      if (!state.output?.length || removed.includes(state.toolCallId)) continue;
      const body =
        state.toolCall?.function?.name === BuiltInToolNames.RunTerminalCommand
          ? renderContextItemsWithStatus(state.output)
          : renderContextItems(state.output);
      if (body.length < MIN_TOKENS * 2) continue;
      const size = countModelTokens(body, modelName);
      if (size < MIN_TOKENS) continue;
      removed.push(state.toolCallId);
      count++;
      tokens +=
        size -
        countModelTokens(
          removedToolResultStub(undefined, body.length),
          modelName,
        );
    }
    if (removed.length > before) {
      marks[historyKey(item, i)] = {
        ...item.removedByUser,
        toolResults: removed.sort(),
      };
    }
  }
  return count > 0 && tokens >= atLeast ? { marks, count, tokens } : undefined;
}
