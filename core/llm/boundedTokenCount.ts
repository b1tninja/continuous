/**
 * Counting tokens without letting one unbroken run of text stall the process.
 *
 * The tokenizer (js-tiktoken's byte-pair merge) is quadratic in the length of
 * a single pre-token: a run of the same kind of character with nothing to
 * split on. Measured here, 4,000 of "a" takes 0.7 s, 16,000 takes 10.8 s, and
 * 16,000 of "=" or of letters only takes about as long; ordinary text,
 * code, JSON and base64 take a few milliseconds per 100 KB. Tool results are
 * where long runs come from (a rule of "=" or "-", padding, an encoded blob),
 * and the whole conversation is counted again on every request, on the one
 * thread that also runs the editor's extensions and every MCP server's
 * timers. Saved CPU profiles showed this as 77% of the time Continuous held
 * the extension host up.
 *
 * `countBounded` cuts only a run longer than `maxRun`, into slices of
 * `maxRun`; everything else is counted in one call exactly as before. A cut
 * can add a token or so where two slices meet, which over-counts slightly:
 * the safe direction for a context limit.
 */

/** The longest run counted in one piece. 512 characters cost about 0.3 s per 16,000 in the worst case. */
export const MAX_UNBROKEN_RUN = 512;

const isWhitespace = (code: number): boolean =>
  code === 32 || (code >= 9 && code <= 13);

const isLowSurrogate = (code: number): boolean =>
  code >= 0xdc00 && code <= 0xdfff;

/**
 * The tokens of `text`, given a function that counts a piece. Runs of
 * whitespace and runs of anything else are the runs that matter; a run longer
 * than `maxRun` is counted in slices, and the text around it in one piece.
 */
export function countBounded(
  count: (piece: string) => number,
  text: string,
  maxRun: number = MAX_UNBROKEN_RUN,
): number {
  if (text.length <= maxRun) return count(text);

  let total = 0;
  let buffered = 0; // start of the text not yet counted
  let runStart = 0;
  let runIsWhitespace = isWhitespace(text.charCodeAt(0));

  const countSlices = (from: number, to: number) => {
    let s = from;
    while (s < to) {
      let e = Math.min(to, s + maxRun);
      // Never cut between the halves of a surrogate pair, but always take at
      // least one character, or a limit of 1 on a pair would never advance
      if (e < to && isLowSurrogate(text.charCodeAt(e)) && e - 1 > s) e--;
      else if (e < to && isLowSurrogate(text.charCodeAt(e))) e++;
      total += count(text.slice(s, e));
      s = e;
    }
  };

  for (let i = 1; i <= text.length; i++) {
    // Past the end counts as a change, so the last run is looked at too
    const changes =
      i === text.length || isWhitespace(text.charCodeAt(i)) !== runIsWhitespace;
    if (!changes) continue;
    if (i - runStart > maxRun) {
      // Everything before the long run in one piece, then the run in slices
      if (runStart > buffered) total += count(text.slice(buffered, runStart));
      countSlices(runStart, i);
      buffered = i;
    }
    if (i < text.length) {
      runStart = i;
      runIsWhitespace = !runIsWhitespace;
    }
  }
  if (buffered < text.length) total += count(text.slice(buffered));
  return total;
}

/**
 * Counts already made for long strings. A conversation is counted again on
 * every request and nearly all of it is the same text, so a string that was
 * counted is not counted again. Bounded by the characters it holds, oldest
 * first out; a string too short to matter is not kept.
 */
export class TokenCountMemo {
  private readonly counts = new Map<string, number>();
  private chars = 0;

  constructor(
    private readonly maxChars: number = 8_000_000,
    private readonly minLength: number = 1_024,
  ) {}

  get(text: string): number | undefined {
    return text.length >= this.minLength ? this.counts.get(text) : undefined;
  }

  set(text: string, tokens: number): void {
    if (text.length < this.minLength || text.length > this.maxChars) return;
    if (this.counts.has(text)) return;
    this.counts.set(text, tokens);
    this.chars += text.length;
    for (const key of this.counts.keys()) {
      if (this.chars <= this.maxChars) break;
      this.counts.delete(key);
      this.chars -= key.length;
    }
  }

  get size(): number {
    return this.counts.size;
  }

  /** The characters held, for tests and for judging the bound. */
  get heldChars(): number {
    return this.chars;
  }
}

const memos = new Map<string, TokenCountMemo>();

/** The memo for a model: counts differ between tokenizers. */
export function memoFor(modelName: string): TokenCountMemo {
  let memo = memos.get(modelName);
  if (!memo) {
    memo = new TokenCountMemo();
    memos.set(modelName, memo);
  }
  return memo;
}

/** Test hook. */
export function clearTokenCountMemos(): void {
  memos.clear();
}
