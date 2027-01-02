import {
  type MakeReference,
  scrubArgs,
  scrubNamed,
  scrubText,
  withoutSecretDefaults,
} from "./exportScrub";

/*
  MCPW17: "Copy as JSON" for one saved server. The text is the common
  `mcpServers` block other tools paste in, so it goes through parseMcpPaste
  on the other side. Credentials travel as `${NAME}` variables, the form
  Claude Code and Copilot's portable `.mcp.json` read
  (plans/research/mcp-card-sota-2027-01-01.md): a `${{ secrets.NAME }}`
  reference becomes one, and so does a literal that has the shape of a
  credential, so a secret never reaches the clipboard. Pure; reads nothing
  from disk and from the secret store.
*/

export interface ExportedMcpServer {
  /** The JSON text, two-space indented. */
  json: string;
  /** Names of the references that were not in the entry, one per literal replaced. */
  replaced: string[];
  /** Settings of the entry the `mcpServers` block has no place for; left out. */
  omitted: string[];
  /** Every `${NAME}` variable in the text, which the receiver supplies. */
  variables?: string[];
}

const OWN_REFERENCE = /\$\{\{\s*(?:secrets|inputs)\.([^}\s]+)\s*\}\}/g;
const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}/g;

/** Letters, digits, hyphens and underscores: what other clients accept as a server name. */
const portableName = (name: string) =>
  name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "server";

/** `${{ secrets.NAME }}` as `${NAME}`. */
function portable(value: string): string {
  return value.replace(OWN_REFERENCE, (_m, ref: string) => {
    const name = ref.split("/").pop() ?? "";
    const safe = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      ? name
      : `MCP_${slug(name) || "SECRET"}`;
    return `\${${safe}}`;
  });
}

const slug = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

const isScalar = (v: unknown): v is string | number | boolean =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";

const STDIO_KEYS = ["name", "type", "command", "args", "cwd", "env"];
const REMOTE_KEYS = ["name", "type", "url", "apiKey", "requestOptions"];

/** The settings of `entry` that the export leaves out, by name. */
function omittedKeys(entry: Record<string, unknown>): string[] {
  const local = typeof entry.command === "string";
  const kept = local ? STDIO_KEYS : REMOTE_KEYS;
  const out = Object.keys(entry).filter(
    (k) => !kept.includes(k) && entry[k] !== undefined && entry[k] !== null,
  );
  if (!local && isRecord(entry.requestOptions)) {
    for (const k of Object.keys(entry.requestOptions)) {
      if (k !== "headers") out.push(`requestOptions.${k}`);
    }
  }
  return out;
}

export function exportMcpServerJson(
  entry: Record<string, unknown>,
): ExportedMcpServer {
  const name = portableName(
    scrubText(String(entry.name ?? "server"), "NAME", () => "server"),
  );
  const named = slug(name) || "SERVER";
  // A secret's name cannot start with a digit
  const prefix = /^[0-9]/.test(named) ? `MCP_${named}` : named;
  const replaced: string[] = [];
  // A new reference never takes the name of one the entry already uses
  const taken = new Set<string>(
    [...portable(JSON.stringify(entry)).matchAll(VARIABLE)].map((m) => m[1]),
  );

  const reference: MakeReference = (label) => {
    const part = slug(label) || "VALUE";
    const base = part.startsWith(`${prefix}_`) ? part : `${prefix}_${part}`;
    let secret = base;
    for (let i = 2; taken.has(secret); i++) secret = `${base}_${i}`;
    taken.add(secret);
    replaced.push(secret);
    return `\${${secret}}`;
  };

  const clean = (label: string, value: string) =>
    portable(withoutSecretDefaults(label, value));
  const free = (value: string, label: string) =>
    scrubText(clean("", value), label, reference);
  const scrub = (label: string, value: string, header = false) =>
    scrubNamed(label, clean(label, value), reference, { header });

  const scrubMap = (map: unknown, header = false) => {
    if (!isRecord(map)) return undefined;
    const out: [string, unknown][] = [];
    for (const [k, v] of Object.entries(map)) {
      // Only plain values are valid here; anything nested is left out
      if (!isScalar(v)) continue;
      const key = scrubText(
        portable(k),
        "NAME",
        () => `NAME_${out.length + 1}`,
      );
      // Other clients expect strings here
      out.push([key, scrub(key, String(v), header)]);
    }
    return Object.fromEntries(out);
  };

  const out: Record<string, unknown> = {};
  if (typeof entry.command === "string") {
    out.type = "stdio";
    out.command = free(entry.command, "COMMAND");
    if (Array.isArray(entry.args)) {
      out.args = scrubArgs(
        entry.args.filter(isScalar).map((a) => clean("", String(a))),
        reference,
      );
    }
    if (typeof entry.cwd === "string") out.cwd = free(entry.cwd, "CWD");
    const env = scrubMap(entry.env);
    if (env && Object.keys(env).length) out.env = env;
  } else {
    out.type = entry.type === "sse" ? "sse" : "http";
    if (typeof entry.url === "string") out.url = free(entry.url, "URL");
    const headers = scrubMap(
      isRecord(entry.requestOptions) ? entry.requestOptions.headers : undefined,
      true,
    );
    if (isScalar(entry.apiKey) && String(entry.apiKey) !== "") {
      const key = scrubNamed(
        "API_KEY",
        clean("API_KEY", String(entry.apiKey)),
        reference,
        { always: true },
      );
      const header = { Authorization: `Bearer ${key}` };
      out.headers = { ...(headers ?? {}), ...header };
    } else if (headers && Object.keys(headers).length) {
      out.headers = headers;
    }
  }
  const json = JSON.stringify({ mcpServers: { [name]: out } }, null, 2);
  return {
    json,
    replaced,
    omitted: omittedKeys(entry),
    variables: [...new Set([...json.matchAll(VARIABLE)].map((m) => m[1]))],
  };
}
