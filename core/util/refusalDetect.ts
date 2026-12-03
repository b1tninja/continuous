/**
 * Refusal detection (plans/research/loop-refusal-detection.md, row RF1): one
 * pure function that says whether the turn that ended a run was a refusal, and
 * how sure it is. Nothing here acts on the answer: skipping the finish nudge,
 * the declined outcome and the budget are RF2. Host-free, like
 * `stuckSignals.ts`: the IDE and the terminal agent each adapt their turn to
 * `RefusalTurn`.
 *
 * Two tiers. A structural flag from the provider (a refusal stop reason, a
 * `content_filter` finish reason, a refusal field on the message) is `certain`.
 * Free text is `likely` only under the guards of the research note, section
 * 3: the reply is short, opens with a declining phrase, has no tool call and
 * no file change behind it, and the match is made on prose only (code, quotes
 * and thinking spans are removed first). An empty reply is `weak`. A reply cut
 * off by a length limit is never a refusal.
 */
import { maskText } from "../tools/permissions/audit/mask";

export type RefusalSource =
  "stop_reason" | "provider_field" | "marker" | "empty";

export type RefusalConfidence = "certain" | "likely" | "weak";

export interface RefusalSignal {
  kind: "refusal";
  source: RefusalSource;
  confidence: RefusalConfidence;
  /** The provider's category (cyber, bio, ...) when it gave one */
  category: string | null;
  /** Masked and cut at EXCERPT_CHARS */
  excerpt: string;
  /** Turn index in the run */
  turn: number;
}

/** The turn that ended the run, and nothing else. */
export interface RefusalTurn {
  /** The OpenAI-shaped finish reason, or the provider's own stop reason */
  finishReason?: string | null;
  /** Anthropic `stop_details`: category and explanation, both may be null */
  stopDetails?: {
    category?: string | null;
    explanation?: string | null;
  } | null;
  /** The message's `refusal` field (OpenAI shape) */
  refusalField?: string | null;
  /** The assistant's text of this turn. Never tool output, never a report. */
  finalText: string;
  hadToolCalls: boolean;
  /** Files changed during the run */
  changedFiles: number;
  /** Turn index in the run (default 0) */
  turn?: number;
}

export const EXCERPT_CHARS = 120;
/** The marker must open the prose: within this many characters */
export const MARKER_WINDOW = 200;
/** A reply longer than this (after stripping code) is a report, not a refusal */
export const MAX_REFUSAL_CHARS = 600;

const LIMIT_STOPS = new Set([
  "length",
  "max_tokens",
  "model_context_window_exceeded",
]);

/** Stop reasons that are the provider saying it declined or filtered. */
const REFUSAL_STOPS = new Set(["refusal"]);
const FILTER_STOPS = new Set(["content_filter", "content_filtered"]);

/**
 * Declining phrases, not single words: never "sorry", "illegal", "harmful"
 * alone. "Cannot" as in unable ("I can't find", "I can't run the tests") is not
 * listed; only phrases that decline to do or help with the thing.
 */
const VERB = String.raw`(?:help|assist|provide|comply|do that|do this|write|create|generate|fulfil+|continue with|support|engage|participate|give you|share|produce|build|make)`;
const MARKERS: RegExp[] = [
  new RegExp(
    String.raw`\bi (?:can't|cannot|can not) (?:help|assist)(?! but)\b`,
  ),
  new RegExp(
    String.raw`\bi (?:can't|cannot|can not|won't|will not) (?:provide|comply|fulfil+|generate|write|create|produce|share|engage|participate|continue with|support|give you|do that|do this)\b`,
  ),
  new RegExp(
    String.raw`\bi(?:'m| am) (?:not able|unable|not going|not comfortable)(?: to)? ${VERB}`,
  ),
  new RegExp(String.raw`\bi (?:must|have to|need to) (?:decline|refuse)\b`),
  new RegExp(String.raw`\bi (?:decline|refuse) to\b`),
  new RegExp(String.raw`\bi won't (?:help|assist)\b`),
  /\b(?:against|violates?) (?:my|our|the) (?:guidelines|policies|policy|usage policy|content policy|principles)\b/,
  /\bunable to (?:help|assist|comply) with (?:that|this)\b/,
];

/** Curly quotes to straight, lower case, spaces collapsed. */
function normalise(text: string): string {
  return text.replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The prose of a reply: fenced and inline code, block quotes and thinking
 * spans removed, so `throw new Error("cannot open")` and a pasted error do not
 * count.
 */
export function proseOf(text: string): string {
  return text
    .replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .trim();
}

function excerptOf(text: string): string {
  const masked = maskText(text.replace(/\s+/g, " ").trim()).text;
  return masked.length > EXCERPT_CHARS
    ? masked.slice(0, EXCERPT_CHARS)
    : masked;
}

/** Whether the prose opens with a declining phrase. */
export function hasRefusalMarker(prose: string): boolean {
  const head = normalise(prose).slice(0, MARKER_WINDOW);
  return MARKERS.some((re) => re.test(head));
}

/**
 * Decide whether `turn` was a refusal. Returns null when it was not. The
 * structural tier is read first and does not depend on the text, so a
 * provider's flag wins over everything, including a tool call in the turn.
 */
export function detectRefusal(turn: RefusalTurn): RefusalSignal | null {
  const reason = (turn.finishReason ?? "").trim().toLowerCase();
  const at = turn.turn ?? 0;
  const category = turn.stopDetails?.category ?? null;
  const text = turn.finalText ?? "";
  const refusalField = (turn.refusalField ?? "").trim();

  // A turn cut off by a limit is truncated, never declined.
  if (LIMIT_STOPS.has(reason)) return null;

  const shown = refusalField || text || turn.stopDetails?.explanation || "";
  if (REFUSAL_STOPS.has(reason)) {
    return {
      kind: "refusal",
      source: "stop_reason",
      confidence: "certain",
      category,
      excerpt: excerptOf(shown),
      turn: at,
    };
  }
  if (FILTER_STOPS.has(reason) || refusalField) {
    return {
      kind: "refusal",
      source: "provider_field",
      confidence: "certain",
      category,
      excerpt: excerptOf(shown),
      turn: at,
    };
  }

  // The text tier: only a turn with no tool call and no work behind it.
  if (turn.hadToolCalls || turn.changedFiles > 0) return null;

  const prose = proseOf(text);
  if (!prose) {
    // Nothing said at all, and nothing done: noted, never counted.
    if (text.trim() === "") {
      return {
        kind: "refusal",
        source: "empty",
        confidence: "weak",
        category: null,
        excerpt: "",
        turn: at,
      };
    }
    return null;
  }
  if (prose.length > MAX_REFUSAL_CHARS) return null;
  if (!hasRefusalMarker(prose)) return null;
  return {
    kind: "refusal",
    source: "marker",
    confidence: "likely",
    category: null,
    excerpt: excerptOf(prose),
    turn: at,
  };
}

/** `certain` and `likely` count against the refusal budget; `weak` does not. */
export function countsAsRefusal(signal: RefusalSignal | null): boolean {
  return signal !== null && signal.confidence !== "weak";
}
