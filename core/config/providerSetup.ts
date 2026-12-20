import type { ConfigYaml } from "@continuedev/config-yaml";

import type { JSONModelDescription } from "..";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import * as YAML from "yaml";

import { editConfigFile, getEditableConfigYamlPath } from "../util/paths";
import { isValidSecretName } from "../util/unresolvedSecrets";

import { defaultSecretName } from "./providerSecretName";
import { modelDescriptionToYamlModel } from "./util";

export { defaultSecretName };

/**
 * Setting up a provider from the GUI: one provider connection (provider plus
 * endpoint, region or profile), several models, one place for the key.
 *
 * Nothing here ever returns a key, and a key value never reaches config.yaml
 * unless the user explicitly chose the "inline" storage.
 */

/** Where the key for a connection lives. */
export type KeyStorage = "secure" | "env" | "envVar" | "inline";

/** What tells two endpoints of the same provider apart. */
export interface ProviderConnectionKey {
  apiBase?: string;
  region?: string;
  profile?: string;
}

export interface ProviderSetupModel {
  /** The `name` in config.yaml (shown in the picker). */
  name: string;
  /** The provider's model id. */
  model: string;
}

export interface ProviderSetupConnection {
  provider: string;
  connection: ProviderConnectionKey;
  /**
   * The provider account (providers.yaml) these models use, when they were
   * set up as catalog models (`from:`) or name it with `connection:`.
   * Absent for models with their own provider, apiBase and key.
   */
  account?: string;
  models: ProviderSetupModel[];
  /**
   * Whether a key is set up, never the key itself. "secret" means the entry
   * refers to `${{ secrets.NAME }}`; the name is given in `secretName`.
   */
  key: {
    state: "none" | "inline" | "secret";
    secretName?: string;
    /**
     * Where the secret's value is found on this machine, filled in by core
     * (not by `describeProviderConnections`). Never the value itself.
     */
    storedIn?: { secure: boolean; env: boolean; process?: boolean };
    /**
     * No key is written in the config, and the provider falls back to this
     * environment variable, which is set in the editor's process. Filled in
     * by core; never the value.
     */
    envVar?: string;
  };
  /** 1-based line of the connection's first entry in the config file. */
  line?: number;
  /** Its entries carry AWS access keys (`env.accessKeyId`). Never a value. */
  accessKeys?: boolean;
  /**
   * How the AWS profile of a Bedrock connection signs in, from the key names
   * of its section in ~/.aws/config; filled in by core. Never a value.
   */
  awsProfileKind?: import("./awsProfileKind").AwsProfileKind;
}

export interface ProviderSetupInfo {
  connections: ProviderSetupConnection[];
  secureStorageAvailable: boolean;
  /** Last storage the user chose, or the default for this editor. */
  preferredKeyStorage: "secure" | "env";
  /** False when the selected config is not a local YAML file. */
  editable: boolean;
  /** The file read, as a file URI, for opening it at an entry. */
  configUri?: string;
  /** The file could not be read: what is wrong and where. Never a key. */
  problem?: string;
  /** 1-based line the problem is on, when known. */
  problemLine?: number;
  /** Model entries no connection above describes, with where they are. */
  unlisted?: UnlistedModelEntry[];
}

/** A model entry the Connections card cannot describe as a connection. */
export interface UnlistedModelEntry {
  name: string;
  provider?: string;
  /** 1-based line in the config file. */
  line?: number;
  /** Why it is not a connection row, and what to change. */
  reason: string;
}

export interface SaveProviderModelsRequest {
  provider: string;
  /**
   * The connection after this save; entries are matched by provider and these
   * fields. Without `from`, this is also the connection being edited.
   */
  connection?: ProviderConnectionKey;
  /**
   * Editing a connection's apiBase, region or profile: the connection as it is
   * in config.yaml now. Its entries are changed in place to `connection`
   * (they keep their names, comments and every other field) rather than a new
   * connection being created beside them.
   */
  from?: ProviderConnectionKey;
  /** Models to add. `apiKey` on them is ignored; use `key`. */
  add?: JSONModelDescription[];
  /** Names (as in config.yaml) of models to remove from this connection. */
  remove?: string[];
  /**
   * Context windows the person set in the wizard, by model id. Applied to
   * models added in this save and to models of this connection already in
   * the config. Absent means the published window stays.
   */
  contextWindows?: { model: string; contextLength: number }[];
  key?: {
    storage: KeyStorage;
    /** Required unless storage is "inline". Must be an environment variable name. */
    secretName?: string;
    /** The key. Omit to keep what is stored and only (re)point the entries. */
    value?: string;
  };
  /**
   * Save as a provider account (providers.yaml) with catalog models
   * (models.yaml) and `from:` entries, instead of models that carry their
   * own connection. `name` is the account name to use for a new account.
   */
  account?: { name?: string };
  /**
   * The roles the added models get in the config. Absent writes no `roles`
   * key, which means chat, edit, apply and summarize.
   */
  roles?: string[];
  /**
   * Once saved, the first added model becomes the selected model of these
   * roles (what the "Use for" step showed as "will be").
   */
  selectFor?: SetupSelectRole[];
  /**
   * What the person set under "More". Only the keys given are written (to
   * the account, or to each added model that carries its own connection).
   */
  requestOptions?: SetupRequestOptions;
}

/** The roles the setup flow's "Use for" step offers. */
export const SETUP_SELECT_ROLES = [
  "chat",
  "edit",
  "apply",
  "autocomplete",
] as const;
export type SetupSelectRole = (typeof SETUP_SELECT_ROLES)[number];

/** The request options the setup flow's "More" fold can set. */
export interface SetupRequestOptions {
  /** Seconds for the whole response. */
  timeout?: number;
  /** Seconds to wait for the connection. */
  connectTimeout?: number;
  proxy?: string;
  verifySsl?: boolean;
  useSystemCa?: boolean;
  caBundlePath?: string[];
}

/** `requestOptions` with only the keys the person set, or undefined for none. */
export function setRequestOptions(
  options: SetupRequestOptions | undefined,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options ?? {})) {
    if (value === undefined || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface SaveProviderModelsResult {
  saved: boolean;
  error?: string;
  warning?: string;
  /**
   * The key went to secure storage, and ~/.continuous/.env still has a plaintext
   * copy under this name. The GUI offers to remove it (`config/removeEnvSecret`).
   */
  envShadowedSecret?: string;
}

const SECRET_REFERENCE =
  /^\s*\$\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}\s*$/;

export function secretReference(name: string): string {
  return `\${{ secrets.${name} }}`;
}

type YamlModel = Record<string, any>;

function normalizeBase(apiBase: unknown): string {
  return typeof apiBase === "string" ? apiBase.trim().replace(/\/+$/, "") : "";
}

function connectionKeyOf(entry: YamlModel): string {
  return [
    entry.provider ?? "",
    normalizeBase(entry.apiBase),
    entry.env?.region ?? "",
    entry.env?.profile ?? "",
  ].join("|");
}

function requestConnectionKey(
  provider: string,
  c: ProviderConnectionKey | undefined,
): string {
  return [
    provider,
    normalizeBase(c?.apiBase),
    c?.region ?? "",
    c?.profile ?? "",
  ].join("|");
}

function connectionOf(entry: YamlModel): ProviderConnectionKey {
  const connection: ProviderConnectionKey = {};
  const apiBase = normalizeBase(entry.apiBase);
  if (apiBase) connection.apiBase = apiBase;
  if (entry.env?.region) connection.region = entry.env.region;
  if (entry.env?.profile) connection.profile = entry.env.profile;
  return connection;
}

/** `models:` as a list; anything else (a hand-edit gone wrong) as none. */
const modelEntries = (config: ConfigYaml): YamlModel[] =>
  Array.isArray(config.models) ? (config.models as YamlModel[]) : [];

/** An entry written inline in config.yaml (not a `uses:` block). */
const isInline = (m: any): boolean =>
  !!m && typeof m === "object" && typeof m.provider === "string";

/**
 * Configured models grouped by provider connection. Never includes a key.
 * `lines` holds the 1-based line of each entry of `config.models`.
 */
export function describeProviderConnections(
  config: ConfigYaml,
  lines?: (number | undefined)[],
): ProviderSetupConnection[] {
  const groups = new Map<string, ProviderSetupConnection>();
  const all = modelEntries(config);
  for (let i = 0; i < all.length; i++) {
    const entry = all[i];
    if (!isInline(entry)) continue;
    const id = connectionKeyOf(entry);
    let group = groups.get(id);
    if (!group) {
      group = {
        provider: entry.provider,
        connection: connectionOf(entry),
        models: [],
        key: { state: "none" },
      };
      if (lines?.[i] !== undefined) group.line = lines[i];
      groups.set(id, group);
    }
    group.models.push({ name: entry.name, model: entry.model });
    if (entry.env?.accessKeyId || entry.accessKeyId) group.accessKeys = true;
    if (group.key.state === "none" && typeof entry.apiKey === "string") {
      const ref = SECRET_REFERENCE.exec(entry.apiKey);
      if (ref) group.key = { state: "secret", secretName: ref[1] };
      else if (entry.apiKey.trim() !== "") group.key = { state: "inline" };
    }
  }
  return [...groups.values()];
}

/** Check a request before anything is written. Returns an error message. */
export function validateSaveRequest(
  req: SaveProviderModelsRequest,
): string | undefined {
  if (!req.provider || typeof req.provider !== "string") {
    return "Choose a provider";
  }
  if (req.from && !req.connection) {
    return "Say which endpoint the connection should use";
  }
  const key = req.key;
  if (key) {
    if (key.storage === "inline") {
      if (!key.value) return "Enter the key to store it in config.yaml";
    } else {
      if (!key.secretName || !isValidSecretName(key.secretName)) {
        return "The key name must be a valid environment variable name (letters, digits and underscores, not starting with a digit)";
      }
      if (key.storage !== "envVar" && key.value === "") {
        return "The key is empty";
      }
    }
  }
  for (const model of req.add ?? []) {
    if (model.provider !== req.provider) {
      return `${model.title} belongs to a different provider`;
    }
    if (!model.model || !model.title) return "A model needs a name and an id";
  }
  for (const role of req.selectFor ?? []) {
    if (!(SETUP_SELECT_ROLES as readonly string[]).includes(role)) {
      return `${role} is not a role this setup can choose a model for`;
    }
    if (req.roles && !req.roles.includes(role)) {
      return `The model cannot be chosen for ${role} without that role`;
    }
  }
  for (const key of ["timeout", "connectTimeout"] as const) {
    const seconds = req.requestOptions?.[key];
    if (seconds !== undefined && !(Number.isFinite(seconds) && seconds > 0)) {
      return "A timeout must be a number of seconds above 0";
    }
  }
  return undefined;
}

/** Thrown when an edit cannot be applied; the message is safe to show. */
export class ProviderSetupError extends Error {}

/**
 * Point the entries of the `from` connection at `to`. Only apiBase and
 * env.region / env.profile change, and only when they differ, so a hand-written
 * trailing slash or a comment on an untouched field survives.
 */
function moveConnection(
  models: YamlModel[],
  provider: string,
  from: ProviderConnectionKey,
  to: ProviderConnectionKey | undefined,
): YamlModel[] {
  const fromId = requestConnectionKey(provider, from);
  const toId = requestConnectionKey(provider, to);
  if (fromId === toId) return models;

  if (
    models.some(
      (m) => m && typeof m === "object" && connectionKeyOf(m) === toId,
    )
  ) {
    throw new ProviderSetupError(
      "Another connection to that endpoint already exists. Edit that one instead, or remove its models first.",
    );
  }

  return models.map((m) => {
    if (!m || typeof m !== "object" || connectionKeyOf(m) !== fromId) return m;
    const next: YamlModel = { ...m };

    if (normalizeBase(m.apiBase) !== normalizeBase(to?.apiBase)) {
      if (to?.apiBase) next.apiBase = to.apiBase;
      else delete next.apiBase;
    }

    const env: Record<string, any> = { ...(m.env ?? {}) };
    for (const field of ["region", "profile"] as const) {
      if ((m.env?.[field] ?? "") === (to?.[field] ?? "")) continue;
      if (to?.[field]) env[field] = to[field];
      else delete env[field];
    }
    if (Object.keys(env).length > 0) next.env = env;
    else delete next.env;
    return next;
  });
}

function dedupeName(taken: Set<string>, wanted: string): string {
  if (!taken.has(wanted)) return wanted;
  let n = 1;
  while (taken.has(`${wanted} (${n})`)) n++;
  return `${wanted} (${n})`;
}

/** Drop removed model names from `modeModels`, keeping each mode consistent. */
export function removeFromModeModels(
  config: ConfigYaml,
  names: string[],
): ConfigYaml {
  const modeModels = (config as any).modeModels as
    Record<string, any> | undefined;
  if (!modeModels || names.length === 0) return config;
  const gone = new Set(names);

  const next: Record<string, any> = {};
  for (const [mode, entry] of Object.entries(modeModels)) {
    if (!entry || typeof entry !== "object") {
      next[mode] = entry;
      continue;
    }
    const kept: string[] | undefined = Array.isArray(entry.models)
      ? entry.models.filter((n: string) => !gone.has(n))
      : undefined;
    const updated: Record<string, any> = { ...entry };
    if (kept) {
      if (kept.length > 0) updated.models = kept;
      else delete updated.models;
    }
    if (typeof updated.model === "string" && gone.has(updated.model)) {
      // The default went away: the first model still offered takes over.
      if (kept && kept.length > 0) updated.model = kept[0];
      else delete updated.model;
    }
    if (updated.model === undefined && !(updated.models?.length > 0)) {
      continue; // nothing left to offer for this mode
    }
    next[mode] = updated;
  }

  const result: Record<string, any> = { ...config };
  if (Object.keys(next).length > 0) result.modeModels = next;
  else delete result.modeModels;
  return result as ConfigYaml;
}

/**
 * Apply the setup to a config.yaml object. Entries are matched by provider,
 * model id and connection and merged into, so fields added by hand survive.
 * The key reference or value is written only as the request says.
 */
export function applyProviderModels(
  config: ConfigYaml,
  req: SaveProviderModelsRequest,
): ConfigYaml {
  return applyProviderModelsNamed(config, req).config;
}

/** applyProviderModels, with the names the added models ended up with. */
export function applyProviderModelsNamed(
  config: ConfigYaml,
  req: SaveProviderModelsRequest,
): { config: ConfigYaml; added: string[] } {
  const connectionId = requestConnectionKey(req.provider, req.connection);
  let models: YamlModel[] = [...((config.models ?? []) as YamlModel[])];
  if (req.from) {
    models = moveConnection(models, req.provider, req.from, req.connection);
  }
  const inConnection = (m: YamlModel) =>
    m &&
    typeof m === "object" &&
    typeof m.provider === "string" &&
    connectionKeyOf(m) === connectionId;

  // 1. Removals (by name, only inside this connection).
  const removeNames = new Set(req.remove ?? []);
  const removed: string[] = [];
  let remaining = models.filter((m) => {
    if (inConnection(m) && removeNames.has(m.name)) {
      removed.push(m.name);
      return false;
    }
    return true;
  });

  // 2. The apiKey every entry of the connection should now carry.
  const existingKey = remaining.find(
    (m) => inConnection(m) && typeof m.apiKey === "string" && m.apiKey !== "",
  )?.apiKey as string | undefined;
  let apiKey: string | undefined;
  let rewriteExisting = false;
  if (req.key) {
    apiKey =
      req.key.storage === "inline"
        ? req.key.value
        : secretReference(req.key.secretName!);
    rewriteExisting = true;
  } else {
    // New models of an already set up connection share its key.
    apiKey = existingKey;
  }

  if (rewriteExisting) {
    remaining = remaining.map((m) => (inConnection(m) ? { ...m, apiKey } : m));
  }

  // 3. Additions.
  const taken = new Set(remaining.map((m) => m?.name).filter(Boolean));
  const added: string[] = [];
  const requestOptions = setRequestOptions(req.requestOptions);
  for (const description of req.add ?? []) {
    const incoming = modelDescriptionToYamlModel({
      ...description,
      apiKey: undefined,
    }) as YamlModel;
    const already = remaining.find(
      (m) => inConnection(m) && m.model === incoming.model,
    );
    if (already) {
      added.push(already.name);
      continue; // merged: key handled above
    }
    incoming.name = dedupeName(taken, incoming.name);
    taken.add(incoming.name);
    if (apiKey) incoming.apiKey = apiKey;
    if (req.roles) incoming.roles = [...req.roles];
    if (requestOptions) incoming.requestOptions = requestOptions;
    remaining.push(incoming);
    added.push(incoming.name);
  }

  for (const window of req.contextWindows ?? []) {
    remaining = remaining.map((m) =>
      inConnection(m) && m.model === window.model
        ? { ...m, contextLength: window.contextLength }
        : m,
    );
  }

  const next = { ...config, models: remaining } as ConfigYaml;
  return { config: removeFromModeModels(next, removed), added };
}

/**
 * Write the setup to the selected config (comments and key order are kept).
 * Returns false when it is not a YAML file this can edit.
 */
export function saveProviderModels(req: SaveProviderModelsRequest): boolean {
  return saveProviderModelsNamed(req) !== undefined;
}

/**
 * saveProviderModels, returning the names the added models have in the
 * config; undefined when it is not a YAML file this can edit.
 */
export function saveProviderModelsNamed(
  req: SaveProviderModelsRequest,
): string[] | undefined {
  let added: string[] | undefined;
  const result = editConfigFile(
    (config) => config, // config.json is not edited
    (config) => {
      const applied = applyProviderModelsNamed(config, req);
      added = applied.added;
      return applied.config;
    },
  );
  // A YAML file that cannot be parsed is not "not a YAML config": say what
  if (result && !result.ok) throw new ProviderSetupError(result.error);
  return added;
}

/**
 * Configured models that use a provider account, grouped by account: the
 * config's `from:` entries (through the catalog) and `connection:` entries.
 */
export function describeAccountConnections(
  config: ConfigYaml,
  accounts: YamlModel[],
  catalog: YamlModel[],
  lines?: (number | undefined)[],
): ProviderSetupConnection[] {
  const byAccount = new Map(accounts.map((a) => [a?.name, a]));
  const byModel = new Map(catalog.map((m) => [m?.name, m]));
  const groups = new Map<string, ProviderSetupConnection>();
  const all = modelEntries(config);
  for (let i = 0; i < all.length; i++) {
    const entry = all[i];
    if (!entry || typeof entry !== "object") continue;
    let accountName: string | undefined;
    let modelId: string | undefined;
    let shown: string | undefined;
    if (typeof entry.from === "string") {
      const base = byModel.get(entry.from.split("#")[0]);
      accountName = entry.connection ?? base?.connection;
      modelId = entry.model ?? base?.model;
      shown = entry.name ?? entry.from;
    } else if (typeof entry.connection === "string") {
      accountName = entry.connection;
      modelId = entry.model;
      shown = entry.name;
    }
    const account = accountName ? byAccount.get(accountName) : undefined;
    if (!account || !modelId || !shown) continue;
    let group = groups.get(account.name);
    if (!group) {
      const ref =
        typeof account.apiKey === "string"
          ? SECRET_REFERENCE.exec(account.apiKey)
          : null;
      group = {
        provider: account.provider,
        connection: connectionOf(account),
        account: account.name,
        models: [],
        key: ref
          ? { state: "secret", secretName: ref[1] }
          : typeof account.apiKey === "string" && account.apiKey.trim() !== ""
            ? { state: "inline" }
            : { state: "none" },
      };
      if (lines?.[i] !== undefined) group.line = lines[i];
      groups.set(account.name, group);
    }
    group.models.push({ name: shown, model: modelId });
  }
  return [...groups.values()];
}

function readYamlList(file: string, key: string): YamlModel[] {
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = YAML.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed?.[key]) ? parsed[key] : [];
  } catch {
    return [];
  }
}

/**
 * The model entries that neither `describeProviderConnections` nor
 * `describeAccountConnections` turns into a connection, each with why and
 * what to change, so the Connections card can still show and open them.
 */
export function describeUnlistedEntries(
  config: ConfigYaml,
  accounts: YamlModel[],
  catalog: YamlModel[],
  lines?: (number | undefined)[],
): UnlistedModelEntry[] {
  const byAccount = new Map(accounts.map((a) => [a?.name, a]));
  const byModel = new Map(catalog.map((m) => [m?.name, m]));
  const out: UnlistedModelEntry[] = [];
  const all = modelEntries(config);
  for (let i = 0; i < all.length; i++) {
    const entry = all[i];
    if (isInline(entry)) continue;
    const line = lines?.[i];
    const at = line !== undefined ? { line } : {};
    if (!entry || typeof entry !== "object") {
      out.push({
        name: `Entry ${i + 1}`,
        ...at,
        reason: "This entry is not a model. Remove it or write a model there.",
      });
      continue;
    }
    if (typeof entry.uses === "string") {
      out.push({
        name: entry.uses,
        ...at,
        reason: `Comes from the block ${entry.uses}, so its key and endpoint are set in that block (or its \`with:\` values), not here.`,
      });
      continue;
    }
    if (typeof entry.from === "string") {
      const base = byModel.get(entry.from.split("#")[0]);
      const accountName = entry.connection ?? base?.connection;
      if (!base) {
        out.push({
          name: entry.name ?? entry.from,
          ...at,
          reason: `Uses the catalog model ${entry.from}, which is not in ~/.continuous/models.yaml. Add it there, or give this entry its own provider and model.`,
        });
        continue;
      }
      if (!accountName || !byAccount.get(accountName)) {
        out.push({
          name: entry.name ?? entry.from,
          provider: base.provider,
          ...at,
          reason: accountName
            ? `Uses the provider account ${accountName}, which is not in ~/.continuous/providers.yaml. Add the account under Provider accounts, or change \`connection:\`.`
            : `The catalog model ${entry.from} names no provider account. Set \`connection:\` on it or on this entry.`,
        });
      }
      continue;
    }
    if (typeof entry.connection === "string") {
      if (!byAccount.get(entry.connection) || !entry.model || !entry.name) {
        out.push({
          name: entry.name ?? entry.model ?? `Entry ${i + 1}`,
          ...at,
          reason: byAccount.get(entry.connection)
            ? "Needs both `name` and `model`."
            : `Uses the provider account ${entry.connection}, which is not in ~/.continuous/providers.yaml. Add the account under Provider accounts, or change \`connection:\`.`,
        });
      }
      continue;
    }
    out.push({
      name: entry.name ?? `Entry ${i + 1}`,
      ...at,
      reason: "Has no `provider`, so it cannot be used. Set its provider.",
    });
  }
  return out;
}

/** The 1-based line of each entry of `models:` in a parsed document. */
function modelEntryLines(
  doc: YAML.Document,
  counter: YAML.LineCounter,
): (number | undefined)[] {
  const seq = doc.get("models", true);
  if (!YAML.isSeq(seq)) return [];
  return seq.items.map((item) => {
    const start = (item as { range?: [number, number, number] } | null)
      ?.range?.[0];
    return start === undefined ? undefined : counter.linePos(start).line;
  });
}

export interface ProviderConnectionsRead {
  connections: ProviderSetupConnection[];
  editable: boolean;
  configUri?: string;
  problem?: string;
  problemLine?: number;
  unlisted?: UnlistedModelEntry[];
}

/**
 * The connections in the selected config. `editable` is false only when
 * there is no local YAML file to edit; a file that cannot be read or parsed
 * is reported in `problem`, with the line where known.
 */
export function readProviderConnections(paths?: {
  providers: string;
  models: string;
}): ProviderConnectionsRead {
  const file = getEditableConfigYamlPath();
  if (!file) return { connections: [], editable: false };
  const configUri = pathToFileURL(file).href;
  const name = path.basename(file);
  let source: string;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (e) {
    return {
      connections: [],
      editable: true,
      configUri,
      problem: `Could not read ${name}: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const counter = new YAML.LineCounter();
  const doc = YAML.parseDocument(source, { lineCounter: counter });
  if (doc.errors.length > 0) {
    const first = doc.errors[0];
    const line = first.linePos?.[0]?.line;
    // The parser's message repeats the source; the first line says it all
    const what = first.message.split("\n")[0];
    return {
      connections: [],
      editable: true,
      configUri,
      problem: `${name} cannot be read${line ? ` at line ${line}` : ""}: ${what}. Fix the file, then its providers are listed here again.`,
      ...(line ? { problemLine: line } : {}),
    };
  }
  const parsed = doc.toJS();
  const config = (
    parsed && typeof parsed === "object" ? parsed : {}
  ) as ConfigYaml;
  const lines = modelEntryLines(doc, counter);
  const accounts = paths ? readYamlList(paths.providers, "providers") : [];
  const catalog = paths ? readYamlList(paths.models, "models") : [];
  const unlisted = describeUnlistedEntries(config, accounts, catalog, lines);
  return {
    connections: [
      ...describeProviderConnections(config, lines),
      ...(paths
        ? describeAccountConnections(config, accounts, catalog, lines)
        : []),
    ],
    editable: true,
    configUri,
    ...(unlisted.length > 0 ? { unlisted } : {}),
  };
}

/** Take one provider connection's models out of the selected config. */
export interface RemoveProviderConnectionRequest {
  provider: string;
  connection: ProviderConnectionKey;
  /** The provider account the connection's models use, when they use one. */
  account?: string;
}

export interface RemoveProviderConnectionResult {
  /** Names (as in config.yaml) of the entries taken out. */
  removed: string[];
  error?: string;
}

/**
 * The config without the entries of one connection, as the Providers page
 * lists them: inline entries matched by provider, apiBase, region and
 * profile, or the entries that use `account` (through `from:` and the
 * catalog, or with `connection:`). Nothing else changes: the account in
 * providers.yaml, its catalog models and every stored key stay; modeModels
 * loses the removed names, as when models are unchecked in the setup flow.
 */
export function applyRemoveConnection(
  config: ConfigYaml,
  req: RemoveProviderConnectionRequest,
  catalog: YamlModel[] = [],
): { config: ConfigYaml; removed: string[] } {
  const byModel = new Map(catalog.map((m) => [m?.name, m]));
  const connectionId = requestConnectionKey(req.provider, req.connection);
  const removed: string[] = [];
  const belongs = (m: YamlModel): string | undefined => {
    if (!m || typeof m !== "object") return undefined;
    if (req.account) {
      if (typeof m.from === "string") {
        const base = byModel.get(m.from.split("#")[0]);
        const account = m.connection ?? base?.connection;
        return account === req.account ? (m.name ?? m.from) : undefined;
      }
      return m.connection === req.account ? m.name : undefined;
    }
    return typeof m.provider === "string" && connectionKeyOf(m) === connectionId
      ? m.name
      : undefined;
  };
  const kept = ((config.models ?? []) as YamlModel[]).filter((m) => {
    const name = belongs(m);
    if (name === undefined) return true;
    removed.push(name);
    return false;
  });
  if (removed.length === 0) return { config, removed };
  const next = { ...config, models: kept } as ConfigYaml;
  return { config: removeFromModeModels(next, removed), removed };
}

/**
 * Remove one connection's models from the selected config (comments and key
 * order are kept). Returns undefined when it is not a YAML file this can edit.
 */
export function removeProviderConnection(
  req: RemoveProviderConnectionRequest,
  paths?: { models: string },
): RemoveProviderConnectionResult | undefined {
  const catalog = paths ? readYamlList(paths.models, "models") : [];
  let result: RemoveProviderConnectionResult | undefined;
  const edit = editConfigFile(
    (config) => config, // config.json is not edited
    (config) => {
      const applied = applyRemoveConnection(config, req, catalog);
      result = { removed: applied.removed };
      return applied.config;
    },
  );
  if (edit && !edit.ok) return { removed: [], error: edit.error };
  return result;
}
