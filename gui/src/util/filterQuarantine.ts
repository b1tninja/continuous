import type { RemovedByUser } from "core";
import { stopWasFiltered } from "core/util/turnEnd";
import { modelTurnLacksReply, turnFollowsToolResult } from "./emptyStop";

/**
 * A reply a provider's filter held back (Bedrock `content_filtered`, OpenAI
 * `content_filter`, a guardrail) comes back empty, and the same request is
 * filtered again every time: the tool result the model was answering stays
 * in the history and poisons each later turn. Withholding that result for
 * one retry, with the same stub "Choose what to keep" uses, is the cheapest
 * way past it. Nothing is deleted: the result stays in the session and can
 * be put back from that dialog.
 */

/** One history item, as far as the plan needs to see it. */
export interface QuarantineItem {
  message: {
    role: string;
    id?: string;
    content?: unknown;
    toolCallId?: string;
  };
  toolCallStates?: readonly { toolCallId: string }[];
  removedByUser?: RemovedByUser;
}

export interface FilterQuarantine {
  /** New marks by message id, ready for `applyContextRemovals`. */
  marks: Record<string, RemovedByUser>;
  /** The tool calls whose results are withheld, in history order. */
  toolCallIds: string[];
}

/** How the marks name a history item: its message id, else its position. */
function keyOf(item: QuarantineItem, index: number): string {
  return item.message.id ?? `#${index}`;
}

/**
 * The newest tool exchange: the tool results at the end of the history
 * (before the empty model turn), and the assistant item whose calls they
 * answer. Undefined when the history does not end that way.
 */
function newestExchange(
  history: readonly QuarantineItem[],
): { callItem: number; ids: string[] } | undefined {
  let i = history.length - 1;
  while (
    i >= 0 &&
    (history[i].message.role === "assistant" ||
      history[i].message.role === "thinking")
  ) {
    i--;
  }
  const results = new Set<string>();
  while (i >= 0 && history[i].message.role === "tool") {
    const id = history[i].message.toolCallId;
    if (id) results.add(id);
    i--;
  }
  if (results.size === 0) return undefined;
  for (; i >= 0; i--) {
    const states = history[i].toolCallStates;
    if (!states?.length) {
      // Reasoning may sit between the calls and their results; anything else
      // means the results belong to an earlier exchange this plan cannot see
      if (history[i].message.role === "thinking") continue;
      return undefined;
    }
    const ids = states.map((s) => s.toolCallId).filter((id) => results.has(id));
    return ids.length ? { callItem: i, ids } : undefined;
  }
  return undefined;
}

/**
 * What to withhold before asking again after a filtered, empty reply to a
 * tool result: the results of the newest tool exchange. Undefined when the
 * stop was not a filter, the turn has a reply or a tool call, it did not
 * follow a tool result (then the person's own message is the likely cause,
 * and is not ours to hide), it was already tried once, or every result in
 * that exchange is already removed.
 */
export function planFilterQuarantine(input: {
  history: readonly QuarantineItem[];
  stopReason?: string;
  alreadyTried?: boolean;
}): FilterQuarantine | undefined {
  if (input.alreadyTried) return undefined;
  if (!stopWasFiltered(input.stopReason)) return undefined;
  if (!modelTurnLacksReply(input.history)) return undefined;
  if (!turnFollowsToolResult(input.history)) return undefined;
  const exchange = newestExchange(input.history);
  if (!exchange) return undefined;
  const item = input.history[exchange.callItem];
  const already = new Set(item.removedByUser?.toolResults ?? []);
  const fresh = exchange.ids.filter((id) => !already.has(id));
  if (fresh.length === 0) return undefined;
  return {
    marks: {
      [keyOf(item, exchange.callItem)]: {
        ...item.removedByUser,
        toolResults: [...(item.removedByUser?.toolResults ?? []), ...fresh],
      },
    },
    toolCallIds: fresh,
  };
}
