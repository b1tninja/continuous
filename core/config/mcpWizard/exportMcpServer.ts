import { looksLikeSecretValue, referenceIn } from "./valueHints";

/*
  MCPW17: "Copy as JSON" for one saved server. The text is the common
  `mcpServers` block other tools paste in, so it goes through parseMcpPaste
  on the other side. A value that is already a `${{ secrets.NAME }}`
  reference stays as it is; a literal that has the shape of a credential is
  replaced by a reference the receiver fills in, so a secret never reaches the
  clipboard. Pure; reads nothing from disk and from the secret store.
*/

export interface ExportedMcpServer {
  /** The JSON text, two-space indented. */
  json: string;
  /** Names of the references that were not in the entry, one per literal replaced. */
  replaced: string[];
}

const slug = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function exportMcpServerJson(
  entry: Record<string, unknown>,
): ExportedMcpServer {
  const name = String(entry.name ?? "server");
  const prefix = slug(name) || "SERVER";
  const replaced: string[] = [];
  const taken = new Set<string>();

  const reference = (label: string) => {
    let secret = `${prefix}_${slug(label) || "VALUE"}`;
    for (let i = 2; taken.has(secret); i++) {
      secret = `${prefix}_${slug(label) || "VALUE"}_${i}`;
    }
    taken.add(secret);
    replaced.push(secret);
    return `\${{ secrets.${secret} }}`;
  };

  const scrub = (label: string, value: unknown, credential = false) => {
    if (typeof value !== "string") return value;
    if (referenceIn(value)) return value;
    if (!credential && !looksLikeSecretValue(label, value)) return value;
    const scheme = /^(?:Bearer|Basic)\s+/i.exec(value)?.[0] ?? "";
    return `${scheme}${reference(label)}`;
  };

  const scrubMap = (map: unknown, credentialKeys?: RegExp) => {
    if (!isRecord(map)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(map)) {
      out[k] = scrub(k, v, credentialKeys?.test(k) && typeof v === "string");
    }
    return out;
  };

  const out: Record<string, unknown> = {};
  if (typeof entry.command === "string") {
    out.command = entry.command;
    if (Array.isArray(entry.args)) {
      out.args = entry.args.map((a, i) => scrub(`ARG_${i + 1}`, a));
    }
    if (typeof entry.cwd === "string") out.cwd = entry.cwd;
    const env = scrubMap(entry.env);
    if (env && Object.keys(env).length) out.env = env;
  } else {
    if (typeof entry.url === "string") out.url = entry.url;
    out.type = entry.type === "sse" ? "sse" : "http";
    const headers = scrubMap(
      isRecord(entry.requestOptions) ? entry.requestOptions.headers : undefined,
      /^(?:authorization|proxy-authorization|cookie|x-api-key|api-key)$/i,
    );
    if (typeof entry.apiKey === "string") {
      const key = scrub("API_KEY", entry.apiKey, true) as string;
      const header = { Authorization: `Bearer ${key}` };
      out.headers = { ...(headers ?? {}), ...header };
    } else if (headers && Object.keys(headers).length) {
      out.headers = headers;
    }
  }
  return {
    json: JSON.stringify({ mcpServers: { [name]: out } }, null, 2),
    replaced,
  };
}
