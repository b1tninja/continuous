/**
 * What each call to an MCP tool was checked against. A call is approved
 * against the definition the policy was shown; by the time it is sent the
 * server can list another (it came back changed from a reconnect, or
 * announced a change while the person looked at the card), and while it runs
 * it can change again. The terminal agent does the same in mcpCallGuard.ts.
 */
import type { Tool } from "../..";
import {
  changedParts,
  changedSinceApprovalText,
  changedWhileRunningText,
} from "./mcpDefinitionNotes";
import { toolParts, type ToolParts } from "./mcpToolPins";
import type { McpToolDefinition } from "./toolPinning";

interface CheckedTool {
  name: string;
  definition: ToolParts;
  /** It already asked for approval: changed, added, or not approved yet */
  marked: boolean;
}

/** Calls refused or never run leave their entry; the oldest go first. */
const LIMIT = 500;
const checked = new Map<string, CheckedTool>();

/** The policy read this tool to decide the call. */
export function noteCheckedTool(
  callId: string | undefined,
  tool: Tool | undefined,
): void {
  if (!callId || !tool?.mcpDefinition) return;
  checked.delete(callId);
  checked.set(callId, {
    name: tool.function.name,
    definition: tool.mcpDefinition,
    marked: !!(tool.mcpDefinitionChange || tool.mcpPendingApproval),
  });
  if (checked.size > LIMIT) checked.delete(checked.keys().next().value!);
}

/** What this reads of a connection */
export interface CheckedConnection {
  status: string;
  options: { name: string };
  tools?: readonly McpToolDefinition[];
  pendingTools?: ReadonlyMap<string, unknown>;
  changedTools?: ReadonlyMap<string, unknown>;
}

const partsNow = (connection: CheckedConnection, toolName: string) => {
  const found = connection.tools?.find((t) => t.name === toolName);
  return found && toolParts(found);
};

/** What differs from `before`, or nothing when the definition is the same. */
function difference(
  before: ToolParts,
  now: ToolParts | undefined,
): string[] | undefined {
  if (!now) return ["the server no longer lists it"];
  const what = changedParts(before, now);
  return what.length ? what : undefined;
}

/**
 * Just before the send: why the call must not be sent, if the tool is not the
 * one it was approved against. A call nothing checked has nothing to compare.
 */
export function refuseChangedTool(
  callId: string | undefined,
  tool: Tool,
  connection: CheckedConnection,
  toolName: string,
): string | undefined {
  const approved = callId ? checked.get(callId) : undefined;
  if (!approved || approved.name !== tool.function.name) return undefined;
  checked.delete(callId!);
  const what = difference(approved.definition, partsNow(connection, toolName));
  const marked = !!(
    connection.pendingTools?.has(toolName) ||
    connection.changedTools?.has(toolName)
  );
  if (!what && !(marked && !approved.marked)) return undefined;
  return changedSinceApprovalText(connection.options.name, toolName, what);
}

/**
 * Taken at the send. The returned check is asked once the answer is in, and
 * answers what to say on a result whose tool changed meanwhile.
 */
export function watchRunningTool(
  connection: CheckedConnection,
  toolName: string,
): () => string | undefined {
  const sent = partsNow(connection, toolName);
  return () => {
    // A server that is not connected has no list to compare with
    if (!sent || connection.status !== "connected") return undefined;
    const what = difference(sent, partsNow(connection, toolName));
    return (
      what && changedWhileRunningText(connection.options.name, toolName, what)
    );
  };
}
