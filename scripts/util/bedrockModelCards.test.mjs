import assert from "node:assert/strict";
import test from "node:test";

import {
  cardText,
  modelIdsOf,
  parseModelCard,
  parseTokenCount,
} from "./bedrockModelCards.mjs";

test("parseTokenCount reads K, M and written-out numbers", () => {
  assert.equal(parseTokenCount("256K tokens"), 256_000);
  assert.equal(parseTokenCount("128K tokens (131,072)"), 128_000);
  assert.equal(parseTokenCount("1M tokens"), 1_000_000);
  assert.equal(parseTokenCount("10M tokens"), 10_000_000);
  assert.equal(parseTokenCount("1,050,000 tokens, shared"), 1_050_000);
  assert.equal(parseTokenCount("261,120 tokens Max output"), 261_120);
  assert.equal(parseTokenCount("16K Reasoning: Supported"), 16_000);
  assert.equal(parseTokenCount("4K"), 4_000);
  assert.equal(parseTokenCount("512 tokens"), 512);
});

test("parseTokenCount refuses what is not a fixed count", () => {
  assert.equal(parseTokenCount("524,288 minus input tokens"), undefined);
  assert.equal(parseTokenCount("524,288 tokens minus input"), undefined);
  assert.equal(parseTokenCount("Not published"), undefined);
  assert.equal(parseTokenCount(""), undefined);
  assert.equal(parseTokenCount("0 tokens"), undefined);
  assert.equal(parseTokenCount(undefined), undefined);
});

test("cardText drops tags, scripts and entities", () => {
  assert.equal(
    cardText("<p>a&nbsp;<b>b</b></p><script>x()</script>&lt;c&gt; &amp;"),
    "a b <c> &",
  );
});

test("modelIdsOf takes the ID after each endpoint, once", () => {
  const text =
    "Endpoint Model ID bedrock-runtime qwen.qwen3-32b-v1:0 https://x bedrock-mantle qwen.qwen3-32b https://y";
  assert.deepEqual(modelIdsOf(text), ["qwen.qwen3-32b-v1:0", "qwen.qwen3-32b"]);
  assert.deepEqual(
    modelIdsOf("bedrock-runtime zai.glm-5.3 Not supported us.zai.glm-5.3"),
    ["zai.glm-5.3"],
  );
  // The endpoint named in prose, with no ID after it
  assert.deepEqual(modelIdsOf("use the bedrock-runtime endpoint for"), []);
  assert.deepEqual(
    modelIdsOf("bedrock-runtime a.b bedrock-runtime a.b"),
    ["a.b"],
  );
});

test("parseModelCard reads one card", () => {
  const html = `
    <title>Qwen3 Coder Next - Amazon Bedrock</title>
    <h1 class="topictitle">Qwen3 Coder Next</h1>
    <h2>Model Details</h2><p>Qwen3 Coder Next is Qwen's coding model.</p>
    <ul><li><b>Context window:</b> 256K tokens</li>
    <li><b>Max output tokens:</b> 16K</li></ul>
    <table><tr><td>bedrock-runtime</td><td>qwen.qwen3-coder-next</td><td>https://a</td></tr>
    <tr><td>bedrock-mantle</td><td>qwen.qwen3-coder-next</td><td>https://b</td></tr></table>`;
  assert.deepEqual(parseModelCard("model-card-qwen-qwen3-coder-next", html), {
    page: "model-card-qwen-qwen3-coder-next",
    displayName: "Qwen3 Coder Next",
    ids: ["qwen.qwen3-coder-next"],
    contextLength: 256_000,
    maxCompletionTokens: 16_000,
  });
});

test("parseModelCard leaves out what the card does not give", () => {
  const card = parseModelCard(
    "model-card-x",
    "<p>Context window: 8K tokens</p><p>bedrock-runtime amazon.titan-embed-text-v2:0 https://a</p>",
  );
  assert.equal(card.contextLength, 8_000);
  assert.equal(card.maxCompletionTokens, undefined);
  assert.equal(card.displayName, "x");
  assert.equal(
    parseModelCard("model-card-z", "<title>Gemma 4 31B - Amazon Bedrock</title>")
      .displayName,
    "Gemma 4 31B",
  );
  const empty = parseModelCard("model-card-y", "<p>nothing</p>");
  assert.equal(empty.contextLength, undefined);
  assert.deepEqual(empty.ids, []);
});
