/**
 * When each live subagent run last reported something (a tool call, a piece of
 * its answer, usage, an approval it is waiting on). Kept here, outside the
 * saved session, so the saved run is unchanged; a run from an earlier session
 * has none, and the card then shows no "last activity".
 */
const lastActivity = new Map<string, number>();

export function noteSubagentActivity(
  toolCallId: string,
  at: number = Date.now(),
): void {
  lastActivity.set(toolCallId, at);
}

export function subagentLastActivity(toolCallId: string): number | undefined {
  return lastActivity.get(toolCallId);
}

export function forgetSubagentActivity(toolCallId: string): void {
  lastActivity.delete(toolCallId);
}
