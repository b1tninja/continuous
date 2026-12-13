/**
 * What a local server says about the model it runs, read from its status
 * endpoints and kept with where each value came from: `/v1/models`, `/props`
 * (llama.cpp, Basalt, Strata, TabbyAPI) and `/v1/status` (Basalt, Strata).
 * Pure: the answers are fetched and stored by serverFactsStore.ts.
 *
 * Precedence, per value (design: plans in the report's section 5.1):
 * configured, then the server (this file), then measured (it only lowers a
 * window), then a hosted registry's exact id, then a name match (behaviour
 * only), then nothing. A value here never edits the person's config.
 */
import {
  capsFromProps,
  isBasaltProps,
  STRATA_REASONING_EFFORTS,
} from "./localServers.js";
import {
  engineOfAnswers,
  type ServerThinking,
  type ThinkingEngine,
  type ThinkingTarget,
  thinkingFromLmStudio,
  thinkingFromOllamaShow,
  thinkingFromProps,
} from "./localThinking.js";
import { limitsOfEntry, tokenCount } from "../util/listedModelLimits.js";

/** A value and the endpoint field it was read from ("/props n_ctx"). */
export interface Sourced<T> {
  value: T;
  from: string;
}

export type ServerKind =
  "basalt" | "strata" | "llama.cpp" | "vllm" | "sglang" | "tabby";

export interface ServerFacts {
  /** The software, when it names itself or answers as one does. */
  server?: ServerKind;
  /**
   * The answers show an inference server that runs the model itself (it
   * names itself, answers `/props`, or lists a runtime window such as
   * `meta.n_ctx` or `max_model_len`), not a gateway to hosted models.
   */
  inferenceServer?: boolean;
  /** The window one conversation gets on this server now. */
  contextLength?: Sourced<number>;
  /** The window the model was trained for: a ceiling, never a setting. */
  trainedContextLength?: Sourced<number>;
  /**
   * `"server-fills"`: with no `max_tokens` the server uses the room left
   * (`n_predict` -1). A number: the server's own default cap.
   */
  outputLimit?: Sourced<"server-fills" | number>;
  /** The server's sampling defaults, shown, never sent. */
  sampling?: {
    temperature?: number;
    topP?: number;
    topK?: number;
    minP?: number;
    from: string;
  };
  tools?: Sourced<boolean>;
  parallelTools?: Sourced<boolean>;
  images?: Sourced<boolean>;
  reasoningEfforts?: Sourced<string[]>;
  systemRole?: Sourced<boolean>;
  concurrency?: Sourced<number>;
  structuredOutput?: Sourced<string[]>;
  /**
   * The server software, for the fields its thinking switch takes, and what
   * it says of the model's thinking (Ollama `/api/show`, LM Studio
   * `/api/v1/models`, `/props`). LM Studio and Ollama are named here only:
   * as `server` they would count as inference servers that own the window.
   */
  thinking?: ServerThinking & { engine?: ThinkingEngine; from: string };
  /**
   * What identifies this build and load of the model: a change means the
   * facts are new, not a refresh of the old ones.
   */
  fingerprint: string;
}

/** The status answers, any of which may be missing. */
export interface StatusAnswers {
  models?: unknown;
  props?: unknown;
  status?: unknown;
  /** LM Studio's `/api/v1/models`, asked when nothing above named the server. */
  lmStudioModels?: unknown;
  /** Ollama's `/api/version`, asked likewise. */
  ollamaVersion?: unknown;
  /** Ollama's `/api/show` for the model, asked only of Ollama. */
  ollamaShow?: unknown;
}

/** `/v1/models` fields only a server running the model itself lists. */
const RUNTIME_WINDOW_FIELDS = [
  "meta.n_ctx",
  "max_model_len",
  "loaded_context_length",
  "max_context_length",
];

/** The largest window taken as a server's report, not a data error. */
export const MAX_SERVER_WINDOW = 16_777_216;
/** At most this many reasoning effort levels are kept. */
const MAX_EFFORTS = 16;

/** A whole number of tokens from 1 to `MAX_SERVER_WINDOW`, or undefined. */
function windowOf(v: unknown): number | undefined {
  const n = tokenCount(v);
  return n !== undefined && n <= MAX_SERVER_WINDOW ? n : undefined;
}

function finite(v: unknown, min: number, max: number): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
    ? v
    : undefined;
}

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

/** One model's entry in a `/v1/models` answer (`data` or `models`). */
function modelEntry(models: unknown, modelId: string): unknown {
  const body = rec(models);
  const list = Array.isArray(models)
    ? models
    : Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body?.models)
        ? body.models
        : [];
  return (list as unknown[]).find((m) => rec(m)?.id === modelId);
}

function serverOf(a: StatusAnswers, entry: unknown): ServerKind | undefined {
  const service = rec(a.status)?.service;
  if (service === "basalt" || isBasaltProps(a.props)) return "basalt";
  if (service === "strata") return "strata";
  // SGLang and TabbyAPI list vLLM's `max_model_len` too: their name first
  if (rec(entry)?.owned_by === "sglang") return "sglang";
  if (rec(entry)?.owned_by === "tabbyAPI") return "tabby";
  if (rec(entry)?.owned_by === "vllm" || rec(entry)?.max_model_len) {
    return "vllm";
  }
  if (rec(rec(a.props)?.default_generation_settings)) return "llama.cpp";
  return undefined;
}

function samplingOf(props: unknown): ServerFacts["sampling"] {
  const params = rec(rec(rec(props)?.default_generation_settings)?.params);
  if (!params) return undefined;
  const out: NonNullable<ServerFacts["sampling"]> = {
    from: "/props default_generation_settings.params",
  };
  const t = finite(params.temperature, 0, 5);
  const p = finite(params.top_p, 0, 1);
  const k = finite(params.top_k, 0, 100_000);
  const m = finite(params.min_p, 0, 1);
  if (t !== undefined) out.temperature = t;
  if (p !== undefined) out.topP = p;
  if (k !== undefined) out.topK = k;
  if (m !== undefined) out.minP = m;
  return Object.keys(out).length > 1 ? out : undefined;
}

function outputOf(props: unknown): ServerFacts["outputLimit"] {
  const n = rec(
    rec(rec(props)?.default_generation_settings)?.params,
  )?.n_predict;
  if (n === -1) {
    return { value: "server-fills", from: "/props params.n_predict -1" };
  }
  const cap = windowOf(n);
  return cap ? { value: cap, from: "/props params.n_predict" } : undefined;
}

function hashOf(text: string): string {
  // FNV-1a: a short, stable id; not a security boundary
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * What the answers say about `modelId`. Every number is checked for range;
 * a field that fails is left out, never guessed.
 */
export function parseServerFacts(
  a: StatusAnswers,
  modelId: string,
): ServerFacts {
  const entry = modelEntry(a.models, modelId);
  const listed = entry ? limitsOfEntry(entry) : {};
  const props = rec(a.props);
  const status = rec(a.status);
  const caps = props ? capsFromProps(props) : {};
  const facts: ServerFacts = { fingerprint: "" };

  const server = serverOf(a, entry);
  if (server) facts.server = server;
  if (
    server ||
    caps.llamaCppStyle ||
    (listed.field !== undefined && RUNTIME_WINDOW_FIELDS.includes(listed.field))
  ) {
    facts.inferenceServer = true;
  }

  const propsWindow = windowOf(caps.contextLength);
  const listedWindow =
    listed.kind === "trained" ? undefined : windowOf(listed.contextLength);
  if (propsWindow) {
    facts.contextLength = { value: propsWindow, from: "/props n_ctx" };
  } else if (listedWindow) {
    facts.contextLength = {
      value: listedWindow,
      from: `/v1/models ${listed.field}`,
    };
  }
  const trained = windowOf(rec(rec(entry)?.meta)?.n_ctx_train);
  if (trained) {
    facts.trainedContextLength = {
      value: trained,
      from: "/v1/models meta.n_ctx_train",
    };
  }

  const output = outputOf(props);
  if (output) facts.outputLimit = output;
  const sampling = samplingOf(props);
  if (sampling) facts.sampling = sampling;

  const tmpl = rec(props?.chat_template_caps);
  if (caps.tools !== undefined) {
    facts.tools = { value: caps.tools, from: "/props chat_template_caps" };
  }
  if (typeof tmpl?.supports_parallel_tool_calls === "boolean") {
    facts.parallelTools = {
      value: tmpl.supports_parallel_tool_calls,
      from: "/props chat_template_caps",
    };
  }
  if (typeof tmpl?.supports_system_role === "boolean") {
    facts.systemRole = {
      value: tmpl.supports_system_role,
      from: "/props chat_template_caps",
    };
  }
  const inputs = rec(rec(entry)?.architecture)?.input_modalities;
  if (caps.images === undefined) {
    if (Array.isArray(inputs)) {
      facts.images = {
        value: inputs.includes("image"),
        from: "/v1/models architecture.input_modalities",
      };
    }
  } else {
    facts.images = { value: caps.images, from: "/props modalities.vision" };
  }
  const efforts = (caps.reasoningEfforts ?? [])
    .filter((l) => /^[\w-]{1,32}$/.test(l))
    .slice(0, MAX_EFFORTS);
  if (efforts.length > 0) {
    facts.reasoningEfforts = {
      value: efforts,
      from: Array.isArray(tmpl?.reasoning_effort_levels)
        ? "/props reasoning_effort_levels"
        : "/props supports_reasoning_effort, Basalt's accepted levels",
    };
  }

  const thinking = thinkingOf(a, modelId);
  if (thinking) facts.thinking = thinking;

  const serving = finite(rec(status?.concurrency)?.serving, 1, 100_000);
  const slots = finite(props?.total_slots, 1, 100_000);
  if ((server === "basalt" || server === "strata") && serving) {
    facts.concurrency = {
      value: serving,
      from: "/v1/status concurrency.serving",
    };
  } else if (slots) {
    facts.concurrency = { value: slots, from: "/props total_slots" };
  }
  const formats = rec(status?.structured_output)?.formats;
  if (Array.isArray(formats) && formats.every((f) => typeof f === "string")) {
    facts.structuredOutput = {
      value: formats.slice(0, 8) as string[],
      from: "/v1/status structured_output.formats",
    };
  }

  facts.fingerprint = hashOf(
    [
      typeof props?.build_info === "string" ? props.build_info : "",
      typeof props?.model_path === "string" ? props.model_path : "",
      facts.contextLength?.value ?? "",
      slots ?? "",
      typeof props?.chat_template === "string"
        ? hashOf(props.chat_template)
        : "",
    ].join("\n"),
  );
  return facts;
}

/** The engine and what it says of the model's thinking, with the source. */
function thinkingOf(
  a: StatusAnswers,
  modelId: string,
): ServerFacts["thinking"] | undefined {
  const engine = engineOfAnswers(a);
  const said: [ServerThinking | undefined, string][] = [
    [thinkingFromOllamaShow(a.ollamaShow), "/api/show capabilities"],
    [
      thinkingFromLmStudio(a.lmStudioModels, modelId),
      "/api/v1/models capabilities.reasoning",
    ],
    [thinkingFromProps(a.props), "/props supports_reasoning_effort"],
  ];
  if (engine === "strata" && !said.some(([t]) => t?.levels)) {
    // Strata has no /props; its levels are documented (docs/DETAILS.md)
    said.push([
      { levels: [...STRATA_REASONING_EFFORTS] },
      "Strata's documented levels",
    ]);
  }
  const found = said.find(([t]) => t !== undefined);
  if (!engine && !found) return undefined;
  const levels = found?.[0]?.levels
    ?.filter((l) => /^[\w-]{1,32}$/.test(l))
    .slice(0, MAX_EFFORTS);
  return {
    ...(engine ? { engine } : {}),
    ...found?.[0],
    ...(levels ? { levels } : {}),
    from: found ? found[1] : "the server's own answers",
  };
}

/**
 * What stored facts say of the model's thinking, as the request mapping and
 * the Thinking menu read it. Facts from a server that did not answer the last
 * time still name its software and the model's capability: neither changes
 * while the server is down.
 */
export function thinkingOfFacts(
  stored: { facts?: Pick<ServerFacts, "thinking"> } | undefined,
): ThinkingTarget | undefined {
  const t = stored?.facts?.thinking;
  if (!t) return undefined;
  const { from: _from, ...rest } = t;
  return rest;
}

/** True when the answers held anything at all about the server. */
export function hasServerFacts(f: ServerFacts): boolean {
  return Object.keys(f).some((k) => k !== "fingerprint");
}

/**
 * The facts as the UI and `continuous facts` show them: one line per value,
 * with where it came from.
 */
export function describeServerFacts(f: ServerFacts): string[] {
  const n = (v: number) => v.toLocaleString("en-US");
  const lines: string[] = [];
  if (f.contextLength) {
    lines.push(
      `Context window: ${n(f.contextLength.value)} (${f.contextLength.from})`,
    );
  }
  if (f.trainedContextLength) {
    lines.push(
      `Trained window: ${n(f.trainedContextLength.value)} (${f.trainedContextLength.from})`,
    );
  }
  if (f.outputLimit) {
    lines.push(
      f.outputLimit.value === "server-fills"
        ? `Output limit: none sent; the server fills the room left (${f.outputLimit.from})`
        : `Output limit: ${n(f.outputLimit.value)} (${f.outputLimit.from})`,
    );
  }
  if (f.sampling) {
    const parts = [
      f.sampling.temperature !== undefined &&
        `temperature ${f.sampling.temperature}`,
      f.sampling.topP !== undefined && `top_p ${f.sampling.topP}`,
      f.sampling.topK !== undefined && `top_k ${f.sampling.topK}`,
      f.sampling.minP !== undefined && `min_p ${f.sampling.minP}`,
    ].filter(Boolean);
    lines.push(`Sampling defaults: ${parts.join(", ")} (${f.sampling.from})`);
  }
  const yes = (b: boolean) => (b ? "yes" : "no");
  if (f.tools)
    lines.push(`Tool calls: ${yes(f.tools.value)} (${f.tools.from})`);
  if (f.images) lines.push(`Images: ${yes(f.images.value)} (${f.images.from})`);
  if (f.reasoningEfforts) {
    lines.push(
      `Reasoning efforts: ${f.reasoningEfforts.value.join(", ")} (${f.reasoningEfforts.from})`,
    );
  }
  if (f.thinking?.thinks !== undefined) {
    const levels = f.thinking.levels?.length
      ? `, levels ${f.thinking.levels.join(", ")}`
      : "";
    const dflt = f.thinking.default ? `, default ${f.thinking.default}` : "";
    lines.push(
      `Thinking: ${yes(f.thinking.thinks)}${levels}${dflt} (${f.thinking.from})`,
    );
  }
  if (f.concurrency) {
    lines.push(
      `Requests at once: ${n(f.concurrency.value)} (${f.concurrency.from})`,
    );
  }
  if (f.structuredOutput) {
    lines.push(
      `Structured output: ${f.structuredOutput.value.join(", ")} (${f.structuredOutput.from})`,
    );
  }
  return lines;
}
