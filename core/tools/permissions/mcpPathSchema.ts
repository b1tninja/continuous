import { COMMAND_LIMITS } from "./commandLimits";

/**
 * Which arguments of an MCP tool name a path, read from the tool's own JSON
 * schema (`inputSchema`, in core `function.parameters`). Deterministic
 * evidence only, from what the server declared:
 *
 * - `format: "uri"`, `"uri-reference"` or `"file-uri"` (a value that is a
 *   non-file URL is still not a path: deputyTargets drops it)
 * - a description that uses a conservative path vocabulary ("path to",
 *   "file path", "directory to", "folder of"...)
 * - the property's name, which deputyTargets already judges
 *
 * The evidence is looked for wherever the schema describes the value: see
 * `schemaReader`.
 *
 * The schema is the server's claim, so it can only add arguments to judge,
 * never remove one: a server that describes its path as something else is
 * still covered by the name rule. The result is ask-only evidence.
 */
export type JsonSchema = Record<string, any>;

const PATH_FORMATS = new Set(["uri", "uri-reference", "file-uri", "iri"]);

const PATH_WORDS =
  /\b(?:(?:absolute|relative|full|local|file|directory|dir|folder)\s+paths?|paths?\s+(?:to|of|for|in)\b|(?:file|folder|directory)\s*name|(?:directory|folder|dir)\s+(?:to|of|containing|where)\b|file\s+(?:to|at)\b|filesystem\s+location|file:\/\/)/i;

const isSchema = (node: unknown): node is JsonSchema =>
  !!node && typeof node === "object" && !Array.isArray(node);

const own = (o: unknown, key: string): unknown =>
  isSchema(o) && Object.prototype.hasOwnProperty.call(o, key)
    ? o[key]
    : undefined;

/** Keywords whose schemas describe the same value as the schema that holds them */
const SAME_VALUE_LISTS = ["anyOf", "oneOf", "allOf"];
const SAME_VALUE = ["if", "then", "else"];

function saysPathItself(s: JsonSchema): boolean {
  if (typeof s.format === "string" && PATH_FORMATS.has(s.format)) return true;
  return typeof s.description === "string" && PATH_WORDS.test(s.description);
}

/**
 * Reads one tool's schema: which strings it calls a path, and the schema of a
 * property and of an array item. `root` is the whole schema, which a local
 * `$ref` (`#/$defs/Loc`) points into.
 */
export interface SchemaReader {
  /** Does the schema at `node` say its string is a path or a file URI? */
  saysPath(node: unknown): boolean;
  /** The schema for `key` of an object value */
  property(parent: unknown, key: string): unknown;
  /** The schema for item `index` of an array value */
  item(node: unknown, index: number): unknown;
  /** Set when part of the schema was not followed: what, in words */
  unfollowed?: string;
}

/**
 * A schema is followed wherever it describes a value: through `anyOf`,
 * `oneOf`, `allOf`, `if`/`then`/`else`, `dependentSchemas` and a local `$ref`;
 * into `properties`, `patternProperties`, `additionalProperties` and
 * `unevaluatedProperties`; and into `items` (one schema or a tuple),
 * `prefixItems`, `additionalItems`, `unevaluatedItems` and `contains`.
 * Alternatives are joined, never chosen between: any one of them that calls a
 * string a path is enough. The one bound is on the alternatives in one place
 * (`COMMAND_LIMITS.mcpSchemaAlternatives`), and passing it sets `unfollowed`.
 */
export function schemaReader(root?: unknown): SchemaReader {
  const flat = new WeakMap<object, JsonSchema[]>();
  const says = new WeakMap<object, boolean>();
  const props = new WeakMap<object, Map<string, unknown>>();
  const items = new WeakMap<object, Map<number, unknown>>();

  const pointed = (ref: unknown): unknown => {
    if (typeof ref !== "string" || !/^#(\/|$)/.test(ref)) return undefined;
    let at: unknown = root;
    for (const part of ref.split("/").slice(1)) {
      let key = part;
      try {
        key = decodeURIComponent(part);
      } catch {
        // Not percent-encoded: the segment as written.
      }
      key = key.replace(/~1/g, "/").replace(/~0/g, "~");
      at = Array.isArray(at) ? at[Number(key)] : own(at, key);
    }
    return at;
  };

  /** `node` and every schema that describes the same value as it does */
  const alternatives = (node: unknown): JsonSchema[] => {
    if (!isSchema(node)) return [];
    const known = flat.get(node);
    if (known) return known;
    const out = new Set<JsonSchema>();
    const queue: unknown[] = [node];
    while (queue.length > 0) {
      const s = queue.pop();
      if (!isSchema(s) || out.has(s)) continue;
      if (out.size >= COMMAND_LIMITS.mcpSchemaAlternatives) {
        reader.unfollowed = `a schema with more than ${COMMAND_LIMITS.mcpSchemaAlternatives} alternatives in one place`;
        break;
      }
      out.add(s);
      for (const key of SAME_VALUE_LISTS) {
        const list = own(s, key);
        if (Array.isArray(list)) for (const n of list) queue.push(n);
      }
      for (const key of SAME_VALUE) queue.push(own(s, key));
      const dependent = own(s, "dependentSchemas");
      if (isSchema(dependent)) {
        for (const key of Object.keys(dependent)) queue.push(dependent[key]);
      }
      queue.push(pointed(own(s, "$ref")));
    }
    const list = [...out];
    flat.set(node, list);
    return list;
  };

  /** One schema that stands for all of `found`, or undefined for none */
  const joined = (found: Set<unknown>): unknown => {
    if (found.size <= 1) return found.values().next().value;
    return { anyOf: [...found] };
  };

  const propertyOf = (s: JsonSchema, key: string, found: Set<unknown>) => {
    let matched = false;
    const add = (n: unknown) => {
      if (!isSchema(n)) return;
      matched = true;
      found.add(n);
    };
    add(own(own(s, "properties"), key));
    // A server's pattern is not run against a name the model chose: every
    // pattern counts as matching, which can only add a string to judge.
    const patterns = own(s, "patternProperties");
    if (isSchema(patterns)) {
      for (const pattern of Object.keys(patterns)) add(patterns[pattern]);
    }
    if (!matched) add(own(s, "additionalProperties"));
    add(own(s, "unevaluatedProperties"));
  };

  /** How many leading items the tuples of these schemas name one by one */
  const tupleLength = (list: JsonSchema[]): number => {
    let n = 0;
    for (const s of list) {
      for (const key of ["prefixItems", "items"]) {
        const tuple = own(s, key);
        if (Array.isArray(tuple)) n = Math.max(n, tuple.length);
      }
    }
    return n;
  };

  const itemOf = (s: JsonSchema, index: number, found: Set<unknown>) => {
    const add = (n: unknown) => {
      if (isSchema(n)) found.add(n);
    };
    const prefix = own(s, "prefixItems");
    const tuple = own(s, "items");
    if (Array.isArray(prefix) && index >= 0 && index < prefix.length) {
      add(prefix[index]);
    } else if (Array.isArray(tuple)) {
      if (index >= 0 && index < tuple.length) add(tuple[index]);
      else add(own(s, "additionalItems"));
    } else add(tuple);
    add(own(s, "unevaluatedItems"));
    add(own(s, "contains"));
  };

  const reader: SchemaReader = {
    saysPath(node) {
      if (!isSchema(node)) return false;
      let answer = says.get(node);
      if (answer === undefined) {
        answer = alternatives(node).some(saysPathItself);
        says.set(node, answer);
      }
      return answer;
    },
    property(parent, key) {
      if (!isSchema(parent)) return undefined;
      let byKey = props.get(parent);
      if (!byKey) props.set(parent, (byKey = new Map()));
      if (byKey.has(key)) return byKey.get(key);
      const found = new Set<unknown>();
      for (const s of alternatives(parent)) propertyOf(s, key, found);
      const node = joined(found);
      byKey.set(key, node);
      return node;
    },
    item(node, index) {
      if (!isSchema(node)) return undefined;
      const list = alternatives(node);
      // Every item past the tuples has the same schema: one entry for them all.
      const slot = index < tupleLength(list) ? index : -1;
      let bySlot = items.get(node);
      if (!bySlot) items.set(node, (bySlot = new Map()));
      if (bySlot.has(slot)) return bySlot.get(slot);
      const found = new Set<unknown>();
      for (const s of list) itemOf(s, slot, found);
      const item = joined(found);
      bySlot.set(slot, item);
      return item;
    },
  };
  return reader;
}

/** Does this property's own schema say its string is a path or a file URI? */
export function schemaSaysPath(node: unknown): boolean {
  return schemaReader(node).saysPath(node);
}
