import type { ModelConfig } from "@continuedev/config-yaml";
import {
  buildToolCallEvidence,
  formatToolCallEvidence,
  summarizeToolCallEvidence,
  type CallInput,
  type ToolCallDeltaRecorder,
} from "core/tools/toolCallEvidence.js";
import {
  namelessToolCallResult,
  toolArgumentKeys,
  unknownToolResult,
} from "core/tools/unknownTool.js";
import type { ChatCompletionFunctionTool } from "openai/resources";

import { logger } from "../util/logger.js";

import { reasoningEffortForModel } from "./requestBody.js";

/** What the CLI merged from a reply, to a record of its shape. */
interface MergedCall {
  name: string;
  argumentsStr: string;
}

/**
 * The terminal agent's side of the tool-call evidence record
 * (core/tools/toolCallEvidence.ts), made where the reply's calls are merged.
 * It goes to the CLI's own logger (the log file the terminal agent already
 * writes, `cn`'s `--verbose` output), as one warning with the whole record,
 * because the agent has no card to hang it on. Nothing is written for a
 * clean reply.
 *
 * The result text is the one `preprocessStreamedToolCalls` gives the model
 * for the same call (the same functions), since that runs after this.
 */
export function recordCliToolCallEvidence(input: {
  model: ModelConfig;
  tools: ChatCompletionFunctionTool[] | undefined;
  recorder: ToolCallDeltaRecorder;
  merged: MergedCall[];
  kept: MergedCall[];
}): string | undefined {
  const { model, tools, recorder, merged, kept } = input;
  if (recorder.count === 0) return undefined;
  const offered = tools ?? [];
  const names = offered.map((t) => t.function.name);
  const calls: CallInput[] = merged.map((call) => {
    const tool = offered.find((t) => t.function.name === call.name);
    const named = call.name.trim() !== "";
    const params = tool?.function.parameters as
      { required?: string[] } | undefined;
    let result: string | undefined;
    if (named) {
      if (names.length > 0 && !tool) {
        result = unknownToolResult(call.name, names);
      }
    } else {
      result = namelessToolCallResult(toolArgumentKeys(call.argumentsStr));
    }
    return {
      name: call.name,
      args: call.argumentsStr,
      dropped: !kept.includes(call),
      offered: names.length === 0 ? true : !!tool,
      requiredCount: params?.required?.length,
      result,
    };
  });
  const reasoning = reasoningEffortForModel(model);
  const evidence = buildToolCallEvidence({
    provider: model.provider,
    model: model.model,
    format: "native",
    dialect: model.toolDialect,
    reasoning:
      model.defaultCompletionOptions?.reasoning ??
      (reasoning === undefined ? undefined : reasoning !== "none"),
    toolsOffered: offered.length,
    recorder,
    calls,
  });
  if (!evidence) return undefined;
  const text = formatToolCallEvidence(evidence);
  logger.warn(summarizeToolCallEvidence(evidence), { evidence: text });
  return text;
}
