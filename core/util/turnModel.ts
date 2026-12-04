import type { PromptLog } from "../index.js";

import { REASONING_EFFORT_BUDGET_TOKENS } from "./modelUse.js";

/** The effort a thinking budget came from, else the budget in tokens. */
function effortLabel(reasoning: NonNullable<PromptLog["reasoning"]>): string {
  if (!reasoning.enabled) return "reasoning off";
  const budget = reasoning.budgetTokens;
  if (budget === undefined) return "reasoning on";
  const effort = (
    Object.keys(REASONING_EFFORT_BUDGET_TOKENS) as Array<
      keyof typeof REASONING_EFFORT_BUDGET_TOKENS
    >
  ).find((name) => REASONING_EFFORT_BUDGET_TOKENS[name] === budget);
  return effort ? `${effort} reasoning` : `${budget} thinking tokens`;
}

/**
 * One line saying which model answered a turn and what reasoning the request
 * asked for (ROADMAP M7): the model of the turn's last request, since a turn
 * with tool calls makes several and the last one wrote the reply. The effort
 * is left out when the request set none, so the line never claims a setting
 * the model's own default decided. Undefined when no request was logged.
 */
export function describeTurnModel(
  logs: PromptLog[] | undefined,
): string | undefined {
  const last = logs?.[logs.length - 1];
  if (!last?.modelTitle) return undefined;
  const parts = [last.modelTitle];
  if (last.route) parts.push(`via ${last.route}`);
  if (last.reasoning) parts.push(effortLabel(last.reasoning));
  return parts.join(" · ");
}
