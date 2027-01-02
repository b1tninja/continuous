import { formatPriceSource } from "core/llm/utils/priceSourceText.js";
import { formatCostAmount } from "core/util/costOf.js";

import type { ContextPart, ContextRecord, ContextSection } from "./record.js";
import type { BudgetProgress, ContextCost } from "./spend.js";

/** The context record as the text `/context` prints. */

const BAR = 30;
/** Parts listed under a section unless every one is asked for. */
const PARTS_SHOWN = 6;

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const plural = (v: number, one: string, many = `${one}s`) =>
  `${n(v)} ${v === 1 ? one : many}`;

function percent(share: number): string {
  const p = share * 100;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
}

function header(r: ContextRecord): string[] {
  const window = r.model.windowTokens;
  const name = r.model.model ? ` on ${r.model.model}` : "";
  const used = window ? r.usedTokens / window : 0;
  const lines = [
    window
      ? `Context: ${n(r.usedTokens)} of ${n(window)} tokens (${percent(used)})${name}`
      : `Context: about ${n(r.usedTokens)} tokens${name}; window unknown`,
  ];
  if (window) {
    // Any use at all shows
    const filled = Math.min(
      BAR,
      Math.max(used > 0 ? 1 : 0, Math.round(used * BAR)),
    );
    lines.push(`[${"#".repeat(filled)}${".".repeat(BAR - filled)}]`);
    if (r.usedTokens > window) {
      lines.push(
        `Over the window by ${plural(r.usedTokens - window, "token")}. /compact summarises older turns; /clear starts over.`,
      );
    }
  }
  const unitemised = r.sections.some((s) => s.id === "other");
  if (r.basis === "next-request") {
    lines.push(
      "Estimate for the next request; no provider count for this conversation yet.",
    );
  } else if (!r.scaled) {
    lines.push("Estimate of the last request; the provider reported no count.");
  } else if (unitemised) {
    lines.push(
      "The total is the provider's count, well above the estimate; the difference is not itemised.",
    );
  } else {
    lines.push(
      "Estimated split: the provider's count for the last request, shared out by size.",
    );
  }
  if (r.model.windowAssumed && window) {
    lines.push(
      `No context window is set for this model, so ${n(window)} tokens is assumed (defaultCompletionOptions.contextLength in config.yaml).`,
    );
  }
  return lines;
}

interface Row {
  label: string;
  tokens: number;
  share?: number;
  note?: string;
}

const calls = (v: number | undefined) =>
  v === undefined ? undefined : v === 0 ? "not called" : plural(v, "call");

function partRows(part: ContextPart, all: boolean): Row[] {
  const tools = part.tools;
  const row: Row = {
    label: `    ${part.label}`,
    tokens: part.tokens,
    note: tools
      ? `${plural(tools.length, "tool")}, ${calls(part.callsThisSession)}`
      : undefined,
  };
  if (!all || !tools) return [row];
  return [
    row,
    ...tools.map((t) => ({
      label: `      ${t.name}`,
      tokens: t.tokens,
      note: calls(t.callsThisSession),
    })),
  ];
}

function sectionRows(s: ContextSection, all: boolean, of: number): Row[] {
  const rows: Row[] = [
    { label: `  ${s.label}`, tokens: s.tokens, share: s.tokens / of },
  ];
  // One part of the setup that only repeats the section says nothing more
  const byTool = s.id === "toolCalls" || s.id === "toolResults";
  if (s.parts.length < 2 && !s.parts[0]?.tools && !byTool) return rows;
  // Folding a single part saves no line
  const shown =
    all || s.parts.length <= PARTS_SHOWN + 1
      ? s.parts
      : s.parts.slice(0, PARTS_SHOWN);
  for (const p of shown) rows.push(...partRows(p, all));
  const rest = s.parts.slice(shown.length);
  if (rest.length) {
    rows.push({
      label: `    ${plural(rest.length, "more part")}`,
      tokens: rest.reduce((sum, p) => sum + p.tokens, 0),
      note: "/context all lists them",
    });
  }
  return rows;
}

function table(rows: Row[]): string[] {
  const width = Math.max(...rows.map((r) => r.label.length));
  const digits = Math.max(...rows.map((r) => n(r.tokens).length));
  return rows.map((r) => {
    const line = `${r.label.padEnd(width)}  ${n(r.tokens).padStart(digits)}`;
    if (r.note) return `${line}  ${r.note}`;
    return r.share === undefined
      ? line
      : `${line}  ${percent(r.share).padStart(4)}`;
  });
}

function fillLines(r: ContextRecord, all: boolean): string[] {
  const window = r.model.windowTokens;
  const of = window ?? (r.usedTokens || 1);
  const rows = r.sections.flatMap((s) => sectionRows(s, all, of));
  if (window) {
    rows.push(
      {
        label: "  Free space",
        tokens: r.freeTokens ?? 0,
        share: (r.freeTokens ?? 0) / window,
      },
      {
        label: "  Reserved for the reply",
        tokens: r.reservedTokens ?? 0,
        share: (r.reservedTokens ?? 0) / window,
      },
    );
  }
  const lines = rows.length ? table(rows) : ["  Nothing in the context yet."];
  if (r.compactAtTokens) {
    lines.push(
      r.usedTokens >= r.compactAtTokens
        ? `Past the point where automatic compaction starts (about ${n(r.compactAtTokens)} tokens); /compact runs it now.`
        : `Automatic compaction starts at about ${n(r.compactAtTokens)} tokens; /compact runs it now.`,
    );
  }
  if (!all && r.sections.some((s) => s.parts.some((p) => p.tools?.length))) {
    lines.push("/context all lists every tool.");
  }
  if (r.leftOutResults) {
    lines.push(
      `${plural(r.leftOutResults, "old tool result")} left out of the last request to fit the window.`,
    );
  }
  return lines;
}

function largestLines(r: ContextRecord): string[] {
  if (!r.largest.length) return [];
  return [
    "",
    "Largest items:",
    ...table(
      r.largest.map((i) => ({
        label: `  ${i.label}${i.turn === undefined ? "" : ` (turn ${i.turn})`}`,
        tokens: i.tokens,
      })),
    ),
  ];
}

function cacheLines(r: ContextRecord, summary: readonly string[]): string[] {
  const c = r.cache;
  if (!c) return summary.length ? ["", ...summary] : [];
  const why = c.cause ? ` (${c.cause})` : "";
  const lines = [
    "",
    `Same as the request before: ${n(c.prefixTokens)} tokens. Changed: ${n(c.changedTokens)}${why}.`,
  ];
  if (c.readTokens !== undefined) {
    const all = c.prefixTokens + c.changedTokens;
    const share = all > 0 ? ` (${percent(c.readTokens / all)})` : "";
    lines.push(
      `  The provider read ${n(c.readTokens)} tokens from its cache${share} and wrote ${n(c.writeTokens ?? 0)}.`,
    );
  }
  return [...lines, ...summary];
}

function costLines(cost: ContextCost | undefined, now: number): string[] {
  if (!cost) return [];
  if (cost.usd === "unknown") {
    return [
      "  Cost: not priced. Set pricing: (input and output, US dollars per million tokens) on the model in config.yaml.",
    ];
  }
  const figure = `$${cost.usd.toFixed(4)}`;
  const marks = [
    cost.estimated ? "estimate" : "",
    cost.partial ? "some requests have no price" : "",
  ].filter(Boolean);
  return [
    `  Cost: ${cost.partial ? "at least " : ""}${figure}${marks.length ? ` (${marks.join("; ")})` : ""}`,
    ...cost.sources.map((s) => `    ${formatPriceSource(s, now)}`),
  ];
}

export function budgetLine(b: BudgetProgress): string {
  const name = b.scope === "run" ? "Run budget" : "Loop budget";
  const cap = formatCostAmount(b.capUsd);
  if (b.spentUsd === "unknown") {
    return b.enforced
      ? `${name}: ${cap} cap, spend unknown.`
      : `${name}: ${cap} cap, not enforced because the spend has no known price.`;
  }
  return `${name}: ${formatCostAmount(b.spentUsd)} of ${cap} spent (${percent(b.fraction ?? 0)}), ${formatCostAmount(b.remainingUsd ?? 0)} left${b.estimated ? " (estimate)" : ""}.`;
}

function usageLines(r: ContextRecord, now: number): string[] {
  const t = r.totals;
  const lines: string[] = [];
  if (t.processedInput > 0 || t.output > 0) {
    lines.push(
      "",
      "Session usage:",
      `  Input ${n(t.processedInput)} tokens processed: ${n(t.input)} uncached, ${n(t.cacheRead)} cache read, ${n(t.cacheWrite)} cache write`,
      `  Output ${n(t.output)} tokens`,
      ...costLines(r.cost, now),
    );
  }
  if (r.budgets?.length) lines.push("", ...r.budgets.map(budgetLine));
  return lines;
}

export function renderContext(
  r: ContextRecord,
  options: {
    all?: boolean;
    now?: number;
    /** The run's prompt cache lines, which `GET /state` has in `promptCache`. */
    cacheSummary?: readonly string[];
  } = {},
): string {
  return [
    ...header(r),
    "",
    ...fillLines(r, !!options.all),
    ...largestLines(r),
    ...cacheLines(r, options.cacheSummary ?? []),
    ...usageLines(r, options.now ?? Date.now()),
  ].join("\n");
}
