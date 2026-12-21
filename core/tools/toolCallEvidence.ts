/**
 * The evidence record for a malformed tool call: the SHAPE of what arrived,
 * so the next "There is no tool named ." can be explained from the record
 * instead of guessed at. Shared by the IDE (gui/src/redux/thunks) and the
 * terminal agent (extensions/cli/src/stream), which merge a stream the same
 * way (./streamedToolCalls.ts) and so record it the same way.
 *
 * What is kept: which of id / name / index / arguments each delta carried,
 * the lengths of name and arguments, whether a thinking chunk came between,
 * and for an id only whether an earlier delta had the same one. What is never
 * kept: an argument value, an id, message text, a path, a key.
 *
 * Nothing is recorded for a clean reply: the recorder only counts and keeps a
 * bounded list of numbers, and `buildToolCallEvidence` returns undefined when
 * no condition fired.
 */
import { namelessToolCallResult, toolArgumentKeys } from "./unknownTool";

/** How many deltas, from the start of a reply, the record lists. */
export const EVIDENCE_HEAD_DELTAS = 40;
/** How many deltas, from the end of a reply, the record lists after those. */
export const EVIDENCE_TAIL_DELTAS = 10;
/** Distinct ids the recorder remembers to tell "same as an earlier delta". */
const MAX_REMEMBERED_IDS = 64;
/** The longest result text kept, per call. */
const MAX_RESULT_CHARS = 600;
/** The most calls listed. */
const MAX_CALLS = 20;

/** What one streamed delta carried. */
export interface DeltaShape {
  /** Position in the reply's deltas, from 0. */
  at: number;
  /**
   * `none`: the delta had no id. `first`: an id not seen before in this
   * reply. `same-as-N`: the id of the delta at position N.
   */
  id: string;
  nameLength: number;
  /** The stream index the delta carried, when it carried one. */
  index?: number;
  argumentsLength: number;
  /** A thinking chunk arrived since the previous delta. */
  thinkingBefore: boolean;
}

/** The parts of a delta the recorder reads (core's ToolCallDelta). */
export interface RecordedDelta {
  id?: string;
  index?: number;
  function?: { name?: string; arguments?: string };
}

/**
 * Per-reply recorder of delta shapes, fed from the code that receives the
 * chunks (never from a reducer). Bounded: the first
 * `EVIDENCE_HEAD_DELTAS` and a ring of the last `EVIDENCE_TAIL_DELTAS`.
 */
export class ToolCallDeltaRecorder {
  private total = 0;
  private head: DeltaShape[] = [];
  private tail: DeltaShape[] = [];
  private ids = new Map<string, number>();
  private thinking = false;

  /** Start of a new reply. */
  reset(): void {
    this.total = 0;
    this.head = [];
    this.tail = [];
    this.ids.clear();
    this.thinking = false;
  }

  noteThinking(): void {
    // Only between deltas counts: thinking before the first delta is the
    // usual order and says nothing
    if (this.total > 0) this.thinking = true;
  }

  noteDelta(delta: RecordedDelta): void {
    const at = this.total++;
    const id = delta.id || "";
    let idShape = "none";
    if (id) {
      const earlier = this.ids.get(id);
      if (earlier !== undefined) {
        idShape = `same-as-${earlier}`;
      } else {
        idShape = "first";
        if (this.ids.size < MAX_REMEMBERED_IDS) this.ids.set(id, at);
      }
    }
    const shape: DeltaShape = {
      at,
      id: idShape,
      nameLength: delta.function?.name?.length ?? 0,
      ...(typeof delta.index === "number" ? { index: delta.index } : {}),
      argumentsLength: delta.function?.arguments?.length ?? 0,
      thinkingBefore: this.thinking,
    };
    this.thinking = false;
    if (this.head.length < EVIDENCE_HEAD_DELTAS) {
      this.head.push(shape);
      return;
    }
    this.tail.push(shape);
    if (this.tail.length > EVIDENCE_TAIL_DELTAS) this.tail.shift();
  }

  /** How many deltas the reply had. */
  get count(): number {
    return this.total;
  }

  snapshot(): { total: number; shown: DeltaShape[]; omitted: number } {
    const shown = [...this.head, ...this.tail];
    return { total: this.total, shown, omitted: this.total - shown.length };
  }
}

export type EvidenceCondition =
  | "phantom-dropped"
  | "nameless-with-arguments"
  | "tool-not-offered"
  | "arguments-not-object"
  | "arguments-empty-for-required-parameters"
  | "text-format-parse-failed";

/** One call as merged from the reply's deltas. */
export interface MergedCallShape {
  hasName: boolean;
  argumentsLength: number;
  /** `empty` is no text at all; `{}` is an object with no keys. */
  argumentsKind: "object" | "not-object" | "empty";
  /** The call was dropped as a stray delta. */
  dropped: boolean;
  /** The result text the model was given, when there was one. */
  result?: string;
}

/** What `mergedCallShape` needs of a call. */
export interface CallInput {
  name: string;
  /** The arguments as text. */
  args: string | undefined;
  dropped?: boolean;
  /** The tool was offered (true when no list is known). */
  offered?: boolean;
  /** Required parameters of the tool, when it is known. */
  requiredCount?: number;
  result?: string;
}

function argumentsKindOf(text: string): MergedCallShape["argumentsKind"] {
  const trimmed = text.trim();
  if (trimmed === "") return "empty";
  try {
    const value: unknown = JSON.parse(trimmed);
    return value && typeof value === "object" && !Array.isArray(value)
      ? "object"
      : "not-object";
  } catch {
    return "not-object";
  }
}

/** The conditions one call meets, and its shape. */
export function inspectCall(call: CallInput): {
  shape: MergedCallShape;
  conditions: EvidenceCondition[];
} {
  const text = call.args ?? "";
  const kind = argumentsKindOf(text);
  const hasName = call.name.trim() !== "";
  const conditions: EvidenceCondition[] = [];
  if (call.dropped) conditions.push("phantom-dropped");
  else if (!hasName) conditions.push("nameless-with-arguments");
  else if (call.offered === false) conditions.push("tool-not-offered");
  if (!call.dropped && hasName) {
    // `empty` is judged against the tool's required parameters below
    if (kind === "not-object") conditions.push("arguments-not-object");
    else if (
      (kind === "empty" || text.trim() === "{}") &&
      (call.requiredCount ?? 0) > 0
    ) {
      conditions.push("arguments-empty-for-required-parameters");
    }
  }
  const shape: MergedCallShape = {
    hasName,
    argumentsLength: text.length,
    argumentsKind: kind,
    dropped: !!call.dropped,
    ...(call.result ? { result: call.result.slice(0, MAX_RESULT_CHARS) } : {}),
  };
  return { shape, conditions };
}

export interface ToolCallEvidence {
  conditions: EvidenceCondition[];
  provider?: string;
  model?: string;
  format: "native" | "text";
  /** The text-format dialect, when the format is text. */
  dialect?: string;
  reasoning?: boolean;
  toolsOffered: number;
  deltas: { total: number; shown: DeltaShape[]; omitted: number };
  calls: MergedCallShape[];
  /** Extra detail for a parse failure: the parser's own message. */
  parseError?: string;
}

export interface EvidenceInput {
  provider?: string;
  model?: string;
  format: "native" | "text";
  dialect?: string;
  reasoning?: boolean;
  toolsOffered: number;
  recorder: ToolCallDeltaRecorder;
  calls: CallInput[];
  /** The text-format parser threw this. */
  parseError?: unknown;
}

/** The two messages of core/tools/systemMessageTools/toolCodeblocks/parseSystemToolCall.ts. */
export function isTextFormatParseError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^Invalid (tool name|begin arg line)/.test(error.message)
  );
}

/**
 * The record for a reply, or undefined when none of the conditions fired (a
 * clean reply leaves nothing behind).
 */
export function buildToolCallEvidence(
  input: EvidenceInput,
): ToolCallEvidence | undefined {
  const conditions = new Set<EvidenceCondition>();
  const calls: MergedCallShape[] = [];
  for (const call of input.calls.slice(0, MAX_CALLS)) {
    const inspected = inspectCall(call);
    inspected.conditions.forEach((c) => conditions.add(c));
    calls.push(inspected.shape);
  }
  const parseFailed = isTextFormatParseError(input.parseError);
  if (parseFailed) conditions.add("text-format-parse-failed");
  if (conditions.size === 0) return undefined;
  return {
    conditions: [...conditions],
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.model ? { model: input.model } : {}),
    format: input.format,
    ...(input.dialect ? { dialect: input.dialect } : {}),
    ...(input.reasoning !== undefined ? { reasoning: input.reasoning } : {}),
    toolsOffered: input.toolsOffered,
    deltas: input.recorder.snapshot(),
    calls,
    // The parser's two fixed messages, nothing from the model's text
    ...(parseFailed ? { parseError: (input.parseError as Error).message } : {}),
  };
}

/** The result a call with no name is given, for a record made before it ran. */
export function namelessResultFor(args: string | undefined): string {
  return namelessToolCallResult(toolArgumentKeys(args ?? ""));
}

function deltaLine(d: DeltaShape): string {
  return [
    `#${d.at}`,
    `id=${d.id}`,
    `name=${d.nameLength}`,
    `index=${d.index ?? "none"}`,
    `args=${d.argumentsLength}`,
    d.thinkingBefore ? "thinking-before" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const unspecified = (value: string | number | boolean | undefined): string =>
  value === undefined || value === "" ? "unspecified" : String(value);

/** One line, for a log. */
export function summarizeToolCallEvidence(e: ToolCallEvidence): string {
  return `Malformed tool call (${e.conditions.join(", ")}): ${e.deltas.total} deltas, ${e.calls.length} merged calls, ${unspecified(e.provider)} ${unspecified(e.model)}, ${e.format} tools`;
}

/** The record as text a person can copy and send. */
export function formatToolCallEvidence(e: ToolCallEvidence): string {
  const lines = [
    "Tool call evidence (shapes only: no arguments, ids or message text)",
    `Conditions: ${e.conditions.join(", ")}`,
    `Provider: ${unspecified(e.provider)}`,
    `Model: ${unspecified(e.model)}`,
    `Tools: ${e.format}, dialect ${unspecified(e.dialect)}, ${e.toolsOffered} offered`,
    `Reasoning: ${e.reasoning === undefined ? "unspecified" : e.reasoning ? "on" : "off"}`,
  ];
  if (e.parseError) lines.push(`Parser: ${e.parseError}`);
  lines.push(
    `Deltas: ${e.deltas.total} in arrival order` +
      (e.deltas.omitted > 0
        ? ` (${e.deltas.omitted} omitted between the first ${EVIDENCE_HEAD_DELTAS} and the last ${EVIDENCE_TAIL_DELTAS})`
        : ""),
  );
  let previous = -1;
  for (const d of e.deltas.shown) {
    if (previous >= 0 && d.at !== previous + 1) lines.push("  ...");
    lines.push(`  ${deltaLine(d)}`);
    previous = d.at;
  }
  lines.push(`Merged calls: ${e.calls.length}`);
  e.calls.forEach((c, i) => {
    lines.push(
      `  call ${i}: name ${c.hasName ? "present" : "missing"}, arguments ${c.argumentsLength} chars (${c.argumentsKind})${c.dropped ? ", dropped as a stray delta" : ""}`,
    );
    lines.push(`    result given to the model: ${unspecified(c.result)}`);
  });
  return lines.join("\n");
}
