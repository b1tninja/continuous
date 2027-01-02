import { encodingForModel as gptEncodingForModel } from "js-tiktoken";
import { autodetectTemplateType } from "./autodetect";
import { countBounded, memoFor } from "./boundedTokenCount";
import {
  computeContextBreakdownWith,
  type ContextBreakdown,
  type ContextBreakdownInput,
} from "./contextBreakdownCore";
import { getAdjustedTokenCountFromModel } from "./getAdjustedTokenCount";
import llamaTokenizer from "./llamaTokenizer.js";

/**
 * What the context window holds, by category, for the IDE's context meter.
 * The breakdown itself is in contextBreakdownCore.ts, which the CLI shares;
 * this file binds it to the model tokenizer (the same encodings as
 * core/llm/countTokens.ts) with the Claude/Gemini/Mistral adjustment.
 *
 * The tokenizer is loaded here rather than through countTokens.ts: that file
 * starts Node worker pools, and the GUI webview cannot.
 */

export {
  CHARS_PER_TOKEN,
  CHEAP_UNDERCOUNT,
  CONTEXT_CATEGORIES,
  describeToolCall,
  estimateTextTokens,
  farBelowThreshold,
  historyAfterSummary,
  IMAGE_TOKENS,
  LARGEST_ITEM_COUNT,
  LARGEST_ITEM_MIN_TOKENS,
  MAX_SCALE_FACTOR,
  reservedTokensFor,
} from "./contextBreakdownCore";
export type {
  ContextBreakdown,
  ContextBreakdownInput,
  ContextCategory,
  ContextCategoryKey,
  ContextItemSize,
} from "./contextBreakdownCore";

/** Default encoding when no model name is given (core/llm/countTokens.ts). */
export const DEFAULT_COUNT_MODEL = "llama2";

let gptEncoding: {
  encode: (text: string, allowed?: "all", disallowed?: []) => number[];
} | null = null;

function encodeLength(text: string, modelName: string): number {
  const modelType = autodetectTemplateType(modelName);
  if (!modelType || modelType === "none") {
    if (!gptEncoding) gptEncoding = gptEncodingForModel("gpt-4");
    return gptEncoding.encode(text, "all", []).length;
  }
  return llamaTokenizer.encode(text).length;
}

/**
 * Tokens of `text` as core prune counts them: the model's tokenizer, bounded
 * slices of a long unbroken run, and the Claude/Gemini/Mistral adjustment.
 */
export function countModelTokens(
  text: string | undefined,
  modelName = DEFAULT_COUNT_MODEL,
): number {
  if (!text) return 0;
  const memo = memoFor(modelName);
  const known = memo.get(text);
  // Memo stores the tokenizer count; the model adjustment is applied after,
  // as countTokens does, so a shared memo cannot apply it twice.
  const base =
    known ?? countBounded((piece) => encodeLength(piece, modelName), text);
  if (known === undefined) memo.set(text, base);
  return getAdjustedTokenCountFromModel(base, modelName);
}

/**
 * The estimate for each category of the context, scaled to the reported total
 * when one is given.
 */
export function computeContextBreakdown(
  input: ContextBreakdownInput,
): ContextBreakdown {
  return computeContextBreakdownWith(input, (text) =>
    countModelTokens(text, input.modelName),
  );
}
