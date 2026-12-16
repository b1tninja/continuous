/**
 * Pure helpers for MCP form elicitation (`elicitation/create`, mode "form"):
 * read the server's flat JSON schema into a list of fields, turn what a person
 * typed into a typed value, and check a finished form against the schema.
 * Nothing here talks to a UI or a server.
 */

export type ElicitFieldKind =
  "string" | "number" | "integer" | "boolean" | "enum" | "multienum";

export interface ElicitOption {
  value: string;
  label: string;
}

export interface ElicitField {
  name: string;
  title: string;
  description?: string;
  required: boolean;
  kind: ElicitFieldKind;
  /** Choices of an `enum` or `multienum` field */
  options?: ElicitOption[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}

/**
 * A field that asks for something only the person holds. Word boundaries keep
 * "Pin a comment", "Token count" and "Passage" out; password, passphrase,
 * token, API key, secret, credential, private key, OTP, 2FA and PIN fields in.
 */
export const SECRET_FIELD =
  /\bpass\b|pass(?:word|phrase|code|wd)s?(?![a-z])|secret|(?<!(?:max|min|total)[-_ ]?)tokens?(?![a-z])(?![-_ ]*(?:count|limit|usage|budget|length|size|estimate)(?![a-z]))|api[-_ ]?key|credential|private[-_ ]?key|(?<![a-z])pin[-_ ]?(?:code|number)(?![a-z])|(?<![a-z])pin(?![a-z])(?![-_ ]+(?:a|an|the|this|that|it|to|comment|message|note|item)(?![a-z]))|(?<![a-z])(?:otp|2fa|mfa)(?![a-z])/i;

/** True when any one of these texts says it asks for a secret. */
export function looksLikeSecretText(
  texts: readonly (string | undefined)[],
): boolean {
  return texts.some((t) => typeof t === "string" && SECRET_FIELD.test(t));
}

/** True when a field's name, title or description says it asks for a secret. */
export function looksLikeSecretField(
  field: Pick<ElicitField, "name" | "title" | "description">,
): boolean {
  return looksLikeSecretText([field.name, field.title, field.description]);
}

export interface ElicitForm {
  message: string;
  fields: ElicitField[];
  /**
   * False when the schema has a field that cannot be shown: `fields` is then
   * empty and the person sees the message with Decline only.
   */
  complete: boolean;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** `enum` (+ `enumNames`), or `oneOf` / `anyOf` of `{const, title}`. */
function readOptions(
  schema: Record<string, unknown>,
): ElicitOption[] | undefined {
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    return schema.enum.map((v, i) => ({
      value: String(v),
      label: typeof names[i] === "string" ? (names[i] as string) : String(v),
    }));
  }
  const list = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : undefined;
  if (
    list &&
    list.length > 0 &&
    list.every((o) => isRecord(o) && "const" in o)
  ) {
    return list.map((o) => {
      const r = o as Record<string, unknown>;
      return {
        value: String(r.const),
        label: typeof r.title === "string" ? r.title : String(r.const),
      };
    });
  }
  return undefined;
}

function normalizedType(type: unknown): unknown {
  if (!Array.isArray(type)) return type;
  const rest = type.filter((t) => t !== "null");
  return rest.length === 1 ? rest[0] : undefined;
}

function readField(
  name: string,
  raw: unknown,
  required: boolean,
): ElicitField | undefined {
  if (!isRecord(raw)) return undefined;
  const base = {
    name,
    title: typeof raw.title === "string" && raw.title ? raw.title : name,
    description:
      typeof raw.description === "string" ? raw.description : undefined,
    required,
    default: raw.default,
  };
  // `type: ["string", "null"]` is that type, optional
  const type = normalizedType(raw.type);
  if (type === "array") {
    const options = isRecord(raw.items) ? readOptions(raw.items) : undefined;
    return options ? { ...base, kind: "multienum", options } : undefined;
  }
  const options = readOptions(raw);
  // A field with choices and no `type` is a choice of strings
  if (options && (type === "string" || type === undefined)) {
    return { ...base, kind: "enum", options };
  }
  switch (type) {
    case "boolean":
      return { ...base, kind: "boolean" };
    case "number":
    case "integer":
      return {
        ...base,
        kind: type,
        minimum: num(raw.minimum),
        maximum: num(raw.maximum),
      };
    case "string":
      return {
        ...base,
        kind: "string",
        minLength: num(raw.minLength),
        maxLength: num(raw.maxLength),
      };
    default:
      return undefined;
  }
}

/**
 * The form of a request, or undefined when it is not one a person can answer:
 * url mode or a schema that is not an object. A schema without fields is a
 * confirmation (the message, Accept and Decline). A field the person cannot be
 * shown makes the form `complete: false`: the message and Decline only.
 */
export function parseElicitationForm(
  params: Record<string, unknown> | undefined,
): ElicitForm | undefined {
  if (!params || params.mode === "url") return undefined;
  const schema = params.requestedSchema;
  if (!isRecord(schema)) return undefined;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const message = typeof params.message === "string" ? params.message : "";
  const fields: ElicitField[] = [];
  for (const [name, raw] of Object.entries(properties)) {
    const field = readField(name, raw, required.has(name));
    if (!field) return { message, fields: [], complete: false };
    fields.push(field);
  }
  return { message, fields, complete: true };
}

export type Coerced =
  { ok: true; value: unknown } | { ok: false; error: string };

const YES = new Set(["y", "yes", "true", "1", "on"]);
const NO = new Set(["n", "no", "false", "0", "off"]);

/**
 * What a person typed for one field, as the typed value. An empty answer
 * means "leave it out" for an optional field and is an error for a required one.
 */
export function coerceAnswer(field: ElicitField, raw: string): Coerced {
  const text = raw.trim();
  if (text === "" && field.kind !== "string") {
    return field.required
      ? { ok: false, error: `"${field.title}" is required` }
      : { ok: true, value: undefined };
  }
  switch (field.kind) {
    case "boolean": {
      const t = text.toLowerCase();
      if (YES.has(t)) return { ok: true, value: true };
      if (NO.has(t)) return { ok: true, value: false };
      return { ok: false, error: `"${field.title}" is yes or no` };
    }
    case "number":
    case "integer": {
      const n = Number(text);
      if (!Number.isFinite(n)) {
        return { ok: false, error: `"${field.title}" is a number` };
      }
      if (field.kind === "integer" && !Number.isInteger(n)) {
        return { ok: false, error: `"${field.title}" is a whole number` };
      }
      if (field.minimum !== undefined && n < field.minimum) {
        return {
          ok: false,
          error: `"${field.title}" is at least ${field.minimum}`,
        };
      }
      if (field.maximum !== undefined && n > field.maximum) {
        return {
          ok: false,
          error: `"${field.title}" is at most ${field.maximum}`,
        };
      }
      return { ok: true, value: n };
    }
    case "enum": {
      const hit = field.options?.find(
        (o) => o.value === text || o.label === text,
      );
      return hit
        ? { ok: true, value: hit.value }
        : { ok: false, error: `"${field.title}" is one of the listed choices` };
    }
    case "multienum": {
      const parts = text
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      const values: string[] = [];
      for (const part of parts) {
        const hit = field.options?.find(
          (o) => o.value === part || o.label === part,
        );
        if (!hit) {
          return {
            ok: false,
            error: `"${part}" is not a choice for "${field.title}"`,
          };
        }
        if (!values.includes(hit.value)) values.push(hit.value);
      }
      return values.length === 0 && field.required
        ? { ok: false, error: `"${field.title}" is required` }
        : { ok: true, value: values };
    }
    case "string": {
      if (text === "" && field.required) {
        return { ok: false, error: `"${field.title}" is required` };
      }
      if (text === "" && !field.required) return { ok: true, value: undefined };
      if (field.minLength !== undefined && raw.length < field.minLength) {
        return {
          ok: false,
          error: `"${field.title}" is at least ${field.minLength} characters`,
        };
      }
      if (field.maxLength !== undefined && raw.length > field.maxLength) {
        return {
          ok: false,
          error: `"${field.title}" is at most ${field.maxLength} characters`,
        };
      }
      return { ok: true, value: raw };
    }
  }
}

/**
 * Check a finished form before it goes to the server. Returns the first
 * problem, or undefined when it is sound. Unknown keys are a problem: the
 * server asked for these fields and no others.
 */
export function validateElicitationContent(
  fields: readonly ElicitField[],
  content: Record<string, unknown> | undefined,
): string | undefined {
  const given = content ?? {};
  const known = new Set(fields.map((f) => f.name));
  for (const key of Object.keys(given)) {
    if (!known.has(key)) return `unexpected field "${key}"`;
  }
  for (const field of fields) {
    const value = given[field.name];
    if (value === undefined) {
      if (field.required) return `"${field.name}" is required`;
      continue;
    }
    const wrongType =
      (field.kind === "boolean" && typeof value !== "boolean") ||
      ((field.kind === "number" || field.kind === "integer") &&
        typeof value !== "number") ||
      ((field.kind === "string" || field.kind === "enum") &&
        typeof value !== "string") ||
      (field.kind === "multienum" && !Array.isArray(value));
    if (wrongType) return `"${field.name}" has the wrong type`;
    const check = coerceAnswer(
      field,
      Array.isArray(value) ? value.join(",") : String(value),
    );
    if (!check.ok) return check.error;
  }
  return undefined;
}

export interface ElicitUrlRequest {
  message: string;
  url: URL;
  elicitationId?: string;
}

export type UrlCheck =
  { ok: true; request: ElicitUrlRequest } | { ok: false; reason: string };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A url-mode request the person may be shown: an `https` address, or `http`
 * to this machine. No user name or password in the address, and no other
 * scheme: a `file:`, `vscode:` or `javascript:` address runs something, it
 * does not sign anyone in.
 */
export function checkElicitationUrl(
  params: Record<string, unknown> | undefined,
): UrlCheck {
  if (!params || params.mode !== "url" || typeof params.url !== "string") {
    return { ok: false, reason: "it is not a request to open a page" };
  }
  let url: URL;
  try {
    url = new URL(params.url);
  } catch {
    return { ok: false, reason: "the address is not valid" };
  }
  const secure = url.protocol === "https:";
  const local = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (!secure && !local) {
    return { ok: false, reason: `${url.protocol} addresses are not opened` };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "the address carries a user name or password" };
  }
  return {
    ok: true,
    request: {
      message: typeof params.message === "string" ? params.message : "",
      url,
      elicitationId:
        typeof params.elicitationId === "string"
          ? params.elicitationId
          : undefined,
    },
  };
}
