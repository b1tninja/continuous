/**
 * What a local server's own API says about one model's thinking: Ollama's
 * `/api/show` and LM Studio's `/api/v1/models`. Pure, with no imports, so
 * the server probes (localServers.ts) and the request mapping
 * (localThinking.ts) both read it.
 */

/**
 * What a server says about one model's thinking. Each field is undefined
 * when the server did not say.
 */
export interface ServerThinking {
  /** The model thinks (Ollama's `thinking` capability, LM Studio's `reasoning`, `/props` `supports_reasoning_effort`). */
  thinks?: boolean;
  /** The named levels it takes; `[]` when it is only on or off. */
  levels?: string[];
  /** What the server does when the request names nothing: "on", "off" or a level. */
  default?: string;
  /** Thinking can be turned off (false for gpt-oss on Ollama and LM Studio). */
  offOk?: boolean;
}

/** The levels vLLM, SGLang, TabbyAPI and LM Studio all take. */
export const COMMON_LEVELS = ["low", "medium", "high"];

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

const names = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];

/**
 * Ollama's `/api/show` for one model: `capabilities` says whether it thinks,
 * and newer servers add `thinking: { values, default }`, where the values
 * are `true`/`false` or named levels (gpt-oss: low, medium, high, with no
 * `false`). A thinking model with no `thinking` block thinks by default
 * (Ollama turns `think` on when the request leaves it out).
 */
export function thinkingFromOllamaShow(
  show: unknown,
): ServerThinking | undefined {
  const body = rec(show);
  if (!body || !Array.isArray(body.capabilities)) return undefined;
  if (!body.capabilities.includes("thinking")) return { thinks: false };
  const meta = rec(body.thinking);
  const values = Array.isArray(meta?.values) ? meta.values : undefined;
  if (!values?.length) return { thinks: true, default: "on" };
  const out: ServerThinking = {
    thinks: true,
    levels: names(values),
    offOk: values.includes(false),
  };
  const d = meta?.default;
  if (d === true) out.default = "on";
  else if (d === false) out.default = "off";
  else if (typeof d === "string" && d) out.default = d;
  return out;
}

/**
 * LM Studio's `/api/v1/models` entry for the model (by `key`, or a loaded
 * instance's `id`): `capabilities.reasoning` lists the settings it allows
 * (off, on, low, medium, high) and its default. Undefined when the entry has
 * no `reasoning` block, which LM Studio leaves out when it exposes none.
 */
export function thinkingFromLmStudio(
  answer: unknown,
  modelId: string,
): ServerThinking | undefined {
  const list = rec(answer)?.models;
  if (!Array.isArray(list)) return undefined;
  const entry = list.find((m) => {
    const e = rec(m);
    if (!e) return false;
    if (e.key === modelId) return true;
    return (
      Array.isArray(e.loaded_instances) &&
      e.loaded_instances.some((i) => rec(i)?.id === modelId)
    );
  });
  const reasoning = rec(rec(rec(entry)?.capabilities)?.reasoning);
  if (!reasoning) return undefined;
  const allowed = names(reasoning.allowed_options);
  const out: ServerThinking = {
    thinks: allowed.some((a) => a !== "off"),
    levels: allowed.filter((a) => COMMON_LEVELS.includes(a)),
    offOk: allowed.includes("off"),
  };
  if (typeof reasoning.default === "string" && reasoning.default) {
    out.default = reasoning.default;
  }
  return out;
}
