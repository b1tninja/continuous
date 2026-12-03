import type { LoopState } from "core/index.js";

/**
 * The grants a worker spent: the ones its loop started with that are gone
 * from the loop it ended with. The worker's session starts with a copy of the
 * parent's grants and spends it, so without this report the parent would hand
 * the same one-shot grant to the next worker.
 */
export function consumedGrants(
  before: readonly string[],
  after: readonly string[] | undefined,
): string[] {
  const kept = new Set(after ?? []);
  return before.filter((key) => !kept.has(key));
}

/** The loop without exactly the grants a worker spent; the rest stay. */
export function withoutGrants(
  loop: LoopState,
  spent: readonly string[] | undefined,
): LoopState {
  if (!spent?.length) return loop;
  const gone = new Set(spent);
  const grants = loop.grants.filter((key) => !gone.has(key));
  return grants.length === loop.grants.length ? loop : { ...loop, grants };
}
