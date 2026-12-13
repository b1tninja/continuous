import type { RequestOptions } from "@continuedev/config-types";

import type { CompletionOptions } from "../index.js";

import { effortForServer, localReasoningEfforts } from "./localReasoning.js";
import {
  isBasaltProps,
  isLocalApiBase,
  isStrataServer,
  localServerCapabilities,
} from "./localServers.js";
import { COMMON_LEVELS, type ServerThinking } from "./serverThinking.js";

export { thinkingFromProps } from "./localServers.js";
export {
  type ServerThinking,
  thinkingFromLmStudio,
  thinkingFromOllamaShow,
} from "./serverThinking.js";

type FetchFn = typeof fetch;

/**
 * The local servers whose thinking switch is known, each named by its own
 * answers (`engineOfAnswers`). They take the switch in different fields:
 * llama.cpp, Strata, Basalt, vLLM, SGLang and TabbyAPI hand
 * `chat_template_kwargs.enable_thinking` to the chat template; LM Studio and
 * Ollama's `/v1` drop `chat_template_kwargs` and read `reasoning_effort`.
 */
export type ThinkingEngine =
  | "llama.cpp"
  | "basalt"
  | "strata"
  | "vllm"
  | "sglang"
  | "tabby"
  | "lmstudio"
  | "ollama";

/** What a request asks for: thinking off, on, or on at a level. */
export type ThinkingChoice = "off" | "on" | "low" | "medium" | "high" | "max";

/** What the mapping needs to know about the server and model. */
export interface ThinkingTarget extends ServerThinking {
  engine?: ThinkingEngine;
  /** The model id, for the families an engine treats apart (gpt-oss). */
  model?: string;
}

/** The fields one choice puts on the request. */
export interface ThinkingFields {
  reasoning_effort?: string;
  /** Sent as `chat_template_kwargs.enable_thinking`. */
  enable_thinking?: boolean;
}

const level = (choice: ThinkingChoice) => (choice === "on" ? "medium" : choice);

/** The choice as a level from `COMMON_LEVELS` (max is high). */
const commonLevel = (choice: ThinkingChoice) => {
  const l = level(choice);
  return l === "max" ? "high" : l;
};

/**
 * The fields that ask `target` for `choice`. Pure, and the one place each
 * engine's mapping lives (the table in core/llm/localThinking.vitest.ts):
 *
 * - llama.cpp, Strata, Basalt, and a local server not identified: off is
 *   `enable_thinking: false`, with `reasoning_effort: "none"` when the server
 *   lists `none`; a level is sent only when the server lists levels (the
 *   nearest one), and on alone sends nothing, as the template's default
 *   (llama.cpp hands it `enable_thinking: true`) already thinks.
 * - vLLM, SGLang, TabbyAPI: off is `enable_thinking: false` and never
 *   `reasoning_effort: "none"`, which Harmony (gpt-oss) refuses with a 400.
 *   On says `enable_thinking: true` too, since a template may default to off
 *   (Gemma 4, DeepSeek V3.1), and a level is `reasoning_effort` low, medium
 *   or high.
 * - LM Studio: `reasoning_effort` only, "none" for off and low, medium or
 *   high for a level, never "off" or "max". A model that lists no levels
 *   gets nothing for on.
 * - Ollama `/v1`: "none" for off; a level only for a model `/api/show` says
 *   thinks, the nearest named one when it names them.
 *
 * Off is not sent to a model the server says cannot turn it off.
 */
export function thinkingFieldsFor(
  choice: ThinkingChoice,
  target: ThinkingTarget,
): ThinkingFields {
  const levels = target.levels;
  if (choice === "off" && target.offOk === false) return {};
  switch (target.engine) {
    case "vllm":
    case "sglang":
    case "tabby":
      if (choice === "off") return { enable_thinking: false };
      if (choice === "on") return { enable_thinking: true };
      return { enable_thinking: true, reasoning_effort: commonLevel(choice) };
    case "lmstudio": {
      if (choice === "off") return { reasoning_effort: "none" };
      if (levels === undefined) {
        return choice === "on" ? {} : { reasoning_effort: commonLevel(choice) };
      }
      const listed = levels.filter((l) => COMMON_LEVELS.includes(l));
      const effort =
        listed.length > 0 ? effortForServer(level(choice), listed) : undefined;
      return effort ? { reasoning_effort: effort } : {};
    }
    case "ollama": {
      if (choice === "off") return { reasoning_effort: "none" };
      if (target.thinks !== true) return {};
      const effort = levels?.length
        ? effortForServer(level(choice), levels)
        : level(choice);
      return effort ? { reasoning_effort: effort } : {};
    }
    default: {
      if (choice === "off") {
        return levels?.includes("none")
          ? { enable_thinking: false, reasoning_effort: "none" }
          : { enable_thinking: false };
      }
      if (!levels?.length || choice === "on") return {};
      const effort = effortForServer(choice, levels);
      return effort ? { reasoning_effort: effort } : {};
    }
  }
}

/**
 * The request's thinking as a choice: undefined when it says nothing (the
 * server's default holds), "off", "on" with no budget (Ollama's toggle), or
 * the budget's level: low up to 1024 tokens, medium up to 4096, high up to
 * 16384, max above (the Thinking menu's Max).
 */
export function thinkingChoiceFromOptions(
  options: Pick<CompletionOptions, "reasoning" | "reasoningBudgetTokens">,
): ThinkingChoice | undefined {
  if (options.reasoning === undefined) return undefined;
  if (!options.reasoning) return "off";
  const budget = options.reasoningBudgetTokens;
  if (budget === undefined) return "on";
  if (budget <= 1024) return "low";
  if (budget <= 4096) return "medium";
  if (budget <= 16384) return "high";
  return "max";
}

/**
 * The body with `fields` on it. A `reasoning_effort` the body or the
 * config's extra body fields already carry wins (a catalog variant's), and
 * so do `chat_template_kwargs` keys the body already has.
 */
export function withThinkingFields<T extends object>(
  body: T,
  fields: ThinkingFields,
  extraBodyProperties?: Record<string, unknown>,
): T {
  let out = body;
  const own = (body as { reasoning_effort?: unknown }).reasoning_effort;
  if (
    fields.reasoning_effort !== undefined &&
    (own === undefined || own === null) &&
    extraBodyProperties?.reasoning_effort === undefined
  ) {
    out = { ...out, reasoning_effort: fields.reasoning_effort };
  }
  if (fields.enable_thinking !== undefined) {
    const kwargs = (body as { chat_template_kwargs?: object })
      .chat_template_kwargs;
    out = {
      ...out,
      chat_template_kwargs: {
        enable_thinking: fields.enable_thinking,
        ...kwargs,
      },
    };
  }
  return out;
}

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

/** The status answers that name a server. */
export interface EngineAnswers {
  models?: unknown;
  props?: unknown;
  status?: unknown;
  /** LM Studio's `/api/v1/models`. */
  lmStudioModels?: unknown;
  /** Ollama's `/api/version`. */
  ollamaVersion?: unknown;
}

/**
 * Which server answered, from its own words: `/v1/status` `service`
 * (Strata, Basalt), Basalt's `/props`, the `owned_by` of `/v1/models`
 * entries (vllm, sglang, tabbyAPI; SGLang and TabbyAPI also list vLLM's
 * `max_model_len`, so the name is read first), llama.cpp's `/props`, LM
 * Studio's `/api/v1/models` and Ollama's `/api/version`.
 */
export function engineOfAnswers(a: EngineAnswers): ThinkingEngine | undefined {
  const service = rec(a.status)?.service;
  if (service === "basalt" || isBasaltProps(a.props)) return "basalt";
  if (service === "strata") return "strata";
  const body = rec(a.models);
  const entries: unknown[] = Array.isArray(body?.data) ? body.data : [];
  const owners = new Set(entries.map((m) => rec(m)?.owned_by));
  if (owners.has("sglang")) return "sglang";
  if (owners.has("tabbyAPI")) return "tabby";
  if (
    owners.has("vllm") ||
    entries.some((m) => typeof rec(m)?.max_model_len === "number")
  ) {
    return "vllm";
  }
  const props = rec(a.props);
  if (rec(props?.default_generation_settings) || props?.total_slots) {
    return "llama.cpp";
  }
  if (Array.isArray(rec(a.lmStudioModels)?.models)) return "lmstudio";
  if (typeof rec(a.ollamaVersion)?.version === "string") return "ollama";
  return undefined;
}

/** Providers whose class names the server software. */
const PROVIDER_ENGINES: Record<string, ThinkingEngine> = {
  lmstudio: "lmstudio",
  vllm: "vllm",
};

/** Where the request goes and what is known of the server. */
export interface LocalThinkingServer {
  apiBase?: string;
  apiKey?: string;
  requestOptions?: RequestOptions;
  fetchFn?: FetchFn;
  providerName?: string;
  model?: string;
  /** What the server said before (server facts), when known. */
  thinking?: ThinkingTarget;
}

/**
 * The engine and levels for a request: the stored server facts first, then
 * the provider's own name (LM Studio, vLLM), then what `/props` and
 * `/v1/status` say now (asked once per address, as the prompt-progress check
 * already does, so no request waits on a new probe).
 */
export async function localThinkingTarget(
  server: LocalThinkingServer,
): Promise<ThinkingTarget> {
  const known = server.thinking ?? {};
  const target: ThinkingTarget = { ...known, model: server.model };
  const fetchFn = server.fetchFn ?? fetch;
  if (!target.engine && server.providerName) {
    target.engine = PROVIDER_ENGINES[server.providerName];
  }
  if (!target.engine) {
    const caps = await localServerCapabilities(
      server.apiBase,
      server.apiKey,
      fetchFn,
      server.requestOptions,
    );
    if (caps.basalt) target.engine = "basalt";
    else if (server.apiBase && (await isStrataServer(server.apiBase, fetchFn)))
      target.engine = "strata";
    else if (caps.llamaCppStyle) target.engine = "llama.cpp";
  }
  if (
    target.levels === undefined &&
    (target.engine === undefined ||
      target.engine === "llama.cpp" ||
      target.engine === "basalt" ||
      target.engine === "strata")
  ) {
    target.levels = await localReasoningEfforts(
      server.apiBase,
      server.apiKey,
      fetchFn,
      server.requestOptions,
    );
  }
  return target;
}

/**
 * The body with the request's thinking choice in the fields the local
 * server reads (`thinkingFieldsFor`). Unchanged when the request says
 * nothing about thinking, so the server's own default holds, and for every
 * address that is not local, so a hosted provider is sent exactly what it
 * was before.
 */
export async function withLocalThinking<T extends object>(
  body: T,
  options: Pick<CompletionOptions, "reasoning" | "reasoningBudgetTokens">,
  server: LocalThinkingServer,
): Promise<T> {
  const choice = thinkingChoiceFromOptions(options);
  if (!choice || !server.apiBase || !isLocalApiBase(server.apiBase)) {
    return body;
  }
  const target = await localThinkingTarget(server);
  return withThinkingFields(
    body,
    thinkingFieldsFor(choice, target),
    server.requestOptions?.extraBodyProperties,
  );
}
