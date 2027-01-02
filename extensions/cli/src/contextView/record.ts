import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem } from "core/index.js";
import {
  computeContextBreakdownWith,
  type ContextBreakdown,
  type ContextCategoryKey,
  type CountedContextItem,
  type TextTokenCounter,
} from "core/llm/contextBreakdownCore.js";
import { promptProfile } from "core/llm/prompts/turns.js";
import {
  makeSegment,
  type PromptSegment,
  type SegmentSpec,
} from "core/llm/promptSegments.js";
import type { ChatCompletionFunctionTool } from "openai/resources.mjs";

import { cliContextClass } from "../compactionCliPlan.js";
import { describeCliRequest } from "../promptSegments.js";

import type { ContextCache } from "./cacheSection.js";
import { countableHistory, countToolCalls } from "./cliHistory.js";
import { cliTokenCounter } from "./counter.js";
import {
  type BudgetProgress,
  type ContextCost,
  type ContextTotals,
  round,
} from "./spend.js";
import { isCliBuiltIn, TERMINAL_TOOL, toolGroupOf } from "./toolGroups.js";

/**
 * The context record (plans/ROADMAP.md J0): what fills the context window,
 * as `/context` prints it and `GET /state` returns it. Names and counts
 * only. The categories and their sizes are core's breakdown, the one the
 * IDE's context meter shows; its labels for single items quote arguments and
 * file names, so they are not used here.
 */

export const CONTEXT_RECORD_VERSION = 1;
export const LARGEST_COUNT = 5;
/** A tool name from the history that no tool on offer has. */
export const UNKNOWN_TOOL = "unknown tool";

export interface ContextToolSize {
  name: string;
  tokens: number;
  callsThisSession: number;
}

export interface ContextPart {
  id: string;
  label: string;
  tokens: number;
  /** Tool groups: how often their tools were called in this session. */
  callsThisSession?: number;
  /** Tool groups: each tool, largest first. */
  tools?: ContextToolSize[];
}

export interface ContextSection {
  id: ContextCategoryKey;
  label: string;
  tokens: number;
  /** Of the window, or of the used total when the window is unknown. */
  share: number;
  parts: ContextPart[];
}

export interface ContextLargest {
  section: ContextCategoryKey;
  label: string;
  tokens: number;
  /** The turn of the conversation it is in, from 1. */
  turn?: number;
}

/** The part of the record that describes one state of the context. */
export interface ContextFill {
  version: typeof CONTEXT_RECORD_VERSION;
  /**
   * `last-request`: the last request sent and what was added after it.
   * `next-request`: the conversation changed since, or nothing was sent yet.
   */
  basis: "last-request" | "next-request";
  model: {
    provider: string;
    model: string;
    windowTokens?: number;
    /** No window is configured or reported, so the default is assumed. */
    windowAssumed?: boolean;
  };
  usedTokens: number;
  /** The local count before scaling. */
  estimatedTokens: number;
  /** The total is the provider's count for the last request. */
  scaled: boolean;
  /** The split between sections is always a local estimate. */
  estimated: true;
  fraction?: number;
  freeTokens?: number;
  reservedTokens?: number;
  /** Where automatic compaction starts. */
  compactAtTokens?: number;
  /** Tool results the last request left out to fit. */
  leftOutResults?: number;
  sections: ContextSection[];
  largest: ContextLargest[];
  cache?: ContextCache;
}

export interface ContextRecord extends ContextFill {
  totals: ContextTotals;
  cost?: ContextCost;
  budgets?: BudgetProgress[];
}

export interface ContextSetup {
  systemMessage: string;
  tools: readonly ChatCompletionFunctionTool[];
  environmentBlock?: string;
  /** Environment notices on the messages sent. */
  notices?: readonly string[];
  turnTail?: string;
  taskListBlock?: string;
}

export interface ContextFillInput {
  basis: ContextFill["basis"];
  model: ModelConfig;
  setup: ContextSetup;
  /** The history the request carries. */
  sent: readonly ChatHistoryItem[];
  /** The part of `sent` the provider's count covers, when it is less. */
  covered?: readonly ChatHistoryItem[];
  turnBase?: number;
  /** The whole history, for calls per tool. */
  all: readonly ChatHistoryItem[];
  servers?: ReadonlyMap<string, string>;
  windowTokens?: number;
  windowAssumed?: boolean;
  compactAtTokens?: number;
  reportedTokens?: number;
  leftOutResults?: number;
  cache?: ContextCache;
}

const SEGMENT_LABELS: Record<string, string> = {
  preamble: "Base prompt",
  "turn.act": "Act mode instructions",
  "turn.plan": "Plan mode instructions",
  attribution: "Commit attribution",
  headless: "Headless instructions",
  "json-format": "JSON output instructions",
  "subagent.prompt": "Subagent prompt",
  "rules.user": "Instruction files and rules",
  "env.date+git": "Environment",
  "env.notices": "Environment notices",
  "tail.turn": "Turn reminder",
  "task-list": "Task list",
  "summary.compaction": "Conversation summary",
};

const segmentLabel = (id: string) => SEGMENT_LABELS[id.split("@")[0]] ?? id;

/** Scales `values` so that they add up to `total` exactly. */
export function shareOut(values: readonly number[], total: number): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 0) return values.map(() => 0);
  let seen = 0;
  let given = 0;
  return values.map((v) => {
    seen += v;
    const upTo = Math.round((seen / sum) * total);
    const share = upTo - given;
    given = upTo;
    return share;
  });
}

function extraSegment(
  spec: Omit<SegmentSpec, "stability"> & {
    stability?: SegmentSpec["stability"];
  },
  count: TextTokenCounter,
): PromptSegment {
  return {
    ...makeSegment({ stability: "session", ...spec, text: "" }),
    tokens: count(spec.text),
  };
}

function setupSegments(
  input: ContextFillInput,
  summary: string,
  count: TextTokenCounter,
): PromptSegment[] {
  const { setup } = input;
  const users = input.sent.filter((i) => i.message.role === "user").length;
  const texts = new Map<string, string>();
  const described = describeCliRequest({
    systemMessage: setup.systemMessage,
    tools: setup.tools,
    // The block rides on the first user message
    environmentBlock: users > 0 ? setup.environmentBlock : undefined,
    taskListBlock: setup.taskListBlock,
    turnTail: users > 0 ? setup.turnTail : undefined,
    profile: promptProfile(input.model.model),
    history: [],
    onText: (id, text) => texts.set(id, text),
  });
  const out = described
    .filter((s) => s.region !== "history" && s.region !== "tools")
    .map((s) => ({
      ...s,
      tokens: count(texts.get(s.id)) * (s.id === "tail.turn" ? users : 1),
    }));
  const toolTokens = input.setup.tools.reduce(
    (n, t) => n + count(JSON.stringify(t)),
    0,
  );
  if (toolTokens > 0) {
    out.unshift({
      id: "tools",
      source: "tools",
      stability: "static",
      region: "tools",
      tokens: toolTokens,
      hash: "",
    });
  }
  if (setup.notices?.length && users > 0) {
    out.push(
      extraSegment(
        {
          id: "env.notices",
          source: "environment",
          region: "first-user",
          text: setup.notices.join("\n\n"),
        },
        count,
      ),
    );
  }
  if (summary) {
    out.push(
      extraSegment(
        {
          id: "summary.compaction",
          source: "summary",
          region: "first-user",
          text: summary,
        },
        count,
      ),
    );
  }
  return out;
}

function toolParts(
  input: ContextFillInput,
  total: number,
  count: TextTokenCounter,
): ContextPart[] {
  const calls = countToolCalls(input.all);
  const servers = input.servers ?? new Map<string, string>();
  const sizes = shareOut(
    input.setup.tools.map((t) => count(JSON.stringify(t))),
    total,
  );
  const groups = new Map<string, ContextPart & { tools: ContextToolSize[] }>();
  input.setup.tools.forEach((t, i) => {
    const name = t.function.name;
    const group = toolGroupOf(name, servers);
    const part = groups.get(group.id) ?? {
      id: group.id,
      label: group.label,
      tokens: 0,
      callsThisSession: 0,
      tools: [],
    };
    const n = calls.get(name) ?? 0;
    part.tokens += sizes[i];
    part.callsThisSession = (part.callsThisSession ?? 0) + n;
    part.tools.push({ name, tokens: sizes[i], callsThisSession: n });
    groups.set(group.id, part);
  });
  const bySize = (a: { tokens: number }, b: { tokens: number }) =>
    b.tokens - a.tokens;
  return [...groups.values()]
    .map((g) => ({ ...g, tools: g.tools.sort(bySize) }))
    .sort(bySize);
}

function sumParts(
  items: readonly CountedContextItem[],
  total: number,
  keyOf: (
    item: CountedContextItem,
  ) => { id: string; label: string } | undefined,
): ContextPart[] {
  const parts = new Map<string, ContextPart>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) return [];
    const part = parts.get(key.id) ?? { ...key, tokens: 0 };
    part.tokens += item.tokens;
    parts.set(key.id, part);
  }
  const list = [...parts.values()].sort((a, b) => b.tokens - a.tokens);
  const sizes = shareOut(
    list.map((p) => p.tokens),
    total,
  );
  return list.map((p, i) => ({ ...p, tokens: sizes[i] }));
}

function itemLabel(item: CountedContextItem, tool: string): string {
  switch (item.category) {
    case "user":
      return "Your message";
    case "assistant":
      return "Reply";
    case "toolCalls":
      return `${tool} call`;
    case "toolResults":
    case "terminal":
      return `${tool} result`;
    case "context":
      return "Attached context";
    case "images":
      return "Image";
    case "reasoning":
      return "Reasoning";
    default:
      return segmentLabel(item.segment ?? item.category);
  }
}

type Breakdown = (
  history: ChatHistoryItem[],
  reportedTokens?: number,
  onItems?: (items: CountedContextItem[]) => void,
) => ContextBreakdown;

const breakdownFor =
  (
    input: ContextFillInput,
    segments: PromptSegment[],
    count: TextTokenCounter,
  ): Breakdown =>
  (history, reportedTokens, onItems) =>
    computeContextBreakdownWith(
      {
        segments,
        history,
        contextLength: input.windowTokens,
        maxTokens: input.model.defaultCompletionOptions?.maxTokens,
        contextClass: cliContextClass(input.model),
        reportedTokens,
      },
      count,
      { asSent: true, terminalTools: [TERMINAL_TOOL], onItems },
    );

/**
 * The provider's count for what it covered, plus the estimate of what came
 * after (tool results, a new message) at the same scale.
 */
function reportedFor(
  input: ContextFillInput,
  history: ChatHistoryItem[],
  breakdown: Breakdown,
): number | undefined {
  const reported = input.reportedTokens;
  if (!reported || !input.covered) return reported;
  const covered = countableHistory(input.covered, input.model).history;
  const then = breakdown(covered, reported);
  if (!then.scaled) return undefined;
  const now = breakdown(history).estimatedTokens;
  const factor = then.categories.some((c) => c.key === "other")
    ? 1
    : then.usedTokens / then.estimatedTokens;
  return (
    reported + Math.max(0, Math.round((now - then.estimatedTokens) * factor))
  );
}

function windowFields(b: ContextBreakdown, input: ContextFillInput) {
  if (!b.window) return {};
  return {
    fraction: round(b.fraction ?? 0),
    freeTokens: b.freeTokens ?? 0,
    reservedTokens: b.reservedTokens ?? 0,
    ...(input.compactAtTokens !== undefined && {
      compactAtTokens: input.compactAtTokens,
    }),
  };
}

export function buildContextFill(input: ContextFillInput): ContextFill {
  const count = cliTokenCounter(input.model.model);
  const { summary, history, turns } = countableHistory(
    input.sent,
    input.model,
    input.turnBase,
  );
  const breakdown = breakdownFor(
    input,
    setupSegments(input, summary, count),
    count,
  );
  let items: CountedContextItem[] = [];
  const b = breakdown(
    history,
    reportedFor(input, history, breakdown),
    (all) => {
      items = all;
    },
  );

  const offered = new Set(input.setup.tools.map((t) => t.function.name));
  const toolName = (name = "") =>
    offered.has(name) || isCliBuiltIn(name) || input.servers?.has(name)
      ? name
      : UNKNOWN_TOOL;

  const sections: ContextSection[] = b.categories.map((c) => {
    const own = items.filter((i) => i.category === c.key);
    return {
      id: c.key,
      label: c.label,
      tokens: c.tokens,
      share: round(c.share),
      parts:
        c.key === "tools"
          ? toolParts(input, c.tokens, count)
          : sumParts(own, c.tokens, (i) => {
              if (i.segment)
                return { id: i.segment, label: segmentLabel(i.segment) };
              if (i.tool === undefined) return undefined;
              const name = toolName(i.tool);
              return { id: name, label: name };
            }),
    };
  });

  // Of the tool groups only MCP servers: those are the ones a person added
  // and can turn off
  const candidates: ContextLargest[] = [
    ...(sections.find((s) => s.id === "tools")?.parts ?? [])
      .filter((p) => p.id.startsWith("mcp"))
      .map((p) => ({
        section: "tools" as const,
        label: `Tool definitions: ${p.label}`,
        tokens: p.tokens,
      })),
    ...items
      .filter((i) => i.index !== undefined || i.category === "summary")
      .map((i) => ({
        section: i.category,
        label: itemLabel(i, toolName(i.tool)),
        tokens: i.tokens,
        ...(i.index !== undefined && { turn: turns[i.index] }),
      })),
  ];

  return {
    version: CONTEXT_RECORD_VERSION,
    basis: input.basis,
    model: {
      provider: input.model.provider ?? "",
      model: input.model.model ?? "",
      ...(b.window && { windowTokens: b.window }),
      ...(b.window && input.windowAssumed && { windowAssumed: true }),
    },
    usedTokens: b.usedTokens,
    estimatedTokens: b.estimatedTokens,
    scaled: b.scaled,
    estimated: true,
    ...windowFields(b, input),
    ...(input.leftOutResults ? { leftOutResults: input.leftOutResults } : {}),
    sections,
    largest: candidates
      .filter((c) => c.tokens > 0)
      .sort((x, y) => y.tokens - x.tokens)
      .slice(0, LARGEST_COUNT),
    ...(input.cache && { cache: input.cache }),
  };
}
