import { countBounded, TokenCountMemo } from "core/llm/boundedTokenCount.js";
import type { TextTokenCounter } from "core/llm/contextBreakdownCore.js";
import { getAdjustedTokenCountFromModel } from "core/llm/getAdjustedTokenCount.js";
import { encode } from "gpt-tokenizer";

// One memo for every model: the CLI has one tokenizer, and the model's
// adjustment is applied after it
const memo = new TokenCountMemo(4_000_000, 256);

/** Tokens as the CLI's own context checks count them (util/tokenizer.ts). */
export function cliTokenCounter(model: string | undefined): TextTokenCounter {
  return (text) => {
    if (!text) return 0;
    let base = memo.get(text);
    if (base === undefined) {
      try {
        base = countBounded((piece) => encode(piece).length, text);
      } catch {
        base = Math.ceil(text.length / 4);
      }
      memo.set(text, base);
    }
    return getAdjustedTokenCountFromModel(base, model ?? "");
  };
}
