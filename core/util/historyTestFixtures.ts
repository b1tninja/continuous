import type { ChatHistoryItem, ToolStatus } from "..";

/**
 * Builders for the history tests (historyIndex, historyRecall, historySearch,
 * contextReplay). `ide` histories keep a tool message after each call, as the
 * editor's sessions do; the CLI keeps the result on the call only.
 */

let nextId = 0;

export function user(text: string): ChatHistoryItem {
  return { message: { role: "user", content: text }, contextItems: [] };
}

export function say(text: string): ChatHistoryItem {
  return { message: { role: "assistant", content: text }, contextItems: [] };
}

export interface CallSpec {
  tool: string;
  args: Record<string, unknown>;
  result?: string;
  status?: ToolStatus;
  /** The result is a read note (ContextItem.readDedup). */
  note?: boolean;
  id?: string;
}

/** An assistant item that makes `calls`, with their results, as the CLI stores them. */
export function calls(text: string, ...specs: CallSpec[]): ChatHistoryItem {
  const states = specs.map((spec) => {
    const id = spec.id ?? `call_${++nextId}`;
    return {
      toolCallId: id,
      toolCall: {
        id,
        type: "function" as const,
        function: { name: spec.tool, arguments: JSON.stringify(spec.args) },
      },
      status: spec.status ?? (spec.result === undefined ? "calling" : "done"),
      parsedArgs: spec.args,
      ...(spec.result !== undefined && {
        output: [
          {
            name: "Tool Result",
            description: "",
            content: spec.result,
            ...(spec.note && {
              readDedup: { copyOf: "earlier", path: "x", tool: spec.tool },
            }),
          },
        ],
      }),
    };
  });
  return {
    message: {
      role: "assistant",
      content: text,
      toolCalls: states.map((s) => s.toolCall),
    },
    contextItems: [],
    toolCallStates: states as ChatHistoryItem["toolCallStates"],
  };
}

/** The same, followed by the tool messages the editor's sessions keep. */
export function ideCalls(
  text: string,
  ...specs: CallSpec[]
): ChatHistoryItem[] {
  const item = calls(text, ...specs);
  return [
    item,
    ...(item.toolCallStates ?? [])
      .filter((s) => s.output)
      .map((s) => ({
        message: {
          role: "tool" as const,
          content: s.output!.map((o) => o.content).join("\n\n"),
          toolCallId: s.toolCallId,
        },
        contextItems: [],
      })),
  ];
}

export const read = (
  filepath: string,
  result: string,
  extra: Partial<CallSpec> = {},
): CallSpec => ({ tool: "read_file", args: { filepath }, result, ...extra });

export const edit = (
  filepath: string,
  extra: Partial<CallSpec> = {},
): CallSpec => ({
  tool: "single_find_and_replace",
  args: { filepath, old_string: "a", new_string: "b" },
  result: "Edited",
  ...extra,
});

export const shell = (command: string, result: string): CallSpec => ({
  tool: "run_terminal_command",
  args: { command },
  result,
});

/** `lines` numbered lines, each naming `word`. */
export function body(word: string, lines: number): string {
  return Array.from(
    { length: lines },
    (_, i) => `${word} line ${i + 1} of the file`,
  ).join("\n");
}
