import * as fs from "node:fs";
import * as path from "node:path";

import { getContinueGlobalPath } from "core/util/paths.js";
import * as YAML from "yaml";

/** What `test-connection` needs from one `models:` entry of config.yaml. */
export interface ConfiguredConnection {
  provider: string;
  model: string;
  apiBase?: string;
  /** The environment variable the key is read from, when the config names one. */
  apiKeyEnv?: string;
  /** A key written into the config itself. */
  apiKey?: string;
}

const SECRET_REF =
  /^\s*\$\{\{\s*(?:secrets|inputs)\.([A-Za-z0-9_.-]+)\s*\}\}\s*$/;
const ENV_REF = /^\s*\$\{([A-Z_][A-Z0-9_]*)\}\s*$/i;

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/**
 * Find the model the person means in a parsed config.yaml: its `name`, else its
 * `model` id. Returns undefined when nothing matches or the entry has no provider.
 */
export function findConfiguredConnection(
  config: unknown,
  wanted: string,
): ConfiguredConnection | undefined {
  const models = (config as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return undefined;
  const entries = models.filter(
    (m): m is Record<string, unknown> => !!m && typeof m === "object",
  );
  const hit =
    entries.find((m) => asString(m.name) === wanted) ??
    entries.find((m) => asString(m.model) === wanted);
  const provider = asString(hit?.provider);
  if (!hit || !provider) return undefined;
  const out: ConfiguredConnection = {
    provider,
    model: asString(hit.model) ?? wanted,
    apiBase: asString(hit.apiBase),
  };
  const key = asString(hit.apiKey);
  if (key) {
    const ref = SECRET_REF.exec(key) ?? ENV_REF.exec(key);
    if (ref) out.apiKeyEnv = ref[1];
    else out.apiKey = key;
  }
  return out;
}

/** The user-level config.yaml, or undefined when it is missing or unreadable. */
export function readUserConfig(
  file = path.join(getContinueGlobalPath(), "config.yaml"),
): unknown {
  try {
    return fs.existsSync(file)
      ? YAML.parse(fs.readFileSync(file, "utf8"))
      : undefined;
  } catch {
    return undefined;
  }
}
