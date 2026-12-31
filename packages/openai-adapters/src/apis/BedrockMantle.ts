import {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParams,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
} from "openai/resources/index";
import { BedrockMantleConfig } from "../types.js";
import {
  alternateMantlePrefix,
  DroppableMantleParam,
  droppableParamFromError,
  getMantleErrorHint,
  isWrongRouteError,
  MANTLE_PATH_PREFIXES,
  mantleBaseUrl,
  maxOutputLimitFromError,
  MaxTokensParam,
  maxTokensParamFromError,
  normalizeMantlePrefix,
  toolsNeedReasoningOffFromError,
} from "./bedrockMantleHelpers.js";
import { OpenAIApi } from "./OpenAI.js";
import { requestedReasoningEffort } from "./reasoningSwitch.js";
import { capTokenLimits, withWholeTokenLimits } from "./wholeTokenLimits.js";

/** Enough for the token parameter, a dropped field and reasoning off. */
const MAX_ADAPT_RETRIES = 4;

/** What a model refused, learned from its errors. */
interface MantleQuirks {
  prefix?: string;
  maxTokensParam?: MaxTokensParam;
  /** The most output tokens the model takes, from its own refusal. */
  maxOutputTokens?: number;
  dropped: Set<DroppableMantleParam>;
  /** Send reasoning_effort "none" with function tools (Daybreak Blue). */
  toolsNeedReasoningOff: boolean;
  /**
   * Counts lessons learned for this model. A request notes it when it is
   * sent: a refusal that comes back after it moved was sent without a lesson
   * another request has learned since, so it is retried, not given up on as
   * a repeat.
   */
  lessons: number;
}

/**
 * The same endpoint written two ways gets one key: host case, default port,
 * trailing slashes. A base without a scheme is read as https, and the path
 * keeps its case; query and userinfo are dropped.
 */
function normalizeEndpoint(apiBase: string): string {
  const trimmed = apiBase.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

/**
 * Per region, endpoint and model, for the life of the process. The adapter is created
 * again for each request in some paths, and relearning cost one refused
 * request per quirk every time.
 */
const learnedQuirks = new Map<string, MantleQuirks>();

export function resetLearnedMantleQuirks(): void {
  learnedQuirks.clear();
}

/**
 * Amazon Bedrock "Mantle": an OpenAI-compatible endpoint at
 * `bedrock-mantle.<region>.api.aws`, authenticated with a Bedrock API key.
 *
 * Two things vary by model and are learned on the fly:
 *  - the path prefix (`/v1` for most models, `/openai/v1` for some); a request
 *    on the wrong one is rejected with a recognisable error and retried on the
 *    other prefix
 *  - the token-limit parameter (some models reject `max_tokens`)
 *  - fields a model refuses outright (Daybreak Blue refuses `stop`), which
 *    are left out from then on
 *  - the most output tokens a model takes, from its own refusal
 *  - that function tools need `reasoning_effort: "none"` (Daybreak Blue)
 * The path and token parameter can also be set explicitly
 * (`mantlePathPrefix`, `maxTokensParam`). What is learned is kept per region,
 * endpoint and model for the life of the process.
 */
export class BedrockMantleApi extends OpenAIApi {
  private region: string;
  private prefix: string;
  private prefixIsFixed: boolean;
  private prefixSwaps = 0;
  private hasCustomApiBase: boolean;
  /** Which endpoint learned quirks belong to; fixed, so a prefix swap keeps it. */
  private endpointId: string;
  private maxTokensParam: MaxTokensParam | undefined;

  constructor(config: BedrockMantleConfig) {
    const env = config.env ?? {};
    const region = env.region ?? "us-east-1";
    const explicitPrefix = normalizeMantlePrefix(env.mantlePathPrefix);
    const prefix = explicitPrefix ?? MANTLE_PATH_PREFIXES[0];

    super({
      ...config,
      apiBase: config.apiBase ?? mantleBaseUrl(region, prefix),
      apiKey: config.apiKey || process.env.AWS_BEARER_TOKEN_BEDROCK || "",
    } as any);

    this.region = region;
    this.prefix = prefix;
    // A custom apiBase or an explicit prefix means the user decided; don't second-guess.
    this.hasCustomApiBase = !!config.apiBase;
    this.endpointId = config.apiBase
      ? normalizeEndpoint(config.apiBase)
      : "default";
    this.prefixIsFixed = this.hasCustomApiBase || !!explicitPrefix;
    this.maxTokensParam =
      env.maxTokensParam === "max_tokens" ||
      env.maxTokensParam === "max_completion_tokens"
        ? env.maxTokensParam
        : undefined;
  }

  modifyChatBody<T extends ChatCompletionCreateParams>(body: T): T {
    const modified = super.modifyChatBody(body);
    // A cap computed from a window can be fractional; Mantle refuses
    // `max_tokens: 3554.64` ("expected i64"). Learned renames below copy the
    // already whole value.
    withWholeTokenLimits(modified);
    const quirks = this.quirksFor(modified.model);
    // Never above what this model said it takes (learned from a refusal)
    const ceiling = quirks?.maxOutputTokens;
    if (ceiling !== undefined) {
      const limits = modified as unknown as Record<string, unknown>;
      for (const field of [
        "max_tokens",
        "max_completion_tokens",
        "max_output_tokens",
      ]) {
        const value = limits[field];
        if (typeof value === "number" && value > ceiling) {
          limits[field] = ceiling;
        }
      }
    }
    const tokenParam = this.maxTokensParam ?? quirks?.maxTokensParam;
    if (tokenParam === "max_completion_tokens" && modified.max_tokens != null) {
      modified.max_completion_tokens = modified.max_tokens;
      modified.max_tokens = undefined;
    } else if (
      tokenParam === "max_tokens" &&
      modified.max_completion_tokens != null
    ) {
      modified.max_tokens = modified.max_completion_tokens;
      modified.max_completion_tokens = undefined;
    }
    const fields = modified as unknown as Record<string, unknown>;
    for (const field of quirks?.dropped ?? []) {
      delete fields[field];
    }
    if (quirks?.toolsNeedReasoningOff && modified.tools?.length) {
      fields.reasoning_effort = "none";
    }
    return modified;
  }

  /**
   * Chat Completions refuses function tools together with reasoning on
   * (Daybreak Blue), so `modifyChatBody` turns reasoning off for such a
   * request. `/v1/responses` takes both. It is opt-in per model
   * (`useResponsesApi: true`) and never the default: the base class would
   * only use it for api.openai.com.
   */
  protected shouldUseResponsesEndpoint(_model: string): boolean {
    return this.config.useResponsesApi === true;
  }

  /**
   * The body for a Responses request. The base version keeps the effort only
   * for OpenAI's own model names (`gpt-5`, `o3`), which would drop it for
   * every Mantle model id; Mantle takes it as the person set it. The Chat
   * Completions fixes that apply to any request body are made here too:
   * whole-number token limits and the model's learned output maximum.
   */
  protected withResponsesEffort<T extends ChatCompletionCreateParams>(
    body: T,
  ): T {
    const effort = requestedReasoningEffort(
      body,
      this.config.requestOptions?.extraBodyProperties,
    );
    const { reasoning_effort: _requested, ...rest } = body;
    const fitted = capTokenLimits(
      withWholeTokenLimits({ ...rest }),
      this.quirksFor(body.model)?.maxOutputTokens,
    );
    // A coding agent's conversation is not kept by the provider: the request
    // is not stored (Responses keeps a response unless told not to)
    return (
      effort
        ? { ...fitted, store: false, reasoning_effort: effort }
        : { ...fitted, store: false }
    ) as T;
  }

  private quirksKey(model: string): string {
    return `${this.region}|${this.endpointId}|${model}`;
  }

  private quirksFor(model: string): MantleQuirks | undefined {
    return learnedQuirks.get(this.quirksKey(model));
  }

  private learn(model: string): MantleQuirks {
    const key = this.quirksKey(model);
    let quirks = learnedQuirks.get(key);
    if (!quirks) {
      quirks = { dropped: new Set(), toolsNeedReasoningOff: false, lessons: 0 };
      learnedQuirks.set(key, quirks);
    }
    quirks.lessons++;
    return quirks;
  }

  /** What has been learned for this model so far, as a request is sent. */
  private lessonsFor(model: string): number {
    return this.quirksFor(model)?.lessons ?? 0;
  }

  /** Use the path a model was found on, so a new adapter skips the wrong one. */
  private useLearnedPrefix(model: string): void {
    const learned = this.quirksFor(model)?.prefix;
    if (!learned || this.prefixIsFixed || learned === this.prefix) return;
    this.prefix = learned;
    this.apiBase = mantleBaseUrl(this.region, this.prefix);
    this.openai = this.createOpenAIClient();
  }

  /**
   * Adjust settings in response to a recognised rejection. True means "retry".
   * `sent` is what the rejected request was sent with: its path prefix and the
   * lesson count. Several requests can be in flight when the first of them is
   * refused. Only the first rejection of a prefix may swap it, and a refusal
   * that arrives after another request already learned something is retried
   * with that lesson. Counting each as new gave up on a model that works once
   * it is set up, after a burst of parallel first requests.
   */
  private adaptToError(
    e: unknown,
    model: string,
    sent: { prefix: string; lessons: number },
  ): boolean {
    const message = e instanceof Error ? e.message : String(e);

    if (isWrongRouteError(message) && !this.prefixIsFixed) {
      if (sent.prefix !== this.prefix) return true;
      this.prefix = alternateMantlePrefix(this.prefix);
      this.apiBase = mantleBaseUrl(this.region, this.prefix);
      this.openai = this.createOpenAIClient();
      // Two rejections in a row means neither prefix works for this model.
      this.prefixSwaps += 1;
      this.prefixIsFixed = this.prefixSwaps >= 2;
      this.learn(model).prefix = this.prefix;
      return true;
    }

    const tokenParam = maxTokensParamFromError(message);
    if (
      tokenParam &&
      tokenParam !==
        (this.maxTokensParam ?? this.quirksFor(model)?.maxTokensParam)
    ) {
      this.maxTokensParam = tokenParam;
      this.learn(model).maxTokensParam = tokenParam;
      return true;
    }

    const maxOutput = maxOutputLimitFromError(message);
    const knownMax = this.quirksFor(model)?.maxOutputTokens;
    if (
      maxOutput !== undefined &&
      (knownMax === undefined || maxOutput < knownMax)
    ) {
      this.learn(model).maxOutputTokens = maxOutput;
      console.debug(
        `Bedrock Mantle: ${model} takes at most ${maxOutput} output tokens; capping requests`,
      );
      return true;
    }

    const dropped = droppableParamFromError(message);
    if (dropped && !this.quirksFor(model)?.dropped.has(dropped)) {
      this.learn(model).dropped.add(dropped);
      console.debug(
        `Bedrock Mantle: ${model} refuses "${dropped}"; leaving it out of requests`,
      );
      return true;
    }

    if (
      toolsNeedReasoningOffFromError(message) &&
      !this.quirksFor(model)?.toolsNeedReasoningOff
    ) {
      this.learn(model).toolsNeedReasoningOff = true;
      return true;
    }

    // A refusal this adapter already has the lesson for: retry only when the
    // request was sent before that lesson was learned
    const recognised =
      !!tokenParam ||
      maxOutput !== undefined ||
      !!dropped ||
      toolsNeedReasoningOffFromError(message);
    return recognised && sent.lessons !== this.lessonsFor(model);
  }

  private withHint(e: unknown): unknown {
    if (!(e instanceof Error)) return e;
    const hint = getMantleErrorHint(e.message, { region: this.region });
    if (hint && !e.message.includes(hint)) {
      e.message = `${e.message}\n\n${hint}`;
    }
    return e;
  }

  async chatCompletionNonStream(
    body: ChatCompletionCreateParamsNonStreaming,
    signal: AbortSignal,
  ): Promise<ChatCompletion> {
    this.useLearnedPrefix(body.model);
    for (let attempt = 0; ; attempt++) {
      const sent = {
        prefix: this.prefix,
        lessons: this.lessonsFor(body.model),
      };
      try {
        return await super.chatCompletionNonStream(body, signal);
      } catch (e) {
        if (
          attempt >= MAX_ADAPT_RETRIES ||
          !this.adaptToError(e, body.model, sent)
        ) {
          throw this.withHint(e);
        }
      }
    }
  }

  async *chatCompletionStream(
    body: ChatCompletionCreateParamsStreaming,
    signal: AbortSignal,
  ): AsyncGenerator<ChatCompletionChunk, any, unknown> {
    this.useLearnedPrefix(body.model);
    for (let attempt = 0; ; attempt++) {
      let yielded = false;
      const sent = {
        prefix: this.prefix,
        lessons: this.lessonsFor(body.model),
      };
      try {
        for await (const chunk of super.chatCompletionStream(body, signal)) {
          yielded = true;
          yield chunk;
        }
        return;
      } catch (e) {
        // Never retry once output has started: it would duplicate text.
        if (
          yielded ||
          attempt >= MAX_ADAPT_RETRIES ||
          !this.adaptToError(e, body.model, sent)
        ) {
          throw this.withHint(e);
        }
      }
    }
  }

  /**
   * `GET /models` is only served under `/v1` (it 404s under `/openai/v1`), so
   * list through `/v1` regardless of the prefix used for inference.
   */
  async list() {
    const inferenceBase = this.apiBase;
    try {
      if (!this.hasCustomApiBase) {
        this.apiBase = mantleBaseUrl(this.region, MANTLE_PATH_PREFIXES[0]);
      }
      const client = this.createOpenAIClient();
      return (await client.models.list()).data;
    } catch (e) {
      throw this.withHint(e);
    } finally {
      this.apiBase = inferenceBase;
    }
  }
}
