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
  const c = estimateToolCost(toolCount);
  if (!c.heavy) return "";
  return `That is a lot (more than ${grouped(TOOL_COST_NOTE_THRESHOLD)} tokens). Turn off the tools you do not need, or add this server only to the projects that use it.`;
}
