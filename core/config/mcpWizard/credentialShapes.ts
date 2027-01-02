import {
  genericSecretName,
  isSecretFieldName,
  looksLikeCredential,
} from "../../tools/permissions/secretFields";
import { scanText, shannonEntropy } from "../../util/secretScan";
import { looksLikePath } from "../../util/secretScan/valueShape";

import { isPlaceholderValue, referenceIn } from "./valueHints";

/*
  Which parts of an MCP server entry's values are credentials, for "Move to
  secrets" and "Copy as JSON" (plans/research/mcp-card-sota-2027-01-01.md).
  Candidates come from the name a value is given or the flag before it, then
  filters drop what is not one. A known key format always counts.

  Nothing here depends on the `mask-secrets` switch: that switch decides what
  is shown, and these rules decide what is stored and shared. Pure; a span is
  a position, never the value.
*/

export const AUTH_SCHEME = /^(Bearer|Basic|Token)\s+(\S[\s\S]*)$/i;

export interface CredentialSpan {
  start: number;
  end: number;
  /** What the credential is called where it stands. */
  label: string;
}

const CREDENTIAL_HEADER =
  /^(?:proxy-)?authorization$|^(?:set-)?cookie$|^(?:x-)?api-?key$|^x-auth-token$/i;
const SWITCH_OR_NUMBER =
  /^(?:true|false|yes|no|on|off|none|null|-?\d+(?:\.\d+)?)$/i;
const PASSWORD_NAME = /passw|passphrase|pwd|(?:^|[_-])pass$/i;
const OTHER_SECRET_NAME =
  /(?:^|[_-])(?:pat|apikey|accesskey|secret[_-]key[_-]base)$/i;
const WEAK_NAME = /(?:^|-)(?:auth|sessions?)$/i;
const PATH_START = /^(?:~|\.{1,2})?[\\/]|^[A-Za-z]:[\\/]/;
const FILE_NAME = /^[\w.-]+\.(?:json|pem|key|crt|p12|pfx|txt|ya?ml|toml)$/i;
/** `$NAME`, `%NAME%`, `{env:NAME}`, `${user_config.x}`: another tool's variable. */
const OTHER_VARIABLE =
  /^(?:\$[A-Za-z_]\w*|%[A-Za-z_]\w*%|\{env:[^}]+\}|\$\{[^{}]+\})+$/;
/** `X-Custom-Header`: the name of a header, under `API_KEY_HEADER`. */
const HEADER_NAME = /^[A-Za-z]+(?:-[A-Za-z]+)+$/;
/** `--no-auth`, `--use-token`: switches that take no value. */
const SWITCH_FLAG =
  /^(?:no|skip|disable|enable|use|require|allow|with|without|insecure|ignore)[-_]/i;

/**
 * Key formats common in MCP configs that the shared rules do not list, and
 * the looser forms of common ones that the display mask knows.
 */
const KEY_FORMATS =
  /(?<![A-Za-z0-9_-])(?:tvly-(?:dev-|prod-)?[A-Za-z0-9]{16,}|fc-[a-f0-9]{32}|pplx-[A-Za-z0-9]{32,}|ntn_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk[-_](?:live|proj|test)?[-_]?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,})(?![A-Za-z0-9_])/g;
const AWS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const PEM_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

/** `scheme://user:password@host`; the user may be empty (`redis://:pw@host`). */
const URL_PASSWORD =
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#:@"'<>]*:([^\s/?#@"'<>]+)@/gi;
/** `https://token@host`. */
const WEB_USER = /\bhttps?:\/\/([^\s/?#:@"'<>]+)@/gi;
const QUERY_PAIR = /[?&]([^=&#?\s"'<>]+)=([^&#\s"'<>]+)/g;
/** `password=...` in a libpq or ADO connection string. */
const DSN_PASSWORD =
  /(?:^|[;\s])(?:password|pwd|passwd|accountkey|sharedaccesskey)\s*=\s*([^;\s"']+)/gi;
const JSON_PAIR = /"([^"\\]{1,60})"\s*:\s*"((?:[^"\\]|\\.)+)"/g;
const JSON_START = /^\s*(?:\{\s*"|\[\s*[{["])/;
const BEARER = /\bbearer\s+([A-Za-z0-9._~+/=-]{12,})/gi;
/** Inside a command line: `NAME=value`, `--name value`, `Authorization: x`. */
const INLINE_ASSIGNMENT =
  /(?:^|[\s"'(;&])-{0,2}([A-Za-z_][\w.-]*)=["']?([^\s"'`;&|)]+)/g;
const INLINE_FLAG =
  /(?:^|\s)--([A-Za-z][\w-]*)\s+["']?([^\s"'`;&|-][^\s"'`;&|)]*)/g;
const INLINE_HEADER =
  /\b((?:proxy-)?authorization|x-api-key|x-auth-token)\s*:\s*(?:(?:bearer|basic|token)\s+)?([^\s"'\\;]+)/gi;

export const isCredentialHeaderName = (name: string) =>
  CREDENTIAL_HEADER.test(name);

export function decodedUrlPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const holdsReference = (v: string) =>
  !!referenceIn(v) || v.includes("${{") || v.includes("\uE000");

/** Nothing to move or hide: empty, a reference, an example, a switch. */
export function isNoCredential(value: string): boolean {
  const v = value.trim();
  return (
    !v ||
    holdsReference(v) ||
    OTHER_VARIABLE.test(v) ||
    v.includes("«masked:") ||
    isPlaceholderValue(v) ||
    SWITCH_OR_NUMBER.test(v)
  );
}

function spansOf(
  text: string,
  re: RegExp,
  label: (m: RegExpMatchArray) => string,
  keep: (value: string, m: RegExpMatchArray) => boolean = (v) =>
    !isNoCredential(v),
): CredentialSpan[] {
  const out: CredentialSpan[] = [];
  for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
    const value = m[m.length - 1] ?? "";
    if (!value || !keep(value, m)) continue;
    // The value is the last group, followed at most by one `@`
    const after = m[0].endsWith("@") && !value.endsWith("@") ? 1 : 0;
    const start = m.index! + m[0].length - after - value.length;
    out.push({ start, end: start + value.length, label: label(m) });
  }
  return out;
}

function withoutOverlaps(spans: CredentialSpan[]): CredentialSpan[] {
  const out: CredentialSpan[] = [];
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  for (const s of sorted) {
    if (!out.length || s.start >= out[out.length - 1].end) out.push(s);
  }
  return out;
}

/** What the shared rule set finds, also on a line marked `secretscan:allow`. */
function scanned(text: string): CredentialSpan[] {
  if (!text) return [];
  return scanText(text, "at-rest", { allowMarker: "" })
    .filter((f) => !isNoCredential(text.slice(f.start, f.end)))
    .map((f) => ({ start: f.start, end: f.end, label: "TOKEN" }));
}

/** Key formats that are recognisable wherever they stand. */
export function knownFormatSpans(text: string): CredentialSpan[] {
  const found: CredentialSpan[] = [];
  const add = (re: RegExp, keep: (v: string) => boolean) => {
    for (const m of text.matchAll(re)) {
      if (!keep(m[0])) continue;
      found.push({
        start: m.index!,
        end: m.index! + m[0].length,
        label: "TOKEN",
      });
    }
  };
  add(KEY_FORMATS, (v) => /\d/.test(v) && !isPlaceholderValue(v));
  add(AWS_KEY_ID, (v) => !v.includes("EXAMPLE"));
  if (text.includes("-----BEGIN")) add(PEM_KEY, () => true);
  return withoutOverlaps(found);
}

/** A long run of mixed characters, as generated tokens are. */
export function looksGenerated(value: string): boolean {
  if (value.length < 24 || !/^[A-Za-z0-9_+=.~-]+$/.test(value)) return false;
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return false;
  // Words joined by hyphens or underscores are a slug
  const parts = value.split(/[-_.~]+/).filter(Boolean);
  if (parts.length > 2 && parts.every((p) => p.length <= 16)) return false;
  return shannonEntropy(value) >= 3.5;
}

/** Whether `name` says its value is a credential. */
export function namesCredential(name: string, value: string): boolean {
  if (name === "PWD") return false; // the working directory
  // Hyphens, so the name is judged by its words and not by a cloud prefix
  const field = name.replace(/^-+/, "").replace(/_/g, "-");
  if (!field) return false;
  if (CREDENTIAL_HEADER.test(field) || OTHER_SECRET_NAME.test(field)) {
    return true;
  }
  const generic = genericSecretName(field);
  if (generic === "key" || generic === "auth") {
    // In a server's config a bare `key` or `auth` is usually the credential
    return (
      looksLikeCredential(generic, value) ||
      (value.length >= 8 && !/\s/.test(value) && /\d/.test(value))
    );
  }
  return isSecretFieldName(field, value);
}

/** A literal under `name`, judged by the name and then filtered. */
export function namedCredential(name: string, value: string): boolean {
  const v = value.trim();
  if (!name || isNoCredential(v) || !namesCredential(name, v)) return false;
  const field = name.replace(/_/g, "-");
  if (/header$/i.test(field) && HEADER_NAME.test(v)) return false;
  if (/connection-?string$/i.test(field) || /dsn$/i.test(field)) {
    // Only the ones that carry a password, which embeddedSpans finds
    return false;
  }
  if (PASSWORD_NAME.test(field)) return true;
  if (
    PATH_START.test(v) ||
    looksLikePath(v) ||
    FILE_NAME.test(v) ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(v)
  ) {
    return false;
  }
  // `MCP_SESSION=default-1`, `CHROMA_AUTH=pkg.mod.Class`: weaker names need a generated value
  if (
    (WEAK_NAME.test(field) || /[a-z](?:Auth|Sessions?)$/.test(field)) &&
    !looksLikeCredential("auth", v)
  ) {
    return false;
  }
  // `oauth`, `basic`: the name of a method
  return !/^[a-z]{1,10}$/i.test(v);
}

function addressSpans(text: string): CredentialSpan[] {
  return [
    ...spansOf(text, URL_PASSWORD, () => "PASSWORD"),
    ...spansOf(
      text,
      WEB_USER,
      () => "TOKEN",
      (v) => !isNoCredential(v) && v.length >= 12 && /\d/.test(v),
    ),
    ...spansOf(
      text,
      QUERY_PAIR,
      (m) => decodedUrlPart(m[1]),
      (v, m) =>
        !isNoCredential(v) &&
        (namedCredential(decodedUrlPart(m[1]), decodedUrlPart(v)) ||
          scanned(`?${m[1]}=${v}`).length > 0 ||
          knownFormatSpans(v).length > 0),
    ),
  ];
}

function jsonSpans(text: string): CredentialSpan[] {
  const out: CredentialSpan[] = [];
  for (const m of text.matchAll(JSON_PAIR)) {
    const inner = AUTH_SCHEME.exec(m[2])?.[2] ?? m[2];
    if (!namedCredential(m[1], inner)) continue;
    const start = m.index! + m[0].length - 1 - inner.length;
    out.push({ start, end: start + inner.length, label: m[1] });
  }
  return out;
}

function inlineSpans(text: string): CredentialSpan[] {
  const byName = (m: RegExpMatchArray) => m[1];
  const keep = (v: string, m: RegExpMatchArray) =>
    !SWITCH_FLAG.test(m[1]) && namedCredential(m[1], v);
  return [
    ...spansOf(text, INLINE_HEADER, byName),
    ...spansOf(text, INLINE_ASSIGNMENT, byName, keep),
    ...spansOf(text, INLINE_FLAG, byName, keep),
  ];
}

/** Credentials inside a larger value: an address, a connection string, JSON, a command line. */
export function embeddedSpans(text: string): CredentialSpan[] {
  const spans: CredentialSpan[] = [];
  if (text.includes("://")) spans.push(...addressSpans(text));
  if (text.includes("=")) {
    spans.push(...spansOf(text, DSN_PASSWORD, () => "PASSWORD"));
  }
  if (text.includes('"')) spans.push(...jsonSpans(text));
  if (/\s/.test(text.trim())) spans.push(...inlineSpans(text));
  spans.push(
    ...spansOf(
      text,
      BEARER,
      () => "TOKEN",
      (v) => !isNoCredential(v) && /\d/.test(v),
    ),
  );
  return withoutOverlaps([
    ...spans,
    ...knownFormatSpans(text),
    ...scanned(text),
  ]);
}

const shifted = (spans: CredentialSpan[], by: number) =>
  spans.map((s) => ({ ...s, start: s.start + by, end: s.end + by }));

/** A value that holds several settings, of which only some are credentials. */
const isComposite = (v: string) =>
  v.includes("://") ||
  JSON_START.test(v) ||
  /(?:^|[;\s])[A-Za-z][\w -]*=\S/.test(v);

/**
 * The parts of a value under `name` that are credentials. A value named as a
 * credential is one whole. Of a larger value (an address, a connection
 * string, JSON) only the credentials in it count, so the rest stays readable.
 */
export function valueSpans(name: string, value: string): CredentialSpan[] {
  const inner = AUTH_SCHEME.exec(value)?.[2] ?? value;
  const from = value.length - inner.length;
  if (!inner.trim()) return [];
  const whole = [{ start: from, end: value.length, label: name }];
  const composite = isComposite(inner);
  const structured = inner.includes("://") || JSON_START.test(inner);
  if (!structured && namedCredential(name, inner)) return whole;
  const embedded = embeddedSpans(inner);
  if (!embedded.length) {
    return structured &&
      JSON_START.test(inner) &&
      !holdsReference(inner) &&
      namesCredential(name, inner)
      ? whole
      : [];
  }
  if (composite || holdsReference(inner)) return shifted(embedded, from);
  return whole;
}

const BARE_FLAG = /^--?([A-Za-z][A-Za-z0-9_-]*)$/;
const ASSIGNED = /^(-{0,2}([A-Za-z_][\w.-]*)=)([\s\S]+)$/;
const HEADER_ARG = /^(([A-Za-z][\w-]+):\s*)(\S[\s\S]*)$/;

/** The flag before an argument, when it can name that argument. */
export function flagBefore(prev: string): string | undefined {
  const flag = BARE_FLAG.exec(prev)?.[1];
  return flag && !SWITCH_FLAG.test(flag) ? flag : undefined;
}

/** The credentials in one argument, and the name to give them. */
export function argSpans(
  arg: string,
  prev: string,
  i: number,
): { key: string; spans: CredentialSpan[] } {
  const flag = flagBefore(prev);
  if (flag && !arg.startsWith("-")) {
    const inner = AUTH_SCHEME.exec(arg)?.[2] ?? arg;
    // `--pass` alone is a password; a bare `pass` elsewhere is not
    const name = /^pass$/i.test(flag) ? "password" : flag;
    if (namesCredential(name, inner)) {
      const spans = valueSpans(name, arg);
      if (spans.length) return { key: flag, spans };
    }
  }
  const pair = ASSIGNED.exec(arg);
  if (pair && !/^\S+\s+\S/.test(pair[3])) {
    const header = HEADER_ARG.exec(pair[3]);
    const spans =
      header && !header[3].startsWith("//")
        ? shifted(valueSpans(header[2], header[3]), header[1].length)
        : valueSpans(pair[2], pair[3]);
    return { key: pair[2], spans: shifted(spans, pair[1].length) };
  }
  const header = HEADER_ARG.exec(arg);
  if (header && !header[3].startsWith("//") && !/\s--?[A-Za-z]/.test(arg)) {
    const spans = valueSpans(header[2], header[3]);
    if (spans.length) {
      return { key: header[2], spans: shifted(spans, header[1].length) };
    }
  }
  return { key: `arg${i + 1}`, spans: valueSpans("", arg) };
}

/**
 * The credentials of a remote server's address: a password before the host,
 * a query value, a known key format in the path. Offsets are into `url` as
 * written.
 */
export function urlCredentialSpans(url: string): CredentialSpan[] {
  return withoutOverlaps([
    ...addressSpans(url),
    ...knownFormatSpans(url),
    ...scanned(url),
  ]);
}

/** `text` with each span replaced. */
export function replaceSpans(
  text: string,
  spans: readonly CredentialSpan[],
  by: (span: CredentialSpan, i: number) => string,
): string {
  let out = "";
  let at = 0;
  spans.forEach((s, i) => {
    out += text.slice(at, s.start) + by(s, i);
    at = s.end;
  });
  return out + text.slice(at);
}
