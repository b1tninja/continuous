/**
 * When a server runs out of room for a conversation it had accepted.
 *
 * A context overflow (contextOverflow.ts) is a prompt longer than the model's
 * window, refused before anything is read. A capacity overflow is different:
 * the prompt fits the window, but the server's own memory for it (the KV
 * cache, or a pool shared by every running request) is full. The request
 * fails after the server accepted it, often after some of the reply has
 * streamed, and the same request may succeed later when other requests have
 * finished. Basalt (an OpenAI-compatible local server) sends it as an
 * in-stream error: "the KV pool had no room for this conversation to grow
 * while every running request waited for room; the conversation is kept, so
 * asking again continues it" (seen at about 625,000 positions on a model
 * configured for 1,048,576, 2026-12-09).
 *
 * The cure is a shorter conversation: compact it, send again once, and plan
 * compaction against the size that failed from then on
 * (core/util/measuredCapacity.ts).
 */
import { parseContextOverflow } from "./contextOverflow.js";

export interface CapacityOverflow {
  /** Positions (prompt and reply tokens) the server said it held, when it said. */
  positions?: number;
}

/**
 * Wordings of "the server's memory for this conversation is full". Kept to
 * phrases that name the KV cache or pool, or a conversation that cannot grow,
 * so an unrelated "out of memory" is not taken for one.
 */
const PATTERNS: RegExp[] = [
  // Basalt: "the KV pool had no room for this conversation to grow ..."
  /\bno room for (?:this|the) (?:conversation|request|sequence) to grow\b/i,
  // "KV pool had no room", "KV cache is full", "KV cache out of space"
  /\bKV[ -]?(?:cache|pool)\b[^.;\n]{0,60}?\b(?:had no room|has no room|no room|is full|was full|full|out of (?:memory|space|blocks))\b/i,
  // "no free space in the KV cache", "no free slot in the KV cache"
  /\bno (?:free )?(?:space|slots?|blocks?|room) (?:left )?in the KV[ -]?(?:cache|pool)\b/i,
];

/** "at 625000 positions", "625,000 tokens held" */
const POSITIONS =
  /\b([\d,]{3,})\s*(?:positions|tokens)\b(?:\s*(?:held|in use|used))?/i;

function toNumber(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const n = Number(text.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The capacity overflow an error message describes, or undefined for any
 * other error. A message that reads as a context overflow is not one: the
 * prompt was too long for the window, which the window, not the server's
 * memory, decides.
 */
export function parseCapacityOverflow(
  message: string | undefined,
): CapacityOverflow | undefined {
  if (!message) return undefined;
  if (!PATTERNS.some((re) => re.test(message))) return undefined;
  if (parseContextOverflow(message)) return undefined;
  const positions = toNumber(POSITIONS.exec(message)?.[1]);
  return positions !== undefined ? { positions } : {};
}

export function isCapacityOverflow(message: string | undefined): boolean {
  return parseCapacityOverflow(message) !== undefined;
}
