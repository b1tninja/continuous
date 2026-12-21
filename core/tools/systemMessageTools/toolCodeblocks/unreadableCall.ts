import { Tool } from "../../..";

/**
 * The answers to a text tool call that could not be read. Each says what was
 * wrong and shows the call written correctly, for that tool and with its own
 * parameter names, so the model has something to change.
 */

/** The longest part of the model's own line a message quotes. */
const MAX_QUOTED = 80;

function quoted(line: string): string {
  const text = line.trim();
  return text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}...` : text;
}

function propertiesOf(tool: Tool): Record<string, unknown> {
  const parameters = tool.function.parameters as
    { properties?: Record<string, unknown> } | undefined;
  return parameters?.properties ?? {};
}

function requiredOf(tool: Tool): string[] {
  return (tool.function.parameters?.required as string[] | undefined) ?? [];
}

/** The tool's parameter names, from its schema. */
export function parameterNames(tool: Tool): string[] {
  return Object.keys(propertiesOf(tool));
}

/**
 * The one parameter a value with no name can only be for: the tool's only
 * required parameter, or its only parameter. Undefined when there is no
 * such parameter: a value is then not guessed onto one.
 */
export function onlyParameter(tool: Tool): string | undefined {
  const required = requiredOf(tool);
  if (required.length === 1) return required[0];
  const names = parameterNames(tool);
  return names.length === 1 ? names[0] : undefined;
}

/** "dirPath (string, optional), recursive (boolean, optional)" */
function parameterList(tool: Tool): string {
  const required = requiredOf(tool);
  return Object.entries(propertiesOf(tool))
    .map(([name, schema]) => {
      const type =
        schema && typeof schema === "object" && "type" in schema
          ? String((schema as { type: unknown }).type)
          : "string";
      const need = required.includes(name) ? "required" : "optional";
      return `${name} (${type}, ${need})`;
    })
    .join(", ");
}

/**
 * The call written correctly: the tool's own example from the system
 * message when it has one, otherwise its required parameters (all of them
 * when none is required) with placeholders.
 */
function exampleCall(toolName: string, tool: Tool | undefined): string {
  let args: Array<[string, string | number]>;
  if (!tool) {
    args = [["<parameter name>", "<value>"]];
  } else if (tool.systemMessageDescription?.exampleArgs?.length) {
    args = tool.systemMessageDescription.exampleArgs;
  } else {
    const required = requiredOf(tool);
    const names = required.length ? required : parameterNames(tool);
    args = names.map((name) => [name, `<${name}>`]);
  }
  const lines = ["```tool", `TOOL_NAME: ${toolName}`];
  for (const [name, value] of args) {
    lines.push(`BEGIN_ARG: ${name}`, String(value), "END_ARG");
  }
  lines.push("```");
  return lines.join("\n");
}

/**
 * An argument line that gives a value but no parameter name (`TOOL_ARG:
 * README.md` then END_ARG, or `BEGIN_ARG:` with nothing after it), for a
 * tool where the value fits no single parameter.
 */
export function valueWithoutNameResult(
  toolName: string,
  tool: Tool | undefined,
  line: string,
): string {
  const lead = `The ${toolName} call was not run: the line "${quoted(line)}" gives a value without the name of the parameter it is for`;
  const example = exampleCall(toolName, tool);
  if (tool && parameterNames(tool).length === 0) {
    return `The ${toolName} call was not run: the line "${quoted(line)}" gives a value, but ${toolName} takes no arguments. Call it with no BEGIN_ARG lines, like this:\n${example}`;
  }
  const which = tool
    ? `, so it was not matched to one of the parameters of ${toolName}: ${parameterList(tool)}.`
    : ".";
  return `${lead}${which} Put the parameter's name after BEGIN_ARG: and the value on the lines below it, like this:\n${example}`;
}

/**
 * A call with no arguments read from it, though lines that are not
 * arguments followed its name (`filepath: README.md`, a bare value, JSON).
 */
export function noArgumentsResult(
  toolName: string,
  tool: Tool | undefined,
  line: string,
): string {
  const parameters = tool
    ? ` The parameters of ${toolName}: ${parameterList(tool)}.`
    : "";
  return `The ${toolName} call was not run: no arguments were read from it, because the line "${quoted(line)}" is not an argument. Each argument is a line "BEGIN_ARG: <parameter name>", the value on the lines below it, then a line "END_ARG".${parameters} Write it like this:\n${exampleCall(toolName, tool)}`;
}

/** A call whose first line is not `TOOL_NAME: <name>`. */
export function noToolNameResult(line: string): string {
  return `This tool call was not run: the line after \`\`\`tool must be "TOOL_NAME: <tool name>", and it was "${quoted(line)}". Write the call like this:\n${exampleCall("<tool name>", undefined)}`;
}

/**
 * A call start (`[TOOL_CALLS]`, a ```tool fence) came while an argument was
 * open, in a call with no fence: the argument has no end line, so what was
 * read of it is not a value and the call is not run.
 */
export function unclosedArgResult(toolName: string, argName: string): string {
  const arg = argName ? ` "${argName}"` : "";
  return `The ${toolName || "tool"} call was not run: its argument${arg} was not closed, because another call started before a line END_ARG. Write END_ARG on a line of its own after each argument's value, and a new line before the next call.`;
}
