import type {
  ChatHistoryItem,
  ChatMessage,
  ThinkingChatMessage,
  ToolCall,
} from "core/index.js";
import { thinkingDisplayDefaultsToOmitted } from "core/llm/llms/anthropicThinking.js";
import { renderChatMessage } from "core/util/messageContent.js";

import { checkpointIndex } from "../stream/checkpoint.js";
import { reasoningReplayOf } from "../stream/requestBody.js";

/**
 * The CLI's history in the shape core's context breakdown walks
 * (core/llm/contextBreakdownCore.ts), holding what
 * `chatMessagesFromUnifiedHistory` and `buildChatRequestBody` send. Copies
 * only; the history is not changed.
 */

type ToolState = NonNullable<ChatHistoryItem["toolCallStates"]>[number];

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The reasoning a request sends back with a reply, as thinking messages. */
function replayedReasoning(
  item: ChatHistoryItem,
  model: { provider?: string; model?: string },
): ThinkingChatMessage[] {
  const reasoning = item.reasoning;
  if (!reasoning) return [];
  const replay = reasoningReplayOf(model.provider ?? "");
  if (replay === "content") {
    return reasoning.text
      ? [{ role: "thinking", content: reasoning.text }]
      : [];
  }
  if (replay !== "details") return [];
  const signed = !thinkingDisplayDefaultsToOmitted(model.model ?? "");
  return (reasoning.details ?? []).flatMap((d): ThinkingChatMessage[] => {
    if (d?.type === "reasoning.encrypted" && str(d.data)) {
      return [{ role: "thinking", content: "", redactedThinking: str(d.data) }];
    }
    if (!signed || !str(d?.signature) || !str(d?.text)) return [];
    return [
      { role: "thinking", content: str(d.text), signature: str(d.signature) },
    ];
  });
}

const stateOf = (call: ToolCall, content: string): ToolState => ({
  toolCallId: call.id,
  toolCall: call,
  status: "done",
  parsedArgs: {},
  output: [{ name: "", description: "", content }],
});

const callsOf = (message: ChatMessage): ToolCall[] =>
  message.role === "assistant" ? ((message.toolCalls ?? []) as ToolCall[]) : [];

/** Calls made in the history, by tool name. */
export function countToolCalls(
  history: readonly ChatHistoryItem[],
): Map<string, number> {
  const calls = new Map<string, number>();
  for (const item of history) {
    const names = item.toolCallStates?.length
      ? item.toolCallStates.map((s) => s.toolCall?.function?.name)
      : callsOf(item.message).map((c) => c.function?.name);
    for (const name of names) {
      if (typeof name === "string") calls.set(name, (calls.get(name) ?? 0) + 1);
    }
  }
  return calls;
}

/** Tool messages kept on their own in the history, by call id. */
function looseResults(
  history: readonly ChatHistoryItem[],
): Map<string, string> {
  const owned = new Set(
    history.flatMap((i) => (i.toolCallStates ?? []).map((s) => s.toolCallId)),
  );
  const out = new Map<string, string>();
  for (const { message } of history) {
    if (message.role === "tool" && !owned.has(message.toolCallId)) {
      out.set(message.toolCallId, str(message.content));
    }
  }
  return out;
}

function statesFor(
  item: ChatHistoryItem,
  loose: Map<string, string>,
): ToolState[] {
  const own = (item.toolCallStates ?? []).map((s) =>
    s.output?.length
      ? s
      : {
          ...s,
          output: [{ name: "", description: "", content: "Tool cancelled" }],
        },
  );
  const extra = callsOf(item.message).flatMap((call) => {
    const content = loose.get(call.id);
    return content === undefined ? [] : [stateOf(call, content)];
  });
  return [...own, ...extra];
}

export interface CountableHistory {
  /** The summary message the conversation starts with, or "". */
  summary: string;
  history: ChatHistoryItem[];
  /** For each item of `history`, the turn it belongs to, from 1. */
  turns: number[];
}

/** `sent` is the history a request carries; `turnBase` the turns before it. */
export function countableHistory(
  sent: readonly ChatHistoryItem[],
  model: { provider?: string; model?: string },
  turnBase = 0,
): CountableHistory {
  const at = checkpointIndex(sent);
  const summary = at < 0 ? "" : renderChatMessage(sent[at].message) || "";
  const rest = sent.slice(at + 1);
  const loose = looseResults(rest);
  const history: ChatHistoryItem[] = [];
  const turns: number[] = [];
  let turn = turnBase;
  const push = (item: ChatHistoryItem) => {
    history.push(item);
    turns.push(Math.max(1, turn));
  };
  for (const item of rest) {
    const { message } = item;
    if (message.role === "user") {
      turn += 1;
      // Attachments go out with text content only
      const contextItems =
        typeof message.content === "string" ? (item.contextItems ?? []) : [];
      push({ message, contextItems });
    } else if (message.role === "assistant") {
      for (const thought of replayedReasoning(item, model)) {
        push({ message: thought, contextItems: [] });
      }
      const states = statesFor(item, loose);
      const calls = callsOf(message);
      push({
        message: {
          ...message,
          toolCalls: calls.length ? calls : states.map((s) => s.toolCall),
        } as ChatMessage,
        contextItems: [],
        toolCallStates: states,
      });
    }
  }
  return { summary, history, turns };
}
