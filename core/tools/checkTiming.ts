/**
 * The record of a slow tool check: the time from the end of the model's
 * reply to the first tool starting, split by step (the arguments check, the
 * rules, the reviewer model). Tool names only, never argument values. The
 * webview measures it and logs it to its console; core writes the same
 * line to its log, so a report of a hang can say where it stuck.
 */
export interface ToolCheckTiming {
  totalMs: number;
  steps: { step: string; ms: number }[];
  tools: string[];
  outcome: string;
}

/** A check that took longer than this is recorded */
export const TOOL_CHECK_RECORD_AFTER_MS = 5_000;

export function formatToolCheckTiming(t: ToolCheckTiming): string {
  const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const steps = t.steps.map(({ step, ms }) => `${step} ${s(ms)}`).join(", ");
  const tools = t.tools.slice(0, 8).join(", ");
  const more = t.tools.length > 8 ? ` and ${t.tools.length - 8} more` : "";
  return `Tool check took ${s(t.totalMs)} (${steps || "no step recorded"}) for ${t.tools.length} call${t.tools.length === 1 ? "" : "s"} (${tools}${more}); ${t.outcome}`;
}
