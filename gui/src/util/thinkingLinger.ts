/**
 * How long a finished thinking block stays open before it folds.
 *
 * The block folded the moment the answer began, so a model that thought and
 * answered quickly left no time to read what it thought. It now lingers: a
 * floor so a short thought is readable, and a skimming allowance per word
 * for a long one, up to a cap (nobody reads a ten-thousand-word thought as
 * it scrolls by, and an open block pushes the answer down the screen).
 */

/** Shortest time a thought that has any text stays open. */
export const MIN_LINGER_MS = 5_000;
/** Longest it stays open without the person doing anything. */
export const MAX_LINGER_MS = 20_000;
/** Skimming speed: about 1,000 words a minute. */
export const MS_PER_WORD = 60;

/** Words in `text`, counting runs of non-space characters. */
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Milliseconds a finished thought of `text` stays open; 0 when it has no text. */
export function lingerMs(text: string): number {
  const words = wordCount(text);
  if (words === 0) return 0;
  return Math.min(MAX_LINGER_MS, Math.max(MIN_LINGER_MS, words * MS_PER_WORD));
}
