import { createHash } from "crypto";

import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem } from "core/index.js";
import type { PromptSegment } from "core/llm/promptSegments.js";
import { totalInputTokens } from "core/llm/utils/cacheStats.js";
import type { ChatCompletionFunctionTool } from "openai/resources.mjs";

import { checkpointIndex } from "../stream/checkpoint.js";
import type { RequestCacheFacts } from "../util/cacheMiss.js";

/**
 * The last request the session's conversation sent, kept for `/context` and
 * `GET /state` (plans/ROADMAP.md J0). Keeping it costs nothing per request:
 * references only, and the breakdown is computed when someone asks. The
 * request before it is kept for the cache comparison. In memory only.
 */

/** What the stream knows about a request besides its segments. */
export interface SentRequest {
  model: ModelConfig;
  /** The history the request was built from, as sent. */
  history: ChatHistoryItem[];
  /** The whole history at that moment. */
  fullHistory: ChatHistoryItem[];
  /** The session's own conversation, not a subagent's or a worker's. */
  main: boolean;
  userTurnBase?: number;
  /** Tool results left out to fit the window. */
  pruned?: number;
  sessionId?: string;
}

export type RequestOrigin = Pick<SentRequest, "main" | "sessionId">;

/** Undefined for a request sent outside a turn. */
export function sentRequestOf(
  options: {
    origin?: RequestOrigin;
    model: ModelConfig;
    chatHistory: ChatHistoryItem[];
    idHistory?: ChatHistoryItem[];
    userTurnBase?: number;
  },
  history: ChatHistoryItem[],
  pruned: number,
): SentRequest | undefined {
  if (!options.origin) return undefined;
  return {
    ...options.origin,
    model: options.model,
    history,
    fullHistory: options.idHistory ?? options.chatHistory,
    userTurnBase: options.userTurnBase,
    pruned,
  };
}

export interface RequestUsage {
  inputTokens: number;
  outputTokens: number;
  readTokens: number;
  writeTokens: number;
}

export interface MessagePrint {
  hash: string;
  chars: number;
}

export interface CapturedRequest extends SentRequest {
  /** Counts up with every captured request. */
  seq: number;
  systemMessage: string;
  tools: ChatCompletionFunctionTool[];
  environmentBlock?: string;
  taskListBlock?: string;
  turnTail?: string;
  segments: readonly PromptSegment[];
  /** The conversation's messages as sent, without the task list block. */
  messages: readonly unknown[];
  facts: RequestCacheFacts;
  usage?: RequestUsage;
  previous?: Pick<
    CapturedRequest,
    "segments" | "facts" | "messages" | "taskListBlock"
  >;
}

let last: CapturedRequest | undefined;
let seq = 0;

const hash = (text: string) =>
  createHash("sha1").update(text).digest("base64").slice(0, 16);

/** A hash of the newest summary of a history, "" when it has none. */
export function checkpointOf(history: readonly ChatHistoryItem[]): string {
  const at = checkpointIndex(history);
  return at < 0 ? "" : hash(`${at}\0${history[at].conversationSummary}`);
}

export function messagePrints(messages: readonly unknown[]): MessagePrint[] {
  return messages.map((m) => {
    const text = JSON.stringify(m) ?? "";
    return { hash: hash(text), chars: text.length };
  });
}

/** The facts the cache miss tracker compares. */
export function cacheFactsOf(
  model: string,
  request: SentRequest | undefined,
  isCompacting: boolean | undefined,
): RequestCacheFacts {
  if (isCompacting || request?.main === false) return { side: true };
  if (!request) return { model };
  return {
    model: `${request.model.provider ?? ""}/${model}`,
    checkpoint: checkpointOf(request.fullHistory),
    leftOut: request.pruned ?? 0,
  };
}

export function captureRequest(
  request: SentRequest,
  sent: Pick<
    CapturedRequest,
    | "systemMessage"
    | "tools"
    | "environmentBlock"
    | "taskListBlock"
    | "turnTail"
    | "segments"
    | "messages"
    | "facts"
  >,
): void {
  if (!request.main) return;
  const before = last?.sessionId === request.sessionId ? last : undefined;
  last = {
    ...request,
    ...sent,
    // A caller without the history service appends to the same array
    fullHistory: [...request.fullHistory],
    seq: ++seq,
    previous: before && {
      segments: before.segments,
      facts: before.facts,
      messages: before.messages,
      taskListBlock: before.taskListBlock,
    },
  };
}

/** The provider's usage of the captured request, in the OpenAI shape. */
export function noteContextUsage(
  usage:
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: {
          cached_tokens?: number;
          cache_read_tokens?: number;
          cache_write_tokens?: number;
        };
      }
    | null
    | undefined,
): void {
  if (!last || !usage) return;
  const d = usage.prompt_tokens_details;
  const readTokens = d?.cache_read_tokens ?? d?.cached_tokens ?? 0;
  const writeTokens = d?.cache_write_tokens ?? 0;
  const outputTokens = usage.completion_tokens ?? 0;
  const inputTokens = totalInputTokens(
    last.model.provider ?? "",
    last.model.model ?? "",
    {
      promptTokens: usage.prompt_tokens ?? 0,
      completionTokens: outputTokens,
      promptTokensDetails: {
        cachedTokens: readTokens,
        cacheWriteTokens: writeTokens,
      },
    },
  );
  if (inputTokens > 0) {
    last.usage = { inputTokens, outputTokens, readTokens, writeTokens };
  }
}

export function lastCapturedRequest(): CapturedRequest | undefined {
  return last;
}

export function resetCapturedRequest(): void {
  last = undefined;
}
