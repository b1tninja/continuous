import type { ChatMessage } from "core";
import { renderChatMessage } from "core/util/messageContent";
import { markdownToPlain } from "./copyFlavors";

/**
 * One history item, as far as a copy needs to see it. `reasoning` is accepted
 * so a caller can pass a real history item; it is never written out.
 */
export interface CopySource {
  message: ChatMessage;
  reasoning?: { text?: string };
}

export interface CopyMarkdownOptions {
  /** Chat title. A blank title is written as "New Session". */
  title: string;
  /** Calendar day in the local timezone, under the title. */
  date: Date;
}

const HEADING: Partial<Record<ChatMessage["role"], string>> = {
  user: "User",
  assistant: "Assistant",
  tool: "Tool",
};

/** The row a shortcut uses to find the message whose actions are focused. */
export const MESSAGE_ACTIONS = "[data-message-actions]";

let lastFocusedKey: string | undefined;
let copyInFlight = false;
let lastCopiedAt = 0;

function titleLine(title: string): string {
  const line = title.replace(/\s*\n\s*/g, " ").trim();
  return line.length > 0 ? line : "New Session";
}

/** Local calendar day, `YYYY-MM-DD`. Copies use `\n`, never `\r\n`. */
export function formatCopyDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `\n` everywhere. A carriage return is not part of the copied text. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * A conversation as Markdown. The text starts with the title and the date.
 * Thinking messages and `reasoning` are left out. Message text, including
 * newlines and links, is copied as written (newlines as `\n`).
 */
export function conversationAsMarkdown(
  history: readonly CopySource[],
  options: CopyMarkdownOptions,
): string {
  const sections: string[] = [];
  for (const item of history) {
    const heading = HEADING[item.message.role];
    if (!heading) continue;
    const body = normalizeNewlines(renderChatMessage(item.message));
    if (body.trim() === "") continue;
    sections.push(`## ${heading}\n\n${body}`);
  }
  const header = `# ${titleLine(options.title)}\n\n${formatCopyDate(options.date)}`;
  const markdown = [header, ...sections].join("\n\n");
  return markdown.endsWith("\n") ? markdown : `${markdown}\n`;
}

/** One reply, with the same title-and-date header as a conversation. */
export function messageAsMarkdown(
  item: CopySource,
  options: CopyMarkdownOptions,
): string {
  return conversationAsMarkdown([item], options);
}

/**
 * Plain text for the menu. Links become `text (url)`. Fenced code keeps its
 * body. The title and the date stay; heading marks are removed.
 */
export function markdownToPlainText(markdown: string): string {
  // Read from the Markdown tree, as the rich copy is (copyFlavors.ts)
  return markdownToPlain(markdown);
}

/** Stable id for a message, or `index:N` when the message has none. */
export function copyKeyOf(message: object, index: number): string {
  if ("id" in message && typeof message.id === "string" && message.id) {
    return message.id;
  }
  return `index:${index}`;
}

export function findMessageToCopy<T extends { message: { id?: string } }>(
  history: readonly T[],
  key: string,
): T | undefined {
  if (key.startsWith("index:")) {
    const index = Number(key.slice("index:".length));
    if (!Number.isInteger(index) || index < 0 || index >= history.length) {
      return undefined;
    }
    return history[index];
  }
  return history.find((item) => item.message.id === key);
}

export function rememberFocusedMessage(key: string) {
  lastFocusedKey = key;
}

/** The message whose actions currently hold focus, if any. */
export function messageKeyFromFocus(): string | undefined {
  const active = document.activeElement;
  if (!(active instanceof Element)) return undefined;
  const row = active.closest(MESSAGE_ACTIONS);
  const key = row?.getAttribute("data-copy-key");
  return key || undefined;
}

/**
 * The focused message, or the last message whose actions were focused.
 * The Command Palette moves focus away before the command runs.
 */
export function messageKeyForCommand(): string | undefined {
  return messageKeyFromFocus() ?? lastFocusedKey;
}

/**
 * Starts a clipboard write. `"recent"` means the key and the command both
 * saw the same shortcut, so the second caller should not write again.
 */
export function beginCopy(): "ok" | "recent" {
  const now = Date.now();
  if (copyInFlight || now - lastCopiedAt < 400) return "recent";
  copyInFlight = true;
  return "ok";
}

export function finishCopy(wrote: boolean) {
  copyInFlight = false;
  if (wrote) lastCopiedAt = Date.now();
}

export async function writeClipboardText(
  text: string,
  sink: { jetBrains: boolean; post: (text: string) => void },
): Promise<boolean> {
  try {
    if (sink.jetBrains) {
      sink.post(text);
      return true;
    }
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** What a formatted copy writes: `text/plain`, and `text/html` when set. */
export interface ClipboardFlavors {
  plain: string;
  html?: string;
  /** Written as `text/markdown` where the host takes a custom type. */
  markdown?: string;
}

export interface RichClipboardSink {
  jetBrains: boolean;
  /** JetBrains: the IDE writes the clipboard (`copyText`, with `html`). */
  post: (payload: { text: string; html?: string }) => void;
}

/** "rich": the HTML was written too. "plain": only `text/plain`. */
export type RichCopyResult = "rich" | "plain" | false;

function blob(type: string, value: string): Blob {
  return new Blob([value], { type });
}

/**
 * The clipboard write through a `copy` event, which every host here runs: a
 * webview's own Copy command does the same. It needs a user gesture.
 */
export function writeFlavorsWithCopyEvent(flavors: ClipboardFlavors): boolean {
  if (typeof document === "undefined" || !document.execCommand) return false;
  let wrote = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", flavors.plain);
    if (flavors.html) event.clipboardData.setData("text/html", flavors.html);
    if (flavors.markdown) {
      try {
        event.clipboardData.setData("text/markdown", flavors.markdown);
      } catch {
        // A host that refuses a custom type still has the other two
      }
    }
    event.preventDefault();
    // The chat's own selection handler must not replace what is set here
    event.stopImmediatePropagation();
    wrote = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    const ran = document.execCommand("copy");
    return ran && wrote;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
}

/**
 * Writes every flavor the host accepts, best first: `ClipboardItem` with
 * `text/plain` and `text/html`, then a `copy` event, then `text/plain` alone.
 * The answer says which one was written, so the caller can say so.
 */
export async function writeClipboardFlavors(
  flavors: ClipboardFlavors,
  sink: RichClipboardSink,
): Promise<RichCopyResult> {
  if (!flavors.html) {
    const ok = await writeClipboardText(flavors.plain, {
      jetBrains: sink.jetBrains,
      post: (text) => sink.post({ text }),
    });
    return ok ? "plain" : false;
  }
  if (sink.jetBrains) {
    try {
      sink.post({ text: flavors.plain, html: flavors.html });
      return "rich";
    } catch {
      return false;
    }
  }
  const html = flavors.html;
  if (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator !== "undefined" &&
    navigator.clipboard?.write
  ) {
    const items: Record<string, Blob> = {
      "text/plain": blob("text/plain", flavors.plain),
      "text/html": blob("text/html", html),
    };
    const supports = (ClipboardItem as { supports?: (t: string) => boolean })
      .supports;
    if (flavors.markdown && supports?.("web text/markdown")) {
      items["web text/markdown"] = blob("text/markdown", flavors.markdown);
    }
    try {
      await navigator.clipboard.write([new ClipboardItem(items)]);
      return "rich";
    } catch {
      // Refused (permissions policy, an unsupported type): try the next way
    }
  }
  if (writeFlavorsWithCopyEvent(flavors)) return "rich";
  const ok = await writeClipboardText(flavors.plain, {
    jetBrains: false,
    post: () => undefined,
  });
  return ok ? "plain" : false;
}
