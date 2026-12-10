/**
 * The server-facts store: what each local server last said about each model
 * (serverFacts.ts), asked with plain GETs and kept in `server-facts.json` in
 * the user's global folder, owner-only.
 *
 * - Asked at config load and model switch, in the background: nothing waits
 *   for it. Each GET has a 3 s limit; the three run at once.
 * - Only a local address is asked, with the model's own key, at the model's
 *   own origin. Nothing is ever sent but GETs to status endpoints: no prompt,
 *   no generation.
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
  /** `host:port` of the server. */
  endpoint: string;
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

function isStored(v: unknown): v is StoredServerFacts {
  const e = v as StoredServerFacts;
  return (
    !!e &&
    typeof e.endpoint === "string" &&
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
const keyOf = (endpoint: string, model: string) => `${endpoint}\n${model}`;

function readEntries(file: string): StoredServerFacts[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return [];
  }
  if (cache.file === file && cache.mtimeMs === stat.mtimeMs) {
    return cache.entries;
  }
  let entries: StoredServerFacts[] = [];
  if (stat.size <= MAX_FILE_BYTES) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as FileShape;
      if (parsed?.schemaVersion === 1 && Array.isArray(parsed.entries)) {
        entries = parsed.entries.filter(isStored);
      }
    } catch {
      entries = [];
    }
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
  const endpoint = serverEndpoint(apiBase);
  if (!endpoint) return undefined;
  const key = keyOf(endpoint, model);
  return (
    memory.get(key) ??
    readEntries(file).find((e) => keyOf(e.endpoint, e.model) === key)
  );
}

function save(entry: StoredServerFacts, file: string): void {
  const key = keyOf(entry.endpoint, entry.model);
  memory.set(key, entry);
  try {
    const others = readEntries(file).filter(
      (e) => keyOf(e.endpoint, e.model) !== key,
    );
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
): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const init = { headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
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
  if (!apiBase || !endpoint || !isLocalApiBase(apiBase)) return undefined;
  const fetchFn = deps.fetchFn ?? fetch;
  const file = deps.file ?? serverFactsPath();
  const base = apiBase.endsWith("/") ? apiBase : `${apiBase}/`;
  const ask = (url: URL) =>
    getJson(url, target.apiKey, fetchFn, target.requestOptions);
  const [models, props, status] = await Promise.all([
    ask(new URL("models", base)),
    ask(localServerEndpoint(apiBase, "props")),
    ask(new URL("status", base)),
  ]);
  const before = storedServerFacts(apiBase, model, file);
  const answers: StatusAnswers = { models, props, status };
  if (models === undefined && props === undefined && status === undefined) {
    if (!before || before.stale) return before;
    const stale = { ...before, stale: true };
    save(stale, file);
    return stale;
  }
  const facts = parseServerFacts(answers, model);
  if (!hasServerFacts(facts)) return before;
  const entry: StoredServerFacts = {
    endpoint,
    model,
    facts,
    seenAt: (deps.now?.() ?? new Date()).toISOString(),
  };
  const changed =
    !before ||
    before.stale ||
    JSON.stringify(before.facts) !== JSON.stringify(facts);
  if (changed) {
    save(entry, file);
    for (const listener of [...listeners]) {
      try {
        listener(entry);
      } catch {
        // advisory
      }
    }
  } else {
    memory.set(keyOf(endpoint, model), entry);
  }
  return entry;
}

/** For tests. */
export function resetServerFacts(): void {
  memory.clear();
  listeners.clear();
  cache = { file: "", mtimeMs: -1, entries: [] };
}
