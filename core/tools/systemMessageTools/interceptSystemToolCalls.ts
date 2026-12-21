import {
  AssistantChatMessage,
  ChatMessage,
  PromptLog,
  TextMessagePart,
  Tool,
} from "../..";
import { normalizeToMessageParts } from "../../util/messageContent";
import { detectToolCallStart } from "./detectToolCallStart";
import { splitAtCodeblocksAndNewLines } from "./systemToolUtils";
import {
  getInitialToolCallParseState,
  SystemMessageToolsFramework,
  ToolCallParseState,
} from "./types";

/**
 * What a streamed assistant message carries besides its text: the token
 * counts (on the final chunk), the account that answered (a model with
 * routes), a local server's prompt progress and a retry notice. They belong
 * to the message, not to its text, so they are passed on once, after the
 * text, even when the message has no text: the final usage chunk, progress
 * updates and retry notices have none.
 */
function messageMeta(message: ChatMessage): ChatMessage | undefined {
  const {
    usage,
    route,
    routeProvider,
    routeModel,
    promptProgress,
    recoveryHold,
    retryNotice,
  } = message as ChatMessage & {
    usage?: unknown;
    route?: string;
    routeProvider?: string;
    routeModel?: string;
    promptProgress?: unknown;
    recoveryHold?: unknown;
    retryNotice?: unknown;
  };
  if (!usage && !promptProgress && !recoveryHold && !retryNotice) {
    return undefined;
  }
  return {
    role: "assistant",
    content: "",
    ...(usage ? { usage } : {}),
    ...(route ? { route } : {}),
    ...(routeProvider ? { routeProvider } : {}),
    ...(routeModel ? { routeModel } : {}),
    ...(promptProgress ? { promptProgress } : {}),
    ...(recoveryHold ? { recoveryHold } : {}),
    ...(retryNotice ? { retryNotice } : {}),
  } as ChatMessage;
}

/** The message without the fields messageMeta passes on separately. */
function withoutMeta(message: AssistantChatMessage): AssistantChatMessage {
  const {
    usage: _usage,
    route: _route,
    routeProvider: _routeProvider,
    routeModel: _routeModel,
    promptProgress: _promptProgress,
    recoveryHold: _recoveryHold,
    retryNotice: _retryNotice,
    ...rest
  } = message;
  return rest;
}

/** Backticks at the end of a text part: possibly the start of a fence. */
function trailingBackticks(text: string): string {
  const run = /`+$/.exec(text)?.[0] ?? "";
  return run.length % 3 === 0 ? "" : run.slice(run.length - (run.length % 3));
}

/*
    Function to intercept tool calls in markdown code blocks format from a chat message stream
    1. Skips non-assistant messages
    2. Intercepts text that looks like a tool call in a markdown code block format:
    ```tool
    TOOL_NAME: example_tool
    BEGIN_ARG: arg1
    value
    END_ARG
    ```
    3. Parses tool calls line by line and generates proper tool call deltas
    4. Once the tool call is complete, resets state for potential future tool calls

    `tools` are the tools offered in the request. With them, an argument line
    that gives a value but no parameter name is matched to the tool's only
    parameter, and a call that cannot be read is answered with that tool's
    own parameters (toolCodeblocks/unreadableCall.ts).
*/
export async function* interceptSystemToolCalls(
  messageGenerator: AsyncGenerator<ChatMessage[], PromptLog | undefined>,
  abortController: AbortController,
  systemToolFramework: SystemMessageToolsFramework,
  tools?: Tool[],
): AsyncGenerator<ChatMessage[], PromptLog | undefined> {
  let buffer = "";
  let parseState: ToolCallParseState | undefined;
  let callCount = 0;
  // Backticks held from the end of the last text part: a stream can split
  // a fence ("``" then "`tool"), and the parts are split at whole fences
  let heldBackticks = "";
  let lastText: AssistantChatMessage = { role: "assistant", content: "" };

  /** Parses chunks; a call may hand back text it ended on, read again. */
  function* feed(
    chunks: string[],
    text: AssistantChatMessage,
  ): Generator<ChatMessage[]> {
    const queue = [...chunks];
    while (queue.length > 0) {
      const chunk = queue.shift()!;
      buffer += chunk;
      if (!parseState) {
        const {
          isInPartialStart,
          isInToolCall,
          modifiedBuffer,
          isAlternateStart,
        } = detectToolCallStart(buffer, systemToolFramework);

        if (isInPartialStart) {
          continue;
        }
        if (isInToolCall) {
          parseState = getInitialToolCallParseState({
            fenced: !isAlternateStart,
            tools,
            callIndex: callCount++,
          });
          buffer = modifiedBuffer;
        }
      }

      if (parseState && !parseState.done) {
        const delta = systemToolFramework.handleToolCallBuffer(
          buffer,
          parseState,
        );
        if (delta) {
          yield [
            {
              ...text,
              content: "",
              toolCalls: [delta],
            },
          ];
        }
        // Completed tool calls should not terminate parsing for subsequent
        // chunks/messages; reset state so normal content (or another tool
        // call) can be handled.
        if (parseState.done) {
          const unconsumed = parseState.unconsumed;
          parseState = undefined;
          if (unconsumed) {
            queue.unshift(...splitAtCodeblocksAndNewLines(unconsumed));
          }
        }
      } else {
        // Yield normal assistant message
        yield [
          {
            ...text,
            content: [{ type: "text", text: buffer }],
          },
        ];
      }
      buffer = "";
    }
  }

  /**
   * The reply ended: a call still open is finished, and text held back as
   * a possible call start is the reply's text after all.
   */
  function* finish(text: AssistantChatMessage): Generator<ChatMessage[]> {
    if (heldBackticks) {
      const held = heldBackticks;
      heldBackticks = "";
      yield* feed([held], text);
    }
    while (parseState) {
      const state = parseState;
      parseState = undefined;
      for (const delta of systemToolFramework.finishToolCallBuffer(state)) {
        yield [{ ...text, content: "", toolCalls: [delta] }];
      }
      if (state.unconsumed) {
        yield* feed(splitAtCodeblocksAndNewLines(state.unconsumed), text);
      }
    }
    if (buffer) {
      const rest = buffer;
      buffer = "";
      yield [{ ...text, content: [{ type: "text", text: rest }] }];
    }
  }

  while (true) {
    const result = await messageGenerator.next();
    if (result.done) {
      if (!abortController.signal.aborted) {
        yield* finish(lastText);
      }
      return result.value;
    } else {
      for await (const message of result.value) {
        if (abortController.signal.aborted) {
          break;
        }
        // Skip non-assistant messages or messages with native tool calls
        if (message.role !== "assistant" || message.toolCalls) {
          yield [message];
          continue;
        }

        const parts = normalizeToMessageParts(message);

        // Image output cannot be combined with tools
        if (parts.find((part) => part.type === "imageUrl")) {
          yield [message];
          continue;
        }

        const meta = messageMeta(message);
        const text = withoutMeta(message);
        lastText = { ...text, content: "" };
        const chunks = (parts as TextMessagePart[])
          .map((part) => {
            const whole = heldBackticks + part.text;
            heldBackticks = trailingBackticks(whole);
            return splitAtCodeblocksAndNewLines(
              whole.slice(0, whole.length - heldBackticks.length),
            );
          })
          .flat();

        yield* feed(chunks, text);

        if (meta) yield [meta];
      }
    }
  }
}
