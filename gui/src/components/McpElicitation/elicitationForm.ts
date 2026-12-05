import {
  coerceAnswer,
  looksLikeSecretField,
  type ElicitField,
} from "core/context/mcp/mcpElicitationForm";

/** What the person has typed or picked: text for one value, a list for many. */
export type FormValues = Record<string, string | string[]>;

/** A secret is never pre-filled: the server's default for it stays unseen. */
export function isSecret(field: ElicitField): boolean {
  return looksLikeSecretField(field);
}

/** The server's own default as the form shows it, or undefined when it has none. */
export function defaultText(field: ElicitField): string | undefined {
  const d = field.default;
  if (d === undefined || d === null) return undefined;
  if (field.kind === "multienum") {
    if (!Array.isArray(d)) return undefined;
    return d
      .map((v) => field.options?.find((o) => o.value === String(v))?.label ?? v)
      .join(", ");
  }
  if (field.kind === "enum") {
    const value = String(d);
    return field.options?.find((o) => o.value === value)?.label ?? value;
  }
  return String(d);
}

/** What each field starts as: the server's default, except for a secret. */
export function initialValues(fields: ElicitField[]): FormValues {
  const values: FormValues = {};
  for (const field of fields) {
    const d = field.default;
    if (field.kind === "multienum") {
      const known = new Set(field.options?.map((o) => o.value));
      values[field.name] =
        !isSecret(field) && Array.isArray(d)
          ? d.map(String).filter((v) => known.has(v))
          : [];
    } else if (d === undefined || d === null || isSecret(field)) {
      values[field.name] = "";
    } else if (field.kind === "enum") {
      const value = String(d);
      values[field.name] = field.options?.some((o) => o.value === value)
        ? value
        : "";
    } else {
      values[field.name] = String(d);
    }
  }
  return values;
}

export interface FormResult {
  /** Keyed by field name; empty when the form is sound */
  errors: Record<string, string>;
  content: Record<string, unknown>;
}

/**
 * Check one field the way core will (coerceAnswer), so the person sees a
 * problem before submitting. The server's schema stays the authority: core
 * checks the finished form again.
 */
export function checkField(
  field: ElicitField,
  value: string | string[] | undefined,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (field.kind === "multienum") {
    const chosen = Array.isArray(value) ? value : [];
    const known = new Set(field.options?.map((o) => o.value));
    if (chosen.some((v) => !known.has(v))) {
      return { ok: false, error: `"${field.title}" has an unknown choice` };
    }
    if (chosen.length === 0 && field.required) {
      return { ok: false, error: `"${field.title}" is required` };
    }
    return { ok: true, value: chosen.length === 0 ? undefined : chosen };
  }
  return coerceAnswer(field, typeof value === "string" ? value : "");
}

export function answerFromValues(
  fields: ElicitField[],
  values: FormValues,
): FormResult {
  const errors: Record<string, string> = {};
  const content: Record<string, unknown> = {};
  for (const field of fields) {
    const result = checkField(field, values[field.name]);
    if (!result.ok) errors[field.name] = result.error;
    else if (result.value !== undefined) content[field.name] = result.value;
  }
  return { errors, content };
}
