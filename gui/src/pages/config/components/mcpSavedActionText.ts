import type { MCPServerStatus } from "core";
import type { PlaintextSecretSite } from "core/config/mcpWizard/editMcpServers";
import type {
  McpWizardListing,
  McpWizardScopesResponse,
} from "core/config/mcpWizard/protocolHandlers";
import type {
  McpExportResponse,
  McpMoveToSecretsResponse,
} from "core/config/mcpWizard/savedServerActions";
import { secretPlace } from "../../../components/McpServerDialog/mcpDialogForm";

/*
  The words of "Copy as JSON" (MCPW17) and "Move to secrets" (MCPW22) on a
  saved server's card. Core builds the export and moves the credentials; the
  page only ever holds names.
*/

/** A path or file URI reduced to what two spellings of one file share. */
function pathKey(p: string): string {
  let s = p;
  try {
    s = decodeURIComponent(p);
  } catch {
    // keep it as it is
  }
  return s
    .replace(/^file:\/\/\/?/i, "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

/**
 * Whether `saved` is the entry this server was loaded from. The list matches
 * a lone entry by name, which can pair a server from a file this page does
 * not write with another file's entry.
 */
export function isSameSource(
  server: Pick<MCPServerStatus, "sourceFile">,
  saved: McpWizardListing,
  scopes: McpWizardScopesResponse | undefined,
): boolean {
  const from = server.sourceFile || scopes?.user.file;
  return !from || pathKey(from) === pathKey(saved.file);
}

/** The keys "Move to secrets" offers for this card; none hides the action. */
export function secretsToMove(
  server: Pick<MCPServerStatus, "sourceFile" | "projectTrust">,
  saved: McpWizardListing | undefined,
  scopes: McpWizardScopesResponse | undefined,
): PlaintextSecretSite[] {
  if (!saved?.plaintextSecrets?.length) return [];
  if (server.projectTrust === "required") return [];
  if (!isSameSource(server, saved, scopes)) return [];
  if (saved.scope === "project") {
    const folder = scopes?.folders.find((f) => f.dir === saved.folder);
    if (folder?.trust !== "trusted") return [];
  }
  return saved.plaintextSecrets;
}

export function secretSiteLabel({ where, key }: PlaintextSecretSite): string {
  switch (where) {
    case "env":
      return `${key} (environment variable)`;
    case "headers":
      return `${key} (header)`;
    case "args": {
      const at = /^arg(\d+)$/.exec(key);
      return at ? `argument ${at[1]}` : `${key} (argument)`;
    }
    case "url":
      if (key === "PASSWORD") return "the password in the address";
      if (key === "TOKEN") return "a token in the address";
      return `${key} (in the address)`;
    case "apiKey":
      return "apiKey";
    case "oauth":
      return "oauth.clientSecret";
    default:
      return key;
  }
}

const credentials = (n: number) =>
  n === 1 ? "1 credential" : `${n} credentials`;

/** The line on the card that points to the action in its menu. */
export function plaintextHint(count: number): string {
  return `${credentials(count)} in plain text in its file. Use Move to secrets… in the menu.`;
}

export function moveSecretsQuestion(
  saved: McpWizardListing,
  sites: PlaintextSecretSite[],
  scopes: McpWizardScopesResponse | undefined,
): string {
  const one = sites.length === 1;
  const parts = [
    `${credentials(sites.length)} of ${saved.name} will be stored in ${secretPlace(scopes)}:`,
    sites.map(secretSiteLabel).join("\n"),
    `In ${saved.file}, ${one ? "it is" : "each is"} replaced by a \${{ secrets.NAME }} reference. The server gets the same ${one ? "value" : "values"} as before.`,
  ];
  if (sites.some((s) => s.where === "url")) {
    parts.push(
      "A key in the address is still sent in the address, where proxies and server logs can record it. If the server accepts the key in a header or offers sign-in, use that.",
    );
  }
  if (saved.scope === "project") {
    parts.push(
      `This changes a file in the workspace. The editor will ask you to trust this folder's MCP servers again, and other people who use this file will need to set ${one ? "the secret" : "these secrets"} themselves. A value that was already committed stays in the repository's history, so replace it with a new one from its provider.`,
    );
  }
  return parts.join("\n\n");
}

export function moveSecretsResult(
  r: Extract<McpMoveToSecretsResponse, { ok: true }>,
  scopes: McpWizardScopesResponse | undefined,
  scope?: McpWizardListing["scope"],
): string {
  const place =
    r.storage === "secure"
      ? "the editor's secure storage"
      : (scopes?.secretStore.envFile ?? "~/.continuous/.env");
  return [
    `Moved ${credentials(r.secretsStored.length)} of ${r.name} to ${place}: ${r.secretsStored.join(", ")}.`,
    `${r.file} now refers to ${r.secretsStored.length === 1 ? "it" : "them"} by name.`,
    r.trustAgain
      ? "Trust this folder's configuration again to start its servers: the editor asks because the file changed."
      : "",
    ...r.warnings,
    scope === "project" || r.warnings.length
      ? r.secretsStored.length === 1
        ? "If others could read this credential before, rotate it with its provider."
        : "If others could read these credentials before, rotate them with their providers."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function copiedJsonText(
  name: string,
  r: Extract<McpExportResponse, { ok: true }>,
): string {
  const n = r.replaced.length;
  const vars = r.variables?.length ? r.variables : r.replaced;
  return [
    `Copied ${name} as JSON.`,
    n
      ? `${credentials(n)} written in its file ${n === 1 ? "was" : "were"} replaced by ${n === 1 ? "a variable" : "variables"}.`
      : "",
    vars.length
      ? `Whoever uses the copy supplies ${vars.length === 1 ? "this variable" : "these variables"}: ${vars.join(", ")}.`
      : "",
    r.omitted?.length ? `Left out: ${r.omitted.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
