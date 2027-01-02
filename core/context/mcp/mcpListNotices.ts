/**
 * What the person is told when a server changes its prompt or resource list
 * mid-session. The server card renders these notices as HTML and the names in
 * them are the server's own, so names are normalised, escaped and capped.
 */
import { normalizeUntrustedText } from "../../config/mcpWizard/untrustedText";
import { canonicalJson, suspiciousPromptDefinitions } from "./toolPinning";

const MAX_NAMES = 10;
const NAME_CAP = 64;

function safeName(raw: string): string {
  return normalizeUntrustedText(raw, NAME_CAP)
    .text.replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function nameList(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES).map(safeName).join(", ");
  const rest = names.length - MAX_NAMES;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/**
 * One notice naming what was added, changed and removed between two listings,
 * or undefined when the definitions are the same.
 */
export function listChangeNotice<T>(
  server: string,
  kind: string,
  before: readonly T[],
  after: readonly T[],
  keyOf: (item: T) => string,
): string | undefined {
  const old = new Map(before.map((i) => [keyOf(i), canonicalJson(i)]));
  const now = new Map(after.map((i) => [keyOf(i), canonicalJson(i)]));
  const added = [...now.keys()].filter((k) => !old.has(k));
  const changed = [...now.keys()].filter(
    (k) => old.has(k) && old.get(k) !== now.get(k),
  );
  const removed = [...old.keys()].filter((k) => !now.has(k));
  const parts = [
    ...(added.length ? [`added: ${nameList(added)}`] : []),
    ...(changed.length ? [`changed: ${nameList(changed)}`] : []),
    ...(removed.length ? [`removed: ${nameList(removed)}`] : []),
  ];
  if (!parts.length) return undefined;
  return `MCP server ${safeName(server)} changed its ${kind} list while connected. ${parts.join(". ")}.`;
}

/** Whether two listings hold the same tool definitions, in whatever order. */
export function sameToolDefinitions(
  before: readonly { name: string }[],
  after: readonly { name: string }[],
): boolean {
  if (before.length !== after.length) return false;
  const old = new Map(before.map((t) => [t.name, canonicalJson(t)]));
  return after.every((t) => old.get(t.name) === canonicalJson(t));
}

/**
 * A warning naming the prompts whose listed definition reads like instructions
 * to the model, or undefined. A hint for the person, not a verdict: nothing is
 * hidden, and the text a prompt returns when it is fetched is not checked here.
 */
export function suspiciousPromptNotice(
  server: string,
  prompts: Parameters<typeof suspiciousPromptDefinitions>[0],
): string | undefined {
  const names = [
    ...new Set(suspiciousPromptDefinitions(prompts).map((f) => f.name)),
  ];
  if (!names.length) return undefined;
  return `Check these prompts from MCP server ${safeName(server)} before running them, their definitions contain wording that looks like instructions to the model: ${nameList(names)}.`;
}
