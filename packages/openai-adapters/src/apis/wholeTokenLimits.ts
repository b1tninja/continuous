/**
 * Token-limit fields are integers on the wire. Anthropic and OpenAI accept
 * 3554.64 and round it; Bedrock Mantle's server does not: "Failed to
 * deserialize the JSON body into the target type: Invalid 'max_tokens':
 * invalid type: floating point `3554.64`, expected i64". A fraction reaches
 * the body when a cap is computed from a window (a share of it, or the room
 * left after a prompt counted with a per-family factor).
 */
const TOKEN_LIMIT_FIELDS = [
  "max_tokens",
  "max_completion_tokens",
  "max_output_tokens",
] as const;

/** A token count as a whole number, rounded down; anything else is unchanged. */
export function wholeTokens<T>(value: T): T {
  return typeof value === "number" && Number.isFinite(value)
    ? (Math.floor(value) as unknown as T)
    : value;
}

/**
 * The body with every token-limit field at most `ceiling` (the most output a
 * model said it takes). Never raises a field, and never adds one. Returns the
 * same object.
 */
export function capTokenLimits<T extends object>(
  body: T,
  ceiling: number | undefined,
): T {
  if (ceiling === undefined) return body;
  const fields = body as Record<string, unknown>;
  for (const key of TOKEN_LIMIT_FIELDS) {
    const value = fields[key];
    if (typeof value === "number" && value > ceiling) fields[key] = ceiling;
  }
  return body;
}

/**
 * The body with every token-limit field a whole number. Returns the same
 * object when nothing needed changing, and never adds a field.
 */
export function withWholeTokenLimits<T extends object>(body: T): T {
  const fields = body as Record<string, unknown>;
  for (const key of TOKEN_LIMIT_FIELDS) {
    const value = fields[key];
    if (typeof value === "number" && !Number.isInteger(value)) {
      fields[key] = wholeTokens(value);
    }
  }
  return body;
}
