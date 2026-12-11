/**
 * Building the open-weight model cards (packages/llm-info/src/providers/
 * openWeightModelCards.generated.ts) from what the generator downloaded:
 * models.dev's `api.json`, OpenRouter's `/api/v1/models` and each model's
 * Hugging Face `config.json` and `generation_config.json`. Pure functions, so
 * the rules are tested without the network (openWeightModelCards.test.mjs).
 *
 * Everything read here is untrusted: every number is checked for type and
 * range, every name for shape and length, and a value that fails is dropped,
 * never guessed.
 *
 * Which figure wins. Resellers disagree (on 2026-12-10 models.dev listed
 * qwen4-35b-a3b at windows from 65,536 to 1,048,576 across its providers), so
 * a window is never the first or the smallest reseller's:
 *   1. the maker's own `config.json` (`max_position_embeddings`, under
 *      `text_config` for a multimodal model);
 *   2. the maker's own provider entry on models.dev (Alibaba for Qwen,
 *      DeepSeek for DeepSeek, ...);
 *   3. nothing.
 * The output limit: the maker's provider entry, else OpenRouter's
 * `top_provider.max_completion_tokens`. Sampling defaults come only from the
 * maker's `generation_config.json`. Each field records where it came from.
 */

/** At most this many cards, so a runaway upstream list cannot bloat the package. */
export const MAX_CARDS = 800;
const MIN_WINDOW = 1_024;
const MAX_WINDOW = 16_777_216;
const MAX_NAME = 120;

/** Name parts that do not change the model (core: llm-info modelCards.ts). */
const NEUTRAL_PARTS = new Set([
  "instruct",
  "it",
  "chat",
  "fp8",
  "fp16",
  "bf16",
  "int4",
  "int8",
  "awq",
  "gptq",
  "gguf",
  "mlx",
]);

/**
 * The same reduction as `familyKey` in packages/llm-info/src/modelCards.ts
 * (kept in step by the test): lowercased, no `vendor/` prefix, no `:tag`, no
 * neutral parts, letters and digits only.
 */
export function familyKey(name) {
  let s = String(name).trim().toLowerCase();
  s = s.slice(s.lastIndexOf("/") + 1);
  s = s.replace(/-v?\d+:\d+$/, "").replace(/:[a-z0-9._-]*$/, "");
  return s
    .split(/[-_.\s]+/)
    .filter((part) => part && !NEUTRAL_PARTS.has(part))
    .join("")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * The models.dev providers that are the maker of a family, by the vendor
 * prefix of the Hugging Face repo (lower-cased).
 */
export const MAKER_PROVIDERS = {
  qwen: ["alibaba"],
  "deepseek-ai": ["deepseek"],
  moonshotai: ["moonshotai"],
  "zai-org": ["zai"],
  thudm: ["zai"],
  mistralai: ["mistral"],
  "meta-llama": ["llama"],
  minimaxai: ["minimax"],
  google: ["google"],
  openai: ["openai"],
  nvidia: ["nvidia"],
};

/** A whole number of tokens in range, or undefined. */
export function tokens(value, min = 1, max = MAX_WINDOW) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : undefined;
}

function number(value, min, max) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : undefined;
}

/** A Hugging Face repo id: `Vendor/Name`, nothing else. */
export function repoId(value) {
  return typeof value === "string" &&
    value.length <= MAX_NAME &&
    /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(value)
    ? value
    : undefined;
}

/** A display name: letters, digits and plain punctuation only. */
function name(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_NAME &&
    /^[\p{L}\p{N} .,:;()+/_-]+$/u.test(value)
    ? value
    : undefined;
}

/**
 * Downloaded text as inline code in the pull request or issue body: no
 * backtick, angle bracket or line break can close it or start markup.
 */
export function code(value) {
  const text = String(value ?? "none")
    .replace(/[`<>\r\n\u0000-\u001f]/g, "?")
    .slice(0, MAX_NAME);
  return `\`${text}\``;
}

/** The trained window in a `config.json`, or undefined. */
export function windowOfConfig(config) {
  if (!config || typeof config !== "object") return undefined;
  return (
    tokens(config.max_position_embeddings, MIN_WINDOW) ??
    tokens(config.text_config?.max_position_embeddings, MIN_WINDOW)
  );
}

/** Sampling defaults in a `generation_config.json`; absent fields stay absent. */
export function samplingOfGenerationConfig(gen) {
  if (!gen || typeof gen !== "object") return {};
  const out = {};
  const temperature = number(gen.temperature, 0, 2);
  const topP = number(gen.top_p, 0.000001, 1);
  const topK = tokens(gen.top_k, 1, 1000);
  if (temperature !== undefined) out.temperature = temperature;
  if (topP !== undefined) out.topP = topP;
  if (topK !== undefined) out.topK = topK;
  return out;
}

/** OpenRouter entries that name a Hugging Face repo, one per repo. */
export function openRouterRepos(body) {
  const data = Array.isArray(body?.data) ? body.data : [];
  const byRepo = new Map();
  for (const m of data) {
    const repo = repoId(m?.hugging_face_id);
    if (!repo || typeof m?.id !== "string") continue;
    // The plain id over a `:tee` or `:free` variant of the same repo
    const known = byRepo.get(repo.toLowerCase());
    if (known && !m.id.includes(":") && known.id.includes(":")) {
      byRepo.set(repo.toLowerCase(), { ...m, repo });
    } else if (!known) {
      byRepo.set(repo.toLowerCase(), { ...m, repo });
    }
  }
  return [...byRepo.values()];
}

/** models.dev entries by family key, with their provider id. */
export function modelsDevByFamily(api) {
  const out = new Map();
  if (!api || typeof api !== "object") return out;
  for (const [providerId, provider] of Object.entries(api)) {
    const models = provider?.models;
    if (!models || typeof models !== "object") continue;
    for (const [id, m] of Object.entries(models)) {
      if (!m || typeof m !== "object") continue;
      const key = familyKey(id);
      if (!key) continue;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push({ providerId, id, model: m });
    }
  }
  return out;
}

function boolOf(value) {
  return typeof value === "boolean" ? value : undefined;
}

function behaviourOf(model) {
  const input = Array.isArray(model?.modalities?.input)
    ? model.modalities.input
    : undefined;
  return {
    reasoning: boolOf(model?.reasoning),
    toolCall: boolOf(model?.tool_call),
    images: input ? input.includes("image") : undefined,
  };
}

/**
 * One card from what was read for one repo. `hf` is `{ config, generation }`
 * (either may be undefined when the file was missing or refused).
 */
export function buildCard({ repo, openRouter, modelsDev = [], hf = {} }) {
  const vendor = repo.slice(0, repo.indexOf("/")).toLowerCase();
  const model = repo.slice(repo.indexOf("/") + 1).toLowerCase();
  const makers = MAKER_PROVIDERS[vendor] ?? [];
  const makerEntry = modelsDev.find((e) => makers.includes(e.providerId));
  const routerEntry = modelsDev.find((e) => e.providerId === "openrouter");

  const card = { model, hfRepo: repo };
  const display = name(makerEntry?.model?.name ?? openRouter?.name);
  if (display) card.displayName = display.replace(/^[^:]+:\s*/, "");

  const fromConfig = windowOfConfig(hf.config);
  const fromMaker = tokens(makerEntry?.model?.limit?.context, MIN_WINDOW);
  if (fromConfig) {
    card.contextLength = fromConfig;
    card.contextSource = "huggingface config.json";
  } else if (fromMaker) {
    card.contextLength = fromMaker;
    card.contextSource = `models.dev ${makerEntry.providerId}`;
  }

  const outMaker = tokens(makerEntry?.model?.limit?.output);
  const outRouter = tokens(openRouter?.top_provider?.max_completion_tokens);
  if (outMaker) {
    card.maxCompletionTokens = outMaker;
    card.outputSource = `models.dev ${makerEntry.providerId}`;
  } else if (outRouter) {
    card.maxCompletionTokens = outRouter;
    card.outputSource = "openrouter";
  }
  if (
    card.contextLength &&
    card.maxCompletionTokens &&
    card.maxCompletionTokens > card.contextLength
  ) {
    delete card.maxCompletionTokens;
    delete card.outputSource;
  }

  const behaviourEntry = makerEntry ?? routerEntry;
  if (behaviourEntry) {
    const b = behaviourOf(behaviourEntry.model);
    let any = false;
    for (const [k, v] of Object.entries(b)) {
      if (v !== undefined) {
        card[k] = v;
        any = true;
      }
    }
    if (any) card.behaviourSource = `models.dev ${behaviourEntry.providerId}`;
  }

  const sampling = samplingOfGenerationConfig(hf.generation);
  if (Object.keys(sampling).length > 0) {
    Object.assign(card, sampling);
    card.samplingSource = "huggingface generation_config.json";
  }
  return card;
}

/** Cards with something to say, sorted by model, at most `MAX_CARDS`. */
export function finishCards(cards) {
  const seen = new Set();
  return cards
    .filter((c) => c.contextLength || c.behaviourSource || c.samplingSource)
    .filter((c) => {
      const key = familyKey(c.model);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.model.localeCompare(b.model))
    .slice(0, MAX_CARDS);
}

const FIELD_ORDER = [
  "model",
  "displayName",
  "hfRepo",
  "contextLength",
  "contextSource",
  "maxCompletionTokens",
  "outputSource",
  "reasoning",
  "toolCall",
  "images",
  "behaviourSource",
  "temperature",
  "topP",
  "topK",
  "samplingSource",
];

/** The generated module, written as prettier writes it. */
export function renderCards(cards, today) {
  const body = cards
    .map((c) =>
      [
        "  {",
        ...FIELD_ORDER.filter((k) => c[k] !== undefined).map(
          (k) => `    ${k}: ${JSON.stringify(c[k])},`,
        ),
        "  },",
      ].join("\n"),
    )
    .join("\n");
  return `// Generated by scripts/update-open-weight-model-cards.mjs, read ${today}, from
// models.dev (api.json), OpenRouter (/api/v1/models) and each model's own
// Hugging Face config.json and generation_config.json.
// Do not edit by hand: rerun the script. The rules for which figure wins are
// in scripts/util/openWeightModelCards.mjs.
import type { OpenWeightCard } from "../openWeightCards.js";

export const OPEN_WEIGHT_CARDS_READ_ON = ${JSON.stringify(today)};

export const OPEN_WEIGHT_MODEL_CARDS: OpenWeightCard[] = [
${body}
];
`;
}

/** The cards in a generated module (the previous run), for the change list. */
export function parseRenderedCards(text) {
  const cards = [];
  for (const block of String(text).matchAll(/^  \{\n([\s\S]*?)^  \},$/gm)) {
    const card = {};
    for (const line of block[1].matchAll(/^ {4}(\w+): (.*),$/gm)) {
      try {
        card[line[1]] = JSON.parse(line[2]);
      } catch {
        // a hand edit; the field is left out of the comparison
      }
    }
    if (typeof card.model === "string") cards.push(card);
  }
  return cards;
}

/**
 * What changed between two runs, for the pull request: new models, removed
 * ones, and changed figures. A window that shrinks, or one that changes by
 * more than 4x either way, is flagged for a person to check.
 */
export function compareCards(before, after) {
  const old = new Map(before.map((c) => [c.model, c]));
  const now = new Map(after.map((c) => [c.model, c]));
  const added = after.filter((c) => !old.has(c.model)).map((c) => c.model);
  const removed = before.filter((c) => !now.has(c.model)).map((c) => c.model);
  const changed = [];
  const flagged = [];
  for (const c of after) {
    const p = old.get(c.model);
    if (!p) continue;
    for (const k of FIELD_ORDER) {
      if (k === "model" || JSON.stringify(p[k]) === JSON.stringify(c[k])) {
        continue;
      }
      changed.push({ model: c.model, field: k, from: p[k], to: c[k] });
      if (
        k === "contextLength" &&
        typeof p[k] === "number" &&
        typeof c[k] === "number" &&
        (c[k] < p[k] || c[k] > p[k] * 4 || c[k] * 4 < p[k])
      ) {
        flagged.push({ model: c.model, from: p[k], to: c[k] });
      }
    }
  }
  return { added, removed, changed, flagged };
}

/** The pull request's body, in Markdown. */
export function describeChanges(diff, today) {
  const lines = [`Open-weight model cards, read ${today}.`, ""];
  if (diff.flagged.length > 0) {
    lines.push("## Check these: a window shrank or moved more than 4x", "");
    for (const f of diff.flagged) {
      lines.push(`- ${code(f.model)}: ${code(f.from)} -> ${code(f.to)}`);
    }
    lines.push("");
  }
  if (diff.added.length > 0) {
    lines.push(`## New models (${diff.added.length})`, "");
    for (const m of diff.added) lines.push(`- ${code(m)}`);
    lines.push("");
  }
  if (diff.changed.length > 0) {
    lines.push(`## Changed figures (${diff.changed.length})`, "");
    for (const c of diff.changed) {
      lines.push(
        `- ${code(c.model)} ${code(c.field)}: ${code(c.from)} -> ${code(c.to)}`,
      );
    }
    lines.push("");
  }
  if (diff.removed.length > 0) {
    lines.push(`## Removed (${diff.removed.length})`, "");
    for (const m of diff.removed) lines.push(`- ${code(m)}`);
    lines.push("");
  }
  if (diff.added.length + diff.changed.length + diff.removed.length === 0) {
    lines.push("No changes.");
  }
  return lines.join("\n");
}
