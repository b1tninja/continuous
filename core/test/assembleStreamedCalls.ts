import type { ToolCallDelta } from "../index.js";
import { matchStreamedToolCall } from "../tools/streamedToolCalls.js";

/** A tool call as the consumers assemble it from a stream's deltas. */
export interface AssembledCall {
  id: string;
  index?: number;
  name: string;
  args: string;
}

/**
 * Merges streamed tool-call deltas into calls the way the IDE's reducer
 * (gui/src/redux/slices/sessionSlice.ts, gui/src/util/toolCallState.ts) and the
 * CLI do: which call a delta belongs to is decided by the shared matcher in
 * core/tools/streamedToolCalls.ts; the name and the arguments are merged as
 * the reducer merges them. For the live suites and the replays of captured
 * streams, which assert on what the consumers end up with.
 */
export function assembleStreamedCalls(
  deltas: readonly ToolCallDelta[],
): AssembledCall[] {
  const calls: AssembledCall[] = [];
  for (const delta of deltas) {
    const { at, dropId } = matchStreamedToolCall(delta, calls);
    const nameDelta = delta.function?.name ?? "";
    const argsDelta = delta.function?.arguments ?? "";
    const id = dropId ? undefined : delta.id;
    if (at < 0) {
      calls.push({
        id: id ?? "",
        index: typeof delta.index === "number" ? delta.index : undefined,
        name: nameDelta,
        args: argsDelta,
      });
      continue;
    }
    const call = calls[at];
    // The reducer ignores a delta whose id is another call's
    if (id && call.id && call.id !== id) continue;
    call.id = call.id || id || "";
    if (call.index === undefined && typeof delta.index === "number") {
      call.index = delta.index;
    }
    if (nameDelta.startsWith(call.name)) call.name = nameDelta;
    else if (!call.name.startsWith(nameDelta)) call.name += nameDelta;
    if (!parsesAsJson(call.args)) call.args += argsDelta;
  }
  return calls;
}

export function parsesAsJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The arguments as an object, or undefined when they are not one. */
export function argumentsObject(
  args: string,
): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(args.trim() === "" ? "{}" : args);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The arguments each tool of the live and replayed scenarios requires. */
export const REQUIRED_KEYS: Record<string, string[]> = {
  read_file: ["filepath"],
  ls: ["dirPath"],
  grep_search: ["query"],
};

/**
 * What the merge relies on in a native stream, as a list of problems (empty
 * when none):
 * - every delta carries an id or an index;
 * - every delta without a name shares its id or index with an earlier delta
 *   that had one (a fragment of a call already open);
 * - merged by the shared matcher, every call has a name, and its arguments
 *   parse to an object with the tool's required keys.
 * A stream with fewer calls than asked for has no problem; a call without a
 * name or with unparseable arguments does.
 */
export function nativeStreamProblems(deltas: readonly ToolCallDelta[]) {
  const problems: string[] = [];
  const namedIds = new Set<string>();
  const namedIndexes = new Set<number>();
  deltas.forEach((d, i) => {
    const hasIndex = typeof d.index === "number";
    if (!d.id && !hasIndex) problems.push(`delta ${i} has no id and no index`);
    if (d.function?.name) {
      if (d.id) namedIds.add(d.id);
      if (hasIndex) namedIndexes.add(d.index!);
    } else if (
      !(d.id && namedIds.has(d.id)) &&
      !(hasIndex && namedIndexes.has(d.index!))
    ) {
      problems.push(
        `delta ${i} has no name and continues no earlier named delta (id ${d.id ?? "-"}, index ${d.index ?? "-"})`,
      );
    }
  });
  for (const call of assembleStreamedCalls(deltas)) {
    if (!call.name) {
      problems.push(`a call without a name (arguments ${call.args})`);
      continue;
    }
    const args = argumentsObject(call.args);
    if (!args) {
      problems.push(`${call.name}: arguments do not parse to an object`);
      continue;
    }
    for (const key of REQUIRED_KEYS[call.name] ?? []) {
      if (!(key in args)) problems.push(`${call.name}: missing "${key}"`);
    }
  }
  return problems;
}

/** One compact line of what a stream's deltas carry, as shape.mjs printed. */
export function shapeLine(
  chunks: readonly {
    role?: string;
    content?: unknown;
    toolCalls?: ToolCallDelta[];
  }[],
): string {
  const seq: string[] = [];
  for (const c of chunks) {
    if (c.role === "thinking") {
      if (seq[seq.length - 1] !== "T") seq.push("T");
      continue;
    }
    for (const d of c.toolCalls ?? []) {
      const name = d.function?.name
        ? ",name"
        : d.function?.name === ""
          ? ",name=''"
          : "";
      seq.push(
        `[${d.id ? "id" : "-"}${name}${typeof d.index === "number" ? ",i" + d.index : ""}${d.function?.arguments ? ",args" : ""}]`,
      );
    }
  }
  const compact: { s: string; n: number }[] = [];
  for (const s of seq) {
    const last = compact[compact.length - 1];
    if (last && last.s === s) last.n++;
    else compact.push({ s, n: 1 });
  }
  return compact.map((x) => (x.n > 1 ? `${x.s}x${x.n}` : x.s)).join(" ");
}

/** What went wrong between a model's raw text-format reply and the calls made of it. */
export interface TextStreamReport {
  /** Calls the parser recognised. */
  calls: AssembledCall[];
  /** Call markers in the raw text: `TOOL_NAME:` (the codeblock format) or `[TOOL_CALLS]`. */
  markers: number;
  /** Argument blocks (`END_ARG`) in the raw text. */
  argumentBlocks: number;
  /** Calls with no name. */
  nameless: number;
  /** Argument blocks that reached no call: the call was recognised but its arguments are empty. */
  lostArguments: number;
  /** Call markers no call was made of. */
  unrecognised: number;
  /** Calls whose arguments are not an object (cut off, or not JSON). */
  badArguments: number;
}

export function textStreamReport(
  raw: string,
  calls: AssembledCall[],
): TextStreamReport {
  // A marker with nothing after it starts no call: Ministral has closed a
  // call with `END[TOOL_CALLS]` as the last thing in the reply
  const markers = (raw.match(/(?:TOOL_NAME:|\[TOOL_CALLS\])(?=\s*\S)/g) ?? [])
    .length;
  const argumentBlocks = (raw.match(/END_ARG/g) ?? []).length;
  const keys = calls.reduce(
    (n, c) => n + Object.keys(argumentsObject(c.args) ?? {}).length,
    0,
  );
  return {
    calls,
    markers,
    argumentBlocks,
    nameless: calls.filter((c) => !c.name).length,
    lostArguments: calls.length > 0 ? Math.max(0, argumentBlocks - keys) : 0,
    unrecognised: Math.max(0, markers - calls.length),
    badArguments: calls.filter((c) => !argumentsObject(c.args)).length,
  };
}
