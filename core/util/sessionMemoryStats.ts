import type { ChatHistoryItem, ChatMessage, MessageContent } from "..";

/**
 * Where the bytes of a session's history are (plans/memory-and-history.md,
 * row V1, the counters only). A pure walk over the items: nothing is
 * retained, and no panel or command reads it yet.
 *
 * Sizes are UTF-8 bytes of the text held, not heap size: the heap cost of a
 * string depends on the engine. Image bytes are the length of the data URL,
 * which is what the item holds in memory and writes to disk. A tool's output
 * is held twice (the tool message and the output on the call state) and both
 * copies are counted, because both are held.
 */

export const MEMORY_CATEGORIES = [
  "userText",
  "assistantText",
  "toolCalls",
  "toolOutput",
  "reasoning",
  "images",
  "contextItems",
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export type MemoryBytes = Record<MemoryCategory, number>;

export interface SessionMemoryStats {
  items: number;
  totalBytes: number;
  byCategory: MemoryBytes;
  /** The item holding the most bytes, for "where did it go". */
  largestItem?: { index: number; bytes: number };
}

function textBytes(text: string | undefined): number {
  return text ? Buffer.byteLength(text, "utf8") : 0;
}

/** Text and image bytes of a message's content. */
function contentBytes(content: MessageContent | undefined): {
  text: number;
  images: number;
} {
  if (typeof content === "string") {
    return { text: textBytes(content), images: 0 };
  }
  let text = 0;
  let images = 0;
  for (const part of content ?? []) {
    if (part.type === "text") text += textBytes(part.text);
    else images += textBytes(part.imageUrl?.url);
  }
  return { text, images };
}

function addMessage(message: ChatMessage, by: MemoryBytes): void {
  const { text, images } = contentBytes(message.content as MessageContent);
  by.images += images;
  if (message.role === "tool") {
    by.toolOutput += text;
  } else if (message.role === "assistant") {
    by.assistantText += text;
    for (const call of message.toolCalls ?? []) {
      by.toolCalls +=
        textBytes(call.function?.name) + textBytes(call.function?.arguments);
    }
  } else {
    // user, system and thinking messages
    by.userText += text;
  }
}

function addItem(item: ChatHistoryItem, by: MemoryBytes): void {
  addMessage(item.message, by);
  by.reasoning += textBytes(item.reasoning?.text);
  if (item.reasoning?.details) {
    by.reasoning += textBytes(JSON.stringify(item.reasoning.details));
  }
  for (const context of item.contextItems ?? []) {
    by.contextItems += textBytes(context.content);
  }
  for (const state of item.toolCallStates ?? []) {
    for (const output of state.output ?? []) {
      by.toolOutput += textBytes(output.content);
    }
  }
}

function emptyBytes(): MemoryBytes {
  return Object.fromEntries(
    MEMORY_CATEGORIES.map((category) => [category, 0]),
  ) as MemoryBytes;
}

function sum(by: MemoryBytes): number {
  return MEMORY_CATEGORIES.reduce((total, category) => total + by[category], 0);
}

export function measureSessionMemory(
  history: readonly ChatHistoryItem[],
): SessionMemoryStats {
  const byCategory = emptyBytes();
  let largestItem: SessionMemoryStats["largestItem"];
  history.forEach((item, index) => {
    const own = emptyBytes();
    addItem(item, own);
    const bytes = sum(own);
    for (const category of MEMORY_CATEGORIES) {
      byCategory[category] += own[category];
    }
    if (bytes > (largestItem?.bytes ?? 0)) largestItem = { index, bytes };
  });
  return {
    items: history.length,
    totalBytes: sum(byCategory),
    byCategory,
    largestItem,
  };
}
