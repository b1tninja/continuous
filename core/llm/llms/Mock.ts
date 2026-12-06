import * as fs from "node:fs";
import * as path from "node:path";

import { ChatMessage, CompletionOptions, LLMOptions } from "../../index.js";
import { getContinueGlobalPath } from "../../util/paths.js";
import { BaseLLM } from "../index.js";

type MockMessage =
  | ChatMessage
  | "REPEAT_LAST_MSG"
  | "REPEAT_SYSTEM_MSG"
  | "LOG_REQUEST"
  | "ERROR";

/** One request as the mock received it, for an e2e test to read back. */
export interface MockRequestRecord {
  /** 1 for the first request this model received in this process. */
  n: number;
  messages: { role: string; content: unknown }[];
  tools: { name: string; description: string }[];
}

class MockLLM extends BaseLLM {
  public completion: string = "Test Completion";
  public chatStreams: MockMessage[][] | undefined;
  /**
   * `requestLog` in `extraBodyProperties`: a file (relative to the global
   * Continuous folder) that `LOG_REQUEST` appends each request to, one JSON
   * line per request, so an end-to-end test can read exactly what the model
   * was given.
   */
  public requestLog: string | undefined;
  private logged = 0;
  static providerName = "mock";

  constructor(options: LLMOptions) {
    super(options);
    this.templateMessages = undefined;
    this.chatStreams = options.requestOptions?.extraBodyProperties?.chatStream;
    const log = options.requestOptions?.extraBodyProperties?.requestLog;
    this.requestLog = typeof log === "string" && log ? log : undefined;
  }

  protected async *_streamComplete(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<string> {
    yield this.completion;
  }

  /** Appends the request to `requestLog` and says so in one line. */
  private logRequest(
    messages: ChatMessage[],
    options: CompletionOptions,
  ): string {
    this.logged++;
    const record: MockRequestRecord = {
      n: this.logged,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      tools: (options.tools ?? []).map((t) => ({
        name: t.function.name,
        description: t.function.description ?? "",
      })),
    };
    if (this.requestLog) {
      const file = path.isAbsolute(this.requestLog)
        ? this.requestLog
        : path.join(getContinueGlobalPath(), this.requestLog);
      fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
    }
    return `Request ${record.n} received: ${record.messages.length} messages, ${record.tools.length} tools.`;
  }

  protected async *_streamChat(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    if (this.chatStreams) {
      const chatStream =
        this.chatStreams?.[
          messages.filter((m) => m.role === "user" || m.role === "tool")
            .length - 1
        ];
      if (chatStream) {
        for (const message of chatStream) {
          switch (message) {
            case "REPEAT_LAST_MSG":
              yield {
                role: "assistant",
                content: messages[messages.length - 1].content,
              };
              break;
            case "REPEAT_SYSTEM_MSG":
              yield {
                role: "assistant",
                content:
                  messages.find((m) => m.role === "system")?.content || "",
              };
              break;
            case "LOG_REQUEST":
              yield {
                role: "assistant",
                content: this.logRequest(messages, options),
              };
              break;
            case "ERROR":
              throw new Error("Intentional error");
            default:
              yield message;
          }
        }
      }
      return;
    }

    for (const char of this.completion) {
      yield {
        role: "assistant",
        content: char,
      };
    }
  }
}

export default MockLLM;
