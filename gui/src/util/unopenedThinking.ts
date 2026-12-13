const CLOSE = "</think>";

/**
 * Thinking whose `<think>` the chat template wrote into the prompt, so the
 * reply starts with the reasoning and only its `</think>` arrives (Qwen 3
 * and later on a server that does not split the reasoning out, such as
 * llama.cpp with `--reasoning-format none`). Given the reply so far and the
 * new chunk, returns the reasoning and the answer once the chunk closes the
 * block; undefined while it has not, and for a reply that opened a block
 * itself or wrote a code block first, where the tag is text, not the end
 * of thinking.
 */
export function liftUnopenedThinking(
  before: string,
  chunk: string,
): { reasoning: string; answer: string } | undefined {
  const at = chunk.indexOf(CLOSE);
  if (at === -1) return undefined;
  const reasoning = before + chunk.slice(0, at);
  if (reasoning.includes("<think>") || reasoning.includes("```")) {
    return undefined;
  }
  return {
    reasoning: reasoning.trim(),
    answer: chunk.slice(at + CLOSE.length).trimStart(),
  };
}
