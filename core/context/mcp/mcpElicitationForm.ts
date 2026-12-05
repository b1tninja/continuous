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

/** A field that asks for something only the person holds. */
export const SECRET_FIELD =
  /pass(word|phrase|code)?\b|secret|token|api[-_ ]?key|credential|private[-_ ]?key|\bpin\b|\botp\b|2fa|mfa/i;

/** True when a field's name, title or description says it asks for a secret. */
export function looksLikeSecretField(
  field: Pick<ElicitField, "name" | "title" | "description">,
): boolean {
  return SECRET_FIELD.test(
    [field.name, field.title, field.description]
      .filter((t) => typeof t === "string")
      .join(" "),
  );
}

export interface ElicitForm {
  message: string;
  fields: ElicitField[];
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
  if (raw.type === "array") {
    const options = isRecord(raw.items) ? readOptions(raw.items) : undefined;
    return options ? { ...base, kind: "multienum", options } : undefined;
  }
  const options = readOptions(raw);
  if (options && raw.type === "string")
    return { ...base, kind: "enum", options };
  switch (raw.type) {
    case "boolean":
      return { ...base, kind: "boolean" };
    case "number":
    case "integer":
      return {
        ...base,
        kind: raw.type,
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
 * The form of a request, or undefined when it is not one a person can fill in:
 * url mode, no fields, or a field type the spec's flat schema does not allow.
 */
export function parseElicitationForm(
  params: Record<string, unknown> | undefined,
): ElicitForm | undefined {
  if (!params || params.mode === "url") return undefined;
  const schema = params.requestedSchema;
  if (!isRecord(schema) || !isRecord(schema.properties)) return undefined;
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const fields: ElicitField[] = [];
  for (const [name, raw] of Object.entries(schema.properties)) {
    const field = readField(name, raw, required.has(name));
    if (!field) return undefined;
    fields.push(field);
  }
  if (fields.length === 0) return undefined;
  return {
    message: typeof params.message === "string" ? params.message : "",
    fields,
  };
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
