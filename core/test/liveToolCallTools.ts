import type { Tool } from "../index.js";

/** The three tools of the live tool-call suites: read_file, ls and grep_search. */
export const REAL_TOOLS: Tool[] = [
  {
    type: "function",
    displayTitle: "Read file",
    readonly: true,
    group: "test",
    function: {
      name: "read_file",
      description: "Read a file and return its contents.",
      parameters: {
        type: "object",
        properties: {
          filepath: { type: "string", description: "Path of the file" },
        },
        required: ["filepath"],
      },
    },
  },
  {
    type: "function",
    displayTitle: "List directory",
    readonly: true,
    group: "test",
    function: {
      name: "ls",
      description: "List the entries of a directory.",
      parameters: {
        type: "object",
        properties: {
          dirPath: { type: "string", description: "Path of the directory" },
        },
        required: ["dirPath"],
      },
    },
  },
  {
    type: "function",
    displayTitle: "Search files",
    readonly: true,
    group: "test",
    function: {
      name: "grep_search",
      description: "Search the files of the project for a pattern.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "The pattern" } },
        required: ["query"],
      },
    },
  },
];

/**
 * Tools that make a request as large as a reverse-engineering session's
 * (the ghidra MCP server has hundreds), which is where some models change what
 * they send.
 */
export function fillerTools(count = 263): Tool[] {
  return Array.from({ length: count }, (_, i) => ({
    type: "function" as const,
    displayTitle: `Ghidra tool ${i}`,
    readonly: true,
    group: "test",
    function: {
      name: `ghidra_tool_${i}`,
      description: `Ghidra analysis operation number ${i}: inspects the loaded program and returns what it finds.`,
      parameters: {
        type: "object",
        properties: {
          address: { type: "string", description: "Address in the program" },
          name: { type: "string", description: "Symbol name" },
        },
        required: ["address"],
      },
    },
  }));
}

export const THREE_CALLS_PROMPT =
  "Make all three of these tool calls in this one reply: read_file README.md, read_file NOTES.md, and ls src.";
