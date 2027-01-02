import type { ModelConfig } from "@continuedev/config-yaml";

import { environmentContextBlock } from "../environmentContext.js";
import { currentModelUse } from "../loop/loopSession.js";
import { services } from "../services/index.js";
import { getRequestTools } from "../stream/handleToolCalls.js";
import { applyChatCompletionToolOverrides } from "../tools/applyToolOverrides.js";
import type { SlashCommandResult } from "../ui/hooks/useChat.types.js";
import { formatCacheMiss } from "../util/cacheMiss.js";
import { formatCacheTally } from "../util/cacheTally.js";
import { logger } from "../util/logger.js";

import {
  attempt,
  contextRecord,
  liveSource,
  requestStillHolds,
  sessionRequest,
} from "./current.js";
import { formatMemorySection, memoryReport } from "./memorySection.js";
import type { ContextSetup } from "./record.js";
import { renderContext } from "./render.js";

/**
 * `/context [all|memory]`: what fills the context window, then the memory
 * the session holds. `/context all` lists every part and every tool;
 * `/context memory` prints the memory section alone.
 */

const USAGE =
  "Use /context, /context all (every part and tool) or /context memory.";

async function orElse<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    logger.debug("Could not build part of the context view:", error);
    return fallback;
  }
}

/** The system message and tools the next request would carry. */
async function nextSetup(model: ModelConfig): Promise<ContextSetup> {
  const use = attempt(() => currentModelUse()) ?? "agent";
  const mode =
    attempt(() => services.toolPermissions.getState().currentMode) ?? "normal";
  const systemMessage = await orElse(
    () => services.systemMessage.getSystemMessage(mode, use),
    "",
  );
  const tools = await orElse(
    async () =>
      applyChatCompletionToolOverrides(
        await getRequestTools(false),
        model.chatOptions?.toolOverrides,
      ),
    [],
  );
  return {
    systemMessage,
    tools,
    turnTail: attempt(() => services.systemMessage.turnTail?.(use)),
    environmentBlock: attempt(() => environmentContextBlock()),
  };
}

async function contextText(all: boolean): Promise<string> {
  const source = liveSource();
  const request = sessionRequest(source.sessionId);
  const model = source.model ?? request?.model;
  if (!model)
    return "No chat model is selected, so there is no context to show.";
  const switched =
    !!request &&
    (request.model.model !== model.model ||
      request.model.provider !== model.provider);
  const holds =
    !!request && !switched && requestStillHolds(request, source.history);
  const record = contextRecord(
    holds
      ? source
      : {
          ...source,
          model,
          setup: await nextSetup(model),
          ignoreRequest: switched,
        },
  );
  if (!record) return "";
  // The same lines /info prints
  const tally = formatCacheTally();
  const cacheSummary = tally
    ? [tally, formatCacheMiss()].filter((l): l is string => !!l)
    : [];
  return renderContext(record, { all, cacheSummary });
}

export async function handleContextCommand(
  args: string[],
): Promise<SlashCommandResult> {
  const given = args.join(" ").trim().toLowerCase();
  // The word Qwen Code uses for the same view
  const option = given === "detail" ? "all" : given;
  if (option && option !== "all" && option !== "memory") {
    return {
      exit: false,
      output: `Unknown /context option "${option}". ${USAGE}`,
    };
  }
  const memory = () =>
    formatMemorySection(memoryReport(liveSource().history)).join("\n");
  try {
    if (option === "memory") return { exit: false, output: memory() };
    const text = await contextText(option === "all");
    return { exit: false, output: `${text}\n\n${memory()}` };
  } catch (error) {
    logger.warn("Failed to build the context view:", error);
    return {
      exit: false,
      output: `Could not show the context: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
