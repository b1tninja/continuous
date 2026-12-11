import {
  ChatMessage,
  ILLM,
  Prediction,
  PromptLog,
  type StreamDiffLinesType,
} from "..";
import { runawayOutputLimit } from "../llm/outputLimit";
import { countTokens } from "../llm/countTokens";
import { renderChatMessage } from "../util/messageContent";
import { APPLY_UNIQUE_TOKEN } from "./constants.js";

const INFINITE_STREAM_SAFETY = 0.9;

const DUD_PROMPT_LOG: PromptLog = {
  modelTitle: "",
  modelProvider: "",
  prompt: "",
  completion: "",
};

const RECURSIVE_PROMPT = `Continue EXACTLY where you left`;

export async function* recursiveStream(
  llm: ILLM,
  abortController: AbortController,
  type: StreamDiffLinesType,
  prompt: ChatMessage[] | string,
  prediction: Prediction | undefined,
  currentBuffer = "",
  isContinuation = false,
): AsyncGenerator<string | ChatMessage> {
  const maxTokens = runawayOutputLimit({
    apiBase: llm.apiBase,
    maxTokens: llm.completionOptions?.maxTokens,
    contextLength: llm.contextLength,
    maxTokensSource: llm.maxTokensSource,
  });
  const safeTokens = maxTokens * INFINITE_STREAM_SAFETY;
  let buffer = currentBuffer;
  // The reply is counted as one text: counting each streamed piece on its own
  // came to more than twice the real number. A token is at least a character,
  // so nothing is counted until the text is that long, then every 1000 on.
  let countAt = safeTokens;
  const checkLength = () => {
    if (buffer.length < countAt) return;
    countAt = buffer.length + 1000;
    if (countTokens(buffer) >= safeTokens) {
      throw new Error(
        "Token limit reached. File/range likely too large for this edit",
      );
    }
  };
  // let whiteSpaceAtEndOfBuffer = buffer.match(/\s*$/)?.[0] ?? ""; // attempts at fixing whitespace bug with recursive boundaries

  const injectApplyToken = type === "apply" && shouldInjectApplyToken(llm);
  if (typeof prompt === "string") {
    const finalPrompt = injectApplyToken ? prompt + APPLY_UNIQUE_TOKEN : prompt;

    const generator = llm.streamComplete(finalPrompt, abortController.signal, {
      raw: true,
      prediction: undefined,
      reasoning: false,
    });

    for await (const chunk of generator) {
      yield chunk;
      buffer += chunk;
      checkLength();
    }
  } else {
    const promptMessages = injectApplyToken
      ? appendTokenToLastMessage(prompt, APPLY_UNIQUE_TOKEN)
      : prompt;

    const generator = llm.streamChat(promptMessages, abortController.signal, {
      raw: true,
      prediction: undefined,
      reasoning: false,
    });

    for await (const chunk of generator) {
      yield chunk;
      const rendered = renderChatMessage(chunk);
      buffer += rendered;
      checkLength();
    }
  }
}

function shouldInjectApplyToken(llm: ILLM): boolean {
  const model = llm.model?.toLowerCase() ?? "";
  return (
    llm.underlyingProviderName === "inception" && model.includes("mercury")
  );
}

function appendTokenToLastMessage(
  messages: ChatMessage[],
  token: string,
): ChatMessage[] {
  if (messages.length === 0) {
    return messages;
  }

  const lastMessage = messages[messages.length - 1];
  if (typeof lastMessage.content !== "string") {
    return messages;
  }

  if (lastMessage.content.endsWith(token)) {
    return messages;
  }

  const updatedMessages = [...messages];
  updatedMessages[updatedMessages.length - 1] = {
    ...lastMessage,
    content: lastMessage.content + token,
  };

  return updatedMessages;
}
