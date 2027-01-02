import { maskCommandForDisplay } from "../../tools/permissions/displayMask";
import { masksSecrets } from "../../tools/permissions/maskSecrets";
import { looksSecret } from "../../tools/permissions/secretCommands";
import { isSecretName, scanText } from "../../util/secretScan";

import {
  argSpans,
  type CredentialSpan,
  embeddedSpans,
  knownFormatSpans,
  looksGenerated,
  replaceSpans,
  urlCredentialSpans,
  valueSpans,
} from "./credentialShapes";
import {
  isCredentialHeader,
  isPlaceholderValue,
  looksLikeSecretValue,
  QUERY_CREDENTIAL,
  SECRET_FLAG,
} from "./valueHints";

/*
  MCPW17: where an exported server's text holds a credential, so that
  exportMcpServer.ts can write a `${NAME}` reference in its place.
  Pure; reads nothing from disk or from the secret store.

  The export is made to be shared, so the shared rule set (util/secretScan)
  and the rules for addresses, flags and credential headers apply whatever
  the `mask-secrets` switch says. The display mask adds what else it knows.
*/

/** Makes the reference that replaces a literal, named after `label`. */
export type MakeReference = (label: string) => string;

/** Every reference `referenceIn` knows. */
const ANY_REFERENCE =
  /\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}|\$\{(?:input|env):[^}]+\}|\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/g;
const DEFAULT_OF = /^\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}$/;

/** Stands for a reference while the text around it is examined. */
const STAND_IN = /\uE000(\d+)\uE001/g;

const AUTH_SCHEME = /^(?:Bearer|Basic|Token)\s+/i;
const SWITCH_OR_NUMBER = /^(?:true|false|yes|no|on|off|\d+(?:\.\d+)?)$/i;
const CREDENTIAL_HEADER =
  /^(?:authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token)$/i;

/** `scheme://user:password@` and `scheme://user@`. */
const USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/?#@"'<>]+)@/gi;
const QUERY_PAIR = /([?&#])([^=&#?\s"'<>]+)=([^&#\s"'<>]+)/g;
/** `--token=value`, `API_KEY=value` as a whole argument. */
const ASSIGNMENT = /^(-{0,2}([A-Za-z_][A-Za-z0-9_.-]*)=)(\S[\s\S]*)$/;
/** `Authorization: Bearer value` as a whole argument. */
const HEADER_LINE = /^(([A-Za-z][A-Za-z0-9-]+):[ \t]*)(\S[\s\S]*)$/;
const WHOLE_URL = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

/** One value being examined: its references are kept aside. */
class Guarded {
  readonly text: string;
  private kept: string[] = [];

  constructor(value: string, make: MakeReference) {
    this.text = value
      .replace(/[\uE000\uE001]/g, "")
      .replace(ANY_REFERENCE, (ref) => this.keep(ref));
    this.ref = (label) => this.keep(make(label));
  }

  readonly ref: MakeReference;

  private keep(ref: string): string {
    this.kept.push(ref);
    return `\uE000${this.kept.length - 1}\uE001`;
  }

  restore(text: string): string {
    return text.replace(STAND_IN, (_m, i: string) => this.kept[Number(i)]);
  }
}

const hasReference = (text: string) => text.includes("\uE000");
const literalOf = (text: string) => text.replace(STAND_IN, "");
const hasLiteral = (text: string) => /[A-Za-z0-9]/.test(literalOf(text));

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** What the shared rule set finds, also on a line marked `secretscan:allow`. */
function findings(text: string): { start: number; end: number }[] {
  if (!text) return [];
  const all: { start: number; end: number }[] = [
    ...scanText(text, "at-rest", { allowMarker: "" }),
    ...knownFormatSpans(text),
  ].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { start: number; end: number }[] = [];
  for (const f of all) {
    const last = out[out.length - 1];
    if (last && f.start < last.end) last.end = Math.max(last.end, f.end);
    else out.push({ start: f.start, end: f.end });
  }
  return out;
}

/** What "Move to secrets" would move is never exported. */
function alsoFound(
  text: string,
  spans: CredentialSpan[],
  ref: MakeReference,
  label?: string,
): string {
  const kept = spans.filter((s) => {
    const part = text.slice(s.start, s.end);
    return !hasReference(part) && hasLiteral(part);
  });
  return replaceSpans(text, kept, (s) => ref(label ?? s.label));
}

const masked = (text: string) => maskCommandForDisplay(text) !== text;

/** Whether the display mask hides something in `text` besides references. */
const stillMasked = (text: string) =>
  masked(
    text
      .replace(/:\/\/\uE000\d+\uE001@/g, "://")
      .replace(STAND_IN, "«masked:kept»"),
  );

/** The name rule of the display mask, used while that mask is switched off. */
function namedSecret(name: string): boolean {
  if (masksSecrets()) return false;
  const bare = name.replace(/^-+/, "");
  return bare !== "PWD" && (isSecretName(bare) || looksSecret(bare));
}

/** Whether a literal under `name` is a credential. */
function literalIsSecret(name: string, value: string): boolean {
  const v = value.trim();
  if (!v || isPlaceholderValue(v)) return false;
  if (looksLikeSecretValue(name, v)) return true;
  if (findings(v).length || findings(`${name}=${v}`).length) return true;
  return !SWITCH_OR_NUMBER.test(v) && namedSecret(name);
}

/**
 * Whether a value under `name` holds a literal credential. `always`: the
 * name alone says so. Beside a reference, only a literal that could be a
 * credential of its own counts.
 */
function valueIsSecret(name: string, text: string, always = false): boolean {
  if (!hasReference(text)) {
    return text.trim() !== "" && (always || literalIsSecret(name, text));
  }
  const rest = literalOf(text.replace(AUTH_SCHEME, "")).trim();
  if (!hasLiteral(rest)) return false;
  if (findings(rest).length || masked(rest)) return true;
  if (looksLikeSecretValue("", rest)) return true;
  return (
    (always || isCredentialHeader(name)) &&
    rest.replace(/[^A-Za-z0-9]/g, "").length >= 8 &&
    /[0-9]/.test(rest)
  );
}

/** The whole value as one reference; an auth scheme stays. */
const whole = (text: string, label: string, ref: MakeReference) =>
  `${AUTH_SCHEME.exec(text)?.[0] ?? ""}${ref(label)}`;

const queryNameIsSecret = (name: string) =>
  new RegExp(QUERY_CREDENTIAL.source, "i").test(`?${name}=x`);

/** A password, a web address's user name and credential query values. */
function inAddresses(text: string, ref: MakeReference): string {
  if (!text.includes("://")) return text;
  return text
    .replace(USERINFO, (m, scheme: string, info: string) => {
      const colon = info.indexOf(":");
      if (colon >= 0) {
        if (!hasLiteral(info.slice(colon + 1))) return m;
        return `${scheme}${info.slice(0, colon)}:${ref("PASSWORD")}@`;
      }
      if (!/^https?:/i.test(scheme) || !hasLiteral(info)) return m;
      return `${scheme}${ref("TOKEN")}@`;
    })
    .replace(QUERY_PAIR, (m, sep: string, key: string, value: string) => {
      const name = decoded(key);
      const secret =
        valueIsSecret(name, value, queryNameIsSecret(name)) ||
        (!hasReference(value) &&
          (literalIsSecret(name, decoded(value)) ||
            looksGenerated(decoded(value))));
      return secret ? `${sep}${key}=${ref(name)}` : m;
    });
}

/** Each finding of the shared rule set, replaced where it stands. */
function inPlace(text: string, label: string, ref: MakeReference): string {
  let out = "";
  let at = 0;
  for (const f of findings(text)) {
    if (!hasLiteral(text.slice(f.start, f.end))) continue;
    out += text.slice(at, f.start) + ref(label);
    at = f.end;
  }
  return out + text.slice(at);
}

/** `NAME=value`, `--name=value`, `--name value` and `Name: value` in a command line. */
const INLINE_ASSIGNMENT =
  /(^|[\s"'(])(-{0,2})([A-Za-z_][A-Za-z0-9_.-]*)=(["']?)([^\s"']+)/g;
const INLINE_FLAG =
  /(^|\s)(--[A-Za-z][A-Za-z0-9-]*)(\s+)(["']?)([^\s"'-][^\s"']*)/g;
const INLINE_HEADER =
  /\b(authorization|proxy-authorization|x-api-key|api-key|x-auth-token)(:\s*(?:(?:bearer|basic|token)\s+)?)([^\s"']+)/gi;

function inCommandLine(text: string, ref: MakeReference): string {
  if (!/\s/.test(text)) return text;
  return text
    .replace(INLINE_HEADER, (m, name: string, sep: string, value: string) =>
      valueIsSecret(name, value, true) ? `${name}${sep}${ref(name)}` : m,
    )
    .replace(
      INLINE_ASSIGNMENT,
      (
        m,
        lead: string,
        dash: string,
        name: string,
        q: string,
        value: string,
      ) =>
        !value.includes("://") && valueIsSecret(name, value)
          ? `${lead}${dash}${name}=${q}${ref(name)}`
          : m,
    )
    .replace(
      INLINE_FLAG,
      (m, lead: string, flag: string, gap: string, q: string, value: string) =>
        SECRET_FLAG.test(flag) && valueIsSecret(flag.slice(2), value)
          ? `${lead}${flag}${gap}${q}${ref(flag.slice(2))}`
          : m,
    );
}

/** A long generated-looking segment of a web address's path. */
function inPath(text: string, label: string, ref: MakeReference): string {
  return text.replace(
    /(\bhttps?:\/\/[^\s/?#"'<>]+)(\/[^\s?#"']*)/gi,
    (_m, host: string, path: string) =>
      host +
      path
        .split("/")
        .map((seg) =>
          seg.length >= 32 && looksGenerated(seg) ? ref(label) : seg,
        )
        .join("/"),
  );
}

function parts(text: string, label: string, ref: MakeReference): string {
  const out = inPlace(inCommandLine(inAddresses(text, ref), ref), label, ref);
  const spans = WHOLE_URL.test(out)
    ? urlCredentialSpans(out)
    : embeddedSpans(out);
  return inPath(alsoFound(out, spans, ref, label), label, ref);
}

/** Credentials replaced in place, or the whole text when that is not enough. */
function freeText(text: string, label: string, ref: MakeReference): string {
  // Tried first, so no reference is named for a part that is then dropped
  if (stillMasked(parts(text, label, () => "\uE0000\uE001"))) {
    return whole(text, label, ref);
  }
  return parts(text, label, ref);
}

function guarded(
  value: string,
  ref: MakeReference,
  scrub: (text: string, ref: MakeReference) => string,
): string {
  const g = new Guarded(value, ref);
  const out = scrub(g.text, g.ref);
  return out === g.text ? value : g.restore(out);
}

/** A command, a folder or a name. */
export function scrubText(
  value: string,
  label: string,
  ref: MakeReference,
): string {
  return guarded(value, ref, (text, make) => freeText(text, label, make));
}

/** An environment variable, a header or the API key. */
export function scrubNamed(
  name: string,
  value: string,
  ref: MakeReference,
  opts: { header?: boolean; always?: boolean } = {},
): string {
  const always =
    !!opts.always || (!!opts.header && CREDENTIAL_HEADER.test(name));
  return guarded(value, ref, (text, make) => {
    // Of an address only the credential in it is replaced
    if (!always && WHOLE_URL.test(text)) {
      const out = freeText(text, name, make);
      if (out !== text || hasReference(text)) return out;
    }
    if (valueIsSecret(name, text, always)) return whole(text, name, make);
    if (!hasReference(text) && looksGenerated(text.trim())) {
      return whole(text, name, make);
    }
    return alsoFound(text, valueSpans(name, text), make, name);
  });
}

/** `${NAME:-default}` whose default is a credential loses the default. */
export function withoutSecretDefaults(name: string, value: string): string {
  return value.replace(ANY_REFERENCE, (ref) => {
    const m = DEFAULT_OF.exec(ref);
    return m &&
      (literalIsSecret(m[1], m[2]) || (name && literalIsSecret(name, m[2])))
      ? `\${${m[1]}}`
      : ref;
  });
}

function headerArg(
  text: string,
  label: string,
  ref: MakeReference,
): string | undefined {
  const line = HEADER_LINE.exec(text);
  if (!line || line[3].startsWith("//")) return undefined;
  const [, head, name, value] = line;
  const always = CREDENTIAL_HEADER.test(name);
  if (!always && WHOLE_URL.test(value)) {
    return head + freeText(value, label, ref);
  }
  const secret =
    valueIsSecret(name, value, always) ||
    (!hasReference(value) && masked(text));
  return secret ? head + whole(value, label, ref) : text;
}

function assignedArg(
  text: string,
  label: string,
  ref: MakeReference,
): string | undefined {
  const pair = ASSIGNMENT.exec(text);
  if (!pair) return undefined;
  const [, head, name, value] = pair;
  if (WHOLE_URL.test(value)) return head + freeText(value, label, ref);
  const line = HEADER_LINE.exec(value);
  if (line && CREDENTIAL_HEADER.test(line[2])) {
    return head + headerArg(value, label, ref);
  }
  const secret =
    valueIsSecret(name, value) ||
    (!hasReference(value) &&
      (masked(text) || looksLikeSecretValue(label, text)));
  return secret ? head + whole(value, label, ref) : text;
}

function scrubArg(
  text: string,
  prev: string,
  label: string,
  ref: MakeReference,
): string {
  if (WHOLE_URL.test(text)) return freeText(text, label, ref);
  if (
    SECRET_FLAG.test(prev) &&
    (valueIsSecret("token", text) ||
      valueIsSecret(prev.replace(/^-+/, ""), text))
  ) {
    return whole(text, label, ref);
  }
  const paired = assignedArg(text, label, ref) ?? headerArg(text, label, ref);
  if (paired !== undefined) return paired;
  if (/\s/.test(text) || text.includes("://")) {
    return freeText(text, label, ref);
  }
  return valueIsSecret(label, text) ? whole(text, label, ref) : text;
}

/** The arguments of a local server; one that follows `--token` is a credential. */
export function scrubArgs(args: string[], ref: MakeReference): string[] {
  return args.map((a, i) =>
    guarded(a, ref, (text, make) => {
      const prev = args[i - 1] ?? "";
      const label = `ARG_${i + 1}`;
      const out = scrubArg(text, prev, label, make);
      return alsoFound(out, argSpans(out, prev, i).spans, make, label);
    }),
  );
}
