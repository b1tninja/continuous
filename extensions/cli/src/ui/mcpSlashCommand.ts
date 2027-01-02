import type { StdioLogView } from "core/context/mcp/stdioLog.js";

import type { MCPService } from "../services/MCPService.js";
import type { MCPConnectionInfo } from "../services/types.js";

import type { SlashCommandResult } from "./hooks/useChat.types.js";
import { mcpStatusText } from "./mcpDetailsText.js";

/** How much of a server's log `/mcp log` prints: it lands in the transcript. */
export const MCP_LOG_TAIL_LINES = 40;
export const MCP_LOG_TAIL_CHARS = 6000;

type Mcp = Partial<MCPService> | null | undefined;

const connectionsOf = (mcp: Mcp): MCPConnectionInfo[] =>
  mcp?.getState?.().connections ?? [];

const isLocal = (conn: MCPConnectionInfo) => "command" in conn.config;

/** The server of that name; case is ignored when only one fits. */
function findServer(
  connections: MCPConnectionInfo[],
  name: string,
): MCPConnectionInfo | undefined {
  const exact = connections.find((c) => c.config.name === name);
  if (exact) return exact;
  const loose = connections.filter(
    (c) => c.config.name.toLowerCase() === name.toLowerCase(),
  );
  return loose.length === 1 ? loose[0] : undefined;
}

/** The most lines `/mcp log <server> <lines>` prints. */
export const MCP_LOG_MAX_LINES = 200;

/** The newest whole lines that fit. The newest line is always there. */
function tailOf(lines: string[], most: number): string[] {
  const room = (MCP_LOG_TAIL_CHARS * most) / MCP_LOG_TAIL_LINES;
  const tail: string[] = [];
  let chars = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    chars += lines[i].length + 1;
    const full = tail.length >= most || chars > room;
    if (full && tail.length > 0) break;
    tail.push(lines[i]);
  }
  return tail.reverse();
}

/** The end of one server's log, which was masked before it was cut. */
export function mcpLogTail(
  name: string,
  log: StdioLogView,
  most = MCP_LOG_TAIL_LINES,
): string {
  if (!log.text.trim()) {
    return `${name} has written nothing to its error output since it started.`;
  }
  const lines = log.text.trimEnd().split("\n");
  const tail = tailOf(lines, most);
  const cut = log.truncated || tail.length < lines.length;
  const count = `${tail.length} line${tail.length === 1 ? "" : "s"}`;
  const ask = Math.min(Math.max(lines.length, most * 2), MCP_LOG_MAX_LINES);
  const more =
    tail.length < lines.length && tailOf(lines, ask).length > tail.length
      ? `; /mcp log ${name} ${ask} shows more`
      : "";
  return [
    cut
      ? `${name}: the end of its output (${count}${more})`
      : `${name}: its output since it started (${count})`,
    ...tail,
  ].join("\n");
}

/** The name and the number of lines asked for. A name may end in a number. */
function logArgs(
  connections: MCPConnectionInfo[],
  args: string[],
): { name: string; most?: number } {
  const words = args.filter(Boolean);
  const name = words.join(" ");
  const last = words.at(-1) ?? "";
  if (
    words.length < 2 ||
    !/^\d+$/.test(last) ||
    findServer(connections, name)
  ) {
    return { name };
  }
  return {
    name: words.slice(0, -1).join(" "),
    most: Math.min(Math.max(1, Number(last)), MCP_LOG_MAX_LINES),
  };
}

/** `/mcp log <server> [lines]`. A name may hold spaces. */
export function mcpLogText(mcp: Mcp, args: string[]): string {
  const { name, most } = logArgs(connectionsOf(mcp), args);
  return mcpServerLogText(mcp, name, most);
}

export function mcpServerLogText(
  mcp: Mcp,
  name: string,
  most?: number,
): string {
  const connections = connectionsOf(mcp);
  if (!connections.length) return "No MCP servers configured.";
  const local = connections.filter(isLocal);
  const names = (local.length ? local : connections)
    .map((c) => c.config.name)
    .join(", ");
  const conn = name
    ? findServer(connections, name)
    : local.length === 1
      ? local[0]
      : undefined;
  if (!conn) {
    return name
      ? `No MCP server named ${name}. Servers: ${names}`
      : `Usage: /mcp log <server>. Servers: ${names}`;
  }
  const server = conn.config.name;
  const log = mcp?.getServerLog?.(server);
  if (log) return mcpLogTail(server, log, most);
  return isLocal(conn)
    ? `${server} was not started, so it has no log. /mcp status says why.`
    : `${server} is reached over the network and has no log. Only servers that run on this computer have one.`;
}

function pendingText(mcp: Mcp): string {
  const pending = mcp?.listPendingApproval?.() ?? [];
  if (!pending.length) return "No MCP tool is waiting for approval.";
  const lines = pending.map(
    (p) =>
      `  ${p.server}/${p.tool}${p.kind === "changed" ? " (changed)" : ""}${p.description ? `: ${p.description.slice(0, 160)}` : ""}`,
  );
  return [
    "Not offered to the model until you approve them:",
    ...lines,
    "Approve with /mcp approve <server> [tool...]",
  ].join("\n");
}

async function approveText(
  mcp: MCPService | null | undefined,
  server: string | undefined,
  tools: string[],
): Promise<string> {
  if (!server || !mcp) return "Usage: /mcp approve <server> [tool...]";
  try {
    const pinned = await mcp.approveTools(
      server,
      tools.length && tools[0] !== "all" ? tools : "all",
    );
    if (!pinned.length) return `Nothing to approve on ${server}.`;
    return `Approved ${pinned.join(", ")} on ${server}. ${pinned.length === 1 ? "It is" : "They are"} offered from the next request, or when the prompt cache goes cold (see /tools).`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * `/mcp` opens the server list; `/mcp status` prints every server's state
 * and counts (the same as the editor's Details); `/mcp log <server>` prints
 * the masked end of what a local server wrote; `/mcp pending` lists the tools
 * waiting for approval (TR4) with their descriptions; `/mcp approve <server>
 * [tool...]` approves them (all of the server's when no tool is named). An
 * approval is a tool list change: it waits for the prompt cache to cool like
 * any other (`/tools`).
 */
export async function handleMcpCommand(
  args: string[],
  mcp: MCPService | null | undefined,
): Promise<SlashCommandResult> {
  const [sub, ...rest] = args;
  if (!sub) return { openMcpSelector: true };
  switch (sub) {
    case "status":
      return { output: mcpStatusText(connectionsOf(mcp)) };
    case "log":
      return { output: mcpLogText(mcp, rest) };
    case "pending":
      return { output: pendingText(mcp) };
    case "approve":
      return { output: await approveText(mcp, rest[0], rest.slice(1)) };
    default:
      return {
        output: `Unknown /mcp option "${sub}"; use /mcp, /mcp status, /mcp log <server>, /mcp pending or /mcp approve <server> [tool...]`,
      };
  }
}
