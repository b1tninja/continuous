import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import dotenv from "dotenv";

import type { InternalStdioMcpOptions } from "../..";

/**
 * The environment a local MCP server is started with, apart from PATH and the
 * system certificate store, which MCPConnection adds. A later source wins:
 * the few common user variables, the editor variables named in
 * `envPassthrough`, the `envFile`, then `env`. The variables a CA bundle sets
 * fill only the names none of those gave.
 */

/** What a CA bundle is put in: OpenSSL and Python, requests, Node, curl. */
export const CA_BUNDLE_VARS = [
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "NODE_EXTRA_CA_CERTS",
  "CURL_CA_BUNDLE",
] as const;

/** A variable of `source` by name; names ignore case on Windows. */
function lookup(
  source: NodeJS.ProcessEnv,
  name: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== "win32") return source[name];
  const wanted = name.toLowerCase();
  const key = Object.keys(source).find((k) => k.toLowerCase() === wanted);
  return key === undefined ? undefined : source[key];
}

function readEnvFile(
  file: string,
  cwd: string | undefined,
): Record<string, string> {
  const full = isAbsolute(file) ? file : resolve(cwd ?? process.cwd(), file);
  try {
    return dotenv.parse(readFileSync(full));
  } catch {
    // The path is said, the content never is
    throw new Error(
      `The environment file of this server cannot be read: ${full}`,
    );
  }
}

export function stdioServerEnv(
  options: Pick<
    InternalStdioMcpOptions,
    "env" | "envFile" | "envPassthrough" | "requestOptions"
  >,
  context: {
    cwd?: string;
    commonNames: readonly string[];
    source?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
  },
): Record<string, string> {
  const source = context.source ?? process.env;
  const platform = context.platform ?? process.platform;
  const out: Record<string, string> = {};
  for (const name of [
    ...context.commonNames,
    ...(options.envPassthrough ?? []),
  ]) {
    const value = lookup(source, name, platform);
    if (value !== undefined) out[name] = value;
  }
  if (options.envFile) {
    Object.assign(out, readEnvFile(options.envFile, context.cwd));
  }
  Object.assign(out, options.env ?? {});

  const bundle = [options.requestOptions?.caBundlePath ?? []].flat()[0];
  if (bundle) {
    for (const name of CA_BUNDLE_VARS) {
      if (out[name] === undefined) out[name] = bundle;
    }
  }
  return out;
}
