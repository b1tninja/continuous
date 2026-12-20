import { Tool, ToolCallDelta } from "../../..";
import { createDelta } from "../systemToolUtils";
import { TEXT_TOOL_CALL_PROBLEM_KEY } from "../textToolCallProblem";
import { ToolCallParseState } from "../types";
import { ARG_END_LINE, ARG_START, startsToolCall } from "./syntax";
import {
  noArgumentsResult,
  unclosedArgResult,
  noToolNameResult,
  onlyParameter,
  parameterNames,
  valueWithoutNameResult,
} from "./unreadableCall";

/** An argument's text as JSON: a JSON value when it is one, else a string. */
function argValueJson(text: string): string {
  let trimmedValue = text.trim();
  try {
    if (trimmedValue.startsWith("[") || trimmedValue.startsWith("{")) {
      trimmedValue = trimmedValue.replace(
        /"((?:\\[\s\S]|[^"\\])*?)"/g,
        (match) => {
          const content = match.slice(1, -1);
          // Replace unescaped newlines
          return (
            '"' +
            content.replace(/([^\\])\n/g, "$1\\n").replace(/^\n/g, "\\n") +
            '"'
          );
        },
      );
    }
    return JSON.stringify(JSON.parse(trimmedValue));
  } catch (e) {
    return JSON.stringify(trimmedValue);
  }
}

/** The called tool's definition, when the caller passed the offered tools. */
function toolOf(state: ToolCallParseState): Tool | undefined {
  return state.tools?.find((t) => t.function.name === state.toolName);
}

/**
 * A line `key: value` outside any argument block, where key is exactly one
 * of the called tool's parameters (not yet given). Needs the offered tools:
 * without them there is nothing to tell a parameter from other text.
 */
function keyValueArg(
  state: ToolCallParseState,
  text: string,
): { key: string; value: string } | undefined {
  const tool = toolOf(state);
  if (!tool || state.nameless) return undefined;
  const at = text.indexOf(":");
  if (at <= 0) return undefined;
  const key = text.slice(0, at).trim();
  if (!parameterNames(tool).includes(key) || state.processedArgNames.has(key)) {
    return undefined;
  }
  const value = text.slice(at + 1).trim();
  return value ? { key, value } : undefined;
}

function argPrefix(state: ToolCallParseState): string {
  return state.processedArgNames.size === 0 ? "{" : ",";
}

function setProblem(state: ToolCallParseState, problem: string) {
  state.problem ??= problem;
}

/**
 * An argument whose name was held (not a parameter of the tool, or empty)
 * reached END_ARG. With a value under a name, it is kept as written. A name
 * with no value under it, or a value under no name, is one value with no
 * parameter name (`TOOL_ARG: README.md` then END_ARG): it goes to the tool's
 * only required parameter, or its only parameter. Otherwise it is not
 * guessed, and the call is answered with what to write instead.
 */
function finishHeldArg(
  state: ToolCallParseState,
  name: string,
  value: string,
): ToolCallDelta | undefined {
  let key = name;
  let valueText = value;
  if (!name || !value.trim()) {
    const given = name || value.trim();
    const tool = toolOf(state);
    const target = tool ? onlyParameter(tool) : undefined;
    if (!given || !target || state.processedArgNames.has(target)) {
      setProblem(
        state,
        valueWithoutNameResult(
          state.toolName ?? "",
          tool,
          state.argStartLine ?? "",
        ),
      );
      return undefined;
    }
    key = target;
    valueText = given;
  }
  const prefix = argPrefix(state);
  state.processedArgNames.add(key);
  return createDelta(
    "",
    `${prefix}${JSON.stringify(key)}:${argValueJson(valueText)}`,
    state.toolCallId,
  );
}

/** The current argument ends at its END_ARG line. */
function finishArg(state: ToolCallParseState): ToolCallDelta | undefined {
  const value = state.currentArgChunks.join("");
  const name = state.currentArgName ?? "";
  const held = state.heldArgName;
  state.currentArgChunks.length = 0;
  state.currentArgName = undefined;
  state.heldArgName = false;
  if (held) return finishHeldArg(state, name, value);
  state.processedArgNames.add(name);
  return createDelta("", argValueJson(value), state.toolCallId);
}

/** Two deltas of one call as one: their arguments follow each other. */
function joinDeltas(
  state: ToolCallParseState,
  first: ToolCallDelta | undefined,
  second: ToolCallDelta | undefined,
): ToolCallDelta | undefined {
  if (!first) return second;
  if (!second) return first;
  const joined = createDelta(
    "",
    `${first.function?.arguments ?? ""}${second.function?.arguments ?? ""}`,
    state.toolCallId,
  );
  if (second.index !== undefined) joined.index = second.index;
  return joined;
}

/**
 * Where a call starts inside a line, in any accepted spelling: the marker
 * `[TOOL_CALLS]` or a ```tool fence anywhere, `TOOL_NAME:` at the start of
 * the line.
 */
function callStartIn(line: string): number | undefined {
  const at = [
    line.search(/\[tool_calls\]/i),
    line.search(/```tool\b/),
    line.search(/^\s*tool_?name:/i),
  ].filter((i) => i >= 0);
  return at.length > 0 ? Math.min(...at) : undefined;
}

/**
 * Ends the call. A call that could not be read gets, in place of the rest
 * of its arguments, the one key that says what was wrong
 * (textToolCallProblem.ts): it is emitted, so it is answered, and the IDE
 * does not run it.
 */
function closeCall(
  state: ToolCallParseState,
  leading = "",
): ToolCallDelta | undefined {
  state.done = true;
  const tool = toolOf(state);
  if (
    !state.problem &&
    state.processedArgNames.size === 0 &&
    state.strayLines.length > 0 &&
    (!tool || parameterNames(tool).length > 0)
  ) {
    setProblem(
      state,
      noArgumentsResult(state.toolName ?? "", tool, state.strayLines[0]),
    );
  }
  if (state.problem) {
    const args = `${leading}${argPrefix(state)}${JSON.stringify(TEXT_TOOL_CALL_PROBLEM_KEY)}:${JSON.stringify(state.problem)}}`;
    const delta = createDelta("", args, state.toolCallId);
    // A call with no name is told apart from the call before it by its
    // index: a fragment with no name and no index continues the last call
    // (core/tools/streamedToolCalls.ts)
    if (state.nameless && state.callIndex !== undefined) {
      delta.index = state.callIndex;
    }
    return delta;
  }
  if (state.processedArgNames.size > 0) {
    return createDelta("", "}", state.toolCallId);
  }
  return undefined;
}

/*
  Efficiently applies chunks to a tool call state as they come in
  Expects chunks to be broken so that new lines and codeblocks are alone
  For now, this parser collects entire arg before
  This is because support for JSON booleans is tricky otherwise
*/
export function handleToolCallBuffer(
  chunk: string,
  state: ToolCallParseState,
): ToolCallDelta | undefined {
  // Add chunks
  const lineIndex = state.currentLineIndex;
  if (!state.lineChunks[lineIndex]) {
    state.lineChunks[lineIndex] = [];
  }
  state.lineChunks[lineIndex].push(chunk);

  const isNewLine = chunk === "\n";
  if (isNewLine) {
    state.currentLineIndex++;
  }

  const line = state.lineChunks[lineIndex].join("");

  switch (lineIndex) {
    // The first line will be skipped (e.g. ```tool\n)
    case 0:
      // non-standard start sequences will sometimes include stuff in the tool_name line
      const splitBuffer = line.split("\n");
      if (splitBuffer[0]) {
        state.lineChunks[0] = [splitBuffer[0], "\n"];
      }
      if (splitBuffer[1]) {
        state.lineChunks[1] = [splitBuffer[1]];
      }

      state.currentLineIndex = 1;
    // Tool name line - process once line 2 is reached
    case 1:
      if (isNewLine) {
        let name = (line.split(/tool_?name:/i)[1] ?? "").trim();
        // With the offered tools known, a first line that is the name of one
        // of them once a heading mark and a `TOOL_NAME:` prefix are taken
        // off (`ls`, `### ls`, `## TOOL_NAME: ls`) names the call. Models
        // copy whatever the definition's first line looks like.
        if (state.tools) {
          const bare = line
            .replace(/^[#\s]+/, "")
            .replace(/^tool_?name\s*:/i, "")
            .trim();
          if (bare && state.tools.some((t) => t.function.name === bare)) {
            name = bare;
          } else if (!line.trim() && state.fenced) {
            // Blank lines before the name are not the name line
            state.lineChunks[lineIndex] = [];
            state.currentLineIndex = lineIndex;
            return;
          }
        }
        if (!name) {
          // Nothing of a call with no name is read, and nothing is emitted
          // until it ends: it is answered with what to write instead
          state.nameless = true;
          setProblem(state, noToolNameResult(line));
          return;
        }
        state.toolName = name;
        return createDelta(name, "", state.toolCallId);
      }
      return;
    default:
      if (state.isWithinArgStart) {
        if (isNewLine) {
          const text = line.slice(0, -1);
          const start = ARG_START.exec(text);
          const argName = start
            ? text.slice(start.index + start[0].length).trim()
            : "";
          const tool = toolOf(state);
          // A name that is not one of the tool's parameters may be the
          // value itself; it is held until END_ARG shows which
          const held =
            !argName ||
            (tool !== undefined && !parameterNames(tool).includes(argName));
          state.currentArgName = argName;
          state.heldArgName = held;
          state.argStartLine = text;
          state.isWithinArgStart = false;
          if (held) return;
          const argPrefixText = argPrefix(state);
          // The name is model-written text that is spliced into JSON. Quote it
          // so a quote or backslash in the name cannot break the object.
          return createDelta(
            "",
            `${argPrefixText}${JSON.stringify(argName)}:`,
            state.toolCallId,
          );
        }
      } else if (state.currentArgName !== undefined) {
        if (isNewLine) {
          // In a call with no fence, a call start inside an argument's value
          // is never kept as value text: it is another call run into this
          // one (a model that writes no newline between its calls)
          const start = state.fenced ? undefined : callStartIn(line);
          if (start !== undefined) {
            const before = line.slice(0, start);
            const rest = line.slice(start);
            if (/^\s*end_?arg\s*$/i.test(before)) {
              // `END_ARG[TOOL_CALLS]ls`: the argument ends, and this call
              // with it. What follows is read again as the next call.
              const ended = finishArg(state);
              const closed = closeCall(state);
              state.unconsumed = rest;
              return joinDeltas(state, ended, closed);
            }
            // The call start comes before any END_ARG: the argument was
            // never closed, so what was read of it is not a value. The call
            // is refused, and the call start is read again as the next call.
            const name = state.currentArgName ?? "";
            // A name that was not held was already emitted, with no value
            const emitted = !state.heldArgName && name !== "";
            state.currentArgChunks.length = 0;
            state.currentArgName = undefined;
            state.heldArgName = false;
            setProblem(state, unclosedArgResult(state.toolName ?? "", name));
            if (emitted) state.processedArgNames.add(name);
            const closed = closeCall(state, emitted ? "null" : "");
            state.unconsumed = rest;
            return closed;
          }
          // Only a line that is the tag itself ends the argument. A file can
          // contain the letters (backendArgs, appendArgs) without being a tag.
          if (ARG_END_LINE.test(line)) {
            return finishArg(state);
          } else {
            state.currentArgChunks.push(line);
          }
        }
      } else {
        // The closing fence ends the call
        if (line === "```") {
          return closeCall(state);
        }
        if (!isNewLine) {
          // Check for entry into arg
          if (!state.nameless && ARG_START.test(line)) {
            state.isWithinArgStart = true;
          }
          return;
        }
        const text = line.slice(0, -1);
        // A blank line ends the call, as does the fence with spaces around it
        if (text.trim() === "" || text.trim() === "```") {
          return closeCall(state);
        }
        // `key: value` under the name, with key one of the tool's parameters
        // (the form a definition lists them in), is that argument
        const keyed = keyValueArg(state, text);
        if (keyed) {
          const prefix = argPrefix(state);
          state.processedArgNames.add(keyed.key);
          return createDelta(
            "",
            `${prefix}${JSON.stringify(keyed.key)}:${argValueJson(keyed.value)}`,
            state.toolCallId,
          );
        }
        // Inside a fence, a line that is not an argument is part of the call
        if (state.fenced) {
          state.strayLines.push(text);
          return;
        }
        // Without a fence, a line that is not part of the call ends it and is
        // read again as the reply's text, which may start the next call. The
        // first line after the name of a call that takes arguments is its
        // attempt at them.
        const tool = toolOf(state);
        if (
          !startsToolCall(text) &&
          !state.nameless &&
          state.processedArgNames.size === 0 &&
          (!tool || parameterNames(tool).length > 0)
        ) {
          state.strayLines.push(text);
          return closeCall(state);
        }
        state.unconsumed = line;
        return closeCall(state);
      }
  }
}

/**
 * The reply ended with the call open. Its last line is completed (a reply
 * may end on `END_ARG` with no newline). A call still inside an argument
 * was cut off: its arguments are left incomplete, so the IDE refuses it as
 * cut off rather than running it with part of a value or without it.
 */
export function finishToolCallBuffer(
  state: ToolCallParseState,
): ToolCallDelta[] {
  const out: ToolCallDelta[] = [];
  if (state.done) return out;
  const open = state.lineChunks[state.currentLineIndex];
  if (open && open.join("") !== "") {
    const delta = handleToolCallBuffer("\n", state);
    if (delta) out.push(delta);
    // The newline was not the model's
    if (state.unconsumed?.endsWith("\n")) {
      state.unconsumed = state.unconsumed.slice(0, -1);
    }
    if (state.done) return out;
  }
  if (state.isWithinArgStart || state.currentArgName !== undefined) {
    state.done = true;
    // Nothing opened the arguments yet: open them, so they read as cut off
    if (state.processedArgNames.size === 0 && state.heldArgName) {
      out.push(createDelta("", "{", state.toolCallId));
    }
    return out;
  }
  const delta = closeCall(state);
  if (delta) out.push(delta);
  return out;
}
