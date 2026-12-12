/**
 * The server-facts store: what each local server last said about each model
 * (serverFacts.ts), asked with plain GETs and kept in `server-facts.json` in
 * the user's global folder, owner-only.
 *
 * - Asked at config load and model switch, in the background: nothing waits
 *   for it. Each request has a 3 s limit; the first three run at once. When
 *   none of them names the server, LM Studio's `/api/v1/models` and Ollama's
 *   `/api/version` are asked, then Ollama's `/api/show` for the model.
 * - Only a local address is asked, with the model's own key, at the model's
 *   own origin. Nothing is ever sent but GETs to status endpoints and
 *   Ollama's `/api/show` (a POST naming the model, which reads its manifest):
 *   no prompt, no generation.
 * - Kept per (host:port, model). A server that does not answer keeps the
 *   facts last seen, marked `stale` with their date. A changed build, model
 *   file, window, slot count or template (the fingerprint) replaces them.
 * - Listeners hear of a change only, so a reload that asks again and hears
 *   the same answer does not start another reload.
 *
 * What an entry holds: the endpoint as host and port (no scheme, path, query
 * or user info), the model id, the parsed facts and dates. Never a key, a
 * prompt, a URL with credentials, or a chat template's text.
 */
import fs from "node:fs";
import path from "node:path";
import type { RequestOptions } from "@continuedev/config-types";

import { getContinueGlobalPath } from "../util/paths.js";
import { ensurePrivateDir, writePrivate } from "../util/privateFiles.js";
import { isLocalApiBase, localServerEndpoint } from "./localServers.js";
import { engineOfAnswers } from "./localThinking.js";
import {
  hasServerFacts,
  parseServerFacts,
  type ServerFacts,
  type StatusAnswers,
} from "./serverFacts.js";

export const SERVER_FACTS_FILE = "server-facts.json";
const MAX_ENTRIES = 100;
const MAX_FILE_BYTES = 1024 * 1024;
const TIMEOUT_MS = 3000;

export interface StoredServerFacts {
  /** `host:port` of the server, for the sentences. */
  endpoint: string;
  /**
   * What the facts are kept under: scheme, host, port and path of the
   * address (`http://127.0.0.1:8088/v1`), so two servers behind one host
   * and port at different paths are told apart.
   */
  base: string;
  model: string;
  facts: ServerFacts;
  /** ISO time the server last answered. */
  seenAt: string;
  /** The last refresh had no answer: these are the facts last seen. */
  stale?: boolean;
}

interface FileShape {
  schemaVersion: 1;
  entries: StoredServerFacts[];
}

type FetchFn = typeof fetch;

export function serverFactsPath(): string {
  return path.join(getContinueGlobalPath(), SERVER_FACTS_FILE);
}

/** `127.0.0.1:8088`; undefined for no address, or one carrying user info. */
export function serverEndpoint(
  apiBase: string | undefined,
): string | undefined {
  if (!apiBase) return undefined;
  try {
    const url = new URL(apiBase);
    if (url.username || url.password) return undefined;
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    return `${url.hostname.toLowerCase()}:${port}`;
  } catch {
    return undefined;
  }
}

/**
 * `http://127.0.0.1:8088/v1`: scheme, host, port and path, no trailing
 * slash, query or user info. Undefined for no address, or one carrying
 * user info.
 */
export function serverBase(apiBase: string | undefined): string | undefined {
  const endpoint = serverEndpoint(apiBase);
  if (!endpoint || !apiBase) return undefined;
  const url = new URL(apiBase);
  return `${url.protocol}//${endpoint}${url.pathname.replace(/\/+$/, "")}`;
}

/** Days after which facts are shown but no longer size a request. */
export const SERVER_FACTS_FRESH_DAYS = 7;

/**
 * The facts to size requests with: from the last answer, and recent. Facts
 * from a server that did not answer the last time, or older than
 * `SERVER_FACTS_FRESH_DAYS`, are shown with their date and never lower or
 * set a window.
 */
export function usableServerFacts(
  stored: StoredServerFacts | undefined,
  now: Date = new Date(),
): StoredServerFacts | undefined {
  if (!stored || stored.stale) return undefined;
  const age = now.getTime() - Date.parse(stored.seenAt);
  return Number.isFinite(age) && age <= SERVER_FACTS_FRESH_DAYS * 86_400_000
    ? stored
    : undefined;
}

function isStored(v: unknown): v is StoredServerFacts {
  const e = v as StoredServerFacts;
  return (
    !!e &&
    typeof e.endpoint === "string" &&
    typeof e.base === "string" &&
    typeof e.model === "string" &&
    typeof e.seenAt === "string" &&
    !!e.facts &&
    typeof e.facts === "object" &&
    typeof e.facts.fingerprint === "string"
  );
}

let cache: { file: string; mtimeMs: number; entries: StoredServerFacts[] } = {
  file: "",
  mtimeMs: -1,
  entries: [],
};
/** What this process learned, ahead of the file (and when writing failed). */
const memory = new Map<string, StoredServerFacts>();
const listeners = new Set<(entry: StoredServerFacts) => void>();
const keyOf = (base: string, model: string) => `${base}\n${model}`;

/**
 * The entries of the file; `undefined` when a file is there but cannot be
 * read (too large, not this shape), so it is not written over.
 */
function readEntries(file: string): StoredServerFacts[] | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return [];
  }
  if (cache.file === file && cache.mtimeMs === stat.mtimeMs) {
    return cache.entries;
  }
  if (stat.size > MAX_FILE_BYTES) return undefined;
  let entries: StoredServerFacts[];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as FileShape;
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
      return undefined;
    }
    entries = parsed.entries.filter(isStored);
  } catch {
    return undefined;
  }
  cache = { file, mtimeMs: stat.mtimeMs, entries };
  return entries;
}

/** The facts last seen for a model on a server, or undefined. */
export function storedServerFacts(
  apiBase: string | undefined,
  model: string,
  file = serverFactsPath(),
): StoredServerFacts | undefined {
  const base = serverBase(apiBase);
  if (!base) return undefined;
  const key = keyOf(base, model);
  return (
    memory.get(key) ??
    readEntries(file)?.find((e) => keyOf(e.base, e.model) === key)
  );
}

function save(entry: StoredServerFacts, file: string): void {
  const key = keyOf(entry.base, entry.model);
  memory.set(key, entry);
  try {
    const known = readEntries(file);
    // A file this build cannot read is left as it is
    if (!known) return;
    const others = known.filter((e) => keyOf(e.base, e.model) !== key);
    const entries = [entry, ...others].slice(0, MAX_ENTRIES);
    ensurePrivateDir(path.dirname(file));
    writePrivate(
      file,
      JSON.stringify({ schemaVersion: 1, entries } satisfies FileShape),
    );
  } catch {
    // advisory: the facts stay in memory for this process
  }
}

/** Called when a model's server facts change. Returns the unsubscribe. */
export function onServerFacts(
  listener: (entry: StoredServerFacts) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function getJson(
  url: URL,
  apiKey: string | undefined,
  fetchFn: FetchFn,
  requestOptions?: RequestOptions,
  post?: { method: "POST"; body: string },
): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (post) headers["Content-Type"] = "application/json";
  const init = { ...post, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
  try {
    // requestOptions carries a custom CA, proxy and headers; imported only
    // when needed, as localServers.ts does
    const response = requestOptions
      ? await (
          await import("@continuedev/fetch")
        ).fetchwithRequestOptions(url, init, requestOptions)
      : await fetchFn(url, init);
    if (!response.ok) return undefined;
    const text = await response.text();
    return text.length > MAX_FILE_BYTES ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface RefreshTarget {
  apiBase?: string;
  apiKey?: string;
  model: string;
  requestOptions?: RequestOptions;
}

/**
 * Ask a local server what it says about the model, keep the answer, and tell
 * the listeners when it differs from what was known. Resolves to the stored
 * entry (fresh, or the last seen marked stale), or undefined for a hosted
 * address or a server that never answered. Never throws.
 */
export async function refreshServerFacts(
  target: RefreshTarget,
  deps: { fetchFn?: FetchFn; now?: () => Date; file?: string } = {},
): Promise<StoredServerFacts | undefined> {
  const { apiBase, model } = target;
  const endpoint = serverEndpoint(apiBase);
  const key = serverBase(apiBase);
  if (!apiBase || !endpoint || !key || !isLocalApiBase(apiBase)) {
    return undefined;
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const file = deps.file ?? serverFactsPath();
  const now = deps.now?.() ?? new Date();
  const slashed = apiBase.endsWith("/") ? apiBase : `${apiBase}/`;
  const ask = (url: URL, init?: { method: "POST"; body: string }) =>
    getJson(url, target.apiKey, fetchFn, target.requestOptions, init);
  const [models, props, status] = await Promise.all([
    ask(new URL("models", slashed)),
    ask(localServerEndpoint(apiBase, "props")),
    ask(new URL("status", slashed)),
  ]);
  const answers: StatusAnswers = { models, props, status };
  // Nothing above named the server: LM Studio and Ollama answer at their own
  // paths. At most three more requests, and `/api/show` only of Ollama.
  if (!engineOfAnswers(answers)) {
    const [lmStudioModels, ollamaVersion] = await Promise.all([
      ask(new URL("/api/v1/models", apiBase)),
      ask(new URL("/api/version", apiBase)),
    ]);
    if (lmStudioModels !== undefined) answers.lmStudioModels = lmStudioModels;
    if (ollamaVersion !== undefined) answers.ollamaVersion = ollamaVersion;
    if (engineOfAnswers(answers) === "ollama") {
      // Reads the model's manifest; it does not load or run the model
      const show = await ask(new URL("/api/show", apiBase), {
        method: "POST",
        body: JSON.stringify({ model }),
      });
      if (show !== undefined) answers.ollamaShow = show;
    }
  }
  const before = storedServerFacts(apiBase, model, file);
  if (
    models === undefined &&
    props === undefined &&
    status === undefined &&
    answers.lmStudioModels === undefined &&
    answers.ollamaVersion === undefined
  ) {
    if (!before || before.stale) return before;
    const stale = { ...before, stale: true };
    save(stale, file);
    return stale;
  }
  // The server answered: what it said now replaces what it said before,
  // even when that is nothing (a window it no longer reports is dropped)
  const facts = parseServerFacts(answers, model);
  if (!before && !hasServerFacts(facts)) return undefined;
  const entry: StoredServerFacts = {
    endpoint,
    base: key,
    model,
    facts,
    seenAt: now.toISOString(),
  };
  // Facts too old to size requests count as new when confirmed: a model
  // built while they were aged lacks their window and must be rebuilt
  const changed =
    !before ||
    !usableServerFacts(before, now) ||
    JSON.stringify(before.facts) !== JSON.stringify(facts);
  // The same answer a day later is written too, so freshness holds across
  // processes (cn reads the file)
  const dayOld =
    !!before && now.getTime() - Date.parse(before.seenAt) > 86_400_000;
  if (changed || dayOld) save(entry, file);
  else memory.set(keyOf(key, model), entry);
  if (changed) {
    for (const listener of [...listeners]) {
      try {
        listener(entry);
      } catch {
        // advisory
      }
    }
  }
  return entry;
}

/** For tests. */
export function resetServerFacts(): void {
  memory.clear();
  listeners.clear();
  cache = { file: "", mtimeMs: -1, entries: [] };
}
