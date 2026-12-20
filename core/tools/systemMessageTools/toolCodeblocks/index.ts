import { Tool, ToolCallState } from "../../..";
import { SystemMessageToolsFramework } from "../types";
import {
  finishToolCallBuffer,
  handleToolCallBuffer,
} from "./parseSystemToolCall";
import { ACCEPTED_TOOL_CALL_STARTS } from "./syntax";

export class SystemMessageToolCodeblocksFramework implements SystemMessageToolsFramework {
  // Poor models are really bad at following instructions, alternate starts
  // allowed (syntax.ts)
  acceptedToolCallStarts: [string, string][] = [...ACCEPTED_TOOL_CALL_STARTS];

  toolCallStateToSystemToolCall(state: ToolCallState): string {
    let parts = ["```tool"];
    parts.push(`TOOL_NAME: ${state.toolCall.function.name}`);
    try {
      for (const arg in state.parsedArgs) {
        parts.push(`BEGIN_ARG: ${arg}`);
        parts.push(JSON.stringify(state.parsedArgs[arg]));
        parts.push(`END_ARG`);
      }
    } catch (e) {
      console.log("Failed to stringify json args", state.parsedArgs);
    }
    // TODO - include tool call id for parallel. Confuses dumb models
    parts.push("```");
    return parts.join("\n");
  }

  handleToolCallBuffer = handleToolCallBuffer;

  finishToolCallBuffer = finishToolCallBuffer;

  /**
   * A tool's definition: its name, its description and one line per
   * parameter. It shares no keyword with a call (`TOOL_NAME:`, `BEGIN_ARG:`,
   * `END_ARG`), so a model that copies what it sees writes a definition, not
   * a call that is almost right; the system message shows the call's form
   * once, in its worked example. Repeated for every tool, so it is short.
   */
  toolToSystemToolDefinition(tool: Tool): string {
    let toolDefinition = `\`\`\`tool_definition\n### ${tool.function.name}`;

    if (tool.function.description) {
      toolDefinition += `\n${tool.function.description}`;
    }

    if (tool.function.parameters && "properties" in tool.function.parameters) {
      for (const [key, value] of Object.entries(
        tool.function.parameters.properties as object,
      )) {
        const isRequired = tool.function.parameters.required?.includes(key);
        const requiredText = isRequired ? "required" : "optional";

        let argType = "string";
        if ("type" in value) {
          argType = value.type;
        }
        let argDescription = "";
        if ("description" in value) {
          argDescription = value.description;
        }

        toolDefinition += `\n- ${key} (${argType}, ${requiredText})`;
        if (argDescription) {
          // A description of several lines stays under its parameter
          toolDefinition += `: ${argDescription.trim().replace(/\n/g, "\n  ")}`;
        }
      }
    }

    toolDefinition += `\n\`\`\``;
    return toolDefinition;
  }

  systemMessagePrefix = `You have access to tools. To call a tool, you MUST respond with EXACTLY the tool code block format shown below.

CRITICAL: Follow the exact syntax. Do not use XML tags, JSON objects, or any other format for tool calls.

A tool_definition block only describes a tool; it is not a call. A call is a tool code block, as in the example below the definitions.`;

  systemMessageSuffix = `RULES FOR TOOL USE:
1. To call a tool, output a tool code block using EXACTLY the format of the example call above.
2. Put nothing in the block but the call, beginning with the TOOL_NAME line.
3. Write an argument's value as it is, without quotes around text. An array or object is written as JSON.
4. You may call several tools in one reply: write one tool code block for each, one after another. Their results come back together after your reply, so a call that needs another call's result, or touches the same file, goes in a later reply.
5. End your reply with the last closing fence. Do not write the results yourself.
6. Do NOT wrap tool calls in XML tags like <tool_call> or <function=...>, and do NOT use JSON format for tool calls.
7. Do NOT invent tools that are not listed above.
8. If the user's request can be addressed with a listed tool, use it rather than guessing.
9. Do not perform actions with hypothetical files. Use tools to find relevant files.`;

  exampleDynamicToolDefinition = `
\`\`\`tool_definition
### example_tool
Shows how a definition becomes a call.
- arg_1 (string, required): Description of the first argument
- arg_2 (number, optional)
\`\`\``.trim();

  exampleDynamicToolCall = `
\`\`\`tool
TOOL_NAME: example_tool
BEGIN_ARG: arg_1
The value
of arg 1
END_ARG
BEGIN_ARG: arg_2
3
END_ARG
\`\`\``.trim();

  createSystemMessageExampleCall(
    toolName: string,
    prefix: string,
    exampleArgs: Array<[string, string | number]> = [],
  ) {
    let callExample = `\`\`\`tool
TOOL_NAME: ${toolName}`;

    // Add each argument dynamically
    for (const [argName, argValue] of exampleArgs) {
      callExample += `
BEGIN_ARG: ${argName}
${argValue}
END_ARG`;
    }

    callExample += `
\`\`\``;

    return `${prefix.trim()}
${callExample}`;
  }
}
