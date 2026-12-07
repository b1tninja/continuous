/**
 * Reading an Amazon Bedrock model card page. Pure functions, so the parsing
 * is tested without the network (bedrockModelCards.test.mjs).
 */

/** The page's visible text on one line. */
export function cardText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A token count as a card writes it: "256K tokens", "1M tokens",
 * "1,050,000 tokens", "128K tokens (131,072)". K and M are 1,000 and
 * 1,000,000. Undefined for anything else, or for an amount that depends on
 * the input ("524,288 minus input tokens").
 */
export function parseTokenCount(raw) {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  const m = /^(\d[\d,]*(?:\.\d+)?)\s*([KM])?\b/i.exec(s);
  if (!m) return undefined;
  // "524,288 minus input tokens": not a fixed cap
  if (/^\s*(?:tokens\s*)?minus\b/i.test(s.slice(m[0].length))) {
    return undefined;
  }
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const unit = m[2]?.toUpperCase();
  const value = unit === "M" ? n * 1_000_000 : unit === "K" ? n * 1_000 : n;
  return Math.round(value);
}

/** The text right after "<label>:" (the value and whatever follows it). */
function fieldValue(text, label) {
  const m = new RegExp(`${label}:\\s*`, "i").exec(text);
  return m
    ? text.slice(m.index + m[0].length, m.index + m[0].length + 80)
    : undefined;
}

/**
 * Model IDs from the card's "Programmatic Access" table: the ID after each
 * endpoint name. Geo and global profile IDs (`us.`, `global.`) are not
 * listed: llm-info matches those through the base ID.
 */
export function modelIdsOf(text) {
  const ids = [];
  for (const m of text.matchAll(
    /\bbedrock-(?:runtime|mantle) ([a-z0-9][a-z0-9_-]*\.[a-z0-9][a-z0-9.:_-]*)(?=\s|$)/g,
  )) {
    const id = m[1].replace(/[.,:]+$/, "");
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The model's name: the page heading, else the title before " - Amazon Bedrock". */
function displayNameOf(html, page) {
  const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const title = /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.split(" - ")[0];
  for (const raw of [heading, title]) {
    const name = raw ? cardText(raw) : "";
    if (name && name.length < 80) return name;
  }
  return page.replace(/^model-card-/, "");
}

/**
 * What a model card says. Undefined values are fields the card does not
 * give (embedding and image models have no output cap).
 */
export function parseModelCard(page, html) {
  const text = cardText(html);
  return {
    page,
    displayName: displayNameOf(html, page),
    ids: modelIdsOf(text),
    contextLength: parseTokenCount(fieldValue(text, "Context window")),
    maxCompletionTokens: parseTokenCount(fieldValue(text, "Max output tokens")),
  };
}
