import { assignMcpToolNames } from "core/tools/mcpToolName.js";

import { BUILT_IN_TOOL_NAMES } from "../tools/builtInToolNames.js";

/**
 * Which group a tool's definition is counted in for `/context`: a fixed
 * group for the built-in tools, the server for an MCP tool.
 */

export const TERMINAL_TOOL = "Bash";

const BUILT_IN_GROUPS: Record<string, { label: string; tools: string[] }> = {
  files: {
    label: "File tools",
    tools: ["Read", "Write", "Edit", "MultiEdit", "List", "Search", "Diff"],
  },
  terminal: {
    label: "Terminal tools",
    tools: [TERMINAL_TOOL, "CheckBackgroundJob"],
  },
  web: { label: "Web tools", tools: ["Fetch"] },
  planning: {
    label: "Plan and task tools",
    tools: [
      "TaskList",
      "Checklist",
      "PresentPlan",
      "AskQuestion",
      "FinishItem",
      "HoldQuestion",
      "RemindMe",
      "Exit",
    ],
  },
  history: { label: "History tools", tools: ["Recall", "SearchHistory"] },
  skills: { label: "Skills", tools: ["Skills"] },
  subagents: { label: "Subagents", tools: ["Subagent"] },
  search: { label: "Tool search", tools: ["SearchTools"] },
};

const GROUP_OF = new Map(
  Object.entries(BUILT_IN_GROUPS).flatMap(([id, g]) =>
    g.tools.map((t) => [t, id] as const),
  ),
);

const BUILT_IN: ReadonlySet<string> = new Set([
  ...BUILT_IN_TOOL_NAMES,
  ...GROUP_OF.keys(),
]);

export interface ToolGroup {
  id: string;
  label: string;
  /** The MCP server, for its tools. */
  server?: string;
}

export interface McpToolRef {
  name: string;
  serverName?: string;
}

/** The server of each MCP tool, by the name the model calls it (tools/index.tsx). */
export function mcpServersByTool(
  tools: readonly McpToolRef[],
): Map<string, string> {
  const names = assignMcpToolNames(
    tools.map((t) => ({ serverName: t.serverName ?? "", toolName: t.name })),
    { bare: true, reserved: BUILT_IN },
  );
  const out = new Map<string, string>();
  tools.forEach((t, i) => {
    if (t.serverName) out.set(names[i], t.serverName);
  });
  return out;
}

export function isCliBuiltIn(name: string): boolean {
  return BUILT_IN.has(name);
}

export function toolGroupOf(
  name: string,
  servers: ReadonlyMap<string, string>,
): ToolGroup {
  if (BUILT_IN.has(name)) {
    const id = GROUP_OF.get(name) ?? "other";
    return {
      id: `builtin.${id}`,
      label: BUILT_IN_GROUPS[id]?.label ?? "Other built-in tools",
    };
  }
  const server = servers.get(name);
  return server
    ? { id: `mcp:${server}`, label: `MCP server ${server}`, server }
    : { id: "mcp", label: "MCP tools" };
}
