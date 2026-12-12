import type { ChatHistoryItem } from "../index.js";
import {
  CONTEXT_THRESHOLDS,
  type ContextClass,
} from "../llm/contextThresholds";
import {
  AGEING_KEEP_RECENT_TOOL_RESULTS,
  AGEING_MIN_RESULT_CHARS,
  AGEING_PROTECTED_TOOLS,
} from "./contextAgeing";
import { pickCheckpointEntries } from "./historyCheckpoint";
import {
  indexResults,
  staleResults,
  type ResultKind,
  type StaleReason,
} from "./historyIndex";
import { renderChatMessage } from "./messageContent";

/**
 * Replay harness for context management, version 2 (offline).
 *
 * Takes a recorded session and replays the context the model would have been
 * sent at each of its requests under a masking policy and a compaction
 * model, then scores what the recording itself shows the model went on to
 * need. No model is called: the recorded calls are replayed as they were, so
 * the harness measures what a policy removes from in front of the model, not
 * what the model would have done differently.
 *
 * Per policy it reports:
 *
 *  - tokens kept: the context of each request (mean, peak, and the sum over
 *    requests), and how much of it was stale;
 *  - what the policy rewrote: a mask or a compaction changes text that was
 *    already sent, and everything after the change is read again;
 *  - references that would dangle: the recording's later outputs that reuse
 *    a rare identifier whose nearest earlier copy the policy took out of the
 *    context (`dangling`), and of those the ones with no other copy left in
 *    the context or the summary (`lost`);
 *  - re-reads: the recording's reads of a file it had read before, split by
 *    where the earlier copy was under the policy: still in the context whole
 *    (`priorVisible`), masked, or compacted away. A masked or compacted
 *    earlier copy is a re-read the policy forces; `forced` is their sum, and
 *    a policy avoids re-reads when its `forced` is below the baseline's.
 *
 * Compaction is either the recording's own (`recorded`: the summaries are
 * where they were, which is the baseline: no masking, current compaction) or
 * simulated from the shipped thresholds (`simulated`: a compaction when the
 * context passes the force share of the window, keeping the tail share
 * verbatim, contextThresholds.ts). Only the simulated model lets a policy
 * change when compactions happen, which is most of what masking is for.
 *
 * Tokens are characters / 4 throughout, as the measurement this follows.
 * Plain TypeScript with no node imports.
 */

export const REPLAY_CHARS_PER_TOKEN = 4;
/** Characters of the stub a masked result leaves behind. */
export const REPLAY_STUB_CHARS = 110;
/** Tokens of a simulated summary: the median of the recorded ones. */
export const REPLAY_SUMMARY_TOKENS = 5600;

// Identifiers worth following: hex addresses, names of six characters or
// more, file names (the measurement's definition). Of a call's arguments
// only the values count: every call writes `filepath` or `command`, and
// that is not the model reusing something it was shown.
const IDENTIFIER =
  /0x[0-9a-fA-F]{4,}|[A-Za-z_][A-Za-z0-9_]{5,}|[\w-]+\.(?:ts|tsx|js|mjs|py|rs|md|json|go|c|h|cpp|toml|yaml|yml|ps1|sh)\b/g;
const IDENTIFIER_SCAN_CHARS = 400_000;

function identifiersOf(text: string): Set<string> {
  const scanned =
    text.length > IDENTIFIER_SCAN_CHARS
      ? text.slice(0, IDENTIFIER_SCAN_CHARS)
      : text;
  return new Set(scanned.match(IDENTIFIER) ?? []);
}

/** The strings among a call's arguments, without the argument names. */
function argumentValues(rawArguments: string | undefined): string {
  if (!rawArguments) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return rawArguments;
  }
  const out: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      Object.values(value).forEach(walk);
    }
  };
  walk(parsed);
  return out.join("\n");
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface PreparedResult {
  ordinal: number;
  /** History index of the assistant item that made the call. */
  at: number;
  tool: string;
  kind: ResultKind;
  pathKey?: string;
  argKey: string;
  chars: number;
  hash: number;
  error: boolean;
  /** The first later call that made it stale, and that call's history index. */
  stale?: { by: number; byAt: number; reason: StaleReason };
  /** Rare identifiers the result holds that the model later wrote. */
  identifiers: string[];
}

export interface PreparedSummary {
  /** History index of the item that carries the summary. */
  at: number;
  /** History length when it was made: requests from here on start after `at`. */
  madeAt: number;
  chars: number;
  identifiers: Set<string>;
}

export interface RecordedReread {
  /** The later read. */
  ordinal: number;
  /** The newest earlier read of the same file. */
  prior: number;
  chars: number;
  sameText: boolean;
}

export interface PreparedSession {
  items: number;
  roles: string[];
  /** Characters of each item that are not a tool result: text and call arguments. */
  ownChars: number[];
  results: PreparedResult[];
  /** `results` indexes of the calls each item made. */
  resultsOfItem: Map<number, number[]>;
  summaries: PreparedSummary[];
  /** History indexes of the requests: every assistant item but a first one. */
  requests: number[];
  /** Rare identifiers each assistant item wrote, and each user item supplied. */
  written: Map<number, string[]>;
  supplied: Map<number, string[]>;
  rereads: RecordedReread[];
}

function ownCharsOf(item: ChatHistoryItem): number {
  const m = item.message;
  if (m.role === "tool" || m.role === "system") return 0;
  let n = renderChatMessage(m).length;
  if (m.role === "assistant") {
    for (const call of m.toolCalls ?? []) {
      n +=
        (call.function?.name?.length ?? 0) +
        (call.function?.arguments?.length ?? 0);
    }
  }
  for (const c of item.contextItems ?? []) n += c.content?.length ?? 0;
  return n;
}

/** Everything the simulation needs of a session, worked out once. */
export function prepareSession(
  history: readonly ChatHistoryItem[],
): PreparedSession {
  const indexed = indexResults(history);
  const stale = staleResults(indexed);
  const atOf = new Map(indexed.map((r) => [r.ordinal, r.at]));

  // Identifiers of each result, and in how many results each occurs
  const perResult = indexed.map((r) => identifiersOf(r.text));
  const frequency = new Map<string, number>();
  for (const set of perResult) {
    for (const k of set) frequency.set(k, (frequency.get(k) ?? 0) + 1);
  }
  const tooCommon = Math.max(5, indexed.length * 0.05);
  const rare = (k: string) => (frequency.get(k) ?? 0) <= tooCommon;

  const written = new Map<number, string[]>();
  const supplied = new Map<number, string[]>();
  const wanted = new Set<string>();
  const requests: number[] = [];
  const summaries: PreparedSummary[] = [];
  history.forEach((item, at) => {
    const m = item.message;
    if (m.role === "assistant") {
      if (at > 0) requests.push(at);
      const own = `${renderChatMessage(m)}\n${(m.toolCalls ?? [])
        .map((c) => argumentValues(c.function?.arguments))
        .join("\n")}`;
      const ids = [...identifiersOf(own)].filter(rare);
      written.set(at, ids);
      for (const k of ids) wanted.add(k);
    } else if (m.role === "user") {
      supplied.set(at, [...identifiersOf(renderChatMessage(m))]);
    }
    if (item.conversationSummary) {
      summaries.push({
        at,
        madeAt: item.conversationSummaryHistoryLength ?? at + 1,
        chars: item.conversationSummary.length,
        identifiers: identifiersOf(item.conversationSummary),
      });
    }
  });

  const results: PreparedResult[] = indexed.map((r, i) => {
    const mark = stale.get(r.ordinal);
    return {
      ordinal: r.ordinal,
      at: r.at,
      tool: r.tool,
      kind: r.kind,
      ...(r.pathKey && { pathKey: r.pathKey }),
      argKey: r.argKey,
      chars: r.text.length,
      hash: fnv1a(r.text),
      error: r.error,
      ...(mark && {
        stale: { ...mark, byAt: atOf.get(mark.by) ?? r.at },
      }),
      identifiers: [...perResult[i]].filter((k) => wanted.has(k)),
    };
  });
  const resultsOfItem = new Map<number, number[]>();
  results.forEach((r, i) => {
    resultsOfItem.set(r.at, [...(resultsOfItem.get(r.at) ?? []), i]);
  });

  const rereads: RecordedReread[] = [];
  const lastRead = new Map<string, PreparedResult>();
  indexed.forEach((r, i) => {
    if (r.kind !== "read" || !r.pathKey || r.error) return;
    const prior = lastRead.get(r.pathKey);
    if (prior) {
      rereads.push({
        ordinal: r.ordinal,
        prior: prior.ordinal,
        chars: results[i].chars,
        sameText:
          prior.hash === results[i].hash && prior.chars === results[i].chars,
      });
    }
    // A note holds no text: the copy it points at stays the newest one
    if (!r.note) lastRead.set(r.pathKey, results[i]);
  });

  return {
    items: history.length,
    roles: history.map((item) => item.message.role),
    ownChars: history.map(ownCharsOf),
    results,
    resultsOfItem,
    summaries,
    requests,
    written,
    supplied,
    rereads,
  };
}

// ---- policies ----

export interface Candidate {
  ordinal: number;
  tool: string;
  chars: number;
  /** Set when a call the model has already made replaced this result. */
  stale?: StaleReason;
  /** 0 for the newest result in the context, 1 for the one before, ... */
  recency: number;
}

export interface PolicyView {
  /** Tokens of the context as it stands, masks applied. */
  tokens: number;
  windowTokens: number;
  /** Results in the context that are not masked, oldest first. */
  candidates: Candidate[];
}

export interface MaskPolicy {
  name: string;
  /** Ordinals to mask before this request is sent. A mask is never undone. */
  pick(view: PolicyView): number[];
}

export interface PolicyOptions {
  /** Act when the context reaches this share of the window. */
  trigger?: number;
  /** Newest results never masked for their age. */
  keepRecent?: number;
  /** Results shorter than this are left. */
  minChars?: number;
  protectedTools?: readonly string[];
}

function eligible(c: Candidate, o: PolicyOptions): boolean {
  return (
    c.chars >= (o.minChars ?? AGEING_MIN_RESULT_CHARS) &&
    !(o.protectedTools ?? AGEING_PROTECTED_TOOLS).includes(c.tool)
  );
}

export function policyNone(): MaskPolicy {
  return { name: "none", pick: () => [] };
}

/**
 * History ageing as shipped behind CONTINUE_HISTORY_AGEING: past the trigger,
 * every result but the newest few is masked, oldest or not.
 */
export function policyAge(options: PolicyOptions = {}): MaskPolicy {
  const trigger = options.trigger ?? 0.5;
  const keep = options.keepRecent ?? AGEING_KEEP_RECENT_TOOL_RESULTS;
  return {
    name: `age(trigger ${trigger}, keep ${keep})`,
    pick(view) {
      if (view.tokens < trigger * view.windowTokens) return [];
      return view.candidates
        .filter((c) => c.recency >= keep && eligible(c, options))
        .map((c) => c.ordinal);
    },
  };
}

export const ALL_STALE_REASONS: readonly StaleReason[] = [
  "reread",
  "edited",
  "rerun",
];
/** What stale-first masks unless told otherwise (contextAgeing.ts ships the same). */
export const DEFAULT_STALE_REASONS: readonly StaleReason[] = [
  "reread",
  "rerun",
];

export interface StalePolicyOptions extends PolicyOptions {
  /** Which kinds of stale count. Default a later read and a later run, not an edit. */
  reasons?: readonly StaleReason[];
  /**
   * After the stale results, mask the oldest others until the context is at
   * this share of the window. Unset: stale results only.
   */
  target?: number;
  /** Do nothing unless a pass would free this share of the window. Default 0.02. */
  minBatch?: number;
}

/**
 * Stale first: past the trigger, mask what a later call replaced (the file
 * was read again or edited, the command was run again), whatever its age;
 * then, only with `target` set and only while the context is still above
 * it, the oldest of the rest.
 */
export function policyStaleFirst(options: StalePolicyOptions = {}): MaskPolicy {
  const trigger = options.trigger ?? 0.5;
  const keep = options.keepRecent ?? AGEING_KEEP_RECENT_TOOL_RESULTS;
  const reasons = options.reasons ?? DEFAULT_STALE_REASONS;
  const minBatch = options.minBatch ?? 0.02;
  const { target } = options;
  return {
    name: `stale-${target === undefined ? "only" : `first(target ${target})`}(trigger ${trigger}, ${reasons.join("+")})`,
    pick(view) {
      if (view.tokens < trigger * view.windowTokens) return [];
      const picked: number[] = [];
      let freed = 0;
      for (const c of view.candidates) {
        if (c.stale && reasons.includes(c.stale) && eligible(c, options)) {
          picked.push(c.ordinal);
          freed += c.chars - REPLAY_STUB_CHARS;
        }
      }
      if (target !== undefined) {
        const goal = target * view.windowTokens * REPLAY_CHARS_PER_TOKEN;
        let chars = view.tokens * REPLAY_CHARS_PER_TOKEN - freed;
        const taken = new Set(picked);
        for (const c of view.candidates) {
          if (chars <= goal) break;
          if (taken.has(c.ordinal) || c.recency < keep) continue;
          if (!eligible(c, options)) continue;
          picked.push(c.ordinal);
          freed += c.chars - REPLAY_STUB_CHARS;
          chars -= c.chars - REPLAY_STUB_CHARS;
        }
      }
      return freed / REPLAY_CHARS_PER_TOKEN >= minBatch * view.windowTokens
        ? picked
        : [];
    },
  };
}

/** Oldest first down to a target: stale-first without the stale pass, for comparison. */
export function policyOldestFirst(
  options: PolicyOptions & { target: number; minBatch?: number },
): MaskPolicy {
  const trigger = options.trigger ?? 0.5;
  const keep = options.keepRecent ?? AGEING_KEEP_RECENT_TOOL_RESULTS;
  const minBatch = options.minBatch ?? 0.02;
  return {
    name: `oldest-first(target ${options.target})(trigger ${trigger})`,
    pick(view) {
      if (view.tokens < trigger * view.windowTokens) return [];
      const goal = options.target * view.windowTokens * REPLAY_CHARS_PER_TOKEN;
      let chars = view.tokens * REPLAY_CHARS_PER_TOKEN;
      const picked: number[] = [];
      let freed = 0;
      for (const c of view.candidates) {
        if (chars <= goal) break;
        if (c.recency < keep || !eligible(c, options)) continue;
        picked.push(c.ordinal);
        freed += c.chars - REPLAY_STUB_CHARS;
        chars -= c.chars - REPLAY_STUB_CHARS;
      }
      return freed / REPLAY_CHARS_PER_TOKEN >= minBatch * view.windowTokens
        ? picked
        : [];
    },
  };
}

// ---- the simulation ----

export type CompactionModel = "recorded" | "simulated" | "none";

export interface SimulationOptions {
  /** The model's context window, for the policy triggers and simulated compaction. */
  windowTokens: number;
  /** Default `recorded`. */
  compaction?: CompactionModel;
  /** Whose thresholds a simulated compaction uses. Default `local`. */
  contextClass?: ContextClass;
  summaryTokens?: number;
}

export interface ReplayScore {
  policy: string;
  compaction: CompactionModel;
  requests: number;
  /** Sum over requests of the context's tokens: what the model was sent in total. */
  tokenRequests: number;
  meanTokens: number;
  peakTokens: number;
  /** Sum over requests of the tokens of stale results still whole in the context. */
  staleTokenRequests: number;
  compactions: number;
  masked: number;
  maskedTokens: number;
  /** Requests on which the masked set grew. */
  maskEvents: number;
  /** Tokens sent before that a mask or a compaction made the model read again. */
  rewrittenTokens: number;
  /** (output, nearest supplier) pairs the recording shows. */
  references: number;
  /** ... of which the supplier is a tool result (the rest reuse the model's own words). */
  resultReferences: number;
  /** ... whose nearest supplier was compacted away. */
  danglingCompacted: number;
  /** ... whose nearest supplier was masked. */
  danglingMasked: number;
  /** Compacted pairs whose supplier the checkpoint index lists: one recall away. */
  danglingIndexed: number;
  /** Sum over requests of the tokens the checkpoint index adds to the summary. */
  indexTokenRequests: number;
  /** Dangling pairs with an identifier that no part of the context or summary still holds. */
  lost: number;
  rereads: number;
  rereadTokens: number;
  rereadsPriorVisible: number;
  rereadsPriorMasked: number;
  rereadsPriorCompacted: number;
  /** Tokens of the re-reads whose earlier copy was masked or compacted away. */
  forcedRereadTokens: number;
}

const tokensOfChars = (chars: number) =>
  Math.ceil(chars / REPLAY_CHARS_PER_TOKEN);

/** What one line of the checkpoint index costs: an id, a label and a size. */
export const REPLAY_INDEX_ENTRY_TOKENS = 20;

/** How far back a reference looks for another copy of an identifier. */
const COPY_SEARCH_DEPTH = 64;

type Visibility = "yes" | "masked" | "compacted";

function emptyScore(policy: string, compaction: CompactionModel): ReplayScore {
  return {
    policy,
    compaction,
    requests: 0,
    tokenRequests: 0,
    meanTokens: 0,
    peakTokens: 0,
    staleTokenRequests: 0,
    compactions: 0,
    masked: 0,
    maskedTokens: 0,
    maskEvents: 0,
    rewrittenTokens: 0,
    references: 0,
    resultReferences: 0,
    danglingCompacted: 0,
    danglingMasked: 0,
    danglingIndexed: 0,
    indexTokenRequests: 0,
    lost: 0,
    rereads: 0,
    rereadTokens: 0,
    rereadsPriorVisible: 0,
    rereadsPriorMasked: 0,
    rereadsPriorCompacted: 0,
    forcedRereadTokens: 0,
  };
}

/** What a policy may mask before `request`: the results in the context, oldest first. */
function candidatesBefore(
  results: PreparedSession["results"],
  masked: Uint8Array,
  firstResult: number,
  endResult: number,
  request: number,
): Candidate[] {
  const candidates: Candidate[] = [];
  let recency = 0;
  for (let i = endResult - 1; i >= firstResult; i--) {
    const r = results[i];
    const rank = recency++;
    if (masked[i]) continue;
    candidates.push({
      ordinal: r.ordinal,
      tool: r.tool,
      chars: r.chars,
      ...(r.stale && r.stale.byAt < request && { stale: r.stale.reason }),
      recency: rank,
    });
  }
  return candidates.reverse();
}

/** Scores the references of one request's output, grouped by nearest supplier. */
function scoreReferences(
  score: ReplayScore,
  written: Iterable<string>,
  fromUser: ReadonlySet<string>,
  occurrences: ReadonlyMap<string, number[]>,
  visible: (slot: number) => Visibility,
  summaryIds: ReadonlySet<string> | undefined,
  indexed: ReadonlySet<number>,
): void {
  const groups = new Map<number, string[]>();
  for (const k of written) {
    if (fromUser.has(k)) continue;
    const list = occurrences.get(k);
    if (!list?.length) continue;
    const nearest = list[list.length - 1];
    const group = groups.get(nearest);
    if (group) group.push(k);
    else groups.set(nearest, [k]);
  }
  for (const [nearest, ids] of groups) {
    score.references++;
    if (nearest >= 0) score.resultReferences++;
    const state = visible(nearest);
    if (state === "yes") continue;
    if (state === "masked") score.danglingMasked++;
    else {
      score.danglingCompacted++;
      if (indexed.has(nearest)) score.danglingIndexed++;
    }
    const gone = ids.some((k) => {
      if (summaryIds?.has(k)) return false;
      const list = occurrences.get(k)!;
      const stop = Math.max(0, list.length - COPY_SEARCH_DEPTH);
      for (let j = list.length - 2; j >= stop; j--) {
        if (visible(list[j]) === "yes") return false;
      }
      return true;
    });
    if (gone) score.lost++;
  }
}

export function simulate(
  session: PreparedSession,
  policy: MaskPolicy,
  options: SimulationOptions,
): ReplayScore {
  const compaction = options.compaction ?? "recorded";
  const shares = CONTEXT_THRESHOLDS[options.contextClass ?? "local"];
  const window = options.windowTokens;
  const summaryChars =
    (options.summaryTokens ?? REPLAY_SUMMARY_TOKENS) * REPLAY_CHARS_PER_TOKEN;
  const { results } = session;
  const byOrdinal = new Map(results.map((r, i) => [r.ordinal, i]));

  const masked = new Uint8Array(results.length);
  let start = 0;
  /** Characters of the summary in front of the context. */
  let summary = 0;
  let summaryIds: Set<string> | undefined;
  /** Characters of items and results in [start, next), masks applied. */
  let chars = 0;
  /** First item not yet added to the context. */
  let next = 0;
  /** First index of `results` that may still be in the context. */
  let firstResult = 0;
  /** One past the last index of `results` whose call was made before the request. */
  let endResult = 0;

  const score = emptyScore(policy.name, compaction);

  // Where each identifier occurred so far, newest last. A result is its
  // `results` index; an item is -(index + 1).
  const occurrences = new Map<string, number[]>();
  const fromUser = new Set<string>();
  const occur = (k: string, slot: number) => {
    const list = occurrences.get(k);
    if (list) list.push(slot);
    else occurrences.set(k, [slot]);
  };
  const visible = (slot: number): Visibility => {
    if (slot < 0) return -slot - 1 >= start ? "yes" : "compacted";
    if (results[slot].at < start) return "compacted";
    return masked[slot] ? "masked" : "yes";
  };
  const resultChars = (i: number) =>
    masked[i]
      ? Math.min(results[i].chars, REPLAY_STUB_CHARS)
      : results[i].chars;

  const charsBetween = (from: number, to: number) => {
    let n = 0;
    for (let at = from; at < to; at++) {
      n += session.ownChars[at];
      for (const i of session.resultsOfItem.get(at) ?? []) n += resultChars(i);
    }
    return n;
  };
  const moveStart = (to: number) => {
    chars -= charsBetween(start, to);
    start = to;
    while (firstResult < results.length && results[firstResult].at < start) {
      firstResult++;
    }
  };

  // The checkpoint index a summary would carry (historyCheckpoint.ts), as
  // indexes of `results`: what a compaction took out that the list names
  let indexed = new Set<number>();
  const rebuildIndex = (request: number) => {
    const ordinals = pickCheckpointEntries(
      results.slice(0, firstResult).map((r) => ({
        ordinal: r.ordinal,
        kind: r.kind,
        pathKey: r.pathKey,
        argKey: r.argKey,
        chars: r.chars,
        error: r.error,
        stale:
          !!r.stale && r.stale.reason !== "edited" && r.stale.byAt < request,
      })),
    );
    indexed = new Set(ordinals.map((o) => byOrdinal.get(o)!));
  };

  const rereadsByOrdinal = new Map(session.rereads.map((r) => [r.ordinal, r]));
  let recorded = 0;
  const recordedSummaries = [...session.summaries].sort(
    (a, b) => a.madeAt - b.madeAt,
  );

  for (const request of session.requests) {
    // 1. Everything before this request joins the context
    for (; next < request; next++) {
      chars += session.ownChars[next];
      const role = session.roles[next];
      if (role === "assistant") {
        for (const k of session.written.get(next) ?? []) occur(k, -(next + 1));
      } else if (role === "user") {
        for (const k of session.supplied.get(next) ?? []) {
          occur(k, -(next + 1));
          fromUser.add(k);
        }
      }
      for (const i of session.resultsOfItem.get(next) ?? []) {
        chars += resultChars(i);
        endResult = i + 1;
        for (const k of results[i].identifiers) occur(k, i);
      }
    }

    // 2. The recording's own compactions
    if (compaction === "recorded") {
      while (
        recorded < recordedSummaries.length &&
        recordedSummaries[recorded].madeAt <= request
      ) {
        const s = recordedSummaries[recorded++];
        if (s.at >= request || s.at + 1 <= start) continue;
        score.compactions++;
        moveStart(s.at + 1);
        summary = s.chars;
        summaryIds = s.identifiers;
        score.rewrittenTokens += tokensOfChars(summary + chars);
        rebuildIndex(request);
      }
    }

    // 3. The policy masks
    const picked = policy.pick({
      tokens: tokensOfChars(summary + chars),
      windowTokens: window,
      candidates: candidatesBefore(
        results,
        masked,
        firstResult,
        endResult,
        request,
      ),
    });
    if (picked.length) {
      let earliest = Infinity;
      for (const ordinal of picked) {
        const i = byOrdinal.get(ordinal);
        if (i === undefined || masked[i] || results[i].at < start) continue;
        const r = results[i];
        if (r.chars <= REPLAY_STUB_CHARS) continue;
        masked[i] = 1;
        chars -= r.chars - REPLAY_STUB_CHARS;
        score.masked++;
        score.maskedTokens += tokensOfChars(r.chars - REPLAY_STUB_CHARS);
        earliest = Math.min(earliest, r.at);
      }
      if (earliest !== Infinity) {
        score.maskEvents++;
        score.rewrittenTokens += tokensOfChars(charsBetween(earliest, request));
      }
    }

    // 4. A simulated compaction when the context is still past the force share
    if (
      compaction === "simulated" &&
      tokensOfChars(summary + chars) > shares.force * window
    ) {
      const tailChars =
        Math.min(shares.tailShare * window, shares.tailMaxTokens) *
        REPLAY_CHARS_PER_TOKEN;
      let to = request;
      let kept = 0;
      while (to > start) {
        const before = charsBetween(to - 1, to);
        if (kept + before > tailChars) break;
        kept += before;
        to--;
      }
      // The tail starts at a message, never at a tool result
      while (to < request && session.roles[to] === "tool") to++;
      if (to > start) {
        score.compactions++;
        moveStart(to);
        summary = summaryChars;
        summaryIds = undefined;
        score.rewrittenTokens += tokensOfChars(summary + chars);
        rebuildIndex(request);
      }
    }

    // 5. Score the request
    const tokens = tokensOfChars(summary + chars);
    score.requests++;
    score.tokenRequests += tokens;
    score.peakTokens = Math.max(score.peakTokens, tokens);
    score.indexTokenRequests += indexed.size * REPLAY_INDEX_ENTRY_TOKENS;
    let staleChars = 0;
    for (let i = firstResult; i < endResult; i++) {
      const r = results[i];
      if (!masked[i] && r.stale && r.stale.byAt < request)
        staleChars += r.chars;
    }
    score.staleTokenRequests += tokensOfChars(staleChars);

    scoreReferences(
      score,
      session.written.get(request) ?? [],
      fromUser,
      occurrences,
      visible,
      summaryIds,
      indexed,
    );

    // Re-reads this request issued
    for (const i of session.resultsOfItem.get(request) ?? []) {
      const reread = rereadsByOrdinal.get(results[i].ordinal);
      if (!reread) continue;
      const prior = byOrdinal.get(reread.prior);
      if (prior === undefined) continue;
      const tokensRead = tokensOfChars(reread.chars);
      score.rereads++;
      score.rereadTokens += tokensRead;
      const state = visible(prior);
      if (state === "yes") score.rereadsPriorVisible++;
      else {
        if (state === "masked") score.rereadsPriorMasked++;
        else score.rereadsPriorCompacted++;
        score.forcedRereadTokens += tokensRead;
      }
    }
  }
  score.meanTokens = score.requests
    ? Math.round(score.tokenRequests / score.requests)
    : 0;
  return score;
}

/** The rows of one session: the baseline first, then each policy. */
export interface ReplayRow {
  compaction: CompactionModel;
  policy: () => MaskPolicy;
}

/**
 * The comparison the harness prints. Row 0 is the baseline every later claim
 * is a delta against: no masking, the recording's own compaction. Row 1 is
 * the same without masking under simulated compaction, which is what the
 * masking rows are compared with (and how far the simulated model is from
 * the recording).
 */
export function defaultRows(): ReplayRow[] {
  const sim = (policy: () => MaskPolicy): ReplayRow => ({
    compaction: "simulated",
    policy,
  });
  return [
    { compaction: "recorded", policy: policyNone },
    sim(policyNone),
    sim(() => policyAge({ trigger: 0.5 })),
    sim(() => policyAge({ trigger: 0.7 })),
    sim(() => policyStaleFirst({ trigger: 0.5 })),
    sim(() => policyStaleFirst({ trigger: 0.5, reasons: ALL_STALE_REASONS })),
    sim(() => policyStaleFirst({ trigger: 0.7 })),
    sim(() => policyStaleFirst({ trigger: 0.7, target: 0.5 })),
    sim(() =>
      policyStaleFirst({
        trigger: 0.7,
        target: 0.5,
        reasons: ALL_STALE_REASONS,
      }),
    ),
    sim(() => policyOldestFirst({ trigger: 0.7, target: 0.5 })),
  ];
}

export function replaySession(
  session: PreparedSession,
  options: SimulationOptions,
  rows: ReplayRow[] = defaultRows(),
): ReplayScore[] {
  return rows.map((row) =>
    simulate(session, row.policy(), { ...options, compaction: row.compaction }),
  );
}

const SUMMED: (keyof ReplayScore)[] = [
  "requests",
  "tokenRequests",
  "staleTokenRequests",
  "compactions",
  "masked",
  "maskedTokens",
  "maskEvents",
  "rewrittenTokens",
  "references",
  "resultReferences",
  "danglingCompacted",
  "danglingMasked",
  "danglingIndexed",
  "indexTokenRequests",
  "lost",
  "rereads",
  "rereadTokens",
  "rereadsPriorVisible",
  "rereadsPriorMasked",
  "rereadsPriorCompacted",
  "forcedRereadTokens",
];

/** One row per policy over several sessions: sums, a pooled mean and the highest peak. */
export function poolScores(perSession: ReplayScore[][]): ReplayScore[] {
  if (!perSession.length) return [];
  return perSession[0].map((first, row) => {
    const pooled: ReplayScore = { ...first, peakTokens: 0 };
    for (const key of SUMMED) (pooled[key] as number) = 0;
    for (const scores of perSession) {
      const s = scores[row];
      for (const key of SUMMED) {
        (pooled[key] as number) += s[key] as number;
      }
      pooled.peakTokens = Math.max(pooled.peakTokens, s.peakTokens);
    }
    pooled.meanTokens = pooled.requests
      ? Math.round(pooled.tokenRequests / pooled.requests)
      : 0;
    return pooled;
  });
}

const pct = (part: number, whole: number) =>
  whole === 0 ? "n/a" : `${((part / whole) * 100).toFixed(1)}%`;
const k = (tokens: number) => `${(tokens / 1000).toFixed(1)}k`;

/** A markdown table; every row's deltas are against row 0 and, for masking rows, row 1. */
export function formatReplayScores(rows: ReplayScore[]): string {
  const header =
    "| Compaction | Policy | Requests | Mean ctx | Peak ctx | Stale share | Compactions | Masked | Mask events | Rewritten | Refs (to results) | Dangling (compacted + masked) | Lost | Re-reads | Prior visible | Forced (compacted + masked) | Forced tokens | Compacted refs the index lists | Index cost |";
  const rule =
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |";
  const lines = rows.map((r) => {
    const dangling = r.danglingCompacted + r.danglingMasked;
    const forced = r.rereadsPriorCompacted + r.rereadsPriorMasked;
    return `| ${r.compaction} | ${r.policy} | ${r.requests} | ${k(r.meanTokens)} | ${k(r.peakTokens)} | ${pct(r.staleTokenRequests, r.tokenRequests)} | ${r.compactions} | ${r.masked} | ${r.maskEvents} | ${k(r.rewrittenTokens)} | ${r.references} (${r.resultReferences}) | ${dangling} (${r.danglingCompacted} + ${r.danglingMasked}) ${pct(dangling, r.references)} | ${r.lost} ${pct(r.lost, r.references)} | ${r.rereads} | ${r.rereadsPriorVisible} | ${forced} (${r.rereadsPriorCompacted} + ${r.rereadsPriorMasked}) | ${k(r.forcedRereadTokens)} | ${r.danglingIndexed} ${pct(r.danglingIndexed, r.danglingCompacted)} | ${pct(r.indexTokenRequests, r.tokenRequests)} |`;
  });
  return [header, rule, ...lines].join("\n");
}
