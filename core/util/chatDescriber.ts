import { ILLM, LLMFullCompletionOptions } from "..";

import { removeCodeBlocksAndTrim, removeQuotesAndEscapes } from ".";

import { withLocalThinking } from "../llm/localThinking";
import { thinkingOfFacts } from "../llm/serverFacts";
import { storedServerFacts } from "../llm/serverFactsStore";
import type { FromCoreProtocol, ToCoreProtocol } from "../protocol";
import type { IMessenger } from "../protocol/messenger";
import { renderChatMessage } from "./messageContent";
import { convertFromUnifiedHistory } from "./messageConversion";

/**
 * The request field the Anthropic and Bedrock adapters read to leave one
 * request out of prompt caching. It is spelled out here, not imported, because
 * core resolves the adapters package to a built copy that can be older than
 * the source; `chatDescriber.noCache.vitest.ts` fails if the two differ.
 */
export const NO_PROMPT_CACHE_FIELD = "x_continue_no_prompt_cache";

/**
 * The title in a model's reply, or undefined when the reply holds none.
 * Reasoning is never a title: a `<think>` block is removed, a reply that
 * stopped inside one (the cap is a few tokens) has none, and when the chat
 * template opened the block itself only what follows `</think>` counts. The
 * first line that is left is the title.
 */
export function titleFromReply(reply: string | undefined): string | undefined {
  if (!reply) return undefined;
  let text = reply.replace(/<think>[\s\S]*?<\/think>/g, "");
  const open = text.indexOf("<think>");
  if (open !== -1) text = text.slice(0, open);
  const close = text.lastIndexOf("</think>");
  if (close !== -1) text = text.slice(close + "</think>".length);
  const line = removeQuotesAndEscapes(text)
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "");
  return (line && removeQuotesAndEscapes(line)) || undefined;
}

/** What the model's local server last said, or nothing when unreadable. */
function safeFacts(apiBase: string | undefined, model: string | undefined) {
  if (!apiBase || !model) return undefined;
  try {
    return storedServerFacts(apiBase, model);
  } catch {
    return undefined;
  }
}

export class ChatDescriber {
  static maxTokens = 16; // Increased from 12 to meet GPT-5 minimum requirement
  static prompt: string | undefined =
    "Given the following... please reply with a title for the chat that is 3-4 words in length, all words used should be directly related to the content of the chat, avoid using verbs unless they are directly related to the content of the chat, no additional text or explanation, you don't need ending punctuation.\n\n";
  static messenger: IMessenger<ToCoreProtocol, FromCoreProtocol>;

  static async describe(
    model: ILLM,
    completionOptions: LLMFullCompletionOptions,
    message: string,
  ): Promise<string | undefined> {
    if (!ChatDescriber.prompt) {
      return;
    }

    // Clean up and distill the message we want to send to the LLM
    message = removeCodeBlocksAndTrim(message);

    if (!message) {
      return;
    }

    completionOptions.maxTokens = ChatDescriber.maxTokens;
    // A thinking model spends the few tokens of a title on reasoning and is
    // cut off before it answers. Reasoning off: a local server's template is
    // told (`enable_thinking: false`), a provider's reasoning switch is off.
    completionOptions.reasoning = false;

    // Prompt the user's current LLM for the title
    const titleResponse = await model.chat(
      [
        {
          role: "user",
          content: ChatDescriber.prompt + message,
        },
      ],
      new AbortController().signal,
      completionOptions,
    );

    // Set the title (chat() returns the answer only, never the reasoning)
    return titleFromReply(renderChatMessage(titleResponse));
  }

  // CLI-specific method that works with BaseLlmApi
  static async describeWithBaseLlmApi(
    llmApi: any, // BaseLlmApi - using any to avoid import issues
    modelConfig: any, // ModelConfig - using any to avoid import issues
    message: string,
  ): Promise<string | undefined> {
    if (!ChatDescriber.prompt) {
      return;
    }

    // Clean up and distill the message we want to send to the LLM
    message = removeCodeBlocksAndTrim(message);

    if (!message) {
      return;
    }

    try {
      // Create the chat message in the unified format
      const chatMessage = {
        role: "user" as const,
        content: ChatDescriber.prompt + message,
      };

      // Convert to OpenAI format - use a simple fallback to avoid import issues
      const openaiMessages = convertFromUnifiedHistory([
        {
          message: chatMessage,
          contextItems: [],
        },
      ]);

      // Set up completion options for non-streaming
      const body = {
        model: modelConfig.model,
        messages: openaiMessages,
        max_tokens: ChatDescriber.maxTokens,
        stream: false as const,
        // A title shares nothing with the conversation: caching it would write
        // an entry nobody reads and, on a 1-hour or Auto setting, count as one
        // of the conversation's requests. Only the Anthropic and Bedrock
        // adapters know this field; to any other provider it would be an
        // unknown parameter, so it is not sent there.
        ...(modelConfig.provider === "anthropic" ||
        modelConfig.provider === "bedrock"
          ? { [NO_PROMPT_CACHE_FIELD]: true }
          : {}),
      };
      // No reasoning for a title on a local server (see describe), in the
      // fields that server reads (core/llm/localThinking.ts)
      const completionOptions = await withLocalThinking(
        body,
        { reasoning: false },
        {
          apiBase: modelConfig.apiBase,
          apiKey: modelConfig.apiKey,
          requestOptions: modelConfig.requestOptions,
          providerName: modelConfig.provider,
          model: modelConfig.model,
          thinking: thinkingOfFacts(
            safeFacts(modelConfig.apiBase, modelConfig.model),
          ),
        },
      );

      // Call the LLM
      const titleResponse = await llmApi.chatCompletionNonStream(
        completionOptions,
        new AbortController().signal,
      );

      // Extract and clean up the response
      if (titleResponse.choices && titleResponse.choices.length > 0) {
        // The answer only: `reasoning_content` and `reasoning` are not read
        const content = titleResponse.choices[0].message.content;
        if (typeof content === "string") {
          return titleFromReply(content);
        }
      }

      return undefined;
    } catch (error) {
      return undefined;
    }
  }

  //   // TODO: Allow the user to manually set specific/tailored prompts to generate their titles
  //   static async setup() {
  //     if(config?.prompt) {
  //         ChatDescriber.prompt = config?.prompt;
  //     }
  //   }
}
