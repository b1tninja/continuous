/**
 * The shape of a correct call, for the result of a call whose arguments were
 * wrong. A model that just failed a call is far more likely to fail the next
 * one (29% after a failure against 5% after a success in the owner's
 * sessions): it imitates the broken call in front of it. Naming the
 * parameters and showing one short example puts a correct call there instead.
 */

interface UsageTool {
  function: {
    name: string;
    parameters?: Record<string, any>;
  };
  systemMessageDescription?: { exampleArgs?: Array<[string, unknown]> };
}

/** Longer example values are cut, so the note stays short. */
const EXAMPLE_VALUE_CHARS = 120;

function typeOf(schema: Record<string, any> | undefined): string {
  const t = schema?.type;
  if (Array.isArray(t)) return t.join(" | ");
  if (t === "array") {
    const items = schema?.items;
    return items?.type === "object" && items.properties
      ? `array of ${shapeOf(items)}`
      : `array of ${typeOf(items)}`;
  }
  return typeof t === "string" ? t : "any";
}

function shapeOf(schema: Record<string, any>): string {
  const props: Record<string, any> = schema.properties ?? {};
  const required: string[] = Array.isArray(schema.required)
    ? schema.required
    : [];
  const fields = Object.entries(props).map(
    ([name, s]) =>
      `"${name}"${required.includes(name) ? "" : "?"}: ${typeOf(s)}`,
  );
  return `{${fields.join(", ")}}`;
}

/** An example value as JSON: "true" and JSON arrays become what they say. */
function exampleValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (/^(true|false|-?\d+(\.\d+)?)$/.test(trimmed) || /^[[{]/.test(trimmed)) {
    try {
      return JSON.parse(trimmed);
    } catch {}
  }
  return value.length > EXAMPLE_VALUE_CHARS
    ? `${value.slice(0, EXAMPLE_VALUE_CHARS)}...`
    : value;
}

/**
 * "X takes {...}. For example: X({...})", or undefined for a tool without a
 * parameter schema.
 */
export function toolCallUsage(tool: UsageTool | undefined): string | undefined {
  const params = tool?.function?.parameters;
  if (!tool || !params?.properties) return undefined;
  const name = tool.function.name;
  const lines = [`${name} takes ${shapeOf(params)}.`];
  const example = tool.systemMessageDescription?.exampleArgs;
  if (example?.length) {
    const args = Object.fromEntries(
      example.map(([k, v]) => [k, exampleValue(v)]),
    );
    lines.push(`For example: ${name}(${JSON.stringify(args)})`);
  }
  return lines.join("\n");
}
