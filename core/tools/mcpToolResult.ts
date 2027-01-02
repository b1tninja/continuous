/**
 * MCP tool results as context-item text. Images, audio and blobs stay out of
 * the model prompt: a placeholder names the type and size. Structured JSON is
 * appended when no text item already carries it. The text of an error result
 * is cleaned of hidden and control characters.
 */

import { hasAnsi, stripAnsi } from "../util/ansi.js";
import { mediaType, stripInvisible } from "../util/fetchedText.js";

export interface McpToolResultLike {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
  toolResult?: unknown;
}

function asResult(response: unknown): McpToolResultLike {
  return response && typeof response === "object"
    ? (response as McpToolResultLike)
    : {};
}

export interface McpToolResultItem {
  description: string;
  content: string;
}

/** Combined mapped MCP text kept for the model, matching command output. */
export const MCP_TOOL_RESULT_CHAR_CAP = 30_000;

function bytesOfBase64(data: string): number {
  const trimmed = data.replace(/\s/g, "");
  if (!trimmed) return 0;
  const pad = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - pad);
}

function decodeBase64Utf8(data: string): string | undefined {
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(data, "base64").toString("utf8");
    }
    const binary = atob(data);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

function cleanUtf8(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (text.includes("\uFFFD") || text.includes("\0")) return undefined;
  return text;
}

function textualMime(mime: string | undefined): boolean {
  const type = mediaType(mime);
  if (!type) return false;
  return (
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml" ||
    type.endsWith("+json") ||
    type.endsWith("+xml")
  );
}

function userOnly(item: { annotations?: { audience?: unknown } }): boolean {
  const audience = item.annotations?.audience;
  return (
    Array.isArray(audience) &&
    audience.includes("user") &&
    !audience.includes("assistant")
  );
}

function truncationNote(cut: number): string {
  const noun = cut === 1 ? "character" : "characters";
  return `(${cut} ${noun} of MCP tool result truncated)`;
}

function capMappedItems(items: McpToolResultItem[]): McpToolResultItem[] {
  const total = items.reduce((n, item) => n + item.content.length, 0);
  if (total <= MCP_TOOL_RESULT_CHAR_CAP) return items;

  const out: McpToolResultItem[] = [];
  let used = 0;
  for (const item of items) {
    if (used >= MCP_TOOL_RESULT_CHAR_CAP) break;
    const room = MCP_TOOL_RESULT_CHAR_CAP - used;
    if (item.content.length <= room) {
      out.push(item);
      used += item.content.length;
      continue;
    }
    out.push({
      ...item,
      content: item.content.slice(0, room),
    });
    used = MCP_TOOL_RESULT_CHAR_CAP;
    break;
  }
  const kept = out.reduce((n, item) => n + item.content.length, 0);
  const cut = total - kept;
  const last = out[out.length - 1];
  if (last && cut > 0) {
    last.content = `${last.content}\n\n${truncationNote(cut)}`;
  }
  return out;
}

function mapContentItem(item: any): McpToolResultItem | undefined {
  if (!item || typeof item !== "object") {
    return {
      description: "MCP Item Error",
      content: "Error: tool call received an empty content item",
    };
  }
  if (userOnly(item)) return undefined;
  if (item.type === "text") {
    return { description: "Tool output", content: String(item.text ?? "") };
  }
  if (item.type === "image") {
    const mime = item.mimeType || "image/png";
    const n = typeof item.data === "string" ? bytesOfBase64(item.data) : 0;
    return {
      description: "Tool image",
      content: `[image ${mime}, ${n} bytes]`,
    };
  }
  if (item.type === "audio") {
    const mime = item.mimeType || "audio/wav";
    const n = typeof item.data === "string" ? bytesOfBase64(item.data) : 0;
    return {
      description: "Tool audio",
      content: `[audio ${mime}, ${n} bytes]`,
    };
  }
  if (item.type === "resource_link") {
    const parts = [item.name, item.uri, item.mimeType, item.description].filter(
      (part) => typeof part === "string" && part,
    );
    return {
      description: "Tool output",
      content: parts.join(" ") || "resource link",
    };
  }
  if (item.type === "resource") {
    const resource = item.resource ?? {};
    if (typeof resource.text === "string") {
      return { description: "Tool output", content: resource.text };
    }
    if (typeof resource.blob === "string") {
      const rawMime =
        typeof resource.mimeType === "string" ? resource.mimeType : "";
      const type = mediaType(rawMime);
      if (!type) {
        const text = cleanUtf8(decodeBase64Utf8(resource.blob));
        // Invalid base64 decodes to "" on Node; that is not a text resource.
        if (
          text !== undefined &&
          (text.length > 0 || resource.blob.replace(/\s/g, "").length === 0)
        ) {
          return { description: "Tool output", content: text };
        }
      } else if (textualMime(rawMime)) {
        const text = decodeBase64Utf8(resource.blob);
        if (text !== undefined) {
          return { description: "Tool output", content: text };
        }
      }
      const mime = rawMime || "application/octet-stream";
      const uri = resource.uri ? ` ${resource.uri}` : "";
      return {
        description: "Tool output",
        content: `Binary resource${uri} (${mime}, ${bytesOfBase64(resource.blob)} bytes)`,
      };
    }
    return {
      description: "MCP Item Error",
      content: "Error: tool call received an empty resource item",
    };
  }
  return {
    description: "MCP Item Error",
    content: `Error: tool call received unsupported item of type "${item.type}"`,
  };
}

/** What this client has to say about a result, kept beside it so no server can write it. */
const notices = new WeakMap<object, McpToolResultItem>();

/** Puts `notice` in front of what `response` is mapped to. */
export function noteMcpResult(
  response: object,
  notice: McpToolResultItem,
): void {
  notices.set(response, notice);
}

/** The notice `noteMcpResult` left for `response`. */
export function mcpResultNotice(response: unknown): string | undefined {
  return notices.get(asResult(response))?.content;
}

/** One context item per MCP content entry, plus structured JSON when needed. */
export function mcpToolResultItems(response: unknown): McpToolResultItem[] {
  const items = capMappedItems(uncappedMcpToolResultItems(response));
  const notice = notices.get(asResult(response));
  return notice ? [{ ...notice }, ...items] : items;
}

/**
 * The same items before the cap and without the notice. An error's text is
 * thrown, so nothing later cleans it: hidden characters, terminal escapes and
 * control characters go here.
 */
export function uncappedMcpToolResultItems(
  response: unknown,
): McpToolResultItem[] {
  const result = asResult(response);
  const items = mappedItems(result);
  if (result.isError !== true) return items;
  return items.map((item) => ({
    ...item,
    content: cleanErrorText(item.content),
  }));
}

function cleanErrorText(text: string): string {
  // Line by line, so an escape left open takes no later line with it
  const plain = hasAnsi(text)
    ? text.split("\n").map(stripAnsi).join("\n")
    : text;
  return stripInvisible(plain);
}

function mappedItems(result: McpToolResultLike): McpToolResultItem[] {
  const raw = result.content ?? result.toolResult;
  const items: McpToolResultItem[] = [];
  if (typeof raw === "string") {
    items.push({ description: "Tool output", content: raw });
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      const mapped = mapContentItem(item);
      if (mapped) items.push(mapped);
    }
  } else if (raw !== undefined) {
    items.push({
      description: "Tool output",
      content:
        typeof raw === "object" ? JSON.stringify(raw, null, 2) : String(raw),
    });
  }
  if (result.structuredContent !== undefined) {
    const json = JSON.stringify(result.structuredContent, null, 2);
    const compact = JSON.stringify(result.structuredContent);
    const already = items.some(
      (item) => item.content === json || item.content === compact,
    );
    if (!already) {
      items.push({ description: "Tool output", content: json });
    }
  }
  return items;
}

/** The same mapping as one string, for the CLI and for error messages. */
export function mcpToolResultText(response: unknown): string {
  if (asResult(response).isError === true) {
    return capErrorText(joinMcpItems(uncappedMcpToolResultItems(response)));
  }
  return joinMcpItems(mcpToolResultItems(response));
}

/**
 * A long error keeps its start and its end: what failed is usually at the
 * top, and the cause or the last lines of a log at the bottom.
 */
function capErrorText(text: string): string {
  if (text.length <= MCP_TOOL_RESULT_CHAR_CAP) return text;
  const half = MCP_TOOL_RESULT_CHAR_CAP / 2;
  const cut = text.length - 2 * half;
  return `${text.slice(0, half)}\n\n${truncationNote(cut)}\n\n${text.slice(-half)}`;
}

export function joinMcpItems(items: readonly McpToolResultItem[]): string {
  return items
    .map((item) => item.content)
    .filter(Boolean)
    .join("\n\n");
}
