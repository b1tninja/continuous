import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cardsAgeWarning } from "../check-model-cards-age.mjs";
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
  repoId,
  samplingOfGenerationConfig,
  windowOfConfig,
} from "./openWeightModelCards.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** A slice of models.dev on 2026-12-10: resellers disagree on the window. */
const MODELS_DEV = {
  thinkingmachines: {
    models: {
      "Qwen/Qwen4-35B-A3B": {
        limit: { context: 65536, output: 65536 },
        reasoning: true,
        tool_call: true,
        modalities: { input: ["text"] },
      },
    },
  },
  empiriolabs: {
    models: {
      "qwen4-35b-a3b": { limit: { context: 131072, output: 33792 } },
    },
  },
  alibaba: {
    models: {
      "qwen4-35b-a3b": {
        name: "Qwen4 35B A3B",
        limit: { context: 1000000, output: 262144 },
        reasoning: true,
        tool_call: true,
        modalities: { input: ["text", "image", "video"] },
      },
    },
  },
  openrouter: {
    models: {
      "qwen/qwen4-35b-a3b": {
        limit: { context: 1048576, output: 65536 },
        reasoning: true,
        tool_call: true,
        modalities: { input: ["text", "image", "video"] },
      },
    },
  },
};

const OPENROUTER = {
  data: [
    {
      id: "qwen/qwen4-35b-a3b:tee",
      name: "Qwen: Qwen4 35B A3B",
      hugging_face_id: "Qwen/Qwen4-35B-A3B",
      top_provider: { max_completion_tokens: 65536 },
    },
    {
      id: "qwen/qwen4-35b-a3b",
      name: "Qwen: Qwen4 35B A3B",
      hugging_face_id: "Qwen/Qwen4-35B-A3B",
      top_provider: { max_completion_tokens: 65536 },
    },
    { id: "closed/model", hugging_face_id: "" },
    { id: "bad/repo", hugging_face_id: "../../etc/passwd" },
  ],
};

/** Qwen/Qwen4-35B-A3B's own files, as read on 2026-12-10 (trimmed). */
const HF_CONFIG = {
  model_type: "qwen4_moe",
  text_config: { max_position_embeddings: 1048576 },
};
const HF_GENERATION = { temperature: 1.0, top_k: 20, top_p: 0.95 };

function qwenCard(hf = { config: HF_CONFIG, generation: HF_GENERATION }) {
  const [repo] = openRouterRepos(OPENROUTER);
  return buildCard({
    repo: repo.repo,
    openRouter: repo,
    modelsDev: modelsDevByFamily(MODELS_DEV).get(familyKey(repo.repo)),
    hf,
  });
}

test("the family key matches llm-info's", () => {
  assert.equal(familyKey("Qwen/Qwen4-35B-A3B"), "qwen435ba3b");
  assert.equal(familyKey("qwen/qwen4-35b-a3b:tee"), "qwen435ba3b");
  assert.equal(familyKey("Llama-3.3-70B-Instruct"), "llama3370b");
  // The same function in packages/llm-info/src/modelCards.ts
  const source = readFileSync(
    join(here, "../../packages/llm-info/src/modelCards.ts"),
    "utf8",
  );
  assert.match(source, /s = s\.slice\(s\.lastIndexOf\("\/"\) \+ 1\);/);
  assert.match(source, /"instruct",\s*"it",\s*"chat",/);
});

test("the maker's config.json gives the window, not a reseller", () => {
  const card = qwenCard();
  assert.equal(card.model, "qwen4-35b-a3b");
  assert.equal(card.hfRepo, "Qwen/Qwen4-35B-A3B");
  assert.equal(card.contextLength, 1048576);
  assert.equal(card.contextSource, "huggingface config.json");
  assert.equal(card.temperature, 1);
  assert.equal(card.topP, 0.95);
  assert.equal(card.topK, 20);
  assert.equal(card.samplingSource, "huggingface generation_config.json");
  // The maker's own provider entry gives the output limit and behaviour
  assert.equal(card.maxCompletionTokens, 262144);
  assert.equal(card.outputSource, "models.dev alibaba");
  assert.equal(card.reasoning, true);
  assert.equal(card.toolCall, true);
  assert.equal(card.images, true);
  assert.equal(card.behaviourSource, "models.dev alibaba");
});

test("without the maker's files, the maker's provider entry, never the smallest", () => {
  const card = qwenCard({});
  assert.equal(card.contextLength, 1000000);
  assert.equal(card.contextSource, "models.dev alibaba");
  assert.equal(card.samplingSource, undefined);
});

test("with neither, no window at all", () => {
  const card = buildCard({
    repo: "SomeLab/Unknown-7B",
    openRouter: { top_provider: { max_completion_tokens: 8192 } },
    modelsDev: [
      {
        providerId: "reseller",
        id: "unknown-7b",
        model: { limit: { context: 4096 } },
      },
    ],
  });
  assert.equal(card.contextLength, undefined);
  assert.equal(card.maxCompletionTokens, 8192);
  assert.equal(card.outputSource, "openrouter");
});

test("untrusted values are checked", () => {
  assert.equal(repoId("../../etc/passwd"), undefined);
  assert.equal(repoId("Qwen/Qwen4-35B-A3B"), "Qwen/Qwen4-35B-A3B");
  assert.equal(
    windowOfConfig({ max_position_embeddings: "1048576" }),
    undefined,
  );
  assert.equal(windowOfConfig({ max_position_embeddings: 1e12 }), undefined);
  assert.equal(windowOfConfig({ max_position_embeddings: 32768.5 }), undefined);
  assert.deepEqual(
    samplingOfGenerationConfig({ temperature: 9, top_p: 0, top_k: -1 }),
    {},
  );
  assert.equal(openRouterRepos(OPENROUTER).length, 1);
  assert.equal(openRouterRepos(OPENROUTER)[0].id, "qwen/qwen4-35b-a3b");
});

test("the list is capped and one card per family", () => {
  const many = Array.from({ length: MAX_CARDS + 50 }, (_, i) => ({
    model: `m${String(i).padStart(4, "0")}-7b`,
    contextLength: 8192,
  }));
  assert.equal(finishCards([...many, many[0]]).length, MAX_CARDS);
});

test("the rendered module reads back, and changes are listed and flagged", () => {
  const card = qwenCard();
  const text = renderCards([card], "2026-12-10");
  assert.match(text, /OPEN_WEIGHT_CARDS_READ_ON = "2026-12-10"/);
  assert.deepEqual(parseRenderedCards(text), [card]);

  const shrunk = { ...card, contextLength: 131072 };
  const diff = compareCards([card], [shrunk, { model: "new-model-7b" }]);
  assert.deepEqual(diff.added, ["new-model-7b"]);
  assert.deepEqual(diff.flagged, [
    { model: "qwen4-35b-a3b", from: 1048576, to: 131072 },
  ]);
  const body = describeChanges(diff, "2026-12-10");
  assert.match(body, /Check these/);
  assert.match(body, /`qwen4-35b-a3b` `contextLength`: `1048576` -> `131072`/);
  assert.match(
    describeChanges(compareCards([card], [card]), "x"),
    /No changes/,
  );
  // Growth past 4x is flagged too; a small growth is not
  const grew = compareCards(
    [{ model: "a", contextLength: 8192 }],
    [{ model: "a", contextLength: 65536 }],
  );
  assert.equal(grew.flagged.length, 1);
  const small = compareCards(
    [{ model: "a", contextLength: 8192 }],
    [{ model: "a", contextLength: 16384 }],
  );
  assert.equal(small.flagged.length, 0);
});

test("downloaded names cannot break out of the Markdown body", () => {
  const evil = "x` ![img](http://e/) <script>";
  const body = describeChanges(
    {
      added: [evil],
      removed: [],
      flagged: [],
      changed: [{ model: "a", field: "displayName", from: "A", to: evil }],
    },
    "2026-12-10",
  );
  assert.doesNotMatch(body, /x` /);
  assert.doesNotMatch(body, /<script>/);
  // Markup stays inside the inline code it was put in
  assert.match(body, /- `x\? !\[img\]\(http:\/\/e\/\) \?script\?`/);
  // A display name keeps letters, digits and plain punctuation only
  const card = buildCard({
    repo: "Lab/Model-7B",
    openRouter: { name: "Lab: Model `7B` <b>" },
  });
  assert.equal(card.displayName, undefined);
  const ok = buildCard({
    repo: "Lab/Model-7B",
    openRouter: { name: "Lab: Model 7B (v2.1)" },
  });
  assert.equal(ok.displayName, "Model 7B (v2.1)");
});

test("the release warns only when the cards are older than 14 days", () => {
  const text = 'export const OPEN_WEIGHT_CARDS_READ_ON = "2026-12-10";';
  assert.equal(cardsAgeWarning(text, "2026-12-24"), undefined);
  assert.match(cardsAgeWarning(text, "2026-12-25"), /15 days ago/);
  assert.match(cardsAgeWarning("", "2026-12-25"), /no read date/);
});
