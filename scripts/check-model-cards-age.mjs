#!/usr/bin/env node
/**
 * Prints a GitHub Actions warning when the generated open-weight model cards
 * (packages/llm-info/src/providers/openWeightModelCards.generated.ts) were
 * read more than `MAX_AGE_DAYS` ago. Always exits 0: the release goes on, and
 * the weekly refresh (.github/workflows/model-cards-refresh.yml) is where the
 * cards are renewed.
 *
 *   node scripts/check-model-cards-age.mjs [--now YYYY-MM-DD]
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_AGE_DAYS = 14;
const FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../packages/llm-info/src/providers/openWeightModelCards.generated.ts",
);

/** The warning to print, or undefined when the cards are fresh enough. */
export function cardsAgeWarning(text, now) {
  const m = /OPEN_WEIGHT_CARDS_READ_ON = "(\d{4}-\d{2}-\d{2})"/.exec(
    text ?? "",
  );
  if (!m) return "The open-weight model cards have no read date.";
  const days = Math.floor((Date.parse(now) - Date.parse(m[1])) / 86_400_000);
  return days > MAX_AGE_DAYS
    ? `The open-weight model cards were read ${m[1]}, ${days} days ago. Run the Model cards refresh workflow and merge its pull request.`
    : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf("--now");
  const now =
    at > 0 ? process.argv[at + 1] : new Date().toISOString().slice(0, 10);
  const warning = cardsAgeWarning(
    existsSync(FILE) ? readFileSync(FILE, "utf8") : "",
    now,
  );
  if (warning) console.log(`::warning title=Model cards::${warning}`);
  else console.log("The open-weight model cards are current.");
}
