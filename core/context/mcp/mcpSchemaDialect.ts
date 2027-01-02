/**
 * An MCP tool's `outputSchema` in the form the draft-07 validator of the
 * MCP SDK 1.x reads. MCP's default dialect is JSON Schema 2020-12, and a
 * schema may declare another in `$schema`. Keywords that mean something else
 * in draft-07 are rewritten; those draft-07 cannot express are left out, so
 * the check can miss a fault and does not invent one.
 *
 * The schema comes from the server. Its size and the work its references can
 * cause are bounded, as the specification asks.
 */

type Schema = Record<string, unknown>;
export type SchemaDialect = "2020-12" | "2019-09" | "draft-07";

const MAX_DEPTH = 64;
const MAX_SUBSCHEMAS = 5_000;
/** Subschemas after every reference is followed, cycles counted once. */
const MAX_EXPANDED = 100_000;

const DIALECTS: Record<string, SchemaDialect> = {
  "json-schema.org/draft/2020-12/schema": "2020-12",
  "json-schema.org/draft/2019-09/schema": "2019-09",
  "json-schema.org/draft-07/schema": "draft-07",
  "json-schema.org/draft-06/schema": "draft-07",
};

const ONE = new Set([
  "additionalItems",
  "additionalProperties",
  "contains",
  "else",
  "if",
  "items",
  "not",
  "propertyNames",
  "then",
  "unevaluatedItems",
  "unevaluatedProperties",
]);
const LIST = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const MAP = new Set([
  "$defs",
  "definitions",
  "dependencies",
  "dependentSchemas",
  "patternProperties",
  "properties",
]);
/**
 * `format` is an annotation in 2020-12. `$async` turns a mismatch into a
 * rejected promise nobody waits for. `uniqueItems` compares every pair of
 * objects, which takes a minute for 50,000 of them.
 */
const DROPPED = new Set([
  "format",
  "$async",
  "uniqueItems",
  "$schema",
  "unevaluatedItems",
  "unevaluatedProperties",
  "$dynamicRef",
  "$dynamicAnchor",
  "$recursiveRef",
  "$recursiveAnchor",
  "minContains",
  "maxContains",
]);

export const isSchemaObject = (v: unknown): v is Schema =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The dialect a schema declares; 2020-12 without one. Throws for any other. */
export function schemaDialect(schema: Schema): SchemaDialect {
  const declared = schema.$schema;
  if (typeof declared !== "string") return "2020-12";
  const key = declared.replace(/^https?:\/\//, "").replace(/#$/, "");
  const dialect = Object.prototype.hasOwnProperty.call(DIALECTS, key)
    ? DIALECTS[key]
    : undefined;
  if (!dialect) {
    throw new Error(
      `the JSON Schema dialect ${declared.slice(0, 100)} is not supported`,
    );
  }
  return dialect;
}

interface Walk {
  dialect: SchemaDialect;
  /** Original subschema to its rewritten copy. */
  seen: Map<object, Schema>;
  refs: { from: Schema; ref: string }[];
  /** A subschema was moved to another keyword. */
  moved: boolean;
}

const MOVED = /\/(prefixItems|items|additionalItems|dependent\w*)(\/|$)/;

/** Rewrites what differs between the dialects, in place on the copy. */
function adapt(out: Schema, walk: Walk): void {
  const { dialect } = walk;
  if (dialect === "draft-07") return;
  const { prefixItems, dependentRequired, dependentSchemas } = out;
  if (
    [prefixItems, dependentSchemas, out.additionalItems].some(
      (v) => v !== undefined,
    )
  ) {
    walk.moved = true;
  }
  delete out.prefixItems;
  delete out.dependentRequired;
  delete out.dependentSchemas;
  if (dialect === "2020-12") {
    delete out.additionalItems;
    if (Array.isArray(prefixItems) && prefixItems.length) {
      if (out.items !== undefined) out.additionalItems = out.items;
      out.items = prefixItems;
    }
  }
  if (isSchemaObject(dependentRequired) || isSchemaObject(dependentSchemas)) {
    const deps = new Map<string, unknown>(
      Object.entries(isSchemaObject(out.dependencies) ? out.dependencies : {}),
    );
    for (const [k, v] of Object.entries({
      ...(dependentRequired as Schema),
    })) {
      deps.set(k, v);
    }
    for (const [k, v] of Object.entries({
      ...(dependentSchemas as Schema),
    })) {
      const before = deps.get(k);
      deps.set(
        k,
        before === undefined
          ? v
          : {
              allOf: [Array.isArray(before) ? { required: before } : before, v],
            },
      );
    }
    out.dependencies = Object.fromEntries(deps);
  }
}

function rewrite(node: unknown, walk: Walk, depth: number): unknown {
  if (!isSchemaObject(node)) return node;
  if (depth > MAX_DEPTH) throw new Error("the schema is nested too deeply");
  if (walk.seen.size >= MAX_SUBSCHEMAS) {
    throw new Error("the schema has too many parts");
  }
  const out: Schema = {};
  walk.seen.set(node, out);
  const sub = (v: unknown) => rewrite(v, walk, depth + 1);
  const entries: [string, unknown][] = [];
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED.has(key)) continue;
    // `contains` alone would be stricter than with a count of its own
    if (
      key === "contains" &&
      walk.dialect !== "draft-07" &&
      (node.minContains !== undefined || node.maxContains !== undefined)
    ) {
      continue;
    }
    if (key === "$ref" && typeof value === "string") {
      walk.refs.push({ from: out, ref: value });
    }
    if (LIST.has(key) || (key === "items" && Array.isArray(value))) {
      entries.push([key, Array.isArray(value) ? value.map(sub) : value]);
    } else if (ONE.has(key)) entries.push([key, sub(value)]);
    else if (MAP.has(key) && isSchemaObject(value)) {
      entries.push([
        key,
        Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sub(v)])),
      ]);
    } else entries.push([key, value]);
  }
  // defineProperty semantics: a key named __proto__ stays a key
  for (const [key, value] of entries) {
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  adapt(out, walk);
  return out;
}

function pointerTarget(root: unknown, ref: string): unknown {
  let at = root;
  for (const raw of decodeURIComponent(ref.slice(2)).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (typeof at !== "object" || at === null) return undefined;
    if (!Object.prototype.hasOwnProperty.call(at, key)) return undefined;
    at = (at as Schema)[key];
  }
  return at;
}

/** The subschemas directly inside a rewritten one. */
function childrenOf(node: Schema): Schema[] {
  const found: unknown[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value) && (LIST.has(key) || key === "items")) {
      found.push(...value);
    } else if (ONE.has(key)) found.push(value);
    else if (MAP.has(key) && key !== "$defs" && key !== "definitions") {
      if (isSchemaObject(value)) found.push(...Object.values(value));
    }
  }
  return found.filter(isSchemaObject);
}

/**
 * Resolves the references and bounds the work they add up to. A reference
 * must name a subschema of this document: nothing is fetched, and nothing
 * the walk did not see is validated.
 */
function checkRefs(root: Schema, copy: Schema, walk: Walk): void {
  const targets = new Map<Schema, Schema>();
  for (const { from, ref } of walk.refs) {
    if (ref !== "#" && !ref.startsWith("#/")) {
      throw new Error(
        `the reference ${ref.slice(0, 100)} is not a path inside the schema`,
      );
    }
    const target = ref === "#" ? root : pointerTarget(root, ref);
    if (typeof target === "boolean") continue;
    const to = isSchemaObject(target) ? walk.seen.get(target) : undefined;
    if (!to)
      throw new Error(`the reference ${ref.slice(0, 100)} leads nowhere`);
    targets.set(from, to);
  }
  const cost = new Map<Schema, number>();
  const costOf = (node: Schema): number => {
    const known = cost.get(node);
    if (known !== undefined) return known;
    cost.set(node, 1);
    let total = 1;
    const to = targets.get(node);
    for (const next of to ? [to, ...childrenOf(node)] : childrenOf(node)) {
      total += costOf(next);
      if (total > MAX_EXPANDED) {
        throw new Error("the schema's references repeat too much work");
      }
    }
    cost.set(node, total);
    return total;
  };
  costOf(copy);
}

/** `schema` as draft-07. Throws, with the reason, when it cannot be checked. */
export function readableSchema(schema: Schema): Schema {
  const walk: Walk = {
    dialect: schemaDialect(schema),
    seen: new Map(),
    refs: [],
    moved: false,
  };
  const copy = rewrite(schema, walk, 0) as Schema;
  if (walk.refs.length) {
    for (const node of walk.seen.keys()) {
      // An inner `$id` gives the references below it another base
      if (node !== schema && (node as Schema).$id !== undefined) {
        throw new Error("the schema has an $id inside it");
      }
    }
    // A path through a rewritten keyword would point elsewhere now
    if (walk.moved && walk.refs.some(({ ref }) => MOVED.test(ref))) {
      throw new Error("a reference into a keyword rewritten for checking");
    }
  }
  delete copy.$id;
  checkRefs(schema, copy, walk);
  return copy;
}
