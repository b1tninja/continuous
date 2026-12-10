import { ModelConfig } from "@continuedev/config-yaml";
import { BaseLlmApi } from "@continuedev/openai-adapters";
import type { ChatHistoryItem, ChatMessage } from "core/index.js";
import {
  summariseSpan,
  type SummaryRequest,
} from "core/util/compactionSummarizer.js";
import { chatMessagesFromUnifiedHistory } from "core/util/messageConversion.js";
import { encode } from "gpt-tokenizer";
import { ChatCompletionFunctionTool } from "openai/resources.mjs";

import { runPreCompactHooks } from "./hooks/lifecycleHooks.js";
import { streamChatResponse } from "./stream/streamChatResponse.js";
import { StreamCallbacks } from "./stream/streamChatResponse.types.js";
import { resetCliToolListHold } from "./tools/toolListHold.js";
import { logger } from "./util/logger.js";
import {
  countChatHistoryTokens,
  countToolDefinitionTokens,
  countTotalInputTokens,
  getModelContextLimit,
  getModelMaxTokens,
} from "./util/tokenizer.js";

// Buffer cap/ratio for auto-compaction threshold calculation
export const AUTO_COMPACT_BUFFER_CAP = 15_000;
export const AUTO_COMPACT_BUFFER_RATIO = 0.8;

export interface CompactionResult {
  compactedHistory: ChatHistoryItem[];
  compactionIndex: number;
  compactionContent: string;
}

export interface CompactionCallbacks {
  onStreamContent?: (content: string) => void;
  onStreamComplete?: () => void;
  onError?: (error: Error) => void;
}

export interface CompactionOptions {
  callbacks?: CompactionCallbacks;
  abortController?: AbortController;
  systemMessageTokens?: number;
  /** What started it, for PreCompact hooks. Defaults to "manual". */
  trigger?: "manual" | "auto";
}

/** Share of the room left after the reply one summary request may use. */
const REQUEST_MARGIN = 0.9;

/**
 * The span a compaction summarises: everything after the newest summary (the
 * checkpoint), as the model sees it, and that summary to carry forward. The
 * system message is the head and is never summarised; system notes the TUI
 * adds to the history are not part of the conversation.
 */
export function compactionSpan(chatHistory: ChatHistoryItem[]): {
  previousSummary?: string;
  messages: ChatMessage[];
} {
  let start = 0;
  let previousSummary: string | undefined;
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const summary = chatHistory[i].conversationSummary;
    if (summary) {
      previousSummary = summary;
      start = i + 1;
      break;
    }
  }
  const span = chatHistory
    .slice(start)
    .filter((item) => item.message.role !== "system");
  const messages = chatMessagesFromUnifiedHistory(span).messages.filter(
    (m) => m.role !== "thinking",
  );
  return { previousSummary, messages };
}

/**
 * Compacts a chat history into a summary (core/util/compactionSummarizer.ts):
 * the span since the last summary is deduplicated and summarised whole,
 * in parts merged afterwards when it does not fit one request. Nothing is
 * pruned to make the request fit, and the previous summary is carried forward.
 * @param chatHistory The current chat history to compact
 * @param model The model configuration
 * @param llmApi The LLM API instance
 * @param options Optional configuration including callbacks, abort controller, and system message tokens
 * @returns The compacted history with compaction index
 */
export async function compactChatHistory(
  chatHistory: ChatHistoryItem[],
  model: ModelConfig,
  llmApi: BaseLlmApi,
  options?: CompactionOptions,
): Promise<CompactionResult> {
  const {
    callbacks,
    abortController,
    systemMessageTokens = 0,
    trigger = "manual",
  } = options || {};
  await runPreCompactHooks(trigger);

  const systemMessage = chatHistory.find(
    (item) => item.message.role === "system",
  );
  const head = systemMessage
    ? countChatHistoryTokens([systemMessage], model)
    : systemMessageTokens;
  const contextLimit = getModelContextLimit(model);
  // The request's own reply limit is the model's, so it is kept out as well
  const requestTokens = Math.max(
    1_024,
    Math.floor(
      (contextLimit - Math.min(getModelMaxTokens(model), contextLimit / 4)) *
        REQUEST_MARGIN,
    ) - head,
  );
  const controller = abortController || new AbortController();

  /** One summary request: the system message, then the prompt. */
  const complete = async (request: SummaryRequest): Promise<string> => {
    let text = "";
    const streamCallbacks: StreamCallbacks = {
      onContent: (content: string) => {
        text += content;
        callbacks?.onStreamContent?.(content);
      },
      onContentComplete: () => {
        callbacks?.onStreamComplete?.();
      },
    };
    await streamChatResponse(
      [
        ...(systemMessage ? [systemMessage] : []),
        {
          message: { role: "user", content: request.prompt },
          contextItems: [],
        },
      ],
      model,
      llmApi,
      controller,
      streamCallbacks,
      true,
    );
    return text;
  };

  try {
    const span = compactionSpan(chatHistory);
    const { summary: compactionContent } = await summariseSpan({
      previousSummary: span.previousSummary,
      messages: span.messages,
      requestTokens,
      countTokens: (text) => encode(text).length,
      complete,
    });
    const compactionMessage: ChatHistoryItem = {
      message: {
        role: "assistant",
        content: compactionContent,
      },
      contextItems: [],
      conversationSummary: compactionContent,
    };

    const compactedHistory: ChatHistoryItem[] = systemMessage
      ? [systemMessage, compactionMessage]
      : [compactionMessage];

    // The summary starts a new prompt: tool changes that waited apply now
    resetCliToolListHold();
    return {
      compactedHistory,
      compactionContent,
      compactionIndex: systemMessage ? 1 : 0,
    };
  } catch (error) {
    logger.error("Compaction failed", error);
    callbacks?.onError?.(error as Error);
    throw error;
  }
}

/**
 * Finds the compaction index in a chat history
 * @param chatHistory The chat history to search
 * @returns The index of the compaction message, or null if not found
 */
export function findCompactionIndex(
  chatHistory: ChatHistoryItem[],
): number | null {
  const compactedIndex = chatHistory.findIndex(
    (item) => item.conversationSummary !== undefined,
  );
  return compactedIndex === -1 ? null : compactedIndex;
}

/**
 * Gets the history to send to the LLM, taking compaction into account
 * @param fullHistory The complete chat history
 * @param compactionIndex The index of the compaction message, if any
 * @returns The history to send to the LLM
 */
/**
 * Prunes chat history by removing messages from the end while ensuring
 * the history ends with either an assistant message or a tool result message
 * @param chatHistory The chat history to prune
 * @returns The pruned chat history ending with assistant or tool message
 */
export function pruneLastMessage(
  chatHistory: ChatHistoryItem[],
): ChatHistoryItem[] {
  if (chatHistory.length === 0) {
    return chatHistory;
  }

  if (chatHistory.length === 1) {
    // Only one message - always return empty array
    return [];
  }

  const secondToLastIndex = chatHistory.length - 2;
  const secondToLastItem = chatHistory[secondToLastIndex];

  if (
    secondToLastItem.message.role === "assistant" &&
    (secondToLastItem.message as any).toolCalls?.length > 0
  ) {
    return chatHistory.slice(0, -2);
  } else if (secondToLastItem.message.role === "user") {
    return chatHistory.slice(0, -2);
  }

  return chatHistory.slice(0, -1);
}

export function getHistoryForLLM(
  fullHistory: ChatHistoryItem[],
  compactionIndex: number | null,
): ChatHistoryItem[] {
  if (compactionIndex === null || compactionIndex >= fullHistory.length) {
    return fullHistory;
  }

  // Include system message (if at index 0) and everything from compaction index forward
  const systemMessage =
    fullHistory[0]?.message?.role === "system" ? fullHistory[0] : null;
  const messagesFromCompaction = fullHistory.slice(compactionIndex);

  return systemMessage && compactionIndex > 0
    ? [systemMessage, ...messagesFromCompaction]
    : messagesFromCompaction;
}

/**
 * Parameters for auto-compaction check
 */
export interface AutoCompactParams {
  chatHistory: ChatHistoryItem[];
  model: ModelConfig;
  systemMessage?: string;
  tools?: ChatCompletionFunctionTool[];
}

/**
 * Get a descriptive message for auto-compaction that shows the context limit
 * @param model The model configuration
 * @returns A descriptive message explaining why compaction is needed
 */
export function getAutoCompactMessage(model: ModelConfig): string {
  const limit = getModelContextLimit(model);
  return `Approaching context limit (${(limit / 1000).toFixed(0)}K tokens). Auto-compacting chat history...`;
}

/**
 * The part of the window kept for the reply: `maxTokens`, unless that leaves
 * nothing to compact into (it may be larger than the window). Then a quarter
 * of the window; the request's own cap is fitted to the room left anyway.
 */
export function getReplyReserve(model: ModelConfig): number {
  const contextLimit = getModelContextLimit(model);
  const maxTokens = getModelMaxTokens(model);
  const inputSpace = contextLimit - maxTokens;
  const buffer =
    model.contextManagement?.autoCompactRatio === undefined
      ? Math.min(
          Math.max(
            maxTokens,
            Math.ceil((1 - AUTO_COMPACT_BUFFER_RATIO) * inputSpace),
          ),
          AUTO_COMPACT_BUFFER_CAP,
        )
      : 0;
  return inputSpace - buffer > 0 ? maxTokens : Math.floor(contextLimit / 4);
}

/**
 * Input token count at which auto-compaction triggers.
 *
 * By default this keeps a buffer of up to AUTO_COMPACT_BUFFER_CAP tokens below
 * the input space (contextLength - maxTokens). A model's
 * `contextManagement.autoCompactRatio` replaces that with a plain fraction of
 * the input space, and `contextManagement.autoCompactTokens` caps the result.
 * @param model The model configuration
 * @returns The threshold in input tokens
 */
export function getAutoCompactThreshold(model: ModelConfig): number {
  const contextLimit = getModelContextLimit(model);
  const maxTokens = getReplyReserve(model);
  const inputSpace = contextLimit - maxTokens;
  const { autoCompactRatio, autoCompactTokens } = model.contextManagement ?? {};

  let threshold: number;
  if (autoCompactRatio === undefined) {
    const ratioCompactionBuffer = Math.ceil(
      (1 - AUTO_COMPACT_BUFFER_RATIO) * inputSpace,
    );
    const safeCompactionBuffer = Math.max(maxTokens, ratioCompactionBuffer);
    const compactionBuffer = Math.min(
      safeCompactionBuffer,
      AUTO_COMPACT_BUFFER_CAP,
    );
    threshold = inputSpace - compactionBuffer;
  } else {
    threshold = Math.floor(autoCompactRatio * inputSpace);
  }
  if (autoCompactTokens !== undefined) {
    threshold = Math.min(threshold, autoCompactTokens);
  }

  return Math.max(0, threshold);
}

/**
 * Check if the chat history exceeds the auto-compact threshold.
 * Accounts for system message and tool definitions in the calculation.
 * @param params Object containing chatHistory, model, optional systemMessage, and optional tools
 * @returns Whether auto-compacting should be triggered
 */
export function shouldAutoCompact(params: AutoCompactParams): boolean {
  const { chatHistory, model, systemMessage, tools } = params;

  const inputTokens = countTotalInputTokens({
    chatHistory,
    systemMessage,
    tools,
    model,
  });
  const contextLimit = getModelContextLimit(model);
  const maxTokens = getReplyReserve(model);
  const compactionThreshold = getAutoCompactThreshold(model);

  const toolTokens = tools ? countToolDefinitionTokens(tools) : 0;
  const systemTokens = systemMessage ? encode(systemMessage).length : 0;
  let shouldCompact = inputTokens >= compactionThreshold;

  // Compaction only shrinks the history. If the system message and tools
  // alone reach the threshold, compacting cannot get under it and would run
  // on every request, so wait until the input no longer fits at all.
  const fixedTokens = systemTokens + toolTokens;
  if (
    shouldCompact &&
    fixedTokens >= compactionThreshold &&
    inputTokens < contextLimit - maxTokens
  ) {
    logger.warn(
      "Auto-compaction threshold is below the system message and tools; skipping compaction until the context is full",
      { fixedTokens, compactionThreshold },
    );
    shouldCompact = false;
  }

  logger.debug("Context usage check", {
    inputTokens,
    historyTokens: countChatHistoryTokens(chatHistory, model),
    systemTokens,
    toolTokens,
    contextLimit,
    maxTokens,
    reservedForOutput: maxTokens,
    compactionBuffer: contextLimit - maxTokens - compactionThreshold,
    compactionThreshold,
    shouldCompact,
  });

  return shouldCompact;
}
