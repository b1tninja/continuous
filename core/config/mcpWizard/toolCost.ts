/*
  What a server's tools cost on every request (MCPW21). Pure and free of Node
  imports, so the webview uses it as it is. The per-tool range is what
  core/scripts/measure-tool-overhead.mjs measured (Z0): each MCP tool adds 100
  to 125 tokens to the request. The note threshold is the owner's decision of
  2026-11-15: 2,000 tokens a request.
*/

export const TOKENS_PER_TOOL_LOW = 100;
export const TOKENS_PER_TOOL_HIGH = 125;
export const TOOL_COST_NOTE_THRESHOLD = 2000;

export interface ToolCost {
  low: number;
  high: number;
  /** True when even the high estimate is above the threshold. */
  heavy: boolean;
}

export function estimateToolCost(toolCount: number): ToolCost {
  const n = Math.max(0, Math.floor(toolCount));
  const high = n * TOKENS_PER_TOOL_HIGH;
  return {
    low: n * TOKENS_PER_TOOL_LOW,
    high,
    heavy: high > TOOL_COST_NOTE_THRESHOLD,
  };
}

const grouped = (n: number) => n.toLocaleString("en-US");

/** "Its tools add about 300 to 375 tokens to every request", or "" for no tools. */
export function describeToolCost(toolCount: number): string {
  if (toolCount <= 0) return "";
  const c = estimateToolCost(toolCount);
  return `Its tools add about ${grouped(c.low)} to ${grouped(c.high)} tokens to every request.`;
}

/** The note shown above the threshold, or "". */
export function toolCostNote(toolCount: number): string {
  return noteForToolCost(estimateToolCost(toolCount));
}

/** The same note for a cost already worked out. */
export function noteForToolCost(c: ToolCost): string {
  if (!c.heavy) return "";
  return `That is a lot (more than ${grouped(TOOL_COST_NOTE_THRESHOLD)} tokens). Turn off the tools you do not need, or add this server only to the projects that use it.`;
}

/**
 * The cost of tools whose definitions were measured (`measuredTokens`), or
 * the per-tool range when no measurement is at hand.
 */
export function toolCostOf(
  toolCount: number,
  measuredTokens?: number,
): ToolCost {
  if (toolCount <= 0) return estimateToolCost(0);
  if (
    measuredTokens === undefined ||
    !Number.isFinite(measuredTokens) ||
    measuredTokens <= 0
  ) {
    return estimateToolCost(toolCount);
  }
  const tokens = Math.round(measuredTokens);
  return {
    low: tokens,
    high: tokens,
    heavy: tokens > TOOL_COST_NOTE_THRESHOLD,
  };
}

/** "about 1,240 tokens" or "about 300 to 375 tokens". */
export function aboutTokens(c: ToolCost): string {
  return c.low === c.high
    ? `about ${grouped(c.high)} tokens`
    : `about ${grouped(c.low)} to ${grouped(c.high)} tokens`;
}

/** "2.5% of a 200,000-token context window", or "" when the window is not known. */
export function shareOfWindow(c: ToolCost, window?: number): string {
  if (!window || !Number.isFinite(window) || window <= 0 || c.high <= 0) {
    return "";
  }
  const pct = (c.high / window) * 100;
  const share =
    pct < 0.1
      ? "under 0.1%"
      : `${pct < 10 ? Number(pct.toFixed(1)) : Math.round(pct)}%`;
  return `${share} of a ${grouped(window)}-token context window`;
}

/** "Heaviest: search (900), update (700)." for a heavy server with several tools. */
export function heaviestTools(
  tools: readonly { name: string; tokens: number }[],
  max = 3,
): string {
  if (tools.length < 2) return "";
  const top = [...tools]
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, Math.min(max, tools.length - 1))
    .map((t) => `${t.name} (${grouped(t.tokens)})`);
  return `Heaviest: ${top.join(", ")}.`;
}
