import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";

import { cleanMcpText } from "../../tools/mcpDescriptionLimits";
import { noteMcpResult } from "../../tools/mcpToolResult";
import { isSchemaObject, readableSchema } from "./mcpSchemaDialect";

/**
 * TR28: a tool result's `structuredContent` is checked against the tool's
 * `outputSchema`, as the specification asks of clients. On a mismatch the
 * result is kept and a notice in front of it says what does not match. The
 * tool did run, and one stray value in an otherwise sound answer is the usual
 * cause, so neither failing the call nor withholding the answer serves the
 * person.
 *
 * This replaces the SDK's own check, which fails the whole call after the
 * tool ran, knows only the tools of the last page listed, and does not exist
 * for 2026-07-28 servers.
 */

/** Larger schemas and results are not checked. */
const MAX_SCHEMA_CHARS = 200_000;
const MAX_CONTENT_CHARS = 2_000_000;
const MAX_REASON_CHARS = 300;
const MAX_CACHED = 200;
/** A check slower than this is not made again for that schema. */
const SLOW_CHECK_MS = 1_000;

type Check =
  | { validate: (value: unknown) => string | undefined; reported?: boolean }
  | { unusable: string; reported?: boolean };

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const oneLine = (text: string) =>
  cleanMcpText(text, MAX_REASON_CHARS).text.replace(/\s+/g, " ");

type Engine = new (options: object) => never;
let engine: Engine | null | undefined;

/**
 * A validator for one schema. Its engine is built from the class of the SDK's
 * own, so it stops at the first fault and writes nothing to the console.
 */
function validatorFor(schema: Record<string, unknown>) {
  const readable = readableSchema(schema);
  if (engine === undefined) {
    const shared = new AjvJsonSchemaValidator() as unknown as {
      _ajv?: object;
    };
    engine = (shared._ajv?.constructor as Engine | undefined) ?? null;
  }
  const provider = engine
    ? new AjvJsonSchemaValidator(
        new engine({
          strict: false,
          validateFormats: false,
          validateSchema: false,
          allErrors: false,
          logger: false,
        }),
      )
    : new AjvJsonSchemaValidator();
  return provider.getValidator(readable as never);
}

function compile(schema: Record<string, unknown>): Check {
  try {
    const validate = validatorFor(schema);
    return {
      validate: (value) => {
        const result = validate(value);
        return result.valid ? undefined : (result.errorMessage ?? "mismatch");
      },
    };
  } catch (e) {
    return { unusable: reasonOf(e) };
  }
}

const checks = new Map<string, Check>();

function checkFor(key: string, schema: Record<string, unknown>): Check {
  let check = checks.get(key);
  if (!check) {
    check = compile(schema);
    if (checks.size >= MAX_CACHED) checks.delete(checks.keys().next().value!);
    checks.set(key, check);
  }
  return check;
}

export interface OutputVerdict {
  /** What does not match. */
  mismatch?: string;
  /** Why the schema cannot be checked; said once per schema. */
  unchecked?: string;
}

function unchecked(check: Check): OutputVerdict {
  if (!("unusable" in check) || check.reported) return {};
  check.reported = true;
  return { unchecked: oneLine(check.unusable) };
}

/** How `content` stands against `schema`. Empty when it matches. */
export function checkOutput(schema: unknown, content: unknown): OutputVerdict {
  if (!isSchemaObject(schema)) return {};
  let key: string;
  try {
    key = JSON.stringify(schema);
    if (key.length > MAX_SCHEMA_CHARS) return {};
    if (JSON.stringify(content).length > MAX_CONTENT_CHARS) return {};
  } catch {
    return {};
  }
  const check = checkFor(key, schema);
  if ("unusable" in check) return unchecked(check);
  const started = Date.now();
  let verdict: OutputVerdict;
  try {
    const mismatch = check.validate(content);
    verdict = mismatch === undefined ? {} : { mismatch };
  } catch (e) {
    const failed = { unusable: reasonOf(e) };
    checks.set(key, failed);
    return unchecked(failed);
  }
  if (Date.now() - started > SLOW_CHECK_MS) {
    checks.set(key, { unusable: "checking it takes too long" });
  }
  return verdict;
}

export function outputMismatchNotice(reason: string): string {
  return `Note: the tool ran, but its structured result does not match the output schema the tool declared (${oneLine(reason)}). The result is shown as the server sent it.`;
}

/**
 * The result as it is passed on: itself, or a copy that `mcpToolResultItems`
 * puts a notice in front of. `log` hears once about a schema that cannot be
 * checked.
 */
export function checkedMcpResult<T>(
  result: T,
  tool: unknown,
  log?: (line: string) => void,
): T {
  const { outputSchema, name } = (tool ?? {}) as {
    outputSchema?: unknown;
    name?: unknown;
  };
  if (!outputSchema || !isSchemaObject(result)) return result;
  const { structuredContent, isError } = result;
  if (structuredContent === undefined || isError === true) return result;
  const { mismatch, unchecked: why } = checkOutput(
    outputSchema,
    structuredContent,
  );
  if (why) {
    log?.(
      `Results of ${oneLine(String(name ?? "a tool"))} are not checked against its output schema: ${why}`,
    );
  }
  if (mismatch === undefined) return result;
  const copy = { ...result };
  noteMcpResult(copy, {
    description: "Output schema mismatch",
    content: outputMismatchNotice(mismatch),
  });
  return copy as T;
}

/**
 * Turns the SDK client's own check off, before it lists tools. The SDK has no
 * option for that, so its private fields are replaced: it compiles no schema
 * (one it cannot read would fail the whole list) and remembers none.
 */
export function withoutSdkOutputCheck<C>(client: C): C {
  const sdk = client as {
    _jsonSchemaValidator?: unknown;
    _cachedToolOutputValidators?: unknown;
  } | null;
  if (sdk?._cachedToolOutputValidators instanceof Map) {
    sdk._jsonSchemaValidator = { getValidator: () => undefined };
    sdk._cachedToolOutputValidators = new Map();
  }
  return client;
}
