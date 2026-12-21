import { Tool, ToolCallDelta, ToolCallState } from "../..";
import { generateOpenAIToolCallId } from "./systemToolUtils";

export interface SystemMessageToolsFramework {
  acceptedToolCallStarts: [string, string][];

  toolCallStateToSystemToolCall(state: ToolCallState): string;

  handleToolCallBuffer(
    chunk: string,
    state: ToolCallParseState,
  ): ToolCallDelta | undefined;

  /**
   * The reply ended while a call was open: completes its last line and
   * closes it. Returns the deltas that finish the call, if any.
   */
  finishToolCallBuffer(state: ToolCallParseState): ToolCallDelta[];

  toolToSystemToolDefinition: (tool: Tool) => string;

  systemMessagePrefix: string;

  systemMessageSuffix: string;

  exampleDynamicToolDefinition: string;

  exampleDynamicToolCall: string;

  createSystemMessageExampleCall(
    toolName: string,
    prefix: string,
    exampleArgs?: Array<[string, string | number]>,
  ): string;
}

export type ToolCallParseState = {
  toolCallId: string;
  isWithinArgStart: boolean;
  currentArgName: string | undefined;
  currentArgChunks: string[];
  processedArgNames: Set<string>;
  currentLineIndex: number;
  lineChunks: string[][];
  done: boolean;
  /**
   * The call opened with a code fence, so it ends at the closing fence. A
   * call in another accepted spelling (`TOOL_NAME:` or `[TOOL_CALLS]` with
   * no fence) ends at the first line that is not part of it.
   */
  fenced: boolean;
  /** The tools offered in the request, when the caller passed them. */
  tools?: Tool[];
  /** The call's tool name, once its name line was read. */
  toolName?: string;
  /**
   * The current argument's name is not one of the tool's parameters (or is
   * empty), so it is held until END_ARG: with no value after it, it may be
   * the value itself.
   */
  heldArgName?: boolean;
  /** The current argument's start line, for a message about it. */
  argStartLine?: string;
  /** Lines in the call that were neither arguments nor its end. */
  strayLines: string[];
  /** Why the call cannot be run, once known. */
  problem?: string;
  /** The call had no name line, so no name was emitted. */
  nameless?: boolean;
  /** The order of this call among the reply's calls. */
  callIndex?: number;
  /**
   * Text that ended the call without being part of it, to be read again as
   * the reply's own text (possibly the start of the next call).
   */
  unconsumed?: string;
};

export const getInitialToolCallParseState = (
  options: { fenced?: boolean; tools?: Tool[]; callIndex?: number } = {},
): ToolCallParseState => ({
  toolCallId: generateOpenAIToolCallId(),
  isWithinArgStart: false,
  currentArgName: undefined,
  currentArgChunks: [],
  currentLineIndex: 0,
  processedArgNames: new Set(),
  lineChunks: [],
  done: false,
  fenced: options.fenced ?? true,
  strayLines: [],
  ...(options.tools ? { tools: options.tools } : {}),
  ...(options.callIndex !== undefined ? { callIndex: options.callIndex } : {}),
});
