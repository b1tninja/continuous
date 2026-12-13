import type { ChatMessage, ToolResultChatMessage } from "..";
import {
  callLabel,
  describeCall,
  RESULT_ID_METADATA_KEY,
  staleResults,
  type StaleInput,
  type StaleReason,
} from "./historyIndex";
import { stubKeepingRuleNotes } from "./staticCarry";

/**
 * Masking of old tool results (plans/memory-ageing.md, row VA1).
 *
 * Pure functions over a list of chat messages. Nothing here is wired into a
 * request path: no caller exists yet, so no request changes. The replay
 * harness (cacheReplay.ts) is what decides whether the policy pays for itself.
 *
 * Masking replaces the body of an old tool result with a one-line stub that
 * names the call, the size and the id that recalls it. The id is the
 * result's `rN` from the saved session (historyIndex.ts) when the request
 * builder stamped it on the message, so the recall tool reads the body from
 * the session and the id still answers after a reload; a message without one
 * gets a `mask-` handle that this process's recall store answers. Tool
 * inputs, assistant text, user text and thinking are never touched.
 *
 * Stale first: a result that a later call replaced (the file was read again,
 * the command was run again) is masked before anything is masked for its
 * age, and its stub names the result that replaced it. An edit does not make
 * a read stale here: the replay harness (contextReplay.ts) shows the model
 * keeps referring to a file it has just edited, so masking that read costs
 * more re-reads than it saves.
 *
 * Every edit to a message that was already sent rewrites the cached prompt
 * prefix from that message onward. Masking therefore must run in batches, not
 * on every turn; `maskOldToolResults` is deterministic and idempotent so a
 * batch applied twice produces the same bytes.
 */

/** Most recent tool results left untouched. Proposal; tuned by the replay harness. */
export const AGEING_KEEP_RECENT_TOOL_RESULTS = 5;

/** A result shorter than this is not worth a stub (the stub is about 25 tokens). */
export const AGEING_MIN_RESULT_CHARS = 600;

/** Characters per token for the size estimate. Rough on purpose. */
export const AGEING_CHARS_PER_TOKEN = 4;

/** Tools whose results are never masked: the task list is re-sent each turn anyway. */
export const AGEING_PROTECTED_TOOLS: readonly string[] = [
  "task_list",
  "Checklist",
];

/**
 * Name of the built-in tool that returns a masked body. The stub text names
 * it, and core/tools/builtIn.ts must carry the same string (a test checks).
 */
export const RECALL_TOOL_NAME = "recall";

/** What makes a result stale for masking: a later read or a later run, not an edit. */
export const AGEING_STALE_REASONS: readonly StaleReason[] = ["reread", "rerun"];

/** core/tools/readDedupWindow.ts READ_NOTE_METADATA_KEY, which imports this file. */
const READ_NOTE_METADATA = "readDedupNote";

/** Marks a masked message, in `metadata` and at the start of the stub text. */
export const AGEING_STUB_PREFIX = "[tool result masked";
export const AGEING_METADATA_KEY = "maskedResult";

export interface MaskOptions {
  /** Newest tool results to leave alone. Default AGEING_KEEP_RECENT_TOOL_RESULTS. */
  keepRecent?: number;
  /** Results shorter than this stay. Default AGEING_MIN_RESULT_CHARS. */
  minChars?: number;
  /** Tool names never masked. Default AGEING_PROTECTED_TOOLS. */
  protectedTools?: readonly string[];
  /**
   * Extra veto: return true to keep a result (for example a pinned one, or an
   * error from the last turns). Receives the tool name when it can be found.
   */
  keep?: (
    message: ToolResultChatMessage,
    toolName: string | undefined,
  ) => boolean;
  /**
   * Results masked whatever their age, by tool call id: the stale ones. The
   * size, protected-tool and `keep` rules still apply.
   */
  also?: ReadonlySet<string>;
  /**
   * The stub text for a masked result. Default `stubText` (which names the
   * recall tool). Must be deterministic, so the same input gives the same bytes.
   */
  stub?: (
    message: ToolResultChatMessage,
    toolName: string | undefined,
    chars: number,
    handle: string,
  ) => string;
}

export interface MaskedResult {
  /**
   * The id written in the stub: the result's `rN` when the message carries
   * one, else a `mask-` handle that is stable for the same call and body.
   */
  handle: string;
  toolCallId: string;
  toolName: string | undefined;
  /** Index of the message in the input list. */
  index: number;
  /** The full original body, for the caller to store. */
  original: string;
  originalChars: number;
}

export interface MaskOutcome {
  /** A new list; the input list and its messages are not modified. */
  messages: ChatMessage[];
  masked: MaskedResult[];
  freedChars: number;
  freedTokensEstimate: number;
}

export function estimateTokens(chars: number): number {
  return Math.ceil(chars / AGEING_CHARS_PER_TOKEN);
}

/** FNV-1a, 32 bit, as 8 hex digits. Not security relevant: a label for a handle. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function recallHandle(toolCallId: string, body: string): string {
  return `mask-${fnv1a(`${toolCallId}\n${body}`)}`;
}

export function isMaskedToolResult(message: ChatMessage): boolean {
  return (
    message.role === "tool" &&
    (message.metadata?.[AGEING_METADATA_KEY] !== undefined ||
      message.content.startsWith(AGEING_STUB_PREFIX))
  );
}

/** What replaced a stale result: the newer result's id when it has one. */
export interface StubReplacement {
  reason: StaleReason;
  by?: string;
}

/**
 * One line, fixed wording, so the same input always gives the same bytes. It
 * names what the result was and the one call that returns it; a stale result
 * also names the newer result that replaced it, which is further down the
 * conversation and usually what is wanted.
 */
export function stubText(
  handle: string,
  label: string | undefined,
  chars: number,
  replaced?: StubReplacement,
): string {
  const what = `${AGEING_STUB_PREFIX}: ${label ?? "unknown tool"}, ${chars} chars`;
  const recall = `${RECALL_TOOL_NAME} with id ${handle}`;
  if (replaced && replaced.reason !== "edited") {
    const newer = replaced.by ? `result ${replaced.by}` : "a later result";
    return `${what}. ${replaced.reason === "reread" ? "The file was read again" : "The same call was made again"}: ${newer} below is the newer copy. ${recall} returns this older one]`;
  }
  return `${what}. Call ${recall} for the full text]`;
}

interface CallInfo {
  name: string;
  arguments: string | undefined;
}

/** Tool name and arguments for each tool call id, read from the assistant messages. */
function callsById(messages: ChatMessage[]): Map<string, CallInfo> {
  const calls = new Map<string, CallInfo>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const call of m.toolCalls ?? []) {
      if (call.id && call.function?.name) {
        calls.set(call.id, {
          name: call.function.name,
          arguments: call.function.arguments,
        });
      }
    }
  }
  return calls;
}

function stampedId(message: ChatMessage): string | undefined {
  const id = message.metadata?.[RESULT_ID_METADATA_KEY];
  return typeof id === "string" ? id : undefined;
}

export interface StaleMessage {
  toolCallId: string;
  reason: StaleReason;
  /** The tool call that replaced it, and that result's id when stamped. */
  byToolCallId: string;
  by?: string;
}

/**
 * The tool results of a request that a later call in the same request
 * replaced (historyIndex.ts `staleResults`), by tool call id. A message does
 * not say whether its call failed, so a read replaces an earlier one only
 * when it is long enough to be a file and not an error line.
 */
export function staleToolResults(
  messages: ChatMessage[],
  reasons: readonly StaleReason[] = AGEING_STALE_REASONS,
): Map<string, StaleMessage> {
  const calls = callsById(messages);
  const inputs: (StaleInput & { toolCallId: string; id?: string })[] = [];
  for (const m of messages) {
    if (m.role !== "tool") continue;
    const call = calls.get(m.toolCallId);
    if (!call) continue;
    const facts = describeCall(call.name, call.arguments);
    const masked = isMaskedToolResult(m);
    inputs.push({
      ...facts,
      ordinal: inputs.length + 1,
      toolCallId: m.toolCallId,
      id: stampedId(m),
      // A masked result was whole when it replaced what came before it
      error:
        !masked &&
        facts.kind === "read" &&
        m.content.length < AGEING_MIN_RESULT_CHARS,
      note: m.metadata?.[READ_NOTE_METADATA] !== undefined,
    });
  }
  const marks = staleResults(inputs, {
    reread: reasons.includes("reread"),
    edited: reasons.includes("edited"),
    rerun: reasons.includes("rerun"),
  });
  const out = new Map<string, StaleMessage>();
  for (const [ordinal, mark] of marks) {
    const result = inputs[ordinal - 1];
    const by = inputs[mark.by - 1];
    out.set(result.toolCallId, {
      toolCallId: result.toolCallId,
      reason: mark.reason,
      byToolCallId: by.toolCallId,
      ...(by.id && { by: by.id }),
    });
  }
  return out;
}

export function maskOldToolResults(
  messages: ChatMessage[],
  options: MaskOptions = {},
): MaskOutcome {
  const keepRecent = Math.max(
    0,
    options.keepRecent ?? AGEING_KEEP_RECENT_TOOL_RESULTS,
  );
  const minChars = options.minChars ?? AGEING_MIN_RESULT_CHARS;
  const protectedTools = options.protectedTools ?? AGEING_PROTECTED_TOOLS;
  const calls = callsById(messages);
  const stale = options.also?.size ? staleToolResults(messages) : undefined;

  const toolIndexes: number[] = [];
  messages.forEach((m, i) => {
    if (m.role === "tool") toolIndexes.push(i);
  });
  const eligibleEnd = toolIndexes.length - keepRecent;
  const oldIndexes = new Set(toolIndexes.slice(0, Math.max(0, eligibleEnd)));

  const out: ChatMessage[] = [];
  const masked: MaskedResult[] = [];
  let freedChars = 0;
  messages.forEach((m, index) => {
    if (
      m.role !== "tool" ||
      !(oldIndexes.has(index) || options.also?.has(m.toolCallId)) ||
      isMaskedToolResult(m)
    ) {
      out.push(m);
      return;
    }
    const call = calls.get(m.toolCallId);
    const toolName = call?.name;
    const chars = m.content.length;
    if (
      chars < minChars ||
      (toolName !== undefined && protectedTools.includes(toolName)) ||
      options.keep?.(m, toolName)
    ) {
      out.push(m);
      return;
    }
    const handle = stampedId(m) ?? recallHandle(m.toolCallId, m.content);
    const replaced = options.also?.has(m.toolCallId)
      ? stale?.get(m.toolCallId)
      : undefined;
    // A rule this result was the first to match rides on it (the GUI's
    // constructMessages): it stays after the stub, so the rule is still told
    const content = stubKeepingRuleNotes(
      options.stub
        ? options.stub(m, toolName, chars, handle)
        : stubText(
            handle,
            call ? callLabel(call.name, call.arguments, 60) : undefined,
            chars,
            replaced,
          ),
      m.content,
    );
    out.push({
      ...m,
      content,
      metadata: { ...m.metadata, [AGEING_METADATA_KEY]: handle },
    });
    masked.push({
      handle,
      toolCallId: m.toolCallId,
      toolName,
      index,
      original: m.content,
      originalChars: chars,
    });
    freedChars += chars - content.length;
  });

  return {
    messages: out,
    masked,
    freedChars,
    freedTokensEstimate: estimateTokens(freedChars),
  };
}

/**
 * Put bodies back. `originals` maps a handle to its body (built from
 * `MaskOutcome.masked`, or read back from the caller's store). A handle with
 * no body leaves the stub in place.
 */
export function unmaskToolResults(
  messages: ChatMessage[],
  originals: ReadonlyMap<string, string>,
): ChatMessage[] {
  return messages.map((m) => {
    if (m.role !== "tool") return m;
    const handle = m.metadata?.[AGEING_METADATA_KEY];
    if (typeof handle !== "string") return m;
    const body = originals.get(handle);
    if (body === undefined) return m;
    const { [AGEING_METADATA_KEY]: _dropped, ...rest } = m.metadata ?? {};
    return {
      ...m,
      content: body,
      metadata: Object.keys(rest).length ? rest : undefined,
    };
  });
}

// ---- the recall store ----

/** Bodies kept for recall in this process. Oldest dropped first. */
export const AGEING_STORE_MAX_ENTRIES = 500;
export const AGEING_STORE_MAX_CHARS = 20_000_000;

const recallStore = new Map<string, string>();
let recallStoreChars = 0;

/** Keep the bodies of freshly masked results so the model can ask for one back. */
export function rememberMasked(items: readonly MaskedResult[]): void {
  for (const item of items) {
    const old = recallStore.get(item.handle);
    if (old !== undefined) {
      recallStoreChars -= old.length;
      recallStore.delete(item.handle);
    }
    recallStore.set(item.handle, item.original);
    recallStoreChars += item.original.length;
  }
  for (const key of recallStore.keys()) {
    if (
      recallStore.size <= AGEING_STORE_MAX_ENTRIES &&
      recallStoreChars <= AGEING_STORE_MAX_CHARS
    ) {
      break;
    }
    recallStoreChars -= recallStore.get(key)!.length;
    recallStore.delete(key);
  }
}

/**
 * The body this process masked under `handle`, if it still holds it. The
 * recall tool asks the saved session first (historyRecall.ts): this store is
 * what answers a `mask-` handle and a session that is not saved.
 */
export function recallMasked(handle: string): string | undefined {
  return recallStore.get(handle);
}

export function clearRecallStore(): void {
  recallStore.clear();
  recallStoreChars = 0;
}

// ---- ageing a request (used by compileChatMessages, off by default) ----

/** Environment switch. Anything but "1", "true" or "on" leaves ageing off. */
export const AGEING_ENV = "CONTINUE_HISTORY_AGEING";

export function historyAgeingEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const v = env[AGEING_ENV]?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

/** Results masked per batch step: the masked count only moves in multiples of this. */
export const AGEING_BATCH_STEP = 5;
/** Start ageing when the raw history reaches this share of the usable window. */
export const AGEING_TRIGGER_FRACTION = 0.5;
/** Above this share, age even with a warm cache: pruning would rebuild it anyway. */
export const AGEING_FORCE_FRACTION = 0.9;
/** A request after this long is taken to find the cache cold (the 5 minute lifetime). */
export const AGEING_CACHE_LIFETIME_MS = 300_000;
/**
 * With a warm cache, stale results are masked from this share of the window:
 * the share at which a compaction is prepared (contextThresholds.ts), so the
 * stale copies go before the compaction that would take everything.
 */
export const AGEING_STALE_WARM_FRACTION = 0.7;
/** A stale pass waits until it frees this share of the window: each pass rewrites the cached prefix. */
export const AGEING_STALE_MIN_BATCH_FRACTION = 0.02;

export interface AgeingState {
  /** Identifies the conversation (first user message); a new one resets the rest. */
  key: string;
  /** How many of the oldest tool results are masked, a multiple of the batch step. */
  maskedThrough: number;
  /** Tool call ids of the results masked because a later call replaced them. */
  staleMasked: string[];
  lastRequestAt?: number;
}

export function newAgeingState(): AgeingState {
  return { key: "", maskedThrough: 0, staleMasked: [] };
}

export interface AgeRequestOutcome {
  messages: ChatMessage[];
  /** True on the request where the masked set grew: the cached prefix is rewritten here. */
  didAge: boolean;
  masked: MaskedResult[];
}

function charsOf(m: ChatMessage): number {
  if (typeof m.content === "string") return m.content.length;
  let n = 0;
  for (const part of m.content)
    n += part.type === "text" ? part.text.length : 4000;
  return n;
}

function conversationKey(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  return first
    ? fnv1a(
        typeof first.content === "string"
          ? first.content
          : JSON.stringify(first.content),
      )
    : "";
}

/**
 * Apply ageing to a request. Pure apart from the `state` it updates.
 *
 * The masked set is the stale results in `state.staleMasked` and the oldest
 * `state.maskedThrough` tool results, so between batches the same messages
 * give the same bytes and the cached prefix holds. Both grow only when the
 * raw history is large (AGEING_TRIGGER_FRACTION of `availableTokens`):
 *
 *  - stale results first: when the cache has expired (a rebuild is free
 *    then) or the history has reached AGEING_STALE_WARM_FRACTION, and the
 *    pass frees at least AGEING_STALE_MIN_BATCH_FRACTION of the window.
 *    Their newer copies are in the request, so nothing is lost;
 *  - then by age: when the cache has expired or the window is nearly full
 *    (AGEING_FORCE_FRACTION), in multiples of AGEING_BATCH_STEP.
 */
export function ageRequest(
  messages: ChatMessage[],
  args: {
    state: AgeingState;
    availableTokens: number;
    now?: number;
    options?: MaskOptions;
  },
): AgeRequestOutcome {
  const { state, availableTokens } = args;
  const now = args.now ?? Date.now();
  const keepRecent =
    args.options?.keepRecent ?? AGEING_KEEP_RECENT_TOOL_RESULTS;
  const key = conversationKey(messages);
  if (key !== state.key) {
    state.key = key;
    state.maskedThrough = 0;
    state.staleMasked = [];
    state.lastRequestAt = undefined;
  }
  const cold =
    state.lastRequestAt === undefined ||
    now - state.lastRequestAt > AGEING_CACHE_LIFETIME_MS;
  state.lastRequestAt = now;

  const toolCount = messages.filter((m) => m.role === "tool").length;
  const rawTokens = estimateTokens(
    messages.reduce((s, m) => s + charsOf(m), 0),
  );
  let desired = 0;
  if (rawTokens >= availableTokens * AGEING_TRIGGER_FRACTION) {
    desired =
      Math.floor(Math.max(0, toolCount - keepRecent) / AGEING_BATCH_STEP) *
      AGEING_BATCH_STEP;
  }
  const force = rawTokens >= availableTokens * AGEING_FORCE_FRACTION;
  let didAge = false;

  // Stale first: what a later call in this request replaced
  if (
    rawTokens >= availableTokens * AGEING_TRIGGER_FRACTION &&
    (cold || rawTokens >= availableTokens * AGEING_STALE_WARM_FRACTION)
  ) {
    const already = new Set(state.staleMasked);
    const minChars = args.options?.minChars ?? AGEING_MIN_RESULT_CHARS;
    const fresh: string[] = [];
    let freeable = 0;
    const stale = staleToolResults(messages);
    let position = 0;
    for (const m of messages) {
      if (m.role !== "tool") continue;
      // A result already masked for its age keeps the stub it has: changing
      // its wording would rewrite the cached prefix for nothing
      const agedAlready = position++ < state.maskedThrough;
      if (agedAlready || !stale.has(m.toolCallId)) continue;
      if (already.has(m.toolCallId) || isMaskedToolResult(m)) continue;
      if (m.content.length < minChars) continue;
      fresh.push(m.toolCallId);
      freeable += m.content.length;
    }
    if (
      fresh.length &&
      estimateTokens(freeable) >=
        availableTokens * AGEING_STALE_MIN_BATCH_FRACTION
    ) {
      state.staleMasked = [...state.staleMasked, ...fresh];
      didAge = true;
    }
  }

  if (desired > state.maskedThrough && (cold || force)) {
    state.maskedThrough = desired;
    didAge = true;
  }
  if (state.maskedThrough === 0 && state.staleMasked.length === 0) {
    return { messages, didAge: false, masked: [] };
  }

  const outcome = maskOldToolResults(messages, {
    ...args.options,
    keepRecent: Math.max(0, toolCount - state.maskedThrough),
    also: new Set(state.staleMasked),
  });
  rememberMasked(outcome.masked);
  return { messages: outcome.messages, didAge, masked: outcome.masked };
}
