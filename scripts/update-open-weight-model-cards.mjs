#!/usr/bin/env node
/**
 * Regenerates packages/llm-info/src/providers/openWeightModelCards.generated.ts:
 * which open-weight models exist (OpenRouter's list, for the models that name
 * their Hugging Face repo), the maker's own figures from that repo's
 * `config.json` and `generation_config.json`, and the maker's own entry on
 * models.dev. The rules for which figure wins are in
 * scripts/util/openWeightModelCards.mjs.
 *
 *   node --use-system-ca scripts/update-open-weight-model-cards.mjs [--summary <file>]
 *
 * (--use-system-ca: behind a TLS-inspecting proxy Node does not trust the
 * proxy's certificate otherwise.) `--summary` writes what changed against the
 * file already there, as Markdown, for the pull request the weekly workflow
 * opens (.github/workflows/model-cards-refresh.yml). Review the diff before
 * merging: a figure that moved a lot is listed under "Check these".
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCard,
  compareCards,
  describeChanges,
  familyKey,
  finishCards,
  MAX_CARDS,
  modelsDevByFamily,
  openRouterRepos,
  parseRenderedCards,
  renderCards,
} from "./util/openWeightModelCards.mjs";

const OUT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../packages/llm-info/src/providers/openWeightModelCards.generated.ts",
);
/** No single download may be larger than this. */
const MAX_BYTES = 32 * 1024 * 1024;
const HF_MAX_BYTES = 512 * 1024;

async function getJson(url, maxBytes = MAX_BYTES) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Hugging Face answers /resolve/ with a redirect to its CDN
      const res = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(60_000),
        headers: { Accept: "application/json" },
      });
      if (res.status === 404 || res.status === 401 || res.status === 403) {
        return undefined; // missing or gated: no figure, not an error
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const text = await res.text();
      if (text.length > maxBytes) throw new Error(`too large: ${url}`);
      return JSON.parse(text);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Runs `fn` over `items`, `limit` at a time. */
async function mapLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}

const hfFile = (repo, file) =>
  `https://huggingface.co/${repo}/resolve/main/${file}`;

const [modelsDev, openRouter] = await Promise.all([
  getJson("https://models.dev/api.json"),
  getJson("https://openrouter.ai/api/v1/models"),
]);
const byFamily = modelsDevByFamily(modelsDev);
const repos = openRouterRepos(openRouter).slice(0, MAX_CARDS);

const cards = await mapLimited(repos, 8, async (entry) => {
  const read = async (file) => {
    try {
      return await getJson(hfFile(entry.repo, file), HF_MAX_BYTES);
    } catch (e) {
      console.warn(`${entry.repo} ${file}: ${e.message}`);
      return undefined;
    }
  };
  const [config, generation] = await Promise.all([
    read("config.json"),
    read("generation_config.json"),
  ]);
  return buildCard({
    repo: entry.repo,
    openRouter: entry,
    modelsDev: byFamily.get(familyKey(entry.repo)) ?? [],
    hf: { config, generation },
  });
});

const finished = finishCards(cards);
const today = new Date().toISOString().slice(0, 10);
const before = existsSync(OUT)
  ? parseRenderedCards(readFileSync(OUT, "utf8"))
  : [];
writeFileSync(OUT, renderCards(finished, today));

const summaryAt = process.argv.indexOf("--summary");
if (summaryAt > 0 && process.argv[summaryAt + 1]) {
  writeFileSync(
    process.argv[summaryAt + 1],
    describeChanges(compareCards(before, finished), today),
  );
}
console.log(`${finished.length} cards from ${repos.length} repos -> ${OUT}`);
