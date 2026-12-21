import { JSONContent } from "@tiptap/react";
import { InputModifiers } from "core";

/**
 * Which queued messages a turn end sends. One: the first that is not a loop
 * answer, so the agent finishes its turn on each message before the next one
 * goes, and the person can still edit, reorder or remove what waits. With
 * `ids` (the person chose those to send now) exactly those, in queue order.
 * Loop answers are never sent as a turn of their own.
 */
export function queuedMessagesToSend<
  T extends { id: string; loopAnswerId?: string },
>(queue: readonly T[], ids?: readonly string[]): T[] {
  const sendable = queue.filter((m) => !m.loopAnswerId);
  return ids
    ? sendable.filter((m) => ids.includes(m.id))
    : sendable.slice(0, 1);
}

/**
 * Several messages chosen to be sent together are sent as one message.
 * Paragraphs, mentions and images keep their order; the last message's
 * modifiers win.
 */
export function mergeQueuedMessages(
  messages: { editorState: JSONContent; modifiers: InputModifiers }[],
): { editorState: JSONContent; modifiers: InputModifiers } | undefined {
  if (messages.length === 0) return undefined;
  if (messages.length === 1) return messages[0];
  return {
    editorState: {
      type: "doc",
      content: messages.flatMap((m) => m.editorState.content ?? []),
    },
    modifiers: messages[messages.length - 1].modifiers,
  };
}

/** One-line text of a queued message: text and @-mention labels, no images. */
export function queuedMessagePreview(editorState: JSONContent): string {
  const parts: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "text" && node.text) {
      parts.push(node.text);
    } else if (node.type === "mention") {
      parts.push(`@${node.attrs?.label ?? node.attrs?.id ?? ""}`);
    } else if (node.type === "image") {
      parts.push("[image]");
    }
    for (const child of node.content ?? []) walk(child);
    if (node.type === "paragraph" || node.type === "codeBlock") {
      parts.push(" ");
    }
  };
  walk(editorState);
  return parts.join("").replace(/\s+/g, " ").trim();
}
