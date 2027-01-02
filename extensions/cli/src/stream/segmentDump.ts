import { promptProfile } from "core/llm/prompts/turns.js";
import {
  createSegmentDump,
  promptSegmentsEnabled,
} from "core/llm/promptSegments.js";
import type {
  ChatCompletionCreateParamsStreaming,
  ChatCompletionFunctionTool,
} from "openai/resources.mjs";

import {
  cacheFactsOf,
  captureRequest,
  type SentRequest,
} from "../contextView/lastRequest.js";
import { environmentContextBlock } from "../environmentContext.js";
import { describeCliRequest } from "../promptSegments.js";
import { noteRequestSegments } from "../util/cacheMiss.js";

/**
 * CONTINUE_PROMPT_SEGMENTS=1 prints one line per prompt segment of every
 * request to stderr: id, region, stability, tokens, hash8 and, on the last
 * line, which prefix segment changed since the previous request. Never the
 * contents. Read once at load. The manifest is also handed to the cache miss
 * tracker on every request, dump or not.
 */
const dump = promptSegmentsEnabled(process.env.CONTINUE_PROMPT_SEGMENTS)
  ? createSegmentDump((line) => process.stderr.write(`${line}\n`))
  : undefined;

export function dumpPromptSegments(args: {
  body: ChatCompletionCreateParamsStreaming;
  systemMessage: string;
  tools?: ChatCompletionFunctionTool[];
  taskListBlock?: string;
  turnTail?: string;
  isCompacting?: boolean;
  /** Kept for `/context` and `GET /state` (contextView/lastRequest.ts). */
  request?: SentRequest;
}): void {
  const { body, taskListBlock } = args;
  const messages = taskListBlock
    ? body.messages.slice(1, -1)
    : body.messages.slice(1);
  const describe = (environmentBlock: string) =>
    describeCliRequest({
      systemMessage: args.systemMessage,
      tools: args.tools ?? [],
      environmentBlock,
      taskListBlock,
      turnTail: args.turnTail,
      profile: promptProfile(body.model),
      history: messages,
    });
  // The cache miss cause (util/cacheMiss.ts) compares each request's manifest
  // with the previous one's, so it is built whether or not the dump is on.
  try {
    const environmentBlock = environmentContextBlock();
    const segments = describe(environmentBlock);
    const facts = cacheFactsOf(body.model, args.request, args.isCompacting);
    noteRequestSegments(segments, facts);
    if (args.request && !args.isCompacting) {
      captureRequest(args.request, {
        systemMessage: args.systemMessage,
        tools: args.tools ?? [],
        environmentBlock,
        taskListBlock,
        turnTail: args.turnTail,
        segments,
        messages,
        facts,
      });
    }
    dump?.(
      `model=${body.model} compaction=${!!args.isCompacting}`,
      () => segments,
    );
  } catch {
    // Diagnostics only: never let describing a request stop the request.
  }
}
