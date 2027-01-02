import fs from "node:fs";
import path from "node:path";

import type { ConfigYaml } from "@continuedev/config-yaml";

import { editConfigYamlFile } from "../../util/paths";
import { envFileHasValue, formatEnvValue } from "../../util/secretsFile";
import { editYamlText, structurallyEqual } from "../../util/yamlEdit";
import { storeSecret } from "../secretStorage";

import { type AddMcpServerOptions, parseProblem } from "./addMcpServer";
import { suggestedSecretName } from "./analyzeLaunch";
import {
  argSpans,
  type CredentialSpan,
  replaceSpans,
  urlCredentialSpans,
  valueSpans,
} from "./credentialShapes";
import type { McpServerListing } from "./manageMcpServers";
import {
  hasBackup,
  inSecureStore,
  namesUsedIn,
  rendersBack,
  residueIn,
  rollBack,
  type SecretStore,
  settleBackup,
  storedValue,
} from "./moveSecretsChecks";
import { referenceIn } from "./valueHints";

/*
  MCPW22: "Move to secrets" for one saved server. The order is the one
  all-or-nothing migrations use (plans/research/mcp-card-sota-2027-01-01.md):
  check everything first, store each value under a fresh name and read it
  back, write the file once, and take the stored values back if a step fails.
  No backup holding the plaintext is made.
*/

/** Where a saved entry holds a credential, without the value. */
export interface PlaintextSecretSite {
  where: "env" | "args" | "headers" | "url" | "apiKey" | "oauth";
  /** The variable, header, flag or query name; `API_KEY` or `CLIENT_SECRET` for the two fixed keys. */
  key: string;
}

interface Found extends PlaintextSecretSite {
  value: string;
  set: (ref: string) => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** One Found per span of `text`, written back through `write`. */
function inSpans(
  text: string,
  spans: CredentialSpan[],
  site: (span: CredentialSpan) => PlaintextSecretSite,
  write: (next: string) => void,
): Found[] {
  const now = spans.map((s) => text.slice(s.start, s.end));
  return spans.map((s, i) => ({
    ...site(s),
    value: now[i],
    set: (ref) => {
      now[i] = ref;
      write(replaceSpans(text, spans, (_s, j) => now[j]));
    },
  }));
}

function collect(out: Record<string, unknown>): Found[] {
  const found: Found[] = [];
  const map = (m: unknown, where: "env" | "headers") => {
    if (!isRecord(m)) return;
    for (const [key, raw] of Object.entries(m)) {
      if (typeof raw !== "string") continue;
      found.push(
        ...inSpans(
          raw,
          valueSpans(key, raw),
          () => ({ where, key }),
          (v) => {
            m[key] = v;
          },
        ),
      );
    }
  };
  map(out.env, "env");
  if (isRecord(out.requestOptions)) map(out.requestOptions.headers, "headers");
  if (Array.isArray(out.args)) {
    const list = out.args as unknown[];
    const args = list.map((a) => (typeof a === "string" ? a : ""));
    args.forEach((arg, i) => {
      const { key, spans } = argSpans(arg, args[i - 1] ?? "", i);
      found.push(
        ...inSpans(
          arg,
          spans,
          () => ({ where: "args", key }),
          (v) => {
            list[i] = v;
          },
        ),
      );
    });
  }
  if (typeof out.url === "string" && typeof out.command !== "string") {
    found.push(
      ...inSpans(
        out.url,
        // As written: the reference is filled in as is, so decoding would change what is sent
        urlCredentialSpans(out.url),
        (s) => ({ where: "url", key: s.label }),
        (v) => {
          out.url = v;
        },
      ),
    );
  }
  const fixed = (
    holder: Record<string, unknown>,
    field: string,
    site: PlaintextSecretSite,
  ) => {
    const value = holder[field];
    if (typeof value !== "string" || !value || referenceIn(value)) return;
    if (value.includes("${{")) return;
    found.push({
      ...site,
      value,
      set: (ref) => {
        holder[field] = ref;
      },
    });
  };
  fixed(out, "apiKey", { where: "apiKey", key: "API_KEY" });
  if (isRecord(out.oauth)) {
    fixed(out.oauth, "clientSecret", { where: "oauth", key: "CLIENT_SECRET" });
  }
  return found;
}

/**
 * The credentials an entry holds directly in its file. Names only: a value
 * never leaves this function. Pure.
 */
export function findPlaintextSecrets(
  entry: Record<string, unknown>,
): PlaintextSecretSite[] {
  return collect(structuredClone(entry)).map(({ where, key }) => ({
    where,
    key,
  }));
}

/** The values behind findPlaintextSecrets, to keep them out of messages. Core only. */
export function plaintextSecretValues(
  entry: Record<string, unknown>,
): string[] {
  return collect(structuredClone(entry)).map((f) => f.value);
}

export type MoveSecretsResult =
  | {
      ok: true;
      secretsStored: string[];
      file: string;
      /** An older backup of the file that still holds a moved credential. */
      backup?: string;
      /** The file still holds a moved value elsewhere: another entry, a comment. */
      residue?: boolean;
    }
  | {
      ok: false;
      reason:
        "nothing" | "no-file" | "unparseable" | "secret" | "write" | "changed";
      error: string;
    };

type Failure = Extract<MoveSecretsResult, { ok: false }>;
const fail = (reason: Failure["reason"], error: string): Failure => ({
  ok: false,
  reason,
  error,
});

type Planned = { name: string; value: string };

/** A fresh name for each credential. Never one in use, even without a value. */
async function freshNames(
  server: string,
  found: Found[],
  store: SecretStore,
  reserved: Iterable<string>,
): Promise<string[]> {
  const used = new Set(reserved);
  const taken = async (n: string) => {
    if (used.has(n) || envFileHasValue(store.continueDir, n)) return true;
    try {
      return !!(await inSecureStore(store, n));
    } catch (e) {
      // Writing blind could replace another secret
      if (store.storage === "secure") throw e;
      return false;
    }
  };
  const names: string[] = [];
  for (const f of found) {
    const base = suggestedSecretName(server, f.key);
    let n = base;
    for (let i = 2; await taken(n); i++) n = `${base}_${i}`;
    used.add(n);
    names.push(n);
  }
  return names;
}

const sameName = (a: unknown, b: string) =>
  typeof a === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The edit that puts `entry` in place of the target's, unless that changed. */
function replacing(target: McpServerListing, entry: Record<string, unknown>) {
  const outcome = { state: "missing" as "missing" | "changed" | "written" };
  const edit = (c: ConfigYaml): ConfigYaml => {
    outcome.state = "missing";
    return {
      ...c,
      mcpServers: (c.mcpServers ?? []).map((s) => {
        if (
          outcome.state !== "missing" ||
          !isRecord(s) ||
          !sameName((s as { name?: unknown }).name, target.name)
        ) {
          return s;
        }
        // Edited while the secrets were stored: that edit is not undone
        outcome.state = structurallyEqual(s, target.entry)
          ? "written"
          : "changed";
        return outcome.state === "written" ? (entry as never) : s;
      }),
    };
  };
  return { edit, outcome };
}

type Replacement = ReturnType<typeof replacing>;

function notReplaced(
  target: McpServerListing,
  { outcome }: Replacement,
): Failure | undefined {
  const base = path.basename(target.file);
  if (outcome.state === "written") return undefined;
  return outcome.state === "changed"
    ? fail(
        "changed",
        `${target.name} changed in ${base} meanwhile. The file was left as it is.`,
      )
    : fail(
        "write",
        `${target.name} is no longer in ${base}. It was not changed.`,
      );
}

/** Why nothing should be stored, found before the first write. */
function preflight(
  target: McpServerListing,
  text: string,
  change: Replacement,
  plan: Planned[],
  store: SecretStore,
): Failure | undefined {
  let next: ReturnType<typeof editYamlText>;
  try {
    next = editYamlText<ConfigYaml>(text, change.edit);
  } catch {
    next = { text: undefined, error: "it could not be edited" };
  }
  if (next.error) {
    return fail(
      "write",
      `${path.basename(target.file)} cannot be edited, so nothing was moved.`,
    );
  }
  const stale = notReplaced(target, change);
  if (stale) return stale;
  const values = Object.fromEntries(plan.map((p) => [p.name, p.value]));
  if (!next.text || !rendersBack(text, next.text, values)) {
    return fail(
      "secret",
      `${target.name} has a credential with characters that a \${{ secrets.NAME }} reference cannot carry unchanged, so nothing was moved.`,
    );
  }
  if (store.storage === "env") {
    for (const { name, value } of plan) {
      try {
        formatEnvValue(value);
      } catch (e) {
        const why = e instanceof Error ? e.message : "refused";
        return fail(
          "secret",
          `${name} could not be stored (${why}), so nothing was written.`,
        );
      }
    }
  }
  return undefined;
}

/** Store every value and read it back; the failure, if one did not hold. */
async function storeAll(
  store: SecretStore,
  plan: Planned[],
  attempted: Planned[],
): Promise<string | undefined> {
  for (const item of plan) {
    // Recorded first: a write that reports failure may still have landed
    attempted.push(item);
    const r = await storeSecret({
      ide: store.ide,
      name: item.name,
      value: item.value,
      storage: store.storage,
      continueDir: store.continueDir,
    });
    let problem = r.stored ? undefined : (r.error ?? "refused");
    if (!problem && store.storage === "env") {
      if ((await storedValue(store, item.name)) !== item.value) {
        problem = "it did not read back unchanged";
      }
    }
    if (problem) {
      return `${item.name} could not be stored (${problem}), so nothing was written.`;
    }
  }
  return undefined;
}

function writeEntry(
  target: McpServerListing,
  change: Replacement,
): Failure | undefined {
  try {
    const edit = editConfigYamlFile(target.file, change.edit);
    if (!edit.ok) return fail("write", edit.error);
  } catch (e) {
    return fail("write", e instanceof Error ? e.message : String(e));
  }
  return notReplaced(target, change);
}

/**
 * "Move to secrets": store each credential an existing server holds in its
 * file and write a `${{ secrets.NAME }}` reference in its place, in the same
 * file, keeping comments and the other servers. Call it only after the person
 * agreed. If a step fails the file is unchanged and what was stored is taken
 * back.
 */
export async function moveServerSecretsToStore(
  target: McpServerListing,
  secrets: AddMcpServerOptions["secrets"],
  /** Secret names other saved servers refer to. */
  reserved: string[] = [],
): Promise<MoveSecretsResult> {
  const base = path.basename(target.file);
  let text: string;
  try {
    text = fs.readFileSync(target.file, "utf8");
  } catch {
    return fail("no-file", `There is no ${base} at ${target.file}.`);
  }
  const problem = parseProblem(text);
  if (problem) {
    return fail(
      "unparseable",
      `${base} does not parse (${problem}). It was not changed.`,
    );
  }
  const converted = structuredClone(target.entry);
  const found = collect(converted);
  if (!found.length) {
    return fail(
      "nothing",
      `${target.name} has no credential written in its file.`,
    );
  }
  if (!secrets) {
    return fail(
      "secret",
      "This server has credentials written in its file and there is no secret store to move them to, so nothing was written.",
    );
  }

  let names: string[];
  try {
    names = await freshNames(target.name, found, secrets, [
      ...reserved,
      ...namesUsedIn(text),
    ]);
  } catch {
    return fail(
      "secret",
      "Secure storage did not answer, so nothing was moved. Try again.",
    );
  }
  const plan = found.map((f, i) => ({ name: names[i], value: f.value }));
  found.forEach((f, i) => f.set(`\${{ secrets.${names[i]} }}`));
  const change = replacing(target, converted);
  const refused = preflight(target, text, change, plan, secrets);
  if (refused) return refused;

  const attempted: Planned[] = [];
  const undo = async (failure: Failure): Promise<Failure> => {
    const left = await rollBack(secrets, attempted, target.file);
    return left.length
      ? {
          ...failure,
          error: `${failure.error} These stored copies could not be removed: ${left.join(", ")}.`,
        }
      : failure;
  };

  const notStored = await storeAll(secrets, plan, attempted);
  if (notStored) return undo(fail("secret", notStored));

  const values = plan.map((p) => p.value);
  const hadBackup = hasBackup(target.file);
  const notWritten = writeEntry(target, change);
  if (notWritten) {
    // A backup this attempt made is kept when the file may be damaged
    if (change.outcome.state !== "written") {
      settleBackup(target.file, hadBackup, values);
    }
    return undo(notWritten);
  }
  const backup = settleBackup(target.file, hadBackup, values);

  return {
    ok: true,
    secretsStored: names,
    file: target.file,
    ...(backup ? { backup } : {}),
    ...(residueIn(target.file, values) ? { residue: true } : {}),
  };
}
