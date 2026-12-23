import type { ConfigValidationError } from "@continuedev/config-yaml";
import type { MCPServerStatus } from "core";

import { CONFIG_ROUTES } from "./navigation";

/** The most servers the tooltip names before "and N more". */
export const SERVERS_DOWN_NAMES_SHOWN = 3;

/** Down for less than this reads as "just now". */
const JUST_NOW_MS = 60_000;

export interface ServerDown {
  name: string;
  /** Needs the person to sign in, not a server that stopped */
  needsSignIn: boolean;
  /** When it went down; undefined when core has not said */
  since: number | undefined;
}

type StatusLike = Pick<
  MCPServerStatus,
  "name" | "status" | "isProtectedResource" | "statusSince"
>;

/**
 * The servers that are down: connection failed or stopped (`error`). Not one
 * still connecting or signing in (that is on its way), turned off (the person
 * chose that), or never started (nothing has been tried).
 */
export function serversDown(
  statuses: readonly StatusLike[] | undefined,
): ServerDown[] {
  return (statuses ?? [])
    .filter((s) => s.status === "error")
    .map((s) => ({
      name: s.name,
      needsSignIn: s.isProtectedResource === true,
      since: s.statusSince,
    }))
    .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
}

/** "just now", "5 min", "2 h 10 min", "3 days": how long, for a tooltip. */
export function downFor(since: number | undefined, now: number): string {
  if (since === undefined || since > now) return "";
  const ms = now - since;
  if (ms < JUST_NOW_MS) return "just now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const days = Math.floor(h / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export interface ServersDownSummary {
  count: number;
  /** What it says on hover and to a screen reader */
  label: string;
  route: string;
}

/** One server for the tooltip: "Datadog (down 5 min)". */
function describeDown(s: ServerDown, now: number): string {
  if (s.needsSignIn) return `${s.name} (needs sign-in)`;
  const long = downFor(s.since, now);
  if (!long) return `${s.name} (down)`;
  return `${s.name} (down ${long})`;
}

/** The indicator for the servers that are down; undefined when none is. */
export function summarizeServersDown(
  down: readonly ServerDown[],
  now: number,
): ServersDownSummary | undefined {
  if (down.length === 0) return undefined;
  const parts = down
    .slice(0, SERVERS_DOWN_NAMES_SHOWN)
    .map((s) => describeDown(s, now));
  const more = down.length - SERVERS_DOWN_NAMES_SHOWN;
  const list = `${parts.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return {
    count: down.length,
    label: `${down.length === 1 ? "MCP server" : `${down.length} MCP servers`} not connected: ${list}. View MCP servers`,
    route: CONFIG_ROUTES.MCP,
  };
}

/**
 * The config errors without those about a server that is down: the
 * indicator already says so, and the warning triangle is for the rest (a
 * config problem, a missing key, a notice about a server that is running).
 */
export function withoutErrorsOfServersDown(
  errors: readonly ConfigValidationError[] | undefined,
  down: readonly ServerDown[],
): ConfigValidationError[] | undefined {
  if (!errors) return undefined;
  if (down.length === 0) return [...errors];
  const names = new Set(down.map((s) => s.name));
  return errors.filter(
    (e) => !(e.action?.kind === "openMcpServers" && names.has(e.action.server)),
  );
}
