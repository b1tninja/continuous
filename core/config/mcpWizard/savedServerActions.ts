import fs from "node:fs";
import path from "node:path";

import { maskCommandForDisplay } from "../../tools/permissions/displayMask";
import { scrubForDisk } from "../../util/secretScan";
import { LEGACY_WORKSPACE_DIR, WORKSPACE_DIR } from "../../util/workspaceDirs";
import { readScopeFilesFromDisk, realPath } from "../projectTrust";
import type { SecretStorageKind } from "../secretStorage";

import { knownFormatSpans, replaceSpans } from "./credentialShapes";
import { type ExportedMcpServer, exportMcpServerJson } from "./exportMcpServer";
import type { McpServerListing } from "./manageMcpServers";
import {
  findPlaintextSecrets,
  type MoveSecretsResult,
  moveServerSecretsToStore,
  type PlaintextSecretSite,
  plaintextSecretValues,
} from "./moveToSecrets";
import type {
  McpFolderTrust,
  McpWizardHost,
  McpWizardTarget,
} from "./protocolHandlers";
import { normalizeUntrustedText } from "./untrustedText";
import {
  HIDDEN_VALUE,
  looksLikeSecretValue,
  referenceIn,
  secretLookingArgs,
} from "./valueHints";

/*
  Two actions on a saved server's card: "Copy as JSON" (MCPW17) and "Move to
  secrets" (MCPW22). Both read the entry from its file here in core. What
  goes back to the page is the export with credentials replaced by
  references, and names of keys and secrets; never a value.
*/

export type McpExportResponse =
  ({ ok: true } & ExportedMcpServer) | { ok: false; error: string };

export interface McpMoveToSecretsRequest {
  target: McpWizardTarget;
  /** Must be exactly `true`: the person confirmed. */
  consent: boolean;
  /** The keys the confirmation named. Nothing is moved when the file now holds others. */
  approved: PlaintextSecretSite[];
}

export type McpMoveToSecretsResponse =
  | {
      ok: true;
      name: string;
      file: string;
      /** The names the credentials are stored under. */
      secretsStored: string[];
      storage: SecretStorageKind;
      /** The folder's MCP files changed, so the folder has to be trusted again. */
      trustAgain?: boolean;
      warnings: string[];
    }
  | {
      ok: false;
      reason:
        | Extract<MoveSecretsResult, { ok: false }>["reason"]
        | "not-found"
        | "no-consent"
        | "untrusted"
        | "read-only";
      error: string;
    };

type Listed = McpServerListing & { folder?: string };
type Refusal = Extract<McpMoveToSecretsResponse, { ok: false }>;

/** What these actions use of the wizard's handlers. */
export interface SavedServerContext {
  host: McpWizardHost;
  findOne: (
    target: McpWizardTarget | undefined,
  ) => Promise<
    | { ok: true; server: Listed; all: Listed[] }
    | { ok: false; reason: "not-found"; error: string }
  >;
  folderTrust: (dir: string) => McpFolderTrust;
  openFolders: () => Promise<string[]>;
  scrub: <T>(value: T, secrets: string[]) => T;
}

const refuse = (reason: Refusal["reason"], error: string): Refusal => ({
  ok: false,
  reason,
  error,
});

/** A target as the page sent it, with only the fields core reads. */
function targetOf(t: unknown): McpWizardTarget | undefined {
  const raw = (t ?? {}) as Partial<McpWizardTarget>;
  if (typeof raw.name !== "string" || !raw.name) return undefined;
  if (raw.scope !== "user" && raw.scope !== "project") return undefined;
  return {
    name: raw.name,
    scope: raw.scope,
    ...(typeof raw.folder === "string" && raw.folder
      ? { folder: raw.folder }
      : {}),
  };
}

export async function exportSavedServer(
  ctx: SavedServerContext,
  target: unknown,
): Promise<McpExportResponse> {
  const found = await ctx.findOne(targetOf(target));
  if (!found.ok) return { ok: false, error: found.error };
  const { entry } = found.server;
  if (typeof entry.command !== "string" && typeof entry.url !== "string") {
    return {
      ok: false,
      error: `${found.server.name} has neither a command nor a URL in its file, so there is nothing to copy.`,
    };
  }
  const exported = exportMcpServerJson(entry);
  return { ok: true, ...exported, omitted: exported.omitted.map(shownKey) };
}

// ---- whether a server's credentials may be moved ----

function inside(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

const samePath = (a: string, b: string) =>
  path.relative(path.resolve(a), path.resolve(b)) === "";

/** The open folder whose config folder holds `file`, when it is not the person's own. */
function workspaceOf(
  file: string,
  host: McpWizardHost,
  folders: string[],
): string | undefined {
  if (inside(file, host.continueDir())) return undefined;
  return folders.find((dir) => inside(file, dir));
}

function writable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isLink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return true;
  }
}

/** Why a file that came with a folder is not written here. */
function workspaceRefusal(
  ctx: SavedServerContext,
  server: Listed,
  dir: string,
): Refusal | undefined {
  const readOnly = (why: string) =>
    refuse("read-only", `Nothing was moved: ${why}`);
  if (inside(server.file, path.join(dir, LEGACY_WORKSPACE_DIR))) {
    return readOnly(
      `${server.file} is in a legacy ${LEGACY_WORKSPACE_DIR} folder, which this page does not change.`,
    );
  }
  const linked =
    isLink(server.file) ||
    isLink(path.join(dir, WORKSPACE_DIR)) ||
    !inside(realPath(server.file), realPath(dir));
  if (linked) {
    return readOnly(
      `${server.file} is reached through a link, so this page does not change it.`,
    );
  }
  if (server.scope !== "project") return undefined;
  // Only a file the folder's trust covers, and only while it is trusted
  const covered = readScopeFilesFromDisk(dir, "mcp").some((f) =>
    samePath(f.path, server.file),
  );
  if (!covered || ctx.folderTrust(dir) !== "trusted") {
    return refuse(
      "untrusted",
      "Nothing was moved: this folder's MCP servers are not trusted. Trust the folder first.",
    );
  }
  return undefined;
}

function refusalFor(
  ctx: SavedServerContext,
  server: Listed,
  folders: string[],
): Refusal | undefined {
  const { host } = ctx;
  const readOnly = (why: string) =>
    refuse("read-only", `Nothing was moved: ${why}`);
  if (!/\.ya?ml$/i.test(server.file)) {
    return readOnly(`${server.file} is not a YAML file this page changes.`);
  }
  if (
    server.scope === "user" &&
    host.configEditable?.() === false &&
    samePath(server.file, host.configPath())
  ) {
    return readOnly(
      "the selected config is not a local file this page changes.",
    );
  }
  const dir =
    server.scope === "project"
      ? server.folder
      : workspaceOf(server.file, host, folders);
  if (server.scope === "project" && !dir) {
    return refuse("untrusted", "Nothing was moved: its folder is not open.");
  }
  const fromFolder = dir ? workspaceRefusal(ctx, server, dir) : undefined;
  if (fromFolder) return fromFolder;
  if (!writable(server.file)) {
    return readOnly(`${server.file} is read-only on disk.`);
  }
  return undefined;
}

// ---- names for the page ----

/** The credentials written in an entry, to keep them out of an error message. */
function valuesIn(entry: Record<string, unknown>): string[] {
  const rec = (v: unknown) =>
    v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const named = Object.entries({
    ...rec(entry.env),
    ...rec(rec(entry.requestOptions).headers),
  })
    .filter(([k, v]) => typeof v === "string" && looksLikeSecretValue(k, v))
    .map(([, v]) => v);
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  const broad = [
    ...named,
    ...secretLookingArgs(args).map((i) => args[i]),
    entry.apiKey,
    rec(entry.oauth).clientSecret,
  ]
    .filter((v): v is string => typeof v === "string" && !referenceIn(v))
    .flatMap((v) => [v, v.replace(/^(?:Bearer|Basic|Token)\s+/i, "")]);
  return [...broad, ...plaintextSecretValues(entry)];
}

const shownKey = (key: string) =>
  normalizeUntrustedText(
    maskCommandForDisplay(
      replaceSpans(key, knownFormatSpans(key), () => HIDDEN_VALUE),
    ),
    80,
  ).text || "?";

/** The keys "Move to secrets" would move, as the page shows them. */
function sitesOf(entry: Record<string, unknown>): PlaintextSecretSite[] {
  try {
    return findPlaintextSecrets(entry).map(({ where, key }) => ({
      where,
      key: shownKey(key),
    }));
  } catch {
    return [];
  }
}

/**
 * For `mcp/list`: the keys to offer "Move to secrets" for, per server. Empty
 * when there is nothing to move or the server's file may not be changed.
 */
export function movableSecrets(
  ctx: SavedServerContext,
  folders: string[],
): (server: Listed) => PlaintextSecretSite[] {
  const trust = new Map<string, McpFolderTrust>();
  const cached: SavedServerContext = {
    ...ctx,
    folderTrust: (dir) => {
      if (!trust.has(dir)) trust.set(dir, ctx.folderTrust(dir));
      return trust.get(dir)!;
    },
  };
  return (server) => {
    const sites = sitesOf(server.entry);
    if (!sites.length) return [];
    return refusalFor(cached, server, folders) ? [] : sites;
  };
}

const siteKeys = (sites: unknown): string[] | undefined =>
  Array.isArray(sites)
    ? sites
        .map((s) => JSON.stringify([String(s?.where), String(s?.key)]))
        .sort()
    : undefined;

// ---- the move ----

async function moveNow(
  ctx: SavedServerContext,
  req: McpMoveToSecretsRequest | undefined,
): Promise<McpMoveToSecretsResponse> {
  if (req?.consent !== true) {
    return refuse(
      "no-consent",
      "Nothing was moved: moving credentials to secrets needs your go-ahead.",
    );
  }
  const found = await ctx.findOne(targetOf(req.target));
  if (!found.ok) return found;
  const { server, all } = found;
  const refusal = refusalFor(ctx, server, await ctx.openFolders());
  if (refusal) return refusal;

  const sites = sitesOf(server.entry);
  if (!sites.length) {
    return refuse(
      "nothing",
      `${server.name} has no credential written in its file.`,
    );
  }
  if (
    JSON.stringify(siteKeys(req.approved)) !== JSON.stringify(siteKeys(sites))
  ) {
    return refuse(
      "changed",
      `Nothing was moved: the credentials in ${server.name}'s file changed since you were asked. Look again and confirm.`,
    );
  }

  const { host } = ctx;
  const storage = await host.secretStorage();
  const r = await moveServerSecretsToStore(
    server,
    { ide: host.ide, storage, continueDir: host.continueDir() },
    all.flatMap((s) => s.secrets),
  );
  if (!r.ok) {
    const error = scrubForDisk(
      maskCommandForDisplay(ctx.scrub(r.error, valuesIn(server.entry))),
    );
    return refuse(r.reason, error);
  }
  await host.reload("MCP server credentials moved (mcp/moveToSecrets message)");
  const trustAgain =
    server.scope === "project" &&
    !!server.folder &&
    ctx.folderTrust(server.folder) !== "trusted";
  return {
    ok: true,
    name: server.name,
    file: r.file,
    secretsStored: r.secretsStored,
    storage,
    ...(trustAgain ? { trustAgain: true } : {}),
    warnings: [
      ...(r.residue
        ? [
            `${r.file} still holds a moved credential in another place, such as another entry or a comment.`,
          ]
        : []),
      ...(r.backup
        ? [`An older backup, ${r.backup}, still holds a moved credential.`]
        : []),
    ],
  };
}

/** "Move to secrets", one request at a time so two never pick the same secret name. */
export function secretsMover(
  ctx: SavedServerContext,
): (
  req: McpMoveToSecretsRequest | undefined,
) => Promise<McpMoveToSecretsResponse> {
  let last: Promise<unknown> = Promise.resolve();
  return (req) => {
    const next = last.then(() => moveNow(ctx, req));
    last = next.catch(() => undefined);
    return next;
  };
}
