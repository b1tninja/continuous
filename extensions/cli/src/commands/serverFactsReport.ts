import type { ConfigCheck } from "core/llm/configChecks.js";
import { describeServerFacts } from "core/llm/serverFacts.js";
import {
  refreshServerFacts,
  type RefreshTarget,
  type StoredServerFacts,
} from "core/llm/serverFactsStore.js";

import {
  checksForModel,
  isLocalOpenAIModel,
  serverFactsOf,
  type CheckedModel,
} from "../util/serverFactsChecks.js";

import type { ConfiguredModel } from "./facts.js";

/** The config entry's fields the checks read. */
function checked(m: ConfiguredModel): CheckedModel {
  const e = m.entry ?? {};
  const options = e.defaultCompletionOptions as
    { maxTokens?: number; contextLength?: number } | undefined;
  return {
    provider: m.provider,
    model: m.model,
    apiBase: m.apiBase,
    ...(typeof e.contextLength === "number"
      ? { contextLength: e.contextLength }
      : {}),
    ...(Array.isArray(e.capabilities)
      ? { capabilities: e.capabilities as CheckedModel["capabilities"] }
      : {}),
    ...(options ? { defaultCompletionOptions: options } : {}),
  };
}

type RequestOptions = NonNullable<RefreshTarget["requestOptions"]>;

/** The entry's `requestOptions` (CA, proxy, headers), when it has any. */
function requestOptionsOf(m: ConfiguredModel): RequestOptions | undefined {
  const r = m.entry?.requestOptions;
  return r && typeof r === "object" && !Array.isArray(r)
    ? (r as RequestOptions)
    : undefined;
}

/**
 * A key written into the entry as plain text, else the local-server key
 * from the environment. A `${{ secrets.X }}` reference is not resolved here.
 */
function keyOf(m: ConfiguredModel): string | undefined {
  const key = m.entry?.apiKey;
  if (typeof key === "string" && key && !key.includes("${{")) return key;
  return process.env.CONTINUOUS_LOCAL_API_KEY || undefined;
}

/**
 * `--refresh`: ask each local OpenAI-compatible model's server its status
 * endpoints again (GETs only: /v1/models, /props, /v1/status).
 */
export async function refreshConfiguredServers(
  models: ConfiguredModel[],
  file?: string,
): Promise<void> {
  await Promise.all(
    models
      .filter((m) => isLocalOpenAIModel(checked(m)))
      .map((m) =>
        refreshServerFacts(
          {
            apiBase: m.apiBase,
            apiKey: keyOf(m),
            model: m.model,
            // A custom CA, proxy or headers the entry names
            ...(requestOptionsOf(m)
              ? { requestOptions: requestOptionsOf(m) }
              : {}),
          },
          file ? { file } : {},
        ),
      ),
  );
}

export interface ServerSection {
  server?: StoredServerFacts;
  checks: ConfigCheck[];
}

export function serverSection(
  m: ConfiguredModel,
  file?: string,
): ServerSection {
  const model = checked(m);
  return {
    server: serverFactsOf(model, file),
    checks: checksForModel(model, file),
  };
}

/** The lines `continuous facts` prints for the server, if it was ever asked. */
export function formatServerSection(s: ServerSection): string[] {
  if (!s.server) return [];
  const seen = s.server.seenAt.slice(0, 10);
  const kind = s.server.facts.server ? `, ${s.server.facts.server}` : "";
  const lines = [
    `Server ${s.server.endpoint}${kind}, ${s.server.stale ? `not answering; last seen ${seen}` : `seen ${seen}`}:`,
    ...describeServerFacts(s.server.facts).map((l) => `  ${l}`),
  ];
  for (const c of s.checks) lines.push(`  ${c.severity}: ${c.text}`);
  return lines;
}
